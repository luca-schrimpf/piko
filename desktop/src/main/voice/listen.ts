import { app } from 'electron'
import { spawn } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { extname } from 'node:path'
import { voiceKeys } from '@shared/api/voice'
import { settings } from '../db'
import { ffmpeg, tempFile } from './audio'
import { folderOf, listenModels, type ListenModel } from './library'
import { openAIKey } from './tts'
import { decodeWav } from './wav'
import { Whisper, whisperLanguages } from './whisper'

// Which speech recognition dictation uses, and running Whisper on this computer: audio (any format, via ffmpeg) →
// 16 kHz mono → Whisper. The model stays loaded for a while after use, so the next dictation starts at once.

export type ListenEngine = 'local' | 'openai'

export const noEngineMessage = 'Zum Diktieren einmal die Spracherkennung laden: Einstellungen → Stimme & Diktat → Spracherkennung. Danach läuft sie gratis und offline.'

/** The Whisper model to use: the chosen one if it's loaded, else the first loaded one. */
export function listenModel(): ListenModel | null {
  const loaded = listenModels.filter((m) => folderOf(m) !== null)
  const chosen = settings.get<string>(voiceKeys.listenModel, '')
  return loaded.find((m) => m.id === chosen) ?? loaded[0] ?? null
}

/** On this computer when a model is loaded (unless OpenAI is chosen and has a key), else OpenAI with a key, else none. */
export function listenEngine(): ListenEngine | null {
  const choice = settings.get<string>(voiceKeys.listenEngine, '')
  const local = listenModel() !== null
  const openai = !!openAIKey()
  if (choice === 'openai' && openai) return 'openai'
  if (local) return 'local'
  return openai ? 'openai' : null
}

/** Language code for Whisper, or 'auto'. '' in the settings = the system's language when Piko offers it. */
export function listenLanguage(): string {
  const set = settings.get<string>(voiceKeys.listenLanguage, '')
  if (set) return set
  const system = (app.getPreferredSystemLanguages()[0] ?? app.getLocale()).slice(0, 2).toLowerCase()
  return whisperLanguages.includes(system) ? system : 'auto'
}

// MARK: - Whisper on this computer

let loaded: { id: string; whisper: Promise<Whisper> } | null = null
let idle: NodeJS.Timeout | null = null
let queue: Promise<unknown> = Promise.resolve()

function whisperFor(m: ListenModel): Promise<Whisper> {
  if (loaded?.id === m.id) return loaded.whisper
  const old = loaded
  if (old) void old.whisper.then((w) => w.release()).catch(() => undefined)
  const folder = folderOf(m)
  if (!folder) return Promise.reject(new Error(`${m.name} ist nicht (mehr) geladen.`))
  const whisper = Whisper.load(folder, { encoder: m.encoder, decoder: m.decoder })
  loaded = { id: m.id, whisper }
  whisper.catch(() => { if (loaded?.whisper === whisper) loaded = null })
  return whisper
}

/** Frees the model's memory 10 minutes after the last use. */
function releaseLater(): void {
  if (idle) clearTimeout(idle)
  idle = setTimeout(() => {
    const l = loaded
    loaded = null
    if (l) void l.whisper.then((w) => w.release()).catch(() => undefined)
  }, 10 * 60_000)
}

/** Loads the model in the background (when dictation starts), so it's ready when the speaking ends. */
export function warmListen(): void {
  const m = listenEngine() === 'local' ? listenModel() : null
  if (m) { void whisperFor(m).catch(() => undefined); releaseLater() }
}

/** Any audio or video file → 16 kHz mono floats (ffmpeg; plain WAV also without). */
export async function decodeAudio(path: string, signal?: AbortSignal): Promise<Float32Array> {
  const bin = ffmpeg()
  if (!bin) {
    if (extname(path).toLowerCase() === '.wav') return decodeWav(readFileSync(path), 16_000)
    throw new Error('Zum Umwandeln der Aufnahme fehlt ffmpeg.')
  }
  return new Promise((resolve, reject) => {
    const p = spawn(bin, ['-hide_banner', '-loglevel', 'error', '-i', path, '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'], { signal })
    const chunks: Buffer[] = []
    let err = ''
    p.stdout.on('data', (c: Buffer) => chunks.push(c))
    p.stderr.on('data', (c: Buffer) => { err += c.toString() })
    p.on('error', reject)
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(`Aufnahme ließ sich nicht lesen: ${err.trim().split('\n').pop() ?? code}`))
      const all = Buffer.concat(chunks)
      const out = new Float32Array(Math.floor(all.length / 4))
      for (let i = 0; i < out.length; i++) out[i] = all.readFloatLE(i * 4)
      resolve(out)
    })
  })
}

/** Text of an audio file with Whisper on this computer (one job at a time: it uses all cores). */
export function transcribeLocal(path: string, opts: { language?: string; prompt?: string; signal?: AbortSignal } = {}): Promise<string> {
  const job = queue.then(async () => {
    const m = listenModel()
    if (!m) throw new Error(noEngineMessage)
    const [whisper, audio] = await Promise.all([whisperFor(m), decodeAudio(path, opts.signal)])
    try {
      return await whisper.transcribe(audio, { language: opts.language ?? listenLanguage(), prompt: opts.prompt, signal: opts.signal })
    } finally { releaseLater() }
  })
  queue = job.catch(() => undefined)
  return job
}

/** Same for a recording in memory (the microphone). */
export async function transcribeLocalBytes(data: Uint8Array, ext: string, opts: { prompt?: string; signal?: AbortSignal } = {}): Promise<string> {
  const file = tempFile(ext)
  writeFileSync(file, data)
  try { return await transcribeLocal(file, opts) } finally { rmSync(file, { force: true }) }
}
