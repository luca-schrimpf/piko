import { app, shell } from 'electron'
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import type { Agent } from '@shared/models'
import type { ConnectionEntry, ConnectionInfo, ConnectionPreset, ConnectionState, ConnectionsState } from '@shared/api/library'
import { modelFor, providerFor, subscriptionPrefix } from '@shared/catalog'
import { agents as agentsTable } from '../db'
import { broadcast } from '../ipc'
import { home, isMac, isWin, pikoRoot, run, which } from '../platform'
import { getSecret } from '../secrets'
import { listSkills } from './skills'

// Outside MCP servers (Piko/Services/Connections.swift, ConnectionLibrary.swift). Only with "Claude (Abo)": Claude Code
// connects to them and keeps the sign-in (OAuth) itself, so Piko never sees a token. A local server (Roblox Studio,
// Blender) is a program on this computer; `url` then holds its command line and Claude Code starts it over stdio.

export interface MCPConnection { name: string; url: string }

export const thisComputer = isWin ? 'diesem PC' : 'diesem Mac'

/** Claude Code names the tools mcp__<name>__<tool>. */
export const toolPrefix = (c: MCPConnection): string => `mcp__${c.name}__`

/** Lower-case letters, digits, - and _ only (Claude Code's server names), at most 40. */
export const cleanName = (raw: string): string => raw.toLowerCase().replace(/ /g, '-').replace(/[^a-z0-9_-]/g, '').slice(0, 40)

/**
 * An address starts with a scheme ("https://…"); anything else is a command line, which may still contain addresses as
 * arguments ("uvx --from git+https://…").
 */
export function isCommandLine(text: string): boolean {
  const first = text.split(' ', 1)[0] ?? text
  const i = first.indexOf('://')
  if (i < 0) return true
  const scheme = first.slice(0, i)
  return scheme === '' || !/^[A-Za-z0-9+.-]+$/.test(scheme) || scheme.includes('+')
}
export const isLocal = (c: MCPConnection): boolean => isCommandLine(c.url)

/** The command line split into program and arguments; "…" and '…' keep spaces, a leading ~ is the home folder. */
export function commandParts(line: string): string[] {
  const parts: string[] = []
  let cur = '', quote: string | null = null, started = false
  for (const ch of line) {
    if (quote) { if (ch === quote) quote = null; else cur += ch }
    else if (ch === '"' || ch === "'") { quote = ch; started = true }
    else if (ch === ' ' || ch === '\t') { if (started || cur) parts.push(cur); cur = ''; started = false }
    else cur += ch
  }
  if (started || cur) parts.push(cur)
  return parts.map((p) => (p === '~' ? home : p.startsWith('~/') ? join(home, p.slice(2)) : p))
}

/** A usable connection: a name other than Piko's own and an https address or a command line. */
export function makeConnection(name: string, url: string): MCPConnection | null {
  const n = cleanName(name), u = url.trim()
  if (!n || n === 'piko' || !u || u.includes('\n')) return null
  if (!isCommandLine(u)) {
    try { const p = new URL(u); if (p.protocol !== 'https:' || !p.hostname) return null } catch { return null }
  } else if (!commandParts(u).length) return null
  return { name: n, url: u }
}

/** Where programs live that a GUI app's PATH leaves out (Homebrew, uv, npm, cargo). */
function searchPath(): string[] {
  const own = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  const extra = isWin
    ? [join(home, '.local', 'bin'), join(home, '.cargo', 'bin'), join(home, '.bun', 'bin'), join(process.env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'npm')]
    : ['/opt/homebrew/bin', '/usr/local/bin', join(home, '.local/bin'), join(home, '.cargo/bin'), join(home, '.bun/bin'), '/usr/bin', '/bin', '/usr/sbin', '/sbin']
  return [...new Set([...own, ...extra])]
}

function executable(p: string): boolean {
  try { accessSync(p, isWin ? constants.F_OK : constants.X_OK); return statSync(p).isFile() } catch { return false }
}

/** The local server's program as a full path, or null when it isn't on this computer. */
export function programOf(c: MCPConnection): string | null {
  if (!isLocal(c)) return null
  const first = commandParts(c.url)[0]
  if (!first) return null
  if (first.includes('/') || (isWin && first.includes('\\'))) return executable(first) ? first : null
  const saved = process.env.PATH
  try {
    process.env.PATH = searchPath().join(delimiter)
    return which(first)
  } finally { process.env.PATH = saved }
}

/** The program's name when a local server's program is missing. */
export function missingProgram(c: MCPConnection): string | null {
  if (!isLocal(c) || programOf(c)) return null
  const first = commandParts(c.url)[0]
  return first ? basename(first) : null
}

// MARK: Catalog

/** Roblox Studio's built-in server (create.roblox.com/docs/studio/mcp). On Windows it sits in the newest Studio version folder. */
function robloxURL(): string {
  if (!isWin) return '/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP'
  const versions = join(process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'Roblox', 'Versions')
  let best: { path: string; time: number } | null = null
  try {
    for (const v of readdirSync(versions)) {
      const p = join(versions, v, 'StudioMCP.exe')
      if (existsSync(p)) { const t = statSync(p).mtimeMs; if (!best || t > best.time) best = { path: p, time: t } }
    }
  } catch { /* not installed */ }
  return `"${best?.path ?? join(versions, 'StudioMCP.exe')}"`
}

export const HIGGSFIELD: MCPConnection = { name: 'higgsfield', url: 'https://mcp.higgsfield.ai/mcp' }
const BLENDER_URL = 'uvx --from git+https://projects.blender.org/lab/blender_mcp.git#subdirectory=mcp blender-mcp'

/** Catalog commands that were wrong in an earlier Piko, with what replaces them. */
const REPLACED: Record<string, string> = { 'uvx --from git+https://projects.blender.org/lab/blender_mcp.git blender-mcp': BLENDER_URL }
export const current = (c: MCPConnection): MCPConnection => (REPLACED[c.url] ? { name: c.name, url: REPLACED[c.url] } : c)

let catalogCache: ConnectionPreset[] | null = null
export function catalog(): ConnectionPreset[] {
  if (catalogCache) return catalogCache
  catalogCache = [
    { ...HIGGSFIELD, label: 'Higgsfield', icon: 'film', website: 'https://higgsfield.ai',
      blurb: 'Videos, Bilder und Stimmen – auch aus deinen Referenzvideos und Fotos. Kostet Credits aus deinem Higgsfield-Abo.' },
    { name: 'craftwork', url: 'https://craftwork.design/api/mcp', label: 'Craftwork', icon: 'palette', website: 'https://craftwork.design/mcp',
      skillURL: 'https://craftwork.design/SKILL.md',
      blurb: 'Design-Ressourcen: UI-Kits, Icons, Schriften, Mockups, 3D und animierte React-Komponenten. Kostenloses Konto: 5 Premium-Downloads im Monat.' },
    { name: 'roblox', url: robloxURL(), label: 'Roblox Studio', icon: 'gamepad-2', website: 'https://create.roblox.com/docs/studio/mcp',
      blurb: 'Dein Spiel in Roblox Studio: Skripte schreiben, Objekte bauen, Modelle und Sounds einfügen oder hochladen, Luau ausführen und im Play-Modus testen.',
      setup: 'Einmal in Roblox Studio: Assistant öffnen → „…“ → „Manage MCP Servers“ → „Enable Studio as MCP server“ anschalten. Studio muss offen sein, während der Agent arbeitet. Damit er eigene Modelle hochladen darf: unten rechts „MCP“ → „MCP Permissions“ und dort einen Upload-Ordner freigeben.',
      install: 'Roblox Studio ist nicht installiert. Lade es auf create.roblox.com herunter und öffne es einmal.' },
    { name: 'blender', url: BLENDER_URL, label: 'Blender', icon: 'box', website: 'https://www.blender.org/lab/mcp-server/',
      blurb: '3D-Objekte in Blender bauen und ändern, Materialien setzen, rendern und als FBX oder OBJ exportieren – zum Beispiel für Roblox.',
      setup: 'Einmal in Blender (ab 5.1): Einstellungen → „Get Extensions“ → Repository „https://lab.blender.org/“ hinzufügen, dann das Add-on „MCP“ installieren und anschalten. Blender muss offen sein, während der Agent arbeitet.',
      install: isWin
        ? 'Für Blender braucht Piko das Programm „uv“. In der Eingabeaufforderung: winget install --id=astral-sh.uv -e – danach „Erneut prüfen“.'
        : 'Für Blender braucht Piko das Programm „uv“. Im Terminal: brew install uv – danach „Erneut prüfen“.' },
    { name: 'elevenlabs', url: 'https://api.elevenlabs.io/v1/mcp', label: 'ElevenLabs', icon: 'audio-waveform', website: 'https://elevenlabs.io/mcp',
      blurb: 'Soundeffekte, Musik, Stimmen und Sprachausgabe – zum Beispiel Sounds für dein Spiel. Kostet Credits aus deinem ElevenLabs-Konto.' }
  ]
  return catalogCache
}
export const presetFor = (name: string): ConnectionPreset | null => catalog().find((p) => p.name === name) ?? null
/** Shown name: the catalog's ("Higgsfield"), the name otherwise. */
export const labelOf = (c: MCPConnection): string => presetFor(c.name)?.label ?? c.name

// MARK: Agents' connections (connectionsRaw: one per line, "name url")

export function connectionsOf(agent: Agent): MCPConnection[] {
  return agent.connectionsRaw.split('\n').flatMap((line) => {
    const i = line.indexOf(' ')
    if (i < 0) return []
    const c = makeConnection(line.slice(0, i), line.slice(i + 1))
    return c ? [current(c)] : []
  })
}
export const connectionsRawOf = (list: MCPConnection[]): string => list.map((c) => `${c.name} ${c.url}`).join('\n')

/** Its connections that are not paused: the ones a chat gets. */
export const activeConnectionsOf = (agent: Agent): MCPConnection[] => connectionsOf(agent).filter((c) => !isPaused(c.name))

export const usesSubscription = (agent: Agent): boolean => providerFor(agent.modelID) === 'claudeCode'

/** Connections run through Claude Code: the Abo variant of its model. */
export function subscriptionModelID(agent: Agent): string {
  if (usesSubscription(agent)) return agent.modelID
  return modelFor(subscriptionPrefix + agent.modelID) ? subscriptionPrefix + agent.modelID : 'abo:claude-opus-5-6'
}

// MARK: For the runtime (module A)

/** Adds the connections to Piko's `--mcp-config` JSON (or makes one). */
export function mcpConfig(connections: MCPConnection[], base?: string | null): string | null {
  if (!connections.length) return base ?? null
  let root: Record<string, unknown> = {}
  try { if (base) root = JSON.parse(base) as Record<string, unknown> } catch { /* new */ }
  const servers = (root.mcpServers as Record<string, unknown> | undefined) ?? {}
  for (const c of connections) {
    if (servers[c.name]) continue
    if (isLocal(c)) {
      const parts = commandParts(c.url)
      if (!parts.length) continue
      const program = programOf(c)
      let command = program ?? parts[0]
      let args = parts.slice(1)
      // npm/npx shims on Windows are .cmd files, which need cmd.exe to start.
      if (isWin && /\.(cmd|bat)$/i.test(command)) { args = ['/c', command, ...args]; command = 'cmd' }
      // A GUI app starts with a short PATH; the server's own helpers (uv, node, git) need the usual places.
      servers[c.name] = { type: 'stdio', command, args, env: { PATH: searchPath().join(delimiter) } }
    } else {
      servers[c.name] = { type: 'http', url: c.url }
    }
  }
  root.mcpServers = servers
  return JSON.stringify(root)
}

/** A row for one of a connection's tools in the chat, e.g. "Higgsfield: erstellt ein Video". lucide icon names. */
export function connectionToolSummary(tool: string, input: Record<string, unknown>, connections: MCPConnection[]): { icon: string; text: string; detail: string } | null {
  if (!tool.startsWith('mcp__') || tool.startsWith('mcp__piko__')) return null
  const c = connections.find((x) => tool.startsWith(toolPrefix(x)))
  if (!c) return null
  let name = tool.slice(toolPrefix(c).length)
  // Some servers repeat their name in every tool ("craftwork_find_icons").
  if (name.startsWith(c.name + '_')) name = name.slice(c.name.length + 1)
  const label = labelOf(c)
  const detail = Object.keys(input).length ? JSON.stringify(input, Object.keys(input).sort(), 2) : ''
  const icon = name.startsWith('generate_video') ? 'film' : name.startsWith('generate_image') ? 'image'
    : name.startsWith('generate_audio') || name === 'create_voice' ? 'audio-waveform' : name.startsWith('media_') ? 'file-up'
    : name.startsWith('estimate_') || name === 'balance' ? 'credit-card' : name === 'jobs_wait' || name === 'job_display' ? 'hourglass' : 'sparkles'
  const text = name.startsWith('generate_video') ? `${label}: erstellt ein Video`
    : name.startsWith('generate_image') ? `${label}: erstellt ein Bild`
    : name.startsWith('estimate_') ? `${label}: schätzt die Kosten`
    : name === 'balance' ? `${label}: schaut nach den Credits`
    : name === 'jobs_wait' ? `${label}: wartet auf das Ergebnis`
    : name === 'models_explore' ? `${label}: sucht Modelle`
    : ['media_upload', 'media_confirm', 'media_import_url'].includes(name) ? `${label}: nimmt eine Datei an`
    : `${label}: ${name.replace(/_/g, ' ')}`
  return { icon, text, detail }
}

// MARK: Claude Code

/** The `claude` program (Claude Code CLI): PATH (claude.exe / claude.cmd on Windows), then the installers' places. */
export function claudeExecutable(): string | null {
  const extra = isWin
    ? [join(home, '.local', 'bin', 'claude.exe'), join(process.env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'npm', 'claude.cmd')]
    : [join(home, '.local/bin/claude'), join(home, '.claude/local/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude',
        join(home, '.npm-global/bin/claude'), join(home, '.bun/bin/claude')]
  return which('claude', { extra })
}

/** Environment for every `claude` process: subscription only, and Piko's saved token if there is one. */
export function claudeEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  // An API key in the environment would make Claude Code bill the API instead of the subscription.
  delete env.ANTHROPIC_API_KEY
  const token = getSecret('claudeCodeOAuthToken')?.trim()
  if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token
  return env
}

// MARK: The library (Connections.json)

interface StoredEntry { name: string; url: string; paused: boolean; added: string }
interface Stored { servers: StoredEntry[]; info: Record<string, ConnectionInfo> }

const file = (): string => join(app.getPath('userData'), 'Connections.json')
let store: Stored | null = null
const checking = new Set<string>()
/** Servers whose sign-in was opened in a terminal: checked again when Piko comes back to the front. */
const signingIn = new Set<string>()

const changed = (): void => broadcast('library.connections.changed', {})

function lib(): Stored {
  if (store) return store
  store = { servers: [], info: {} }
  try {
    const s = JSON.parse(readFileSync(file(), 'utf8')) as Stored
    store = { servers: s.servers ?? [], info: s.info ?? {} }
    let fixed = false
    for (const e of store.servers) {
      const newer = current(e).url
      if (newer !== e.url) { e.url = newer; delete store.info[e.name]; fixed = true }
    }
    if (fixed) save()
  } catch { /* none yet */ }
  return store
}

function save(): void {
  mkdirSync(dirname(file()), { recursive: true })
  writeFileSync(file(), JSON.stringify(lib(), null, 2))
  changed()
}

const entry = (name: string): StoredEntry | undefined => lib().servers.find((s) => s.name === name)
export const isPaused = (name: string): boolean => entry(name)?.paused ?? false
const infoOf = (name: string): ConnectionInfo => lib().info[name] ?? { state: 'unknown', tools: [], checked: null, uses: {} }

function view(e: StoredEntry): ConnectionEntry {
  const preset = presetFor(e.name)
  const c = { name: e.name, url: e.url }
  const skillID = preset?.skillURL ? listSkills().find((s) => s.source === preset.skillURL)?.id ?? null : null
  return { ...e, label: labelOf(c), icon: preset?.icon ?? 'link', isLocal: isLocal(c), missingProgram: missingProgram(c), preset, skillID }
}

export function connectionsState(): ConnectionsState {
  const s = lib()
  return {
    servers: s.servers.map(view), info: s.info, checking: [...checking],
    missingPresets: catalog().filter((p) => !entry(p.name)), claudeInstalled: !!claudeExecutable()
  }
}

/** Adds servers agents already use (before this list existed, or set up by a template). */
export function adopt(list: MCPConnection[]): void {
  let any = false
  for (const c of list) if (!entry(c.name)) { lib().servers.push({ name: c.name, url: c.url, paused: false, added: new Date().toISOString() }); any = true }
  if (any) save()
}

export function addConnection(c: MCPConnection): void {
  if (entry(c.name)) return
  lib().servers.push({ name: c.name, url: c.url, paused: false, added: new Date().toISOString() })
  save()
  void check(c.name)
}

export function setPaused(name: string, paused: boolean): void {
  const e = entry(name)
  if (!e) return
  e.paused = paused
  save()
}

/** Takes the server off every agent and out of the list, and drops Claude Code's entry for it in ~/Piko. */
export function removeConnection(name: string): void {
  for (const a of agentsTable.list()) {
    const list = connectionsOf(a)
    if (list.some((c) => c.name === name)) agentsTable.patch(a.id, { connectionsRaw: connectionsRawOf(list.filter((c) => c.name !== name)) })
  }
  const s = lib()
  s.servers = s.servers.filter((x) => x.name !== name)
  delete s.info[name]
  save()
  const claude = claudeExecutable()
  if (claude) void run(claude, ['mcp', 'remove', '--scope', 'local', name], { cwd: pikoRoot(), env: claudeEnv(), timeoutMs: 30_000 }).catch(() => undefined)
}

/** Switches a connection on or off for an agent (on: also the Abo model and the preset's skill). */
export function setForAgent(name: string, agentId: string, on: boolean): void {
  const a = agentsTable.get(agentId)
  const e = entry(name)
  if (!a || !e) return
  const list = connectionsOf(a)
  if (on) {
    if (!list.some((c) => c.name === name)) list.push({ name: e.name, url: e.url })
    const skillID = view(e).skillID
    agentsTable.patch(a.id, {
      connectionsRaw: connectionsRawOf(list), modelID: subscriptionModelID(a),
      skills: skillID && !a.skills.includes(skillID) ? [...a.skills, skillID] : a.skills
    })
  } else {
    agentsTable.patch(a.id, { connectionsRaw: connectionsRawOf(list.filter((c) => c.name !== name)) })
  }
}

const stateFrom = (status: string): ConnectionState =>
  status === 'connected' ? 'connected' : status === 'needs-auth' ? 'needsAuth' : status === 'failed' ? 'failed' : 'unknown'

/** From the start of a chat (runtime): how Claude Code found the server and which tools it offers. */
export function recordConnection(name: string, status: string, tools: string[]): void {
  if (!entry(name)) return
  const cur = infoOf(name)
  cur.state = stateFrom(status)
  if (cur.state === 'connected') cur.tools = tools
  cur.checked = new Date().toISOString()
  lib().info[name] = cur
  save()
}

/** Counts a call to one of a server's tools (`mcp__<name>__<tool>`), from the runtime. */
export function noteConnectionUse(tool: string): void {
  if (!tool.startsWith('mcp__')) return
  for (const e of lib().servers) {
    const p = toolPrefix(e)
    if (!tool.startsWith(p)) continue
    const short = tool.slice(p.length)
    const cur = infoOf(e.name)
    cur.uses[short] = (cur.uses[short] ?? 0) + 1
    lib().info[e.name] = cur
    save()
    return
  }
}

export async function check(name: string): Promise<void> {
  const e = entry(name)
  if (!e || checking.has(name)) return
  checking.add(name)
  changed()
  try {
    const result = await probe(e)
    if (!result) {
      lib().info[name] = { ...infoOf(name), state: 'failed', checked: new Date().toISOString() }
      save()
    } else recordConnection(name, result.status, result.tools)
  } finally {
    checking.delete(name)
    changed()
  }
}

/** Checks the servers Piko knows nothing about yet. */
export function checkUnknown(): void { for (const e of lib().servers) if (!lib().info[e.name]?.checked) void check(e.name) }

export function recheckSignIns(): void {
  for (const name of [...signingIn]) {
    void check(name).then(() => { if (infoOf(name).state === 'connected') signingIn.delete(name) })
  }
}

/**
 * Starts Claude Code with just this server and reads its first event, which says whether the server came up and which
 * tools it offers; then stops it, before the model answers.
 */
async function probe(c: MCPConnection): Promise<{ status: string; tools: string[] } | null> {
  const exe = claudeExecutable()
  const config = mcpConfig([c])
  if (!exe || missingProgram(c) || !config) return null
  // The config goes through a file: JSON as a command-line argument doesn't survive cmd.exe on Windows.
  const configFile = join(tmpdir(), `piko-mcp-${crypto.randomUUID()}.json`)
  writeFileSync(configFile, config)
  const env = claudeEnv()
  // A local server may first download itself (uvx, npx).
  env.MCP_TIMEOUT = isLocal(c) ? '40000' : '20000'
  env.PATH = [dirname(exe), ...searchPath()].join(delimiter)
  const abort = new AbortController()
  const prefix = toolPrefix(c)
  let result: { status: string; tools: string[] } | null = null
  let buffer = ''
  try {
    await run(exe, ['-p', '--output-format', 'stream-json', '--verbose', '--model', 'haiku', '--strict-mcp-config',
      '--disable-slash-commands', '--no-session-persistence', '--system-prompt', 'Antworte nur mit OK.', '--permission-mode', 'dontAsk',
      '--mcp-config', configFile], {
      cwd: pikoRoot(), env, input: 'OK', signal: abort.signal, timeoutMs: isLocal(c) ? 60_000 : 45_000,
      onStdout(chunk) {
        if (result) return
        buffer += chunk
        let nl: number
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl)
          buffer = buffer.slice(nl + 1)
          try {
            const json = JSON.parse(line) as { type?: string; subtype?: string; mcp_servers?: { name?: string; status?: string }[]; tools?: string[] }
            if (json.type !== 'system' || json.subtype !== 'init') continue
            const server = (json.mcp_servers ?? []).find((s) => s.name === c.name)
            result = { status: server?.status ?? 'failed', tools: (json.tools ?? []).filter((t) => t.startsWith(prefix)).map((t) => t.slice(prefix.length)) }
            abort.abort()
            return
          } catch { /* not JSON */ }
        }
      }
    })
  } catch { /* couldn't start */ } finally { rmSync(configFile, { force: true }) }
  return result
}

/** Opens a terminal to sign in once: registers the server for ~/Piko and starts Claude Code, where `/mcp` signs in. */
export function signIn(name: string): void {
  const e = entry(name)
  const claude = claudeExecutable()
  if (!e || isLocal(e) || !claude) return
  signingIn.add(name)
  const label = labelOf(e)
  const folder = pikoRoot()
  const line1 = `${label} anmelden: In Claude Code /mcp eintippen, „${name}“ wählen, dann „Authenticate“.`
  const line2 = 'Nach der Anmeldung im Browser mit /exit beenden und zurück zu Piko.'
  if (isWin) {
    const q = (s: string): string => `"${s.replace(/"/g, '')}"`
    const script = ['@echo off', 'chcp 65001 >nul', 'cls', `cd /d ${q(folder)}`,
      `call ${q(claude)} mcp add --scope local --transport http ${name} ${q(e.url)} >nul 2>&1`,
      `echo ${line1.replace(/[&|<>^]/g, '^$&')}`, `echo ${line2}`, 'echo.', `call ${q(claude)}`].join('\r\n')
    const f = join(tmpdir(), `Piko ${label} anmelden.cmd`)
    writeFileSync(f, script, 'utf8')
    void shell.openPath(f)
  } else {
    const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`
    const script = ['#!/bin/zsh', 'clear', `mkdir -p ${q(folder)} && cd ${q(folder)}`,
      `${q(claude)} mcp add --scope local --transport http ${name} ${q(e.url)} >/dev/null 2>&1`,
      `echo ${q(line1)}`, `echo ${q(line2)}`, 'echo', q(claude)].join('\n')
    const f = join(tmpdir(), `Piko ${label} anmelden.command`)
    writeFileSync(f, script, 'utf8')
    chmodSync(f, 0o755)
    void shell.openPath(f)
  }
}

/** Asks an address whether it is an MCP server: one that wants a sign-in answers 401, an open one answers. */
export async function looksLikeServer(url: string): Promise<void> {
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST', signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"Piko","version":"1"}}}'
    })
  } catch (e) {
    throw new Error(`Die Adresse ist nicht erreichbar: ${e instanceof Error ? e.message : String(e)}`)
  }
  const type = (res.headers.get('content-type') ?? '').toLowerCase()
  const wantsSignIn = res.status === 401 && res.headers.has('www-authenticate')
  const answers = res.status >= 200 && res.status < 300 && (type.includes('json') || type.includes('event-stream'))
  void res.body?.cancel().catch(() => undefined)
  if (!wantsSignIn && !answers) {
    throw new Error(`Unter dieser Adresse antwortet kein MCP-Server (Antwort ${res.status}). Oft steht die richtige Adresse in der Anleitung des Dienstes und endet auf /mcp.`)
  }
}

/** Validates and adds your own server (AddConnectionSheet.submit). Returns an error text or null. */
export async function addOwn(name: string, address: string, local: boolean): Promise<string | null> {
  let text = address.trim()
  if (!local && !text.includes('://')) text = 'https://' + text
  const c = makeConnection(name, text)
  if (!c || isLocal(c) !== local) {
    return cleanName(name) === 'piko' ? '„piko“ ist für Pikos eigene Werkzeuge reserviert.'
      : local ? 'Bitte einen Namen und einen Befehl angeben.' : 'Bitte einen Namen und eine https-Adresse angeben.'
  }
  if (entry(c.name)) return `Es gibt schon eine Verbindung namens „${c.name}“.`
  if (local) {
    const missing = missingProgram(c)
    if (missing) return `Das Programm „${missing}“ ist auf ${thisComputer} nicht zu finden. Installier es zuerst oder gib den vollen Pfad an.`
    addConnection(c)
    return null
  }
  try { await looksLikeServer(c.url) } catch (e) { return e instanceof Error ? e.message : String(e) }
  addConnection(c)
  return null
}

/** For the system prompt of an agent with connections (MediaTools.promptHint). */
export function connectionsPrompt(connections: MCPConnection[], viaClaudeCode: boolean): string {
  if (!connections.length) return ''
  const names = connections.map(labelOf).join(', ')
  const p = viaClaudeCode ? 'mcp__piko__' : ''
  const where = isMac ? 'auf dem Mac' : 'auf dem PC'
  let text = `Du bist mit ${names} verbunden; deren Werkzeuge heißen mcp__<name>__<werkzeug> (z. B. ${toolPrefix(connections[0])}…). ` +
    `Dateien des Nutzers liegen meist unter „Wissen/“ (im Chat als 📎 genannt). Ein Dienst kann keine Pfade ${where} lesen: ` +
    `Hol dir beim Dienst eine Upload-Adresse, lade die Datei mit ${p}upload_file dorthin hoch und bestätige den Upload beim Dienst. ` +
    `Fertige Ergebnisse lädst du mit ${p}download_file in deinen Ordner und zeigst sie mit ${p}show_images im Chat (auch Videos). ` +
    `Zeigst du dem Nutzer mehrere Ergebnisse eines Dienstes zum Aussuchen (Icons, Komponenten, Vorlagen, Schriften, Mockups …), ` +
    `dann mit ${p}show_cards als Karten – Vorschaubild, Titel, kurzer Text, kostenlos oder Premium, Link – statt als Textliste. ` +
    `Wenn die Werkzeuge der Verbindung fehlen, ist der Nutzer dort nicht angemeldet: sag ihm, er soll links unter „Verbindungen“ auf „Anmelden“ klicken.`
  const local = connections.filter(isLocal)
  if (local.length) {
    text += `\n\n${local.map(labelOf).join(', ')} läuft als Programm auf ${thisComputer}: Das kann Dateien direkt lesen und schreiben, ` +
      `gib ihm volle Pfade (dein Ordner ist ${join(pikoRoot(), '…')}). Hochladen ist dafür nicht nötig. ` +
      `Fehlen seine Werkzeuge oder schlagen sie fehl, ist meist die App zu oder ihr MCP-Server aus: sag dem Nutzer, ` +
      `er soll sie öffnen und unter „Verbindungen“ die Einrichtung prüfen.`
  }
  const has = (n: string): boolean => connections.some((c) => c.name === n)
  if (has('roblox')) {
    text += '\n\nRoblox Studio: Ruf zuerst list_roblox_studios auf und gib die studio_id bei jedem Aufruf mit. ' +
      'Erkunde das Spiel mit search_game_tree, inspect_instance, script_search und script_grep, bevor du etwas änderst. ' +
      'Skripte schreibst und änderst du mit multi_edit (datamodel_type Edit), Instanzen baust du mit execute_luau. ' +
      'Teste mit start_stop_play, get_console_output und screen_capture und behebe Fehler selbst. ' +
      'Speichere mit save_place; veröffentliche nie von selbst. Fertige Modelle: search_asset und insert_asset. ' +
      'Eigene Modelle aus Blender (FBX/OBJ) oder Sounds lädst du mit open_cloud_invoke hoch (Assets-API, Datei aus dem freigegebenen ' +
      'Upload-Ordner) und fügst sie danach per Asset-ID ein; fehlt die Erlaubnis, sag dem Nutzer, er soll sie in Studio ' +
      'unter „MCP“ → „MCP Permissions“ geben. generate_mesh, generate_avatar und generate_animation erzeugen Inhalte mit KI.'
  }
  if (has('blender')) {
    text += '\n\nBlender: Schau dir die Szene erst an (Objekt-Übersicht), bevor du etwas änderst, und lösch nichts ohne Rückfrage. ' +
      'Zum Bauen nutzt du Python (bpy); prüf das Ergebnis mit einem Screenshot oder Render. ' +
      'Für Roblox exportierst du als FBX (Maßstab beachten: 1 Stud ≈ 0,28 m, Y nach oben) in deinen Ordner.'
  }
  if (has('elevenlabs')) {
    text += '\n\nElevenLabs: Jede Erzeugung kostet Credits aus dem Konto des Nutzers. Nenne vor dem Erzeugen kurz, was du machst ' +
      '(z. B. 3 Soundeffekte à 2 s), und warte bei größeren Mengen auf sein Ja. Lade Ergebnisse in deinen Ordner.'
  }
  if (has('craftwork')) {
    text += '\n\nCraftwork: Design-Ressourcen (UI-Kits, Icons, Schriften, Mockups, 3D, animierte React-Komponenten, Vorlagen). ' +
      'Suchen ist kostenlos; Premium-Downloads verbrauchen das Monatskontingent des Nutzers (kostenlos 5 im Monat). ' +
      'Zeig vor einem Download, den der Nutzer nicht selbst ausgewählt hat, kurz die Auswahl und frag. ' +
      'Wenn du den Skill „craftwork-design“ hast, lade ihn mit use_skill, bevor du eine Seite oder Oberfläche gestaltest.'
  }
  if (has('higgsfield')) {
    text += '\n\nHiggsfield: Jede Generierung kostet Credits aus dem Higgsfield-Abo des Nutzers. Bevor du etwas generierst, ' +
      'such passende Modelle (models_explore), schätze die Kosten (estimate_video_cost, estimate_image_cost …), ' +
      'nenne dem Nutzer Modell, Länge, Auflösung und Credits – bei Auswahl gern 2–3 Modelle mit Preis zur Wahl – ' +
      'und generiere erst nach seinem ausdrücklichen Ja. Wählt der Nutzer ein Modell selbst, nimm genau dieses. ' +
      'Warte auf Ergebnisse mit jobs_wait und lade sie dann herunter. ' +
      'Personen in einem vorhandenen Video durch Personen von Fotos ersetzen (Gesichtertausch): nimm das Modell „Higgsfield Isekai“ ' +
      '(cameo; Video 4–30 s, 1–10 Fotos) – schau mit balance, ob noch Gratis-Läufe dafür da sind. Alternativen: Genjutsu Motion Control ' +
      '(Bewegung eines Videos auf Personen von Bildern übertragen) und Genjutsu Replace Object (hf_mult_replace_object). ' +
      'Günstig mit Referenzvideo und zum Bearbeiten: Muse Video 2.0 (muse_video_2_0, 720p). ' +
      'Unbegrenzte Gratis-Generierungen der Website gibt es über diese Verbindung nicht. ' +
      'Echte Gesichter fremder Menschen nur, wenn der Nutzer sagt, dass die Person einverstanden ist.'
  }
  return text
}
