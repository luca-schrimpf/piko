import { join } from 'node:path'
import { Kokoro } from './kokoro'
import { KOKORO_MODEL, folderOf, modelById, qwenReferenceModel, splitVoice, voiceByStored, type Model } from './library'
import { PocketTTS, type VoiceState } from './pocket'
import { directTake } from './audio'
import { emotionalInstruction, qwenSamples, unloadQwen, type VoiceStyle, type VoiceReference } from './qwen'
import { hasDirections, parts as scriptParts, type Part } from './script'
import { Supertonic, concat, type SupertonicStyle } from './supertonic'

// LocalSpeech (LocalVoices.swift): text → samples with a downloaded model, one job at a time; keeps models loaded.
// Stage directions ([lacht], [Pause 2s]) are acted by Qwen3-TTS (and own models) and left out by the others; pauses
// become silence everywhere.

type Options = { speed?: number; expressive?: boolean; signal?: AbortSignal; instruction?: string | null; reference?: VoiceReference; exactVoice?: boolean }

/** Models that take a voice description or directions: Qwen3-TTS and own models (LocalVoices.describesVoice). */
export const describesVoice = (m: Model | undefined): boolean => !!m && (m.kind === 'qwen' || m.kind === 'qwenDesign' || m.kind === 'custom')

export function requireLocalVoice(stored: string): { model: Model; voice: Model['voices'][number]; folder: string } {
  const voice = voiceByStored(stored)
  const model = voice && modelById(voice.model)
  if (!model || !voice) throw new Error(`Die gewählte Piko-Stimme „${stored}“ ist nicht verfügbar.`)
  const folder = folderOf(model)
  if (!folder) throw new Error(`${model.name} ist noch nicht geladen. Lade das Modell im Schritt „Stimme“ herunter.`)
  return { model, voice, folder }
}

const engines = new Map<string, Promise<Supertonic>>()
const styles = new Map<string, Promise<SupertonicStyle>>()
const pockets = new Map<string, Promise<PocketTTS>>()
const kokoros = new Map<string, Promise<Kokoro>>()
/** Pocket TTS's memory of a voice (about 50 MB each), the last few used. */
let pocketVoices: { key: string; state: Promise<VoiceState> }[] = []
let queue: Promise<unknown> = Promise.resolve()

export function unload(modelId: string): void {
  const model = modelById(modelId)
  const downloadable = modelId === qwenReferenceModel.id ? qwenReferenceModel : model
  const folder = downloadable && folderOf(downloadable)
  if (folder && (downloadable === qwenReferenceModel || describesVoice(model))) void unloadQwen(folder)
  engines.delete(modelId)
  kokoros.delete(modelId)
  pockets.delete(modelId)
  for (const k of [...styles.keys()]) if (k.startsWith(modelId + '/')) styles.delete(k)
  pocketVoices = pocketVoices.filter((v) => !v.key.startsWith(modelId + '/'))
}

/** One job at a time (the models use all cores); `signal` cancels between steps. */
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job)
  queue = run.catch(() => undefined)
  return run
}

/** Mono samples and their rate. `speed` 1 = normal (Supertonic only); `expressive`: livelier (Pocket TTS, Qwen3-TTS);
 * `instruction`: how to speak, for models that take directions (Qwen3-TTS, "Stimme beschreiben"). */
export async function samples(text: string, stored: string, language: string, opts: Options = {}): Promise<{ samples: Float32Array; rate: number }> {
  const selected = requireLocalVoice(opts.exactVoice || opts.reference ? stored : splitVoice(stored).join('/'))
  if (!hasDirections(text)) return render(text, selected, language, opts, null)
  let merged: Part[] = scriptParts(text)
  if (!opts.reference && !describesVoice(selected.model)) {
    // Voices that can't act: one take per stretch between pauses, without the directions.
    merged = []
    for (const p of scriptParts(text)) {
      const last = merged[merged.length - 1]
      if (last && p.pause === 0 && last.text) last.text += ' ' + p.text
      else merged.push({ pause: p.pause, text: p.text, direction: null })
    }
  }
  const out: Float32Array[] = []
  let rate = 24_000, silence = 0, spoke = false
  for (const p of merged) {
    silence += p.pause
    if (!p.text) continue
    spoke = true
    const r = await render(p.text, selected, language, opts, p.direction)
    rate = r.rate
    if (out.length || silence > 0) out.push(new Float32Array(Math.round(silence * rate)))
    out.push(opts.reference && p.direction ? await directTake(r.samples, rate, p.direction) : r.samples)
    silence = 0
  }
  // A line with directions only ("[atmet aus] [leises Lachen]") has nothing to say: a quiet take of the pause (at least
  // 1.5 s) instead of an error, so the scene keeps its place in the video.
  if (!spoke) silence = Math.max(silence, 1.5)
  out.push(new Float32Array(Math.round(silence * rate)))
  return { samples: concat(out), rate }
}

function render(text: string, selected: ReturnType<typeof requireLocalVoice>, language: string, opts: Options, direction: string | null): Promise<{ samples: Float32Array; rate: number }> {
  const { model, voice, folder } = selected
  const voiceId = voice.voiceID
  const cancelled = (): boolean => opts.signal?.aborted ?? false
  return serial(async () => {
    if (cancelled()) throw new DOMException('abgebrochen', 'AbortError')
    if (opts.reference) {
      const base = folderOf(qwenReferenceModel)
      if (!base) throw new Error('Lade das Qwen-Referenzmodell im TikTok-Schritt „Stimme“ herunter.')
      await unloadQwen(folder)
      return qwenSamples(text, { folder: base, style: 'none', speaker: voice.id, language,
        description: null, direction: null, reference: opts.reference, cancelled })
    }
    if (describesVoice(model)) {
      const base = folderOf(qwenReferenceModel)
      if (base) await unloadQwen(base)
      const given = opts.instruction?.trim() || null
      const style: VoiceStyle = model.kind === 'qwenDesign' || model.custom?.type === 'voice_design' ? 'design'
        : model.kind === 'qwen' || (model.custom?.speakers.length ?? 0) > 0 ? 'speaker' : 'none'
      const description = given ?? (opts.expressive && style === 'speaker' ? emotionalInstruction : null)
      const lang = model.languages.includes(language) ? language : 'auto'
      return qwenSamples(text, { folder, style, speaker: voiceId, language: lang, description, direction, cancelled })
    }
    if (model.kind === 'kokoro') {
      let k = kokoros.get(model.id)
      if (!k) { k = Kokoro.load(folder, KOKORO_MODEL); kokoros.set(model.id, k); k.catch(() => kokoros.delete(model.id)) }
      const engine = await k
      return { samples: await engine.speak(text, voiceId, opts.speed ?? 1, cancelled), rate: engine.sampleRate }
    }
    if (model.kind === 'supertonic') {
      let e = engines.get(model.id)
      if (!e) { e = Supertonic.load(folder); engines.set(model.id, e); e.catch(() => engines.delete(model.id)) }
      const engine = await e
      const key = model.id + '/' + voiceId
      let s = styles.get(key)
      if (!s) { s = engine.style(join(folder, 'voice_styles', voiceId + '.json')); styles.set(key, s); s.catch(() => styles.delete(key)) }
      const out = await engine.speak(text, language, await s, 1.05 * (opts.speed ?? 1), 10, cancelled)
      return { samples: out, rate: engine.sampleRate }
    }
    const bundle = model.files.find((f) => f.path.endsWith('/bundle.json'))
    if (!bundle) throw new Error(`${model.name}: bundle.json fehlt.`)
    let p = pockets.get(model.id)
    if (!p) { p = PocketTTS.load(join(folder, ...bundle.path.split('/').slice(0, -1))); pockets.set(model.id, p); p.catch(() => pockets.delete(model.id)) }
    const engine = await p
    const key = model.id + '/' + voiceId
    let entry = pocketVoices.find((v) => v.key === key)
    if (entry) pocketVoices = [...pocketVoices.filter((v) => v !== entry), entry]
    else {
      entry = { key, state: engine.voice(join(folder, 'voices', voiceId + '.wav')) }
      entry.state.catch(() => { pocketVoices = pocketVoices.filter((v) => v.key !== key) })
      pocketVoices.push(entry)
      if (pocketVoices.length > 3) pocketVoices.shift()
    }
    const out = await engine.speak(text, await entry.state, opts.expressive ? 1.0 : 0.7, cancelled)
    return { samples: out, rate: engine.sampleRate }
  })
}
