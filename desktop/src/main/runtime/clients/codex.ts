import { existsSync, readFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { codexChatID, isCodexModel } from '@shared/catalog'
import type { Effort } from '@shared/models'
import { home, isWin, run, which } from '../../platform'
import { APIError, Cancelled, emptyEnd, EventQueue, type StreamEvent, type Turn } from '../types'

// OpenAI Codex as a second backend for coding agents (CodexClient.swift): `codex exec --json` in the project folder.

export function codexPath(): string | null {
  const extra = isWin
    ? [join(process.env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'npm', 'codex.cmd'), join(home, '.local', 'bin', 'codex.exe')]
    : [join(home, '.local/bin/codex'), '/opt/homebrew/bin/codex', '/usr/local/bin/codex', join(home, '.npm-global/bin/codex'),
      join(home, '.bun/bin/codex'), join(home, '.volta/bin/codex'), '/Applications/Codex.app/Contents/Resources/codex']
  return which('codex', { extra })
}

export const isInstalled = (): boolean => codexPath() !== null

/** How Codex is signed in, from ~/.codex/auth.json (only the kind of login, never the tokens). */
export function loginStatus(): { loggedIn: boolean; usesChatGPT: boolean } {
  try {
    const dir = process.env.CODEX_HOME || join(home, '.codex')
    const f = join(dir, 'auth.json')
    if (!existsSync(f)) return { loggedIn: false, usesChatGPT: false }
    const j = JSON.parse(readFileSync(f, 'utf8')) as { OPENAI_API_KEY?: string; tokens?: Record<string, unknown> }
    const chatGPT = !!(j.tokens?.refresh_token || j.tokens?.access_token || j.tokens?.id_token)
    return { loggedIn: chatGPT || !!j.OPENAI_API_KEY?.trim(), usesChatGPT: chatGPT }
  } catch { return { loggedIn: false, usesChatGPT: false } }
}

export async function version(): Promise<string | null> {
  const exe = codexPath()
  if (!exe) return null
  try { return (await run(exe, ['--version'], { timeoutMs: 15_000 })).stdout.trim() || null } catch { return null }
}

/** Piko keeps the Codex thread in the chat's session field with this prefix. */
export const sessionPrefix = 'codex:'
export const threadFromSession = (id: string): string | null => (id.startsWith(sessionPrefix) ? id.slice(sessionPrefix.length) : null)

export function isMissingThread(message: string): boolean {
  const l = message.toLowerCase()
  return /(thread|session|rollout|conversation)/.test(l) && /(not found|no such|does not exist|nicht gefunden)/.test(l)
}

export interface CodexSession { project: string; resume: string | null; canWrite: boolean; writableDirs: string[] }

function textOf(t: Turn): string {
  if (!t.images.length) return t.text
  const list = t.images.map((p) => `[Angehängtes Bild: ${p}]`).join('\n')
  return t.text ? `${t.text}\n\n${list}` : list
}

function promptFrom(system: string, turns: Turn[], agentName: string, resume: boolean): string {
  const last = turns[turns.length - 1]
  if (!last) return ''
  if (resume) return textOf(last)
  const parts = [`<piko_anweisungen>\n${system}\n</piko_anweisungen>`]
  const earlier = turns.slice(0, -1).slice(-40)
  if (earlier.length) {
    let h = earlier.map((t) => `${t.role === 'user' ? 'Nutzer' : agentName}: ${textOf(t)}`).join('\n\n')
    if (h.length > 60_000) h = '…' + h.slice(-60_000)
    parts.push(`<bisheriger_verlauf>\n${h}\n</bisheriger_verlauf>`)
  }
  parts.push(textOf(last))
  return parts.join('\n\n')
}

function friendly(message: string, subscriptionChat: boolean): string {
  const l = message.toLowerCase()
  if (/unknown configuration field|unrecognized (?:option|argument)|unexpected argument/.test(l)) return `Der Codex-Aufruf ist mit dieser CLI-Version inkompatibel. ${message}`
  if (/usage limit|rate limit|quota/.test(l)) return `Dein Codex-Limit ist gerade erreicht: ${message}`
  if (/\b(?:401|unauthorized|authentication failed|invalid api key|not logged in|login required|token (?:has )?expired)\b/.test(l)) {
    return subscriptionChat
      ? 'Codex konnte dein ChatGPT-Konto nicht authentifizieren. Prüfe die Anmeldung mit „codex login status“.'
      : 'Codex konnte sich nicht authentifizieren. Prüfe deine Codex-Anmeldung oder den OpenAI-API-Schlüssel.'
  }
  return `Codex: ${message}`
}

export interface CodexRequest {
  model: string; system: string; turns: Turn[]; agentName: string; effort: Effort; coding: CodexSession
  webSearch: boolean; bridgeURL: string | null; apiKey?: string | null; signal?: AbortSignal
}

export function stream(r: CodexRequest): AsyncIterable<StreamEvent> {
  const q = new EventQueue<StreamEvent>()
  const exe = codexPath()
  if (!exe) { q.finish(new APIError('Codex ist auf diesem Computer nicht installiert. Mehr dazu in Einstellungen → KI-Anbieter → Codex.')); return q }
  const c = r.coding
  const subscriptionChat = isCodexModel(r.model)
  const args = ['exec', '--json', '--skip-git-repo-check', '-C', c.project,
    '--sandbox', c.canWrite ? 'workspace-write' : 'read-only', '-c', 'approval_policy="never"']
  if (subscriptionChat) {
    args.push('--ignore-user-config', '-c', 'model_provider="openai"')
    if (r.model !== codexChatID) args.push('--model', r.model.slice('codex:'.length))
    if (!c.resume && !c.canWrite) args.push('--ephemeral')
  } else args.push('--model', r.model)
  if (c.canWrite) {
    args.push('-c', 'sandbox_workspace_write.network_access=true')
    for (const d of c.writableDirs) if (existsSync(d)) args.push('--add-dir', d)
  }
  args.push('-c', r.webSearch ? 'web_search="live"' : 'web_search="disabled"')
  if (r.effort !== 'standard') args.push('-c', `model_reasoning_effort="${r.effort}"`)
  if (r.bridgeURL) args.push('-c', `mcp_servers.piko.url=${JSON.stringify(r.bridgeURL)}`, '-c', 'mcp_servers.piko.startup_timeout_sec=20', '-c', 'mcp_servers.piko.tool_timeout_sec=7200')
  if (c.resume) args.push('resume', c.resume)
  args.push('-')

  const env: NodeJS.ProcessEnv = { ...process.env, PATH: [dirname(exe), process.env.PATH ?? ''].join(delimiter) }
  const apiKey = r.apiKey?.trim()
  if (subscriptionChat) {
    delete env.OPENAI_API_KEY
    delete env.CODEX_API_KEY
  } else if (apiKey) {
    env.OPENAI_API_KEY = apiKey
    env.CODEX_API_KEY = apiKey
  }
  let buffer = '', sawText = false, done = false, lastError = ''
  const reported = new Set<string>()
  const tool = (id: string, name: string, input: Record<string, unknown>): void => { q.push({ type: 'toolActivity' }); q.push({ type: 'externalTool', id, name, input }) }

  const item = (it: Record<string, unknown>, completed: boolean): void => {
    const id = String(it.id ?? crypto.randomUUID())
    switch (it.type ?? it.item_type) {
      case 'agent_message': case 'assistant_message':
        if (completed && typeof it.text === 'string' && it.text) { q.push({ type: 'text', text: sawText ? '\n\n' + it.text : it.text }); sawText = true }
        break
      case 'reasoning': q.push({ type: 'thinking' }); break
      case 'command_execution':
        if (!reported.has(id)) { reported.add(id); tool(id, 'Bash', { command: String(it.command ?? '') }) }
        if (completed) {
          const failed = Number(it.exit_code ?? 0) !== 0 || it.status === 'failed' || it.status === 'declined'
          q.push({ type: 'toolResult', id, output: String(it.aggregated_output ?? ''), isError: failed })
        }
        break
      case 'file_change':
        if (!completed) break
        ;((it.changes ?? []) as { kind?: string; path?: string }[]).forEach((ch, i) =>
          tool(`${id}-${i}`, ch.kind === 'add' ? 'Write' : 'Edit', { file_path: ch.path ?? '' }))
        break
      case 'mcp_tool_call': {
        const server = String(it.server ?? '')
        if (server === 'piko') break
        if (!reported.has(id)) { reported.add(id); tool(id, `mcp__${server}__${String(it.tool ?? '')}`, (it.arguments ?? {}) as Record<string, unknown>) }
        if (completed) q.push({ type: 'toolResult', id, output: String((it.error as { message?: string } | undefined)?.message ?? ''), isError: it.status === 'failed' })
        break
      }
      case 'web_search':
        if (!reported.has(id)) { reported.add(id); tool(id, 'WebSearch', { query: String(it.query ?? '') }) }
        break
      case 'todo_list':
        if (reported.has(id)) break
        reported.add(id)
        tool(id, 'TodoWrite', { todos: ((it.items ?? []) as { text?: string; completed?: boolean }[]).map((t) => ({ content: t.text ?? '', status: t.completed ? 'completed' : 'pending' })) })
        break
      case 'error': lastError = String(it.message ?? lastError); break
    }
  }

  const handle = (line: string): void => {
    if (done || !line.trim()) return
    let j: Record<string, unknown>
    try { j = JSON.parse(line) as Record<string, unknown> } catch { return }
    switch (j.type) {
      case 'thread.started':
        q.push({ type: 'started', model: null, inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 })
        if (typeof j.thread_id === 'string') q.push({ type: 'session', id: sessionPrefix + j.thread_id })
        break
      case 'item.started': case 'item.updated': case 'item.completed':
        if (j.item) item(j.item as Record<string, unknown>, j.type === 'item.completed')
        break
      case 'turn.completed': {
        done = true
        const u = (j.usage ?? {}) as Record<string, number>
        q.push({ type: 'finished', end: { ...emptyEnd('end_turn'), outputTokens: u.output_tokens ?? 0, inputTokens: u.input_tokens ?? 0 } })
        q.finish()
        break
      }
      case 'turn.failed':
        done = true
        q.finish(new APIError(friendly(String((j.error as { message?: string } | undefined)?.message ?? lastError), subscriptionChat)))
        break
      case 'error': lastError = String(j.message ?? lastError); break
    }
  }

  run(exe, args, {
    cwd: c.project, env, input: promptFrom(r.system, r.turns, r.agentName, !!c.resume), signal: r.signal,
    onStdout: (chunk) => {
      buffer += chunk
      let nl: number
      while ((nl = buffer.indexOf('\n')) >= 0) { const l = buffer.slice(0, nl); buffer = buffer.slice(nl + 1); handle(l) }
    }
  }).then((res) => {
    if (buffer) handle(buffer)
    if (done) return
    done = true
    if (r.signal?.aborted) { q.finish(new Cancelled()); return }
    const reason = lastError || res.stderr.trim()
    q.finish(new APIError(reason ? friendly(reason.slice(-300), subscriptionChat) : `Codex hat ohne Antwort aufgehört (Code ${res.code}).`))
  }, (e: Error) => { if (!done) { done = true; q.finish(new APIError(`Codex konnte nicht starten: ${e.message}`)) } })
  return q
}
