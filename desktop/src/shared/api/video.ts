// Channels and shared logic of the "video" module (video studio, video analysis, voiceovers, TikTok projects).
// Owner: module D (see desktop/SWARM.md). Mirrors TikTokProject.swift, TikTokAI.swift, TikTokPipeline.swift (the pure
// parts), VideoStudio.swift and HiggsfieldBalance.swift. Everything here is plain data and pure functions, so the main
// process and the window share one copy.

// MARK: - TikTok project

export type ScriptMode = 'assistant' | 'own'
export type StyleKind = 'preset' | 'custom'
export type LengthMode = 'exact' | 'range'
export type FirstPartMode = 'piko' | 'own'
export type VideoFormat = '9:16' | '16:9'
export type PartStage = 'writing' | 'script' | 'recording' | 'voice' | 'building' | 'done'
export type PartKind = 'own' | 'sequel' | 'fresh'

export interface FirstPart { mode: FirstPartMode; idea: string; savedAt: string }

/** One video of the series and how far it got: script → voice → video, with the user's OK after script and voice. */
export interface TikTokPart {
  number: number
  /** What should happen, in the user's words (or the chosen beginning); empty when Piko thinks of it. */
  idea: string
  /** null = own (parts from before there was a choice). */
  kind?: PartKind | null
  stage: PartStage
  /** What went wrong in the last step; it can be tried again. */
  problem?: string | null
  /** The user's change request for the step that is running again. */
  feedback?: string | null
}

/** ~/Piko/Ordner (gemeinsam)/<Projekt>/TikTok-Projekt.json – the same file the Mac app reads and writes. */
export interface TikTokProject {
  version: number
  name: string
  createdAt: string
  topic: string
  /** TikTokLanguage id, e.g. "de-DE". */
  language: string
  /** Piko voice "<model>/<voice>"; empty = not chosen yet. */
  voice: string
  scriptMode: ScriptMode
  styleKind: StyleKind
  stylePreset: string
  customStyleName: string
  customStyleNotes: string
  /** Relative to the project folder. */
  referenceImages: string[]
  lengthMode: LengthMode
  lengthSeconds: number
  lengthRange: string
  lengthMinSeconds: number
  lengthMaxSeconds: number
  format: VideoFormat
  storyModel: string
  videoModel: string
  antialgorithm: boolean
  setupComplete: boolean
  setupStep: number
  firstPart?: FirstPart | null
  parts: TikTokPart[]
  /** "story" | "voice" | "video" → agent id. */
  helpers: Record<string, string>
  beginnings: string[]
}

export const TIKTOK_FILE = 'TikTok-Projekt.json'
export const TIKTOK_SUMMARY = 'Projekt-Einstellungen.md'
export const TIKTOK_REFERENCES = 'Stil-Referenzen'
export const TIKTOK_LEAD_NAME = 'Regie'
export const TIKTOK_STEP_COUNT = 7
export const TIKTOK_FIRST_REFERENCE_LIMIT = 3
export const SHARED_PREFIX = 'gemeinsam'
export const ANTIALGORITHM_REPO = 'https://github.com/mankidev/antialgorithm'
export const ANTIALGORITHM_ID = 'antialgorithm'
export const WORK_FOLDER = 'Arbeitsdateien'

export function newProject(name: string): TikTokProject {
  return {
    version: 1, name, createdAt: new Date().toISOString(), topic: '', language: 'de-DE', voice: '', scriptMode: 'assistant',
    styleKind: 'preset', stylePreset: '', customStyleName: '', customStyleNotes: '', referenceImages: [], lengthMode: 'range',
    lengthSeconds: 30, lengthRange: 'short', lengthMinSeconds: 60, lengthMaxSeconds: 120, format: '9:16', storyModel: '',
    videoModel: '', antialgorithm: true, setupComplete: false, setupStep: 0, firstPart: null, parts: [], helpers: {}, beginnings: []
  }
}

/** Reads every field when present and keeps the default otherwise, so files from older versions still open. */
export function normalizeProject(raw: unknown, name: string): TikTokProject {
  const base = newProject(name)
  if (!raw || typeof raw !== 'object') return base
  const r = raw as Record<string, unknown>
  const out = { ...base } as unknown as Record<string, unknown>
  for (const key of Object.keys(base)) {
    const v = r[key]
    if (v === undefined || v === null) continue
    const def = (base as unknown as Record<string, unknown>)[key]
    if (def === null || typeof v === typeof def || (Array.isArray(def) && Array.isArray(v))) out[key] = v
  }
  const p = out as unknown as TikTokProject
  p.parts = (p.parts ?? []).map((x) => ({ number: Number(x.number) || 1, idea: x.idea ?? '', kind: x.kind ?? null, stage: x.stage ?? 'writing', problem: x.problem ?? null, feedback: x.feedback ?? null }))
  return p
}

export const partFolderName = (part: Pick<TikTokPart, 'number'>): string => `Part ${String(part.number).padStart(2, '0')}`
export const isWork = (part: TikTokPart): boolean => part.stage === 'writing' || part.stage === 'recording' || part.stage === 'building'

// MARK: Languages

export interface TikTokLanguage { id: string; country: string; language: string }

export const TIKTOK_LANGUAGES: TikTokLanguage[] = ([
  ['de-DE', 'Deutschland', 'Deutsch'], ['de-AT', 'Österreich', 'Deutsch'], ['de-CH', 'Schweiz', 'Deutsch'],
  ['en-US', 'USA', 'Englisch'], ['en-GB', 'Vereinigtes Königreich', 'Englisch'], ['en-CA', 'Kanada', 'Englisch'],
  ['en-AU', 'Australien', 'Englisch'], ['en-IE', 'Irland', 'Englisch'], ['en-IN', 'Indien', 'Englisch'],
  ['fr-FR', 'Frankreich', 'Französisch'], ['fr-BE', 'Belgien', 'Französisch'], ['fr-CA', 'Kanada', 'Französisch'],
  ['es-ES', 'Spanien', 'Spanisch'], ['es-MX', 'Mexiko', 'Spanisch'], ['es-AR', 'Argentinien', 'Spanisch'], ['es-CO', 'Kolumbien', 'Spanisch'],
  ['it-IT', 'Italien', 'Italienisch'], ['pt-BR', 'Brasilien', 'Portugiesisch'], ['pt-PT', 'Portugal', 'Portugiesisch'],
  ['nl-NL', 'Niederlande', 'Niederländisch'], ['nl-BE', 'Belgien', 'Niederländisch'], ['pl-PL', 'Polen', 'Polnisch'],
  ['cs-CZ', 'Tschechien', 'Tschechisch'], ['sk-SK', 'Slowakei', 'Slowakisch'], ['hu-HU', 'Ungarn', 'Ungarisch'],
  ['ro-RO', 'Rumänien', 'Rumänisch'], ['bg-BG', 'Bulgarien', 'Bulgarisch'], ['hr-HR', 'Kroatien', 'Kroatisch'],
  ['sl-SI', 'Slowenien', 'Slowenisch'], ['el-GR', 'Griechenland', 'Griechisch'], ['tr-TR', 'Türkei', 'Türkisch'],
  ['ru-RU', 'Russland', 'Russisch'], ['uk-UA', 'Ukraine', 'Ukrainisch'], ['sv-SE', 'Schweden', 'Schwedisch'],
  ['da-DK', 'Dänemark', 'Dänisch'], ['nb-NO', 'Norwegen', 'Norwegisch'], ['fi-FI', 'Finnland', 'Finnisch'],
  ['et-EE', 'Estland', 'Estnisch'], ['lv-LV', 'Lettland', 'Lettisch'], ['lt-LT', 'Litauen', 'Litauisch'],
  ['ar-SA', 'Saudi-Arabien', 'Arabisch'], ['ar-EG', 'Ägypten', 'Arabisch'], ['ar-AE', 'Vereinigte Arabische Emirate', 'Arabisch'],
  ['he-IL', 'Israel', 'Hebräisch'], ['hi-IN', 'Indien', 'Hindi'], ['id-ID', 'Indonesien', 'Indonesisch'],
  ['vi-VN', 'Vietnam', 'Vietnamesisch'], ['th-TH', 'Thailand', 'Thai'], ['ja-JP', 'Japan', 'Japanisch'],
  ['ko-KR', 'Südkorea', 'Koreanisch'], ['zh-CN', 'China', 'Chinesisch'], ['zh-TW', 'Taiwan', 'Chinesisch']
] as const).map(([id, country, language]) => ({ id, country, language }))

export const findLanguage = (id: string): TikTokLanguage => TIKTOK_LANGUAGES.find((l) => l.id === id) ?? TIKTOK_LANGUAGES[0]
/** The voice models' language code ("de"). */
export const languageCode = (l: TikTokLanguage): string => l.id.split('-')[0]
/** Regional indicator pair for the country code. (Windows shows the two letters instead of a flag.) */
export function flag(l: TikTokLanguage): string {
  const region = (l.id.split('-').pop() ?? '').toUpperCase()
  return [...region].map((c) => String.fromCodePoint(127397 + c.charCodeAt(0))).join('')
}

// MARK: Video styles

export type StyleSource = 'animation' | 'shorts' | 'stickman'
export const STYLE_SOURCES: Record<StyleSource, { title: string; url: string }> = {
  stickman: { title: 'Stickman Video Director', url: 'https://github.com/doorlessai/stickman-video-director' },
  animation: { title: 'Claude Animation Skills', url: 'https://github.com/artemnovitckii/claude-animation-skills' },
  shorts: { title: 'Claude Shorts Skills', url: 'https://github.com/fahniazz/claude-shorts-skills' }
}

export interface VideoStyle { id: string; source: StyleSource; skill: string; name: string; blurb: string; preview: string }

const anim = (skill: string, name: string, blurb: string): VideoStyle => ({ id: 'animation-' + skill, source: 'animation', skill: '/' + skill, name, blurb, preview: 'anim-' + skill })
const shorts = (id: string, skill: string, name: string, blurb: string): VideoStyle => ({ id: 'shorts-' + id, source: 'shorts', skill, name, blurb, preview: 'shorts-' + id })
const stick = (code: string, name: string, blurb: string): VideoStyle => ({ id: 'stickman-' + code.toLowerCase(), source: 'stickman', skill: code, name, blurb, preview: 'stick-' + code.toLowerCase() })

export const VIDEO_STYLES: VideoStyle[] = [
  anim('stick-figure', 'Strichmännchen', 'Erklärvideo mit Musik und Geräuschen'),
  anim('kurzgesagt', 'Flat-Vektor', 'Leuchtende Planeten, kleine Beschriftungen'),
  anim('vox', 'Papier-Collage', 'Erklärer mit Karte, roter Schnur, Textmarker'),
  anim('zach-3d-films', '3D-Cartoon', '„Was wäre wenn“, im Takt deiner Stimme'),
  anim('roblox', 'Klötzchenwelt', 'Spielwelt-Geschichte mit Ein-Wort-Untertiteln'),
  anim('sims', 'Lebenssimulation', 'Aufgeschnittenes Haus, Bedürfnis-Balken'),
  anim('ps2', 'Konsolenspiel 2000er', 'Spielszene mit Radar und Fahndungssternen'),
  anim('low-poly', 'Low-Poly', 'Frühe 3D-Grafik mit groben Pixeln'),
  anim('minecraft', 'Voxel-Bau', 'Baut sich Block für Block selbst auf'),
  anim('anthropic', 'Ruhiger Film', 'Ein fester Horizont, ganze Welten drumherum'),
  anim('dan-koe', 'Linienkunst', 'Schwarz-Weiß, ein Punkt wird zum Baum'),
  anim('map-route', 'Kartenroute', '3D-Stadtkarte, die Route zeichnet sich'),
  anim('breakdown', 'Explosionszeichnung', 'Ein Gerät zerlegt, jedes Teil beschriftet'),
  anim('graph', 'Kurve und Zahl', 'Eine Linie und eine große Zahl, die hochzählt'),
  anim('minimalistic-graphics', 'Minimal-Grafik', 'Feine Linien und ein weißer Punkt'),
  shorts('painted', 'cartoon-3d-short (Look „painted“)', 'Gemalter 3D-Cartoon', 'Flache Figuren in gemalter 3D-Welt, Tusche-Linien'),
  shorts('bright', 'cartoon-3d-short (Look „PBR“)', 'Leuchtender 3D-Cartoon', 'Kräftige Farben, echtes Licht, Figuren als Karten'),
  shorts('inventor', 'cartoon-3d-short (Formel „how you invented X“)', 'Erfinder-Story', '„Wie du X erfunden hast“, Stufe für Stufe'),
  shorts('minecraft', 'minecraft-story', 'Klötzchen-Stadt', '„In dieser Stadt …“-Geschichten, braucht Minecraft Java'),
  stick('A1', 'Klassisch Schwarz-Weiß', 'Strichmännchen für dynamische Erklärer'),
  stick('A2', 'Modern Pop', 'Figur mit roter Mütze, Tech-Licht'),
  stick('A3', 'Steinzeit-Höhle', 'Kurze Höhlengeschichten mit Pointe'),
  stick('A4', 'Gemütlich erzählt', 'Bunte Alltagsszenen zum Wiedererkennen'),
  stick('A5', 'Historischer Cartoon', 'Geschichten aus vergangenen Zeiten'),
  stick('A6', 'Amber Noir', 'Warmes Stadtlicht, tiefe Schatten'),
  stick('A7', 'Rubber Hose', 'Gummiarme im Stil alter Zeichentrickfilme'),
  stick('A8', 'Anime-Aquarell', 'Weiche, gemalte Landschaften'),
  stick('A9', 'Voxel-Sandbox', 'Kleine Klötzchen-Welten'),
  stick('A10', 'Papier-Stop-Motion', 'Ausgeschnittene Papierfiguren'),
  stick('B1', 'Minimale Strichzeichnung', 'Ausdrucksstarke Figuren, wenig Text'),
  stick('B2', 'Bunt handgezeichnet', 'Ruhige, illustrierte Szenen'),
  stick('B3', 'Retro-TV', 'Rundliche weiße Figuren, alter Fernseher'),
  stick('B4', 'Survival-Thriller', 'Spannung, Horror-Einstieg'),
  stick('B5', 'Avatar-Erklärer', 'Eigene Moderator-Figur mit Strichmännchen'),
  stick('B6', 'Meme-Story', 'Schnelle Meme-Animation'),
  stick('B7', 'Pixel-Theater', 'Pixel-Bühne mit Figuren'),
  stick('B8', 'Griechische Mythologie', 'Sagen als Animation'),
  stick('B9', 'Whiteboard', 'Gezeichnet auf weißer Tafel'),
  stick('B10', 'Alltagsmomente', 'Warme Szenen aus dem Leben')
]
export const findStyle = (id: string): VideoStyle | undefined => VIDEO_STYLES.find((s) => s.id === id)
/** Width : height of the preview; the stickman ones are landscape. */
export const styleAspect = (s: VideoStyle): number => (s.source === 'stickman' ? 16 / 9 : 9 / 16)

// MARK: Lengths

export interface VideoLength { id: string; label: string; detail: string }
export const LENGTH_CUSTOM = 'custom'
export const VIDEO_LENGTHS: VideoLength[] = [
  { id: 'veryShort', label: 'Sehr kurz · 7–15 s', detail: 'Ein Gedanke, eine Pointe' },
  { id: 'short', label: 'Kurz · 15–30 s', detail: 'Der TikTok-Klassiker' },
  { id: 'medium', label: 'Mittel · 30–60 s', detail: 'Platz für eine kleine Geschichte' },
  { id: 'long', label: 'Lang · 1–3 Min', detail: 'Erklärvideos und Storytime' }
]

export function formatSeconds(seconds: number): string {
  if (seconds < 60) return `${seconds} s`
  return seconds % 60 === 0 ? `${seconds / 60} Min` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} Min`
}

export const formatLabel = (f: VideoFormat): string => (f === '9:16' ? '9:16 Hochformat' : '16:9 Querformat')

export function lengthText(p: TikTokProject): string {
  if (p.lengthMode === 'exact') return formatSeconds(p.lengthSeconds)
  if (p.lengthRange === LENGTH_CUSTOM) return `${formatSeconds(p.lengthMinSeconds)} – ${formatSeconds(p.lengthMaxSeconds)}`
  return VIDEO_LENGTHS.find((l) => l.id === p.lengthRange)?.label ?? p.lengthRange
}

export function maxSeconds(p: TikTokProject): number {
  if (p.lengthMode === 'exact') return p.lengthSeconds
  switch (p.lengthRange) {
    case LENGTH_CUSTOM: return Math.max(p.lengthMinSeconds, p.lengthMaxSeconds)
    case 'veryShort': return 15
    case 'short': return 30
    case 'medium': return 60
    default: return 180
  }
}

export function typicalSeconds(p: TikTokProject): number {
  if (p.lengthMode === 'exact') return p.lengthSeconds
  switch (p.lengthRange) {
    case LENGTH_CUSTOM: return Math.floor((p.lengthMinSeconds + p.lengthMaxSeconds) / 2)
    case 'veryShort': return 11
    case 'short': return 22
    case 'medium': return 45
    default: return 120
  }
}

export function styleText(p: TikTokProject): string {
  if (p.styleKind === 'preset') { const s = findStyle(p.stylePreset); return s ? `${s.name} – ${s.blurb}` : '–' }
  return p.customStyleName.trim() || 'Eigener Stil'
}

// MARK: Piko's local voices (the catalog of LocalVoices.swift; downloads and synthesis belong to the voice module)

export interface LocalVoice { id: string; model: string; voiceID: string; name: string; detail: string }
export interface LocalVoiceModel { id: string; name: string; blurb: string; languages: string[]; sizeText: string; voices: LocalVoice[]; macOnly?: boolean }

const pocketVoices: [string, string, boolean, string][] = [
  ['alba', 'Alba', true, 'CC BY'], ['anna', 'Anna', true, 'CC BY'], ['azelma', 'Azelma', true, 'CC BY'], ['caro_davy', 'Caro', true, 'CC0'],
  ['eponine', 'Eponine', true, 'CC BY'], ['eve', 'Eve', true, 'CC BY'], ['fantine', 'Fantine', true, 'CC BY'], ['jane', 'Jane', true, 'CC BY'],
  ['mary', 'Mary', true, 'CC BY'], ['vera', 'Vera', true, 'CC BY'], ['marius', 'Marius', false, 'CC0'], ['javert', 'Javert', false, 'CC0'],
  ['bill_boerst', 'Bill', false, 'CC0'], ['charles', 'Charles', false, 'CC BY'], ['george', 'George', false, 'CC BY'], ['michael', 'Michael', false, 'CC BY'],
  ['paul', 'Paul', false, 'CC BY'], ['peter_yearsley', 'Peter', false, 'CC0'], ['stuart_bell', 'Stuart', false, 'CC0']
]
const pocket = (lang: string, name: string, blurb: string): LocalVoiceModel => ({
  id: 'pocket-' + lang, name, blurb, languages: [lang], sizeText: '≈ 230 MB',
  voices: pocketVoices.map(([id, n, f, lic]) => ({ id: `pocket-${lang}/${id}`, model: 'pocket-' + lang, voiceID: id, name: n, detail: `${f ? 'Frauenstimme' : 'Männerstimme'} · ${lic}` }))
})
const qwenLangs = ['de', 'en', 'fr', 'es', 'it', 'pt', 'ru', 'ja', 'ko', 'zh']
export const SUPERTONIC_LANGUAGES = ['de', 'en', 'fr', 'es', 'it', 'nl', 'pl', 'pt', 'da', 'sv', 'fi', 'cs', 'sk', 'sl', 'hr', 'hu',
  'ro', 'bg', 'el', 'et', 'lt', 'lv', 'ru', 'uk', 'tr', 'ar', 'hi', 'id', 'vi', 'ja', 'ko']

export const LOCAL_VOICE_MODELS: LocalVoiceModel[] = [
  pocket('de', 'Pocket TTS Deutsch', 'Sehr natürliches Deutsch · 19 Stimmen · ideal für Videos'),
  {
    id: 'qwen3-tts-design', name: 'Qwen3-TTS Stimmdesign', macOnly: true, languages: qwenLangs, sizeText: '≈ 3,1 GB',
    blurb: 'Deutsch ohne Akzent · 6 feste Stimmen (3 Frauen, 3 Männer) oder eine eigene nach Beschreibung · braucht 16 GB Arbeitsspeicher',
    voices: ([['lena', 'Lena', true, 'Frau, Mitte 20, hell und freundlich'], ['sophie', 'Sophie', true, 'Frau, Mitte 30, warm und klar'],
      ['clara', 'Clara', true, 'Frau, Mitte 40, ruhig und seriös'], ['jonas', 'Jonas', false, 'Mann, Mitte 20, locker und jung'],
      ['felix', 'Felix', false, 'Mann, Mitte 30, angenehm und tief'], ['thomas', 'Thomas', false, 'Mann, Mitte 50, sonor, Erzähler']] as const)
      .map(([id, n, f, d]): LocalVoice => ({ id: `qwen3-tts-design/${id}`, model: 'qwen3-tts-design', voiceID: id, name: n, detail: `${f ? 'Frauenstimme' : 'Männerstimme'} · ${d}` }))
      .concat([{ id: 'qwen3-tts-design/design', model: 'qwen3-tts-design', voiceID: 'design', name: 'Eigene Stimme', detail: 'klingt, wie du sie unter „Stimme beschreiben“ beschreibst' }])
  },
  {
    id: 'qwen3-tts-1.7b', name: 'Qwen3-TTS 1.7B', macOnly: true, languages: qwenLangs, sizeText: '≈ 3,1 GB',
    blurb: 'Höchste Qualität, spielt Emotionen nach Anweisung · 10 Sprachen · 7 Stimmen · braucht 16 GB Arbeitsspeicher',
    voices: ([['ryan', 'Ryan', false, 'Englisch'], ['aiden', 'Aiden', false, 'Englisch'], ['serena', 'Serena', true, 'Chinesisch'],
      ['vivian', 'Vivian', true, 'Chinesisch'], ['uncle_fu', 'Uncle Fu', false, 'Chinesisch'], ['ono_anna', 'Ono Anna', true, 'Japanisch'],
      ['sohee', 'Sohee', true, 'Koreanisch']] as const)
      .map(([id, n, f, nat]) => ({ id: `qwen3-tts-1.7b/${id}`, model: 'qwen3-tts-1.7b', voiceID: id, name: n, detail: `${f ? 'Frauenstimme' : 'Männerstimme'} · Muttersprache ${nat}` }))
  },
  pocket('en', 'Pocket TTS English', 'Natural English · 19 voices · great for videos'),
  {
    id: 'supertonic3', name: 'Supertonic-3', languages: SUPERTONIC_LANGUAGES, sizeText: '≈ 400 MB',
    blurb: '31 Sprachen mit Deutsch · 10 fertige Stimmen · sehr schnell',
    voices: ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'].map((s) => ({
      id: `supertonic3/${s}`, model: 'supertonic3', voiceID: s, name: `${s.startsWith('F') ? 'Weiblich' : 'Männlich'} ${s.slice(1)}`,
      detail: s.startsWith('F') ? 'Frauenstimme' : 'Männerstimme'
    }))
  }
]

export function findLocalVoice(id: string): { voice: LocalVoice; model: LocalVoiceModel } | null {
  const [modelId] = id.split('/')
  const model = LOCAL_VOICE_MODELS.find((m) => m.id === modelId)
  const voice = model?.voices.find((v) => v.id === id)
  return model && voice ? { voice, model } : null
}

export function voiceText(p: TikTokProject): string {
  const f = findLocalVoice(p.voice)
  return f ? `${f.voice.name} (${f.model.name})` : '–'
}

// MARK: AI models for story and video (TikTokAI.swift; the newest version of each line)

export const SUBSCRIPTION_PREFIX = 'abo:'
export type ModelProvider = 'anthropic' | 'openai' | 'claudeCode'
export interface TikTokModel { id: string; provider: ModelProvider; family: string; name: string; blurb: string; colorHex: string }

const claudeLines: Omit<TikTokModel, 'provider'>[] = [
  { id: 'claude-fable-5-2', family: 'Fable', name: 'Fable 5.2', blurb: 'Am stärksten. Für schwere, lange Aufgaben.', colorHex: '#B48CFF' },
  { id: 'claude-opus-5-5', family: 'Opus', name: 'Opus 5.5', blurb: 'Stark und gründlich.', colorHex: '#6FA8FF' },
  { id: 'claude-sonnet-5-5', family: 'Sonnet', name: 'Sonnet 5.5', blurb: 'Schnell. Für den Alltag.', colorHex: '#4FD1C5' },
  { id: 'claude-haiku-5-5', family: 'Haiku', name: 'Haiku 5.5', blurb: 'Am schnellsten, verbraucht am wenigsten.', colorHex: '#7CE38B' }
]
export const CLAUDE_API_MODELS: TikTokModel[] = claudeLines.map((m) => ({ ...m, provider: 'anthropic' }))
export const CLAUDE_SUBSCRIPTION_MODELS: TikTokModel[] = claudeLines.map((m) => ({ ...m, id: SUBSCRIPTION_PREFIX + m.id, provider: 'claudeCode' }))
export const OPENAI_MODELS: TikTokModel[] = [
  { id: 'gpt-6.3-astra', family: 'Astra', name: 'Astra 6.3', blurb: 'OpenAIs stärkstes Modell. Für schwere Aufgaben.', colorHex: '#FFB86B', provider: 'openai' },
  { id: 'gpt-6.2-sol', family: 'Sol', name: 'Sol 6.2', blurb: 'Ausgewogen zwischen Können und Preis.', colorHex: '#FFD84D', provider: 'openai' },
  { id: 'gpt-6.1-terra', family: 'Terra', name: 'Terra 6.1', blurb: 'Schnell und günstig. Für den Alltag.', colorHex: '#6FD6A8', provider: 'openai' },
  { id: 'gpt-6-luna', family: 'Luna', name: 'Luna 6', blurb: 'Am günstigsten. Für viele kleine Fragen.', colorHex: '#B9C6FF', provider: 'openai' }
]
export const ALL_TIKTOK_MODELS = [...CLAUDE_API_MODELS, ...CLAUDE_SUBSCRIPTION_MODELS, ...OPENAI_MODELS]
export const tiktokModel = (id: string): TikTokModel | undefined => ALL_TIKTOK_MODELS.find((m) => m.id === id)
export const providerOf = (id: string): ModelProvider =>
  tiktokModel(id)?.provider ?? (id.startsWith(SUBSCRIPTION_PREFIX) ? 'claudeCode' : id.startsWith('gpt-') ? 'openai' : 'anthropic')
/** "Opus 5.5 · Abo" / "Sol 6.2". */
export function modelDisplayName(id: string): string {
  const m = tiktokModel(id)
  if (!m) return id
  return m.provider === 'claudeCode' ? `${m.name} · Abo` : m.name
}
export const companyOf = (id: string): 'claude' | 'openai' => (providerOf(id) === 'openai' ? 'openai' : 'claude')
export const storyText = (id: string): string => (tiktokModel(id) ? `${modelDisplayName(id)} (${companyOf(id) === 'claude' ? 'Claude' : 'OpenAI'})` : '–')
export function videoText(id: string): string {
  const m = tiktokModel(id)
  if (!m) return '–'
  if (m.provider === 'openai') return `${m.name} (OpenAI Codex)`
  return m.provider === 'claudeCode' ? `${m.name} · Abo (Claude Code)` : `${m.name} · API-Schlüssel (Claude Code)`
}

/** What is set up on this computer (from the main process). */
export interface AIAccess { claudeCode: boolean; codex: boolean; codexInstalled: boolean; anthropicKey: boolean; openaiKey: boolean }
export interface Recommendation { modelID: string; reason: string }

export function recommendedStory(p: TikTokProject, a: AIAccess): Recommendation {
  const writes = p.scriptMode === 'assistant'
  const claude = writes ? 'claude-opus-5-5' : 'claude-sonnet-5-5'
  const what = writes ? 'schreibt starke Hooks, Geschichten mit Spannung und natürliche Sprechertexte'
    : 'reicht, um deine Skripte zu prüfen, zu kürzen und Ideen zu liefern'
  const name = modelDisplayName(claude)
  if (a.claudeCode) return { modelID: SUBSCRIPTION_PREFIX + claude, reason: `Dein Claude-Abo ist verbunden: keine Kosten pro Skript. ${name} ${what}.` }
  if (a.anthropicKey) return { modelID: claude, reason: `Dein Claude-API-Schlüssel ist hinterlegt. ${name} ${what}.` }
  if (a.openaiKey) {
    const id = writes ? 'gpt-6.2-sol' : 'gpt-6.1-terra'
    return { modelID: id, reason: `Dein OpenAI-Schlüssel ist hinterlegt. ${modelDisplayName(id)} ist ausgewogen zwischen Können und Preis.` }
  }
  return { modelID: SUBSCRIPTION_PREFIX + claude, reason: 'Noch ist nichts verbunden. Am einfachsten ist dein Claude-Abo – ohne Kosten pro Skript.' }
}

const DEMANDING = new Set(['animation-zach-3d-films', 'animation-low-poly', 'animation-ps2', 'animation-map-route', 'animation-breakdown',
  'animation-minecraft', 'animation-roblox', 'animation-sims', 'animation-kurzgesagt', 'animation-vox', 'animation-anthropic', 'stickman-a9',
  'shorts-painted', 'shorts-bright', 'shorts-inventor', 'shorts-minecraft'])

export function recommendedVideo(p: TikTokProject, a: AIAccess): Recommendation {
  if (!a.claudeCode && (a.codex || a.openaiKey)) {
    const strong = p.styleKind === 'custom' || DEMANDING.has(p.stylePreset) || typicalSeconds(p) >= 60
    const id = strong ? 'gpt-6.2-sol' : 'gpt-6.1-terra'
    if (a.codex) return { modelID: id, reason: `Codex ist verbunden. ${modelDisplayName(id)} baut den Animationscode über dein Codex-Konto.` }
    return { modelID: id, reason: `Dein OpenAI-Schlüssel ist hinterlegt. ${modelDisplayName(id)} baut den Animationscode über deinen API-Schlüssel.` }
  }
  const prefix = a.claudeCode || !a.anthropicKey ? SUBSCRIPTION_PREFIX : ''
  const opus = prefix + 'claude-opus-5-5', sonnet = prefix + 'claude-sonnet-5-5'
  const missing = !a.claudeCode ? ' Dafür braucht Piko Claude Code auf diesem Computer.' : prefix === '' ? ' Läuft über deinen Claude-API-Schlüssel.' : ''
  if (p.styleKind === 'custom') return { modelID: opus, reason: 'Ein eigener Stil wird aus deinen Referenzbildern neu gebaut – Opus trifft den Look am genauesten.' + missing }
  if (DEMANDING.has(p.stylePreset)) return { modelID: opus, reason: 'Dein Stil hat Tiefe, Kamerafahrten und viele bewegte Teile – Opus schreibt den Animationscode am saubersten.' + missing }
  if (typicalSeconds(p) >= 60) return { modelID: opus, reason: 'Lange Videos heißen viele Szenen im Code – Opus behält den Überblick.' + missing }
  return { modelID: sonnet, reason: 'Dein Stil ist schlicht und die Videos kurz – Sonnet baut das schnell und schont dein Abo-Limit.' + missing }
}

export function readiness(id: string, a: AIAccess): string | null {
  switch (providerOf(id)) {
    case 'claudeCode': return a.claudeCode ? null : 'Claude-Abo ist nicht verbunden (Claude Code fehlt)'
    case 'anthropic': return a.anthropicKey ? null : 'Kein Claude-API-Schlüssel hinterlegt'
    default: return a.openaiKey ? null : 'Kein OpenAI-API-Schlüssel hinterlegt'
  }
}

export function videoReadiness(id: string, a: AIAccess): string | null {
  if (providerOf(id) === 'openai') {
    if (a.openaiKey) return null
    if (!a.codexInstalled) return 'Codex ist auf diesem Computer nicht installiert (oder OpenAI-API-Key hinterlegen)'
    return a.codex ? null : 'Codex ist nicht angemeldet (oder OpenAI-API-Key hinterlegen)'
  }
  if (!a.claudeCode) return 'Claude Code ist auf diesem Computer nicht installiert'
  return providerOf(id) === 'anthropic' && !a.anthropicKey ? 'Kein Claude-API-Schlüssel hinterlegt' : null
}

export const isKnownModel = (id: string): boolean => !!tiktokModel(id) || /^(abo:)?claude-|^gpt-/.test(id)

/** The project's settings as Markdown, for the agents and for "Dateien & Wissen". */
export function projectSummary(p: TikTokProject): string {
  const l = findLanguage(p.language)
  const lines = [
    `# TikTok-Projekt „${p.name}“`, '',
    `- Themengebiet: ${p.topic || '–'}`,
    `- Sprache: ${flag(l)} ${l.language} (${l.country})`,
    `- Stimme: ${voiceText(p)}`,
    `- Skripte: ${p.scriptMode === 'assistant' ? 'schreibt der Piko-Assistent' : 'schreibt der Nutzer selbst'}`,
    `- Video-Stil: ${styleText(p)}`
  ]
  const style = p.styleKind === 'preset' ? findStyle(p.stylePreset) : undefined
  if (style) lines.push(`  - Vorlage: ${STYLE_SOURCES[style.source].title}, Skill „${style.skill}“ (${STYLE_SOURCES[style.source].url})`)
  else if (p.styleKind === 'custom') {
    if (p.customStyleNotes.trim()) lines.push(`  - Beschreibung: ${p.customStyleNotes.trim()}`)
    for (const image of p.referenceImages) lines.push(`  - Referenzbild: ${SHARED_PREFIX}/${image}`)
  }
  lines.push(`- Videolänge: ${lengthText(p)}${p.lengthMode === 'exact' ? ' (genau)' : ' (ungefähr)'}`)
  lines.push(`- Format: ${formatLabel(p.format)}`)
  lines.push(`- Weg vom Durchschnitt (antialgorithm): ${p.antialgorithm ? 'an' : 'aus'}`)
  lines.push(`- KI für Story & Skripte: ${storyText(p.storyModel)}`)
  lines.push(`- Videos baut ein Coding-Agent: ${videoText(p.videoModel)}`)
  if (p.firstPart) {
    lines.push('', '## Erster Part')
    lines.push(p.firstPart.mode === 'piko' ? 'Piko denkt sich den Anfang aus.' : `Vorgabe vom Nutzer: ${p.firstPart.idea}`)
  }
  return lines.join('\n') + '\n'
}

// MARK: Scripts (TikTokPipeline.parse and friends)

export interface ScriptScene { number: number; title: string; picture: string; narration: string }
export interface Script { title: string; voiceStyle: string; scenes: ScriptScene[] }

function fieldValue(line: string, key: string): string | null {
  const plain = line.replace(/\*\*/g, '')
  if (!plain.toLowerCase().startsWith(key.toLowerCase() + ':')) return null
  return plain.slice(key.length + 1).trim()
}

/** Reads the script format the author is asked for; tolerant of small deviations. */
export function parseScript(text: string): Script {
  const script: Script = { title: '', voiceStyle: '', scenes: [] }
  let current: { title: string; picture: string; narration: string } | null = null
  let field = ''
  const close = (): void => {
    if (!current) return
    script.scenes.push({ number: script.scenes.length + 1, title: current.title, picture: current.picture.trim(), narration: current.narration.trim() })
  }
  const afterColon = (t: string): string => { const i = t.indexOf(':'); return i >= 0 ? t.slice(i + 1).trim() : t }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    let v: string | null
    if (line.startsWith('## ')) { close(); current = { title: afterColon(line.slice(3)), picture: '', narration: '' }; field = '' }
    else if (line.startsWith('# ')) script.title = afterColon(line.slice(2))
    else if ((v = fieldValue(line, 'Sprechstil')) !== null) script.voiceStyle = v
    else if (current && (v = fieldValue(line, 'Bild')) !== null) { current.picture = v; field = 'picture' }
    else if (current && (v = fieldValue(line, 'Sprecher')) !== null) { current.narration = v; field = 'narration' }
    else if (line && current) {
      if (field === 'picture') current.picture += ' ' + line
      if (field === 'narration') current.narration += ' ' + line
    }
  }
  close()
  return script
}

/** The narration as subtitles show it: without the stage directions. */
export const spoken = (narration: string): string => narration.replace(/\s*\[[^\]]*\]\s*/g, ' ').trim()
export const spokenCharacters = (s: Script): number => s.scenes.reduce((n, sc) => n + spoken(sc.narration).length, 0)

/** The numbered lines of the author's answer. */
export function parseBeginnings(answer: string): string[] {
  return answer.split('\n').map((l) => l.trim()).flatMap((text) => {
    const m = /^\*{0,2}\d+[.)]\*{0,2}\s+/.exec(text)
    if (!m) return []
    const rest = text.slice(m[0].length).replace(/\*\*/g, '').trim()
    return rest ? [rest] : []
  })
}

/** Characters of German narration per minute, for estimates before anything is recorded (VoiceoverTools). */
export const CHARACTERS_PER_MINUTE = 900

/** Splits narration into [direction] runs and text runs, for showing directions in the accent colour. */
export function narrationRuns(text: string): { text: string; direction: boolean }[] {
  const out: { text: string; direction: boolean }[] = []
  const re = /\[[^\]]*\]/g
  let last = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), direction: false })
    out.push({ text: m[0], direction: true })
    last = m.index + m[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last), direction: false })
  return out
}

// MARK: - Video studio (Higgsfield)

export type StudioMode = 'create' | 'reference' | 'extend'
export const STUDIO_MODES: { id: StudioMode; label: string; icon: string }[] = [
  { id: 'create', label: 'Neues Video', icon: 'wand-sparkles' },
  { id: 'reference', label: 'Mit Referenzvideo', icon: 'clapperboard' },
  { id: 'extend', label: 'Verlängern', icon: 'arrow-right-to-line' }
]

export interface StudioModel {
  id: string; name: string; icon: string; blurb: string
  /** Credits per second, null when it depends on the material. */
  creditsPerSecond: number | null
  freeRuns?: boolean
  /** The pictures are people to put into the video; these models keep the reference video's length. */
  usesPeople?: boolean
  durations: number[]
  typicalSeconds: number
  resolution: string
}

const sm = (id: string, name: string, icon: string, blurb: string, creditsPerSecond: number | null, o: Partial<StudioModel> = {}): StudioModel =>
  ({ id, name, icon, blurb, creditsPerSecond, durations: [5, 10], typicalSeconds: 180, resolution: '720p', ...o })
const upTo30 = [5, 10, 15, 20, 25, 30]

export const STUDIO_MODELS: Record<StudioMode, StudioModel[]> = {
  create: [
    sm('seedance_2_0_mini', 'Seedance 2.0 Mini', 'rabbit', 'Günstig und schnell', 1, { typicalSeconds: 100 }),
    sm('muse_video_2_0', 'Muse Video 2.0', 'music', 'Mit Ton, Referenzbilder, bis 30 s', 1, { freeRuns: true, durations: upTo30, typicalSeconds: 150 }),
    sm('happy_wan', 'Happy Wan', 'timer', 'Lange Clips bis 45 s, mit Ton', 2, { durations: [...upTo30, 45], typicalSeconds: 300 }),
    sm('wan3_0', 'Wan 3.0', 'wind', 'Mit Ton, gutes Preis-Leistungs-Verhältnis', 1.5),
    sm('kling4_0', 'Kling 4.0', 'aperture', 'Stark bei Bewegung, bis 30 s', 2.5, { durations: upTo30, typicalSeconds: 240 }),
    sm('veo3_1', 'Google Veo 3.1', 'sparkles', 'Sehr realistisch', 4, { durations: [4, 6, 8], typicalSeconds: 200 }),
    sm('seedance_2_5', 'Seedance 2.5', 'star', 'Beste Qualität, Standard bei Higgsfield', 7, { durations: [5, 10, 15], typicalSeconds: 420 })
  ],
  reference: [
    sm('cameo', 'Higgsfield Isekai', 'users', 'Personen im Video durch deine Fotos ersetzen', null, { freeRuns: true, usesPeople: true, durations: upTo30, typicalSeconds: 300 }),
    sm('hf_mult_motion_control', 'Genjutsu Motion Control', 'person-standing', 'Bewegung aus dem Video auf deine Personen übertragen', null, { usesPeople: true, durations: upTo30, typicalSeconds: 300 }),
    sm('hf_mult_replace_object', 'Genjutsu Replace', 'replace', 'Person oder Objekt im Video austauschen', null, { usesPeople: true, durations: upTo30, typicalSeconds: 300 }),
    sm('muse_video_2_0', 'Muse Video 2.0', 'music', 'Video per Text umbauen', 1, { freeRuns: true, durations: upTo30, typicalSeconds: 150 }),
    sm('seedance_2_5', 'Seedance 2.5', 'star', 'Neues Video im Stil der Vorlage', 7, { durations: [5, 10, 15], typicalSeconds: 420 })
  ],
  extend: [
    sm('muse_video_2_0', 'Muse Video 2.0', 'music', 'Günstig verlängern, mit Ton', 1, { freeRuns: true, durations: upTo30, typicalSeconds: 150 }),
    sm('happy_wan', 'Happy Wan', 'timer', 'Verlängern, auch längere Stücke', 2, { durations: upTo30, typicalSeconds: 300 }),
    sm('seedance_2_5', 'Seedance 2.5', 'star', 'Beste Qualität', 7, { durations: [5, 10, 15], typicalSeconds: 420 })
  ]
}
export const STUDIO_FORMATS = ['9:16', '16:9', '1:1']
export const STUDIO_MAX_PICTURES = 10
export const studioCredits = (m: StudioModel, seconds: number): number | null =>
  m.creditsPerSecond === null ? null : Math.ceil(m.creditsPerSecond * seconds * 4) / 4

/** What the user put together; becomes one chat message. Paths relative to the agent's folder. */
export interface StudioOrder {
  mode: StudioMode; modelID: string; modelName: string; video: string | null
  people: { path: string; label: string }[]
  seconds: number | null; format: string | null; credits: number | null; note: string
}

export const fmtNumber = (n: number): string => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })

/** The message text for the agent: everything it needs to go ahead without asking again. */
export function studioPrompt(order: StudioOrder, model: StudioModel): string {
  const lines = ['🎬 Video-Studio-Auftrag']
  const mode = order.mode
  if (mode === 'create') lines.push('Modus: Neues Video')
  else if (mode === 'reference') lines.push('Modus: ' + (model.usesPeople ? 'Personen im Referenzvideo ersetzen' : 'Mit Referenzvideo'))
  else lines.push('Modus: Vorhandenes Video am Ende verlängern (Extend) – das Ergebnis soll das ganze, längere Video sein')
  lines.push(`Modell: ${model.name} (${model.id})`)
  if (order.video) lines.push(`@Video (${mode === 'extend' ? 'Video zum Verlängern' : 'Referenzvideo'}): 📎 ${order.video}`)
  order.people.forEach((person, index) => {
    const title = model.usesPeople ? `@Person ${index + 1}`
      : mode === 'extend' ? `@Bild ${index + 1} (Referenzbild für die Fortsetzung)` : `@Bild ${index + 1} (Referenzbild)`
    lines.push(`${title}: 📎 ${person.path}` + (person.label ? ` – ${person.label}` : ''))
  })
  if (order.note.includes('@') && (order.video || order.people.length > 0)) {
    lines.push('„@Video“, „@Person 1“, „@Bild 1“ usw. in den Wünschen meinen genau diese Dateien. Gib das so an das Modell weiter, wie es Referenzen benennt.')
  }
  if (order.seconds !== null) {
    if (mode === 'extend') lines.push(`Um ${order.seconds} s verlängern`)
    else if (mode === 'reference' && model.usesPeople) lines.push(`Länge: ${order.seconds} s (das Referenzvideo ist schon auf diese Länge gekürzt)`)
    else lines.push(`Länge des Ergebnisses: ${order.seconds} s`)
  } else if (mode === 'reference') lines.push('Länge: wie das Referenzvideo')
  if (order.format) lines.push(`Format: ${order.format}`)
  if (order.note) lines.push(`Wünsche: ${order.note}`)
  const price = order.credits !== null ? `etwa ${fmtNumber(order.credits)} Credits` : 'den Preis, den estimate_video_cost nennt'
  lines.push('\nDer Nutzer hat Modell und Preis im Studio gewählt und auf „Generieren“ gedrückt – frag nicht noch einmal nach. ' +
    `Lade die Dateien hoch, schätze kurz die Kosten und generiere. Halte nur an und frag, wenn es deutlich mehr kostet als ${price}, ` +
    'wenn die Credits nicht reichen oder das Modell die Dateien nicht annimmt. ' +
    'Warte mit jobs_wait auf das Ergebnis, lade es mit download_file herunter und zeig es mit show_images. ' +
    'Antworte danach kurz: was entstanden ist, was es gekostet hat (oder ob es ein Gratis-Lauf war).')
  return lines.join('\n')
}

/** Message `detail` of a studio order, for the card in the chat (Message.detail). */
export const STUDIO_DETAIL_PREFIX = 'videostudio:'
export const studioDetail = (order: StudioOrder): string => STUDIO_DETAIL_PREFIX + JSON.stringify(order)
export function studioOrderFromDetail(detail: string): StudioOrder | null {
  if (!detail.startsWith(STUDIO_DETAIL_PREFIX)) return null
  try { return JSON.parse(detail.slice(STUDIO_DETAIL_PREFIX.length)) as StudioOrder } catch { return null }
}

export type JobStage = 'preparing' | 'uploading' | 'generating' | 'downloading' | 'done'
export const JOB_STAGES: JobStage[] = ['preparing', 'uploading', 'generating', 'downloading', 'done']
export const JOB_LABELS: Record<JobStage, string> = {
  preparing: 'Bereitet vor', uploading: 'Lädt deine Dateien hoch', generating: 'Higgsfield generiert', downloading: 'Lädt das Video herunter', done: 'Fertig'
}
export const JOB_SHORT: Record<JobStage, string> = { preparing: 'Vorbereiten', uploading: 'Hochladen', generating: 'Generieren', downloading: 'Herunterladen', done: 'Fertig' }

/** A studio generation in progress, moved on by the tools the agent calls. */
export interface VideoJob { modelName: string; typicalSeconds: number; started: string; stage: JobStage; generationStarted: string | null }

/** The stage a tool call means (Piko's own tools and mcp__<connection>__<tool>), null when it says nothing. */
export function jobStageForTool(fullName: string): JobStage | null {
  const name = fullName.split('__').pop() ?? fullName
  if (['upload_file', 'media_upload', 'media_confirm', 'media_import_url'].includes(name)) return 'uploading'
  if (name.startsWith('generate_') || ['execute_preset', 'jobs_wait', 'job_display'].includes(name)) return 'generating'
  if (name.startsWith('editing_room_') || ['export_editing_room', 'inspect_editing_room'].includes(name)) return 'generating'
  if (name === 'download_file') return 'downloading'
  if (name === 'show_images') return 'done'
  return null
}

/** 0…1 for the bar; while Higgsfield works it creeps up with the time the model usually takes. */
export function jobProgress(job: VideoJob, now = Date.now()): number {
  switch (job.stage) {
    case 'preparing': return 0.04
    case 'uploading': return 0.12
    case 'generating': {
      const elapsed = (now - new Date(job.generationStarted ?? now).getTime()) / 1000
      return 0.2 + 0.7 * (1 - Math.exp(-elapsed / Math.max(30, job.typicalSeconds * 0.8)))
    }
    case 'downloading': return 0.94
    default: return 1
  }
}

// MARK: - Higgsfield balance

export interface HiggsfieldState { credits: number | null; summary: string | null; updatedAt: string | null; refreshing: boolean; problem: string | null }
export const isLowCredits = (s: HiggsfieldState): boolean => (s.credits ?? 1) < 5

// MARK: - Pipeline state (main → window)

export interface PipelineState { running: boolean; startedAt: string | null; beginningsProblem: string | null; step: string | null }
export interface PartFiles {
  script: string; scriptPath: string; voiceDir: string; partDir: string
  recordings: { path: string; seconds: number }[]
  video: string | null
}

declare module '../ipc' {
  interface Api {
    // TikTok projects
    'video.tiktok.get': (folderId: string) => Promise<TikTokProject>
    'video.tiktok.save': (folderId: string, project: TikTokProject) => Promise<void>
    /** New project: a folder of kind "tiktok" with "Regie" in it. Returns the lead's id. */
    'video.tiktok.create': (name: string) => Promise<string>
    /** Finishes (or re-saves) the setup; `removedReferences` are deleted now. */
    'video.tiktok.complete': (leadId: string, project: TikTokProject, removedReferences: string[]) => Promise<void>
    /** Saves the first-part choice and updates Regie's briefing. */
    'video.tiktok.saveFirstPart': (leadId: string, first: FirstPart) => Promise<void>
    'video.tiktok.addReference': (folderId: string, sourcePath: string) => Promise<string>
    'video.tiktok.root': (folderId: string) => Promise<string>
    'video.tiktok.access': () => Promise<AIAccess>
    /** Absolute path of a style's preview GIF, or null. */
    'video.tiktok.stylePreview': (preview: string) => Promise<string | null>
    /** Ids of the local voice models that are downloaded (best effort; [] when unknown). */
    'video.tiktok.installedVoices': () => Promise<string[] | null>
    'video.tiktok.state': (folderId: string) => Promise<PipelineState>
    'video.tiktok.partFiles': (folderId: string, number: number) => Promise<PartFiles>
    'video.tiktok.suggestBeginnings': (leadId: string) => Promise<void>
    'video.tiktok.startFirstPart': (leadId: string, idea: string) => Promise<void>
    'video.tiktok.startNextPart': (leadId: string, kind: PartKind, idea: string) => Promise<number | null>
    'video.tiktok.approve': (leadId: string) => Promise<void>
    'video.tiktok.revise': (leadId: string, feedback: string) => Promise<void>
    'video.tiktok.retry': (leadId: string) => Promise<void>
    'video.tiktok.cancel': (folderId: string) => Promise<void>

    // Video files
    /** A still frame (JPEG in the temp folder) about one second in; null when ffmpeg is missing. */
    'video.thumbnail': (videoPath: string, maxSide?: number) => Promise<string | null>
    'video.duration': (path: string) => Promise<number | null>

    // Video studio
    /** Copies a picked or dropped file into "Wissen/Video-Studio/" of the agent; returns the stored path. */
    'video.studio.store': (agentId: string, path: string) => Promise<string>
    /** The first `seconds` of a video as a new file next to it. */
    'video.studio.trim': (path: string, seconds: number) => Promise<string>
    /** Paths relative to the agent's folder, as the order carries them. */
    'video.studio.relative': (agentId: string, path: string) => Promise<string>
    'video.studio.resolve': (agentId: string, relative: string) => Promise<string | null>
    /** Videos in the agent's folder, newest first (to pick as reference or to extend). */
    'video.studio.recentVideos': (agentId: string) => Promise<string[]>
    /** Starts the progress bar for an order the chat is about to send. */
    'video.studio.beginJob': (agentId: string, modelId: string, mode: StudioMode) => Promise<void>
    'video.studio.cancelJob': (agentId: string) => Promise<void>
    'video.studio.job': (agentId: string) => Promise<VideoJob | null>
    /** Saves the studio order and starts the agent in the selected or newly created chat. */
    'video.studio.send': (agentId: string, order: StudioOrder, chatId?: string) => Promise<{ chatId: string }>

    // Higgsfield
    'video.higgsfield.state': () => Promise<HiggsfieldState>
    'video.higgsfield.refresh': (maxAgeSeconds?: number) => Promise<HiggsfieldState>
  }
  interface Events {
    /** A project's JSON changed (or its pipeline state). */
    'video.tiktok.changed': { folderId: string }
    'video.studio.job': { agentId: string; job: VideoJob | null }
    'video.higgsfield.changed': HiggsfieldState
  }
}
export {}
