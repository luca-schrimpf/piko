import { app } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, renameSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { homedir } from 'node:os'
import { newAgent, newFolder, type Agent, type AgentFolder } from '@shared/models'
import {
  type AIAccess, type TikTokProject, type TikTokVoiceSelection, MUSIC_FOLDER, TIKTOK_FILE, TIKTOK_LEAD_NAME, TIKTOK_REFERENCES, TIKTOK_CHARACTERS, TIKTOK_SUMMARY, characterImages, characterRules, findLanguage, findStyle,
  formatLabel, isAbo, isKnownModel, languageCode, lengthText, normalizeProject, projectSummary, providerOf, recommendedStory,
  recommendedVideo, storyText, styleText, tiktokModel, videoText, STYLE_SOURCES, SUBSCRIPTION_PREFIX
} from '@shared/api/video'
import { elevenVoiceOf } from '@shared/api/voice'
import { agents, folders } from '../db'
import { broadcast } from '../ipc'
import { which } from '../platform'
import { getSecret } from '../secrets'
import { folderRoot } from './paths'

// TikTokProject.swift (the store) and TikTokAI.swift (what is set up, helpers). The project file lives in the folder's
// shared space, so the Mac app and this one read the same file.

export const AGENT_PALETTE = ['#5AA9FF', '#9B7BFF', '#FF6FB5', '#4FD1A5', '#FFB547', '#FF7A6B', '#7CE38B', '#B48CFF']
export const ORB_FACES = ['classic', 'round', 'dots']
export const freeColor = (): string => {
  const used = new Set(agents.list().map((a) => a.colorHex))
  return AGENT_PALETTE.find((c) => !used.has(c)) ?? AGENT_PALETTE[Math.floor(Math.random() * AGENT_PALETTE.length)]
}
export const randomFace = (): string => ORB_FACES[Math.floor(Math.random() * ORB_FACES.length)]
export const nextSort = (): number => Math.max(0, ...agents.list().map((a) => a.sortIndex)) + 1

const cache = new Map<string, TikTokProject>()

export function projectFor(folder: AgentFolder): TikTokProject {
  const cached = cache.get(folder.id)
  if (cached) return structuredClone(cached)
  const file = join(folderRoot(folder), TIKTOK_FILE)
  let raw: unknown = null
  try { raw = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null } catch { raw = null }
  const project = normalizeProject(raw, folder.name)
  cache.set(folder.id, project)
  return structuredClone(project)
}

/** Sorted keys and pretty-printed, like the Swift encoder, so both apps write the same file. */
function sortedJSON(value: unknown): string {
  const sort = (v: unknown): unknown => Array.isArray(v) ? v.map(sort)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])])) : v
  return JSON.stringify(sort(value), null, 2)
}

/** Writes the JSON (and, once set up, the Markdown summary) into the project folder. */
export function saveProject(project: TikTokProject, folder: AgentFolder): void {
  const root = folderRoot(folder)
  const file = join(root, TIKTOK_FILE)
  // ISO dates without milliseconds, as Swift's .iso8601 writes and reads them.
  const out = { ...project, createdAt: isoSeconds(project.createdAt), firstPart: project.firstPart ? { ...project.firstPart, savedAt: isoSeconds(project.firstPart.savedAt) } : undefined }
  const clean = JSON.parse(JSON.stringify(out, (_k, v) => (v === null ? undefined : v)))
  writeFileSync(file + '.tmp', sortedJSON(clean))
  renameSync(file + '.tmp', file)
  cache.set(folder.id, structuredClone(project))
  if (project.setupComplete) writeFileSync(join(root, 'Wissen', TIKTOK_SUMMARY), projectSummary(project))
  broadcast('video.tiktok.changed', { folderId: folder.id })
}

const isoSeconds = (iso: string): string => { const d = new Date(iso); return isNaN(d.getTime()) ? iso : d.toISOString().replace(/\.\d{3}Z$/, 'Z') }

export function updateProject(folder: AgentFolder, change: (p: TikTokProject) => void): TikTokProject {
  const p = projectFor(folder)
  change(p)
  saveProject(p, folder)
  return p
}

/** The folder of a TikTok lead. */
export function leadFolder(leadId: string): { lead: Agent; folder: AgentFolder } {
  const lead = agents.get(leadId)
  if (!lead) throw new Error('Den Agenten gibt es nicht mehr.')
  const folder = lead.folderId ? folders.get(lead.folderId) : null
  if (!folder) throw new Error('Das TikTok-Projekt hat keinen Ordner mehr.')
  return { lead, folder }
}

export function addReference(folder: AgentFolder, source: string): string {
  const dir = join(folderRoot(folder), TIKTOK_REFERENCES)
  mkdirSync(dir, { recursive: true })
  const ext = extname(source) || '.png'
  const base = basename(source, extname(source))
  let target = join(dir, base + ext), n = 2
  while (existsSync(target)) target = join(dir, `${base} ${n++}${ext}`)
  copyFileSync(source, target)
  return `${TIKTOK_REFERENCES}/${basename(target)}`
}

export function addCharacterImage(folder: AgentFolder, source: string): string {
  const dir = join(folderRoot(folder), TIKTOK_CHARACTERS)
  mkdirSync(dir, { recursive: true })
  const ext = extname(source) || '.png'
  const base = basename(source, extname(source))
  let target = join(dir, base + ext), n = 2
  while (existsSync(target)) target = join(dir, `${base} ${n++}${ext}`)
  copyFileSync(source, target)
  return `${TIKTOK_CHARACTERS}/${basename(target)}`
}

export function addMusic(folder: AgentFolder, source: string): string {
  const dir = join(folderRoot(folder), MUSIC_FOLDER)
  mkdirSync(dir, { recursive: true })
  const ext = extname(source) || '.mp3'
  const base = basename(source, extname(source))
  let target = join(dir, base + ext), n = 2
  while (existsSync(target)) target = join(dir, `${base} ${n++}${ext}`)
  copyFileSync(source, target)
  return `${MUSIC_FOLDER}/${basename(target)}`
}

export function removeReference(folder: AgentFolder, relative: string): void {
  rmSync(join(folderRoot(folder), ...relative.split('/')), { force: true })
}

// MARK: Access (what is set up on this computer)

const hasKey = (provider: 'anthropic' | 'openai'): boolean =>
  (provider === 'anthropic' ? ['anthropic', 'anthropicAPIKey'] : ['openai', 'openAIAPIKey']).some((a) => !!getSecret(a))

/** How Codex is signed in: with a ChatGPT account (tokens, the subscription) and/or an API key. */
function codexLogin(): { chatgpt: boolean; key: boolean } {
  const base = process.env.CODEX_HOME || join(homedir(), '.codex')
  try {
    const json = JSON.parse(readFileSync(join(base, 'auth.json'), 'utf8')) as { OPENAI_API_KEY?: string; tokens?: Record<string, unknown> }
    const t = json.tokens
    return { chatgpt: !!(t && (t.refresh_token || t.access_token || t.id_token)), key: !!json.OPENAI_API_KEY?.trim() }
  } catch { return { chatgpt: false, key: false } }
}

export function access(): AIAccess {
  const codexInstalled = !!which('codex')
  const login = codexInstalled ? codexLogin() : { chatgpt: false, key: false }
  return { claudeCode: !!which('claude'), codexInstalled, codex: login.chatgpt || login.key, chatgpt: login.chatgpt, anthropicKey: hasKey('anthropic'), openaiKey: hasKey('openai') }
}

// MARK: Regie

/** The lead's briefing, with the settings written in so it knows them without reading the file first. */
export function leadPrompt(project: TikTokProject): string {
  let text = `Du bist die Regie des TikTok-Projekts „${project.name}“. Du planst mit dem Nutzer Serien aus kurzen Videos im Format ${formatLabel(project.format)}: ` +
    'Ideen, Hooks für die ersten zwei Sekunden, Skripte und den Ablauf jedes Parts. Andere Agenten in diesem Ordner briefst du und ' +
    `holst sie dazu, wenn es hilft. Die Einstellungen des Projekts liegen in gemeinsam/${TIKTOK_FILE} und lesbar in ` +
    `gemeinsam/Wissen/${TIKTOK_SUMMARY}; halte dich daran. Der Nutzer kann sie jederzeit ändern. ` +
    'Für jeden Part schreibt der Autor das Skript, Piko nimmt es mit der Projektstimme auf und der Animator baut das Video im Code. ' +
    'Ihre Dateien liegen unter gemeinsam/Parts/Part 01/ usw. (Skript.md, Stimme/, Video/).'
  if (project.setupComplete) text += '\n\n' + projectSummary(project) + '\n' + helperRules(project)
  return text
}

/** The part of Regie's briefing that says which helper gets which AI. */
export function helperRules(project: TikTokProject): string {
  return '\n## KI-Modelle\n' +
    `Story, Ideen und Skripte laufen auf ${storyText(project.storyModel)}. Die Videos baut ein Coding-Agent mit ` +
    `${videoText(project.videoModel)} als Animation im Code, mit dem Skill des Stils – keine KI-Videogenerierung. ` +
    'Wenn du mit create_agent Helfer anlegst: purpose „story“ für Ideen, Recherche und Skripte, purpose „video“ für den ' +
    'Helfer, der die Videos baut. Piko gibt ihnen dann automatisch das gewählte Modell; der Video-Helfer arbeitet als ' +
    'Coding-Agent im Projektordner. Du musst weder model noch project_path angeben.'
}

/** New project: a folder of kind "tiktok", the lead agent in it and the first JSON. Returns the agent. */
export function createProject(name: string): Agent {
  const folder = folders.put(newFolder({ name, kind: 'tiktok', sortIndex: Math.max(0, ...folders.list().map((f) => f.sortIndex)) + 1 }))
  const a = access()
  // Leading and writing is Opus' work; through the subscription when it's there (Piko runs on the Abo first).
  const modelID = a.claudeCode || !a.anthropicKey ? SUBSCRIPTION_PREFIX + 'claude-opus-5-6' : 'claude-opus-5-6'
  const project = normalizeProject(null, name)
  const lead = agents.put(newAgent({
    name: TIKTOK_LEAD_NAME, role: 'Leitet das TikTok-Projekt', systemPrompt: leadPrompt(project), colorHex: freeColor(), modelID,
    effort: 'medium', sortIndex: nextSort(), face: randomFace(), tiktokLead: true, canCreateAgents: true,
    webSearch: providerOf(modelID) === 'claudeCode', folderId: folder.id
  }))
  saveProject(project, folder)
  return lead
}

/** Finishes (or re-saves) the setup: JSON, summary, the lead's briefing, model and voice. */
export function completeSetup(leadId: string, draft: TikTokProject, removed: string[]): void {
  const { lead, folder } = leadFolder(leadId)
  const current = projectFor(folder)
  const { parts, helpers, beginnings, firstPart } = current
  const project = { ...draft, parts, helpers, beginnings, firstPart, setupComplete: true, name: folder.name }
  saveProject(project, folder)
  for (const path of removed) {
    const [directory, filename, extra] = path.split('/')
    if (directory === TIKTOK_REFERENCES && filename && filename !== '.' && filename !== '..' &&
      !filename.includes('\\') && extra === undefined && !project.referenceImages.includes(path)) {
      removeReference(folder, path)
    }
    if (directory === TIKTOK_CHARACTERS && filename && filename !== '.' && filename !== '..' &&
      !filename.includes('\\') && extra === undefined && !characterImages(project).includes(path)) {
      removeReference(folder, path)
    }
    if (directory === MUSIC_FOLDER && filename && filename !== '.' && filename !== '..' &&
      !filename.includes('\\') && extra === undefined && !project.musicTracks.includes(path)) {
      removeReference(folder, path)
    }
  }
  const patch: Partial<Agent> = { systemPrompt: leadPrompt(project) }
  // Regie itself writes the stories: it runs on the chosen text model.
  if (isKnownModel(project.storyModel) && lead.modelID !== project.storyModel) {
    patch.modelID = project.storyModel
    patch.webSearch = isAbo(project.storyModel)
  }
  // The project's voice for the lead ("local:<model>/<voice>", Agent.voiceID).
  // An ElevenLabs voice stays with the videos: reading answers aloud with it would use up credits.
  if (project.voice && !elevenVoiceOf(project.voice)) patch.voiceID = `local:${project.voice}`
  agents.patch(lead.id, patch)
}

// MARK: Helpers

/** The style's skill collection in the project's Skills/ folder (relative path), see pipeline. */
export function styleRepoName(styleId: string): string | null {
  const s = findStyle(styleId)
  return s ? (STYLE_SOURCES[s.source].url.split('/').pop() ?? s.source) : null
}

/**
 * What create_agent gives a helper of a TikTok project (TikTokAI.helper): its model, a project folder for a coding
 * agent and a note for its briefing. Called by the runtime (module A) through ./service.ts.
 */
export function helperSetup(project: TikTokProject, folder: AgentFolder, purpose: string): { model: string | null; projectPath: string; note: string } {
  const a = access()
  if (purpose === 'video') {
    const model = tiktokModel(project.videoModel)?.id ?? recommendedVideo(project, a).modelID
    const root = folderRoot(folder)
    const preset = project.styleKind === 'preset' ? findStyle(project.stylePreset) : undefined
    const style = preset
      ? `Stil „${preset.name}“: nutze den Skill „${preset.skill}“ aus ${STYLE_SOURCES[preset.source].url} (Repo bei Bedarf nach Skills/ in diesem Ordner klonen und die Anleitung des Skills befolgen).`
      : `Eigener Stil „${styleText(project)}“: bau den Look nach den Referenzbildern ${project.referenceImages.join(', ')} in diesem Ordner nach. ${project.customStyleNotes}`
    const note = 'Du baust die Videos dieses TikTok-Projekts als Coding-Agent: als Animation im Code, gerendert zu einer MP4-Datei ' +
      `(keine KI-Videogenerierung wie Higgsfield). ${style} Format ${project.format} (${formatLabel(project.format)}), ` +
      `Videolänge ${lengthText(project)}. ${characterRules(project, true).replace(/^- /, '')} Sprechertext und Stimme kommen von Regie. Jedes fertige Video kommt nach Parts/Part NN/Video/, deine Arbeitsdateien nach Parts/Part NN/Arbeitsdateien/.`
    return { model, projectPath: root, note }
  }
  if (!isKnownModel(project.storyModel)) return { model: null, projectPath: '', note: '' }
  return { model: project.storyModel, projectPath: '', note: '' }
}

export const storyModelFor = (p: TikTokProject): string => (isKnownModel(p.storyModel) ? p.storyModel : recommendedStory(p, access()).modelID)
export const videoModelFor = (p: TikTokProject): string => tiktokModel(p.videoModel)?.id ?? recommendedVideo(p, access()).modelID

export const languageOf = (p: Pick<TikTokVoiceSelection, 'language'>): { code: string; language: string; country: string } => {
  const l = findLanguage(p.language)
  return { code: languageCode(l), language: l.language, country: l.country }
}

// MARK: Resources

/** The preview GIFs (Resources/VideoStyles): copied by module F into resources/video-styles. */
export function stylePreview(name: string): string | null {
  const file = name.endsWith('.gif') ? name : name + '.gif'
  const dirs = app.isPackaged
    ? [join(process.resourcesPath, 'video-styles')]
    : [join(app.getAppPath(), 'resources', 'video-styles'), join(app.getAppPath(), '..', 'Piko', 'Resources', 'VideoStyles')]
  for (const d of dirs) { const p = join(d, file); if (existsSync(p)) return p }
  return null
}

/** Voice models downloaded by the voice module, best effort: folders in its models directory. */
export function installedVoiceModels(): string[] | null {
  const candidates = [join(app.getPath('userData'), 'Stimmen'), join(app.getPath('userData'), 'voices')]
  for (const dir of candidates) {
    try { if (existsSync(dir)) return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) } catch { /* next */ }
  }
  return null
}
