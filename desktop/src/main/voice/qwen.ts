import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { bundledBin, isMac } from '../platform'
import { tempFile } from './audio'

// Qwen3-TTS (QwenTTS.swift): Alibaba's Qwen3-TTS 1.7B on Apple's MLX, on the GPU. Electron can't run MLX itself, so
// a small Swift helper (native/qwen-tts → resources/bin/darwin-arm64/piko-qwen, built by scripts/build-qwen-helper.sh)
// does the work with the same mlx-audio-swift as the Mac app; it talks JSON lines and keeps models loaded.
// Two kinds: CustomVoice (preset speakers that act out an instruction) and VoiceDesign (a voice from a description,
// so German comes without an accent). Own models (Eigenes Modell) run through the same helper.

/** MLX needs Apple Silicon: Windows and Intel Macs don't get Qwen3-TTS or own models. */
export const qwenSupported = isMac && process.arch === 'arm64'

/** The instruction used when emotion is asked for and nothing more specific was given. */
export const emotionalInstruction = 'Sprich lebendig und mit echten, hörbaren Emotionen, passend zum Inhalt jedes Satzes.'

/** Stimmdesign's fixed voices: the voice itself, always the same; "Stimme beschreiben" adds how it speaks. */
export const qwenDesignVoices: { id: string; name: string; female: boolean; detail: string; voice: string }[] = [
  { id: 'lena', name: 'Lena', female: true, detail: 'Frau, Mitte 20, hell und freundlich', voice: 'Junge Frau, Mitte 20, deutsche Muttersprachlerin, akzentfreies Hochdeutsch, helle, freundliche, offene Stimme.' },
  { id: 'sophie', name: 'Sophie', female: true, detail: 'Frau, Mitte 30, warm und klar', voice: 'Frau, Mitte 30, deutsche Muttersprachlerin, akzentfreies Hochdeutsch, warme, klare, angenehme Stimme.' },
  { id: 'clara', name: 'Clara', female: true, detail: 'Frau, Mitte 40, ruhig und seriös', voice: 'Frau, Mitte 40, deutsche Muttersprachlerin, akzentfreies Hochdeutsch, ruhige, souveräne, leicht dunkle Stimme.' },
  { id: 'jonas', name: 'Jonas', female: false, detail: 'Mann, Mitte 20, locker und jung', voice: 'Junger Mann, Mitte 20, deutscher Muttersprachler, akzentfreies Hochdeutsch, lockere, jugendliche, sympathische Stimme.' },
  { id: 'felix', name: 'Felix', female: false, detail: 'Mann, Mitte 30, angenehm und tief', voice: 'Mann, Mitte 30, deutscher Muttersprachler, akzentfreies Hochdeutsch, angenehme, tiefe, klare Stimme.' },
  { id: 'thomas', name: 'Thomas', female: false, detail: 'Mann, Mitte 50, sonor, Erzähler', voice: 'Mann, Mitte 50, deutscher Muttersprachler, akzentfreies Hochdeutsch, tiefe, sonore, vertrauenswürdige Erzählerstimme.' }
]
export const ownVoiceID = 'design'

const defaultDescription = qwenDesignVoices[1].voice
const languageNames: Record<string, string> = {
  de: 'german', en: 'english', fr: 'french', es: 'spanish', it: 'italian', pt: 'portuguese', ru: 'russian', ja: 'japanese', ko: 'korean', zh: 'chinese'
}

/** How the voice is given to the model: 'design' = a description (VoiceDesign), 'speaker' = "Name, how" (CustomVoice), 'none'. */
export type VoiceStyle = 'design' | 'speaker' | 'none'
export interface VoiceReference { audio: string; text: string }

/** What the model gets as `voice` (QwenSpeech.voice). */
export function voicePrompt(style: VoiceStyle, speaker: string, language: string, description: string | null, direction: string | null): string | null {
  const clean = (t: string | null): string | null => { const s = (t ?? '').replace(/\n/g, ' ').trim(); return s || null }
  const how = clean(description), now = clean(direction) ? `In diesem Satz: ${clean(direction)}.` : null
  if (style === 'none') return null
  if (style === 'speaker') {
    const d = [how, now].filter(Boolean)
    return d.length ? `${speaker}, ${d.join(' ')}` : speaker
  }
  // Stimmdesign makes the voice anew from this text on every take: a per-sentence direction ("staunend") would turn it
  // into another person. So the design text stays the same for the whole recording; directions only act on CustomVoice.
  const fixed = qwenDesignVoices.find((v) => v.id === speaker)
  if (fixed) return [fixed.voice, how ? 'Sprechweise: ' + how : null].filter(Boolean).join(' ')
  let own = how ?? defaultDescription
  // A free description that says nothing about the accent: German speakers without one.
  if (language === 'de' && !/akzent|muttersprach/i.test(own)) own += ' Deutsche Muttersprache, akzentfreies Hochdeutsch.'
  return own
}

/** A stable seed from a name (djb2, 64 bit), so a voice sounds alike from one take to the next. */
function seed(text: string): string {
  let h = 5381n
  for (const b of Buffer.from(text, 'utf8')) h = (h * 33n + BigInt(b)) & 0xffffffffffffffffn
  return h.toString()
}

/** Whole sentences, up to about 300 characters per call: long inputs make the model drift and slow down. */
export function pieces(text: string, limit = 300): string[] {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= limit) return clean ? [clean] : []
  const out: string[] = []
  let current = ''
  const push = (): void => { if (current) out.push(current); current = '' }
  for (const s of new Intl.Segmenter('de', { granularity: 'sentence' }).segment(clean)) {
    const sentence = s.segment.trim()
    if (!sentence) continue
    if (current && current.length + sentence.length + 1 > limit) push()
    if (sentence.length > limit) {
      for (const word of sentence.split(' ')) {
        if (current && current.length + word.length + 1 > limit) push()
        current += (current ? ' ' : '') + word
      }
    } else current += (current ? ' ' : '') + sentence
  }
  push()
  return out
}

// MARK: The helper process

let child: ChildProcessWithoutNullStreams | null = null
const loadedFolders = new Set<string>()
let nextId = 1
const waiting = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>()

export const helperPath = (): string | null => (qwenSupported ? bundledBin('piko-qwen') : null)

function helper(): ChildProcessWithoutNullStreams {
  if (child) return child
  const path = helperPath()
  if (!path) throw new Error('Das Qwen-Hilfsprogramm fehlt in dieser Piko-Version (piko-qwen).')
  const c = spawn(path, [], { cwd: dirname(path), stdio: ['pipe', 'pipe', 'pipe'] })
  let buffer = '', errors = ''
  c.stdout.setEncoding('utf8')
  c.stdout.on('data', (chunk: string) => {
    buffer += chunk
    let i: number
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i); buffer = buffer.slice(i + 1)
      try {
        const msg = JSON.parse(line) as Record<string, unknown>
        const w = waiting.get(Number(msg.id))
        if (!w) continue
        waiting.delete(Number(msg.id))
        if (msg.ok) w.resolve(msg)
        else w.reject(new Error(`Qwen3-TTS: ${String(msg.error ?? 'unbekannter Fehler')}`))
      } catch { /* not ours */ }
    }
  })
  c.stderr.setEncoding('utf8')
  c.stderr.on('data', (t: string) => { errors = (errors + t).slice(-2000) })
  const gone = (why: string): void => {
    if (child === c) child = null
    loadedFolders.clear()
    for (const [, w] of waiting) w.reject(new Error(why))
    waiting.clear()
  }
  c.on('exit', (code, signal) => gone(signal === 'SIGKILL' || code === 137
    ? 'Qwen3-TTS wurde beendet – vermutlich zu wenig Arbeitsspeicher (braucht etwa 16 GB). Andere Programme schließen und noch mal versuchen.'
    : `Qwen3-TTS ist abgestürzt${errors.trim() ? `: ${errors.trim().split('\n').pop()}` : ''}.`))
  c.on('error', (e) => gone(`Qwen3-TTS ließ sich nicht starten: ${e.message}`))
  child = c
  return c
}

function call(request: Record<string, unknown>): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let c: ChildProcessWithoutNullStreams
    try { c = helper() } catch (e) { reject(e as Error); return }
    const id = nextId++
    waiting.set(id, { resolve, reject })
    c.stdin.write(JSON.stringify({ id, ...request }) + '\n')
  })
}

/** Frees the memory of a model (or quits the helper when nothing else is loaded). */
export async function unloadQwen(folder: string): Promise<void> {
  if (child && loadedFolders.delete(folder)) await call({ op: 'unload', model: folder }).catch(() => undefined)
}
export function quitQwen(): void { child?.kill(); child = null }

/** A reference take can start or end with seconds of near silence. Keep the ends of words and natural breaths. */
function trimReferenceSilence(samples: Float32Array, rate: number): Float32Array {
  const frame = Math.round(rate * 0.02)
  let first = -1, last = 0
  for (let start = 0; start < samples.length; start += frame) {
    const end = Math.min(start + frame, samples.length)
    let energy = 0
    for (let i = start; i < end; i++) energy += samples[i] ** 2
    if (energy / (end - start) < 0.004 ** 2) continue
    if (first < 0) first = start
    last = end
  }
  if (first < 0) throw new Error('Das Qwen-Referenzmodell hat nur Stille erzeugt. Bitte versuche die Aufnahme erneut.')
  const start = first > rate * 0.35 ? first - Math.round(rate * 0.12) : 0
  const end = samples.length - last > rate * 0.35 ? last + Math.round(rate * 0.18) : samples.length
  return samples.subarray(start, end)
}

/** Samples (mono floats) and their rate. `description`: how the speaker speaks; for Stimmdesign's free voice the voice
 * itself. `direction`: a stage direction for just this part ("lacht"). `cancelled` stops between sentences. */
export async function qwenSamples(text: string, opts: {
  folder: string; style: VoiceStyle; speaker: string; language: string
  description: string | null; direction: string | null; reference?: VoiceReference; cancelled: () => boolean
}): Promise<{ samples: Float32Array; rate: number }> {
  const voice = voicePrompt(opts.style, opts.speaker, opts.language, opts.description, opts.direction)
  const seedText = opts.style === 'design' && opts.speaker === ownVoiceID ? (opts.description ?? '') : opts.speaker
  const parts: Float32Array[] = []
  let rate = 24_000
  for (const piece of pieces(text)) {
    if (opts.cancelled()) throw new DOMException('abgebrochen', 'AbortError')
    const out = tempFile('f32')
    try {
      // The same seed for every piece keeps a designed voice from drifting between sentences.
      const r = await call({ op: 'speak', model: opts.folder, text: piece, voice, language: languageNames[opts.language] ?? 'auto',
        seed: seed(seedText), out, refAudio: opts.reference?.audio, refText: opts.reference?.text })
      loadedFolders.add(opts.folder)
      rate = Number(r.rate) || rate
      const data = readFileSync(out)
      const samples = new Float32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
      if (parts.length) parts.push(new Float32Array(Math.round(rate / 4)))
      parts.push(opts.reference ? trimReferenceSilence(samples, rate) : samples)
    } finally { rmSync(out, { force: true }) }
  }
  const total = parts.reduce((n, p) => n + p.length, 0)
  const all = new Float32Array(total)
  let at = 0
  for (const p of parts) { all.set(p, at); at += p.length }
  return { samples: all, rate }
}
