import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  IDEAS_FILE, PROFILE_FILE, PROFILE_SUMMARY, SHORTS_KIND, fieldsProblem, normalizeFields, normalizeIdeas, normalizeProfile, profileText,
  type Idea, type IdeaText, type ProfileEntry, type ProfileFields, type ShortsProfile
} from '@shared/api/shorts'
import { elevenVoiceOf } from '@shared/api/voice'
import { providerOf } from '@shared/api/video'
import { newAgent, newFolder, uuid, type AgentFolder } from '@shared/models'
import { agents, folders } from '../db'
import { broadcast } from '../ipc'
import { folderRoot } from '../video/paths'
import { dropUnused, filePictures, withExisting } from './figure'
import { taskModel } from './models'
import { freeColor, nextSort, randomFace } from '../video/tiktok'

// A channel profile is a folder of kind "shorts" with its lead agent "Regie". The files in the folder are the only
// source (no cache), so agents that read them always see the current state.

export function shortsFolder(id: string): AgentFolder {
  const f = folders.get(id)
  if (!f || f.kind !== SHORTS_KIND) throw new Error('Dieses Profil gibt es nicht mehr.')
  if (f.workspaceFolder) return f
  // The first look creates the folder on disk and notes its name on the row; an older copy would create another one.
  folderRoot(f)
  return folders.get(id) ?? f
}

export const changed = (folderId: string | null): void => broadcast('shorts.changed', { folderId })

/** null when the file is missing. A damaged file throws, so nothing gets written over it. */
export function readJSON(file: string): unknown {
  if (!existsSync(file)) return null
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { throw new Error(`Die Datei ist beschädigt und wurde nicht verändert: ${file}`) }
}
export function writeJSON(file: string, value: unknown): void {
  writeFileSync(file + '.tmp', JSON.stringify(value, null, 2))
  renameSync(file + '.tmp', file)
}

export function profileOf(folder: AgentFolder): ShortsProfile {
  const root = folderRoot(folder), p = normalizeProfile(readJSON(join(root, PROFILE_FILE)), folder.name)
  return { ...p, figures: withExisting(root, p.figures) }
}

export const leadOf = (folderId: string): string | null => {
  const list = agents.list().filter((a) => a.folderId === folderId)
  return (list.find((a) => a.name === 'Regie') ?? list[0])?.id ?? null
}

export function listProfiles(): ProfileEntry[] {
  return folders.list().filter((f) => f.kind === SHORTS_KIND).flatMap((f) => {
    try { return [{ folderId: f.id, leadId: leadOf(f.id), root: folderRoot(f), profile: profileOf(f) }] }
    catch (e) { console.error('[shorts]', e); return [] }
  })
}

function leadPrompt(p: ShortsProfile): string {
  return `Du bist die Regie des Kanals „${p.name}“. Mit dem Nutzer entwickelst du den Kanal weiter: Ideen, Figuren, Ton und wiederkehrende Motive.

## Kanal-Profil
${profileText(p)}

## So arbeitest du
- Antworte auf Deutsch, kurz und ohne Fachjargon.
- Ideen, die dem Nutzer gefallen, legst du mit add_video_ideas in den Ideen-Vorrat. Vorhandene und verworfene Ideen stehen in gemeinsam/${IDEAS_FILE}; lies sie, bevor du neue vorschlägst.
- ${p.type === 'facts' ? 'Jede Idee stellt eine Frage, die sich mit seriösen Quellen beantworten lässt. Sieh vorher im Web nach, ob sie stimmt.' : 'Jede Idee hat eine eigene Handlung mit Anfang, Problem und Auflösung.'} Kein Aufguss einer früheren Idee mit anderen Namen.
- Keine fremden Figuren, Marken, Spielwelten oder nacherzählten Beiträge anderer.
- Frag den Nutzer nach seinem eigenen Dreh: ein Erlebnis, eine Meinung, ein Witz, der nur von ihm kommt.
- Das Kanal-Profil ändert der Nutzer selbst unter „Profil“. Schlag Änderungen vor, statt die Datei zu bearbeiten.
- Videos startet der Nutzer unter „Videos“. Du baust selbst keine. Zu jedem Video liegen Skript.md und Szenenplan.json in gemeinsam/Videos/; ändere sie nicht.
- Wissen/Verlauf.md nennt jedes bisherige Video in einem Satz, Wissen/Gelernt.md, was der Nutzer dauerhaft anders haben möchte. Lies beide, bevor du Ideen vorschlägst.`
}

export function saveProfile(folder: AgentFolder, profile: ShortsProfile): void {
  const root = folderRoot(folder)
  writeJSON(join(root, PROFILE_FILE), profile)
  writeFileSync(join(root, 'Wissen', PROFILE_SUMMARY), `# ${profile.name}\n\n${profileText(profile)}\n${profile.bio ? `\n## Beschreibung auf dem Kanal\n\n${profile.bio}\n` : ''}`)
  if (folder.name !== profile.name) folders.patch(folder.id, { name: profile.name })
  const lead = leadOf(folder.id)
  if (lead) agents.patch(lead, { systemPrompt: leadPrompt(profile), ...(profile.voice && !elevenVoiceOf(profile.voice) ? { voiceID: `local:${profile.voice}` } : {}) })
  changed(folder.id)
}

/** Leads made by an older version learn what the area can do now. */
export function refreshLeads(): void {
  for (const { leadId, profile } of listProfiles()) {
    const prompt = leadPrompt(profile)
    if (leadId && agents.get(leadId)?.systemPrompt !== prompt) agents.patch(leadId, { systemPrompt: prompt })
  }
}

export function updateProfile(folderId: string, change: Partial<ShortsProfile>): void {
  const folder = shortsFolder(folderId)
  const current = profileOf(folder)
  const next = normalizeProfile({ ...current, ...change }, folder.name)
  // Another language: the voice of the old one may not speak it. ElevenLabs voices speak all of them.
  if (next.language.split('-')[0] !== current.language.split('-')[0] && change.voice === undefined && !elevenVoiceOf(next.voice)) next.voice = ''
  if (next.language.split('-')[0] !== current.language.split('-')[0]) for (const f of next.figures) if (f.voice && !elevenVoiceOf(f.voice) && current.figures.some((x) => x.voice === f.voice)) f.voice = ''
  // The narrator follows the main figure as long as both have the same voice, and is never missing when a figure has one.
  const main = current.figures[0], now = next.figures.find((f) => f.voice)
  if (now && change.voice === undefined && (!next.voice || (main?.voice === current.voice && next.figures[0].name === main.name && next.figures[0].voice))) Object.assign(next, { voice: now.voice, voiceDescription: now.voiceDescription })
  const problem = fieldsProblem(next)
  if (problem) throw new Error(problem)
  next.figures = filePictures(folderRoot(folder), next.figures)
  saveProfile(folder, next)
  dropUnused(folderRoot(folder), current.figures, next.figures)
}

export function createProfile(raw: ProfileFields, ideas: IdeaText[]): string {
  const problem = fieldsProblem(raw)
  if (problem) throw new Error(problem)
  const fields = normalizeFields(raw)
  const folder = shortsFolder(folders.put(newFolder({ name: fields.name, kind: SHORTS_KIND, sortIndex: Math.max(0, ...folders.list().map((f) => f.sortIndex)) + 1 })).id)
  const modelID = taskModel('lead')
  agents.put(newAgent({
    name: 'Regie', role: `Leitet den Kanal „${fields.name}“`, colorHex: freeColor(), modelID, effort: 'medium', sortIndex: nextSort(),
    face: randomFace(), folderId: folder.id, webSearch: providerOf(modelID) === 'claudeCode'
  }))
  addIdeas(folder, ideas, 'piko')
  fields.figures = filePictures(folderRoot(folder), fields.figures)
  saveProfile(folder, normalizeProfile({ ...fields, setup: 'images' }, fields.name))
  return folder.id
}

// MARK: Ideas

const ideasFile = (folder: AgentFolder): string => join(folderRoot(folder), IDEAS_FILE)
export const ideasOf = (folder: AgentFolder): Idea[] => normalizeIdeas(readJSON(ideasFile(folder)))

function saveIdeas(folder: AgentFolder, list: Idea[]): void { writeJSON(ideasFile(folder), list); changed(folder.id) }

const key = (t: string): string => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** Puts new ideas on top; a title that is already there (also a dismissed one) is left out. Returns how many came in. */
export function addIdeas(folder: AgentFolder, list: IdeaText[], source: Idea['source']): number {
  const known = ideasOf(folder)
  const seen = new Set(known.map((i) => key(i.title)))
  const fresh: Idea[] = []
  for (const i of list) {
    const title = i.title.trim()
    if (!title || seen.has(key(title))) continue
    seen.add(key(title))
    fresh.push({ ...i, title, id: uuid(), twist: '', status: 'open', source, createdAt: new Date().toISOString() })
  }
  if (fresh.length) saveIdeas(folder, [...fresh, ...known])
  return fresh.length
}

export function patchIdea(folderId: string, id: string, change: Partial<Idea>): void {
  const folder = shortsFolder(folderId)
  saveIdeas(folder, normalizeIdeas(ideasOf(folder).map((i) => (i.id === id ? { ...i, ...change, id, title: change.title?.trim() || i.title } : i))))
}

export function brandDir(folder: AgentFolder, ...sub: string[]): string {
  const dir = join(folderRoot(folder), 'Marke', ...sub)
  mkdirSync(dir, { recursive: true })
  return dir
}
