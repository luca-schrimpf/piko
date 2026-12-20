import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, normalize, sep } from 'node:path'
import type { Agent, AgentFolder } from '@shared/models'
import { agents as agentsTable, folders as foldersTable } from '../db'
import { home, isWin, pikoRoot } from '../platform'

// The agents' folders and the shared knowledge, exactly like Piko/Services/AgentTools.swift (Workspace, SharedSpace):
//   ~/Piko/<Agent>/Wissen/, ~/Piko/<Agent>/Gedächtnis.md
//   ~/Piko/Ordner (gemeinsam)/<Ordner>/Wissen/, …/Gemeinsames Gedächtnis.md
// Agents address the shared space of their sidebar folder as "gemeinsam/…"; the main agent reaches every folder's
// shared space as "Ordner/<Name>/…". Used by the runtime's file tools (module A), the knowledge view and the iPhone inbox.

export const SHARED_DIR = 'Ordner (gemeinsam)'
/** How agents address the shared space in paths. */
export const SHARED_PREFIX = 'gemeinsam'
/** How the main agent addresses the sidebar folders in paths. */
export const FOLDERS_PREFIX = 'Ordner'

/** ~/Piko (created on first use). */
export const workspaceBase = (): string => pikoRoot()
/** ~/Piko/Ordner (gemeinsam). Parentheses can't occur in an agent's folder name, so this never collides with one. */
export const sharedBase = (): string => join(pikoRoot(), SHARED_DIR)

/** Thrown for paths the model may not use; the runtime reports the message to the model. */
export class ToolError extends Error {}

/** Real path, also for paths that don't exist yet (the nearest existing parent is resolved). */
export function realPath(p: string): string {
  const n = normalize(p)
  try { return realpathSync.native(n) } catch { /* not there yet */ }
  const parent = dirname(n)
  if (parent === n) return n
  return join(realPath(parent), basename(n))
}

const cmp = (p: string): string => (isWin ? p.toLowerCase() : p)
function isInside(resolved: string, folder: string): boolean {
  const f = cmp(realPath(folder)), r = cmp(resolved)
  return r === f || r.startsWith(f.endsWith(sep) ? f : f + sep)
}

/** Readable text of a file (UTF-8, else Latin-1). PDFs are not read here (the runtime's read_file does that). */
export function readText(file: string): string | null {
  try {
    const buf = readFileSync(file)
    const utf8 = new TextDecoder('utf-8', { fatal: true })
    try { return utf8.decode(buf) } catch { return new TextDecoder('latin1').decode(buf) }
  } catch { return null }
}

export class SharedSpace {
  constructor(readonly root: string, /** The folder's name in the sidebar. */ readonly name: string) {}
  get knowledge(): string { return join(this.root, 'Wissen') }
  get memoryFile(): string { return join(this.root, 'Gemeinsames Gedächtnis.md') }
  get memory(): string { return (readText(this.memoryFile) ?? '').trim() }
  prepare(): void { mkdirSync(this.knowledge, { recursive: true }) }
}

export class Workspace {
  constructor(
    readonly root: string,
    /** The shared space of the agent's sidebar folder (not for the main agent or coding agents). */
    readonly shared: SharedSpace | null = null,
    /** Signs entries in the shared memory. */
    readonly agentName = '',
    /** The main agent reaches every sidebar folder's shared space as "Ordner/<Name>/…". */
    readonly folderSpaces: SharedSpace[] = []
  ) {}

  get knowledge(): string { return join(this.root, 'Wissen') }
  get memoryFile(): string { return join(this.root, 'Gedächtnis.md') }
  get memory(): string { return (readText(this.memoryFile) ?? '').trim() }

  /** Creates the folders on first use. */
  prepare(): void {
    mkdirSync(this.knowledge, { recursive: true })
    this.shared?.prepare()
  }

  /** Every shared space this agent reaches: its own folder's, or for the main agent all sidebar folders'. */
  get sharedRoots(): string[] { return [...(this.shared ? [this.shared.root] : []), ...this.folderSpaces.map((s) => s.root)] }

  /**
   * Resolves a path the model gave (relative to the root; "gemeinsam/…" for the shared space, "Ordner/<Name>/…" for
   * the main agent) and refuses anything outside the agent's folders. Throws ToolError.
   */
  resolve(path: string): string {
    let cleaned = path.trim()
    if (isWin) cleaned = cleaned.replace(/\\/g, '/')
    cleaned = cleaned.replace('~/Piko/', '')
    let candidate: string
    if (isAbsolute(cleaned) || cleaned.startsWith('/')) {
      candidate = cleaned
    } else if (cleaned.startsWith('~/')) {
      candidate = join(home, cleaned.slice(2))
    } else if (cleaned.startsWith(SHARED_DIR + '/')) {
      // "~/Piko/Ordner (gemeinsam)/…" written out: the real shared folder, not one inside the agent's own.
      candidate = join(workspaceBase(), cleaned)
    } else {
      const fs = this.folderSpace(cleaned)
      if (fs) candidate = fs.rest ? join(fs.space.root, fs.rest) : fs.space.root
      else if (this.folderSpaces.length && (cleaned === FOLDERS_PREFIX || cleaned === FOLDERS_PREFIX + '/')) {
        throw new ToolError('Ordner in der Seitenleiste: ' + this.folderSpaces.map((s) => `${FOLDERS_PREFIX}/${s.name}`).join(', '))
      } else if (this.shared && (cleaned === SHARED_PREFIX || cleaned.startsWith(SHARED_PREFIX + '/'))) {
        candidate = join(this.shared.root, cleaned.slice(SHARED_PREFIX.length))
      } else {
        candidate = join(this.root, cleaned === '' ? '.' : cleaned)
      }
    }
    const resolved = realPath(candidate)
    if (!(isInside(resolved, this.root) || this.sharedRoots.some((r) => isInside(resolved, r)))) {
      throw new ToolError(`Zugriff verweigert: ${path} liegt außerhalb deines Ordners.`)
    }
    return resolved
  }

  /** Whether the file belongs to a shared space. */
  isShared(file: string): boolean { const r = realPath(file); return this.sharedRoots.some((s) => isInside(r, s)) }

  /** The path as the model should see it: relative, "gemeinsam/…" or "Ordner/<Name>/…". Always with "/". */
  relative(file: string): string {
    const p = realPath(file)
    const rel = (base: string): string => p.slice(realPath(base).length + 1).split(sep).join('/')
    if (this.shared && isInside(p, this.shared.root)) {
      return cmp(p) === cmp(realPath(this.shared.root)) ? SHARED_PREFIX : SHARED_PREFIX + '/' + rel(this.shared.root)
    }
    for (const space of this.folderSpaces) {
      if (!isInside(p, space.root)) continue
      const b = `${FOLDERS_PREFIX}/${space.name}`
      return cmp(p) === cmp(realPath(space.root)) ? b : b + '/' + rel(space.root)
    }
    return cmp(p) === cmp(realPath(this.root)) ? '.' : rel(this.root)
  }

  /** "Ordner/<Name>/rest" → that folder's shared space and "rest" (the name is matched without regard to case). */
  private folderSpace(cleaned: string): { space: SharedSpace; rest: string } | null {
    const prefix = FOLDERS_PREFIX + '/'
    if (!this.folderSpaces.length || !cleaned.toLowerCase().startsWith(prefix.toLowerCase())) return null
    const rest = cleaned.slice(prefix.length)
    const lower = rest.toLowerCase()
    for (const space of [...this.folderSpaces].sort((a, b) => b.name.length - a.name.length)) {
      for (const name of [space.name, basename(space.root)]) {
        const n = name.toLowerCase()
        if (lower === n || lower === n + '/') return { space, rest: '' }
        if (lower.startsWith(n + '/')) return { space, rest: rest.slice(name.length + 1) }
      }
    }
    return null
  }
}

/** Letters, digits, space, - and _ (like Swift's CharacterSet.alphanumerics + " -_"). */
const cleanFolderName = (name: string, fallback: string): string =>
  ([...name].filter((c) => /[\p{L}\p{N} _-]/u.test(c)).join('').trim()) || fallback

function freeName(base: string, parent: string): string {
  let candidate = base, n = 2
  while (existsSync(join(parent, candidate))) candidate = `${base} ${n++}`
  return candidate
}

/** The folder name of an agent under ~/Piko, fixed (and saved) on first use so renaming the agent keeps its files. */
export function workspaceFolderOf(agent: Agent): string {
  if (agent.workspaceFolder) return agent.workspaceFolder
  const fresh = agentsTable.get(agent.id)
  if (fresh?.workspaceFolder) { agent.workspaceFolder = fresh.workspaceFolder; return fresh.workspaceFolder }
  const name = freeName(cleanFolderName(agent.name, 'Agent'), workspaceBase())
  agent.workspaceFolder = name
  if (fresh) agentsTable.patch(agent.id, { workspaceFolder: name })
  return name
}

/** The shared space of a sidebar folder; its directory name is fixed (and saved) on first use. */
export function sharedFolderOf(folder: AgentFolder): SharedSpace {
  if (!folder.workspaceFolder) {
    const fresh = foldersTable.get(folder.id)
    if (fresh?.workspaceFolder) folder.workspaceFolder = fresh.workspaceFolder
    else {
      folder.workspaceFolder = freeName(cleanFolderName(folder.name, 'Ordner'), sharedBase())
      if (fresh) foldersTable.patch(folder.id, { workspaceFolder: folder.workspaceFolder })
    }
  }
  return new SharedSpace(join(sharedBase(), folder.workspaceFolder), folder.name)
}

/** An agent's workspace (Agent.workspace in Swift). Does not create folders; call prepare() before writing. */
export function workspaceOf(agent: Agent): Workspace {
  const root = join(workspaceBase(), workspaceFolderOf(agent))
  const coder = agent.projectPath !== ''
  // Coding agents work in their project; the main agent is never in a folder.
  const folder = coder || agent.isMain || !agent.folderId ? null : foldersTable.get(agent.folderId)
  const shared = folder ? sharedFolderOf(folder) : null
  const spaces = agent.isMain ? foldersTable.list().map(sharedFolderOf) : []
  return new Workspace(root, shared, agent.name, spaces)
}
