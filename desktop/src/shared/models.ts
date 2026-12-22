// Piko's stored data. Mirrors the SwiftData models of the Mac app (Piko/Models/Models.swift) field by field,
// so behaviour and later imports stay 1:1. Dates are ISO strings, ids are UUIDs.

export type AgentStatus = 'ready' | 'paused'
export type Effort = 'standard' | 'low' | 'medium' | 'high'
export type MessageRole = 'user' | 'assistant' | 'tool' | 'system'
export type ScheduleKind = 'daily' | 'weekly' | 'interval'

export const effortLabel: Record<Effort, string> = { standard: 'Standard', low: 'Niedrig', medium: 'Mittel', high: 'Hoch' }
/** Value for `output_config.effort` (Claude) / `reasoning.effort` (OpenAI). null = model default. */
export const effortApiValue = (e: Effort): string | null => (e === 'standard' ? null : e)

export interface AgentFolder {
  id: string
  name: string
  sortIndex: number
  /** Folder name under ~/Piko/Ordner (gemeinsam)/ for the shared knowledge. */
  workspaceFolder: string
  /** "" = ordinary folder, "tiktok" = a TikTok project, "shorts" = a channel profile (only shown under "Video-Shorts"). */
  kind: string
}

export interface Agent {
  id: string
  name: string
  role: string
  systemPrompt: string
  colorHex: string
  /** OrbFace raw value. */
  face: string
  /** Folder name under ~/Piko. */
  workspaceFolder: string
  allowWrites: boolean
  webSearch: boolean
  speakReplies: boolean
  /** Personal assistant tools (Mac: reminders, calendar, apps, Shortcuts, AppleScript; Windows: apps, PowerShell). */
  macAssistant: boolean
  /** "Immer erlauben" for system control (AppleScript / Shortcuts / PowerShell). */
  allowMacControl: boolean
  /** "<engine>:<voice>"; empty = default voice from settings. */
  voiceID: string
  /** 0 = speed from settings. */
  speechRate: number
  /** AgentTrait raw values. */
  traits: string[]
  /** Skill folder names. */
  skills: string[]
  /** Coding agent: absolute project path; empty = normal agent. */
  projectPath: string
  allowCommands: boolean
  browserTesting: boolean
  allowBrowser: boolean
  /** MCP servers, one per line: "name https://…" or "name command line". Only with Claude (Abo). */
  connectionsRaw: string
  allowUploads: boolean
  allowVoiceovers: boolean
  voiceStudio: boolean
  canCreateAgents: boolean
  tiktokLead: boolean
  modelID: string
  effort: Effort
  status: AgentStatus
  isMain: boolean
  sortIndex: number
  monthlyBudgetUSD: number
  createdAt: string
  folderId: string | null
}

export interface Chat {
  id: string
  agentId: string
  title: string
  createdAt: string
  updatedAt: string
  /** Coding agents: the Claude Code session this chat continues. */
  claudeSessionID: string
}

export interface Message {
  id: string
  chatId: string
  role: MessageRole
  text: string
  createdAt: string
  modelID: string | null
  inputTokens: number
  outputTokens: number
  costUSD: number
  contextTokens: number
  /** Icon name (lucide) for tool rows. */
  icon: string
  /** Tool rows: details to unfold. */
  detail: string
  /** Attached pictures, absolute paths. */
  images: string[]
  autoRouted: boolean
}

export interface Schedule {
  id: string
  agentId: string | null
  title: string
  prompt: string
  kind: ScheduleKind
  hour: number
  minute: number
  /** 1 = Sunday … 7 = Saturday. */
  weekday: number
  intervalMinutes: number
  isEnabled: boolean
  notify: boolean
  nextRunAt: string | null
  lastRunAt: string | null
  lastResult: string
  lastFailed: boolean
  createdAt: string
}

export const uuid = (): string => crypto.randomUUID()
const now = (): string => new Date().toISOString()

export function newAgent(p: Partial<Agent> & Pick<Agent, 'name' | 'role' | 'colorHex' | 'modelID'>): Agent {
  return {
    id: uuid(), systemPrompt: '', face: 'classic', workspaceFolder: '', allowWrites: false, webSearch: false,
    speakReplies: false, macAssistant: false, allowMacControl: false, voiceID: '', speechRate: 0, traits: [], skills: [],
    projectPath: '', allowCommands: false, browserTesting: true, allowBrowser: false, connectionsRaw: '',
    allowUploads: false, allowVoiceovers: false, voiceStudio: false, canCreateAgents: false, tiktokLead: false,
    effort: 'standard', status: 'ready', isMain: false, sortIndex: 0, monthlyBudgetUSD: 5, createdAt: now(), folderId: null,
    ...p
  }
}

export function newFolder(p: Partial<AgentFolder> & Pick<AgentFolder, 'name'>): AgentFolder {
  return { id: uuid(), sortIndex: 0, workspaceFolder: '', kind: '', ...p }
}

export function newChat(p: Pick<Chat, 'agentId'> & Partial<Chat>): Chat {
  const t = now()
  return { id: uuid(), title: 'Neuer Chat', createdAt: t, updatedAt: t, claudeSessionID: '', ...p }
}

export function newMessage(p: Pick<Message, 'chatId' | 'role' | 'text'> & Partial<Message>): Message {
  return {
    id: uuid(), createdAt: now(), modelID: null, inputTokens: 0, outputTokens: 0, costUSD: 0, contextTokens: 0,
    icon: '', detail: '', images: [], autoRouted: false, ...p
  }
}

export function newSchedule(p: Pick<Schedule, 'title' | 'prompt'> & Partial<Schedule>): Schedule {
  return {
    id: uuid(), agentId: null, kind: 'daily', hour: 8, minute: 0, weekday: 2, intervalMinutes: 60, isEnabled: true,
    notify: true, nextRunAt: null, lastRunAt: null, lastResult: '', lastFailed: false, createdAt: now(), ...p
  }
}

/** The next run strictly after `from` (Schedule.nextRun in Swift). */
export function nextRun(s: Schedule, from: Date = new Date()): Date {
  if (s.kind === 'interval') return new Date(from.getTime() + Math.max(s.intervalMinutes, 5) * 60_000)
  const d = new Date(from)
  d.setSeconds(0, 0)
  d.setHours(s.hour, s.minute)
  if (s.kind === 'daily') {
    if (d <= from) d.setDate(d.getDate() + 1)
    return d
  }
  const targetDow = (s.weekday - 1) % 7 // JS: 0 = Sunday
  let add = (targetDow - d.getDay() + 7) % 7
  if (add === 0 && d <= from) add = 7
  d.setDate(d.getDate() + add)
  return d
}

export const isCoder = (a: Agent): boolean => a.projectPath !== ''
