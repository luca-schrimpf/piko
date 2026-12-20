import { readFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { join } from 'node:path'
import type * as Ort from 'onnxruntime-node'
import { loadOrt, session } from './supertonic'

// Speech to text on this computer: Whisper (OpenAI, MIT licence) as ONNX (onnx-community exports), on the CPU with
// onnxruntime-node – the stand-in for Apple's offline speech recognition (SFSpeechRecognizer) of the Mac app, so
// dictation needs no API key. 16 kHz mono floats → log-mel spectrogram (30 s windows) → encoder → decoder writes the
// text one token at a time (greedy, no timestamps) → byte-level BPE back to text.

const RATE = 16_000
const N_FFT = 400
const HOP = 160
const WINDOW = 30 * RATE // samples per 30 s window
const FRAMES = 3000
const MAX_TOKENS = 220

interface Config { num_mel_bins: number; decoder_layers: number; decoder_attention_heads: number; d_model: number }
interface GenConfig {
  decoder_start_token_id: number; eos_token_id: number; no_timestamps_token_id: number; prev_sot_token_id?: number
  lang_to_id: Record<string, number>; task_to_id: Record<string, number>; suppress_tokens: number[]; begin_suppress_tokens: number[]
}

// MARK: - Log-mel spectrogram (WhisperFeatureExtractor)

const melCache = new Map<number, Float32Array>()
/** Slaney-style triangular filters, 0–8 kHz, as [mels × 201]. */
function melFilters(mels: number): Float32Array {
  const hit = melCache.get(mels)
  if (hit) return hit
  const bins = N_FFT / 2 + 1
  const toMel = (f: number): number => (f < 1000 ? f / (200 / 3) : 15 + Math.log(f / 1000) / (Math.log(6.4) / 27))
  const toHz = (m: number): number => (m < 15 ? m * (200 / 3) : 1000 * Math.exp((m - 15) * (Math.log(6.4) / 27)))
  const lo = toMel(0), hi = toMel(RATE / 2)
  const pts = Array.from({ length: mels + 2 }, (_, i) => toHz(lo + ((hi - lo) * i) / (mels + 1)))
  const out = new Float32Array(mels * bins)
  for (let m = 0; m < mels; m++) {
    const enorm = 2 / (pts[m + 2] - pts[m])
    for (let k = 0; k < bins; k++) {
      const f = (k * RATE) / 2 / (bins - 1)
      const v = Math.min((f - pts[m]) / (pts[m + 1] - pts[m]), (pts[m + 2] - f) / (pts[m + 2] - pts[m + 1]))
      out[m * bins + k] = Math.max(0, v) * enorm
    }
  }
  melCache.set(mels, out)
  return out
}

let dft: { cos: Float32Array; sin: Float32Array; win: Float32Array } | null = null
function dftTables(): NonNullable<typeof dft> {
  if (dft) return dft
  const bins = N_FFT / 2 + 1
  const cos = new Float32Array(bins * N_FFT), sin = new Float32Array(bins * N_FFT), win = new Float32Array(N_FFT)
  for (let n = 0; n < N_FFT; n++) win[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N_FFT) // periodic Hann
  for (let k = 0; k < bins; k++) for (let n = 0; n < N_FFT; n++) {
    const a = (2 * Math.PI * k * n) / N_FFT
    cos[k * N_FFT + n] = Math.cos(a); sin[k * N_FFT + n] = Math.sin(a)
  }
  return (dft = { cos, sin, win })
}

/** [mels × 3000] features of up to 30 s of audio (zero padded), scaled like Whisper's training data. */
export function logMel(audio: Float32Array, mels: number): Float32Array {
  const bins = N_FFT / 2 + 1
  const { cos, sin, win } = dftTables()
  const filters = melFilters(mels)
  const pad = N_FFT / 2
  // Reflect padding at the start (centered frames); after the audio there are only zeros.
  const at = (i: number): number => {
    const j = i < 0 ? -i : i
    return j < audio.length && j < WINDOW ? audio[j] : 0
  }
  const out = new Float32Array(mels * FRAMES).fill(-10)
  const used = Math.min(FRAMES, Math.ceil((Math.min(audio.length, WINDOW) + pad) / HOP) + 1)
  const frame = new Float32Array(N_FFT), power = new Float32Array(bins)
  let max = -Infinity
  for (let t = 0; t < used; t++) {
    const start = t * HOP - pad
    for (let n = 0; n < N_FFT; n++) frame[n] = at(start + n) * win[n]
    for (let k = 0; k < bins; k++) {
      let re = 0, im = 0
      const o = k * N_FFT
      for (let n = 0; n < N_FFT; n++) { re += frame[n] * cos[o + n]; im += frame[n] * sin[o + n] }
      power[k] = re * re + im * im
    }
    for (let m = 0; m < mels; m++) {
      let s = 0
      const o = m * bins
      for (let k = 0; k < bins; k++) s += filters[o + k] * power[k]
      const v = Math.log10(Math.max(s, 1e-10))
      out[m * FRAMES + t] = v
      if (v > max) max = v
    }
  }
  const floor = Math.max(max, -10) - 8
  for (let i = 0; i < out.length; i++) out[i] = (Math.max(out[i], floor) + 4) / 4
  return out
}

// MARK: - Tokenizer (byte-level BPE, GPT-2 style)

const byteToChar: string[] = (() => {
  const bs: number[] = []
  for (let b = 33; b <= 126; b++) bs.push(b)
  for (let b = 161; b <= 172; b++) bs.push(b)
  for (let b = 174; b <= 255; b++) bs.push(b)
  const map: string[] = new Array(256)
  let n = 0
  for (let b = 0; b < 256; b++) map[b] = bs.includes(b) ? String.fromCharCode(b) : String.fromCharCode(256 + n++)
  return map
})()
const charToByte = new Map(byteToChar.map((c, b) => [c, b]))
const pretokenize = /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu

class Tokenizer {
  private ids: Map<string, number>
  private tokens: string[] = []
  private ranks = new Map<string, number>()
  private cache = new Map<string, number[]>()

  constructor(folder: string) {
    this.ids = new Map(Object.entries(JSON.parse(readFileSync(join(folder, 'vocab.json'), 'utf8')) as Record<string, number>))
    for (const [t, id] of Object.entries(JSON.parse(readFileSync(join(folder, 'added_tokens.json'), 'utf8')) as Record<string, number>)) this.ids.set(t, id)
    for (const [t, id] of this.ids) this.tokens[id] = t
    readFileSync(join(folder, 'merges.txt'), 'utf8').split('\n').forEach((line, i) => { if (line && !line.startsWith('#version')) this.ranks.set(line, i) })
  }

  id(token: string): number | undefined { return this.ids.get(token) }

  encode(text: string): number[] {
    const out: number[] = []
    for (const piece of text.match(pretokenize) ?? []) {
      const word = [...new TextEncoder().encode(piece)].map((b) => byteToChar[b]).join('')
      let ids = this.cache.get(word)
      if (!ids) { ids = this.bpe(word).map((p) => this.ids.get(p)).filter((x): x is number => x !== undefined); this.cache.set(word, ids) }
      out.push(...ids)
    }
    return out
  }

  private bpe(word: string): string[] {
    let parts = [...word]
    while (parts.length > 1) {
      let best = -1, rank = Infinity
      for (let i = 0; i < parts.length - 1; i++) {
        const r = this.ranks.get(parts[i] + ' ' + parts[i + 1])
        if (r !== undefined && r < rank) { rank = r; best = i }
      }
      if (best < 0) break
      parts = [...parts.slice(0, best), parts[best] + parts[best + 1], ...parts.slice(best + 2)]
    }
    return parts
  }

  decode(ids: number[]): string {
    const bytes: number[] = []
    for (const id of ids) for (const c of this.tokens[id] ?? '') { const b = charToByte.get(c); if (b !== undefined) bytes.push(b) }
    return new TextDecoder().decode(new Uint8Array(bytes))
  }
}

// MARK: - Model

/** Languages Piko offers for dictation (Whisper knows ~100). */
export const whisperLanguages = ['de', 'en', 'fr', 'es', 'it', 'nl', 'pl', 'pt', 'tr']

type OrtModule = Awaited<ReturnType<typeof loadOrt>>

export class Whisper {
  private constructor(
    private ort: OrtModule, private config: Config, private gen: GenConfig, private tok: Tokenizer,
    private encoder: Ort.InferenceSession, private decoder: Ort.InferenceSession
  ) {}

  static async load(folder: string, files: { encoder: string; decoder: string }): Promise<Whisper> {
    const ort = await loadOrt()
    const read = <T>(f: string): T => JSON.parse(readFileSync(join(folder, f), 'utf8')) as T
    const threads = Math.max(1, Math.min(8, cpus().length - 1))
    const [encoder, decoder] = await Promise.all([session(join(folder, files.encoder), threads), session(join(folder, files.decoder), threads)])
    return new Whisper(ort, read<Config>('config.json'), read<GenConfig>('generation_config.json'), new Tokenizer(folder), encoder, decoder)
  }

  async release(): Promise<void> { await Promise.all([this.encoder.release(), this.decoder.release()]).catch(() => undefined) }

  /**
   * Text of 16 kHz mono audio of any length (30 s pieces, cut at quiet moments).
   * `language`: code like "de", or "auto" to let Whisper hear it. `prompt`: names and words to spell right.
   */
  async transcribe(audio: Float32Array, opts: { language?: string; prompt?: string; signal?: AbortSignal } = {}): Promise<string> {
    const texts: string[] = []
    let lang = opts.language && opts.language !== 'auto' ? opts.language : null
    for (const piece of pieces(audio)) {
      if (opts.signal?.aborted) throw new DOMException('abgebrochen', 'AbortError')
      if (rms(piece) < 0.002) continue // silence: Whisper would make something up
      const hidden = await this.encode(piece)
      lang ??= await this.detect(hidden)
      const text = cleanHallucinations(await this.decode(hidden, lang, opts.prompt, opts.signal))
      if (text) texts.push(text)
    }
    return texts.join(' ').replace(/\s+/g, ' ').trim()
  }

  private async encode(piece: Float32Array): Promise<Ort.Tensor> {
    const mels = this.config.num_mel_bins
    const features = new this.ort.Tensor('float32', logMel(piece, mels), [1, mels, FRAMES])
    const r = await this.encoder.run({ [this.encoder.inputNames[0]]: features })
    return r[this.encoder.outputNames[0]]
  }

  /** The language token Whisper finds most likely after "start of transcript". */
  private async detect(hidden: Ort.Tensor): Promise<string> {
    const { logits } = await this.step([this.gen.decoder_start_token_id], hidden, null)
    const vocab = logits.length
    let best = 'en', top = -Infinity
    for (const [token, id] of Object.entries(this.gen.lang_to_id)) {
      if (id < vocab && logits[id] > top) { top = logits[id]; best = token.slice(2, -2) }
    }
    return best
  }

  private async decode(hidden: Ort.Tensor, lang: string, prompt: string | undefined, signal?: AbortSignal): Promise<string> {
    const g = this.gen
    const start: number[] = []
    const prev = g.prev_sot_token_id ?? this.tok.id('<|startofprev|>')
    if (prompt && prev !== undefined) start.push(prev, ...this.tok.encode(' ' + prompt.trim()).slice(-120))
    start.push(g.decoder_start_token_id)
    const langId = g.lang_to_id[`<|${lang}|>`]
    if (langId !== undefined) start.push(langId)
    start.push(g.task_to_id.transcribe, g.no_timestamps_token_id)

    const suppress = new Set(g.suppress_tokens)
    const out: number[] = []
    let r = await this.step(start, hidden, null)
    for (let i = 0; i < MAX_TOKENS; i++) {
      if (signal?.aborted) throw new DOMException('abgebrochen', 'AbortError')
      const next = pick(r.logits, g.eos_token_id, suppress, i === 0 ? new Set(g.begin_suppress_tokens) : null)
      if (next === g.eos_token_id) break
      out.push(next)
      if (looping(out)) { trimLoop(out); break }
      r = await this.step([next], hidden, r.cache)
    }
    return this.tok.decode(out).trim()
  }

  /** One decoder pass: logits of the last position and the updated cache. */
  private async step(ids: number[], hidden: Ort.Tensor, cache: Record<string, Ort.Tensor> | null): Promise<{ logits: Float32Array; cache: Record<string, Ort.Tensor> }> {
    const { decoder_layers: layers, decoder_attention_heads: heads, d_model } = this.config
    const dim = d_model / heads
    const feeds: Record<string, Ort.Tensor> = {
      input_ids: new this.ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
      encoder_hidden_states: hidden
    }
    const names = new Set(this.decoder.inputNames)
    if (names.has('use_cache_branch')) feeds.use_cache_branch = new this.ort.Tensor('bool', [cache !== null], [1])
    for (let l = 0; l < layers; l++) for (const part of ['decoder', 'encoder']) for (const kv of ['key', 'value']) {
      const name = `past_key_values.${l}.${part}.${kv}`
      if (!names.has(name)) continue
      feeds[name] = cache?.[name] ?? new this.ort.Tensor('float32', new Float32Array(0), [1, heads, 0, dim])
    }
    const r = await this.decoder.run(feeds)
    const logits = r.logits
    const vocab = logits.dims[2]
    const data = logits.data as Float32Array
    const next: Record<string, Ort.Tensor> = {}
    for (const [k, v] of Object.entries(r)) {
      if (!k.startsWith('present.')) continue
      const name = 'past_key_values.' + k.slice('present.'.length)
      // On cached steps the merged model hands the encoder part back empty: keep the first one.
      next[name] = k.includes('.encoder.') && cache ? cache[name] : v
    }
    return { logits: data.subarray(data.length - vocab), cache: next }
  }
}

function pick(logits: Float32Array, eos: number, suppress: Set<number>, begin: Set<number> | null): number {
  let best = eos, top = -Infinity
  // Only text tokens and "end": no special tokens, no timestamps.
  for (let i = 0; i <= eos && i < logits.length; i++) {
    if (suppress.has(i) || begin?.has(i)) continue
    if (logits[i] > top) { top = logits[i]; best = i }
  }
  return best
}

/** The same 1–8 tokens four times in a row at the end: Whisper is stuck. */
function looping(t: number[]): boolean {
  for (let k = 1; k <= 8; k++) {
    if (t.length < k * 4) continue
    let same = true
    for (let i = 0; i < k * 3 && same; i++) same = t[t.length - 1 - i] === t[t.length - 1 - i - k]
    if (same) return true
  }
  return false
}
function trimLoop(t: number[]): void {
  for (let k = 1; k <= 8; k++) {
    let reps = 1
    while (t.length >= k * (reps + 1) && t.slice(-k).every((x, i) => x === t[t.length - k * (reps + 1) + i])) reps++
    if (reps >= 4) { t.length -= k * (reps - 1); return }
  }
}

function rms(a: Float32Array): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * a[i]
  return Math.sqrt(s / Math.max(1, a.length))
}

/** ≤ 30 s pieces; a piece ends at the quietest 0.1 s of its last 5 s, so words aren't cut in half. */
export function pieces(audio: Float32Array): Float32Array[] {
  const out: Float32Array[] = []
  let at = 0
  while (audio.length - at > WINDOW) {
    const step = RATE / 10
    let cut = at + WINDOW, quiet = Infinity
    for (let s = at + WINDOW - 5 * RATE; s + step <= at + WINDOW; s += step / 2) {
      const e = rms(audio.subarray(s, s + step))
      if (e < quiet) { quiet = e; cut = s + step / 2 }
    }
    out.push(audio.subarray(at, cut))
    at = cut
  }
  if (audio.length - at > RATE / 4) out.push(audio.subarray(at))
  return out
}

/** Whisper's well-known inventions on quiet audio (it learned them from subtitles). */
const inventions = [
  /untertitel(ung)?( im auftrag)? (des|der) (zdf|ard|amara\.org[- ]community)[^.]*\.?/gi,
  /untertitel von stephanie geiges\.?/gi,
  /^(vielen dank( fürs zuschauen)?|danke fürs zuschauen|tschüss|thank you( for watching)?)[.!]?$/i,
  /^\W*$/
]
function cleanHallucinations(text: string): string {
  let t = text
  for (const r of inventions) t = t.replace(r, '')
  return t.trim()
}
