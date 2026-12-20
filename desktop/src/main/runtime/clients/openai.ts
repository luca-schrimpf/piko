import type { Effort } from '@shared/models'
import { effortApiValue } from '@shared/models'
import { APIError, emptyEnd, type StreamEvent, type Turn } from '../types'
import type { ToolDef } from './anthropic'
import { encodedImage, openStream, sseData } from './http'

// OpenAI Responses API client (OpenAIClient.swift). Emits the same events as the Anthropic client.

const endpoint = 'https://api.openai.com/v1/responses'

export function inputFrom(turns: Turn[]): Record<string, unknown>[] {
  return turns.map((t) => {
    if (!t.images.length || t.role !== 'user') return { role: t.role, content: t.text }
    const content: Record<string, unknown>[] = t.images.map(encodedImage).filter((x) => x !== null)
      .map((img) => ({ type: 'input_image', image_url: `data:${img.mediaType};base64,${img.base64}` }))
    if (t.text) content.push({ type: 'input_text', text: t.text })
    return { role: t.role, content }
  })
}

const isQuota = (code?: string, detail = ''): boolean => code === 'insufficient_quota' || code === 'credit_balance_exhausted' || /quota/i.test(detail)

export function friendlyMessage(status: number | null, code: string | undefined, detail = ''): string {
  if (isQuota(code, detail)) return 'Dein OpenAI-Guthaben ist aufgebraucht. Lade es auf platform.openai.com unter „Billing“ auf, dann klappt es.'
  if (status === 401) return 'Dein OpenAI-Key wurde abgelehnt. Prüfe ihn in den Einstellungen.'
  if (status === 403) return `OpenAI erlaubt diese Anfrage nicht. ${detail}`
  if (status === 404 || code === 'model_not_found') return `Dein OpenAI-Konto hat keinen Zugriff auf dieses Modell. ${detail}`
  if (status === 429) return 'Gerade zu viele Anfragen an OpenAI. Warte kurz und versuch es nochmal.'
  if (status === 503 || code === 'server_is_overloaded') return 'OpenAI ist gerade überlastet. Versuch es gleich nochmal.'
  if (status === 400) return `OpenAI hat die Anfrage abgelehnt: ${detail}`
  const prefix = status !== null ? `Fehler ${status}` : 'Fehler'
  return detail ? `${prefix}: ${detail}` : `${prefix} bei OpenAI.`
}

export interface OpenAIRequest {
  apiKey: string; model: string; system: string; input: Record<string, unknown>[]; effort: Effort
  tools: ToolDef[]; webSearch: boolean; signal?: AbortSignal; maxTokens?: number
}

export async function* stream(r: OpenAIRequest): AsyncGenerator<StreamEvent> {
  const body: Record<string, unknown> = {
    model: r.model, stream: true,
    // Stateless: Piko keeps the history; reasoning items then carry encrypted content to send back.
    store: false, max_output_tokens: r.maxTokens ?? 64_000, input: r.input
  }
  if (r.system) body.instructions = r.system
  const effort = effortApiValue(r.effort)
  if (effort) body.reasoning = { effort }
  const tools: Record<string, unknown>[] = r.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.schema, strict: true }))
  if (r.webSearch) tools.push({ type: 'web_search' })
  if (tools.length) body.tools = tools

  const errOf = (json: Record<string, unknown> | null): { code?: string; message?: string } => (json?.error ?? {}) as { code?: string; message?: string }
  const res = await openStream(endpoint, { Authorization: `Bearer ${r.apiKey}` }, body, {
    signal: r.signal, company: 'OpenAI', retryOn: [429, 500, 502, 503],
    retryable: (_s, json) => !isQuota(errOf(json).code),
    errorOf: (status, json) => friendlyMessage(status, errOf(json).code, errOf(json).message)
  })

  let announcedThinking = false
  for await (const payload of sseData(res, r.signal)) {
    if (payload === '[DONE]') continue
    let o: Record<string, unknown>
    try { o = JSON.parse(payload) as Record<string, unknown> } catch { continue }
    const type = String(o.type ?? '')
    const response = o.response as Record<string, unknown> | undefined
    if (type === 'response.output_text.delta') { if (typeof o.delta === 'string') yield { type: 'text', text: o.delta }; continue }
    if (type.startsWith('response.reasoning') && !announcedThinking) { announcedThinking = true; yield { type: 'thinking' }; continue }
    if (type === 'response.output_item.added') {
      const it = String((o.item as { type?: string } | undefined)?.type ?? '')
      if (it === 'function_call' || it === 'web_search_call') yield { type: 'toolActivity' }
      continue
    }
    if (type === 'response.completed' || type === 'response.incomplete') {
      const usage = (response?.usage ?? {}) as Record<string, unknown>
      const input = Number(usage.input_tokens ?? 0)
      const cached = Number((usage.input_tokens_details as { cached_tokens?: number } | undefined)?.cached_tokens ?? 0)
      // OpenAI counts cached tokens inside input_tokens; split them like Anthropic does.
      yield { type: 'started', model: (response?.model as string) ?? null, inputTokens: Math.max(0, input - cached), cacheWriteTokens: 0, cacheReadTokens: cached }
      let reason: string | null = 'end_turn'
      if (type === 'response.incomplete') {
        const why = (response?.incomplete_details as { reason?: string } | undefined)?.reason ?? null
        reason = why === 'max_output_tokens' ? 'max_tokens' : why === 'content_filter' ? 'refusal' : why
      }
      const items = (response?.output ?? []) as Record<string, unknown>[]
      const end = { ...emptyEnd(reason), outputTokens: Number(usage.output_tokens ?? 0), assistantItems: items }
      for (const item of items) {
        if (item.type === 'function_call') end.toolCalls.push({ id: String(item.call_id ?? ''), name: String(item.name ?? ''), argumentsJSON: String(item.arguments ?? '{}') })
        else if (item.type === 'web_search_call') end.webSearches++
      }
      if (reason === 'end_turn' && end.toolCalls.length) end.stopReason = 'tool_use'
      yield { type: 'finished', end }
      continue
    }
    if (type === 'response.failed') {
      const e = (response?.error ?? {}) as { code?: string; message?: string }
      throw new APIError(friendlyMessage(null, e.code, e.message))
    }
    if (type === 'error') {
      const nested = (o.error ?? {}) as { code?: string; message?: string }
      throw new APIError(friendlyMessage(null, (o.code as string) ?? nested.code, (o.message as string) ?? nested.message))
    }
  }
}

export async function testKey(apiKey: string): Promise<string | null> {
  try {
    const res = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${apiKey}` } })
    if (res.ok) return null
    const j = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null
    return friendlyMessage(res.status, j?.error?.code, j?.error?.message)
  } catch (e) { return `Keine Verbindung zu OpenAI: ${(e as Error).message}` }
}
