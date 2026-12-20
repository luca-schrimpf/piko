import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, normalize, sep } from 'node:path'
import { displayPath, home, isWin } from '../../platform'

// Coding agents (CodingTools.swift): Claude Code's own tool calls → readable rows and approval cards; finding projects.

export const permissionToolName = 'permission_prompt'
export const permissionSpec = {
  name: permissionToolName,
  description: 'Intern: Claude Code fragt hierüber den Nutzer um Erlaubnis. Nicht selbst aufrufen.',
  schema: { type: 'object', properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } }, required: ['input', 'tool_name', 'tool_use_id'], additionalProperties: false }
}

export const readOnly = new Set(['Read', 'Glob', 'Grep', 'LS', 'TodoWrite', 'NotebookRead', 'WebSearch', 'WebFetch', 'ToolSearch'])
const fileTools = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])
export const browserPrefix = 'mcp__claude-in-chrome__'
export const browserReadOnly = new Set(['tabs_context_mcp', 'read_page', 'get_page_text', 'find', 'read_console_messages', 'read_network_requests', 'list_connected_browsers', 'shortcuts_list'])

export type Kind = 'file' | 'command' | 'browser' | 'other'
export function kindOf(tool: string): Kind {
  if (tool.startsWith(browserPrefix)) return 'browser'
  if (fileTools.has(tool)) return 'file'
  if (['Bash', 'BashOutput', 'KillShell', 'KillBash', 'PowerShell'].includes(tool)) return 'command'
  return 'other'
}

/** "/Users/x/proj/app/page.tsx" → "app/page.tsx". */
export function relativeTo(path: string, project: string | null): string {
  if (project) {
    const root = normalize(project)
    const p = normalize(path)
    const cmp = (x: string): string => (isWin ? x.toLowerCase() : x)
    if (cmp(p).startsWith(cmp(root + sep))) return p.slice(root.length + 1).split(sep).join('/')
  }
  return displayPath(path)
}

const short = (t: string, n: number): string => { const l = t.replace(/\n/g, ' ').trim(); return l.length > n ? l.slice(0, n) + ' …' : l }

export function diffText(oldText: string, newText: string, limit = 4000): string {
  const removed = oldText.split('\n').map((l) => '− ' + l)
  const added = newText.split('\n').map((l) => '+ ' + l)
  const t = (oldText ? removed.join('\n') + '\n' : '') + added.join('\n')
  return t.length > limit ? t.slice(0, limit) + '\n…' : t
}

export function diffFor(tool: string, input: Record<string, unknown>): string {
  const s = (k: string, o: Record<string, unknown> = input): string => String(o[k] ?? '')
  switch (tool) {
    case 'Edit': return diffText(s('old_string'), s('new_string'))
    case 'MultiEdit': return ((input.edits ?? []) as Record<string, unknown>[]).map((e) => diffText(s('old_string', e), s('new_string', e), 1500)).join('\n⋯\n')
    case 'Write': return diffText('', s('content'))
    case 'NotebookEdit': return diffText('', s('new_source'))
    default: return ''
  }
}

function browserSummary(name: string, input: Record<string, unknown>): { icon: string; text: string; detail: string } {
  const s = (k: string): string => String(input[k] ?? '')
  switch (name) {
    case 'navigate': { const u = s('url'); return { icon: 'compass', text: u === 'back' || u === 'forward' ? `Geht im Browser ${u === 'back' ? 'zurück' : 'vor'}` : `Öffnet im Browser: ${short(u, 70)}`, detail: '' } }
    case 'tabs_create_mcp': return { icon: 'square-plus', text: 'Öffnet einen neuen Browser-Tab', detail: '' }
    case 'tabs_close_mcp': return { icon: 'square-x', text: 'Schließt einen Browser-Tab', detail: '' }
    case 'tabs_context_mcp': case 'list_connected_browsers': case 'select_browser': case 'switch_browser': return { icon: 'compass', text: 'Schaut, welche Browser-Tabs offen sind', detail: '' }
    case 'read_page': case 'get_page_text': case 'find': return { icon: 'file-search', text: 'Liest die Seite im Browser', detail: '' }
    case 'read_network_requests': return { icon: 'network', text: `Prüft die Netzwerk-Anfragen${input.urlPattern ? ` (${s('urlPattern')})` : ''}`, detail: '' }
    case 'read_console_messages': return { icon: 'message-square-warning', text: 'Liest die Browser-Konsole', detail: '' }
    case 'javascript_tool': return { icon: 'braces', text: 'Führt JavaScript im Browser aus', detail: s('text') }
    case 'form_input': return { icon: 'text-cursor-input', text: 'Füllt ein Feld im Browser aus', detail: '' }
    case 'resize_window': return { icon: 'scaling', text: 'Ändert die Fenstergröße', detail: '' }
    case 'gif_creator': return { icon: 'film', text: 'Nimmt den Ablauf als GIF auf', detail: '' }
    case 'computer': case 'browser_batch': {
      const action = s('action')
      if (s('action_summary')) return { icon: 'mouse-pointer-click', text: short(s('action_summary'), 90), detail: '' }
      if (action === 'screenshot' || action === 'zoom') return { icon: 'scan', text: 'Macht einen Screenshot im Browser', detail: '' }
      if (action === 'scroll' || action === 'scroll_to') return { icon: 'arrow-up-down', text: 'Scrollt im Browser', detail: '' }
      if (action === 'type') return { icon: 'keyboard', text: `Tippt im Browser: ${short(s('text'), 50)}`, detail: '' }
      if (action === 'key') return { icon: 'keyboard', text: `Drückt ${s('text')} im Browser`, detail: '' }
      if (name === 'browser_batch') return { icon: 'mouse-pointer-click', text: 'Mehrere Schritte im Browser', detail: '' }
      return { icon: 'mouse-pointer-click', text: 'Klickt im Browser', detail: '' }
    }
    default: return { icon: 'compass', text: `Browser: ${name}`, detail: '' }
  }
}

/** Row text, icon and unfoldable detail for one Claude Code tool call. */
export function codingSummary(tool: string, input: Record<string, unknown>, project: string | null): { icon: string; text: string; detail: string } {
  const s = (k: string): string => String(input[k] ?? '')
  const path = relativeTo(s('file_path') || s('notebook_path') || s('path'), project)
  switch (tool) {
    case 'Read': return { icon: 'file-search', text: `Liest ${path}`, detail: '' }
    case 'Glob': return { icon: 'search', text: `Sucht Dateien: ${s('pattern')}`, detail: '' }
    case 'Grep': return { icon: 'text-search', text: `Durchsucht den Code nach „${short(s('pattern'), 60)}“`, detail: '' }
    case 'LS': return { icon: 'folder', text: `Schaut in ${path || 'den Ordner'}`, detail: '' }
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': return { icon: 'pencil', text: `Bearbeitet ${path}`, detail: diffFor(tool, input) }
    case 'Write': return { icon: 'file-plus', text: `Schreibt ${path}`, detail: diffFor(tool, input) }
    case 'Bash': case 'PowerShell': {
      const cmd = s('command'), d = s('description')
      return { icon: 'terminal', text: d ? short(d, 90) : `Führt aus: ${short(cmd, 80)}`, detail: '$ ' + cmd }
    }
    case 'TodoWrite': {
      const todos = (input.todos ?? []) as { status?: string; content?: string }[]
      return { icon: 'list-checks', text: `Plant die Schritte (${todos.length})`, detail: todos.map((t) => `${t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '▸' : '○'} ${t.content ?? ''}`).join('\n') }
    }
    case 'WebSearch': return { icon: 'globe', text: `Sucht im Web: ${short(s('query'), 70)}`, detail: '' }
    case 'WebFetch': return { icon: 'globe', text: `Liest ${short(s('url'), 70)}`, detail: '' }
    case 'Task': case 'Agent': return { icon: 'users', text: `Gibt eine Teilaufgabe ab: ${short(s('description'), 70)}`, detail: s('prompt') }
    default:
      if (tool.startsWith(browserPrefix)) return browserSummary(tool.slice(browserPrefix.length), input)
      return { icon: 'wrench', text: tool, detail: '' }
  }
}

export function codingApproval(tool: string, input: Record<string, unknown>, agentName: string, project: string | null): { title: string; detail: string; preview: string | null } {
  const path = relativeTo(String(input.file_path ?? input.notebook_path ?? ''), project)
  switch (kindOf(tool)) {
    case 'file': {
      const preview = diffFor(tool, input)
      return { title: `${agentName} möchte ${tool === 'Write' ? 'eine Datei schreiben' : 'eine Datei bearbeiten'}`, detail: path, preview: preview || null }
    }
    case 'command': {
      const d = String(input.description ?? '')
      return { title: `${agentName} möchte einen Befehl ausführen`, detail: d || (project ? displayPath(project) : ''), preview: '$ ' + String(input.command ?? '') }
    }
    case 'browser': {
      const step = browserSummary(tool.slice(browserPrefix.length), input).text
      return { title: `${agentName} möchte in deinem Chrome testen`, detail: `Erster Schritt: ${step}`,
        preview: `Erlaubst du es, darf ${agentName} für diese Aufgabe Seiten öffnen, klicken, Formulare ausfüllen und JavaScript ausführen – in einem eigenen Tab. Konsole und Netzwerk-Anfragen liest er ohne Nachfrage.` }
    }
    default: {
      const json = JSON.stringify(input, null, 2)
      return { title: `${agentName} möchte „${tool}“ nutzen`, detail: project ? displayPath(project) : '', preview: json.length > 1500 ? json.slice(0, 1500) + ' …' : json }
    }
  }
}

export function permissionAnswer(allow: boolean, input: Record<string, unknown>): string {
  return JSON.stringify(allow ? { behavior: 'allow', updatedInput: input }
    : { behavior: 'deny', message: 'Der Nutzer hat das abgelehnt. Halte an und frag ihn, was er stattdessen möchte.' })
}

// MARK: Finding projects

/** Folders under the home directory whose name contains `query`, project-like ones first. */
export function findFolders(query: string, limit = 12): string[] {
  const needle = query.trim().toLowerCase()
  if (needle.length < 2) return []
  const skip = new Set(['node_modules', '.git', 'Library', '.Trash', 'build', 'dist', '.next', 'DerivedData', 'Pods', 'venv', '.venv', 'AppData'])
  const roots = ['Desktop', 'Documents', 'Developer', 'Projects', 'Projekte', 'Code', 'code', 'dev', 'Sites', 'GitHub', 'repos', 'Downloads', 'source', 'OneDrive']
    .map((r) => join(home, r)).filter((p) => existsSync(p))
  const found: string[] = []
  const queue: [string, number][] = roots.map((r) => [r, 0])
  let visited = 0
  while (queue.length && visited < 20_000) {
    const [dir, depth] = queue.shift()!
    visited++
    let children: import('node:fs').Dirent[]
    try { children = readdirSync(dir, { withFileTypes: true }) } catch { continue }
    for (const c of children) {
      if (!c.isDirectory() || c.name.startsWith('.') || skip.has(c.name) || c.name.endsWith('.app')) continue
      const p = join(dir, c.name), name = c.name.toLowerCase()
      if (name.includes(needle) || name.replace(/-/g, '').includes(needle.replace(/ /g, ''))) found.push(p)
      if (depth < 4) queue.push([p, depth + 1])
    }
  }
  const markers = ['package.json', '.git', 'Package.swift', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'composer.json', 'CLAUDE.md']
  const isProject = (p: string): boolean => markers.some((m) => existsSync(join(p, m)))
  return found.sort((a, b) => (isProject(a) ? 0 : 1) - (isProject(b) ? 0 : 1) || a.length - b.length).slice(0, limit)
    .map((p) => p + (isProject(p) ? '  (Code-Projekt)' : ''))
}

/** A usable project folder: exists, is a directory, lies in the home folder and isn't the home folder itself. */
export function validProject(raw: string): string | null {
  let p = raw.trim().replace('  (Code-Projekt)', '')
  if (p.startsWith('~')) p = join(home, p.slice(1))
  p = normalize(p)
  const cmp = (x: string): string => (isWin ? x.toLowerCase() : x)
  try { if (!statSync(p).isDirectory()) return null } catch { return null }
  if (!cmp(p).startsWith(cmp(home + sep)) || cmp(p).startsWith(cmp(join(home, 'Library') + sep)) || cmp(p).startsWith(cmp(join(home, 'AppData') + sep))) return null
  return p
}
