import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type * as Ort from 'onnxruntime-node'
import { Cancelled, concat, loadOrt, session } from './supertonic'

// Kokoro 82M (hexgrad, Apache 2.0) on ONNX Runtime, on the CPU: English voices for Mac and Windows. Electron only (the
// Swift app has no Kokoro). Text → phonemes with eSpeak NG (the "phonemizer" package: eSpeak compiled to WebAssembly,
// nothing native) → token ids → the model, with one 256-number style row per voice and input length → 24 kHz mono.
// Text clean-up and phoneme fixes follow kokoro-js 1.2.1 (Apache 2.0, by hexgrad and Xenova).

/** eSpeak voice per Kokoro voice prefix: "a…" American, "b…" British English. */
const espeakLanguage = (voice: string): string => (voice.startsWith('b') ? 'en' : 'en-us')

/** The model takes at most 512 tokens including the two "$" around them. */
const MAX_TOKENS = 510

type Phonemize = (text: string, language?: string) => Promise<string[]>
let phonemizer: Promise<Phonemize> | null = null
const loadPhonemizer = (): Promise<Phonemize> =>
  (phonemizer ??= import('phonemizer').then((m) => (m as unknown as { phonemize: Phonemize }).phonemize))

// MARK: Text clean-up (kokoro-js normalize)

function splitNumber(n: string): string {
  if (n.includes('.')) return n
  if (n.includes(':')) {
    const [h, m] = n.split(':').map(Number)
    return m === 0 ? `${h} o'clock` : m < 10 ? `${h} oh ${m}` : `${h} ${m}`
  }
  const year = parseInt(n.slice(0, 4), 10)
  if (year < 1100 || year % 1000 < 10) return n
  const left = n.slice(0, 2), right = parseInt(n.slice(2, 4), 10), s = n.endsWith('s') ? 's' : ''
  if (year % 1000 >= 100 && year % 1000 <= 999) {
    if (right === 0) return `${left} hundred${s}`
    if (right < 10) return `${left} oh ${right}${s}`
  }
  return `${left} ${right}${s}`
}

function money(m: string): string {
  const unit = m[0] === '$' ? 'dollar' : 'pound'
  if (isNaN(Number(m.slice(1)))) return `${m.slice(1)} ${unit}s`
  if (!m.includes('.')) return `${m.slice(1)} ${unit}${m.slice(1) === '1' ? '' : 's'}`
  const [whole, part] = m.slice(1).split('.')
  const cents = parseInt(part.padEnd(2, '0'), 10)
  const small = m[0] === '$' ? (cents === 1 ? 'cent' : 'cents') : cents === 1 ? 'penny' : 'pence'
  return `${whole} ${unit}${whole === '1' ? '' : 's'} and ${cents} ${small}`
}

const pointNumber = (n: string): string => { const [a, b] = n.split('.'); return `${a} point ${b.split('').join(' ')}` }

function normalize(text: string): string {
  return text
    .replace(/[‘’]/g, "'").replace(/«/g, '“').replace(/»/g, '”').replace(/[“”]/g, '"').replace(/\(/g, '«').replace(/\)/g, '»')
    .replace(/[^\S \n]/g, ' ').replace(/  +/, ' ').replace(/(?<=\n) +(?=\n)/g, '')
    .replace(/\bD[Rr]\.(?= [A-Z])/g, 'Doctor').replace(/\b(?:Mr\.|MR\.(?= [A-Z]))/g, 'Mister')
    .replace(/\b(?:Ms\.|MS\.(?= [A-Z]))/g, 'Miss').replace(/\b(?:Mrs\.|MRS\.(?= [A-Z]))/g, 'Mrs')
    .replace(/\betc\.(?! [A-Z])/gi, 'etc').replace(/\b(y)eah?\b/gi, "$1e'a")
    .replace(/\d*\.\d+|\b\d{4}s?\b|(?<!:)\b(?:[1-9]|1[0-2]):[0-5]\d\b(?!:)/g, splitNumber)
    .replace(/(?<=\d),(?=\d)/g, '')
    .replace(/[$£]\d+(?:\.\d+)?(?: hundred| thousand| (?:[bm]|tr)illion)*\b|[$£]\d+\.\d\d?\b/gi, money)
    .replace(/\d*\.\d+/g, pointNumber).replace(/(?<=\d)-(?=\d)/g, ' to ').replace(/(?<=\d)S/g, ' S')
    .replace(/(?<=[BCDFGHJ-NP-TV-Z])'?s\b/g, "'S").replace(/(?<=X')S\b/g, 's')
    .replace(/(?:[A-Za-z]\.){2,} [a-z]/g, (m) => m.replace(/\./g, '-')).replace(/(?<=[A-Z])\.(?=[A-Z])/gi, '-')
    .trim()
}

/** Punctuation stays as it is (the model pauses on it); everything between goes through eSpeak. */
const punctuation = /(\s*[;:,.!?¡¿—…"«»“”(){}[\]]+\s*)+/g

async function phonemes(text: string, voice: string): Promise<string> {
  const phonemize = await loadPhonemizer()
  const language = espeakLanguage(voice)
  const clean = normalize(text)
  const parts: { punct: boolean; text: string }[] = []
  let at = 0
  for (const m of clean.matchAll(punctuation)) {
    if (at < m.index) parts.push({ punct: false, text: clean.slice(at, m.index) })
    if (m[0].length) parts.push({ punct: true, text: m[0] })
    at = m.index + m[0].length
  }
  if (at < clean.length) parts.push({ punct: false, text: clean.slice(at) })
  const said = (await Promise.all(parts.map(async (p) => (p.punct ? p.text : (await phonemize(p.text, language)).join(' '))))).join('')
  let out = said
    .replace(/kəkˈoːɹoʊ/g, 'kˈoʊkəɹoʊ').replace(/kəkˈɔːɹəʊ/g, 'kˈəʊkəɹəʊ').replace(/ʲ/g, 'j').replace(/r/g, 'ɹ').replace(/x/g, 'k')
    .replace(/ɬ/g, 'l').replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, ' ').replace(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, 'z')
  if (language === 'en-us') out = out.replace(/(?<=nˈaɪn)ti(?!ː)/g, 'di')
  return out.trim()
}

// MARK: Engine

export class Kokoro {
  readonly sampleRate = 24_000
  private voices = new Map<string, Float32Array>()

  private constructor(private readonly folder: string, private readonly model: Ort.InferenceSession, private readonly vocab: Record<string, number>) {}

  static async load(folder: string, modelFile: string): Promise<Kokoro> {
    const tokenizer = JSON.parse(readFileSync(join(folder, 'tokenizer.json'), 'utf8')) as { model: { vocab: Record<string, number> } }
    const model = await session(join(folder, ...modelFile.split('/')))
    return new Kokoro(folder, model, tokenizer.model.vocab)
  }

  /** A voice: 510 style rows of 256 numbers, one per input length. */
  private voice(id: string): Float32Array {
    let v = this.voices.get(id)
    if (!v) {
      const data = readFileSync(join(this.folder, 'voices', `${id}.bin`))
      v = new Float32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
      this.voices.set(id, v)
    }
    return v
  }

  private ids(said: string): number[] { return [...said].map((c) => this.vocab[c]).filter((n): n is number => n !== undefined) }

  /** Mono samples. `speed` 1 = normal. Sentence by sentence, so long texts stay under the model's limit. */
  async speak(text: string, voiceId: string, speed: number, cancelled: () => boolean): Promise<Float32Array> {
    const ort = await loadOrt()
    const style = this.voice(voiceId)
    const out: Float32Array[] = []
    for (const piece of await this.pieces(text, voiceId)) {
      if (cancelled()) throw new Cancelled()
      const ids = [0, ...piece, 0]
      const row = Math.min(Math.max(ids.length - 2, 0), 509) * 256
      const result = await this.model.run({
        input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
        style: new ort.Tensor('float32', style.slice(row, row + 256), [1, 256]),
        speed: new ort.Tensor('float32', new Float32Array([speed]), [1])
      })
      if (out.length) out.push(new Float32Array(Math.round(this.sampleRate * 0.12)))
      out.push(result.waveform.data as Float32Array)
    }
    return concat(out)
  }

  /** Token ids per take: whole sentences joined up to about 300 tokens, a sentence over the limit cut between words. */
  private async pieces(text: string, voiceId: string): Promise<number[][]> {
    const clean = text.replace(/\s+/g, ' ').trim()
    const out: number[][] = []
    let current: number[] = []
    const space = this.vocab[' ']
    const push = (): void => { if (current.length) out.push(current); current = [] }
    for (const s of new Intl.Segmenter('en', { granularity: 'sentence' }).segment(clean)) {
      const sentence = s.segment.trim()
      if (!sentence) continue
      let ids = this.ids(await phonemes(sentence, voiceId))
      if (!ids.length) continue
      if (current.length && current.length + ids.length + 1 > 300) push()
      if (ids.length > MAX_TOKENS) {
        push()
        // Too long for one take: cut at the last space before the limit.
        while (ids.length > MAX_TOKENS) {
          let cut = ids.lastIndexOf(space, MAX_TOKENS)
          if (cut <= 0) cut = MAX_TOKENS
          out.push(ids.slice(0, cut))
          ids = ids.slice(cut + (ids[cut] === space ? 1 : 0))
        }
      }
      current = current.length ? [...current, space, ...ids] : ids
    }
    push()
    return out
  }
}
