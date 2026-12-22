import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Agent, Chat, Message } from '@shared/models'
import { isCoder, newAgent, newChat, newMessage, newFolder } from '@shared/models'
import type { RuntimeError } from '@shared/api/runtime'
import {
  type Provider, autoID, isCodexModel, contextWindowFor, modelDisplayName, modelFor, modelCost, providerFor, providerInfo, resolveModel,
  routeModel, subscriptionPrefix
} from '@shared/catalog'
import { agents, chats, folders, settings, teamAgents, teamFolders } from '../db'
import { broadcast } from '../ipc'
import { displayPath } from '../platform'
import { getSecret } from '../secrets'
import { schemaOf, toolNamed, toolsIn, type ToolGroup, type ToolSpec } from '../tools/registry'
import { workspaceOf } from '../library/workspace'
import { listSkills, resolveSkills, skillsOf } from '../library/skills'
import { activeConnectionsOf, connectionToolSummary, labelOf, mcpConfig, noteConnectionUse, recordConnection } from '../library/connections'
import { noteToolCall, tiktokHelperFor } from '../video/service'
import * as anthropic from './clients/anthropic'
import * as openai from './clients/openai'
import * as claudeCode from './clients/claudeCode'
import * as codex from './clients/codex'
import { closeBridge, openBridge } from './bridge'
import { blockReason, checkWarnings } from './budget'
import { internalSummary, orchestratorSpecsFor, schemaOfInternal, teamSpec, chainSpec, type InternalSpec } from './internal'
import { describeAgent, estimatedTokens, systemPrompt, turnsOf } from './prompt'
import { dbStore, type Store } from './store'
import { codingApproval, codingSummary, findFolders, kindOf, browserPrefix, browserReadOnly, permissionAnswer, permissionSpec, permissionToolName, readOnly, validProject } from './tools/coding'
import { locate, type RowContext } from './tools/gallery'
import { APIError, Cancelled, ToolError, argsOf, errorText, type StreamEvent, type ToolCall, type Turn, type TurnEnd } from './types'
import * as S from './state'
import { preferSubscription, runChain, runTeam } from './team'

// The agent loop (AgentRuntime.swift): prepare a route, stream the answer, run tools (asking where needed), loop.

export const maxToolRounds = 12
export const helperRounds = 24
export const coderRounds = 80
const roundLimit = (agent: Agent): number => (S.isHelper(agent.id) ? helperRounds : isCoder(agent) ? coderRounds : maxToolRounds)
const webSearchPriceUSD = 0.01
export const delegationChatTitle = 'Aufträge von Piko'

/** How one run is driven: whose chat it is (approvals show there), the stop signal, and whether to ask the user. */
export interface RunCtx { owner: string; signal: AbortSignal; unattended: boolean }

export interface Route {
  provider: Provider
  apiKey: string
  modelID: string
  auto: boolean
  /** A coding agent on an OpenAI model: runs through the Codex CLI (its own login), not the OpenAI API. */
  codex: boolean
}

export interface Outcome { text: string; failure: unknown; lastStop: string | null; wroteSomething: boolean; cancelled: boolean }

const rtError = (message: string, needsKey = false): RuntimeError => ({ message, needsKey })
const preferredDefault = (): string | null => settings.get<string | null>('defaultModelID', null)
const hasKey = (p: Provider): boolean => !!getSecret(providerInfo[p].secretAccount)?.trim()
/** Providers whose credit ran out in this session; Auto then uses another one. */
const exhausted = new Set<Provider>()
/** Coding agents the user let steer Chrome for their current task. */
const browserGranted = new Set<string>()

/** Saves a flag the user switched on with "Immer erlauben" (also on the in-memory agent of a running loop). */
function grant(agent: Agent, flag: keyof Agent): void {
  ;(agent as unknown as Record<string, unknown>)[flag] = true
  if (!S.isHelper(agent.id) && agents.get(agent.id)) agents.patch(agent.id, { [flag]: true } as Partial<Agent>)
}

// MARK: Route

/** Picks provider, key and model (Auto routes on the message) and checks the budget. */
export function prepare(agent: Agent, text: string): Route | RuntimeError {
  let modelID = resolveModel(agent.modelID, preferredDefault())
  let provider = providerFor(modelID)
  const auto = agent.modelID === autoID
  const where = 'diesem Computer'
  if (isCodexModel(modelID)) {
    if (!codex.isInstalled()) return rtError('Installiere Codex für den Chat über dein ChatGPT-Abo. Siehe Einstellungen → KI-Anbieter → Codex.', true)
    if (!codex.loginStatus().usesChatGPT) return rtError('Melde Codex mit deinem ChatGPT-Konto an. Siehe Einstellungen → KI-Anbieter → Codex.', true)
    if (isCoder(agent) && !existsSync(agent.projectPath)) return rtError(`Den Projektordner ${displayPath(agent.projectPath)} gibt es nicht mehr. Wähle ihn im Agenten-Editor neu.`)
    const reason = blockReason(agent)
    if (reason) return rtError(reason)
    return { provider: 'openai', apiKey: '', modelID, auto: false, codex: true }
  }
  if (isCoder(agent)) {
    if (auto) { modelID = 'abo:claude-opus-5-6'; provider = 'claudeCode' }
    else if (provider === 'anthropic') {
      const key = getSecret('anthropic')?.trim()
      if (!key) return rtError('Hinterlege zuerst deinen Anthropic-API-Key in den Einstellungen.', true)
      if (!claudeCode.isInstalled()) return rtError(`Coding-Agenten brauchen Claude Code auf ${where}. Mehr dazu in Einstellungen → KI-Anbieter → Claude (Abo).`, true)
      const r = blockReason(agent)
      if (r) return rtError(r)
      return { provider: 'claudeCode', apiKey: key, modelID, auto: false, codex: false }
    } else if (provider === 'openai') {
      const key = getSecret('openai')?.trim() ?? ''
      if (!existsSync(agent.projectPath)) return rtError(`Den Projektordner ${displayPath(agent.projectPath)} gibt es nicht mehr. Wähle ihn im Agent-Editor neu.`)
      const r = blockReason(agent)
      if (r) return rtError(r)
      if (codex.isInstalled() && (key || codex.loginStatus().loggedIn)) {
        return { provider: 'openai', apiKey: key, modelID, auto: false, codex: true }
      }
      if (key) {
        return { provider: 'openai', apiKey: key, modelID, auto: false, codex: false }
      }
      if (!codex.isInstalled()) return rtError(`Hinterlege deinen OpenAI-API-Key in den Einstellungen oder installiere Codex auf ${where}. Mehr dazu in Einstellungen → KI-Anbieter → Codex.`, true)
      return rtError('Hinterlege deinen OpenAI-API-Key in den Einstellungen oder melde Codex im Terminal mit „codex login“ an.', true)
    } else if (provider !== 'claudeCode') {
      return rtError(`${agent.name} arbeitet als Coding-Agent. Wähle im Agent-Editor ein Claude- oder OpenAI-Modell.`)
    }
    if (!existsSync(agent.projectPath)) return rtError(`Den Projektordner ${displayPath(agent.projectPath)} gibt es nicht mehr. Wähle ihn im Agent-Editor neu.`)
  } else if (auto) {
    // Prefer the default model's provider; another one if that has no key or its credit ran out.
    const usable = (p: Provider): boolean => !exhausted.has(p) && (providerInfo[p].usesAPIKey ? hasKey(p) : claudeCode.isInstalled())
    let preferred = provider
    if (!usable(preferred)) { const other = (['anthropic', 'openai', 'claudeCode'] as Provider[]).find(usable); if (other) preferred = other }
    modelID = routeModel(text, preferred, agent.isMain).id
    provider = preferred
  }
  let apiKey = ''
  if (providerInfo[provider].usesAPIKey) {
    const key = getSecret(providerInfo[provider].secretAccount)?.trim()
    if (!key) return rtError(`Hinterlege zuerst deinen ${providerInfo[provider].companyName}-API-Key in den Einstellungen.`, true)
    apiKey = key
  } else if (!claudeCode.isInstalled()) {
    return rtError(`Für „Claude (Abo)“ muss Claude Code auf ${where} installiert sein. Mehr dazu in Einstellungen → KI-Anbieter → Claude (Abo).`, true)
  }
  const r = blockReason(agent)
  if (r) return rtError(r)
  return { provider, apiKey, modelID, auto: auto && !isCoder(agent), codex: false }
}

export const isRoute = (r: Route | RuntimeError): r is Route => 'provider' in r

// MARK: Tools

interface ToolEntry { name: string; description: string; schema: Record<string, unknown>; spec: ToolSpec | null }
const fromSpec = (t: ToolSpec): ToolEntry => ({ name: t.name, description: t.description, schema: schemaOf(t), spec: t })
const fromInternal = (s: InternalSpec): ToolEntry => ({ name: s.name, description: s.description, schema: schemaOfInternal(s), spec: null })
const internalNames = new Set(['start_team', 'start_chain', ...['list_agents', 'ask_agent', 'ask_agents', 'list_skills', 'find_folder', 'create_folder', 'move_agent_to_folder', 'create_agent', 'give_skills']])

/** Piko's own tools for an agent (AgentRuntime.tools(for:), plus the coding agents' set and the connection tools). */
function toolsFor(agent: Agent, provider: Provider, viaCodex: boolean): ToolEntry[] {
  const viaCLI = provider === 'claudeCode' || viaCodex
  const coder = isCoder(agent) && viaCLI
  const hasSkills = agent.skills.length > 0
  const groups: ToolGroup[] = []
  const internal: InternalSpec[] = []
  const extra: ToolEntry[] = []
  if (S.isHelper(agent.id)) {
    // Team helpers only research and take notes: no team of their own, no system control, no gallery.
    groups.push('files', ...(hasSkills ? ['skills'] : []))
  } else if (coder) {
    if (!viaCodex) extra.push({ ...permissionSpec, spec: null })
    if (agent.macAssistant) groups.push('assistant')
    if (hasSkills) groups.push('skills')
    groups.push('gallery', 'voiceover')
    internal.push(teamSpec, chainSpec, ...orchestratorSpecsFor(agent))
  } else {
    groups.push('files')
    if (isCoder(agent)) groups.push('coding')
    if (workspaceOf(agent).shared) groups.push('files-shared')
    groups.push('video', 'voiceover')
    internal.push(teamSpec, chainSpec, ...orchestratorSpecsFor(agent))
    if (agent.macAssistant) groups.push('assistant')
    if (hasSkills) groups.push('skills')
    groups.push('gallery')
    if (agent.tiktokLead) groups.push('tiktok')
    if (agent.folderId && folders.get(agent.folderId)?.kind === 'shorts') groups.push('shorts')
  }
  // Outside connections (Higgsfield …) only reach Claude Code; with them come uploads, downloads and result cards.
  if (provider === 'claudeCode' && activeConnectionsOf(agent).length) groups.push('connections', 'cards')
  const registered = toolsIn(groups).map(fromSpec)
  const all = [...extra, ...registered, ...internal.map(fromInternal)]
  const seen = new Set<string>()
  return all.filter((t) => (seen.has(t.name) ? false : (seen.add(t.name), true)))
}

// MARK: Rows

export interface Row { m: Message; store: Store }
export const save = (r: Row): void => r.store.put(r.m)

function summaryOf(call: ToolCall): { icon: string; text: string } {
  if (internalNames.has(call.name)) return internalSummary(call)
  const spec = toolNamed(call.name)
  if (spec) { try { return spec.summary(argsOf(call) ?? {}) } catch { /* fall through */ } }
  return { icon: 'wrench', text: call.name }
}

function toolRow(call: ToolCall, chat: Chat, store: Store): Row {
  const s = summaryOf(call)
  const row: Row = { m: newMessage({ chatId: chat.id, role: 'tool', text: s.text, icon: s.icon }), store }
  save(row)
  return row
}

// MARK: Run

/** Runs the loop; with Auto, an empty credit balance switches once to the other provider. */
export async function run(agent: Agent, chat: Chat, store: Store, route: Route, ctx: RunCtx): Promise<{ outcome: Outcome; route: Route }> {
  let outcome = await loop(agent, chat, store, route, ctx)
  const failure = outcome.failure
  if (isCoder(agent) && chat.claudeSessionID && !outcome.wroteSomething && !outcome.cancelled && failure instanceof APIError
    && (route.codex ? codex.isMissingThread(failure.message) : /conversation found/i.test(failure.message))) {
    // Claude Code no longer has the session (deleted or another computer): start a new one with the chat as text.
    chat.claudeSessionID = ''
    store.patchChat(chat.id, { claudeSessionID: '' })
    outcome = await loop(agent, chat, store, route, ctx)
  }
  if (route.auto && !outcome.wroteSomething && outcome.failure instanceof APIError && outcome.failure.message.includes('Guthaben ist aufgebraucht')) {
    exhausted.add(route.provider)
    const turns = turnsOf(store.messages(chat.id))
    const other = prepare(agent, turns[turns.length - 1]?.text ?? '')
    if (isRoute(other) && other.provider !== route.provider) {
      route = other
      S.setMood(agent.id, 'thinking')
      outcome = await loop(agent, chat, store, route, ctx)
    }
  }
  if (!S.isHelper(agent.id)) checkWarnings(agent)
  return { outcome, route }
}

/** Mood, error or "fertig" after a run (AgentRuntime.finish). */
export function finish(agent: Agent, outcome: Outcome, provider: Provider): void {
  const id = agent.id
  if (outcome.failure && !outcome.cancelled) {
    const f = outcome.failure
    S.fail(id, rtError(errorText(f), f instanceof APIError && f.status === 401))
  } else if (outcome.lastStop === 'refusal' && !outcome.wroteSomething) {
    S.fail(id, rtError(`${providerInfo[provider].displayName} hat diese Anfrage aus Sicherheitsgründen abgelehnt. Formuliere sie anders oder wähle ein anderes Modell.`))
  } else if (outcome.lastStop === 'tool_use' && !outcome.cancelled) {
    S.fail(id, rtError(`${agent.name} hat nach ${roundLimit(agent)} Werkzeug-Runden aufgehört. Schreib „weiter“, wenn er fortfahren soll.`))
  } else if (outcome.cancelled) {
    S.setMood(id, null)
  } else {
    S.happy(id)
  }
}

async function loop(agent: Agent, chat: Chat, store: Store, route: Route, ctx: RunCtx): Promise<Outcome> {
  const agentId = agent.id
  const { provider, modelID, codex: viaCodex } = route
  const viaCLI = provider === 'claudeCode' || viaCodex
  const coder = isCoder(agent) && viaCLI
  const system = systemPrompt(agent, { viaClaudeCode: viaCLI, viaCodex, helper: S.isHelper(agentId) })
  const ws = workspaceOf(agent)
  const tools = toolsFor(agent, provider, viaCodex)
  const connections = provider === 'claudeCode' ? activeConnectionsOf(agent) : []
  const codexThread = codex.threadFromSession(chat.claudeSessionID)
  const claudeSession = !chat.claudeSessionID || codexThread !== null ? null : chat.claudeSessionID
  const coding: claudeCode.CodingSession | null = coder && !viaCodex ? {
    project: agent.projectPath, resume: claudeSession, newSessionID: crypto.randomUUID(), acceptEdits: agent.allowWrites,
    attachments: join(ws.root, 'Anhänge'), browser: agent.browserTesting
  } : null
  const outcome: Outcome = { text: '', failure: null, lastStop: null, wroteSomething: false, cancelled: false }

  try {
    let codexSession: codex.CodexSession | null = null
    if (coder && viaCodex) {
      // Codex can't ask about single commands: one OK for the whole run, its sandbox keeps it in the project.
      let canWrite = agent.allowWrites && agent.allowCommands
      if (!canWrite) {
        const d = await approve({
          title: `${agent.name} möchte mit Codex im Projekt arbeiten`,
          detail: `Codex ändert Dateien und führt Befehle aus, ohne einzeln zu fragen – nur in ${displayPath(agent.projectPath)} und im Piko-Ordner des Agenten. Ohne Erlaubnis liest er nur.`,
          preview: null, canAlwaysAllow: true
        }, agent, ctx)
        if (d === 'always') { grant(agent, 'allowWrites'); grant(agent, 'allowCommands') }
        canWrite = d !== 'deny'
      }
      codexSession = { project: agent.projectPath, resume: codexThread, canWrite, writableDirs: [ws.root] }
    }

    if (viaCodex && !codexSession) {
      // The chat's tool approvals go through Piko's MCP server.
      codexSession = { project: ws.root, resume: null, canWrite: false, writableDirs: [] }
    }

    // Assistants need the time of day ("in einer Stunde"); only the newest message carries it, so the cache stays warm.
    const turns: Turn[] = turnsOf(store.messages(chat.id))
    if (agent.macAssistant && turns.length && turns[turns.length - 1].role === 'user') {
      const last = turns[turns.length - 1]
      const now = new Date().toLocaleString('de-DE', { dateStyle: 'full', timeStyle: 'short' })
      turns[turns.length - 1] = { ...last, text: `${last.text}\n\n[Jetzt: ${now}, Zeitzone ${Intl.DateTimeFormat().resolvedOptions().timeZone}]` }
    }
    const transcript: Record<string, unknown>[] = provider === 'anthropic' ? anthropic.messagesFrom(turns) : openai.inputFrom(turns)
    let container: string | null = null
    const externalRows = new Map<string, { row: Row; name: string }>()
    const maxRounds = roundLimit(agent)

    rounds: for (let round = 0; round < maxRounds; round++) {
      let segment: Row | null = null
      let pending = ''
      let lastFlush = 0
      let lastPersist = 0
      let servedBy = modelID
      let input = 0, cacheWrite = 0, cacheRead = 0
      let end: TurnEnd | null = null

      const flush = (): void => {
        if (!pending) return
        const now = Date.now()
        if (!segment) {
          segment = { m: newMessage({ chatId: chat.id, role: 'assistant', text: '', modelID: servedBy, autoRouted: route.auto }), store }
          segment.m.text = pending
          save(segment)
          lastPersist = now
          S.setMood(agentId, 'writing')
        } else {
          segment.m.text += pending
          // The window follows the stream event; the database gets the text about once a second.
          if (store.scratch || now - lastPersist > 1000) { save(segment); lastPersist = now }
        }
        outcome.text += pending
        pending = ''
        lastFlush = now
        if (!store.scratch) broadcast('runtime.stream', { agentId, chatId: chat.id, messageId: segment.m.id, text: segment.m.text })
      }

      // Claude Code reaches Piko's own tools through a local MCP session for this turn.
      let bridge: { url: string; config: string; token: string } | null = null
      try {
        if (viaCLI) {
          bridge = await openBridge(tools.map((t) => ({ name: t.name, description: t.description, schema: t.schema })), async (call) => {
            if (call.name === permissionToolName) return answerPermission(call, agent, ctx)
            const row = toolRow(call, chat, store)
            S.setStep(agentId, row.m.text)
            noteToolCall(agentId, call.name)
            const r = await execute(call, row, agent, store, ctx)
            save(row)
            return { text: r.text, isError: r.isError }
          })
        }
        // Own folder and the folder's shared space exist before the model looks into them.
        try { ws.prepare() } catch { /* read-only place */ }

        let events: AsyncIterable<StreamEvent>
        const effort = agent.effort
        if (provider === 'anthropic') {
          events = anthropic.stream({ apiKey: route.apiKey, model: modelID, system, messages: transcript, effort, tools, webSearch: agent.webSearch, container, signal: ctx.signal })
        } else if (provider === 'openai') {
          events = codexSession
            ? codex.stream({ model: modelID, system, turns, agentName: agent.name, effort, coding: codexSession, webSearch: agent.webSearch, bridgeURL: bridge?.url ?? null, apiKey: route.apiKey || null, signal: ctx.signal })
            : openai.stream({ apiKey: route.apiKey, model: modelID, system, input: transcript, effort, tools, webSearch: agent.webSearch, signal: ctx.signal })
        } else {
          events = claudeCode.stream({
            model: modelID, system, turns, agentName: agent.name, effort, workspace: ws.root, webSearch: agent.webSearch,
            mcpConfig: mcpConfig(connections, bridge?.config ?? null), servers: ['piko', ...connections.map((c) => c.name)],
            coding, extraDirs: ws.sharedRoots, readDirs: skillsOf(agent).map((s) => s.folder),
            apiKey: route.apiKey || null, signal: ctx.signal
          })
        }

        for await (const e of events) {
          switch (e.type) {
            case 'started':
              if (e.model) servedBy = e.model
              input = e.inputTokens; cacheWrite = e.cacheWriteTokens; cacheRead = e.cacheReadTokens
              break
            case 'thinking':
              if (!segment) S.setMood(agentId, 'thinking')
              break
            case 'toolActivity':
              flush()
              // Claude Code's tool rows land between texts: a new answer bubble after them.
              if (viaCLI) segment = null
              S.setMood(agentId, 'tool')
              break
            case 'text':
              pending += e.text
              // Batch small deltas: ~25 updates per second, not one per token.
              if (!segment || Date.now() - lastFlush > 40) flush()
              break
            case 'finished':
              end = e.end
              break
            case 'session':
              if (coder) { chat.claudeSessionID = e.id; store.patchChat(chat.id, { claudeSessionID: e.id }) }
              break
            case 'connectionStatus':
              recordConnection(e.name, e.status, e.tools)
              break
            case 'connectionProblem': {
              const c = connections.find((x) => x.name === e.name)
              const label = c ? labelOf(c) : e.name
              S.setError(agentId, rtError(e.status === 'needs-auth' ? `${label} ist nicht angemeldet. Links unter „Verbindungen“ auf „Anmelden“ klicken.` : `${label} ist gerade nicht erreichbar.`))
              break
            }
            case 'externalTool': {
              flush()
              segment = null
              noteConnectionUse(e.name)
              const s = connectionToolSummary(e.name, e.input, connections) ?? codingSummary(e.name, e.input, agent.projectPath || null)
              const row: Row = { m: newMessage({ chatId: chat.id, role: 'tool', text: s.text, icon: s.icon, detail: s.detail }), store }
              save(row)
              externalRows.set(e.id, { row, name: e.name })
              S.setStep(agentId, row.m.text)
              noteToolCall(agentId, e.name)
              S.setMood(agentId, 'tool')
              break
            }
            case 'toolResult': {
              const ext = externalRows.get(e.id)
              if (!ext) break
              const { row } = ext
              const text = e.output.trim()
              noteToolCall(agentId, ext.name, text)
              if (e.isError && text.includes('abgelehnt')) { row.m.text += ' – abgelehnt'; row.m.icon = 'circle-x' }
              else if (e.isError) { row.m.icon = 'triangle-alert'; row.m.detail += (row.m.detail ? '\n\n' : '') + text.slice(0, 3000) }
              else if (['terminal', 'network', 'message-square-warning', 'braces'].includes(row.m.icon) && text) {
                row.m.detail += '\n\n' + (text.length > 3000 ? '…' + text.slice(-3000) : text)
              }
              save(row)
              break
            }
          }
        }
      } catch (err) {
        outcome.failure = err
      } finally {
        if (bridge) closeBridge(bridge.token)
      }
      flush()
      const seg = segment as Row | null
      if (seg) { outcome.wroteSomething = true; outcome.text += '\n\n' }

      const cancelled = ctx.signal.aborted
      const finished = end as TurnEnd | null
      const output = finished?.outputTokens ?? (cancelled ? Math.floor((seg?.m.text.length ?? 0) / 4) : 0)
      if (finished?.inputTokens != null) input = finished.inputTokens
      // Claude (Abo) is paid by the subscription; Codex with a ChatGPT login (without an explicit API key) by the plan.
      const pricing = viaCodex ? (!route.apiKey && codex.loginStatus().usesChatGPT ? undefined : modelFor(modelID))
        : provider === 'claudeCode' ? modelFor(modelID) : (modelFor(servedBy) ?? modelFor(modelID))
      const cost = (pricing ? modelCost(pricing, { inputTokens: input, outputTokens: output, cacheWriteTokens: cacheWrite, cacheReadTokens: cacheRead }) : 0)
        + (finished?.webSearches ?? 0) * webSearchPriceUSD
      let costHolder: Row | null = seg
      if (seg) {
        if (finished?.stopReason === 'max_tokens') seg.m.text += '\n\n– Antwort wurde wegen der Längengrenze abgeschnitten. –'
        if (cancelled) seg.m.text += ' …'
        seg.m.modelID = servedBy
        seg.m.inputTokens = input + cacheWrite + cacheRead
        seg.m.outputTokens = output
        seg.m.contextTokens = input + cacheWrite + cacheRead + output
        seg.m.costUSD = cost
        save(seg)
      }

      if (cancelled) outcome.cancelled = true
      if (!finished || outcome.failure || cancelled) break rounds
      outcome.lastStop = finished.stopReason
      // 5.6 models: the answer did not fit a tool's schema and was cut off. Nothing in it may run.
      if (finished.stopReason === 'schema_enforcement_failed') {
        outcome.failure = new APIError('Claude hat die Antwort mitten in einem Werkzeug-Aufruf abgebrochen. Schick deine Nachricht einfach nochmal.')
        break rounds
      }
      container = finished.container ?? container
      if (provider === 'anthropic') transcript.push({ role: 'assistant', content: finished.assistantItems })
      else transcript.push(...finished.assistantItems)
      if (finished.stopReason === 'pause_turn') continue rounds
      if (finished.stopReason !== 'tool_use' || !finished.toolCalls.length) break rounds

      const results: Record<string, unknown>[] = []
      for (const call of finished.toolCalls) {
        if (ctx.signal.aborted) { outcome.cancelled = true; break rounds }
        const row = toolRow(call, chat, store)
        S.setStep(agentId, row.m.text)
        if (!costHolder) {
          // A round without text still costs tokens; book them on its first tool row.
          row.m.costUSD = cost
          row.m.modelID = servedBy
          row.m.contextTokens = input + cacheWrite + cacheRead + output
          costHolder = row
        }
        noteToolCall(agentId, call.name)
        const r = await execute(call, row, agent, store, ctx)
        save(row)
        if (provider === 'anthropic') results.push({ type: 'tool_result', tool_use_id: call.id, content: r.text, is_error: r.isError })
        else results.push({ type: 'function_call_output', call_id: call.id, output: r.isError ? `Fehler: ${r.text}` : r.text })
      }
      if (provider === 'anthropic') transcript.push({ role: 'user', content: results })
      else transcript.push(...results)
      // A long tool loop can run past the limit: stop before paying for the next round.
      const reason = blockReason(agent)
      if (reason) { outcome.failure = new APIError(reason); break rounds }
      S.setMood(agentId, 'thinking')
    }
  } catch (err) {
    outcome.failure = err
  } finally {
    browserGranted.delete(agentId)
  }
  if (ctx.signal.aborted) outcome.cancelled = true
  outcome.text = outcome.text.trim()
  return outcome
}

// MARK: Executing tools

/** Approvals in the owner's chat; unattended runs (automations) go ahead without asking. */
function approve(req: S.ApprovalRequest, actor: Agent, ctx: RunCtx): Promise<'allow' | 'always' | 'deny'> {
  if (ctx.unattended) return Promise.resolve('allow')
  return S.askApproval(req, actor, ctx.owner, ctx.signal)
}

const denied = (row: Row): void => { row.m.text += ' – abgelehnt'; row.m.icon = 'circle-x' }
const failed = (row: Row): void => { row.m.text += ' – nicht geklappt'; row.m.icon = 'triangle-alert' }

/** Runs one tool call; changing tools first ask the user unless the agent may always do it. */
async function execute(call: ToolCall, row: Row, agent: Agent, store: Store, ctx: RunCtx): Promise<{ text: string; isError: boolean }> {
  const agentId = agent.id
  S.setMood(agentId, 'tool')
  const ok = (text: string): { text: string; isError: boolean } => ({ text, isError: false })
  const bad = (text: string): { text: string; isError: boolean } => ({ text, isError: true })

  if (call.name === 'start_team' || call.name === 'start_chain') {
    try {
      return ok(call.name === 'start_team' ? await runTeam(call, row, agent, ctx) : await runChain(call, row, agent, ctx))
    } catch (e) {
      if (e instanceof Cancelled || ctx.signal.aborted) { row.m.text += ' – abgebrochen'; return bad('Abgebrochen.') }
      if (!row.m.text.endsWith('nicht geklappt')) failed(row)
      return bad(errorText(e))
    }
  }

  if (internalNames.has(call.name)) {
    try { return ok(await orchestrate(call, row, agent, ctx)) } catch (e) {
      if (e instanceof Cancelled || ctx.signal.aborted) { row.m.text += ' – abgebrochen'; return bad('Abgebrochen.') }
      row.m.text += ' – nicht geklappt'
      return bad(errorText(e))
    }
  }

  const spec = toolNamed(call.name)
  if (!spec) { failed(row); return bad(`Unbekanntes Werkzeug: ${call.name}`) }
  const args = argsOf(call)
  if (!args) { failed(row); return bad('Die Argumente waren kein gültiges JSON.') }

  const flag = spec.alwaysFlag
  const allowedAlways = flag ? agent[flag] === true : false
  if (!allowedAlways && spec.approval) {
    let card: ReturnType<NonNullable<ToolSpec['approval']>> = null
    try { card = spec.approval(args, agent) } catch { card = null }
    if (card) {
      const d = await approve({ title: card.title, detail: card.detail, preview: card.preview ?? null, canAlwaysAllow: !!flag }, agent, ctx)
      if (d === 'deny') {
        denied(row)
        return bad(call.name === 'make_voiceover'
          ? 'Der Nutzer hat die Aufnahme abgelehnt. Frag nach, was er anders möchte (z. B. andere Stimme oder kürzerer Text).'
          : 'Der Nutzer hat das abgelehnt. Frag nach, was er stattdessen möchte.')
      }
      if (d === 'always' && flag) grant(agent, flag)
      S.setMood(agentId, 'tool')
    }
  }

  const title = row.m.text
  const rc: RowContext = {
    agent, chatId: row.m.chatId, workspace: workspaceOf(agent).root, signal: ctx.signal,
    progress: (detail) => { S.setStep(agentId, detail); if (call.name === 'upload_file') { row.m.detail = detail; save(row) } },
    attach: (paths) => { row.m.images = [...paths]; save(row) },
    setDetail: (d) => { row.m.detail = d; save(row) },
    addCost: (usd) => { row.m.costUSD += usd; save(row) },
    setRowText: (t) => { row.m.text = t; save(row) },
    setIcon: (i) => { row.m.icon = i; save(row) }
  }
  try {
    const text = await spec.run(args, rc)
    S.setStep(agentId, null)
    noteToolCall(agentId, call.name, text)
    if (call.name === 'make_voiceover') attachRecordings(text, agent, row)
    if (row.m.text !== title && !row.m.text.startsWith(title)) row.m.text = title
    return ok(text)
  } catch (e) {
    S.setStep(agentId, null)
    if (ctx.signal.aborted) { row.m.text += ' – abgebrochen'; return bad('Abgebrochen.') }
    failed(row)
    return bad(errorText(e))
  }
}

/** Voiceovers report their files as "- path – 12.3 s"; they show as voice notes under the row. */
function attachRecordings(report: string, agent: Agent, row: Row): void {
  const files: string[] = []
  for (const line of report.split('\n')) {
    const m = /^- (.+) – [\d.,]+ s$/.exec(line.trim())
    if (!m) continue
    const f = locate(m[1].replace(/^~\/Piko\/[^/]+\//, ''), agent) ?? locate(m[1], agent)
    if (f) files.push(f)
  }
  if (files.length) { row.m.images = files; save(row) }
}

// MARK: Coding agents

/** Claude Code's permission prompt: reading is fine, file edits and commands ask unless "Immer erlauben" is on. */
async function answerPermission(call: ToolCall, agent: Agent, ctx: RunCtx): Promise<{ text: string; isError: boolean }> {
  const a = argsOf(call) ?? {}
  const tool = String(a.tool_name ?? '?')
  const input = (a.input && typeof a.input === 'object' ? a.input : {}) as Record<string, unknown>
  const kind = kindOf(tool)
  if (kind === 'browser' && !agent.browserTesting) return { text: permissionAnswer(false, input), isError: false }
  const browserOK = kind === 'browser' && (agent.allowBrowser || browserGranted.has(agent.id) || browserReadOnly.has(tool.slice(browserPrefix.length)))
  if (readOnly.has(tool) || browserOK || (kind === 'file' && agent.allowWrites) || (kind === 'command' && agent.allowCommands)) {
    return { text: permissionAnswer(true, input), isError: false }
  }
  const card = codingApproval(tool, input, agent.name, agent.projectPath || null)
  const d = await approve({ ...card, canAlwaysAllow: kind !== 'other' }, agent, ctx)
  if (d === 'always') {
    if (kind === 'file') grant(agent, 'allowWrites')
    if (kind === 'command') grant(agent, 'allowCommands')
    if (kind === 'browser') grant(agent, 'allowBrowser')
  }
  if (d === 'allow' && kind === 'browser') browserGranted.add(agent.id)
  return { text: permissionAnswer(d !== 'deny', input), isError: false }
}

// MARK: Piko as conductor (Orchestrator)

function findAgent(name: string, list: Agent[]): Agent | null {
  const n = name.trim().toLowerCase()
  return list.find((a) => a.name.toLowerCase() === n) ?? (n ? list.find((a) => a.name.toLowerCase().includes(n)) : undefined) ?? null
}

/** The sidebar folder with this name (case ignored), created at the end of the list if there is none. */
function folderNamed(name: string): { folder: ReturnType<typeof folders.list>[number]; isNew: boolean } {
  const all = teamFolders()
  const existing = all.find((f) => f.name.toLowerCase() === name.toLowerCase())
  if (existing) return { folder: existing, isNew: false }
  const folder = folders.put(newFolder({ name, sortIndex: Math.max(0, ...all.map((f) => f.sortIndex)) + 1 }))
  return { folder, isNew: true }
}

const palette = ['#5AA9FF', '#9B7BFF', '#FF6FB5', '#4FD1A5', '#FFB547', '#FF7A6B', '#7CE38B', '#B48CFF']
const faces = ['classic', 'round', 'dots']

async function orchestrate(call: ToolCall, row: Row, agent: Agent, ctx: RunCtx): Promise<string> {
  const a = argsOf(call)
  if (!a) throw new ToolError('Die Argumente waren kein gültiges JSON.')
  if (!orchestratorSpecsFor(agent).some((s) => s.name === call.name)) {
    throw new ToolError('Das darfst du nicht. Der Nutzer kann es im Agenten-Editor unter „Darf Agenten anlegen“ erlauben.')
  }
  const everyone = teamAgents(agent)
  // Not the main agent, and not yourself: nobody briefs or asks themselves.
  const others = everyone.filter((x) => !x.isMain && x.id !== agent.id)
  const str = (k: string): string => String(a[k] ?? '').trim()
  const notFound = (name: string, list: Agent[]): ToolError => {
    const names = list.map((x) => x.name).join(', ')
    return new ToolError(`Keinen Agenten „${name}“ gefunden. Vorhanden: ${names || 'keine'}.`)
  }

  switch (call.name) {
    case 'list_agents':
      return others.length ? others.map(describeAgent).join('\n') : 'Es gibt noch keine weiteren Agenten.'

    case 'ask_agent': {
      const task = str('task')
      if (!task) throw new ToolError('Leerer Auftrag.')
      const target = findAgent(str('agent'), others)
      if (!target) throw notFound(str('agent'), others)
      row.m.icon = `orb:${target.colorHex}`
      save(row)
      return delegate(task, target, agent, ctx)
    }

    case 'ask_agents': {
      const entries = ((Array.isArray(a.tasks) ? a.tasks : []) as Record<string, unknown>[])
        .map((e) => ({ name: String(e?.agent ?? '').trim(), task: String(e?.task ?? '').trim() })).filter((e) => e.task)
      if (!entries.length) throw new ToolError('Keine Aufträge.')
      const jobs: { target: Agent; task: string }[] = []
      for (const e of entries) {
        const target = findAgent(e.name, others)
        if (!target) throw notFound(e.name, others)
        if (jobs.some((j) => j.target.id === target.id)) throw new ToolError(`${target.name} steht zweimal in der Liste. Fasse seine Aufträge zu einem zusammen.`)
        jobs.push({ target, task: e.task })
      }
      row.m.icon = `orb:${jobs[0].target.colorHex}`
      save(row)
      // All helpers start at once; each answer (or its problem) comes back in the order asked.
      const answers = await Promise.all(jobs.map(async (j) => {
        try { return await delegate(j.task, j.target, agent, ctx) } catch (e) {
          if (e instanceof Cancelled) return `${j.target.name}: abgebrochen.`
          return `${j.target.name}: ${errorText(e)}`
        }
      }))
      if (ctx.signal.aborted) throw new Cancelled()
      return answers.join('\n\n---\n\n')
    }

    case 'list_skills': {
      const skills = listSkills()
      if (!skills.length) return 'In Pikos Bibliothek sind noch keine Skills. Der Nutzer kann welche unter „Skills“ hinzufügen.'
      return skills.map((s) => `- ${s.name}: ${s.description}`).join('\n')
    }

    case 'find_folder': {
      const q = str('name')
      const hits = findFolders(q)
      return hits.length ? hits.join('\n') : `Keinen Ordner mit „${q}“ im Namen gefunden. Frag den Nutzer nach dem Pfad.`
    }

    case 'create_folder': {
      const name = str('name')
      if (!name) throw new ToolError('Der Ordner braucht einen Namen.')
      const { folder, isNew } = folderNamed(name)
      return isNew ? `Ordner „${folder.name}“ ist in der Seitenleiste angelegt. Sein Wissen erreichst du unter „Ordner/${folder.name}/Wissen/“. Agenten kommen mit create_agent (folder) oder move_agent_to_folder hinein.`
        : `Den Ordner „${folder.name}“ gibt es schon.`
    }

    case 'move_agent_to_folder': {
      const target = findAgent(str('agent'), everyone)
      if (!target) throw notFound(str('agent'), everyone)
      const folderName = str('folder')
      if (!folderName) { agents.patch(target.id, { folderId: null }); return `${target.name} ist jetzt in keinem Ordner.` }
      const { folder } = folderNamed(folderName)
      agents.patch(target.id, { folderId: folder.id })
      return `${target.name} ist jetzt im Ordner „${folder.name}“.`
    }

    case 'create_agent': {
      const name = str('name'), role = str('role'), instructions = str('instructions')
      let model = typeof a.model === 'string' ? a.model : autoID
      if (model !== autoID && !modelFor(model)) model = autoID
      // The Claude subscription comes first: a Claude API model becomes its Abo variant when that works.
      model = preferSubscription(model)
      const { skills, missing } = resolveSkills(Array.isArray(a.skills) ? (a.skills as unknown[]).map(String) : [])
      if (!name || !role) throw new ToolError('Name und Rolle werden gebraucht.')
      const rawProject = str('project_path')
      let project = ''
      if (rawProject) {
        const valid = validProject(rawProject)
        if (!valid) throw new ToolError(`„${rawProject}“ ist kein Ordner in deinem Benutzerordner. Such ihn mit find_folder.`)
        project = valid
        // Coding agents run through Claude Code: the Abo variant of a Claude model.
        if (providerFor(model) === 'anthropic' && modelFor(subscriptionPrefix + model)) model = subscriptionPrefix + model
        else if (!isCodexModel(model) && (model === autoID || providerFor(model) !== 'claudeCode')) model = 'abo:claude-opus-5-6'
      }
      let helperNote = ''
      // A TikTok project's helpers start with the AI chosen in its setup; the video helper is a coding agent.
      const pick = tiktokHelperFor(agent, str('purpose'))
      if (pick) {
        const valid = pick.projectPath ? validProject(pick.projectPath) : null
        if (valid) { project = valid; if (pick.model) model = pick.model }
        else if (!project && pick.model) model = pick.model
        helperNote = pick.note
      }
      if (everyone.some((x) => x.name.toLowerCase() === name.toLowerCase())) throw new ToolError(`Einen Agenten „${name}“ gibt es schon.`)
      const projectLine = project ? `\nProjekt: ${displayPath(project)}\n(arbeitet dort wie Claude Code; Änderungen und Befehle gibst du frei)` : ''
      const skillLine = skills.length ? '\nSkills: ' + skills.map((s) => s.name).join(', ') : ''
      const leads = a.can_create_agents === true
      const leadLine = leads ? '\nDarf Agenten anlegen und Skills vergeben' : ''
      // A conductor's new agents land in its own folder unless it names another.
      let folderName = str('folder')
      if (!folderName && !agent.isMain && agent.folderId) folderName = folders.get(agent.folderId)?.name ?? ''
      const folderLine = folderName ? `\nOrdner: ${folderName}` : ''
      const briefing = [instructions, helperNote].filter(Boolean).join('\n\n')
      const preview = `Rolle: ${role}\nModell: ${modelDisplayName(model)}` + projectLine + folderLine + skillLine + leadLine + (briefing ? `\n\n${briefing}` : '')
      const d = await approve({ title: `${agent.name} möchte den Agenten „${name}“ anlegen`, detail: 'Neuer Agent', preview, canAlwaysAllow: false }, agent, ctx)
      if (d === 'deny') { denied(row); save(row); return 'Der Nutzer möchte diesen Agenten nicht. Frag nach, was er stattdessen möchte.' }
      const used = new Set(agents.list().map((x) => x.colorHex))
      const created = newAgent({
        name, role, systemPrompt: briefing, modelID: model,
        colorHex: palette.find((c) => !used.has(c)) ?? palette[Math.floor(Math.random() * palette.length)],
        sortIndex: Math.max(0, ...others.map((x) => x.sortIndex)) + 1,
        face: faces[Math.floor(Math.random() * faces.length)], projectPath: project, skills: skills.map((s) => s.id), canCreateAgents: leads,
        folderId: folderName ? folderNamed(folderName).folder.id : null
      })
      agents.put(created)
      row.m.icon = `orb:${created.colorHex}`
      save(row)
      const skillNote = missing.length ? ` Diese Skills gibt es nicht: ${missing.join(', ')}.` : ''
      return `Agent „${name}“ ist angelegt (${describeAgent(created)}). Du kannst ihm jetzt mit ask_agent Aufträge geben.` + skillNote
    }

    case 'give_skills': {
      const name = str('agent')
      const target = name.toLowerCase() === agent.name.toLowerCase() ? agent : findAgent(name, everyone)
      if (!target) throw notFound(name, everyone)
      const { skills, missing } = resolveSkills(Array.isArray(a.skills) ? (a.skills as unknown[]).map(String) : [])
      const fresh = skills.filter((s) => !target.skills.includes(s.id))
      const note = missing.length ? ` Diese Skills gibt es nicht: ${missing.join(', ')}.` : ''
      if (!fresh.length) return `${target.name} hat diese Skills schon – nichts zu tun.` + (missing.length ? note + ' Schau mit list_skills nach.' : '')
      const d = await approve({
        title: `${agent.name} möchte ${target.id === agent.id ? 'sich selbst' : target.name} Skills geben`, detail: 'Skills anschalten',
        preview: fresh.map((s) => `• ${s.name}` + (s.description ? ` – ${s.description}` : '')).join('\n'), canAlwaysAllow: false
      }, agent, ctx)
      if (d === 'deny') { denied(row); save(row); return 'Der Nutzer möchte das nicht. Frag nach, was er stattdessen möchte.' }
      const ids = [...target.skills, ...fresh.map((s) => s.id)]
      target.skills = ids
      agents.patch(target.id, { skills: ids })
      const own = target.id === agent.id ? ' Sie stehen dir ab der nächsten Nachricht zur Verfügung.' : ''
      return `${target.name} hat jetzt zusätzlich: ${fresh.map((s) => s.name).join(', ')}.${own}` + note
    }
    default:
      throw new ToolError(`Unbekanntes Werkzeug: ${call.name}`)
  }
}

function fly(from: Agent, to: Agent, returning: boolean): void {
  broadcast('runtime.handoff', { id: crypto.randomUUID(), from: from.id, to: to.id, colorHex: from.colorHex, face: from.face, returning, duration: 0.9 })
}

/** The chat with this title (newest first), or a new one. */
export function chatTitled(agentId: string, title: string): Chat {
  return chats.list(agentId).find((c) => c.title === title) ?? chats.put(newChat({ agentId, title }))
}

/** Runs another agent on a task in its "Aufträge von Piko" chat and returns what it answered. */
export async function delegate(task: string, target: Agent, from: Agent, ctx: RunCtx, opts: { chatTitle?: string; plain?: boolean } = {}): Promise<string> {
  if (S.isBusy(target.id)) throw new ToolError(`${target.name} ist gerade mit etwas anderem beschäftigt. Versuch es später.`)
  if (target.status === 'paused') throw new ToolError(`${target.name} ist pausiert. Der Nutzer kann ihn in der Agentenliste fortsetzen.`)
  const route = prepare(target, task)
  if (!isRoute(route)) throw new ToolError(route.message)
  const chat = chatTitled(target.id, opts.chatTitle ?? delegationChatTitle)

  S.delegatedBy.set(target.id, ctx.owner)
  S.setRunning(target.id, true, chat.id)
  S.setError(target.id, null)
  fly(from, target, false)
  try {
    if (needsSummary(chat, target)) {
      // The task chat grows without the user looking: condense it before it gets expensive.
      S.setStep(from.id, `${target.name} fasst den Auftrags-Chat zusammen`)
      try { await condense(target, chat, dbStore, route, ctx.signal) } catch { /* answer anyway */ }
    }
    dbStore.put(newMessage({ chatId: chat.id, role: 'user', text: `**Auftrag von ${from.name}:** ${task}` }))
    S.setMood(target.id, 'thinking')
    const { outcome, route: used } = await run(target, chat, dbStore, route, ctx)
    finish(target, outcome, used.provider)
    S.setMood(from.id, 'tool')
    if (outcome.cancelled) throw new Cancelled()
    if (outcome.failure) throw new ToolError(`${target.name} konnte nicht antworten: ${errorText(outcome.failure)}`)
    if (opts.plain) return outcome.text
    return outcome.text ? `Antwort von ${target.name}:\n\n${outcome.text}` : `${target.name} hat nichts geantwortet.`
  } finally {
    if (!ctx.signal.aborted) fly(target, from, true)
    S.delegatedBy.delete(target.id)
    S.setRunning(target.id, false)
  }
}

// MARK: Summaries

/** From this context fill on, Piko offers a summary (and does it on its own for automations and tasks). */
export const summaryThreshold = 0.8
/** …or from this many tokens: every answer resends the whole chat. */
export const summaryTokenThreshold = 150_000
const summaryInstruction = `[Anweisung von Piko, nicht vom Nutzer] Dieser Chat wird zu lang. Fasse das bisherige Gespräch so zusammen, dass du es danach allein mit dieser Zusammenfassung nahtlos fortsetzen kannst. Benutze keine Werkzeuge und antworte nur mit der Zusammenfassung.
Halte fest: worum es geht und was der Nutzer will; getroffene Entscheidungen und Vorlieben; wichtige Fakten, Zahlen, Namen, Pfade und Links; was du schon erledigt hast (z. B. angelegte Erinnerungen, gespeicherte Dateien) und was noch offen ist; die letzte Frage oder Bitte des Nutzers, falls unbeantwortet.
Schreib knapp in Stichpunkten, auf Deutsch, ohne Einleitung.`

/** Coding agents keep their context in Claude Code, which condenses it on its own. */
export const canSummarize = (messages: Message[], agent: Agent): boolean => !isCoder(agent) && turnsOf(messages).length >= 3
export const contextFraction = (messages: Message[], agent: Agent): number =>
  Math.min(1, estimatedTokens(messages) / contextWindowFor(agent.modelID, preferredDefault()))
export function needsSummary(chat: Chat, agent: Agent, store: Store = dbStore): boolean {
  const ms = store.messages(chat.id)
  return canSummarize(ms, agent) && (contextFraction(ms, agent) >= summaryThreshold || estimatedTokens(ms) >= summaryTokenThreshold)
}

/** One model call without tool rounds; stores the summary as a system message with its cost. */
export async function condense(agent: Agent, chat: Chat, store: Store, route: Route, signal: AbortSignal): Promise<void> {
  const all = store.messages(chat.id)
  const turns = turnsOf(all)
  // Same model and system prompt as the last answer, so the provider can reuse the cached history.
  let modelID = route.modelID
  const lastModel = [...all].reverse().find((m) => m.role === 'assistant')?.modelID
  if (route.auto && lastModel && providerFor(lastModel) === route.provider) modelID = lastModel
  const provider = route.provider
  const system = systemPrompt(agent, { viaClaudeCode: provider === 'claudeCode' })
  const tools = provider === 'claudeCode' ? [] : toolsFor(agent, provider, false)
  const last = turns[turns.length - 1]
  if (last && last.role === 'user') turns[turns.length - 1] = { ...last, text: last.text + '\n\n' + summaryInstruction }
  else turns.push({ role: 'user', text: summaryInstruction, images: [] })
  const ws = workspaceOf(agent)
  const events: AsyncIterable<StreamEvent> = route.codex
    ? codex.stream({ model: modelID, system, turns, agentName: agent.name, effort: agent.effort,
      coding: { project: ws.root, resume: null, canWrite: false, writableDirs: [] }, webSearch: false, bridgeURL: null, apiKey: route.apiKey || null, signal })
    : provider === 'anthropic'
    ? anthropic.stream({ apiKey: route.apiKey, model: modelID, system, messages: anthropic.messagesFrom(turns), effort: agent.effort, tools, webSearch: agent.webSearch, container: null, signal })
    : provider === 'openai'
      ? openai.stream({ apiKey: route.apiKey, model: modelID, system, input: openai.inputFrom(turns), effort: agent.effort, tools, webSearch: agent.webSearch, signal })
      : claudeCode.stream({ model: modelID, system, turns, agentName: agent.name, effort: agent.effort, workspace: ws.root, webSearch: false, mcpConfig: null, servers: [], coding: null, signal })
  let text = '', servedBy = modelID, input = 0, cacheWrite = 0, cacheRead = 0
  let end: TurnEnd | null = null
  for await (const e of events) {
    if (signal.aborted) throw new Cancelled()
    if (e.type === 'started') { if (e.model) servedBy = e.model; input = e.inputTokens; cacheWrite = e.cacheWriteTokens; cacheRead = e.cacheReadTokens }
    else if (e.type === 'text') text += e.text
    else if (e.type === 'finished') end = e.end
  }
  if (signal.aborted) throw new Cancelled()
  const summary = text.trim()
  if (!summary) throw new Error('Das Modell hat keine Zusammenfassung geliefert.')
  const fin = end as TurnEnd | null
  if (fin?.inputTokens != null) input = fin.inputTokens
  const output = fin?.outputTokens ?? Math.floor(summary.length / 4)
  const pricing = route.codex && !route.apiKey && codex.loginStatus().usesChatGPT ? undefined
    : provider === 'claudeCode' ? modelFor(modelID) : (modelFor(servedBy) ?? modelFor(modelID))
  store.put(newMessage({
    chatId: chat.id, role: 'system', text: summary, modelID: servedBy, inputTokens: input + cacheWrite + cacheRead, outputTokens: output,
    costUSD: pricing ? modelCost(pricing, { inputTokens: input, outputTokens: output, cacheWriteTokens: cacheWrite, cacheReadTokens: cacheRead }) : 0,
    // Rough size of the fresh context: system prompt plus the summary (the next answer reports the real value).
    contextTokens: Math.floor((system.length + summary.length) / 4)
  }))
}

// MARK: Entry points

/** Answers the latest user message of a chat. Resolves when the run is over (null = it could not start). */
export function respond(agent: Agent, chatId: string, opts: { unattended?: boolean; signal?: AbortSignal; speak?: boolean } = {}): Promise<Outcome> | null {
  const id = agent.id
  if (S.isBusy(id)) return null
  const chat = dbStore.chat(chatId)
  if (!chat) return null
  S.setError(id, null)
  const turns = turnsOf(dbStore.messages(chatId))
  const last = turns[turns.length - 1]
  if (!last || last.role !== 'user') return null
  const route = prepare(agent, last.text)
  if (!isRoute(route)) { S.fail(id, route); return null }
  const controller = new AbortController()
  opts.signal?.addEventListener('abort', () => controller.abort(), { once: true })
  S.tasks.set(id, controller)
  S.setRunning(id, true, chatId)
  S.setMood(id, 'thinking')
  const ctx: RunCtx = { owner: id, signal: controller.signal, unattended: !!opts.unattended }
  return (async () => {
    let result: Outcome
    try {
      const { outcome, route: used } = await run(agent, chat, dbStore, route, ctx)
      result = outcome
      finish(agent, outcome, used.provider)
    } catch (e) {
      result = { text: '', failure: e, lastStop: null, wroteSomething: false, cancelled: controller.signal.aborted }
      if (!result.cancelled) S.fail(id, rtError(errorText(e)))
    } finally {
      S.tasks.delete(id)
      S.setVideoJob(id, null)
      S.setRunning(id, false)
    }
    if (opts.speak !== false && !opts.unattended && agent.speakReplies && !result.failure && !result.cancelled && result.text) speakAnswer(agent, chatId)
    return result
  })()
}

function speakAnswer(agent: Agent, chatId: string): void {
  const last = dbStore.messages(chatId).filter((m) => m.role !== 'tool').at(-1)
  if (!last || last.role !== 'assistant' || !last.text.trim()) return
  void import('../voice/service').then((v) => v.speak(last.text, agent.voiceID, { rate: agent.speechRate || undefined }))
    .catch((e) => console.warn('[runtime] Vorlesen ging nicht:', errorText(e)))
}

/** Condenses a chat into one summary message, like an answer (busy, stoppable). */
export function summarize(agent: Agent, chatId: string): Promise<boolean> | null {
  const id = agent.id
  const chat = dbStore.chat(chatId)
  if (!chat || S.isBusy(id) || !canSummarize(dbStore.messages(chatId), agent)) return null
  S.setError(id, null)
  const route = prepare(agent, '')
  if (!isRoute(route)) { S.fail(id, route); return null }
  const controller = new AbortController()
  S.tasks.set(id, controller)
  S.setRunning(id, true, chatId)
  S.setMood(id, 'thinking')
  S.setStep(id, 'Fasst den Chat zusammen')
  return (async () => {
    try {
      await condense(agent, chat, dbStore, route, controller.signal)
      S.setMood(id, null)
      return true
    } catch (e) {
      if (e instanceof Cancelled || controller.signal.aborted) S.setMood(id, null)
      else S.fail(id, rtError(`Zusammenfassen hat nicht geklappt: ${errorText(e)}`))
      return false
    } finally {
      S.tasks.delete(id)
      S.setRunning(id, false)
    }
  })()
}

/** Stops the agent (or the run it works for), denying open approvals. */
export function stop(agentId: string): void {
  const owner = S.delegatedBy.get(agentId) ?? agentId
  S.denyAll(owner)
  S.decidePlan(owner, 'cancel')
  S.tasks.get(owner)?.abort()
}

/** A task from code on behalf of `lead` (TikTok pipeline): like ask_agent, approvals in the lead's chat. */
export async function assign(task: string, target: Agent, lead: Agent, opts: { chatTitle?: string; unattended?: boolean; signal?: AbortSignal }): Promise<string> {
  const controller = new AbortController()
  opts.signal?.addEventListener('abort', () => controller.abort(), { once: true })
  S.setMood(lead.id, 'tool')
  try { return await delegate(task, target, lead, { owner: lead.id, signal: controller.signal, unattended: !!opts.unattended }, { chatTitle: opts.chatTitle, plain: true }) }
  finally { S.setMood(lead.id, null) }
}

