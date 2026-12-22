// Channels and shared logic of the "video" module (video studio, video analysis, voiceovers, TikTok projects).
// Owner: module D (see desktop/SWARM.md). Mirrors TikTokProject.swift, TikTokAI.swift, TikTokPipeline.swift (the pure
// parts), VideoStudio.swift and HiggsfieldBalance.swift. Everything here is plain data and pure functions, so the main
// process and the window share one copy.

import { elevenVoiceOf } from './voice'
import { claudeAPI, claudeSubscription, codexModels, modelName, openAI, type AIModel } from '../catalog'

// MARK: - TikTok project

export type ScriptMode = 'assistant' | 'own'
export type StyleKind = 'preset' | 'custom'
export type LengthMode = 'exact' | 'range'
export type FirstPartMode = 'piko' | 'own'
export type VideoFormat = '9:16' | '16:9'
/** How the animator renders the picture: in code as a 2D animation (skills, HyperFrames) or as 3D with Blender, run without a window. */
export type RenderKind = 'animation' | 'blender' | 'three'
export const RENDER_KINDS: readonly RenderKind[] = ['animation', 'blender', 'three']
export const BLENDER_URL = 'https://www.blender.org/download/'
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
  /** The user looked at the finished video and closed it ("Fertigstellen"); false = the feedback step is open. */
  finished?: boolean
}

/** A figure of the series; with `main` it has to appear in every video. Its pictures live in Figuren/ of the project. */
export interface TikTokCharacter {
  id: string
  name: string
  /** Free text: who it is, what it looks like, what it does in the videos. */
  notes: string
  /** The main character: appears in every video. */
  main: boolean
  /** Relative to the project folder (Figuren/…). */
  images: string[]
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
  /** How the free voice sounds ("Eigene Stimme" of Qwen3-TTS Stimmdesign or an own design model); given with every take. */
  voiceDescription: string
  scriptMode: ScriptMode
  styleKind: StyleKind
  stylePreset: string
  customStyleName: string
  customStyleNotes: string
  /** Relative to the project folder. */
  referenceImages: string[]
  /** Reference characters (with pictures), for preset and own styles alike. */
  characters: TikTokCharacter[]
  lengthMode: LengthMode
  lengthSeconds: number
  lengthRange: string
  lengthMinSeconds: number
  lengthMaxSeconds: number
  format: VideoFormat
  storyModel: string
  videoModel: string
  antialgorithm: boolean
  /** Background music, relative to the project folder (Musik/…); empty = none. Part N takes track N (round robin). */
  musicTracks: string[]
  /** Loudness of the music under the voice, 0…1. */
  musicVolume: number
  /** Piko also looks for stock clips and photos (Pexels, Pixabay) for every scene; the style's skill stays the main way. */
  stockMedia: boolean
  /** Caption look: '' = as the style does it, 'none' = no captions, else a HyperFrames caption style (CAPTION_STYLES). */
  captionStyle: string
  /** 'animation' (default), 'blender' (3D render with a bpy script) or 'three' (3D with Three.js and Piko's kit). */
  renderer: RenderKind
  setupComplete: boolean
  setupStep: number
  firstPart?: FirstPart | null
  parts: TikTokPart[]
  /** "story" | "voice" | "video" → agent id. */
  helpers: Record<string, string>
  /** Three suggestions for the next video, cleared when that video starts. */
  beginnings: string[]
}

export const TIKTOK_FILE = 'TikTok-Projekt.json'
export type TikTokVoiceSelection = Pick<TikTokProject, 'voice' | 'voiceDescription' | 'language'>
export const TIKTOK_SUMMARY = 'Projekt-Einstellungen.md'
export const TIKTOK_REFERENCES = 'Stil-Referenzen'
export const TIKTOK_CHARACTERS = 'Figuren'
export const TIKTOK_LEAD_NAME = 'Regie'
export const TIKTOK_STEP_COUNT = 7
export const TIKTOK_FIRST_REFERENCE_LIMIT = 3
export const SHARED_PREFIX = 'gemeinsam'
export const ANTIALGORITHM_REPO = 'https://github.com/mankidev/antialgorithm'
export const ANTIALGORITHM_ID = 'antialgorithm'
export const WORK_FOLDER = 'Arbeitsdateien'
export const MUSIC_FOLDER = 'Musik'
export const STOCK_FOLDER = 'Stock'
/** Loudness of the background music under the voice. */
export const MUSIC_VOLUMES: [number, string][] = [[0.08, 'Leise'], [0.14, 'Mittel'], [0.22, 'Deutlich']]
/** Secrets accounts for the stock libraries. */
export const STOCK_KEYS = { pexels: 'pexels', pixabay: 'pixabay' } as const

export function newProject(name: string): TikTokProject {
  return {
    version: 1, name, createdAt: new Date().toISOString(), topic: '', language: 'de-DE', voice: '', voiceDescription: '', scriptMode: 'assistant',
    styleKind: 'preset', stylePreset: '', customStyleName: '', customStyleNotes: '', referenceImages: [], characters: [], lengthMode: 'range',
    lengthSeconds: 30, lengthRange: 'short', lengthMinSeconds: 60, lengthMaxSeconds: 120, format: '9:16', storyModel: '',
    videoModel: '', antialgorithm: true, musicTracks: [], musicVolume: MUSIC_VOLUMES[1][0], stockMedia: false, captionStyle: '', renderer: 'animation', setupComplete: false, setupStep: 0, firstPart: null, parts: [], helpers: {}, beginnings: []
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
  if (!RENDER_KINDS.includes(p.renderer)) p.renderer = 'animation'
  p.characters = (Array.isArray(p.characters) ? p.characters : []).filter((c) => c && typeof c === 'object').map((c, i) => ({
    id: typeof c.id === 'string' && c.id ? c.id : `figur-${i + 1}`, name: typeof c.name === 'string' ? c.name : '', notes: typeof c.notes === 'string' ? c.notes : '',
    main: c.main === true, images: Array.isArray(c.images) ? c.images.filter((x) => typeof x === 'string') : []
  }))
  p.parts = (p.parts ?? []).map((x) => ({ number: Number(x.number) || 1, idea: x.idea ?? '', kind: x.kind ?? null, stage: x.stage ?? 'writing', problem: x.problem ?? null, feedback: x.feedback ?? null, finished: x.finished ?? x.stage === 'done' }))
  return p
}

/** The folder's knowledge file with the user's feedback; every helper reads it before a new part. */
export const FEEDBACK_FILE = 'Wissen/Video-Feedback.md'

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

// MARK: HyperFrames (free skills for the animator) and its caption styles

export const HYPERFRAMES_REPO = 'heygen-com/hyperframes'
/** Where the HyperFrames skills lie in the project (relative); the CLI runs through <this>/hyperframes/scripts/plugin-cli.mjs. */
export const HYPERFRAMES_SKILLS = 'Skills/hyperframes'
/** Every spoken word in HyperFrames' caption format, next to Untertitel.json. */
export const CAPTION_WORDS_FILE = 'Untertitel-Woerter.json'

export interface CaptionStyle { id: string; name: string; blurb: string; poster: string; video: string }
const HF_STATIC = 'https://static.heygen.ai/hyperframes-oss/'
const caption = (id: string, name: string, blurb: string, video: string): CaptionStyle =>
  ({ id: 'caption-' + id, name, blurb, poster: `${HF_STATIC}docs/images/catalog/components/caption-${id}.png`, video: HF_STATIC + video })
const v1 = (id: string, file = id): string => `registry/components/caption-${file}/preview.mp4?v=1779051416`
const v2 = (id: string): string => `registry/components/caption-${id}/preview-v2.mp4`

/** The caption styles of the HyperFrames registry that have a preview (registry/components/caption-*). */
export const CAPTION_STYLES: CaptionStyle[] = [
  caption('highlight', 'Markiert', 'Farbbalken hinter dem gerade gesprochenen Wort, typisch TikTok', v2('highlight')),
  caption('pill-karaoke', 'Karaoke-Pille', 'Pille als Hintergrund, das aktuelle Wort leuchtet auf', v1('pill-karaoke')),
  caption('kinetic-slam', 'Einzelwort groß', 'Ein Wort füllt das Bild und fliegt abwechselnd herein', v1('kinetic-slam')),
  caption('emoji-pop', 'Emoji-Pop', 'Umrandete Schrift mit passenden Emojis, springt herein', v1('emoji-pop')),
  caption('gradient-fill', 'Farbverlauf', 'Schrift mit Farbverlauf, federt herein', v2('gradient-fill')),
  caption('editorial-emphasis', 'Magazin', 'Zwei Schriften, wichtige Wörter deutlich größer', v1('editorial-emphasis')),
  caption('clip-wipe', 'Wischen', 'Jedes Wort wird von links nach rechts aufgedeckt', v2('clip-wipe')),
  caption('weight-shift', 'Elegant', 'Die Schrift wird beim Sprechen fetter, ruhig und edel', v2('weight-shift')),
  caption('neon-glow', 'Neon', 'Cyan und Magenta leuchten, Schlüsselwörter in Akzentfarbe', v1('neon-glow')),
  caption('neon-accent', 'Neon bunt', 'Mehrfarbiges Neon, das leicht schwebt', v1('neon-accent')),
  caption('particle-burst', 'Funken', 'Schlüsselwörter lösen bunte Partikel aus', v1('particle-burst')),
  caption('texture', 'Textur', 'Große Großbuchstaben mit Lava-, Marmor- oder Metalloberfläche', v1('texture', 'texture-lava')),
  caption('glitch-rgb', 'Glitch', 'Farbversatz und Röhrenfernseher-Streifen', v2('glitch-rgb')),
  caption('matrix-decode', 'Entschlüsseln', 'Buchstaben flackern, bevor das Wort steht', v2('matrix-decode'))
]

export function captionText(p: Pick<TikTokProject, 'captionStyle'>): string {
  if (!p.captionStyle) return 'wie der Stil es macht'
  if (p.captionStyle === 'none') return 'keine'
  return CAPTION_STYLES.find((c) => c.id === p.captionStyle)?.name ?? p.captionStyle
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

export function minSeconds(p: TikTokProject): number {
  if (p.lengthMode === 'exact') return p.lengthSeconds
  if (p.lengthRange === LENGTH_CUSTOM) return Math.min(p.lengthMinSeconds, p.lengthMaxSeconds)
  return ({ veryShort: 7, short: 15, medium: 30, long: 60 } as Record<string, number>)[p.lengthRange] ?? 60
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

/** Every picture file of the project's characters (relative paths). */
export const characterImages = (p: Pick<TikTokProject, 'characters'>): string[] => p.characters.flatMap((c) => c.images)

/** The characters as rules for the story writer and the animator; '' when there are none. `folder` = where the pictures lie relative to the agent's folder. */
export function characterRules(p: Pick<TikTokProject, 'characters'>, forVideo: boolean): string {
  const list = p.characters.filter((c) => c.name.trim() || c.images.length)
  if (!list.length) return ''
  const lines = list.map((c) => {
    const pics = c.images.length ? ` Bilder: ${c.images.join(', ')}.` : ''
    return `  - ${c.name.trim() || 'Figur'}${c.main ? ' (Hauptcharakter: kommt in JEDEM Video vor)' : ' (Nebenfigur: nur, wenn es zur Geschichte passt)'}.${c.notes.trim() ? ' ' + c.notes.trim() : ''}${pics}`
  })
  const rule = forVideo
    ? 'Sieh dir die Bilder jeder Figur an und zeichne/baue sie in jedem Video erkennbar gleich (Gesicht, Körperform, Farben, Kleidung, Proportionen). Erfinde kein neues Aussehen. Der Hauptcharakter ist in jeder Szene, in der es zur Handlung passt, im Bild und mindestens im Hook und im Schluss sichtbar.'
    : 'Bau die Figuren in die Geschichte ein und gib ihnen im Bildplan eine feste Rolle. Der Hauptcharakter muss in jedem Video vorkommen (mindestens im Hook oder im Schluss) und verhält sich immer gleich; beschreib im Bildplan, wo und was er tut.'
  return `- Figuren der Serie:\n${lines.join('\n')}\n  ${rule}`
}

export const renderText = (r: RenderKind): string => (r === 'blender' ? '3D mit Blender (Python-Skript, ohne Fenster gerendert)' : r === 'three' ? '3D mit Three.js (Pikos 3D-Baukasten)' : 'Animation (Standard)')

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
    id: 'kokoro-en', name: 'Kokoro English', languages: ['en'], sizeText: '≈ 107 MB',
    blurb: 'Sehr natürliches Englisch (US und UK) · 28 Stimmen · schnell, auch auf Windows',
    voices: ['af_heart Heart', 'af_bella Bella', 'af_nicole Nicole', 'af_aoede Aoede', 'af_kore Kore', 'af_sarah Sarah', 'af_alloy Alloy',
      'af_nova Nova', 'af_sky Sky', 'af_jessica Jessica', 'af_river River', 'am_fenrir Fenrir', 'am_michael Michael', 'am_puck Puck',
      'am_echo Echo', 'am_eric Eric', 'am_liam Liam', 'am_onyx Onyx', 'am_santa Santa', 'am_adam Adam', 'bf_emma Emma',
      'bf_isabella Isabella', 'bf_alice Alice', 'bf_lily Lily', 'bm_fable Fable', 'bm_george George', 'bm_lewis Lewis', 'bm_daniel Daniel']
      .map((entry) => {
        const [id, name] = entry.split(' ')
        return { id: `kokoro-en/${id}`, model: 'kokoro-en', voiceID: id, name, detail: `${id[1] === 'f' ? 'Frauenstimme' : 'Männerstimme'} · ${id[0] === 'b' ? 'britisch' : 'amerikanisch'}` }
      })
  },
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
  const eleven = elevenVoiceOf(p.voice)
  if (eleven) return `${eleven.name} (ElevenLabs)`
  const f = findLocalVoice(p.voice)
  const own = isOwnVoice(p.voice) && p.voiceDescription.trim() ? `: „${p.voiceDescription.trim()}“` : ''
  return f ? `${f.voice.name} (${f.model.name})${own}` : '–'
}

/** The free voice of a design model ("<model>/design"): it sounds like its description. */
export const isOwnVoice = (voice: string): boolean => voice.endsWith('/design') && !voice.startsWith('elevenlabs:')

// MARK: AI models for story and video (TikTokAI.swift; the newest version of each line)

export const SUBSCRIPTION_PREFIX = 'abo:'
export const CODEX_PREFIX = 'codex:'
/** anthropic / openai: API key; claudeCode: Claude-Abo; codex: ChatGPT-Abo through Codex. */
export type ModelProvider = 'anthropic' | 'openai' | 'claudeCode' | 'codex'
export interface TikTokModel { id: string; provider: ModelProvider; family: string; name: string; blurb: string; colorHex: string }

// The same models and versions as the chat (shared/catalog.ts), newest version of each line first.
const fromCatalog = (list: AIModel[], provider: ModelProvider): TikTokModel[] =>
  list.map((m) => ({ id: m.id, provider, family: m.family, name: modelName(m), blurb: m.blurb, colorHex: m.colorHex }))
export const CLAUDE_API_MODELS: TikTokModel[] = fromCatalog(claudeAPI, 'anthropic')
export const CLAUDE_SUBSCRIPTION_MODELS: TikTokModel[] = fromCatalog(claudeSubscription, 'claudeCode')
export const OPENAI_MODELS: TikTokModel[] = fromCatalog(openAI, 'openai')
export const CODEX_MODELS: TikTokModel[] = fromCatalog(codexModels, 'codex')
export const ALL_TIKTOK_MODELS = [...CLAUDE_API_MODELS, ...CLAUDE_SUBSCRIPTION_MODELS, ...OPENAI_MODELS, ...CODEX_MODELS]
export const tiktokModel = (id: string): TikTokModel | undefined => ALL_TIKTOK_MODELS.find((m) => m.id === id)
export const providerOf = (id: string): ModelProvider =>
  tiktokModel(id)?.provider ?? (id.startsWith(SUBSCRIPTION_PREFIX) ? 'claudeCode' : id.startsWith(CODEX_PREFIX) ? 'codex' : id.startsWith('gpt-') ? 'openai' : 'anthropic')
/** Runs through a subscription (Claude-Abo or ChatGPT-Abo), not a key. */
export const isAbo = (id: string): boolean => providerOf(id) === 'claudeCode' || providerOf(id) === 'codex'
/** The newest version of each model line, plus `keep` (the chosen one) when it is older. */
export const newestOnly = (list: TikTokModel[], keep?: string): TikTokModel[] =>
  list.filter((m, i) => m.id === keep || list.findIndex((x) => x.family === m.family) === i)
/** "Opus 5.6 · Abo" / "Sol 6.2". */
export function modelDisplayName(id: string): string {
  const m = tiktokModel(id)
  if (!m) return id
  return isAbo(id) ? `${m.name} · Abo` : m.name
}
export const companyOf = (id: string): 'claude' | 'openai' => (providerOf(id) === 'openai' || providerOf(id) === 'codex' ? 'openai' : 'claude')
export const storyText = (id: string): string =>
  (tiktokModel(id) ? `${modelDisplayName(id)} (${companyOf(id) === 'claude' ? 'Claude' : providerOf(id) === 'codex' ? 'OpenAI, ChatGPT-Abo über Codex' : 'OpenAI'})` : '–')
export function videoText(id: string): string {
  const m = tiktokModel(id)
  if (!m) return '–'
  switch (m.provider) {
    case 'codex': return `${m.name} · Abo (OpenAI Codex)`
    case 'openai': return `${m.name} · API-Schlüssel (OpenAI Codex)`
    case 'claudeCode': return `${m.name} · Abo (Claude Code)`
    default: return `${m.name} · API-Schlüssel (Claude Code)`
  }
}

/** What is set up on this computer (from the main process). */
/** codex: Codex is signed in at all; chatgpt: signed in with a ChatGPT account (the subscription). */
export interface AIAccess { claudeCode: boolean; codex: boolean; chatgpt: boolean; codexInstalled: boolean; anthropicKey: boolean; openaiKey: boolean }
export interface Recommendation { modelID: string; reason: string }

/** How much a model draws from the Claude subscription's limit (or costs per call on an API key): 1 = very little … 4 = a lot. */
const USAGE_LEVEL: Record<string, number> = { Haiku: 1, Sonnet: 2, Opus: 3, Fable: 4, Luna: 1, Terra: 2, Sol: 3, GPT: 3, Astra: 4 }
const USAGE_WORD = ['', 'sehr wenig', 'wenig', 'viel', 'sehr viel']
export function usageLevel(id: string): number { return USAGE_LEVEL[tiktokModel(id)?.family ?? ''] ?? 0 }
/** "Abo-Verbrauch: wenig" (subscription) or "Kosten: wenig" (API key, Codex). */
export function usageText(id: string): string {
  const level = usageLevel(id)
  if (!level) return ''
  return `${isAbo(id) ? 'Abo-Verbrauch' : 'Kosten'}: ${USAGE_WORD[level]}`
}

/**
 * Scripts are short texts: Sonnet writes strong hooks and endings and uses only a fraction of the subscription's
 * limit. Opus only for long stories (a minute and more), where the thread of the story matters most.
 */
export function recommendedStory(p: TikTokProject, a: AIAccess): Recommendation {
  const long = p.scriptMode === 'assistant' && typicalSeconds(p) >= 60
  const claude = long ? 'claude-opus-5-6' : 'claude-sonnet-5-6'
  const what = p.scriptMode === 'own'
    ? 'prüft deine Skripte, schärft Anfang und Schluss und liefert Ideen'
    : long ? 'hält bei Geschichten über eine Minute den roten Faden bis zum Schluss'
      : 'schreibt starke Hooks, klare Schlüsse und natürliche Sprechertexte'
  const name = tiktokModel(claude)?.name ?? claude
  const thrift = long ? 'Es zieht mehr vom Limit, lohnt sich hier aber.' : 'Skripte sind kurze Texte – dafür braucht es kein Opus, und Sonnet schont dein Abo-Limit.'
  if (a.claudeCode) return { modelID: SUBSCRIPTION_PREFIX + claude, reason: `Läuft über dein Claude-Abo, keine Kosten pro Skript. ${name} ${what}. ${thrift}` }
  if (a.anthropicKey) return { modelID: claude, reason: `Läuft über deinen Claude-API-Schlüssel. ${name} ${what}.${long ? '' : ' Sonnet kostet pro Skript nur einen Bruchteil von Opus.'}` }
  if (a.chatgpt) {
    const id = CODEX_PREFIX + (long ? 'gpt-6.2-sol' : 'gpt-6.1-terra')
    return { modelID: id, reason: `Läuft über dein ChatGPT-Abo (Codex), keine Kosten pro Skript. ${tiktokModel(id)?.name} ${long ? 'hält lange Geschichten zusammen' : 'reicht für kurze Skripte und schont dein Limit'}.` }
  }
  if (a.openaiKey) {
    const id = long ? 'gpt-6.2-sol' : 'gpt-6.1-terra'
    return { modelID: id, reason: `Dein OpenAI-Schlüssel ist hinterlegt. ${modelDisplayName(id)} ${long ? 'hält lange Geschichten zusammen' : 'reicht für kurze Skripte und ist günstig'}.` }
  }
  return { modelID: SUBSCRIPTION_PREFIX + claude, reason: `Noch ist nichts verbunden. Am einfachsten ist dein Claude-Abo – ohne Kosten pro Skript. ${name} ${what}.` }
}

const DEMANDING = new Set(['animation-zach-3d-films', 'animation-low-poly', 'animation-ps2', 'animation-map-route', 'animation-breakdown',
  'animation-minecraft', 'animation-roblox', 'animation-sims', 'animation-kurzgesagt', 'animation-vox', 'animation-anthropic', 'stickman-a9',
  'shorts-painted', 'shorts-bright', 'shorts-inventor', 'shorts-minecraft'])

export function recommendedVideo(p: TikTokProject, a: AIAccess): Recommendation {
  if (!a.claudeCode && (a.codex || a.openaiKey)) {
    const strong = p.styleKind === 'custom' || DEMANDING.has(p.stylePreset) || typicalSeconds(p) >= 60
    const plain = strong ? 'gpt-6.2-sol' : 'gpt-6.1-terra'
    if (a.chatgpt) { const id = CODEX_PREFIX + plain; return { modelID: id, reason: `Codex ist mit deinem ChatGPT-Abo verbunden. ${tiktokModel(id)?.name} baut den Animationscode ohne Kosten pro Video.` } }
    const id = plain
    if (a.codex) return { modelID: id, reason: `Codex ist verbunden. ${modelDisplayName(id)} baut den Animationscode über dein Codex-Konto.` }
    return { modelID: id, reason: `Dein OpenAI-Schlüssel ist hinterlegt. ${modelDisplayName(id)} baut den Animationscode über deinen API-Schlüssel.` }
  }
  const prefix = a.claudeCode || !a.anthropicKey ? SUBSCRIPTION_PREFIX : ''
  const opus = prefix + 'claude-opus-5-6', sonnet = prefix + 'claude-sonnet-5-6'
  const missing = !a.claudeCode ? ' Dafür braucht Piko Claude Code auf diesem Computer.' : prefix === '' ? ' Läuft über deinen Claude-API-Schlüssel.' : ''
  const worth = prefix ? ' Opus zieht mehr vom Abo-Limit, spart aber Fehlversuche – und die würden mehr kosten.' : ' Opus kostet mehr, spart aber Fehlversuche.'
  if (p.styleKind === 'custom') return { modelID: opus, reason: 'Ein eigener Stil wird aus deinen Referenzbildern neu gebaut – Opus trifft den Look am genauesten.' + worth + missing }
  if (DEMANDING.has(p.stylePreset)) return { modelID: opus, reason: 'Dein Stil hat Tiefe, Kamerafahrten und viele bewegte Teile – Opus schreibt den Animationscode am saubersten.' + worth + missing }
  if (typicalSeconds(p) >= 60) return { modelID: opus, reason: 'Lange Videos heißen viele Szenen im Code – Opus behält den Überblick.' + worth + missing }
  return { modelID: sonnet, reason: `Dein Stil ist schlicht und die Videos kurz – Sonnet baut das sicher und schont ${prefix ? 'dein Abo-Limit' : 'dein Guthaben'}.` + missing }
}

/** The small helper tasks of a project (sharpening the topic or an idea): Sonnet, via the subscription first. */
export const REFINE_MODEL = 'claude-sonnet-5-6'
export type RefineKind = 'topic' | 'idea' | 'voice'
export interface Refinement { text: string; tips: string[] }

export function readiness(id: string, a: AIAccess): string | null {
  switch (providerOf(id)) {
    case 'claudeCode': return a.claudeCode ? null : 'Claude-Abo ist nicht verbunden (Claude Code fehlt)'
    case 'anthropic': return a.anthropicKey ? null : 'Kein Claude-API-Schlüssel hinterlegt'
    case 'codex': return !a.codexInstalled ? 'Codex ist auf diesem Computer nicht installiert' : a.chatgpt ? null : 'Codex ist nicht mit deinem ChatGPT-Konto angemeldet'
    default: return a.openaiKey ? null : 'Kein OpenAI-API-Schlüssel hinterlegt'
  }
}

export function videoReadiness(id: string, a: AIAccess): string | null {
  if (providerOf(id) === 'codex') return readiness(id, a)
  if (providerOf(id) === 'openai') {
    if (a.openaiKey) return null
    if (!a.codexInstalled) return 'Codex ist auf diesem Computer nicht installiert (oder OpenAI-API-Key hinterlegen)'
    return a.codex ? null : 'Codex ist nicht angemeldet (oder OpenAI-API-Key hinterlegen)'
  }
  if (!a.claudeCode) return 'Claude Code ist auf diesem Computer nicht installiert'
  return providerOf(id) === 'anthropic' && !a.anthropicKey ? 'Kein Claude-API-Schlüssel hinterlegt' : null
}

export const isKnownModel = (id: string): boolean => !!tiktokModel(id) || /^(abo:)?claude-|^(codex:)?gpt-/.test(id)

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
  if (p.characters.length) {
    lines.push('- Figuren (Referenz-Characters):')
    for (const c of p.characters) {
      lines.push(`  - ${c.name.trim() || 'Figur'}${c.main ? ' – Hauptcharakter, muss in jedem Video vorkommen' : ''}`)
      if (c.notes.trim()) lines.push(`    - Beschreibung: ${c.notes.trim()}`)
      for (const image of c.images) lines.push(`    - Bild: ${SHARED_PREFIX}/${image}`)
    }
  }
  lines.push(`- Videolänge: ${lengthText(p)}${p.lengthMode === 'exact' ? ' (genau)' : ' (ungefähr)'}`)
  lines.push(`- Format: ${formatLabel(p.format)}`)
  lines.push(`- Render-Art: ${renderText(p.renderer)}`)
  lines.push(`- Weg vom Durchschnitt (antialgorithm): ${p.antialgorithm ? 'an' : 'aus'}`)
  lines.push(`- Hintergrundmusik: ${p.musicTracks.length ? `${p.musicTracks.length} Titel (${MUSIC_VOLUMES.find(([v]) => v === p.musicVolume)?.[1] ?? 'eigene Lautstärke'}), mischt Piko nach dem Bau unter` : 'keine'}`)
  lines.push(`- Stock-Clips und -Fotos (Pexels, Pixabay) als Zusatzmaterial: ${p.stockMedia ? 'an' : 'aus'}`)
  lines.push(`- Untertitel: ${captionText(p)}`)
  lines.push(`- KI für Story & Skripte: ${storyText(p.storyModel)}`)
  lines.push(`- Videos baut ein Coding-Agent: ${videoText(p.videoModel)}`)
  if (p.firstPart) {
    lines.push('', '## Erster Part')
    lines.push(p.firstPart.mode === 'piko' ? 'Piko denkt sich den Anfang aus.' : `Vorgabe vom Nutzer: ${p.firstPart.idea}`)
  }
  return lines.join('\n') + '\n'
}

// MARK: Scripts (TikTokPipeline.parse and friends)

export interface ScriptScene {
  number: number; title: string; picture: string; action: string; overlay: string; narration: string
}
/** `sources`: the author's sources (the "Quellen:" part), shown with the script but never spoken. */
export interface Script { title: string; voiceStyle: string; scenes: ScriptScene[]; sources: string }

const SOURCES_LABEL = /^(?:[-*>\s]*)(?:\*\*)?(?:quellen?|sources?|belege?)(?:\*\*)?\s*:(?:\*\*)?/i
const SOURCES_INLINE = /\s*(?:\*\*)?(?:Quellen?|Sources?)(?:\*\*)?\s*:.*$/
const LINK = /\s*\(?(?:https?:\/\/|www\.)\S+\)?/g

/** Narration without anything that must not be read out: a "Quellen:" tail and links. */
function cleanNarration(text: string, found: string[]): string {
  let t = text
  const m = SOURCES_INLINE.exec(t)
  if (m) { found.push(m[0].trim().replace(SOURCES_LABEL, '').trim()); t = t.slice(0, m.index) }
  return t.replace(/\s*\([^)]*(?:https?:\/\/|www\.)[^)]*\)/g, '').replace(LINK, '').replace(/\s+([.,;:!?])/g, '$1').replace(/\s{2,}/g, ' ').trim()
}

function fieldValue(line: string, key: string): string | null {
  const plain = line.replace(/\*\*/g, '')
  if (!plain.toLowerCase().startsWith(key.toLowerCase() + ':')) return null
  return plain.slice(key.length + 1).trim()
}

/** Reads the script format the author is asked for; tolerant of small deviations. */
export function parseScript(text: string): Script {
  const script: Script = { title: '', voiceStyle: '', scenes: [], sources: '' }
  const sources: string[] = []
  let current: Omit<ScriptScene, 'number'> | null = null
  let field: 'picture' | 'action' | 'overlay' | 'narration' | 'sources' | '' = ''
  const close = (): void => {
    if (!current) return
    script.scenes.push({ ...current, number: script.scenes.length + 1, picture: current.picture.trim(),
      action: current.action.trim(), overlay: current.overlay.trim(), narration: cleanNarration(current.narration, sources) })
    current = null
  }
  const afterColon = (t: string): string => { const i = t.indexOf(':'); return i >= 0 ? t.slice(i + 1).trim() : t }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    let v: string | null
    if (SOURCES_LABEL.test(line)) { field = 'sources'; sources.push(line.replace(SOURCES_LABEL, '').trim()); continue }
    if (field === 'sources' && line && !line.startsWith('#')) { sources.push(line); continue }
    if (line.startsWith('## ')) {
      close()
      current = { title: afterColon(line.slice(3)), picture: '', action: '', overlay: '', narration: '' }
      field = ''
    }
    else if (line.startsWith('# ')) script.title = afterColon(line.slice(2))
    else if ((v = fieldValue(line, 'Sprechstil')) !== null) script.voiceStyle = v
    else if (current && (v = fieldValue(line, 'Bild')) !== null) { current.picture = v; field = 'picture' }
    else if (current && (v = fieldValue(line, 'Bewegung')) !== null) { current.action = v; field = 'action' }
    else if (current && (v = fieldValue(line, 'Einblendung')) !== null) { current.overlay = v; field = 'overlay' }
    else if (current && (v = fieldValue(line, 'Sprecher')) !== null) { current.narration = v; field = 'narration' }
    else if (line && current && field && field !== 'sources') current[field] += ' ' + line
  }
  close()
  script.sources = sources.filter(Boolean).join(' ').trim()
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

/** `estimateSeconds`: rough length of the running step (from earlier runs), for "noch ca. 4 Min.". */
export interface PipelineState { running: boolean; startedAt: string | null; beginningsProblem: string | null; step: string | null; estimateSeconds?: number | null }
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
    /** Copies a picture of a character into Figuren/ of the project; returns its relative path. */
    'video.tiktok.addCharacterImage': (folderId: string, sourcePath: string) => Promise<string>
    /** Feedback on a finished video: the points go into the folder's knowledge (Wissen/Video-Feedback.md), the part counts as finished. */
    'video.tiktok.finishPart': (leadId: string, partNumber: number, points: string[]) => Promise<void>
    /** The latest video once more, with these points (also kept in the knowledge). */
    'video.tiktok.improveVideo': (leadId: string, points: string[]) => Promise<void>
    /** A part and its folder go to the trash. */
    'video.tiktok.deletePart': (folderId: string, partNumber: number) => Promise<void>
    /** Path of Wissen/Video-Feedback.md and how many points it holds. */
    'video.tiktok.feedbackInfo': (folderId: string) => Promise<{ path: string; points: number }>
    /** Copies a music file into Musik/ of the project; returns its relative path. */
    'video.tiktok.addMusic': (folderId: string, sourcePath: string) => Promise<string>
    'video.tiktok.root': (folderId: string) => Promise<string>
    'video.tiktok.access': () => Promise<AIAccess>
    /** Absolute path of a style's preview GIF, or null. */
    'video.tiktok.stylePreview': (preview: string) => Promise<string | null>
    /** Path of the installed Blender program, or null when Blender is missing. */
    'video.tiktok.blender': () => Promise<string | null>
    /** Path of the browser that renders Three.js, or null when none is installed. */
    'video.tiktok.three': () => Promise<string | null>
    /** Ids of the local voice models that are downloaded (best effort; [] when unknown). */
    'video.tiktok.installedVoices': () => Promise<string[] | null>
    'video.tiktok.voiceReference': (folderId: string, selection: TikTokVoiceSelection) => Promise<boolean>
    'video.tiktok.previewVoiceReference': (folderId: string, selection: TikTokVoiceSelection, excerpt?: string) => Promise<boolean>
    'video.tiktok.confirmVoiceReference': (folderId: string, selection: TikTokVoiceSelection) => Promise<void>
    'video.tiktok.state': (folderId: string) => Promise<PipelineState>
    'video.tiktok.readableCopy': (folderId: string, number: number) => Promise<string>
    'video.tiktok.checkExport': (folderId: string, number: number) => Promise<{ summary: string; warnings: string[] }>
    'video.tiktok.partFiles': (folderId: string, number: number) => Promise<PartFiles>
    'video.tiktok.suggestBeginnings': (leadId: string) => Promise<void>
    'video.tiktok.startFirstPart': (leadId: string, idea: string) => Promise<void>
    'video.tiktok.startNextPart': (leadId: string, kind: PartKind, idea: string) => Promise<number | null>
    'video.tiktok.approve': (leadId: string) => Promise<void>
    'video.tiktok.revise': (leadId: string, feedback: string) => Promise<void>
    'video.tiktok.retry': (leadId: string) => Promise<void>
    'video.tiktok.continue': (leadId: string) => Promise<void>
    'video.tiktok.cancel': (folderId: string) => Promise<void>
    /** Sharpens the topic (setup) or a part's idea with a small model call; nothing is saved. */
    'video.tiktok.refine': (kind: RefineKind, project: TikTokProject, text: string, partNumber?: number) => Promise<Refinement>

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
