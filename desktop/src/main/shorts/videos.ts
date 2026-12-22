import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CAST_FILE, HISTORY_FILE, LEARNED_FILE, PLAN_FILE, VIDEOS_FOLDER, VIDEO_FILE, normalizeCast, normalizePlan, normalizeVideo, planMarkdown, speakerKey, voiceOf,
  type CastVoice, type NewVideo, type PlanScene, type ScenePlan, type ShortVideo
} from '@shared/api/shortsVideo'
import type { AgentFolder } from '@shared/models'
import { folderRoot } from '../video/paths'
import type { Work } from '../video/production'
import { changed, profileOf, readJSON, writeJSON } from './store'

// The files of a channel's videos: Videos/<id>/ with Video.json and Szenenplan.json, and what the channel learned.

const ID = /^[\w-]{4,40}$/
export function videoPath(folder: AgentFolder, id: string, ...sub: string[]): string {
  if (!ID.test(id)) throw new Error('Dieses Video gibt es nicht.')
  return join(folderRoot(folder), VIDEOS_FOLDER, id, ...sub)
}

export function loadVideo(folder: AgentFolder, id: string): ShortVideo {
  const raw = readJSON(videoPath(folder, id, VIDEO_FILE))
  if (!raw) throw new Error('Dieses Video gibt es nicht mehr.')
  return normalizeVideo(raw, id, profileOf(folder))
}

/** Newest first. One damaged file doesn't hide the others. */
export function listVideos(folder: AgentFolder): ShortVideo[] {
  const dir = join(folderRoot(folder), VIDEOS_FOLDER)
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((id) => ID.test(id) && existsSync(join(dir, id, VIDEO_FILE))).flatMap((id) => {
    try { return [loadVideo(folder, id)] } catch (e) { console.error('[shorts]', e); return [] }
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** Reads the current state, changes it, writes it. */
export function patchVideo(folder: AgentFolder, id: string, change: Partial<ShortVideo> | ((v: ShortVideo) => void)): ShortVideo {
  const v = loadVideo(folder, id)
  if (typeof change === 'function') change(v); else Object.assign(v, change)
  v.updatedAt = new Date().toISOString()
  writeJSON(videoPath(folder, id, VIDEO_FILE), v)
  changed(folder.id)
  return v
}

export function createVideo(folder: AgentFolder, n: NewVideo): ShortVideo {
  const now = new Date().toISOString()
  const id = `${now.slice(0, 10)}-${randomUUID().slice(0, 4)}`
  const v = normalizeVideo({ ...n, title: n.idea.title, stage: 'hooks', createdAt: now, updatedAt: now }, id, profileOf(folder))
  mkdirSync(videoPath(folder, id), { recursive: true })
  writeJSON(videoPath(folder, id, VIDEO_FILE), v)
  changed(folder.id)
  return v
}

const lang = (code: string): string => code.split('-')[0]
const castFile = (folder: AgentFolder): string => join(folderRoot(folder), CAST_FILE)
/** Keeps the voices of these speakers for the channel's later videos, per language. */
export function rememberCast(folder: AgentFolder, language: string, cast: CastVoice[]): void {
  if (!cast.length) return
  const all = (readJSON(castFile(folder)) ?? {}) as Record<string, unknown>, fresh = new Set(cast.map((c) => speakerKey(c.speaker)))
  mkdirSync(join(castFile(folder), '..'), { recursive: true })
  writeJSON(castFile(folder), { ...all, [lang(language)]: [...cast, ...normalizeCast(all[lang(language)], 60).filter((c) => !fresh.has(speakerKey(c.speaker)))] })
}
/** The voices the channel's speakers have in this language. Videos from before the file count too. */
export function knownCast(folder: AgentFolder, language: string): CastVoice[] {
  const kept = normalizeCast(((readJSON(castFile(folder)) ?? {}) as Record<string, unknown>)[lang(language)], 60)
  return normalizeCast([...kept, ...listVideos(folder).filter((v) => lang(v.settings.language) === lang(language)).flatMap((v) => v.settings.cast)], 60)
}

export function loadPlan(folder: AgentFolder, id: string): ScenePlan | null {
  const raw = readJSON(videoPath(folder, id, PLAN_FILE))
  return raw ? normalizePlan(raw) : null
}
export function needPlan(folder: AgentFolder, id: string): ScenePlan {
  const p = loadPlan(folder, id)
  if (!p) throw new Error('Der Szenenplan fehlt.')
  return p
}
export function savePlan(folder: AgentFolder, id: string, plan: ScenePlan): void {
  writeJSON(videoPath(folder, id, PLAN_FILE), plan)
  writeFileSync(videoPath(folder, id, 'Skript.md'), planMarkdown(plan))
}

export const workOf = (folder: AgentFolder, v: ShortVideo): Work => ({ folder, dir: `${VIDEOS_FOLDER}/${v.id}`, label: `das Video „${v.title}“`, file: 'Video' })

const hash = (value: unknown): string => createHash('sha1').update(JSON.stringify(value)).digest('hex').slice(0, 16)
/** What the script check looked at. Measured times don't count. */
export const planKey = (p: ScenePlan): string => hash(p.scenes.map((s) => [s.text, s.picture, s.motion, s.overlay]))
/** What a recording depends on. */
export const takeKey = (s: PlanScene, v: ShortVideo): string => {
  const { voice, voiceDescription } = voiceOf(v.settings, s.speaker)
  return hash([s.id, s.text, voice, voiceDescription, v.settings.language])
}

// MARK: What the channel knows

const readText = (file: string): string => { try { return readFileSync(file, 'utf8') } catch { return '' } }

/** Points the user wants in every video. The file is the user's to edit. */
export function learned(folder: AgentFolder): string {
  const points = readText(join(folderRoot(folder), ...LEARNED_FILE.split('/'))).split('\n').filter((l) => /^\s*[-*]\s/.test(l))
  return points.length ? `Das möchte der Nutzer in jedem Video so (neuere Punkte zählen mehr):\n${points.slice(-40).join('\n')}` : ''
}
export function learn(folder: AgentFolder, points: string[]): void {
  const lines = points.map((p) => p.trim().replace(/\s+/g, ' ')).filter(Boolean)
  if (!lines.length) return
  const file = join(folderRoot(folder), ...LEARNED_FILE.split('/'))
  const before = readText(file) || '# Gelernt\n\nWas in jedem Video so sein soll. Du kannst Punkte ändern oder löschen.\n'
  mkdirSync(join(folderRoot(folder), 'Wissen'), { recursive: true })
  writeFileSync(file, before.trimEnd() + '\n' + (/^\s*[-*]\s/m.test(before) ? '' : '\n') + lines.map((l) => `- ${l}`).join('\n') + '\n')
}

/** The latest videos that already have a story, in one line each. */
export const recent = (folder: AgentFolder, except: string, n = 10): ShortVideo[] => listVideos(folder).filter((v) => v.id !== except && v.summary?.sentence).slice(0, n)
export const summaryLine = (v: ShortVideo): string =>
  `- ${v.title}: ${v.summary?.sentence} (Ort: ${v.summary?.place} · Konflikt: ${v.summary?.conflict} · Ende: ${v.summary?.ending} · Figuren: ${v.summary?.figures})`
export function writeHistory(folder: AgentFolder): void {
  const lines = listVideos(folder).filter((v) => v.stage === 'ready' && v.summary).map(summaryLine)
  mkdirSync(join(folderRoot(folder), 'Wissen'), { recursive: true })
  writeFileSync(join(folderRoot(folder), ...HISTORY_FILE.split('/')), `# Verlauf\n\nEntsteht automatisch: jedes fertige Video in einem Satz, das neueste zuerst.\n\n${lines.join('\n')}\n`)
}
