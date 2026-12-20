import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { randomUUID } from 'node:crypto'
import type { ToolCall } from './types'

// A tiny MCP server on 127.0.0.1 so Claude Code / Codex can use Piko's own tools (ToolBridge.swift).
// Every chat turn gets its own secret URL. JSON-RPC over HTTP POST with plain JSON answers.

export interface BridgeTool { name: string; description: string; schema: Record<string, unknown> }
interface Session { tools: BridgeTool[]; run: (call: ToolCall) => Promise<{ text: string; isError: boolean }> }

const sessions = new Map<string, Session>()
let server: Server | null = null
let port = 0

async function ensureListening(): Promise<number> {
  if (server && port) return port
  server = createServer((req, res) => {
    const parts = (req.url ?? '/').split('?')[0].split('/').filter(Boolean)
    const session = parts.length === 2 && parts[0] === 'mcp' ? sessions.get(parts[1]) : undefined
    if (!session) { res.writeHead(404).end(); return }
    if (req.method === 'DELETE') { res.writeHead(200).end(); return }
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST, DELETE' }).end(); return }
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      void (async () => {
        let json: unknown
        try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch {
          send(res, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return
        }
        if (Array.isArray(json)) {
          const answers = (await Promise.all(json.map((m) => answer(m as Record<string, unknown>, session)))).filter(Boolean)
          if (answers.length) send(res, answers); else res.writeHead(202).end()
          return
        }
        const a = await answer(json as Record<string, unknown>, session)
        if (a) send(res, a); else res.writeHead(202).end()
      })()
    })
  })
  server.keepAliveTimeout = 7_200_000
  server.requestTimeout = 0
  server.headersTimeout = 60_000
  server.timeout = 0
  await new Promise<void>((resolve, reject) => { server!.once('error', reject); server!.listen(0, '127.0.0.1', () => resolve()) })
  port = (server.address() as AddressInfo).port
  return port
}

function send(res: import('node:http').ServerResponse, value: unknown): void {
  const body = JSON.stringify(value)
  res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }).end(body)
}

async function answer(m: Record<string, unknown>, s: Session): Promise<Record<string, unknown> | null> {
  // Notifications and responses carry no id and need no answer.
  if (m.id === undefined || m.id === null || typeof m.method !== 'string') return null
  const id = m.id
  const params = (m.params ?? {}) as Record<string, unknown>
  const result = (v: unknown): Record<string, unknown> => ({ jsonrpc: '2.0', id, result: v })
  switch (m.method) {
    case 'initialize':
      return result({ protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'piko', version: '1.0' } })
    case 'ping': return result({})
    case 'tools/list': return result({ tools: s.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema })) })
    case 'tools/call': {
      const name = String(params.name ?? '')
      if (!s.tools.some((t) => t.name === name)) return result({ content: [{ type: 'text', text: `Unbekanntes Werkzeug ${name}` }], isError: true })
      const r = await s.run({ id: randomUUID(), name, argumentsJSON: JSON.stringify(params.arguments ?? {}) })
      return result({ content: [{ type: 'text', text: r.text }], isError: r.isError })
    }
    default: return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${m.method}` } }
  }
}

/** Opens a session; returns the URL and a `--mcp-config` JSON for Claude Code. */
export async function openBridge(tools: BridgeTool[], run: Session['run']): Promise<{ url: string; config: string; token: string }> {
  const p = await ensureListening()
  const token = randomUUID() + randomUUID()
  sessions.set(token, { tools, run })
  const url = `http://127.0.0.1:${p}/mcp/${token}`
  return { url, token, config: JSON.stringify({ mcpServers: { piko: { type: 'http', url } } }) }
}

export const closeBridge = (token: string): void => { sessions.delete(token) }
