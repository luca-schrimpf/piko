import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HiggsfieldState } from '@shared/api/video'
import { settings } from '../db'
import { broadcast } from '../ipc'
import { run, which } from '../platform'
import { getSecret } from '../secrets'

// HiggsfieldBalance.swift: the credit balance for the header of agents with the Higgsfield connection. It comes from
// Higgsfield's own `balance` tool: when an agent calls it anyway (runtime → noteToolOutput), or with a tiny Haiku
// request through Claude Code that only calls that tool (no Higgsfield credits, a sip of the Claude subscription).

export const BALANCE_TOOL = 'mcp__higgsfield__balance'
export const HIGGSFIELD_MCP_URL = 'https://mcp.higgsfield.ai/mcp'
const STORE_KEY = 'higgsfieldBalance'

let state: HiggsfieldState = { credits: null, summary: null, updatedAt: null, refreshing: false, problem: null }
let loaded = false

function load(): void {
  if (loaded) return
  loaded = true
  const stored = settings.get<{ credits?: number | null; summary?: string | null; updatedAt?: string | null } | null>(STORE_KEY, null)
  if (stored) state = { ...state, credits: stored.credits ?? null, summary: stored.summary ?? null, updatedAt: stored.updatedAt ?? null }
}

const emit = (): void => broadcast('video.higgsfield.changed', { ...state })
export const balanceState = (): HiggsfieldState => { load(); return { ...state } }

/** Reads the output of a `balance` call. */
export function updateFromToolOutput(output: string): void {
  load()
  const text = output.trim()
  if (!text) return
  state = { ...state, credits: creditsIn(text), summary: readable(text), updatedAt: new Date().toISOString(), problem: null }
  settings.set(STORE_KEY, { credits: state.credits, summary: state.summary, updatedAt: state.updatedAt })
  emit()
}

/** Fresh values when the last ones are older than `maxAge` seconds. */
export async function refresh(maxAge = 0): Promise<HiggsfieldState> {
  load()
  if (state.refreshing) return balanceState()
  if (maxAge > 0 && state.updatedAt && (Date.now() - new Date(state.updatedAt).getTime()) / 1000 < maxAge) return balanceState()
  state = { ...state, refreshing: true, problem: null }
  emit()
  const before = state.updatedAt
  const claude = which('claude')
  let dir: string | null = null
  try {
    if (!claude) throw new Error('Für den Kontostand braucht Piko Claude Code (Claude-Abo).')
    dir = mkdtempSync(join(tmpdir(), 'piko-higgsfield-'))
    const config = join(dir, 'mcp.json')
    writeFileSync(config, JSON.stringify({ mcpServers: { higgsfield: { type: 'http', url: HIGGSFIELD_MCP_URL } } }))
    const env: NodeJS.ProcessEnv = { ...process.env }
    delete env.ANTHROPIC_API_KEY
    const token = getSecret('claudeCodeOAuthToken')?.trim()
    if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token
    let toolId = '', problem: string | null = null, found: string | null = null
    let buffer = ''
    const r = await run(claude, ['-p', 'Kontostand?', '--model', 'claude-haiku-5-5', '--output-format', 'stream-json', '--verbose',
      '--append-system-prompt', `Rufe genau einmal das Werkzeug ${BALANCE_TOOL} ohne Argumente auf. Danach antworte nur mit OK.`,
      '--strict-mcp-config', '--mcp-config', config, '--allowedTools', BALANCE_TOOL], {
      cwd: dir, env, timeoutMs: 120_000,
      onStdout: (chunk) => {
        buffer += chunk
        let i: number
        while ((i = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, i).trim(); buffer = buffer.slice(i + 1)
          if (!line) continue
          try {
            const ev = JSON.parse(line) as { type?: string; subtype?: string; mcp_servers?: { name: string; status: string }[]; message?: { content?: unknown } }
            if (ev.type === 'system' && ev.subtype === 'init') {
              const s = ev.mcp_servers?.find((m) => m.name === 'higgsfield')
              if (s && s.status !== 'connected') problem = 'Higgsfield ist nicht angemeldet. Melde dich im Agenten unter Verbindungen an.'
            }
            const content = Array.isArray(ev.message?.content) ? (ev.message!.content as Record<string, unknown>[]) : []
            for (const block of content) {
              if (block.type === 'tool_use' && block.name === BALANCE_TOOL) toolId = String(block.id)
              if (block.type === 'tool_result' && (!toolId || block.tool_use_id === toolId)) {
                const c = block.content
                found = typeof c === 'string' ? c : Array.isArray(c) ? (c as { text?: string }[]).map((x) => x.text ?? '').join('\n') : null
              }
            }
          } catch { /* not JSON */ }
        }
      }
    })
    if (found) updateFromToolOutput(found)
    if (problem) state.problem = problem
    else if (r.code !== 0 && !found) state.problem = r.stderr.trim().split('\n').pop() || 'Claude Code ist fehlgeschlagen.'
  } catch (e) {
    state.problem = (e as Error).message
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
  if (state.updatedAt === before && !state.problem) state.problem = 'Higgsfield hat keinen Kontostand geliefert.'
  state = { ...state, refreshing: false }
  emit()
  return balanceState()
}

// MARK: Reading the answer

/** Credits from the tool's text: JSON with a credit-like key, or a number next to "credit". */
export function creditsIn(text: string): number | null {
  try { const v = numberIn(JSON.parse(text)); if (v !== null) return v } catch { /* text */ }
  const lower = text.toLowerCase()
  if (lower.includes('out of credits') || lower.includes('no credits')) return 0
  for (const re of [/credits?[^0-9\n]{0,30}?(\d[\d.,]*)/i, /(\d[\d.,]*)\s*credits?/i, /guthaben[^0-9\n]{0,30}?(\d[\d.,]*)/i]) {
    const m = re.exec(text)
    const v = m ? parseNumber(m[1]) : null
    if (v !== null) return v
  }
  return null
}

const SKIP = ['used', 'spent', 'total', 'limit', 'price', 'cost', 'max', 'monthly', 'plan', 'refill', 'id', 'free']

/** Prefers keys like "credits", "balance", "available", "remaining"; skips used/spent/total figures. */
function numberIn(json: unknown): number | null {
  let best: { score: number; value: number } | null = null
  const valueOf = (raw: unknown): number | null => typeof raw === 'number' ? raw : typeof raw === 'string' ? parseNumber(raw) : null
  const walk = (node: unknown, path: string): void => {
    if (Array.isArray(node)) { for (const c of node) walk(c, path); return }
    if (!node || typeof node !== 'object') return
    for (const [k, child] of Object.entries(node as Record<string, unknown>)) {
      const key = k.toLowerCase(), full = path + '.' + key
      const v = typeof child === 'boolean' ? null : valueOf(child)
      if (v !== null && !Array.isArray(child)) {
        if (SKIP.some((s) => key.includes(s))) continue
        let score = 0
        if (key.includes('credit') || full.includes('credit')) score += 3
        if (key.includes('balance') || full.includes('balance')) score += 2
        if (key.includes('available') || key.includes('remaining') || key.includes('left') || key === 'amount') score += 2
        if (score > 0 && score > (best?.score ?? 0)) best = { score, value: v }
      } else walk(child, full)
    }
  }
  walk(json, '')
  return (best as { score: number; value: number } | null)?.value ?? null
}

function parseNumber(raw: string): number | null {
  let s = raw.trim().replace(/^[ .,]+|[ .,]+$/g, '')
  if (s.includes(',') && s.includes('.')) {
    s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  } else s = s.replace(',', '.')
  const n = Number(s)
  return s !== '' && isFinite(n) ? n : null
}

/** Pretty JSON or plain text, at most ~600 characters. */
function readable(text: string): string {
  let result = text
  try { result = JSON.stringify(JSON.parse(text), null, 2) } catch { /* text */ }
  return result.length > 600 ? result.slice(0, 600) + ' …' : result
}
