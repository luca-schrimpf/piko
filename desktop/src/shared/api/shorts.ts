// Channels and shared logic of the "shorts" module: channel profiles for TikTok and YouTube Shorts with their brand
// pictures and a stock of ideas. Plan: docs/Video-Shorts Bauplan.md. Everything here is plain data and pure functions.

import { RENDER_KINDS, VIDEO_STYLES, findLanguage, findStyle, renderText, type RenderKind } from './video'

export const SHORTS_KIND = 'shorts'
export const PROFILE_FILE = 'Profil.json'
export const IDEAS_FILE = 'Ideen.json'
export const PROFILE_SUMMARY = 'Kanal-Profil.md'
export const BRAND_FOLDER = 'Marke'
export const DRAFTS_FOLDER = 'Entwürfe'
export const FIGURE_FOLDER = 'Figur'
export const FIGURE_IMAGE_LIMIT = 6
export const FIGURE_LIMIT = 8

export type Platform = 'tiktok' | 'youtube'
export type ChannelType = 'comedy' | 'facts' | 'story' | 'lyrics'
/** 'earn': every rule of docs/Monetarisierungsregeln.md applies; 'fun': the pure payout rules don't. */
export type Goal = 'earn' | 'fun'
/** 'steps': the user approves script and voice; 'final': only the finished video. Used by the video flow. */
export type Approvals = 'steps' | 'final'
export type BrandKind = 'avatar' | 'banner'
export type SetupStep = 'images' | 'voice' | 'done'

export const PLATFORMS: { id: Platform; label: string }[] = [{ id: 'tiktok', label: 'TikTok' }, { id: 'youtube', label: 'YouTube' }]

export interface ChannelInfo { id: ChannelType; label: string; blurb: string; arc: string; rules: string }
export const CHANNEL_TYPES: ChannelInfo[] = [
  { id: 'comedy', label: 'Comedy mit Figur', blurb: 'Eine Figur, kleine Katastrophen, trockene Pointen',
    arc: 'harmloser Auslöser → falscher Schluss → Steigerung → scheinbare Rettung → eigene Konsequenz',
    rules: 'Der Witz kommt aus der Figur und ihren Folgerungen. Man sieht ihr Problem in den ersten zwei Sekunden. Ein früh gezeigter Gegenstand löst später die Wendung aus.' },
  { id: 'facts', label: 'Fakten & Wissen', blurb: 'Eine überraschende Behauptung, kurz und belegt erklärt',
    arc: 'überraschende Behauptung → zwei bis drei aufeinander aufbauende, belegbare Fakten → Aha',
    rules: 'Nur Fakten, die sich mit seriösen Quellen belegen lassen. Kein Rat zu Gesundheit, Finanzen, Recht oder Politik.' },
  { id: 'story', label: 'Geschichten & Mystery', blurb: 'Erfundene Geschichten mit Rätsel und Wendung',
    arc: 'Rätsel → Hinweise → Wendung → Auflösung',
    rules: 'Eigene, erfundene Geschichten. Keine nacherzählten Beiträge anderer und keine echten Verbrechen oder Privatpersonen.' },
  { id: 'lyrics', label: 'Musik & Lyrics', blurb: 'Liedzeilen im Takt mit eigener Bildgeschichte',
    arc: 'Stimmung des Songs → kleine Bildgeschichte, die mit dem Refrain kippt → Schlussbild',
    rules: 'Die Idee beschreibt nur die Bildgeschichte und die Stimmung. Nie Liedzeilen zitieren. Der Text allein reicht nicht, das Bild erzählt eine eigene Geschichte.' }
]
export const channelInfo = (t: ChannelType): ChannelInfo => CHANNEL_TYPES.find((c) => c.id === t) ?? CHANNEL_TYPES[0]

/** `look` may be empty. `images`: reference pictures, relative to the profile's folder; absolute until the profile is saved. */
export interface Figure { name: string; look: string; character: string; images: string[]; /** Piko voice; '' = the narrator speaks for it. */ voice: string; voiceDescription: string
  /** Serif subtitles only: '' = white, 'yellow' = pale yellow, 'top' = white at the top (a voice from off screen). */
  caption: CaptionPlace }
export const CAPTION_PLACES = ['', 'yellow', 'top'] as const
export type CaptionPlace = (typeof CAPTION_PLACES)[number]
/** How Piko's own subtitles look: 'bold' with the stressed word orange, 'serif' like a film, one color per speaker. */
export const CAPTION_LOOKS = ['bold', 'serif'] as const
export type CaptionLook = (typeof CAPTION_LOOKS)[number]
export const blankFigure = (images: string[] = []): Figure => ({ name: '', look: '', character: '', images, voice: '', voiceDescription: '', caption: '' })
/** The figures with a voice of their own, as a video's cast. */
export const figureCast = (figures: Figure[]): { speaker: string; voice: string; voiceDescription: string }[] =>
  figures.filter((f) => f.name.trim() && f.voice).map((f) => ({ speaker: f.name, voice: f.voice, voiceDescription: f.voiceDescription }))

/** How the figure looks, in words for a model. The user's pictures always win over the text. */
export function figureLook(f: Figure): string {
  if (f.images.length) return `${f.look ? f.look + ' ' : ''}Maßgeblich sind die Referenzbilder des Nutzers (im Kanalordner: ${f.images.join(', ')}). Erfinde kein anderes Aussehen und keine andere Kleidung.`
  return f.look || 'nicht festgelegt, es gilt der Avatar des Kanals.'
}

/** What the user fills in or Piko proposes, before pictures and voice. */
export interface ProfileFields {
  name: string
  /** Without "@". */
  handle: string
  platforms: Platform[]
  type: ChannelType
  goal: Goal
  /** TikTokLanguage id, e.g. "de-DE". */
  language: string
  topic: string
  audience: string
  tone: string
  /** The channel description shown on the platform. */
  bio: string
  /** The recurring figures, the main one first. Empty = a channel without. */
  figures: Figure[]
  /** VideoStyle id, or the id of an own style. */
  styleId: string
  /** The style drawn in 2D, or as 3D with Blender or Three.js. */
  renderer: RenderKind
  captionLook: CaptionLook
  lengthMin: number
  lengthMax: number
}

export interface ShortsProfile extends ProfileFields {
  version: number
  createdAt: string
  setup: SetupStep
  /** Relative to the profile's folder; '' = none. */
  avatar: string
  banner: string
  /** Piko voice "<model>/<voice>"; '' = not chosen yet. */
  voice: string
  voiceDescription: string
  approvals: Approvals
}

export interface Proposal { fields: ProfileFields; ideas: IdeaText[] }
export interface ProposalRequest { wish: string; platforms: Platform[]; goal: Goal; language: string; previous: string[]; /** Pictures of a figure the user already has. */ images: string[] }

export interface IdeaText { title: string; hook: string; plot: string; ending: string }
export type IdeaStatus = 'open' | 'dismissed'
export interface Idea extends IdeaText {
  id: string
  /** What only this user brings in: an own joke, opinion, memory (rule V2). */
  twist: string
  status: IdeaStatus
  source: 'piko' | 'user' | 'regie'
  createdAt: string
}

/** What is running for a profile right now. */
export interface ShortsActivity {
  images: { kind: BrandKind; startedAt: string } | null
  imageProblem: string | null
  ideas: boolean
  ideasProblem: string | null
}

export interface ProfileEntry { folderId: string; leadId: string | null; root: string; profile: ShortsProfile }
export interface ImageAccess { installed: boolean; chatgpt: boolean }

export const blankFields = (): ProfileFields => ({
  name: '', handle: '', platforms: ['tiktok'], type: 'comedy', goal: 'earn', language: 'de-DE', topic: '', audience: '', tone: '', bio: '',
  figures: [], styleId: 'stickman-a4', renderer: 'animation', captionLook: 'bold', ...defaultLength('earn', ['tiktok'])
})

/** TikTok pays from one minute on; a little more keeps a cut from falling below it. */
export function defaultLength(goal: Goal, platforms: Platform[]): { lengthMin: number; lengthMax: number } {
  return goal === 'earn' && platforms.includes('tiktok') ? { lengthMin: 61, lengthMax: 75 } : { lengthMin: 25, lengthMax: 40 }
}
export const LENGTH_LIMITS = { min: 7, max: 180 }

/** Styles that look like someone else's game: not for channels that want to earn (rules R1, R2). */
const BRANDED = new Set(['animation-roblox', 'animation-minecraft', 'animation-sims', 'animation-ps2', 'shorts-minecraft'])
export const styleAllowed = (id: string, goal: Goal): boolean => !!styleOf(id) && (goal !== 'earn' || !BRANDED.has(id))
/** Why this style can't be used, or ''. */
export const styleProblem = (id: string, goal: Goal): string => (styleAllowed(id, goal) ? ''
  : styleOf(id) ? 'Dieser Stil ist zu nah an einer fremden Spielwelt, um damit Geld zu verdienen' : 'Den gewählten Bildstil gibt es nicht mehr. Wähl einen anderen')
export const allowedStyles = (goal: Goal): typeof VIDEO_STYLES => VIDEO_STYLES.filter((s) => styleAllowed(s.id, goal))

// MARK: Own styles

export type StyleOrigin = 'own' | 'video' | 'import'
/** A look of the user's own, for every channel. Pictures are full paths. */
export interface OwnStyle {
  id: string; name: string; blurb: string
  /** How it looks, in words for the animator: colours, shapes, light, camera, pace. */
  look: string
  renderer: RenderKind
  images: string[]
  /** '' = none. */
  preview: string
  origin: StyleOrigin
  createdAt: string
}
export type StyleDraft = Omit<OwnStyle, 'id' | 'createdAt'> & { id: string | null }
export const STYLE_PREFIX = 'eigen-'
export const STYLE_IMAGE_LIMIT = 6
export const STYLE_LOOK_LIMIT = 6000
export const STYLE_FILE_EXTENSION = 'pikostil'
export const STYLE_REFERENCES = 'Stil-Referenzen'
export const blankStyle = (): StyleDraft => ({ id: null, name: '', blurb: '', look: '', renderer: 'three', images: [], preview: '', origin: 'own' })
export const isOwnStyle = (id: string): boolean => id.startsWith(STYLE_PREFIX)
let library: OwnStyle[] = []
/** Both sides of Piko keep the list at hand: the main process when it reads or writes it, the window when it loads. */
export const setOwnStyles = (list: OwnStyle[]): void => { library = list }
export const ownStyle = (id: string): OwnStyle | undefined => library.find((s) => s.id === id)
/** Name and short text of a template or an own style. */
export const styleOf = (id: string): { name: string; blurb: string } | undefined => (isOwnStyle(id) ? ownStyle(id) : findStyle(id))

const text = (v: unknown, max = 2000): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const oneOf = <T extends string>(v: unknown, all: readonly T[], fallback: T): T => (all.includes(v as T) ? (v as T) : fallback)
const seconds = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(LENGTH_LIMITS.max, Math.max(LENGTH_LIMITS.min, Math.round(v))) : fallback

export const cleanHandle = (v: string): string => v.normalize('NFKD').replace(/ß/g, 'ss').replace(/[^\w.]/g, '').toLowerCase().slice(0, 24)

/** Every field checked, defaults where something is missing, so older and hand-edited files still open. */
export function normalizeFields(raw: unknown, base: ProfileFields = blankFields()): ProfileFields {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const platforms = Array.isArray(r.platforms) ? PLATFORMS.map((p) => p.id).filter((p) => (r.platforms as unknown[]).includes(p)) : base.platforms
  const goal = oneOf(r.goal, ['earn', 'fun'] as const, base.goal)
  // Files from before several figures have one under "figure".
  const figures = (Array.isArray(r.figures) ? r.figures : [r.figure]).filter((f): f is Record<string, unknown> => !!f && typeof f === 'object' && !!text(f.name, 60)).slice(0, FIGURE_LIMIT)
    .map((f): Figure => ({ name: text(f.name, 60), look: text(f.look), character: text(f.character), voice: text(f.voice, 300), voiceDescription: text(f.voiceDescription),
      caption: oneOf(f.caption, CAPTION_PLACES, ''),
      images: (Array.isArray(f.images) ? f.images : []).filter((i): i is string => typeof i === 'string' && !!i).slice(0, FIGURE_IMAGE_LIMIT) }))
  const chosen = platforms.length ? platforms : base.platforms
  const length = defaultLength(goal, chosen)
  const a = seconds(r.lengthMin, length.lengthMin), b = seconds(r.lengthMax, length.lengthMax)
  return {
    name: text(r.name, 60) || base.name, handle: cleanHandle(text(r.handle, 60)), platforms: chosen,
    type: oneOf(r.type, CHANNEL_TYPES.map((c) => c.id), base.type), goal,
    language: findLanguage(text(r.language) || base.language).id, topic: text(r.topic, 6000), audience: text(r.audience), tone: text(r.tone), bio: text(r.bio, 1000),
    figures, styleId: isOwnStyle(text(r.styleId)) || findStyle(text(r.styleId)) ? text(r.styleId) : base.styleId, renderer: oneOf(r.renderer, RENDER_KINDS, base.renderer),
    captionLook: oneOf(r.captionLook, CAPTION_LOOKS, base.captionLook),
    lengthMin: Math.min(a, b), lengthMax: Math.max(a, b)
  }
}

export function normalizeProfile(raw: unknown, name: string): ShortsProfile {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    ...normalizeFields(raw, { ...blankFields(), name }), version: 1, createdAt: text(r.createdAt) || new Date().toISOString(),
    setup: oneOf(r.setup, ['images', 'voice', 'done'] as const, 'done'), avatar: text(r.avatar), banner: text(r.banner),
    voice: text(r.voice), voiceDescription: text(r.voiceDescription), approvals: oneOf(r.approvals, ['steps', 'final'] as const, 'steps')
  }
}

export function normalizeIdeas(raw: unknown): Idea[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((x) => x && typeof x === 'object' && text(x.title)).map((x, i) => ({
    ...ideaText(x), id: text(x.id) || `idee-${i + 1}`, twist: text(x.twist),
    status: oneOf(x.status, ['open', 'dismissed'] as const, 'open'), source: oneOf(x.source, ['piko', 'user', 'regie'] as const, 'piko'),
    createdAt: text(x.createdAt) || new Date(0).toISOString()
  }))
}
export const ideaText = (x: Record<string, unknown>): IdeaText =>
  ({ title: text(x.title, 120), hook: text(x.hook, 600), plot: text(x.plot, 2000), ending: text(x.ending, 600) })

/** Why the fields can't be saved yet, or ''. */
export function fieldsProblem(f: ProfileFields): string {
  if (!f.name.trim()) return 'Der Kanal braucht einen Namen'
  if (!f.platforms.length) return 'Wähl TikTok, YouTube oder beides'
  if (!f.topic.trim()) return 'Beschreib kurz das Thema'
  if (f.figures.some((x) => !x.name.trim())) return 'Jede Figur braucht einen Namen'
  const names = f.figures.map((x) => x.name.trim().toLowerCase())
  if (new Set(names).size < names.length) return 'Zwei Figuren heißen gleich'
  if (styleProblem(f.styleId, f.goal)) return styleProblem(f.styleId, f.goal)
  if (f.lengthMax < f.lengthMin) return 'Die längste Dauer muss über der kürzesten liegen'
  return ''
}

/** Things worth knowing about earning money with these settings (docs/Monetarisierungsregeln.md). */
export function earnHints(f: ProfileFields): string[] {
  if (f.goal !== 'earn') return []
  const out: string[] = []
  if (f.platforms.includes('tiktok') && f.lengthMin < 60) out.push('TikTok zahlt erst für Videos ab einer Minute')
  if (f.type === 'lyrics') out.push('Lyrics-Kanäle verdienen selten Geld: Fremde Songtexte brauchen eigene Rechte, und Videos nur mit Text sind ausgeschlossen')
  return out
}

export const platformText = (f: Pick<ProfileFields, 'platforms'>): string => PLATFORMS.filter((p) => f.platforms.includes(p.id)).map((p) => p.label).join(' und ')
export const goalText = (g: Goal): string => (g === 'earn' ? 'Einnahmen' : 'Nur zum Spaß')

/** The profile in words: the same ground for every agent and every prompt. */
export function profileText(p: ProfileFields): string {
  const l = findLanguage(p.language), c = channelInfo(p.type), s = styleOf(p.styleId), own = ownStyle(p.styleId)
  return [
    `- Kanal: ${p.name}${p.handle ? ` (@${p.handle})` : ''} auf ${platformText(p)}`,
    `- Art: ${c.label}. Aufbau: ${c.arc}`, `- Regeln der Art: ${c.rules}`, `- Thema: ${p.topic}`,
    p.audience && `- Zielgruppe: ${p.audience}`, p.tone && `- Ton und Humor: ${p.tone}`,
    ...(p.figures.length ? p.figures.map((f, i) => `- ${i ? 'Weitere Figur' : 'Hauptfigur'}: ${f.name}. Aussehen: ${figureLook(f)} Wesen: ${f.character}`) : ['- Keine feste Figur']),
    s && `- Bildstil: ${s.name} (${s.blurb})${p.renderer === 'animation' ? '' : `, als ${renderText(p.renderer)}`}`, own?.look && `- Look des Bildstils: ${own.look.replace(/\s+/g, ' ')}`, `- Sprache der Videos: ${l.language} (${l.country})`,
    `- Länge: ${p.lengthMin} bis ${p.lengthMax} Sekunden`, `- Ziel: ${goalText(p.goal)}`
  ].filter(Boolean).join('\n')
}

declare module '../ipc' {
  interface Api {
    'shorts.list': () => Promise<ProfileEntry[]>
    /** Three complete profiles from one sentence (or none). Nothing is saved. */
    'shorts.propose': (request: ProposalRequest) => Promise<Proposal[]>
    'shorts.create': (fields: ProfileFields, ideas: IdeaText[]) => Promise<string>
    'shorts.update': (folderId: string, change: Partial<ShortsProfile>) => Promise<void>
    'shorts.ideas': (folderId: string) => Promise<Idea[]>
    'shorts.ideas.add': (folderId: string, title: string) => Promise<void>
    'shorts.ideas.patch': (folderId: string, id: string, change: Partial<Pick<Idea, 'title' | 'hook' | 'plot' | 'ending' | 'twist' | 'status'>>) => Promise<void>
    'shorts.ideas.suggest': (folderId: string) => Promise<void>
    /** Checks a picture and returns one every model can open (HEIC, WebP and GIF as a PNG copy). */
    'shorts.figure.picture': (path: string) => Promise<string>
    'shorts.styles': () => Promise<OwnStyle[]>
    /** Creates (id null) or changes an own style; returns its id. */
    'shorts.styles.save': (style: StyleDraft) => Promise<string>
    'shorts.styles.delete': (id: string) => Promise<void>
    /** Watches a video (link or file) and writes its look down as a new style; returns its id. */
    'shorts.styles.learn': (source: string, name: string) => Promise<string>
    'shorts.styles.stop': () => Promise<void>
    /** Asks where to, unless a path is given. false = the user backed out. */
    'shorts.styles.export': (id: string, path?: string) => Promise<boolean>
    'shorts.styles.import': (path: string) => Promise<string>
    'shorts.activity': (folderId: string) => Promise<ShortsActivity>
    'shorts.images.access': () => Promise<ImageAccess>
    /** Starts the picture agent; drafts appear one by one. */
    'shorts.images.generate': (folderId: string, kind: BrandKind, wish: string) => Promise<void>
    'shorts.images.cancel': (folderId: string) => Promise<void>
    /** Relative paths of the latest drafts. */
    'shorts.images.drafts': (folderId: string, kind: BrandKind) => Promise<string[]>
    'shorts.images.choose': (folderId: string, kind: BrandKind, draft: string) => Promise<void>
    /** The user's own picture, cut to the platform's shape. */
    'shorts.images.import': (folderId: string, kind: BrandKind, path: string) => Promise<void>
  }
  interface Events {
    'shorts.changed': { folderId: string | null }
    'shorts.styles.changed': null
  }
}
export {}
