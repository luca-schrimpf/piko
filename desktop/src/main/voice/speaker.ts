import { rmSync, writeFileSync } from 'node:fs'
import { extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { SpeakState, VoiceOption } from '@shared/api/voice'
import { parseVoiceRef, voiceKeys } from '@shared/api/voice'
import { settings } from '../db'
import { broadcast } from '../ipc'
import { isMac } from '../platform'
import { ffmpeg, systemToFile, tempFile, writeMp3, writeSamples } from './audio'
import { hostCall } from './host'
import * as local from './local'
import { chunks, detectLanguage, plain, plainFromMarkdown } from './script'
import { onlineAudio } from './tts'
import { encodeWav } from './wav'

// Speaker (Speech.swift): reads answers aloud with a system voice, OpenAI, ElevenLabs or a Piko voice; piece by
// piece, the next piece loads while the current one plays. Falls back to the system voice when an online voice fails.

let state: SpeakState = { id: null, preparing: false, problem: null }
let token = 0
let abort: AbortController | null = null

const set = (p: Partial<SpeakState>): void => { state = { ...state, ...p }; broadcast('voice.speaking', state) }
export const speakState = (): SpeakState => state

export const defaultVoice = (): string => settings.get<string>(voiceKeys.defaultVoice, 'system:') || 'system:'
export const resolveVoice = (agentVoice: string): string => agentVoice || defaultVoice()
const defaultRate = (): number => settings.get<number>(voiceKeys.speechRate, 1) || 1

// MARK: System voices

interface HostVoice { uri: string; name: string; lang: string; local: boolean; def: boolean }
let voiceCache: HostVoice[] | null = null

async function hostVoices(): Promise<HostVoice[]> {
  if (voiceCache?.length) return voiceCache
  try { voiceCache = await hostCall<HostVoice[]>('voices') } catch { voiceCache = [] }
  return voiceCache
}

const quality = (v: HostVoice): number => /premium/i.test(v.name) ? 3 : /siri/i.test(v.uri + v.name) ? 3 : /enhanced|erweitert|natural/i.test(v.name) ? 2 : 0

/** German and English voices of this computer, German first, the nicer ones first (VoiceCatalog.systemVoices). */
export async function systemVoices(): Promise<VoiceOption[]> {
  const list = (await hostVoices()).filter((v) => /^(de|en)/i.test(v.lang) && v.local)
  list.sort((a, b) => {
    const da = a.lang.toLowerCase().startsWith('de'), db = b.lang.toLowerCase().startsWith('de')
    if (da !== db) return da ? -1 : 1
    if (quality(a) !== quality(b)) return quality(b) - quality(a)
    return a.name.localeCompare(b.name)
  })
  return list.map((v) => ({ id: v.uri, name: `${v.name.replace(/^Microsoft\s+/, '')}${v.name.includes('(') ? '' : ` (${v.lang})`}` }))
}

async function bestSystemVoice(lang: string): Promise<HostVoice | undefined> {
  const list = (await hostVoices()).filter((v) => v.local && v.lang.toLowerCase().replace('_', '-').startsWith(lang.slice(0, 2)))
  return [...list].sort((a, b) => quality(b) - quality(a))[0]
}

async function systemVoiceFor(uri: string, lang: string): Promise<HostVoice | undefined> {
  const list = await hostVoices()
  return (uri ? list.find((v) => v.uri === uri || v.name === uri) : undefined) ?? bestSystemVoice(lang)
}

// MARK: Reading aloud

export function stopSpeaking(): void {
  token++
  abort?.abort()
  abort = null
  void hostCall('stopPlay').catch(() => undefined)
  void hostCall('stopSpeak').catch(() => undefined)
  if (state.id !== null || state.preparing) set({ id: null, preparing: false })
}

/** Toggle for a button: the same id again stops. */
export function toggle(id: string, text: string, voice: string, rate: number): void {
  if (state.id === id) { stopSpeaking(); return }
  void speakAs(id, text, voice, rate).catch(() => undefined)
}

async function playFile(path: string, rate: number): Promise<boolean> {
  return hostCall<boolean>('play', { url: pathToFileURL(path).href, rate })
}

async function speakSystem(text: string, uri: string, rate: number): Promise<boolean> {
  const lang = detectLanguage(text) === 'en' ? 'en-US' : 'de-DE'
  const v = await systemVoiceFor(uri, lang)
  return hostCall<boolean>('speak', { text, voice: v?.uri ?? '', lang: v?.lang ?? lang, rate })
}

/** Speaks `text` (Markdown is stripped); resolves when done or stopped. */
export async function speakAs(id: string, text: string, voiceRef: string, rate = 0): Promise<void> {
  stopSpeaking()
  const my = ++token
  const ctl = new AbortController()
  abort = ctl
  const speed = rate > 0 ? rate : defaultRate()
  const said = plain(plainFromMarkdown(text))
  if (!said.trim()) return
  const ref = parseVoiceRef(resolveVoice(voiceRef))
  const alive = (): boolean => token === my
  set({ id, preparing: ref.engine !== 'system' })
  try {
    if (ref.engine === 'system') {
      await speakSystem(said, ref.voice, speed)
      return
    }
    const pieces = chunks(plainFromMarkdown(text))
    const language = detectLanguage(said)
    const fetchPiece = async (i: number): Promise<string> => {
      if (ref.engine === 'local') {
        const r = await local.samples(pieces[i], ref.voice, language, { signal: ctl.signal })
        const f = tempFile('wav'); writeFileSync(f, encodeWav(r.samples, r.rate)); return f
      }
      const data = await onlineAudio(pieces[i], ref.engine as 'openai' | 'elevenlabs', ref.voice, { signal: ctl.signal })
      const f = tempFile('mp3'); writeFileSync(f, data); return f
    }
    let next: Promise<string> | null = fetchPiece(0)
    for (let i = 0; i < pieces.length && next; i++) {
      let file: string
      try {
        file = await next
      } catch (e) {
        if (!alive()) return
        // Fall back to the system voice for the rest, so the answer still gets read.
        set({ problem: (e as Error).message, preparing: false })
        await speakSystem(plain(pieces.slice(i).join('')), '', speed)
        return
      }
      if (!alive()) { rmSync(file, { force: true }); return }
      next = i + 1 < pieces.length ? fetchPiece(i + 1) : null
      next?.catch(() => undefined)
      set({ problem: null, preparing: false })
      try { await playFile(file, speed) } finally { rmSync(file, { force: true }) }
      if (!alive()) return
    }
  } finally {
    if (alive()) { abort = null; set({ id: null, preparing: false }) }
  }
}

// MARK: Files

/** `style`: how to speak (Qwen3-TTS takes it as its direction); `language` overrides the guess; `expressive`: with emotion. */
export interface SynthesizeOptions {
  rate?: number; outPath?: string; signal?: AbortSignal; style?: string; language?: string; expressive?: boolean
  reference?: import('./qwen').VoiceReference; exactVoice?: boolean
}

/** Renders speech to a file (m4a/wav/mp3) and returns its path; for voiceovers (module D). */
export async function synthesizeFile(text: string, voiceRef: string, opts: SynthesizeOptions = {}): Promise<string> {
  const ref = parseVoiceRef(resolveVoice(voiceRef))
  const speed = opts.rate && opts.rate > 0 ? opts.rate : 1
  const spoken = plainFromMarkdown(text)
  const hasFfmpeg = !!ffmpeg()
  const out = opts.outPath ?? tempFile(ref.engine === 'openai' || ref.engine === 'elevenlabs' ? 'mp3' : hasFfmpeg ? 'm4a' : isMac && ref.engine === 'system' ? 'aiff' : 'wav')
  if (ref.engine === 'local') {
    const r = await local.samples(spoken, ref.voice, opts.language || detectLanguage(spoken), {
      speed, signal: opts.signal, instruction: opts.style ?? null, expressive: opts.expressive, reference: opts.reference, exactVoice: opts.exactVoice
    })
    return writeSamples(r.samples, r.rate, out)
  }
  if (ref.engine === 'system') {
    const lang = detectLanguage(spoken) === 'en' ? 'en-US' : 'de-DE'
    const v = await systemVoiceFor(ref.voice, lang)
    return systemToFile(plain(spoken), v?.name ?? '', speed, out)
  }
  const pieces = chunks(spoken)
  const data: Buffer[] = []
  for (let i = 0; i < pieces.length; i++) {
    if (opts.signal?.aborted) throw new DOMException('abgebrochen', 'AbortError')
    data.push(await onlineAudio(pieces[i], ref.engine, ref.voice, { previous: pieces.slice(0, i).join(''), next: pieces.slice(i + 1).join(''), signal: opts.signal }))
  }
  if (speed !== 1 && hasFfmpeg) {
    const tmp = tempFile('mp3')
    await writeMp3(data, tmp)
    const { run } = await import('../platform')
    const r = await run(ffmpeg()!, ['-y', '-hide_banner', '-loglevel', 'error', '-i', tmp, '-filter:a', `atempo=${Math.max(0.5, Math.min(2, speed))}`, out], { timeoutMs: 600_000 })
    rmSync(tmp, { force: true })
    if (r.code !== 0) throw new Error('ffmpeg: Tempo ließ sich nicht ändern.')
    return out
  }
  return writeMp3(data, extname(out) ? out : out + '.mp3')
}
