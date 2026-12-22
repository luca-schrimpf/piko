import { mkdirSync, existsSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import type { Effort } from '@shared/models'
import { apiModelID, claudeCodeModel } from '@shared/catalog'
import { home, isWin, run, which } from '../../platform'
import { claudeEnv, claudeExecutable } from '../../library/connections'
import { APIError, Cancelled, emptyEnd, EventQueue, type StreamEvent, type Turn } from '../types'
import { updateUsage } from '../usage'

// "Claude (Abo)": the locally installed Claude Code CLI in print mode (ClaudeCodeClient.swift), so answers count
// against the user's Claude subscription. Piko never sees the login: Claude Code keeps it.

/** Secret with the long-lived token from `claude setup-token`. */
export const tokenAccount = 'claudeCodeOAuthToken'

export function claudePath(): string | null {
  const found = claudeExecutable()
  if (found) return found
  const extra = isWin
    ? [join(home, '.local', 'bin', 'claude.exe'), join(process.env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'npm', 'claude.cmd'),
      join(home, '.claude', 'local', 'claude.exe'), join(home, '.bun', 'bin', 'claude.exe')]
    : [join(home, '.local/bin/claude'), join(home, '.claude/local/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude',
      join(home, '.npm-global/bin/claude'), join(home, '.bun/bin/claude')]
  return which('claude', { extra })
}

export const isInstalled = (): boolean => claudePath() !== null

/** Environment for every `claude` process: subscription only, and Piko's saved token if there is one. */
export function environment(apiKey?: string | null): NodeJS.ProcessEnv {
  // Subscription only (no ANTHROPIC_API_KEY) and Piko's saved token, like the library's connection checks.
  const env = claudeEnv()
  if (apiKey) {
    // A coding agent on a Claude API model: billed to the key.
    env.ANTHROPIC_API_KEY = apiKey
    delete env.CLAUDE_CODE_OAUTH_TOKEN
    return env
  }
  return env
}

export function isLoginError(message: string): boolean {
  const l = message.toLowerCase()
  return l.includes('not logged in') || l.includes('/login') || l.includes('invalid api key') || l.includes('failed to authenticate')
    || l.includes('oauth') || l.includes('authentication_error')
}

export interface LoginStatus { loggedIn: boolean; usesSubscription: boolean; detail: string }

/** How Claude Code is signed in, from `claude auth status`. */
export async function loginStatus(): Promise<LoginStatus | null> {
  const exe = claudePath()
  if (!exe) return null
  try {
    const r = await run(exe, ['auth', 'status'], { env: environment(), timeoutMs: 20_000 })
    const j = JSON.parse(r.stdout) as { loggedIn?: boolean; authMethod?: string; email?: string; account?: { email?: string } }
    const method = String(j.authMethod ?? '').toLowerCase()
    const loggedIn = !!j.loggedIn
    return { loggedIn, usesSubscription: loggedIn && !method.includes('api') && !method.includes('console'), detail: j.email ?? j.account?.email ?? method }
  } catch { return null }
}

/** The last answer, so not every message asks again. */
let known: { exe: string; at: number; version: Promise<string | null> } | null = null

export async function version(): Promise<string | null> {
  const exe = claudePath()
  if (!exe) return null
  const asked = run(exe, ['--version'], { timeoutMs: 15_000 }).then((r) => r.stdout.trim().split('\n')[0] || null, () => null)
  known = { exe, at: Date.now(), version: asked }
  return asked
}

/** The version, asked at most every ten minutes: an update of Claude Code counts soon after. */
const knownVersion = (exe: string): Promise<string | null> =>
  known && known.exe === exe && Date.now() - known.at < 600_000 ? known.version : version()

function textOf(t: Turn): string {
  if (!t.images.length) return t.text
  const list = t.images.map((p) => `[Angehängtes Bild: ${p} – sieh es dir mit Read an]`).join('\n')
  return t.text ? `${t.text}\n\n${list}` : list
}

/** The chat as one prompt: earlier turns as a transcript, then the new message. */
export function promptFrom(turns: Turn[], agentName: string): string {
  const last = turns[turns.length - 1]
  if (!last) return ''
  const earlier = turns.slice(0, -1).slice(-40)
  if (!earlier.length) return textOf(last)
  let history = earlier.map((t) => `${t.role === 'user' ? 'Nutzer' : agentName}: ${textOf(t)}\n\n`).join('')
  if (history.length > 60_000) history = '…' + history.slice(-60_000)
  return `<bisheriger_verlauf>\n${history.trim()}\n</bisheriger_verlauf>\n\n${textOf(last)}`
}

export interface CodingSession {
  project: string
  /** Session to continue; null starts `newSessionID`. */
  resume: string | null
  newSessionID: string
  /** File edits without asking ("Immer erlauben"). */
  acceptEdits: boolean
  /** Where attached pictures lie, so Read may open them. */
  attachments: string | null
  /** Test in the user's Chrome (`--chrome`). */
  browser: boolean
}

export interface ClaudeCodeRequest {
  model: string; system: string; turns: Turn[]; agentName: string; effort: Effort; workspace: string; webSearch: boolean
  /** Only the web, no files: foreign pages must not be able to make it read the user's documents. */
  webOnly?: boolean
  /** `--mcp-config` JSON (Piko's bridge plus outside connections). */
  mcpConfig: string | null
  /** Names of the MCP servers in that config (for --allowedTools). */
  servers: string[]
  coding?: CodingSession | null
  extraDirs?: string[]
  readDirs?: string[]
  apiKey?: string | null
  signal?: AbortSignal
}

function friendly(message: string): string {
  if (isLoginError(message)) return 'Die Anmeldung von Claude Code bei deinem Claude-Abo ist abgelaufen. Damit das nicht wieder passiert: Führe im Terminal „claude setup-token“ aus und füge den Token in Einstellungen → KI-Anbieter → Claude (Abo) ein.'
  if (message.toLowerCase().includes('limit')) return `Dein Claude-Abo-Limit ist gerade erreicht: ${message}`
  return `Claude Code: ${message}`
}

export function stream(r: ClaudeCodeRequest): AsyncIterable<StreamEvent> {
  const q = new EventQueue<StreamEvent>()
  const exe = claudePath()
  if (!exe) {
    q.finish(new APIError('Claude Code ist auf diesem Computer nicht installiert. Mehr dazu in Einstellungen → KI-Anbieter → Claude (Abo).'))
    return q
  }
  // Long texts go through files: Windows command lines are short, and .cmd shims break on newlines.
  const tmp = mkdtempSync(join(tmpdir(), 'piko-cc-'))
  const file = (name: string, content: string): string => { const p = join(tmp, name); writeFileSync(p, content, 'utf8'); return p }

  const tools = [...(r.webOnly ? [] : ['Read', 'Glob', 'Grep']), ...(r.webSearch ? ['WebSearch', 'WebFetch'] : [])]
  const allowed = [...tools, ...r.servers.map((s) => `mcp__${s}`)]
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--strict-mcp-config', '--disable-slash-commands']
  const c = r.coding
  if (c) {
    const readOnly = ['Read', 'Glob', 'Grep', 'LS', 'TodoWrite', ...(r.webSearch ? ['WebSearch', 'WebFetch'] : [])]
    args.push(...(isWin ? ['--append-system-prompt-file', file('system.txt', r.system)] : ['--append-system-prompt', r.system]),
      '--allowedTools', [...readOnly, ...r.servers.map((s) => `mcp__${s}`)].join(','),
      '--permission-mode', c.acceptEdits ? 'acceptEdits' : 'default')
    if (r.servers.includes('piko')) args.push('--permission-prompt-tool', 'mcp__piko__permission_prompt')
    if (!r.webSearch) args.push('--disallowedTools', 'WebSearch,WebFetch')
    args.push(c.browser ? '--chrome' : '--no-chrome')
    if (c.attachments && existsSync(c.attachments)) args.push('--add-dir', c.attachments)
    if (existsSync(r.workspace)) args.push('--add-dir', r.workspace)
    if (c.resume) args.push('--resume', c.resume); else args.push('--session-id', c.newSessionID)
  } else {
    args.push(...(isWin ? ['--system-prompt-file', file('system.txt', r.system)] : ['--system-prompt', r.system]),
      '--no-session-persistence', '--tools', tools.join(','), '--allowedTools', allowed.join(','), '--permission-mode', 'dontAsk')
    for (const d of r.extraDirs ?? []) if (existsSync(d)) args.push('--add-dir', d)
  }
  for (const d of r.readDirs ?? []) if (existsSync(d)) args.push('--add-dir', d)
  if (r.mcpConfig) args.push('--mcp-config', file('mcp.json', r.mcpConfig))
  if (r.effort !== 'standard') args.push('--effort', r.effort)

  // A new agent's folder exists only after its first saved file; Claude Code needs it to start in.
  if (!c) mkdirSync(r.workspace, { recursive: true })
  const env = environment(r.apiKey)
  // Tools may wait for the user's OK or for a helper agent's whole coding task; give them time.
  env.MCP_TOOL_TIMEOUT = '7200000'
  env.MCP_TIMEOUT = '20000'
  env.PATH = [dirname(exe), env.PATH ?? ''].join(delimiter)

  // Parser state.
  let buffer = '', sawText = false, needsBreak = false, done = false
  let inputTokens = 0, cacheWrite = 0, cacheRead = 0
  const handle = (line: string): void => {
    if (done || !line.trim()) return
    let j: Record<string, unknown>
    try { j = JSON.parse(line) as Record<string, unknown> } catch { return }
    switch (j.type) {
      case 'system': {
        if (j.subtype !== 'init') break
        q.push({ type: 'started', model: (j.model as string) ?? null, inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 })
        if (typeof j.session_id === 'string') q.push({ type: 'session', id: j.session_id })
        const all = (j.tools ?? []) as string[]
        for (const s of (j.mcp_servers ?? []) as { name?: string; status?: string }[]) {
          const name = s.name ?? '', status = s.status ?? ''
          if (!name || name === 'piko') continue
          const prefix = `mcp__${name}__`
          q.push({ type: 'connectionStatus', name, status, tools: all.filter((t) => t.startsWith(prefix)).map((t) => t.slice(prefix.length)) })
          if (status === 'needs-auth' || status === 'failed') q.push({ type: 'connectionProblem', name, status })
        }
        break
      }
      case 'assistant': {
        const content = ((j.message as { content?: unknown[] } | undefined)?.content ?? []) as Record<string, unknown>[]
        for (const b of content) {
          if (b.type !== 'tool_use') continue
          const name = String(b.name ?? '')
          if (name.startsWith('mcp__piko__')) continue
          q.push({ type: 'externalTool', id: String(b.id ?? crypto.randomUUID()), name, input: (b.input ?? {}) as Record<string, unknown> })
        }
        break
      }
      case 'user': {
        const content = ((j.message as { content?: unknown } | undefined)?.content ?? []) as Record<string, unknown>[]
        if (!Array.isArray(content)) break
        for (const b of content) {
          if (b.type !== 'tool_result') continue
          const output = typeof b.content === 'string' ? b.content
            : Array.isArray(b.content) ? (b.content as { text?: string }[]).map((x) => x.text).filter(Boolean).join('\n') : ''
          q.push({ type: 'toolResult', id: String(b.tool_use_id ?? ''), output, isError: b.is_error === true })
        }
        break
      }
      case 'stream_event': {
        const e = j.event as Record<string, unknown> | undefined
        if (!e) break
        if (e.type === 'message_start') {
          const u = ((e.message as { usage?: Record<string, number> } | undefined)?.usage ?? {})
          inputTokens += u.input_tokens ?? 0; cacheWrite += u.cache_creation_input_tokens ?? 0; cacheRead += u.cache_read_input_tokens ?? 0
        } else if (e.type === 'content_block_start') {
          const kind = String((e.content_block as { type?: string } | undefined)?.type ?? '')
          if (kind.includes('tool_use')) { needsBreak = sawText; q.push({ type: 'toolActivity' }) }
          if (kind.includes('thinking')) q.push({ type: 'thinking' })
        } else if (e.type === 'content_block_delta') {
          const d = (e.delta ?? {}) as { type?: string; text?: string }
          if (d.type === 'text_delta' && d.text) {
            // Text after a tool call starts a new paragraph.
            q.push({ type: 'text', text: needsBreak ? '\n\n' + d.text : d.text })
            sawText = true; needsBreak = false
          } else if (d.type === 'thinking_delta') q.push({ type: 'thinking' })
        }
        break
      }
      case 'rate_limit_event':
        if (j.rate_limit_info && typeof j.rate_limit_info === 'object') updateUsage(j.rate_limit_info as Record<string, unknown>)
        break
      case 'result': {
        done = true
        const u = (j.usage ?? {}) as Record<string, number>
        let result = typeof j.result === 'string' ? j.result : ''
        if (!result && Array.isArray(j.errors)) result = (j.errors as string[]).join(' ')
        if (j.is_error === true) { q.finish(new APIError(friendly(result), typeof j.api_error_status === 'number' ? j.api_error_status : null)); return }
        if (!sawText && result) q.push({ type: 'text', text: result })
        const end = emptyEnd('end_turn')
        end.outputTokens = u.output_tokens ?? 0
        end.inputTokens = (u.input_tokens ?? inputTokens) + (u.cache_creation_input_tokens ?? cacheWrite) + (u.cache_read_input_tokens ?? cacheRead)
        q.push({ type: 'finished', end })
        q.finish()
        break
      }
    }
  }

  const text = c?.resume ? textOf(r.turns[r.turns.length - 1] ?? { role: 'user', text: '', images: [] }) : promptFrom(r.turns, r.agentName)
  knownVersion(exe).then((v) => {
    if (r.signal?.aborted) throw new Cancelled()
    return run(exe, [...args, '--model', claudeCodeModel(apiModelID(r.model), v)], {
      cwd: c?.project ?? r.workspace, env, input: text, signal: r.signal,
      onStdout: (chunk) => {
        buffer += chunk
        let nl: number
        while ((nl = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, nl); buffer = buffer.slice(nl + 1); handle(line) }
      }
    })
  }).then((res) => {
    if (buffer) { handle(buffer); buffer = '' }
    if (!done) {
      done = true
      if (r.signal?.aborted) { q.finish(new Cancelled()); return }
      const reason = res.stderr.trim()
      q.finish(new APIError(reason ? friendly(reason.slice(-300)) : `Claude Code hat ohne Antwort aufgehört (Code ${res.code}).`))
    }
  }, (e: Error) => {
    if (!done) { done = true; q.finish(e instanceof Cancelled ? e : new APIError(`Claude Code konnte nicht starten: ${e.message}`)) }
  }).finally(() => { try { rmSync(tmp, { recursive: true, force: true }) } catch { /* temp */ } })
  return q
}
