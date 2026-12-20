import { appendFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'
import { shell } from 'electron'
import type { Agent } from '@shared/models'
import { isCoder } from '@shared/models'
import type { ToolSpec } from '../../tools/registry'
import { displayPath, isWin, run, which } from '../../platform'
import { readText, realPath, SHARED_PREFIX, FOLDERS_PREFIX, Workspace, workspaceOf } from '../../library/workspace'
import { ToolError } from '../types'

const targetWorkspace = (agent: Agent): Workspace => {
  const ws = workspaceOf(agent)
  return isCoder(agent) && agent.projectPath ? new Workspace(agent.projectPath, ws.shared, agent.name, []) : ws
}

// The agent's own folder (AgentTools.swift): list, read, search, write, delete, remember.

const str = (a: Record<string, unknown>, k: string): string => {
  const v = a[k]
  if (typeof v !== 'string') throw new ToolError(`Feld „${k}“ fehlt.`)
  return v
}

/** Readable text of a file: plain text directly, PDFs through `pdftotext` when it is installed. */
export async function textOf(file: string): Promise<string | null> {
  if (extname(file).toLowerCase() === '.pdf') {
    const exe = which('pdftotext', { bundled: true })
    if (!exe) return null
    try { const r = await run(exe, ['-layout', '-enc', 'UTF-8', file, '-'], { timeoutMs: 60_000 }); return r.code === 0 ? r.stdout : null } catch { return null }
  }
  return readText(file)
}

// Shared files can be changed by several agents: overwrite or delete only after reading, and only if unchanged since.
const readStamps = new Map<string, number>()
const key = (file: string, ws: Workspace): string => ws.root + '|' + realPath(file)
const mtime = (file: string): number | null => { try { return statSync(file).mtimeMs } catch { return null } }
const markRead = (file: string, ws: Workspace): void => { const m = mtime(file); if (m !== null) readStamps.set(key(file, ws), m) }
function checkUnchanged(file: string, ws: Workspace): void {
  if (!existsSync(file)) return
  const seen = readStamps.get(key(file, ws))
  if (seen === undefined) throw new ToolError(`${ws.relative(file)} gehört allen Agenten im Ordner. Lies sie zuerst mit read_file, damit du nichts von den anderen überschreibst.`)
  if (seen !== mtime(file)) throw new ToolError(`${ws.relative(file)} wurde inzwischen geändert, vermutlich von einem anderen Agenten. Lies sie neu mit read_file und übernimm deren Änderungen in deine Fassung.`)
}

/** Appends a line, creating the file with `header` first. */
export function appendLine(line: string, file: string, header: string): void {
  mkdirSync(dirname(file), { recursive: true })
  if (existsSync(file)) appendFileSync(file, line, 'utf8')
  else writeFileSync(file, header + line, 'utf8')
}

const today = (): string => new Date().toLocaleDateString('de-DE')
const size = (n: number): string => (n < 1024 ? `${n} Byte` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 ** 2).toFixed(1).replace('.', ',')} MB`)

function walk(dir: string, out: string[], limit = 5000): void {
  if (out.length > limit) return
  let entries: import('node:fs').Dirent[]
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue
    const p = join(dir, e.name)
    if (e.isDirectory()) walk(p, out, limit); else if (e.isFile()) out.push(p)
  }
}

function fileApproval(verb: string) {
  return (a: Record<string, unknown>, agent: import('@shared/models').Agent): { title: string; detail: string; preview?: string } => {
    const path = String(a.path ?? '?')
    let detail: string
    try { detail = displayPath(targetWorkspace(agent).resolve(path)) } catch { detail = `~/Piko/${path}` }
    const content = typeof a.content === 'string' ? a.content : undefined
    return { title: `${agent.name} möchte ${verb}`, detail, preview: content === undefined ? undefined : content.length > 600 ? content.slice(0, 600) + ' …' : content }
  }
}

export const fileTools: ToolSpec[] = [
  {
    name: 'list_files', group: 'files',
    description: 'Listet Dateien und Unterordner in deinem Agent-Ordner. path ist relativ zum Ordner, "." für die oberste Ebene, "Wissen" für deine Wissensdateien.',
    properties: { path: { type: 'string', description: 'Relativer Pfad, z. B. "." oder "Wissen"' } },
    summary: (a) => { const p = String(a.path ?? ''); return { icon: 'folder', text: !p || p === '.' ? 'Schaut in den Ordner' : `Schaut in ${p}` } },
    async run(a, ctx) {
      const ws = targetWorkspace(ctx.agent); if (!isCoder(ctx.agent)) ws.prepare()
      const dir = ws.resolve(str(a, 'path'))
      if (!existsSync(dir)) throw new ToolError(`Ordner nicht gefunden: ${ws.relative(dir)}`)
      const items = readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith('.')).sort((x, y) => x.name.localeCompare(y.name))
      const lines = items.map((e) => {
        const p = join(dir, e.name)
        if (e.isDirectory()) return ws.relative(p) + '/'
        return `${ws.relative(p)} (${size(statSync(p).size)})`
      })
      if (ws.relative(dir) === '.') {
        if (ws.shared) lines.push(`${SHARED_PREFIX}/ (geteilt mit allen Agenten im Ordner „${ws.shared.name}“)`)
        for (const s of ws.folderSpaces) lines.push(`${FOLDERS_PREFIX}/${s.name}/ (Wissen des Ordners „${s.name}“ in der Seitenleiste)`)
      }
      return lines.length ? lines.join('\n') : '(leer)'
    }
  },
  {
    name: 'read_file', group: 'files',
    description: 'Liest eine Text- oder PDF-Datei aus deinem Agent-Ordner und gibt ihren Text zurück (höchstens 60.000 Zeichen).',
    properties: { path: { type: 'string', description: 'Relativer Pfad zur Datei' } },
    summary: (a) => ({ icon: 'file-text', text: `Liest ${String(a.path ?? '')}` }),
    async run(a, ctx) {
      const ws = targetWorkspace(ctx.agent); if (!isCoder(ctx.agent)) ws.prepare()
      const file = ws.resolve(str(a, 'path'))
      if (!existsSync(file)) throw new ToolError(`Datei nicht gefunden: ${ws.relative(file)}`)
      const text = await textOf(file)
      if (text === null) throw new ToolError(extname(file).toLowerCase() === '.pdf' ? 'Diese PDF kann ich hier nicht lesen (pdftotext fehlt auf diesem Computer).' : 'Diese Datei enthält keinen lesbaren Text.')
      if (ws.isShared(file)) markRead(file, ws)
      return text.length > 60_000 ? text.slice(0, 60_000) + '\n… (gekürzt)' : text
    }
  },
  {
    name: 'search_files', group: 'files',
    description: 'Durchsucht alle Text- und PDF-Dateien in deinem Agent-Ordner nach einem Begriff (ohne Groß-/Kleinschreibung) und liefert Fundstellen mit etwas Kontext.',
    properties: { query: { type: 'string', description: 'Suchbegriff' } },
    summary: (a) => ({ icon: 'search', text: `Sucht nach „${String(a.query ?? '')}“` }),
    async run(a, ctx) {
      const query = str(a, 'query').trim()
      if (!query) throw new ToolError('Leerer Suchbegriff.')
      const ws = targetWorkspace(ctx.agent); if (!isCoder(ctx.agent)) ws.prepare()
      const files: string[] = []
      for (const r of [ws.root, ...ws.sharedRoots]) walk(r, files)
      const hits: string[] = [], needle = query.toLowerCase()
      for (const f of files) {
        if (hits.length >= 30) break
        const text = await textOf(f)
        if (!text) continue
        const lower = text.toLowerCase()
        let from = 0, per = 0
        while (per < 3) {
          const i = lower.indexOf(needle, from)
          if (i < 0) break
          hits.push(`${ws.relative(f)}: …${text.slice(Math.max(0, i - 80), i + needle.length + 80).replace(/\n/g, ' ')}…`)
          per++; from = i + needle.length
        }
      }
      return hits.length ? hits.join('\n') : `Keine Treffer für „${query}“.`
    }
  },
  {
    name: 'write_file', group: 'files', alwaysFlag: 'allowWrites',
    description: 'Speichert Text in einer Datei in deinem Agent-Ordner (legt sie an oder überschreibt sie). Der Nutzer muss das meist erst erlauben.',
    properties: { path: { type: 'string', description: 'Relativer Pfad, z. B. "Notizen/Einkauf.md"' }, content: { type: 'string', description: 'Vollständiger Inhalt der Datei' } },
    summary: (a) => ({ icon: 'square-pen', text: `Speichert ${String(a.path ?? '')}` }),
    approval: fileApproval('eine Datei speichern'),
    async run(a, ctx) {
      const ws = targetWorkspace(ctx.agent); if (!isCoder(ctx.agent)) ws.prepare()
      const file = ws.resolve(str(a, 'path'))
      if (ws.isShared(file)) checkUnchanged(file, ws)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, str(a, 'content'), 'utf8')
      if (ws.isShared(file)) markRead(file, ws)
      return `Gespeichert: ${ws.relative(file)}`
    }
  },
  {
    name: 'delete_file', group: 'files', alwaysFlag: 'allowWrites',
    description: 'Legt eine Datei aus deinem Agent-Ordner in den Papierkorb. Der Nutzer muss das meist erst erlauben.',
    properties: { path: { type: 'string', description: 'Relativer Pfad zur Datei' } },
    summary: (a) => ({ icon: 'trash-2', text: `Legt ${String(a.path ?? '')} in den Papierkorb` }),
    approval: fileApproval('eine Datei in den Papierkorb legen'),
    async run(a, ctx) {
      const ws = targetWorkspace(ctx.agent); if (!isCoder(ctx.agent)) ws.prepare()
      const file = ws.resolve(str(a, 'path'))
      if (file === realPath(ws.root) || ws.sharedRoots.some((r) => realPath(r) === file)) throw new ToolError('Der ganze Ordner kann nicht gelöscht werden.')
      if (ws.isShared(file)) checkUnchanged(file, ws)
      if (!existsSync(file)) throw new ToolError(`Datei nicht gefunden: ${ws.relative(file)}`)
      await shell.trashItem(file)
      return `In den Papierkorb gelegt: ${ws.relative(file)}`
    }
  },
  {
    name: 'remember', group: 'files',
    description: 'Merkt sich eine wichtige, dauerhafte Information über den Nutzer oder die Aufgabe in deinem Langzeit-Gedächtnis (gilt für alle Chats). Nur für Dinge, die später noch nützlich sind.',
    properties: { note: { type: 'string', description: 'Kurze Notiz in einem Satz' } },
    summary: (a) => ({ icon: 'brain', text: `Merkt sich: ${String(a.note ?? '')}` }),
    async run(a, ctx) {
      const note = str(a, 'note').trim()
      if (!note) throw new ToolError('Leere Notiz.')
      appendLine(`- ${note} (${today()})\n`, workspaceOf(ctx.agent).memoryFile, '# Gedächtnis\n\n')
      return 'Gemerkt.'
    }
  }
]

/** Only for agents in a sidebar folder. Group "files-shared" so the runtime adds it only then. */
export const sharedFileTools: ToolSpec[] = [{
  name: 'remember_shared', group: 'files-shared',
  description: 'Schreibt eine Information ins gemeinsame Gedächtnis deines Ordners, das alle Agenten im Ordner sehen. Für Wissen, das auch den anderen hilft (Erkenntnisse zum gemeinsamen Thema, Entscheidungen, Quellen); Persönliches über den Nutzer gehört in remember.',
  properties: { note: { type: 'string', description: 'Kurze Notiz in einem Satz' } },
  summary: (a) => ({ icon: 'users', text: `Merkt sich für alle: ${String(a.note ?? '')}` }),
  async run(a, ctx) {
    const ws = workspaceOf(ctx.agent)
    if (!ws.shared) throw new ToolError('Du bist in keinem Ordner; nimm remember.')
    const note = str(a, 'note').trim()
    if (!note) throw new ToolError('Leere Notiz.')
    appendLine(`- ${note} (${ws.agentName}, ${today()})\n`, ws.shared.memoryFile, `# Gemeinsames Gedächtnis – ${ws.shared.name}\n\n`)
    return 'Für alle im Ordner gemerkt.'
  }
}]

/** Shell command tool for coding agents running directly via API without Codex/Claude Code CLI. */
export const codingCommandTools: ToolSpec[] = [{
  name: 'run_command', group: 'coding', alwaysFlag: 'allowCommands',
  description: 'Führt einen Shell-Befehl im Projektordner aus (z. B. node, npm, npx, python, ffmpeg) und gibt stdout/stderr sowie den Exit-Code zurück.',
  properties: {
    command: { type: 'string', description: 'Der auszuführende Befehl' },
    purpose: { type: 'string', description: 'Kurze Beschreibung, wofür der Befehl ist' }
  },
  summary: (a) => ({ icon: 'terminal', text: String(a.purpose ?? '').trim() || String(a.command ?? '').slice(0, 60) }),
  approval: (a, agent) => {
    const cmd = String(a.command ?? '')
    return {
      title: `${agent.name} möchte einen Befehl im Projekt ausführen`,
      detail: `${String(a.purpose ?? '').trim() || 'Befehl'} · ${displayPath(agent.projectPath)}`,
      preview: cmd.length > 900 ? cmd.slice(0, 900) + ' …' : cmd
    }
  },
  async run(a, ctx) {
    const command = str(a, 'command').trim()
    if (!command) throw new ToolError('Leerer Befehl.')
    const cwd = ctx.agent.projectPath || ctx.workspace
    const exe = isWin ? 'powershell.exe' : '/bin/sh'
    const args = isWin ? ['-NoProfile', '-NonInteractive', '-Command', command] : ['-c', command]
    const r = await run(exe, args, { cwd, timeoutMs: 300_000, signal: ctx.signal })
    const out = [r.stdout.trim(), r.stderr.trim()].filter(Boolean).join('\n')
    const clipped = out.length > 20_000 ? out.slice(0, 20_000) + '\n… (gekürzt)' : out
    if (r.code !== 0) throw new ToolError(`Befehl fehlgeschlagen (Exit-Code ${r.code}):\n${clipped || '(keine Ausgabe)'}`)
    return clipped || 'Erledigt (Exit-Code 0).'
  }
}]
