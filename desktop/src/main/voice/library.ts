import { app } from 'electron'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { QWEN_REFERENCE_MODEL, type ListenModelInfo, type LocalModelInfo, type VoiceLibraryState } from '@shared/api/voice'
import { broadcast } from '../ipc'
import { settings } from '../db'
import { home, isMac } from '../platform'
import { qwenDesignVoices, qwenSupported } from './qwen'
import { supertonicLanguages } from './supertonic'

// Voice models Piko runs itself (LocalVoices.swift): downloaded once from Hugging Face (SHA-256 checked), then free and
// offline. Supertonic 3 (31 languages, 10 voices), Pocket TTS by Kyutai (one model per language, 19 voices each), Kokoro
// (English, 28 voices, Electron only) and,
// on Apple-Silicon Macs only, Qwen3-TTS (runs in the piko-qwen helper on MLX, see qwen.ts). Also the user's own models
// ("Eigenes Modell hinzufügen", Mac with Apple chip): a folder on this computer or a Hugging Face link, run by the same helper.

export interface ModelFile { path: string; size: number; sha256?: string; source?: string }
/** What downloading and finding a model needs. */
export interface Downloadable { id: string; name: string; repo: string; revision: string; files: ModelFile[] }
export interface ListenModel extends Downloadable { blurb: string; license: string; encoder: string; decoder: string }
export type ModelKind = 'supertonic' | 'pocket' | 'kokoro' | 'qwen' | 'qwenDesign' | 'custom'
/** Kokoro's model file (8-bit, 92 MB; about as good as the full one and quick on the CPU). */
export const KOKORO_MODEL = 'onnx/model_quantized.onnx'
export interface Model {
  id: string; name: string; blurb: string; license: string; kind: ModelKind
  languages: string[]; adjustableSpeed: boolean; repo: string; revision: string; files: ModelFile[]
  voices: { id: string; model: string; voiceID: string; name: string; detail: string }[]
  /** Own model used where it lies (a folder the user picked); never deleted by Piko. */
  path?: string
  /** Own model: how the voice is given to it (Qwen3-TTS kinds take a speaker or a description). */
  custom?: { type: string; speakers: string[] }
}
export const supportsVoiceReference = (m: Model): boolean =>
  m.kind === 'qwenDesign' || m.kind === 'qwen' || m.custom?.type === 'voice_design' || m.custom?.type === 'custom_voice'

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

// MARK: Kokoro (English, Mac and Windows)

/** Kokoro's English voices, best rated first (grades from the model card): id, name, female, grade, SHA-256 of the 522 KB file. */
const kokoroVoices: [string, string, boolean, string, string][] = [
  ['af_heart', 'Heart', true, 'A', 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b'],
  ['af_bella', 'Bella', true, 'A-', 'f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b'],
  ['af_nicole', 'Nicole', true, 'B-', 'cd2191ab31b914ed7b318416b0e4440fdf392ddad9106a060819aa600a64f59a'],
  ['af_aoede', 'Aoede', true, 'C+', '4a004c33430762e2461eedb2013fad808ef4ab3121f5300f554476caf58d8361'],
  ['af_kore', 'Kore', true, 'C+', '9be5221b6a941c04b561959b8ff0b06e809444dcc4ab7e75a7b23606f691819e'],
  ['af_sarah', 'Sarah', true, 'C+', '4409fbc125afabacc615d94db5398d847006a737b0247d6892b7a9a0007a2f0a'],
  ['af_alloy', 'Alloy', true, 'C', 'c4a6b876047fd7fb472edf4ebd63cfac7c3b958a7cae7c106e8f038ca6308c45'],
  ['af_nova', 'Nova', true, 'C', '18778272caa0d0eebaea251c35fd635f038434f9eee5e691d02a174bd328414f'],
  ['af_sky', 'Sky', true, 'C-', '4435255c9744f3f31659e0d714ab7689bf65d9e77ec1cce060f083912614f0b9'],
  ['af_jessica', 'Jessica', true, 'D', 'a240a5e3c15b43563d6e923bdca8ef5613a23471d9b77653694012435df23bd8'],
  ['af_river', 'River', true, 'D', '00a2bcf82b1d86e8f19902ede58c65ccf6c0e43b44b7d74fad54e5d8933c9c30'],
  ['am_fenrir', 'Fenrir', false, 'C+', 'c27989f741f7ee34d273a39d8a595cc0837d35f5ced9a29b7cc162614616df43'],
  ['am_michael', 'Michael', false, 'C+', '1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1'],
  ['am_puck', 'Puck', false, 'C+', 'fcf73c989033e9233e0b98713eca600c8c74dcc1614b37009d5450ff4a2274a0'],
  ['am_echo', 'Echo', false, 'D', '3968b92c3c4cd1c4416dbded36c13eaa388a90d5788d02a13e4d781f5f8cf3c3'],
  ['am_eric', 'Eric', false, 'D', 'e8b5be17edd1e3636901ce7598baafe2dc8dd8ff707a0c23bf9e461add7e2832'],
  ['am_liam', 'Liam', false, 'D', '52403be32fd047c6a44517cb0bcd6b134f2a18baa73e70ef41651e0eab921ade'],
  ['am_onyx', 'Onyx', false, 'D', 'da5d135b424164916d75a68ffb4c2abce3d7d5ccc82dd1ee6cf447ce286145e6'],
  ['am_santa', 'Santa', false, 'D-', '61150cf726ab6c5ed7a99f90a304f91f5a72c00c592e89ec94e5df11c319227a'],
  ['am_adam', 'Adam', false, 'F+', '162b035ed91cfc48b6046982184c645f72edcdd1b82843347f605d7bf7b15716'],
  ['bf_emma', 'Emma', true, 'B-', '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73'],
  ['bf_isabella', 'Isabella', true, 'C', '3754352c4aaa46d17f27654ab7518d65b62ad6163a0f55a5f4330c2da2c4e94f'],
  ['bf_alice', 'Alice', true, 'D', '08afa6ba24da61ea5e8efa139e5aadc938d83f0a6da5a900adaf763ac1da5573'],
  ['bf_lily', 'Lily', true, 'D', '5e0ee32ebe64a467124976b14e69590746f1c4ce41a12b587a50c862edfea335'],
  ['bm_fable', 'Fable', false, 'C', 'f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1'],
  ['bm_george', 'George', false, 'C', 'c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc'],
  ['bm_lewis', 'Lewis', false, 'D+', 'b8f671cef828c30e66fdf0b0756a76bba58f6bb3398cbbf27058642acbcedb97'],
  ['bm_daniel', 'Daniel', false, 'D', '6b3194bbceffb746733cbc22c8f593dd44e401a71d53895a2dca891bc595a1e8']
]

const kokoro: Model = {
  id: 'kokoro-en', name: 'Kokoro English', kind: 'kokoro', languages: ['en'], adjustableSpeed: true,
  blurb: 'Sehr natürliches Englisch (US und UK) · 28 Stimmen · schnell, auch auf Windows',
  license: 'Modell und Stimmen von hexgrad, Apache 2.0 – frei auch für Videos',
  repo: 'onnx-community/Kokoro-82M-v1.0-ONNX', revision: '1939ad2a8e416c0acfeecc08a694d14ef25f2231',
  files: [
    { path: 'tokenizer.json', size: 3_497 },
    { path: KOKORO_MODEL, size: 92_361_116, sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478' },
    ...kokoroVoices.map(([v, , , , sha256]) => ({ path: `voices/${v}.bin`, size: 522_240, sha256 }))
  ],
  voices: kokoroVoices.map(([v, name, female, grade]) => ({
    id: `kokoro-en/${v}`, model: 'kokoro-en', voiceID: v, name,
    detail: `${female ? 'Frauenstimme' : 'Männerstimme'} · ${v.startsWith('b') ? 'britisch' : 'amerikanisch'} · Note ${grade}`
  }))
}

// MARK: Qwen3-TTS (Mac with Apple chip)

const qwenLanguages = ['de', 'en', 'fr', 'es', 'it', 'pt', 'ru', 'ja', 'ko', 'zh']
const qwenLicense = 'Modell von Alibaba Qwen, Apache 2.0 – frei auch für Videos'
/** Both Qwen models share their files except config.json and the weights. */
const qwenFiles = (config: number, weights: string): ModelFile[] => [
  { path: 'config.json', size: config },
  { path: 'generation_config.json', size: 245 },
  { path: 'merges.txt', size: 1_671_839 },
  { path: 'model.safetensors', size: 2_393_308_931, sha256: weights },
  { path: 'model.safetensors.index.json', size: 71_786 },
  { path: 'preprocessor_config.json', size: 127 },
  { path: 'tokenizer_config.json', size: 7_344 },
  { path: 'vocab.json', size: 2_776_833 },
  { path: 'speech_tokenizer/config.json', size: 2_336 },
  { path: 'speech_tokenizer/configuration.json', size: 76 },
  { path: 'speech_tokenizer/preprocessor_config.json', size: 234 },
  { path: 'speech_tokenizer/model.safetensors', size: 682_293_092, sha256: '836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258' }
]

const qwenDesign: Model = {
  id: 'qwen3-tts-design', name: 'Qwen3-TTS Stimmdesign', kind: 'qwenDesign', languages: qwenLanguages, adjustableSpeed: false,
  blurb: 'Deutsch ohne Akzent · 6 feste Stimmen (3 Frauen, 3 Männer) oder eine eigene nach Beschreibung · braucht 16 GB Arbeitsspeicher',
  license: qwenLicense, repo: 'mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit', revision: 'f90d617701d9f7f4ca499291e0b57f2b3c2fd2ee',
  files: qwenFiles(5_437, '1a84179d87c972353ccdd9b48f3c4422509b3d1b11030d32358312fb0f3800d7'),
  voices: [
    ...qwenDesignVoices.map((v) => ({ id: `qwen3-tts-design/${v.id}`, model: 'qwen3-tts-design', voiceID: v.id, name: v.name, detail: (v.female ? 'Frauenstimme' : 'Männerstimme') + ' · ' + v.detail })),
    { id: 'qwen3-tts-design/design', model: 'qwen3-tts-design', voiceID: 'design', name: 'Eigene Stimme', detail: 'klingt, wie du sie unter „Stimme beschreiben“ beschreibst' }
  ]
}

const qwenCustom: Model = (() => {
  const speakers: [string, string, boolean, string][] = [
    ['ryan', 'Ryan', false, 'Englisch'], ['aiden', 'Aiden', false, 'Englisch'], ['serena', 'Serena', true, 'Chinesisch'],
    ['vivian', 'Vivian', true, 'Chinesisch'], ['uncle_fu', 'Uncle Fu', false, 'Chinesisch'], ['ono_anna', 'Ono Anna', true, 'Japanisch'],
    ['sohee', 'Sohee', true, 'Koreanisch']
  ]
  return {
    id: 'qwen3-tts-1.7b', name: 'Qwen3-TTS 1.7B', kind: 'qwen', languages: qwenLanguages, adjustableSpeed: false,
    blurb: 'Höchste Qualität, spielt Emotionen nach Anweisung · 10 Sprachen · 7 Stimmen · braucht 16 GB Arbeitsspeicher',
    license: qwenLicense, repo: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit', revision: '41d3337e8b7f2843a75841595fc14e4b9a7a4b96',
    files: qwenFiles(6_058, 'b696f4bf45f54497b6de758981e76f1410bd68af05a657477dee466b0202df1a'),
    voices: speakers.map(([id, name, female, native]) => ({ id: `qwen3-tts-1.7b/${id}`, model: 'qwen3-tts-1.7b', voiceID: id, name, detail: `${female ? 'Frauenstimme' : 'Männerstimme'} · Muttersprache ${native}` }))
  }
})()

const builtIn: Model[] = [pocketGerman, qwenDesign, qwenCustom, pocketEnglish, kokoro, supertonic]

// MARK: Own models ("Eigenes Modell hinzufügen")

/** Settings key: the user's own voice models (Electron only; the Mac app has none). */
export const customModelsKey = 'customVoiceModels'
export interface CustomModelEntry {
  id: string; name: string; type: string; speakers: string[]
  /** A folder used where it lies … */
  path?: string
  /** … or a Hugging Face repo downloaded into our library. */
  repo?: string; revision?: string; files?: ModelFile[]
}

function customModel(e: CustomModelEntry): Model {
  const voices = e.type === 'voice_design'
    ? [{ voiceID: 'design', name: 'Eigene Stimme', detail: 'klingt, wie du sie unter „Stimme beschreiben“ beschreibst' }]
    : e.speakers.length
      ? e.speakers.map((s) => ({ voiceID: s, name: s.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' '), detail: 'Stimme aus dem Modell' }))
      : [{ voiceID: 'standard', name: 'Standard', detail: 'die Stimme des Modells' }]
  return {
    id: e.id, name: e.name, kind: 'custom', languages: qwenLanguages, adjustableSpeed: false,
    blurb: e.path ? `Eigenes Modell aus ${e.path}` : `Eigenes Modell von Hugging Face (${e.repo})`,
    license: 'Lizenz laut Modell – bitte selbst prüfen', repo: e.repo ?? '', revision: e.revision ?? 'main', files: e.files ?? [],
    path: e.path, custom: { type: e.type, speakers: e.speakers },
    voices: voices.map((v) => ({ id: `${e.id}/${v.voiceID}`, model: e.id, ...v }))
  }
}

export const customEntries = (): CustomModelEntry[] => (qwenSupported ? settings.get<CustomModelEntry[]>(customModelsKey, []) ?? [] : [])

/** Every voice model offered on this computer: Qwen3-TTS and own models only on a Mac with Apple chip. */
export function allModels(): Model[] {
  const own = customEntries().map(customModel)
  return [...builtIn.filter((m) => qwenSupported || (m.kind !== 'qwen' && m.kind !== 'qwenDesign')), ...own]
}
export const modelById = (id: string): Model | undefined => allModels().find((m) => m.id === id)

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
export const qwenReferenceModel: Downloadable = {
  id: QWEN_REFERENCE_MODEL, name: 'Qwen3-TTS Referenzmodell',
  repo: 'mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit', revision: '50f45ef0047cde7e84c2ef04326acb8ada2436a7',
  files: qwenFiles(5_522, '9488e7005cc0cf44f8804eb543668d0763bb1c649ce6f1eddc663519524b3182').map((file) => {
    if (file.path === 'model.safetensors') return { ...file, size: 1_304_461_214 }
    if (file.path === 'model.safetensors.index.json') return { ...file, size: 77_731 }
    return file
  })
}
const supplementalModels = qwenSupported ? [...listenModels, qwenReferenceModel] : listenModels
const anyModel = (id: string): Downloadable | undefined => modelById(id) ?? supplementalModels.find((m) => m.id === id)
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
export function folderOf(m: Downloadable & { path?: string }): string | null {
  if (m.path) return existsSync(join(m.path, 'config.json')) ? m.path : null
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
export function refresh(): void { state.installed = [...allModels(), ...supplementalModels].filter((m) => folderOf(m) !== null).map((m) => m.id); emit() }
export function emit(force = true): void {
  const now = Date.now()
  if (!force && now - lastSent < 200) return
  lastSent = now
  broadcast('voice.library', libraryState())
}
export function setProblem(p: string | null): void { state.problem = p; emit() }
export function setPreview(previewing: string | null, loading: boolean): void { state.previewing = previewing; state.previewLoading = loading; emit() }

export function infos(): LocalModelInfo[] {
  return allModels().map((m) => ({
    id: m.id, name: m.name, blurb: m.blurb, license: m.license, kind: m.kind, languages: m.languages,
    adjustableSpeed: m.adjustableSpeed, bytes: bytesOf(m), voices: m.voices.map(({ id, voiceID, name, detail }) => ({ id, voiceID, name, detail })),
    installed: state.installed.includes(m.id), shared: !m.path && isShared(m), own: m.kind === 'custom', inPlace: !!m.path,
    describes: m.kind === 'qwen' || m.kind === 'qwenDesign' || m.kind === 'custom', supportsReference: supportsVoiceReference(m)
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

/** Removes our copy (a model from the Mac app's folder stays there). An own model also leaves the list; a folder
 * the user picked stays where it is. */
export function remove(id: string): void {
  const m = anyModel(id)
  if (!m) return
  rmSync(join(base(), m.id), { recursive: true, force: true })
  rmSync(join(base(), m.id + '.partial'), { recursive: true, force: true })
  if (customEntries().some((e) => e.id === id)) settings.set(customModelsKey, customEntries().filter((e) => e.id !== id))
  refresh()
}

/** Reads an own model's config.json: which Qwen3-TTS kind it is and its speakers. Throws with a clear German reason. */
export function describeConfig(text: string): { type: string; speakers: string[] } {
  let c: { model_type?: string; tts_model_type?: string; talker_config?: { spk_id?: Record<string, unknown> } }
  try { c = JSON.parse(text) } catch { throw new Error('config.json ist kein gültiges JSON.') }
  if (!c.model_type) throw new Error('In config.json fehlt „model_type“ – das ist kein Sprachmodell für mlx-audio.')
  return { type: c.tts_model_type ?? c.model_type, speakers: Object.keys(c.talker_config?.spk_id ?? {}) }
}

/** A free id for an own model ("eigen-qwen3-tts-0-6b-base"). */
function customId(name: string): string {
  const slug = 'eigen-' + (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'modell')
  let id = slug
  for (let i = 2; modelById(id); i++) id = `${slug}-${i}`
  return id
}

/** "Eigenes Modell hinzufügen" from a folder on this computer (must hold config.json and the weights). */
export function addFolder(folder: string): string {
  if (!qwenSupported) throw new Error('Eigene Modelle laufen nur auf einem Mac mit Apple-Chip.')
  const config = join(folder, 'config.json')
  if (!existsSync(config)) throw new Error('In diesem Ordner liegt keine config.json – wähl den Ordner des Modells (mit config.json und .safetensors-Dateien).')
  const { type, speakers } = describeConfig(readFileSync(config, 'utf8'))
  if (!readdirSync(folder).some((f) => f.endsWith('.safetensors'))) throw new Error('Im Ordner fehlen die Modelldateien (.safetensors).')
  if (customEntries().some((e) => e.path === folder)) throw new Error('Dieser Ordner ist schon in der Liste.')
  const name = basename(folder)
  const id = customId(name)
  settings.set(customModelsKey, [...customEntries(), { id, name, type, speakers, path: folder }])
  refresh()
  return id
}

/** "Eigenes Modell hinzufügen" from a Hugging Face link ("https://huggingface.co/mlx-community/…" or "owner/name"):
 * reads the file list, then downloads like the built-in models. */
export async function addRepo(link: string): Promise<string> {
  if (!qwenSupported) throw new Error('Eigene Modelle laufen nur auf einem Mac mit Apple-Chip.')
  const match = link.trim().replace(/^https?:\/\/(www\.)?huggingface\.co\//, '').match(/^([\w.-]+)\/([\w.-]+)/)
  if (!match) throw new Error('Das ist kein Hugging-Face-Link. Beispiel: https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit')
  const repo = `${match[1]}/${match[2]}`
  if (customEntries().some((e) => e.repo?.toLowerCase() === repo.toLowerCase())) throw new Error(`„${repo}“ ist schon in der Liste.`)
  const info = await fetch(`https://huggingface.co/api/models/${repo}`)
  if (info.status === 401 || info.status === 404) throw new Error(`Das Modell „${repo}“ gibt es nicht oder es ist nicht öffentlich.`)
  if (!info.ok) throw new Error(`Hugging Face antwortete mit ${info.status}.`)
  const revision = String(((await info.json()) as { sha?: string }).sha ?? 'main')
  const tree = await fetch(`https://huggingface.co/api/models/${repo}/tree/${revision}?recursive=true`)
  if (!tree.ok) throw new Error(`Dateiliste nicht lesbar (Hugging Face: ${tree.status}).`)
  const entries = (await tree.json()) as { type: string; path: string; size: number; lfs?: { oid?: string; size?: number } }[]
  const files: ModelFile[] = entries
    .filter((e) => e.type === 'file' && !/(^|\/)(\.gitattributes|README\.md|.*\.(png|jpg|jpeg|gif|mp3|wav|md))$/i.test(e.path))
    .map((e) => ({ path: e.path, size: e.lfs?.size ?? e.size, sha256: e.lfs?.oid }))
  if (!files.some((f) => f.path === 'config.json')) throw new Error('In diesem Modell fehlt config.json – das ist kein Sprachmodell für mlx-audio.')
  if (!files.some((f) => f.path.endsWith('.safetensors'))) throw new Error('Dieses Modell hat keine .safetensors-Dateien. Piko braucht eine MLX-Fassung (z. B. von „mlx-community“).')
  const config = await fetch(`https://huggingface.co/${repo}/resolve/${revision}/config.json`)
  if (!config.ok) throw new Error(`config.json nicht lesbar (Hugging Face: ${config.status}).`)
  const { type, speakers } = describeConfig(await config.text())
  const id = customId(match[2])
  settings.set(customModelsKey, [...customEntries(), { id, name: match[2], type, speakers, repo, revision, files }])
  refresh()
  download(id)
  return id
}
