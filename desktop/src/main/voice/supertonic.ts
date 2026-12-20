import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type * as Ort from 'onnxruntime-node'
import { sentences } from './script'

// Piko's own text to speech: Supertonic 3 (Supertone, OpenRAIL-M) on ONNX Runtime, on the CPU. Port of
// Supertonic.swift: text → unicode ids → duration → text embedding → a few denoising steps → vocoder → 44.1 kHz mono.

type OrtModule = typeof Ort
let ortModule: Promise<OrtModule> | null = null
/** onnxruntime-node, loaded on first use (keeps the app start fast). */
export const loadOrt = (): Promise<OrtModule> => (ortModule ??= import('onnxruntime-node').then((m) => ((m as unknown as { default?: OrtModule }).default ?? m) as OrtModule))

export async function session(path: string, threads?: number): Promise<Ort.InferenceSession> {
  const ort = await loadOrt()
  try {
    return await ort.InferenceSession.create(path, {
      graphOptimizationLevel: 'all',
      ...(threads ? { intraOpNumThreads: threads, interOpNumThreads: 1 } : {})
    })
  } catch (e) {
    throw new Error(`Modell ${path.split(/[\\/]/).pop()} ließ sich nicht laden: ${(e as Error).message}`)
  }
}

export class Cancelled extends Error { constructor() { super('Abgebrochen') } }

export const supertonicLanguages = ['de', 'en', 'fr', 'es', 'it', 'nl', 'pl', 'pt', 'da', 'sv', 'fi', 'cs', 'sk', 'sl', 'hr', 'hu',
  'ro', 'bg', 'el', 'et', 'lt', 'lv', 'ru', 'uk', 'tr', 'ar', 'hi', 'id', 'vi', 'ja', 'ko']

interface Config { ae: { sample_rate: number; base_chunk_size: number }; ttl: { chunk_compress_factor: number; latent_dim: number } }

export interface SupertonicStyle { ttl: Ort.Tensor; dp: Ort.Tensor }

const gaussian = (): number => {
  const u1 = Math.max(1e-4, Math.random()), u2 = Math.random()
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

export class Supertonic {
  private constructor(
    private ort: OrtModule,
    readonly sampleRate: number,
    private config: Config,
    private indexer: number[],
    private durationPredictor: Ort.InferenceSession,
    private textEncoder: Ort.InferenceSession,
    private vectorEstimator: Ort.InferenceSession,
    private vocoder: Ort.InferenceSession
  ) {}

  /** `folder`: the model's folder with onnx/ (four models, tts.json, unicode_indexer.json). */
  static async load(folder: string): Promise<Supertonic> {
    const ort = await loadOrt()
    const onnx = join(folder, 'onnx')
    const config = JSON.parse(readFileSync(join(onnx, 'tts.json'), 'utf8')) as Config
    const indexer = JSON.parse(readFileSync(join(onnx, 'unicode_indexer.json'), 'utf8')) as number[]
    const [dp, te, ve, voc] = await Promise.all(['duration_predictor', 'text_encoder', 'vector_estimator', 'vocoder']
      .map((n) => session(join(onnx, n + '.onnx'))))
    return new Supertonic(ort, config.ae.sample_rate, config, indexer, dp, te, ve, voc)
  }

  async style(file: string): Promise<SupertonicStyle> {
    interface Component { data: number[][][]; dims: number[] }
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { style_ttl: Component; style_dp: Component }
    const t = (c: Component): Ort.Tensor => new this.ort.Tensor('float32', Float32Array.from(c.data.flat(2)), c.dims)
    return { ttl: t(raw.style_ttl), dp: t(raw.style_dp) }
  }

  /** Pieces of up to 300 characters, joined with a short pause. `speed` > 1 is faster. */
  async speak(text: string, language: string, style: SupertonicStyle, speed = 1.05, steps = 10, cancelled: () => boolean = () => false): Promise<Float32Array> {
    const lang = supertonicLanguages.includes(language) ? language : 'de'
    const pieces = Supertonic.pieces(text, lang === 'ja' || lang === 'ko' ? 120 : 300)
    const pause = Math.round(0.3 * this.sampleRate)
    const parts: Float32Array[] = []
    for (const [i, piece] of pieces.entries()) {
      if (cancelled()) throw new Cancelled()
      if (i > 0) parts.push(new Float32Array(pause))
      parts.push(await this.infer(piece, lang, style, speed, steps, cancelled))
    }
    return concat(parts)
  }

  private async infer(text: string, language: string, style: SupertonicStyle, speed: number, steps: number, cancelled: () => boolean): Promise<Float32Array> {
    const T = this.ort.Tensor
    const prepared = Supertonic.prepare(text, language)
    const ids = [...prepared].map((ch) => { const v = ch.codePointAt(0)!; return v < this.indexer.length ? this.indexer[v] : -1 })
    if (!ids.length) return new Float32Array(0)
    const textIDs = new T('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length])
    const textMask = new T('float32', new Float32Array(ids.length).fill(1), [1, 1, ids.length])

    const dOut = await this.durationPredictor.run({ text_ids: textIDs, style_dp: style.dp, text_mask: textMask })
    const duration = ((dOut.duration.data as Float32Array)[0] ?? 0) / speed
    const emb = (await this.textEncoder.run({ text_ids: textIDs, style_ttl: style.ttl, text_mask: textMask })).text_emb

    const wavLength = Math.floor(duration * this.sampleRate)
    const chunk = this.config.ae.base_chunk_size * this.config.ttl.chunk_compress_factor
    const latentLength = Math.max(1, Math.ceil(wavLength / chunk))
    const latentDim = this.config.ttl.latent_dim * this.config.ttl.chunk_compress_factor
    // Gaussian noise as the start; one sequence, so the mask is all ones.
    let latent = Float32Array.from({ length: latentDim * latentLength }, gaussian)
    const latentMask = new T('float32', new Float32Array(latentLength).fill(1), [1, 1, latentLength])
    const total = new T('float32', Float32Array.of(steps), [1])
    for (let step = 0; step < steps; step++) {
      if (cancelled()) throw new Cancelled()
      const out = await this.vectorEstimator.run({
        noisy_latent: new T('float32', latent, [1, latentDim, latentLength]), text_emb: emb, style_ttl: style.ttl,
        latent_mask: latentMask, text_mask: textMask, current_step: new T('float32', Float32Array.of(step), [1]), total_step: total
      })
      latent = new Float32Array(out.denoised_latent.data as Float32Array)
    }
    const wav = (await this.vocoder.run({ latent: new T('float32', latent, [1, latentDim, latentLength]) })).wav_tts.data as Float32Array
    return wav.slice(0, wavLength)
  }

  /** The example's cleanup: NFKD, no emoji, plain quotes and dashes, spacing, a final period, language tags. */
  static prepare(input: string, language: string): string {
    let text = [...input.normalize('NFKD')].filter((ch) => {
      const v = ch.codePointAt(0)!
      return !((v >= 0x1f300 && v <= 0x1faff) || (v >= 0x2600 && v <= 0x27bf) || (v >= 0x1f1e6 && v <= 0x1f1ff))
    }).join('')
    const replacements: [string, string][] = [
      ['–', '-'], ['‑', '-'], ['—', '-'], ['_', ' '], ['“', '"'], ['”', '"'], ['„', '"'],
      ['‘', "'"], ['’', "'"], ['‚', "'"], ['´', "'"], ['`', "'"], ['»', '"'], ['«', '"'],
      ['[', ' '], [']', ' '], ['|', ' '], ['/', ' '], ['#', ' '], ['→', ' '], ['←', ' '], ['*', ''],
      ['♥', ''], ['☆', ''], ['♡', ''], ['©', ''], ['\\', ''], ['@', ' at ']
    ]
    for (const [a, b] of replacements) text = text.replaceAll(a, b)
    for (const mark of [',', '.', '!', '?', ';', ':', "'"]) text = text.replaceAll(' ' + mark, mark)
    while (text.includes('""')) text = text.replaceAll('""', '"')
    while (text.includes("''")) text = text.replaceAll("''", "'")
    text = text.replace(/\s+/g, ' ').trim()
    const last = text.slice(-1)
    if (last && !'.!?;:,\'")]}…'.includes(last)) text += '.'
    return `<${language}>${text}</${language}>`
  }

  /** Paragraphs, then sentences, then words, so no piece is longer than `limit`. */
  static pieces(text: string, limit: number): string[] {
    const len = (s: string): number => [...s].length
    const pieces: string[] = []
    for (const paragraph of text.split('\n').map((p) => p.trim()).filter(Boolean)) {
      let current = ''
      const flush = (): void => { if (current) pieces.push(current); current = '' }
      for (const sentence of sentences(paragraph).map((s) => s.trim()).filter(Boolean)) {
        if (len(sentence) > limit) {
          flush()
          for (const word of sentence.split(' ')) {
            if (len(current) + len(word) + 1 > limit) flush()
            current += (current ? ' ' : '') + word
          }
          flush()
        } else {
          if (len(current) + len(sentence) + 1 > limit) flush()
          current += (current ? ' ' : '') + sentence
        }
      }
      flush()
    }
    return pieces
  }
}

export function concat(parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}
