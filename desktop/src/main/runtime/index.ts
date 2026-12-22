import { app, nativeImage } from 'electron'
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { Agent } from '@shared/models'
import { isCoder, newChat, newMessage } from '@shared/models'
import type { ClaudeCLIStatus, CodexCLIStatus, ContextInfo } from '@shared/api/runtime'
import { contextWindowFor, providerFor, resolveModel } from '@shared/catalog'
import { agents, chats, settings, teamAgents } from '../db'
import { handle } from '../ipc'
import { getSecret, setSecret } from '../secrets'
import { registerTools } from '../tools/registry'
import { workspaceOf } from '../library/workspace'
import { activeConnectionsOf, HIGGSFIELD } from '../library/connections'
import * as anthropic from './clients/anthropic'
import * as openai from './clients/openai'
import * as claudeCode from './clients/claudeCode'
import * as codex from './clients/codex'
import { assistantTools } from './tools/assistant'
import { fileTools, sharedFileTools, codingCommandTools } from './tools/files'
import { cardTools, galleryTools, isImage } from './tools/gallery'
import { canSummarize, needsSummary, respond, stop, summarize } from './engine'
import { estimatedTokens } from './prompt'
import { dbStore } from './store'
import * as S from './state'
import { setRefreshing, usage } from './usage'
import { errorText } from './types'

// Module "runtime" (see desktop/SWARM.md): the agent loop, approvals, teams, providers. Called once at start.

const need = (id: string): Agent => {
  const a = agents.get(id)
  if (!a) throw new Error('Den Agenten gibt es nicht mehr.')
  return a
}

/** Longest side after scaling down; enough for screenshots with small text (ImageAttachments.swift). */
const maxSide = 2000
/** Stay well under the providers' 5 MB per-image limit. */
const maxBytes = 3_500_000
const attachmentsFolder = (a: Agent): string => join(workspaceOf(a).root, 'Anhänge')

function stamp(): string {
  const d = new Date(), p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} um ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`
}

function freePath(folder: string, base: string, ext: string): string {
  const file = (b: string): string => join(folder, ext ? `${b}.${ext}` : b)
  let target = file(base), n = 2
  while (existsSync(target)) target = file(`${base} ${n++}`)
  return target
}

/** Scales a picture down if needed and saves it as PNG (JPEG when PNG gets too large); unknown formats are copied. */
function saveImage(agent: Agent, source: { buffer?: Buffer; path?: string }, name?: string): string {
  const folder = attachmentsFolder(agent)
  mkdirSync(folder, { recursive: true })
  const base = name ? basename(name, extname(name)) : `Bild ${stamp()}`
  let img = source.buffer ? nativeImage.createFromBuffer(source.buffer) : nativeImage.createFromPath(source.path ?? '')
  if (img.isEmpty()) {
    if (!source.path) throw new Error('Das Bild konnte nicht gelesen werden.')
    // e.g. HEIC on Windows: keep the file as it is.
    const target = freePath(folder, base, extname(source.path).slice(1) || 'png')
    copyFileSync(source.path, target)
    return target
  }
  const { width, height } = img.getSize()
  const scale = Math.min(1, maxSide / Math.max(width, height))
  if (scale < 1) img = img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' })
  let data = img.toPNG(), ext = 'png'
  if (data.length > maxBytes) { data = img.toJPEG(85); ext = 'jpg' }
  const target = freePath(folder, base, ext)
  writeFileSync(target, data)
  return target
}

function importFiles(agent: Agent, paths: string[]): { images: string[]; files: string[] } {
  const ws = workspaceOf(agent)
  ws.prepare()
  const images: string[] = [], files: string[] = []
  for (const p of paths) {
    try { if (!statSync(p).isFile()) continue } catch { continue }
    if (isImage(p) && extname(p).toLowerCase() !== '.pdf') { images.push(saveImage(agent, { path: p }, basename(p))); continue }
    // Other files go into the knowledge folder and are named in the message.
    const ext = extname(p).slice(1)
    const target = freePath(ws.knowledge, basename(p, extname(p)), ext)
    copyFileSync(p, target)
    files.push(ws.relative(target))
  }
  return { images, files }
}

function contextOf(agentId: string, chatId: string): ContextInfo {
  const agent = need(agentId)
  const ms = dbStore.messages(chatId)
  const tokens = estimatedTokens(ms)
  const window = contextWindowFor(agent.modelID, settings.get<string | null>('defaultModelID', null))
  const chat = chats.get(chatId)
  return { tokens, window, fraction: Math.min(1, tokens / window), canSummarize: canSummarize(ms, agent), needsSummary: chat ? needsSummary(chat, agent) : false }
}

async function claudeStatus(): Promise<ClaudeCLIStatus> {
  const path = claudeCode.claudePath()
  const hasToken = !!getSecret(claudeCode.tokenAccount)
  if (!path) return { installed: false, path: null, version: null, loggedIn: false, usesSubscription: false, detail: 'Claude Code nicht gefunden', hasToken }
  const [version, login] = await Promise.all([claudeCode.version(), claudeCode.loginStatus()])
  const detail = !login ? 'Status unbekannt'
    : login.usesSubscription ? (login.detail ? `Mit Abo angemeldet (${login.detail})` : 'Mit Abo angemeldet')
      : login.loggedIn ? 'Mit API-Key angemeldet, nicht mit Abo' : 'Nicht angemeldet'
  return { installed: true, path, version, loggedIn: !!login?.loggedIn, usesSubscription: !!login?.usesSubscription, detail, hasToken }
}

async function codexStatus(): Promise<CodexCLIStatus> {
  const path = codex.codexPath()
  if (!path) return { installed: false, path: null, version: null, loggedIn: false, usesChatGPT: false, detail: 'Codex nicht gefunden' }
  const s = codex.loginStatus()
  return { installed: true, path, version: await codex.version(), loggedIn: s.loggedIn, usesChatGPT: s.usesChatGPT,
    detail: s.usesChatGPT ? 'Mit ChatGPT angemeldet' : s.loggedIn ? 'Mit API-Key angemeldet' : 'Nicht angemeldet' }
}

/** Asks Claude Code for a one-word answer with the smallest model, just to get fresh limit values. */
let refreshing: Promise<void> | null = null
async function refreshUsage(): Promise<void> {
  if (refreshing) return refreshing
  refreshing = (async () => {
    setRefreshing(true)
    let problem: string | null = null
    try {
      const dir = join(workspaceBaseTemp(), 'Limits')
      mkdirSync(dir, { recursive: true })
      const events = claudeCode.stream({ model: 'claude-haiku-5-5', system: 'Antworte nur mit OK.', turns: [{ role: 'user', text: 'OK?', images: [] }],
        agentName: 'Piko', effort: 'low', workspace: dir, webSearch: false, mcpConfig: null, servers: [], coding: null })
      for await (const _ of events) { /* the rate-limit event updates the usage */ }
    } catch (e) { problem = errorText(e) }
    setRefreshing(false, problem)
  })()
  try { await refreshing } finally { refreshing = null }
}
const workspaceBaseTemp = (): string => join(app.getPath('userData'), 'Claude')

export function startRuntime(): void {
  registerTools([...fileTools, ...sharedFileTools, ...codingCommandTools, ...assistantTools, ...galleryTools, ...cardTools])

  handle('runtime.states', () => S.allStates())
  handle('runtime.send', (req) => {
    const agent = need(req.agentId)
    let chat = req.chatId ? chats.get(req.chatId) : null
    if (!chat) chat = chats.put(newChat({ agentId: agent.id }))
    if (S.isBusy(agent.id)) return { chatId: chat.id, started: false }
    const text = req.text.trim()
    const images = (req.images ?? []).filter((p) => existsSync(p))
    if (!text && !images.length) return { chatId: chat.id, started: false }
    dbStore.put(newMessage({ chatId: chat.id, role: 'user', text, images }))
    if (chat.title === 'Neuer Chat') chats.patch(chat.id, { title: text ? text.slice(0, 40) : 'Bild' })
    return { chatId: chat.id, started: respond(agent, chat.id) !== null }
  })
  handle('runtime.respond', (agentId, chatId) => respond(need(agentId), chatId) !== null)
  handle('runtime.stop', (agentId) => stop(agentId))
  handle('runtime.decide', (owner, d) => S.decide(owner, d))
  handle('runtime.decidePlan', (owner, d) => S.decidePlan(owner, d))
  handle('runtime.holdPlan', (owner, hold) => S.holdPlan(owner, hold))
  handle('runtime.clearError', (agentId) => S.setError(agentId, null))
  handle('runtime.summarize', async (agentId, chatId) => (await summarize(need(agentId), chatId)) ?? false)
  handle('runtime.context', (agentId, chatId) => contextOf(agentId, chatId))
  handle('runtime.saveAttachment', (agentId, data, ext) => {
    const agent = need(agentId)
    const buffer = Buffer.from(data)
    if (['png', 'jpg', 'jpeg'].includes(ext.toLowerCase())) return saveImage(agent, { buffer })
    const folder = attachmentsFolder(agent)
    mkdirSync(folder, { recursive: true })
    const target = freePath(folder, `Bild ${stamp()}`, ext.replace(/^\./, '') || 'png')
    writeFileSync(target, buffer)
    return target
  })
  handle('runtime.importAttachments', (agentId, paths) => importFiles(need(agentId), paths))
  handle('runtime.discardAttachment', (agentId, path) => {
    const folder = attachmentsFolder(need(agentId))
    if (path.startsWith(folder)) rmSync(path, { force: true })
  })
  handle('runtime.chatInfo', (agentId) => {
    const agent = need(agentId)
    const model = resolveModel(agent.modelID, settings.get<string | null>('defaultModelID', null))
    return {
      usesSubscription: providerFor(model) === 'claudeCode' || (isCoder(agent) && agent.modelID === 'auto'),
      hasVideoStudio: activeConnectionsOf(agent).some((c) => c.name === HIGGSFIELD.name),
      spentThisMonth: agents.spentThisMonth(agentId),
      claudeInstalled: claudeCode.isInstalled()
    }
  })
  handle('runtime.beginVideoJob', (agentId, job) => S.setVideoJob(agentId, { ...job, startedAt: new Date().toISOString(), stage: 'preparing', generationStartedAt: null }))
  handle('runtime.cancelVideoJob', (agentId) => S.setVideoJob(agentId, null))

  handle('runtime.subscriptionUsage', () => usage())
  handle('runtime.refreshUsage', async () => { await refreshUsage(); return usage() })
  handle('runtime.claudeStatus', () => claudeStatus())
  handle('runtime.saveClaudeToken', (raw) => {
    const token = raw.trim()
    if (!token) { setSecret(claudeCode.tokenAccount, null); return null }
    if (!token.startsWith('sk-ant-oat')) return 'Das sieht nicht nach einem Token aus „claude setup-token“ aus (beginnt mit sk-ant-oat).'
    setSecret(claudeCode.tokenAccount, token)
    return null
  })
  handle('runtime.codexStatus', () => codexStatus())
  handle('runtime.testKey', (provider, key) => (provider === 'anthropic' ? anthropic.testKey(key.trim()) : openai.testKey(key.trim())))
  handle('runtime.mentionable', (agentId) => teamAgents(agents.get(agentId) ?? undefined).filter((a) => a.id !== agentId && !a.isMain)
    .map((a) => ({ id: a.id, name: a.name, colorHex: a.colorHex, face: a.face, role: a.role })))
}
