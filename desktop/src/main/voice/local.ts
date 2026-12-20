import { join } from 'node:path'
import { folderOf, modelById, splitVoice } from './library'
import { PocketTTS, type VoiceState } from './pocket'
import { hasDirections, parts as scriptParts, type Part } from './script'
import { Supertonic, concat, type SupertonicStyle } from './supertonic'

// LocalSpeech (LocalVoices.swift): text → samples with a downloaded model, one job at a time; keeps models loaded.
// Stage directions ([lacht], [Pause 2s]) are left out by these voices; pauses become silence.

const engines = new Map<string, Promise<Supertonic>>()
const styles = new Map<string, Promise<SupertonicStyle>>()
const pockets = new Map<string, Promise<PocketTTS>>()
/** Pocket TTS's memory of a voice (about 50 MB each), the last few used. */
let pocketVoices: { key: string; state: Promise<VoiceState> }[] = []
let queue: Promise<unknown> = Promise.resolve()

export function unload(modelId: string): void {
  engines.delete(modelId)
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

/** Mono samples and their rate. `speed` 1 = normal (Supertonic only); `expressive`: livelier (Pocket TTS). */
export async function samples(text: string, stored: string, language: string, opts: { speed?: number; expressive?: boolean; signal?: AbortSignal } = {}): Promise<{ samples: Float32Array; rate: number }> {
  if (!hasDirections(text)) return render(text, stored, language, opts)
  // Voices that can't act: one take per stretch between pauses, without the directions.
  const merged: Part[] = []
  for (const p of scriptParts(text)) {
    const last = merged[merged.length - 1]
    if (last && p.pause === 0 && last.text) last.text += ' ' + p.text
    else merged.push({ pause: p.pause, text: p.text, direction: null })
  }
  const out: Float32Array[] = []
  let rate = 24_000, silence = 0
  for (const p of merged) {
    silence += p.pause
    if (!p.text) continue
    const r = await render(p.text, stored, language, opts)
    rate = r.rate
    if (out.length || silence > 0) out.push(new Float32Array(Math.round(silence * rate)))
    out.push(r.samples)
    silence = 0
  }
  out.push(new Float32Array(Math.round(silence * rate)))
  return { samples: concat(out), rate }
}

function render(text: string, stored: string, language: string, opts: { speed?: number; expressive?: boolean; signal?: AbortSignal }): Promise<{ samples: Float32Array; rate: number }> {
  const [modelId, voiceId] = splitVoice(stored)
  const model = modelById(modelId)
  if (!model) return Promise.reject(new Error('Unbekanntes Sprachmodell.'))
  const folder = folderOf(model)
  if (!folder) return Promise.reject(new Error(`${model.name} ist noch nicht geladen – im Voice-Studio oder in den Einstellungen herunterladen.`))
  const cancelled = (): boolean => opts.signal?.aborted ?? false
  return serial(async () => {
    if (cancelled()) throw new DOMException('abgebrochen', 'AbortError')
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
