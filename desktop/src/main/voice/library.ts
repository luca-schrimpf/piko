import { app } from 'electron'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ListenModelInfo, LocalModelInfo, VoiceLibraryState } from '@shared/api/voice'
import { broadcast } from '../ipc'
import { home, isMac } from '../platform'
import { supertonicLanguages } from './supertonic'

// Voice models Piko runs itself (LocalVoices.swift): downloaded once from Hugging Face (SHA-256 checked), then free and
// offline. Supertonic 3 (31 languages, 10 voices) and Pocket TTS by Kyutai (one model per language, 19 voices each).
// Qwen3-TTS needs MLX (Apple Silicon only) and is left out here.

export interface ModelFile { path: string; size: number; sha256?: string; source?: string }
/** What downloading and finding a model needs. */
export interface Downloadable { id: string; name: string; repo: string; revision: string; files: ModelFile[] }
export interface ListenModel extends Downloadable { blurb: string; license: string; encoder: string; decoder: string }
export interface Model {
  id: string; name: string; blurb: string; license: string; kind: 'supertonic' | 'pocket'
  languages: string[]; adjustableSpeed: boolean; repo: string; revision: string; files: ModelFile[]
  voices: { id: string; model: string; voiceID: string; name: string; detail: string }[]
}

const supertonic: Model = (() => {
  const styles = ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5']
  const sizes = [292_046, 292_423, 290_794, 291_808, 291_479, 291_748, 292_055, 290_198, 291_522, 291_469]
  return {
    id: 'supertonic3', name: 'Supertonic-3', blurb: '31 Sprachen mit Deutsch · 10 fertige Stimmen · sehr schnell',
    license: 'Modell von Supertone, Lizenz OpenRAIL-M', kind: 'supertonic', languages: supertonicLanguages, adjustableSpeed: true,
    repo: 'supertone-oss-archive/supertonic-3', revision: 'aafc6e32416a594460b32413efc49d7fe4ce6d46',
    files: [
      { path: 'onnx/tts.json', size: 8_253 },
      { path: 'onnx/unicode_indexer.json', size: 277_676 },
      { path: 'onnx/duration_predictor.onnx', size: 3_700_147, sha256: 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db' },
      { path: 'onnx/text_encoder.onnx', size: 36_416_150, sha256: 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff' },
      { path: 'onnx/vector_estimator.onnx', size: 256_534_781, sha256: '883ac868ea0275ef0e991524dc64f16b3c0376efd7c320af6b53f5b780d7c61c' },
      { path: 'onnx/vocoder.onnx', size: 101_424_195, sha256: '085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba' },
      ...styles.map((s, i) => ({ path: `voice_styles/${s}.json`, size: sizes[i] }))
    ],
    voices: styles.map((s) => {
      const female = s.startsWith('F')
      return { id: `supertonic3/${s}`, model: 'supertonic3', voiceID: s, name: (female ? 'Weiblich ' : 'Männlich ') + s.slice(1), detail: female ? 'Frauenstimme' : 'Männerstimme' }
    })
  }
})()

/** Short recordings from Kyutai's voice collection (only those free for commercial use: CC0, or CC BY with credit). */
const pocketVoices: [string, string, boolean, string, number, string, string][] = [
  ['alba', 'Alba', true, 'alba-mackenna/casual.wav', 958_542, '46264e83cb99115c3d210260e029117566d9c64f20266d10daa78107759ede3e', 'CC BY'],
  ['anna', 'Anna', true, 'vctk/p228_023_enhanced.wav', 804_630, '0a6de25cf12bf1540beb85979f306a92be81fecc051c547c5395e7e5237a3856', 'CC BY'],
  ['azelma', 'Azelma', true, 'vctk/p303_023_enhanced.wav', 823_852, '60e3d26cdf2efdec5df712152c839928f4d5522821e6554ae11fd96c57ab1026', 'CC BY'],
  ['caro_davy', 'Caro', true, 'voice-zero/caro_davy.wav', 743_528, '40c692c005a0268a7a5b6ebae348077d3dca6a86eb6b12bd36e343bbcd71b5f6', 'CC0'],
  ['eponine', 'Eponine', true, 'vctk/p262_023_enhanced.wav', 716_330, 'a13c27fb47627b05223691a0ef2974358a18c886e6c2f9d2762ff1d02c20926b', 'CC BY'],
  ['eve', 'Eve', true, 'vctk/p361_023_enhanced.wav', 671_872, '396e7cbd066b0f3fb6d67fa26e7904076958239d736d4390f15b5fe88feb14cd', 'CC BY'],
  ['fantine', 'Fantine', true, 'vctk/p244_023_enhanced.wav', 674_852, '5f07d4e2a3f20a15572aae885156b43ef3fc12ef3812996fd135680d9956448b', 'CC BY'],
  ['jane', 'Jane', true, 'vctk/p339_023_enhanced.wav', 759_340, '2f12e7f155eb3118f55425394f1b049e5b1b67bdc9b3932c8ba4521420aeb84a', 'CC BY'],
  ['mary', 'Mary', true, 'vctk/p333_023_enhanced.wav', 639_084, 'a35b0468382218e9f37a9a7494d1e4b74deaf18d7ced22265b4e325bb55c183f', 'CC BY'],
  ['vera', 'Vera', true, 'vctk/p229_023_enhanced.wav', 691_416, '309cf91a895830f15842b398f69a4962cb1f7e0bfab10e25dd27838e826c204b', 'CC BY'],
  ['marius', 'Marius', false, 'voice-donations/Selfie.wav', 480_044, '076968c3122520f3412eb7090e8c1c3f75fe57be1e24a2f96465583d84c71e16', 'CC0'],
  ['javert', 'Javert', false, 'voice-donations/Butter.wav', 480_044, 'b889e080eec3efa824bddaf875b4f531d75464f88128d08941ae648d9d3ade70', 'CC0'],
  ['bill_boerst', 'Bill', false, 'voice-zero/bill_boerst.wav', 955_496, 'be4815e4fb760ba1b78117545a260cce4a4c124c7657bc5c6127a0fef8ba661f', 'CC0'],
  ['charles', 'Charles', false, 'vctk/p254_023_enhanced.wav', 639_272, '6b681a429198f16e378d53bccb08d06939da7b00144a7696111d4f8f76be7756', 'CC BY'],
  ['george', 'George', false, 'vctk/p315_023_enhanced.wav', 642_692, '29a41f93bf5236e5b21501091d7774c255d5f3d4e62fa4f9fdf0a92a793c84ae', 'CC BY'],
  ['michael', 'Michael', false, 'vctk/p360_023_enhanced.wav', 751_140, 'b6743e9195e5e3fd34fe9d1633ae93f7ffab787b249e45f6467d7d6f7a6ee6ad', 'CC BY'],
  ['paul', 'Paul', false, 'vctk/p259_023_enhanced.wav', 717_182, '7aba504fe0b3b16478b69eb27ce6007e3cb42b0c1915b5f1c6a6024ae37d679b', 'CC BY'],
  ['peter_yearsley', 'Peter', false, 'voice-zero/peter_yearsley.wav', 524_448, 'fbb3920fda7ae26a5a8b317ffcae1d55c0bd5d89d075205f5a52b1e924b83f51', 'CC0'],
  ['stuart_bell', 'Stuart', false, 'voice-zero/stuart_bell.wav', 745_776, '00c7baeb2fb7a8c1c6198e045b5e853a7ccc04002a51a09b4be3dd7c96994f73', 'CC0']
]

function pocket(language: string, bundle: string, name: string, blurb: string, files: [string, number, string?][]): Model {
  const id = 'pocket-' + language
  const voicesRepo = 'https://huggingface.co/kyutai/tts-voices/resolve/323332d33f997de8394f24a193e1a76df720e01a/'
  return {
    id, name, blurb, kind: 'pocket', languages: [language], adjustableSpeed: false,
    license: 'Modell und Stimmen von Kyutai, CC BY 4.0 / CC0 – frei auch für Videos, bitte „Kyutai“ nennen',
    repo: 'KevinAHM/pocket-tts-onnx', revision: '58a6d00cf13d239b6748cb0769f35c580a8f606c',
    files: [
      ...files.map(([p, size, sha256]) => ({ path: `onnx/${bundle}/${p}`, size, sha256 })),
      ...pocketVoices.map(([v, , , path, size, sha256]) => ({ path: `voices/${v}.wav`, size, sha256, source: voicesRepo + path }))
    ],
    voices: pocketVoices.map(([v, n, female, , , , lic]) => ({ id: `${id}/${v}`, model: id, voiceID: v, name: n, detail: (female ? 'Frauenstimme' : 'Männerstimme') + ' · ' + lic }))
  }
}

const pocketGerman = pocket('de', 'german', 'Pocket TTS Deutsch', 'Sehr natürliches Deutsch · 19 Stimmen · ideal für Videos', [
  ['bundle.json', 24_362],
  ['tokenizer.model', 59_837, '389079b9c67cd17ff1c565d53bc695df390b4ca8abf2300947e659585edd9d2a'],
  ['bos_before_voice.npy', 4_224, '8c866aec4bcd5f0e6ca788f4b24eacba799b02262905e9f5d6f967409872f8df'],
  ['text_conditioner.onnx', 16_388_344, 'a004c74047bc1c4208f6ca150c6337fb541ab03e154493f456d43baa0fd469f1'],
  ['flow_lm_main_int8.onnx', 76_341_079, '3d5e9cd303ecd26fc75b91e2766bce6de3d274d397d3ee9a392f6299366681ef'],
  ['flow_lm_flow_int8.onnx', 9_962_530, '2b0eb8381c49672ac1050c50221db02033b5dc6c346ab45c67bd05344257f06c'],
  ['mimi_decoder_int8.onnx', 22_684_077, '3fe868810d66fa0c26bb3ae0d5ee65cae83028c0fe83398bcf3d96478f68083b'],
  ['mimi_encoder.onnx', 39_768_446, '71a00b2c6270af5f99389609bcd3d4682bf692fccb8f0ff9b21c3d2e473a204b']
])

const pocketEnglish = pocket('en', 'english_2026-04', 'Pocket TTS English', 'Natural English · 19 voices · great for videos', [
  ['bundle.json', 24_381],
  ['tokenizer.model', 59_339, 'd461765ae179566678c93091c5fa6f2984c31bbe990bf1aa62d92c64d91bc3f6'],
  ['bos_before_voice.npy', 4_224, 'f46edf4f7007b7ba4ea58831f49d003e59e167b4641c44bb3addfe9231a780b1'],
  ['text_conditioner.onnx', 16_388_344, '4ecee995fb69f85c7a7493d11f7b5ee15d9950facc7ab3f5c9c49ef1e03847bb'],
  ['flow_lm_main_int8.onnx', 76_341_079, 'f9bd8106b79a0192c1c43399ab938fb24900a95c1c599870d75a884e99000116'],
  ['flow_lm_flow_int8.onnx', 9_962_530, '3dd781ee5abee9e195320bf0106bebd6372a852b3b36352524ee78b40554635d'],
  ['mimi_decoder_int8.onnx', 22_684_077, '3630450a3297a101792a6ac66619ebc70ab916b265e6220c2afaef8b1673f925'],
  ['mimi_encoder.onnx', 39_768_446, '853e2ca623b8782d94c3745ec6133bfdff7ce33d9b11128bd29ea03f28d76e3d']
])

export const models: Model[] = [pocketGerman, pocketEnglish, supertonic]
export const modelById = (id: string): Model | undefined => models.find((m) => m.id === id)

// Speech recognition for dictation (Whisper, MIT licence; ONNX exports by onnx-community). Same download and folders
// as the voices, but not listed among them.
/** Sizes of config.json, generation_config.json, preprocessor_config.json, vocab.json, added_tokens.json; then the ONNX files. */
const whisperFiles = (sizes: number[], onnx: ModelFile[]): ModelFile[] => [
  ...['config.json', 'generation_config.json', 'preprocessor_config.json', 'vocab.json', 'added_tokens.json'].map((path, i) => ({ path, size: sizes[i] })),
  { path: 'merges.txt', size: 493_869 }, ...onnx
]
export const listenModels: ListenModel[] = [
  {
    id: 'whisper-small', name: 'Whisper Small', blurb: 'Schnell · gut für Diktat · 99 Sprachen mit Deutsch',
    license: 'Modell von OpenAI, Lizenz MIT',
    repo: 'onnx-community/whisper-small', revision: '36050c46d777d46dc4b5f43f6d90574fc38f8732',
    encoder: 'onnx/encoder_model_quantized.onnx', decoder: 'onnx/decoder_model_merged_quantized.onnx',
    files: whisperFiles([2_227, 3_893, 339, 1_036_584, 34_604], [
      { path: 'onnx/encoder_model_quantized.onnx', size: 92_326_160, sha256: 'a43a83f3c5361cd591cfa7c36f14b43cf7cb22f47a415cc14a8d557be800fa92' },
      { path: 'onnx/decoder_model_merged_quantized.onnx', size: 156_750_845, sha256: 'ec07c3cbb64172c39791e26ee870a65ac22b458c36722bfe2776b3dbf741e0c9' }
    ])
  },
  {
    id: 'whisper-turbo', name: 'Whisper Large v3 Turbo', blurb: 'Genauer bei Namen, Akzenten und Lärm · braucht ein paar Sekunden länger',
    license: 'Modell von OpenAI, Lizenz MIT',
    repo: 'onnx-community/whisper-large-v3-turbo', revision: '360ebcde2559d60bb474678be3c1de9ef347d01a',
    encoder: 'onnx/encoder_model_q4.onnx', decoder: 'onnx/decoder_model_merged_q4.onnx',
    files: whisperFiles([1_332, 3_897, 340, 1_036_558, 34_648], [
      { path: 'onnx/encoder_model_q4.onnx', size: 424_942_775, sha256: '7e64b20dd7b556cb7a2c1c65d9fbf31af985323c006f993d2a9dd10083547d78' },
      { path: 'onnx/decoder_model_merged_q4.onnx', size: 334_147_222, sha256: '8b933ac24074a24a1635084d06a4ed37e387ef22d980f184a5fc27418e9ceeb8' }
    ])
  }
]
const anyModel = (id: string): Downloadable | undefined => modelById(id) ?? listenModels.find((m) => m.id === id)
export const bytesOf = (m: Downloadable): number => m.files.reduce((n, f) => n + f.size, 0)

/** "supertonic3/M1" → ["supertonic3", "M1"]; anything else → Supertonic's M1 (LocalVoices.split). */
export function splitVoice(stored: string): [string, string] {
  const i = stored.indexOf('/')
  if (i > 0) {
    const model = modelById(stored.slice(0, i)), voice = stored.slice(i + 1)
    if (model?.voices.some((v) => v.voiceID === voice)) return [model.id, voice]
  }
  return [supertonic.id, 'M1']
}
export function voiceByStored(stored: string): Model['voices'][number] | undefined {
  const i = stored.indexOf('/')
  return i > 0 ? modelById(stored.slice(0, i))?.voices.find((v) => v.voiceID === stored.slice(i + 1)) : undefined
}

// MARK: - Folders

/** Our own library: userData/Stimmen. */
export const base = (): string => join(app.getPath('userData'), 'Stimmen')
/** The Swift app's library on the Mac, used read-only. */
const sharedBase = (): string | null => (isMac ? join(home, 'Library', 'Application Support', 'Piko', 'Stimmen') : null)

const complete = (folder: string, m: Downloadable): boolean =>
  m.files.every((f) => { try { return statSync(join(folder, ...f.path.split('/'))).size === f.size } catch { return false } })

/** Where a model is installed (ours first, then the Mac app's), or null. */
export function folderOf(m: Downloadable): string | null {
  const own = join(base(), m.id)
  if (complete(own, m)) return own
  const s = sharedBase()
  if (s && complete(join(s, m.id), m)) return join(s, m.id)
  return null
}
export const isShared = (m: Downloadable): boolean => { const f = folderOf(m); return !!f && !f.startsWith(base()) }

// MARK: - State and downloads

const state: VoiceLibraryState = { installed: [], downloading: {}, problem: null, previewing: null, previewLoading: false }
const downloads = new Map<string, AbortController>()
let lastSent = 0

export function libraryState(): VoiceLibraryState { return { ...state, downloading: { ...state.downloading } } }
export function refresh(): void { state.installed = [...models, ...listenModels].filter((m) => folderOf(m) !== null).map((m) => m.id); emit() }
export function emit(force = true): void {
  const now = Date.now()
  if (!force && now - lastSent < 200) return
  lastSent = now
  broadcast('voice.library', libraryState())
}
export function setProblem(p: string | null): void { state.problem = p; emit() }
export function setPreview(previewing: string | null, loading: boolean): void { state.previewing = previewing; state.previewLoading = loading; emit() }

export function infos(): LocalModelInfo[] {
  return models.map((m) => ({
    id: m.id, name: m.name, blurb: m.blurb, license: m.license, kind: m.kind, languages: m.languages,
    adjustableSpeed: m.adjustableSpeed, bytes: bytesOf(m), voices: m.voices.map(({ id, voiceID, name, detail }) => ({ id, voiceID, name, detail })),
    installed: state.installed.includes(m.id), shared: isShared(m)
  }))
}

export function listenInfos(): ListenModelInfo[] {
  return listenModels.map((m) => ({ id: m.id, name: m.name, blurb: m.blurb, license: m.license, bytes: bytesOf(m), installed: state.installed.includes(m.id) }))
}

const urlOf = (m: Downloadable, f: ModelFile): string => f.source ?? `https://huggingface.co/${m.repo}/resolve/${m.revision}/${f.path}`

async function sha256(path: string): Promise<string> {
  const h = createHash('sha256')
  await pipeline(createReadStream(path), h)
  return h.digest('hex')
}

export function download(id: string): void {
  const m = anyModel(id)
  if (!m || downloads.has(id) || state.installed.includes(id)) return
  const abort = new AbortController()
  downloads.set(id, abort)
  state.problem = null
  state.downloading[id] = 0
  emit()
  void (async () => {
    const partial = join(base(), m.id + '.partial')
    try {
      mkdirSync(partial, { recursive: true })
      let done = 0
      for (const f of m.files) {
        if (abort.signal.aborted) throw new DOMException('abgebrochen', 'AbortError')
        const target = join(partial, ...f.path.split('/'))
        mkdirSync(dirname(target), { recursive: true })
        let size = existsSync(target) ? statSync(target).size : -1
        if (size !== f.size) {
          const res = await fetch(urlOf(m, f), { signal: abort.signal, redirect: 'follow' })
          if (!res.ok || !res.body) throw new Error(`Server antwortete mit ${res.status}.`)
          const before = done
          let got = 0
          const counter = new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, ctl) { got += chunk.byteLength; state.downloading[id] = before + got; emit(false); ctl.enqueue(chunk) }
          })
          await pipeline(Readable.fromWeb(res.body.pipeThrough(counter) as never), createWriteStream(target + '.tmp'), { signal: abort.signal })
          renameSync(target + '.tmp', target)
          size = statSync(target).size
          if (f.sha256 && (await sha256(target)) !== f.sha256) {
            rmSync(target, { force: true })
            throw new Error(`${f.path} kam beschädigt an – bitte noch mal laden.`)
          }
        }
        done += f.size
        state.downloading[id] = done
        emit(false)
      }
      const folder = join(base(), m.id)
      rmSync(folder, { recursive: true, force: true })
      renameSync(partial, folder)
    } catch (e) {
      if ((e as Error).name !== 'AbortError' && !abort.signal.aborted) state.problem = `Download von ${m.name} nicht geklappt: ${(e as Error).message}`
    } finally {
      downloads.delete(id)
      delete state.downloading[id]
      refresh()
    }
  })()
}

export function cancelDownload(id: string): void { downloads.get(id)?.abort() }

/** Removes our copy (a model from the Mac app's folder stays there). */
export function remove(id: string): void {
  const m = anyModel(id)
  if (!m) return
  rmSync(join(base(), m.id), { recursive: true, force: true })
  rmSync(join(base(), m.id + '.partial'), { recursive: true, force: true })
  refresh()
}
