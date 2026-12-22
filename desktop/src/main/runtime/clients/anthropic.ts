import type { Effort } from '@shared/models'
import { effortApiValue } from '@shared/models'
import { APIError, emptyEnd, type StreamEvent, type Turn, type TurnEnd } from '../types'
import { encodedImage, openStream, sseData } from './http'

// Messages API client with SSE streaming (AnthropicClient.swift).

export const endpoint = 'https://api.anthropic.com/v1/messages'
export const apiVersion = '2026-10-21'
const fallbackBeta = 'server-side-fallback-2026-07-01'
/** Models that take the server-side refusal fallback. */
const fallbackModels = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-6', 'claude-sonnet-5-5'])
/** Older models without the effort setting or the newer web search tool. */
const legacyModels = new Set(['claude-haiku-4-5'])

export interface ToolDef { name: string; description: string; schema: Record<string, unknown> }

export function messagesFrom(turns: Turn[]): Record<string, unknown>[] {
  return turns.map((t) => {
    if (!t.images.length) return { role: t.role, content: t.text }
    const content: Record<string, unknown>[] = t.images.map(encodedImage).filter((x) => x !== null)
      .map((img) => ({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.base64 } }))
    if (t.text) content.push({ type: 'text', text: t.text })
    return { role: t.role, content }
  })
}

export function friendlyMessage(status: number | null, type: string | undefined, detail = ''): string {
  if (/credit balance/i.test(detail)) return 'Dein Anthropic-Guthaben ist aufgebraucht. Lade es in der Anthropic-Console unter „Plans & Billing“ auf, dann klappt es.'
  if (status === 401 || type === 'authentication_error') return 'Dein Anthropic-Key wurde abgelehnt. Prüfe ihn in den Einstellungen.'
  if (status === 403 || type === 'permission_error') return `Dein Key hat keinen Zugriff darauf. ${detail}`
  if (status === 429 || type === 'rate_limit_error') return 'Gerade zu viele Anfragen. Warte kurz und versuch es nochmal.'
  if (status === 529 || type === 'overloaded_error') return 'Claude ist gerade überlastet. Versuch es gleich nochmal.'
  if (status === 400 || type === 'invalid_request_error') return `Anthropic hat die Anfrage abgelehnt: ${detail}`
  const code = status !== null ? `Fehler ${status}` : 'Fehler'
  return detail ? `${code}: ${detail}` : `${code} bei Anthropic.`
}

export interface AnthropicRequest {
  apiKey: string; model: string; system: string; messages: Record<string, unknown>[]; effort: Effort
  tools: ToolDef[]; webSearch: boolean; container: string | null; signal?: AbortSignal; maxTokens?: number
}

export async function* stream(r: AnthropicRequest): AsyncGenerator<StreamEvent> {
  const body: Record<string, unknown> = {
    model: r.model, max_tokens: r.maxTokens ?? 64_000, stream: true, messages: r.messages,
    // Auto-caching: the history is append-only, so later turns read the cached prefix.
    cache_control: { type: 'ephemeral' }
  }
  if (r.system) body.system = r.system
  const effort = effortApiValue(r.effort)
  if (effort && !legacyModels.has(r.model)) body.output_config = { effort }
  const tools: Record<string, unknown>[] = r.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema, strict: true }))
  if (r.webSearch) tools.push({ type: legacyModels.has(r.model) ? 'web_search_20250305' : 'web_search_20260318', name: 'web_search' })
  if (tools.length) body.tools = tools
  if (r.container) body.container = r.container
  const headers: Record<string, string> = { 'x-api-key': r.apiKey, 'anthropic-version': apiVersion }
  if (fallbackModels.has(r.model)) { body.fallbacks = 'default'; headers['anthropic-beta'] = fallbackBeta }

  const res = await openStream(endpoint, headers, body, {
    signal: r.signal, company: 'Anthropic', retryOn: [429, 500, 502, 503, 504, 529],
    errorOf: (status, json) => {
      const e = json?.error as { type?: string; message?: string } | undefined
      return friendlyMessage(status, e?.type, e?.message)
    }
  })

  const end: TurnEnd = emptyEnd()
  // Content blocks by index, rebuilt from the stream so they can be sent back unchanged.
  const blocks = new Map<number, Record<string, unknown>>()
  const partialJSON = new Map<number, string>()
  for await (const payload of sseData(res, r.signal)) {
    let o: Record<string, unknown>
    try { o = JSON.parse(payload) as Record<string, unknown> } catch { continue }
    const type = o.type as string | undefined
    switch (type) {
      case 'message_start': {
        const m = o.message as Record<string, unknown> | undefined
        const u = (m?.usage ?? {}) as Record<string, number>
        const c = (m?.container as { id?: string } | undefined)?.id
        if (c) end.container = c
        yield { type: 'started', model: (m?.model as string) ?? null, inputTokens: u.input_tokens ?? 0, cacheWriteTokens: u.cache_creation_input_tokens ?? 0, cacheReadTokens: u.cache_read_input_tokens ?? 0 }
        break
      }
      case 'content_block_start': {
        const index = o.index as number, block = o.content_block as Record<string, unknown> | undefined
        if (typeof index !== 'number' || !block) break
        blocks.set(index, { ...block })
        const bt = String(block.type ?? '')
        if (bt.includes('thinking')) yield { type: 'thinking' }
        if (bt === 'tool_use' || bt === 'server_tool_use') { partialJSON.set(index, ''); yield { type: 'toolActivity' } }
        break
      }
      case 'content_block_delta': {
        const index = o.index as number, d = o.delta as Record<string, unknown> | undefined
        const b = blocks.get(index)
        if (!d || !b) break
        switch (d.type) {
          case 'text_delta': { const t = String(d.text ?? ''); b.text = String(b.text ?? '') + t; yield { type: 'text', text: t }; break }
          case 'thinking_delta': b.thinking = String(b.thinking ?? '') + String(d.thinking ?? ''); break
          case 'signature_delta': b.signature = d.signature; break
          case 'input_json_delta': partialJSON.set(index, (partialJSON.get(index) ?? '') + String(d.partial_json ?? '')); break
          case 'citations_delta': if (d.citation) b.citations = [...((b.citations as unknown[]) ?? []), d.citation]; break
        }
        break
      }
      case 'content_block_stop': {
        const index = o.index as number
        const json = partialJSON.get(index)
        const b = blocks.get(index)
        if (json === undefined || !b) break
        let input: Record<string, unknown> | null = {}
        if (json) { try { input = JSON.parse(json) as Record<string, unknown> } catch { input = null } }
        b.input = input ?? {}
        // Invalid JSON is passed on as such, so the tool answers with an error the model can fix.
        if (b.type === 'tool_use') end.toolCalls.push({ id: String(b.id ?? ''), name: String(b.name ?? ''), argumentsJSON: input === null ? '{invalid' : (json || '{}') })
        break
      }
      case 'message_delta': {
        const d = o.delta as Record<string, unknown> | undefined
        if (typeof d?.stop_reason === 'string') end.stopReason = d.stop_reason
        const c = (d?.container as { id?: string } | undefined)?.id
        if (c) end.container = c
        const u = o.usage as Record<string, unknown> | undefined
        if (u) {
          if (typeof u.output_tokens === 'number') end.outputTokens = u.output_tokens
          if (typeof u.input_tokens === 'number') end.inputTokens = u.input_tokens
          const s = (u.server_tool_use as { web_search_requests?: number } | undefined)?.web_search_requests
          if (typeof s === 'number') end.webSearches = s
        }
        break
      }
      case 'message_stop':
        end.assistantItems = [...blocks.keys()].sort((a, b) => a - b).map((k) => blocks.get(k)!)
        yield { type: 'finished', end }
        break
      case 'error': {
        const e = o.error as { type?: string; message?: string } | undefined
        throw new APIError(friendlyMessage(null, e?.type, e?.message))
      }
    }
  }
}

/** A tiny non-streaming check whether a key works. Null when it does. */
export async function testKey(apiKey: string): Promise<string | null> {
  try {
    const res = await fetch(endpoint, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': apiVersion },
      body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 1, messages: [{ role: 'user', content: 'Hi' }] })
    })
    if (res.ok) return null
    const j = (await res.json().catch(() => null)) as { error?: { type?: string; message?: string } } | null
    return friendlyMessage(res.status, j?.error?.type, j?.error?.message)
  } catch (e) { return `Keine Verbindung zu Anthropic: ${(e as Error).message}` }
}
