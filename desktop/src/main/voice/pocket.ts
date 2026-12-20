import { readFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { join } from 'node:path'
import type * as Ort from 'onnxruntime-node'
import { Cancelled, concat, loadOrt, session } from './supertonic'
import { sentences } from './script'
import { decodeWav } from './wav'

// Pocket TTS (Kyutai, CC BY 4.0) on ONNX Runtime, on the CPU. Port of PocketTTS.swift (ONNX export by KevinAHM):
// text → SentencePiece ids → text embeddings → a transformer that writes one 80 ms latent at a time (one flow step
// each) until it says the sentence is over → Mimi decoder → 24 kHz mono. Voices are short reference recordings.

interface StateEntry { input_name: string; output_name: string; index: number; dtype: string; fill: string; shape: number[] }
interface Bundle {
  sample_rate: number; frame_rate: number; latent_dim: number; conditioning_dim: number
  max_token_per_chunk?: number; insert_bos_before_voice?: boolean; bos_before_voice_file?: string
  remove_semicolons?: boolean; pad_with_spaces_for_short_inputs?: boolean; tokenizer_file: string
  flow_lm_state_manifest: StateEntry[]; mimi_state_manifest: StateEntry[]
}

/** The model after listening to a voice: its memory (the transformer's cache) at the end of the recording. */
export type VoiceState = Record<string, Ort.Tensor>

type OrtModule = Awaited<ReturnType<typeof loadOrt>>

const gaussian = (): number => {
  const u1 = Math.max(Number.EPSILON, Math.random()), u2 = Math.random()
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

export class PocketTTS {
  /** Longest stretch of a voice recording the model listens to; the cache holds 1000 steps in all. */
  static maxVoiceSeconds = 20
  readonly sampleRate: number
  private flowState: StateEntry[]
  private mimiState: StateEntry[]

  private constructor(
    private ort: OrtModule, private bundle: Bundle, private tokenizer: SentencePiece, private bos: Float32Array | null,
    private encoder: Ort.InferenceSession, private conditioner: Ort.InferenceSession, private main: Ort.InferenceSession,
    private flow: Ort.InferenceSession, private decoder: Ort.InferenceSession
  ) {
    this.sampleRate = bundle.sample_rate
    this.flowState = [...bundle.flow_lm_state_manifest].sort((a, b) => a.index - b.index)
    this.mimiState = [...bundle.mimi_state_manifest].sort((a, b) => a.index - b.index)
  }

  static async load(folder: string): Promise<PocketTTS> {
    const ort = await loadOrt()
    const bundle = JSON.parse(readFileSync(join(folder, 'bundle.json'), 'utf8')) as Bundle
    const tokenizer = new SentencePiece(readFileSync(join(folder, bundle.tokenizer_file)))
    const bos = bundle.insert_bos_before_voice && bundle.bos_before_voice_file ? readNpy(readFileSync(join(folder, bundle.bos_before_voice_file))) : null
    const threads = Math.min(cpus().length, 4)
    const [enc, cond, main, flow, dec] = await Promise.all(
      ['mimi_encoder.onnx', 'text_conditioner.onnx', 'flow_lm_main_int8.onnx', 'flow_lm_flow_int8.onnx', 'mimi_decoder_int8.onnx']
        .map((f) => session(join(folder, f), threads)))
    return new PocketTTS(ort, bundle, tokenizer, bos, enc, cond, main, flow, dec)
  }

  private f32(data: Float32Array | number[], dims: number[]): Ort.Tensor {
    return new this.ort.Tensor('float32', data instanceof Float32Array ? data : Float32Array.from(data), dims)
  }

  /** Listens to a reference recording (WAV) and keeps what the model heard. */
  async voice(file: string): Promise<VoiceState> {
    const audio = decodeWav(readFileSync(file), this.sampleRate, PocketTTS.maxVoiceSeconds)
    if (!audio.length) throw new Error('Die Stimmaufnahme ist leer.')
    const latents = (await this.encoder.run({ audio: this.f32(audio, [1, 1, audio.length]) })).latents
    const dims = latents.dims
    const frames = dims.length >= 2 ? dims[dims.length - 2] : 0
    const lat = latents.data as Float32Array
    const emb = new Float32Array((this.bos?.length ?? 0) + lat.length)
    if (this.bos) emb.set(this.bos)
    emb.set(lat, this.bos?.length ?? 0)
    const length = frames + (this.bos ? 1 : 0)
    const out = await this.runMain(this.f32(new Float32Array(0), [1, 0, this.bundle.latent_dim]),
      this.f32(emb, [1, length, this.bundle.conditioning_dim]), this.initial(this.flowState))
    return out.state
  }

  /** `temperature` 0.7 is Kyutai's default, higher sounds livelier and less steady. */
  async speak(text: string, voice: VoiceState, temperature = 0.7, cancelled: () => boolean = () => false): Promise<Float32Array> {
    const parts: Float32Array[] = []
    for (const piece of this.pieces(text)) {
      if (cancelled()) throw new Cancelled()
      parts.push(await this.sentence(piece, voice, temperature, cancelled))
    }
    return concat(parts)
  }

  private async sentence(text: string, voice: VoiceState, temperature: number, cancelled: () => boolean): Promise<Float32Array> {
    const [prepared, wordsAfter] = this.prepare(text)
    const ids = this.tokenizer.encode(prepared)
    if (!ids.length) return new Float32Array(0)
    const embeddings = (await this.conditioner.run({
      token_ids: new this.ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length])
    })).embeddings
    const latentDim = this.bundle.latent_dim
    // The voice's memory is only read, never changed: each sentence starts from it.
    let state = (await this.runMain(this.f32(new Float32Array(0), [1, 0, latentDim]), embeddings, voice)).state

    const noText = this.f32(new Float32Array(0), [1, 0, this.bundle.conditioning_dim])
    const s = this.f32([0], [1, 1]), t = this.f32([1], [1, 1])
    let current = new Float32Array(latentDim).fill(NaN)
    const latents: Float32Array[] = []
    const limit = Math.ceil((ids.length / 3 + 2) * this.bundle.frame_rate)
    const framesAfterEnd = wordsAfter + 2
    let endStep: number | null = null
    const deviation = temperature > 0 ? Math.sqrt(temperature) : 0

    for (let step = 0; step < Math.max(1, limit); step++) {
      if (cancelled()) throw new Cancelled()
      const out = await this.runMain(this.f32(current, [1, 1, latentDim]), noText, state)
      state = out.state
      if (endStep === null && out.endLogit > -4) endStep = step
      if (endStep !== null && step >= endStep + framesAfterEnd) break
      const x = Float32Array.from({ length: latentDim }, () => gaussian() * deviation)
      const dir = (await this.flow.run({ c: out.conditioning, s, t, x: this.f32(x, [1, latentDim]) })).flow_dir.data as Float32Array
      for (let i = 0; i < Math.min(latentDim, dir.length); i++) x[i] += dir[i]
      latents.push(x)
      current = x
    }
    return this.decode(latents, cancelled)
  }

  private async decode(latents: Float32Array[], cancelled: () => boolean): Promise<Float32Array> {
    const latentDim = this.bundle.latent_dim
    const names = ['audio_frame', ...this.mimiState.map((e) => e.output_name)]
    const state = this.initial(this.mimiState)
    const audio: Float32Array[] = []
    for (let start = 0; start < latents.length; start += 12) {
      if (cancelled()) throw new Cancelled()
      const chunk = concat(latents.slice(start, start + 12))
      const count = chunk.length / latentDim
      const feeds: Record<string, Ort.Tensor> = { latent: this.f32(chunk, [1, count, latentDim]) }
      for (const e of this.mimiState) feeds[e.input_name] = state[e.input_name]
      const out = await this.decoder.run(feeds, names)
      audio.push(out.audio_frame.data as Float32Array)
      for (const e of this.mimiState) state[e.input_name] = out[e.output_name]
    }
    return concat(audio)
  }

  private async runMain(sequence: Ort.Tensor, text: Ort.Tensor, state: VoiceState): Promise<{ conditioning: Ort.Tensor; endLogit: number; state: VoiceState }> {
    const feeds: Record<string, Ort.Tensor> = { sequence, text_embeddings: text }
    for (const e of this.flowState) feeds[e.input_name] = state[e.input_name]
    const out = await this.main.run(feeds, ['conditioning', 'eos_logit', ...this.flowState.map((e) => e.output_name)])
    const next: VoiceState = { ...state }
    for (const e of this.flowState) next[e.input_name] = out[e.output_name]
    return { conditioning: out.conditioning, endLogit: (out.eos_logit.data as Float32Array)[0] ?? -100, state: next }
  }

  private initial(manifest: StateEntry[]): VoiceState {
    const state: VoiceState = {}
    for (const e of manifest) {
      const count = e.shape.reduce((a, b) => a * b, 1)
      if (e.dtype === 'int64') state[e.input_name] = new this.ort.Tensor('int64', new BigInt64Array(count).fill(e.fill === 'ones' ? 1n : 0n), e.shape)
      else if (e.dtype === 'bool') state[e.input_name] = new this.ort.Tensor('bool', new Uint8Array(count).fill(e.fill === 'ones' ? 1 : 0), e.shape)
      else state[e.input_name] = this.f32(new Float32Array(count).fill(e.fill === 'nan' ? NaN : e.fill === 'ones' ? 1 : 0), e.shape)
    }
    return state
  }

  /** One line, capital first letter, ends in punctuation; also how many frames to keep after the model is done. */
  private prepare(input: string): [string, number] {
    let text = input.replace(/\s+/g, ' ').trim()
    if (this.bundle.remove_semicolons) text = text.replaceAll(';', ',')
    const words = text.split(' ').filter(Boolean).length
    const first = text.charAt(0)
    if (first && first !== first.toUpperCase() && first === first.toLowerCase()) text = first.toUpperCase() + text.slice(1)
    if (/[\p{L}\p{N}]$/u.test(text)) text += '.'
    if (this.bundle.pad_with_spaces_for_short_inputs && words < 5) text = ' '.repeat(8) + text
    return [text, words <= 4 ? 3 : 1]
  }

  /** Pieces of at most ~50 tokens: whole sentences where they fit, otherwise at commas, then between words. */
  pieces(text: string): string[] {
    const limit = this.bundle.max_token_per_chunk ?? 50
    const clean = text.replace(/\s+/g, ' ').trim()
    if (!clean) return []
    const tokens = (s: string): number => this.tokenizer.encode(s).length
    const parts: string[] = []
    for (const raw of sentences(clean)) {
      const sentence = raw.trim()
      if (!sentence) continue
      if (tokens(sentence) <= limit) { parts.push(sentence); continue }
      let clause = ''
      for (const ch of sentence) {
        clause += ch
        if (',;:'.includes(ch)) { parts.push(...byWords(clause, limit, tokens)); clause = '' }
      }
      if (clause.trim()) parts.push(...byWords(clause, limit, tokens))
    }
    const pieces: string[] = []
    let current = ''
    for (const part of parts) {
      const joined = current ? current + ' ' + part : part
      if (current && tokens(joined) > limit) { pieces.push(current); current = part } else current = joined
    }
    if (current) pieces.push(current)
    return pieces
  }
}

function byWords(input: string, limit: number, tokens: (s: string) => number): string[] {
  const text = input.trim()
  if (tokens(text) <= limit) return text ? [text] : []
  const result: string[] = []
  let current = ''
  for (const word of text.split(' ').filter(Boolean)) {
    const joined = current ? current + ' ' + word : word
    if (current && tokens(joined) > limit) { result.push(current); current = word } else current = joined
  }
  if (current) result.push(current)
  return result
}

// MARK: - SentencePiece

/** A SentencePiece unigram tokenizer: reads the .model protobuf and finds the most likely split (Viterbi), with UTF-8
 *  byte pieces for characters it doesn't know. */
export class SentencePiece {
  private pieces = new Map<string, { id: number; score: number }>()
  private bytes = new Map<number, number>()
  private longest = 1
  private lowest = 0
  private addDummyPrefix = true
  private splitDigits = false

  constructor(data: Buffer) {
    let id = 0
    const reader = new Protobuf(data)
    for (let f = reader.next(); f; f = reader.next()) {
      if (f.number === 1 && f.bytes) {
        let piece = '', score = 0, type = 1
        const inner = new Protobuf(f.bytes)
        for (let i = inner.next(); i; i = inner.next()) {
          if (i.number === 1) piece = (i.bytes ?? Buffer.alloc(0)).toString('utf8')
          else if (i.number === 2) score = i.float ?? 0
          else if (i.number === 3) type = Number(i.varint ?? 1n)
        }
        if (type === 1) {
          this.pieces.set(piece, { id, score })
          this.longest = Math.max(this.longest, [...piece].length)
          this.lowest = Math.min(this.lowest, score)
        } else if (type === 6 && piece.startsWith('<0x')) {
          const byte = parseInt(piece.slice(3, 5), 16)
          if (!Number.isNaN(byte)) this.bytes.set(byte, id)
        }
        id++
      } else if (f.number === 2 && f.bytes) { // TrainerSpec
        const inner = new Protobuf(f.bytes)
        for (let i = inner.next(); i; i = inner.next()) if (i.number === 25) this.splitDigits = i.varint === 1n
      } else if (f.number === 3 && f.bytes) { // NormalizerSpec
        const inner = new Protobuf(f.bytes)
        for (let i = inner.next(); i; i = inner.next()) if (i.number === 3) this.addDummyPrefix = i.varint !== 0n
      }
    }
    if (!this.pieces.size) throw new Error('tokenizer.model ist leer.')
  }

  encode(text: string): number[] {
    const scalars = [...((this.addDummyPrefix ? '▁' : '') + text.replaceAll(' ', '▁'))]
    const n = scalars.length
    if (!n) return []
    const score = new Array<number>(n + 1).fill(-Infinity)
    const from = new Array<number>(n + 1).fill(-1)
    const piece = new Array<number | null>(n + 1).fill(null)
    score[0] = 0
    const unknownPenalty = this.lowest - 10
    for (let i = 0; i < n; i++) {
      if (score[i] === -Infinity) continue
      let single = false, key = '', hasDigit = false
      for (let j = i + 1; j <= Math.min(n, i + this.longest); j++) {
        const ch = scalars[j - 1]
        key += ch
        if (ch >= '0' && ch <= '9') hasDigit = true
        if (this.splitDigits && hasDigit && j - i > 1) break
        const entry = this.pieces.get(key)
        if (!entry) continue
        const total = score[i] + entry.score
        if (total > score[j]) { score[j] = total; from[j] = i; piece[j] = entry.id }
        if (j === i + 1) single = true
      }
      if (!single && score[i] + unknownPenalty > score[i + 1]) {
        score[i + 1] = score[i] + unknownPenalty; from[i + 1] = i; piece[i + 1] = null
      }
    }
    const ids: number[][] = []
    for (let j = n; j > 0;) {
      const i = from[j]
      if (i < 0) return []
      const p = piece[j]
      if (p !== null) ids.push([p])
      else ids.push([...Buffer.from(scalars.slice(i, j).join(''), 'utf8')].map((b) => this.bytes.get(b)).filter((x): x is number => x !== undefined))
      j = i
    }
    return ids.reverse().flat()
  }
}

/** Just enough protobuf to read a SentencePiece model. */
class Protobuf {
  private pos = 0
  constructor(private data: Buffer) {}
  private varint(): bigint {
    let result = 0n, shift = 0n
    while (this.pos < this.data.length) {
      const b = this.data[this.pos++]
      result |= BigInt(b & 0x7f) << shift
      if (b < 0x80) return result
      shift += 7n
      if (shift > 63n) break
    }
    throw new Error('tokenizer.model ist beschädigt.')
  }
  private take(n: number): Buffer {
    if (n < 0 || this.pos + n > this.data.length) throw new Error('tokenizer.model ist beschädigt.')
    const s = this.data.subarray(this.pos, this.pos + n)
    this.pos += n
    return s
  }
  next(): { number: number; varint?: bigint; bytes?: Buffer; float?: number } | null {
    if (this.pos >= this.data.length) return null
    const key = this.varint()
    const field: { number: number; varint?: bigint; bytes?: Buffer; float?: number } = { number: Number(key >> 3n) }
    switch (Number(key & 7n)) {
      case 0: field.varint = this.varint(); break
      case 1: this.take(8); break
      case 2: field.bytes = this.take(Number(this.varint())); break
      case 5: field.float = this.take(4).readFloatLE(0); break
      default: throw new Error('tokenizer.model ist beschädigt.')
    }
    return field
  }
}

/** A little-endian float32 .npy file as a flat array. */
function readNpy(data: Buffer): Float32Array {
  if (data.length <= 10 || data[0] !== 0x93 || data.toString('ascii', 1, 6) !== 'NUMPY') throw new Error('bos_before_voice.npy ist keine .npy-Datei.')
  const major = data[6]
  const headerLength = major === 1 ? data.readUInt16LE(8) : data.readUInt32LE(8)
  const headerStart = major === 1 ? 10 : 12
  const start = headerStart + headerLength
  const header = data.toString('latin1', headerStart, Math.min(start, data.length))
  if (!header.includes('<f4') || header.includes("'fortran_order': True") || start > data.length) throw new Error('bos_before_voice.npy hat ein unerwartetes Format.')
  const count = Math.floor((data.length - start) / 4)
  const out = new Float32Array(count)
  for (let i = 0; i < count; i++) out[i] = data.readFloatLE(start + 4 * i)
  return out
}
