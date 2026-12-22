// What other modules may call from the runtime (scheduler, phone inbox, TikTok pipeline …). Owner: module A.
// Keep these signatures; A implements them.
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import { newChat, newMessage } from '@shared/models'
import { apiModelID, modelFor, providerFor, subscriptionPrefix } from '@shared/catalog'
import { agents, chats } from '../db'
import { getSecret } from '../secrets'
import * as anthropic from './clients/anthropic'
import * as openai from './clients/openai'
import * as claudeCode from './clients/claudeCode'
import { isRoute, needsSummary, prepare, respond, condense } from './engine'
import { dbStore } from './store'
import * as S from './state'
import { Cancelled, errorText, type StreamEvent, type Turn } from './types'
import { subscriptionUsable } from './team'

export interface PromptRun {
  agentId: string
  prompt: string
  /** Chat to use; with only `chatTitle`, the newest chat of that title or a new one. Neither = a new chat. */
  chatId?: string
  chatTitle?: string
  /** Tools allowed without asking the user (automations run unattended; default false = ask in the chat). */
  unattended?: boolean
  signal?: AbortSignal
}

/** Sends `prompt` as a user message and runs the agent to its answer, like typing it into the chat. */
export async function runPrompt(r: PromptRun): Promise<{ chatId: string; text: string; failed: boolean }> {
  const agent = agents.get(r.agentId)
  if (!agent) throw new Error('Den Agenten gibt es nicht mehr.')
  let chat = r.chatId ? chats.get(r.chatId) : null
  if (!chat && r.chatTitle) chat = chats.list(agent.id).find((c) => c.title === r.chatTitle) ?? null
  if (!chat) chat = chats.put(newChat({ agentId: agent.id, ...(r.chatTitle ? { title: r.chatTitle } : {}) }))
  const chatId = chat.id
  if (S.isBusy(agent.id)) return { chatId, text: `${agent.name} ist gerade beschäftigt.`, failed: true }

  // An automation's chat grows with every run: condense it before it gets expensive.
  if (needsSummary(chat, agent)) {
    const route = prepare(agent, '')
    if (isRoute(route)) {
      const ctl = new AbortController()
      r.signal?.addEventListener('abort', () => ctl.abort(), { once: true })
      S.tasks.set(agent.id, ctl)
      S.setRunning(agent.id, true, chatId)
      S.setMood(agent.id, 'thinking')
      S.setStep(agent.id, 'Fasst den Chat zusammen')
      try { await condense(agent, chat, dbStore, route, ctl.signal) } catch { /* answer with the long chat */ } finally {
        S.tasks.delete(agent.id)
        S.setRunning(agent.id, false)
        S.setMood(agent.id, null)
      }
    }
  }
  if (r.signal?.aborted) return { chatId, text: 'Abgebrochen.', failed: true }

  const started = new Date().toISOString()
  dbStore.put(newMessage({ chatId, role: 'user', text: r.prompt, createdAt: started }))
  if (chat.title === 'Neuer Chat') chats.patch(chatId, { title: r.prompt.slice(0, 40) || 'Neuer Chat' })
  const task = respond(agent, chatId, { unattended: r.unattended, signal: r.signal })
  if (!task) return { chatId, text: S.errorOf(agent.id)?.message ?? `${agent.name} ist gerade beschäftigt.`, failed: true }
  const outcome = await task
  const error = S.errorOf(agent.id)
  if (outcome.cancelled) return { chatId, text: 'Abgebrochen.', failed: true }
  if (outcome.failure || error) return { chatId, text: error?.message ?? errorText(outcome.failure), failed: true }
  const answer = dbStore.messages(chatId).filter((m) => m.role === 'assistant' && m.createdAt >= started).map((m) => m.text).join('\n\n').trim()
  return { chatId, text: answer || outcome.text || 'Keine Antwort.', failed: false }
}

interface Way { kind: 'api' | 'abo' | 'openai'; model: string }

/** The ways to answer, in order: the Claude subscription first (if it has room), then the API keys. */
function waysFor(modelID?: string, prefer?: 'api' | 'abo'): Way[] {
  const id = modelID || 'claude-sonnet-5-6'
  const provider = modelFor(id) ? providerFor(id) : 'anthropic'
  const claudeID = apiModelID(id)
  const ways: Way[] = []
  if (provider === 'openai') {
    if (getSecret('openai')) ways.push({ kind: 'openai', model: id })
    // No OpenAI key: a Claude model of about the same size does it.
    const fallback = 'claude-sonnet-5-6'
    if (claudeCode.isInstalled()) ways.push({ kind: 'abo', model: subscriptionPrefix + fallback })
    if (getSecret('anthropic')) ways.push({ kind: 'api', model: fallback })
    return ways
  }
  const abo = (): void => { if (claudeCode.isInstalled()) ways.push({ kind: 'abo', model: subscriptionPrefix + claudeID }) }
  const api = (): void => { if (getSecret('anthropic')) ways.push({ kind: 'api', model: claudeID }) }
  if (prefer === 'api') { api(); abo() } else if (prefer === 'abo' || provider === 'claudeCode' || subscriptionUsable()) { abo(); api() } else { api(); abo() }
  if (getSecret('openai')) ways.push({ kind: 'openai', model: 'gpt-6.1-terra' })
  return ways
}

const helperDir = (): string => { const d = join(app.getPath('userData'), 'Helfer'); mkdirSync(d, { recursive: true }); return d }

/** One plain model call without a chat (helpers: titles, summaries, dictation cleanup, TikTok scripts). */
export async function complete(req: { system?: string; prompt: string; modelID?: string; maxTokens?: number; images?: string[]; signal?: AbortSignal; prefer?: 'api' | 'abo'; /** May search and read the web. */ web?: boolean }): Promise<string> {
  const web = req.web ?? false
  const ways = waysFor(req.modelID, req.prefer)
  if (!ways.length) throw new Error('Kein KI-Anbieter eingerichtet. Hinterlege in den Einstellungen einen API-Key oder melde Claude Code mit deinem Abo an.')
  const turns: Turn[] = [{ role: 'user', text: req.prompt, images: req.images ?? [] }]
  const system = req.system ?? ''
  let last: unknown = null
  for (const w of ways) {
    if (req.signal?.aborted) throw new Cancelled()
    try {
      let events: AsyncIterable<StreamEvent>
      if (w.kind === 'api') {
        events = anthropic.stream({ apiKey: getSecret('anthropic')!.trim(), model: w.model, system, messages: anthropic.messagesFrom(turns), effort: 'standard',
          tools: [], webSearch: web, container: null, signal: req.signal, maxTokens: req.maxTokens ?? 8000 })
      } else if (w.kind === 'openai') {
        events = openai.stream({ apiKey: getSecret('openai')!.trim(), model: w.model, system, input: openai.inputFrom(turns), effort: 'standard',
          tools: [], webSearch: web, signal: req.signal, maxTokens: req.maxTokens ?? 8000 })
      } else {
        // Claude Code reads attached pictures from their files.
        const dirs = [...new Set((req.images ?? []).map((p) => dirname(p)))]
        events = claudeCode.stream({ model: w.model, system, turns, agentName: 'Piko', effort: 'standard', workspace: helperDir(), webSearch: web, webOnly: web && !req.images?.length,
          mcpConfig: null, servers: [], coding: null, extraDirs: dirs, signal: req.signal })
      }
      let text = ''
      for await (const e of events) if (e.type === 'text') text += e.text
      if (text.trim()) return text
      last = new Error('Das Modell hat nichts geantwortet.')
    } catch (e) {
      if (req.signal?.aborted || e instanceof Cancelled) throw new Cancelled()
      last = e
    }
  }
  throw last instanceof Error ? last : new Error(errorText(last))
}
