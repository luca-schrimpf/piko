import { shell } from 'electron'
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join, sep } from 'node:path'
import type { AgentKnowledge, KnowledgeArea } from '@shared/api/library'
import type { AgentFolder } from '@shared/models'
import { agents as agentsTable, folders as foldersTable } from '../db'
import { displayPath, isWin, pikoRoot } from '../platform'
import { readText, realPath, sharedFolderOf, workspaceOf, type SharedSpace, type Workspace } from './workspace'

// "Dateien & Wissen" (Views/KnowledgeView.swift): each agent's knowledge files and long-term memory, and the shared
// knowledge of its sidebar folder.

export function listKnowledge(knowledge: string): KnowledgeArea['files'] {
  try {
    return readdirSync(knowledge, { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.') && e.name.toLowerCase() !== 'desktop.ini')
      .map((e) => { const p = join(knowledge, e.name); let size = 0; try { size = statSync(p).size } catch { /* gone */ } return { name: e.name, path: p, size } })
      .sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true, sensitivity: 'base' }))
  } catch { return [] }
}

function area(root: string, knowledge: string, memoryFile: string, prepare: () => void): KnowledgeArea {
  try { prepare() } catch { /* shown empty */ }
  const files = listKnowledge(knowledge)
  return { root, displayRoot: displayPath(root), knowledge, memoryFile, files, memory: (readText(memoryFile) ?? '').trim() }
}

const ownArea = (w: Workspace): KnowledgeArea => area(w.root, w.knowledge, w.memoryFile, () => w.prepare())
const sharedArea = (s: SharedSpace): KnowledgeArea => area(s.root, s.knowledge, s.memoryFile, () => s.prepare())
const membersOf = (folderId: string): string[] =>
  agentsTable.list().filter((a) => a.folderId === folderId).map((a) => a.name).sort((a, b) => a.localeCompare(b, 'de'))

export function agentKnowledge(agentId: string): AgentKnowledge | null {
  const agent = agentsTable.get(agentId)
  if (!agent) return null
  const w = workspaceOf(agent)
  const folder = w.shared && agent.folderId ? foldersTable.get(agent.folderId) : null
  return {
    own: ownArea(w),
    shared: w.shared && folder ? { ...sharedArea(w.shared), name: w.shared.name, members: membersOf(folder.id) } : null
  }
}

export function folderKnowledge(folderId: string): (KnowledgeArea & { name: string; members: string[] }) | null {
  const folder: AgentFolder | null = foldersTable.get(folderId)
  if (!folder) return null
  const s = sharedFolderOf(folder)
  return { ...sharedArea(s), name: folder.name, members: membersOf(folder.id) }
}

/** Only paths inside ~/Piko may be changed from the window. */
function inPiko(p: string): boolean {
  const base = realPath(pikoRoot()), r = realPath(p)
  const c = (x: string): string => (isWin ? x.toLowerCase() : x)
  return c(r).startsWith(c(base) + sep)
}

export function addFiles(knowledgeDir: string, paths: string[]): string | null {
  if (!inPiko(knowledgeDir)) return 'Datei konnte nicht übernommen werden: Ziel liegt außerhalb von Piko.'
  try {
    mkdirSync(knowledgeDir, { recursive: true })
    for (const src of paths) {
      const name = basename(src), ext = extname(name), stem = name.slice(0, name.length - ext.length)
      let target = join(knowledgeDir, name), n = 2
      while (existsSync(target)) target = join(knowledgeDir, `${stem} ${n++}${ext}`)
      if (statSync(src).isDirectory()) cpSync(src, target, { recursive: true })
      else copyFileSync(src, target)
    }
    return null
  } catch (e) {
    return `Datei konnte nicht übernommen werden: ${e instanceof Error ? e.message : String(e)}`
  }
}

export async function trash(path: string): Promise<string | null> {
  if (!inPiko(path)) return 'Nur Dateien in Piko lassen sich hier löschen.'
  try { await shell.trashItem(path); return null } catch (e) { return e instanceof Error ? e.message : String(e) }
}

export function saveMemory(memoryFile: string, text: string, header: string): string | null {
  if (!inPiko(memoryFile)) return 'Gedächtnis konnte nicht gesichert werden: Ziel liegt außerhalb von Piko.'
  try {
    mkdirSync(join(memoryFile, '..'), { recursive: true })
    const isNew = !existsSync(memoryFile)
    writeFileSync(memoryFile, isNew && text ? header + text : text, 'utf8')
    return null
  } catch (e) {
    return `Gedächtnis konnte nicht gesichert werden: ${e instanceof Error ? e.message : String(e)}`
  }
}

export async function openFolder(folder: string): Promise<void> {
  if (inPiko(folder)) mkdirSync(folder, { recursive: true })
  await shell.openPath(folder)
}
