import { existsSync, mkdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import type { Agent, AgentFolder } from '@shared/models'
import { SHARED_PREFIX } from '@shared/api/video'
import { agents, folders } from '../db'
import { pikoRoot } from '../platform'

// Folders like the Swift app's Workspace / SharedSpace (AgentTools.swift): ~/Piko/<Agent>/ and
// ~/Piko/Ordner (gemeinsam)/<Ordner>/. Names are fixed on first use so renaming keeps the files.

export const sharedBase = (): string => join(pikoRoot(), 'Ordner (gemeinsam)')

/** Letters, digits, space, - and _ (CharacterSet.alphanumerics + " -_"). */
const cleanName = (name: string, fallback: string): string =>
  [...name].filter((c) => /[\p{L}\p{N} _-]/u.test(c)).join('').trim() || fallback

function freeName(base: string, root: string): string {
  let candidate = base, n = 2
  while (existsSync(join(root, candidate))) candidate = `${base} ${n++}`
  return candidate
}

/** The shared space of a sidebar folder (with Wissen/ created). */
export function folderRoot(folder: AgentFolder): string {
  let f = folder
  if (!f.workspaceFolder) {
    const name = freeName(cleanName(f.name, 'Ordner'), sharedBase())
    f = folders.patch(f.id, { workspaceFolder: name }) ?? { ...f, workspaceFolder: name }
  }
  const root = join(sharedBase(), f.workspaceFolder)
  mkdirSync(join(root, 'Wissen'), { recursive: true })
  return root
}

/** ~/Piko/<Agent>/ (with Wissen/ created). */
export function agentRoot(agent: Agent): string {
  let a = agent
  if (!a.workspaceFolder) {
    const name = freeName(cleanName(a.name, 'Agent'), pikoRoot())
    a = agents.patch(a.id, { workspaceFolder: name }) ?? { ...a, workspaceFolder: name }
  }
  const root = join(pikoRoot(), a.workspaceFolder)
  mkdirSync(join(root, 'Wissen'), { recursive: true })
  return root
}

/** The shared space the agent reaches as "gemeinsam/…" (not for coding agents and the main agent). */
export function agentSharedRoot(agent: Agent): string | null {
  if (agent.isMain || agent.projectPath || !agent.folderId) return null
  const folder = folders.get(agent.folderId)
  return folder ? folderRoot(folder) : null
}

const inside = (path: string, root: string): boolean => {
  const r = relative(resolve(root), resolve(path))
  return r === '' || (!r.startsWith('..') && !isAbsolute(r))
}

/** A path the model gave: relative to the agent's folder (or project), "gemeinsam/…" for the shared space, ~ allowed. */
export function resolveAgentPath(path: string, agent: Agent, workspace?: string): string {
  let cleaned = path.trim().replace(/^~[/\\]Piko[/\\]/, '')
  if (cleaned.startsWith('~')) cleaned = join(homedir(), cleaned.slice(1))
  const root = agent.projectPath || workspace || agentRoot(agent)
  const shared = agentSharedRoot(agent)
  let candidate: string
  if (isAbsolute(cleaned)) candidate = cleaned
  else if (shared && (cleaned === SHARED_PREFIX || cleaned.startsWith(SHARED_PREFIX + '/') || cleaned.startsWith(SHARED_PREFIX + '\\'))) {
    candidate = join(shared, cleaned.slice(SHARED_PREFIX.length))
  } else candidate = join(root, cleaned || '.')
  candidate = normalize(candidate)
  if (!inside(candidate, root) && !(shared && inside(candidate, shared))) {
    throw new Error(`Zugriff verweigert: ${path} liegt außerhalb deines Ordners.`)
  }
  return candidate
}

/** The path as the agent knows it: relative to its folder/project, "gemeinsam/…" for the shared space. */
export function displayForAgent(file: string, agent: Agent, workspace?: string): string {
  const root = agent.projectPath || workspace || agentRoot(agent)
  const shared = agentSharedRoot(agent)
  if (shared && inside(file, shared)) return [SHARED_PREFIX, ...relative(shared, file).split(sep)].filter(Boolean).join('/')
  if (inside(file, root)) return relative(root, file).split(sep).join('/') || '.'
  return file
}

/** A file name without characters Windows or the Mac refuse. */
export const fileSafe = (name: string): string => name.replace(/[/\\:?*"<>|\n\r\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Datei'

/** `dir/base.ext`, or `dir/base 2.ext` … when taken. */
export function uniquePath(dir: string, fileName: string): string {
  const ext = extname(fileName), base = basename(fileName, ext)
  let target = join(dir, fileName), n = 2
  while (existsSync(target)) target = join(dir, `${base} ${n++}${ext}`)
  return target
}

export const mtime = (p: string): number => { try { return statSync(p).mtimeMs } catch { return 0 } }
