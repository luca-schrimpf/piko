// Channels of the "runtime" module (agent A): answering in chats, approvals, teams, provider status.
// Mirrors the live state of AgentRuntime.swift. Messages themselves live in the database (db.messages.*);
// while an answer streams, `runtime.stream` carries the growing text so the chat doesn't re-query per token.
import type { Agent } from '../models'

/** Same values as OrbMood in components/Orb.tsx ('writing' and 'tool' as in Swift; 'working' = 'tool'). */
export type RuntimeMood = 'idle' | 'thinking' | 'writing' | 'tool' | 'working' | 'waiting' | 'happy' | 'error' | 'listening' | 'speaking'

export type Decision = 'allow' | 'always' | 'deny'
export type PlanDecision = 'start' | 'adjust' | 'cancel'

export interface RuntimeError {
  message: string
  /** The fix is in Settings (missing key, CLI not installed / not logged in). */
  needsKey: boolean
}

/** A tool call waiting for the user's OK, shown as a card in the owner's chat. */
export interface PendingApproval {
  id: string
  /** The agent that wants to act (the owner itself or one of its helpers). */
  actorId: string
  actorName: string
  actorColor: string
  title: string
  detail: string
  preview: string | null
  /** Whether "Immer erlauben" is offered. */
  canAlwaysAllow: boolean
  /** More approvals of helpers queued behind this one. */
  queued: number
}

export type TeamMemberState = { kind: 'queued' } | { kind: 'working' } | { kind: 'done' } | { kind: 'failed'; reason: string }

export interface TeamMember {
  id: string
  name: string
  task: string
  modelID: string
  skills: string[]
  state: TeamMemberState
  /** What the helper does right now ("Sucht im Web …"). */
  step: string | null
}

/** A team (start_team) or Arbeitskette (start_chain) at work in an agent's chat. */
export interface TeamRun {
  id: string
  title: string
  goal: string
  colorHex: string
  members: TeamMember[]
  /** Chains have no lead (name ""). */
  lead: TeamMember
  phase: 'planning' | 'working' | 'leading'
  parallel: number
  note: string | null
  isChain: boolean
  startedAt: string
}

/** The team plan waiting for the user's go; starts on its own when the countdown runs out. */
export interface PlanApproval {
  id: string
  actorId: string
  actorName: string
  /** ISO time the plan starts on its own; null while paused (pointer on the card). */
  deadline: string | null
  /** Seconds left while paused. */
  pausedRemaining: number | null
  total: number
}

/** A video-studio generation (module D) driving the progress bar above the chat. */
export interface VideoJob {
  modelName: string
  typicalSeconds: number
  startedAt: string
  stage: 'preparing' | 'uploading' | 'generating' | 'downloading' | 'done'
  generationStartedAt: string | null
}

/** Everything live about one agent. Sent whole on every change. */
export interface AgentLiveState {
  agentId: string
  mood: RuntimeMood
  /** Running a request (own or delegated). */
  busy: boolean
  /** Chat the current run writes into. */
  chatId: string | null
  /** ISO time the current task started (timer in the chat). */
  startedAt: string | null
  /** What it does right now, e.g. "Bearbeitet app/page.tsx". */
  step: string | null
  error: RuntimeError | null
  approval: PendingApproval | null
  plan: PlanApproval | null
  team: TeamRun | null
  /** Helpers working for this agent right now (ask_agent / ask_agents), in a stable order. */
  helpers: string[]
  /** The agent that handed this one its current task. */
  delegatedBy: string | null
  videoJob: VideoJob | null
}

/** A task flying between agents (small orb in the agent list); `returning` = the answer flying back. */
export interface Handoff {
  id: string
  from: string
  to: string
  colorHex: string
  face: string
  returning: boolean
  /** Animation length in seconds. */
  duration: number
}

export interface LimitWindow {
  /** 0…1 */
  utilization: number
  /** ISO time; after it the window starts empty again. */
  resetsAt: string | null
}

/** Claude subscription limits (5-hour and weekly window), as Claude Code reports them. */
export interface SubscriptionUsage {
  fiveHour: LimitWindow | null
  weekly: LimitWindow | null
  updatedAt: string | null
  refreshing: boolean
  refreshProblem: string | null
}

export interface ClaudeCLIStatus {
  installed: boolean
  path: string | null
  version: string | null
  loggedIn: boolean
  /** Logged in with a Claude subscription (Pro/Max), not an API key. */
  usesSubscription: boolean
  /** e.g. "Angemeldet als …" or the problem. */
  detail: string
  /** A long-lived token from `claude setup-token` is saved in Piko. */
  hasToken: boolean
}

export interface CodexCLIStatus {
  installed: boolean
  path: string | null
  version: string | null
  loggedIn: boolean
  usesChatGPT: boolean
  detail: string
}

export interface SendRequest {
  agentId: string
  /** null = a new chat. */
  chatId: string | null
  text: string
  /** Absolute paths of attached pictures. */
  images?: string[]
}

export interface ChatInfo {
  /** The agent's model runs on the Claude subscription: the header shows the limit rings, not the budget. */
  usesSubscription: boolean
  /** Connected to Higgsfield: the video studio above the composer. */
  hasVideoStudio: boolean
  spentThisMonth: number
  /** Claude Code is installed on this computer. */
  claudeInstalled: boolean
}

export interface ContextInfo {
  /** Estimated tokens the chat sends with the next answer. */
  tokens: number
  window: number
  fraction: number
  canSummarize: boolean
  needsSummary: boolean
}

declare module '../ipc' {
  interface Api {
    /** Live state of every agent that has some (others are idle). */
    'runtime.states': () => Promise<AgentLiveState[]>
    /** Stores the user message (new chat if chatId is null) and starts the answer. Resolves with the chat. */
    'runtime.send': (req: SendRequest) => Promise<{ chatId: string; started: boolean }>
    /** Answers the latest user message of a chat again (after an error). */
    'runtime.respond': (agentId: string, chatId: string) => Promise<boolean>
    /** Stops the agent (or the run it works for), denying open approvals. */
    'runtime.stop': (agentId: string) => Promise<void>
    'runtime.decide': (ownerId: string, decision: Decision) => Promise<void>
    'runtime.decidePlan': (ownerId: string, decision: PlanDecision) => Promise<void>
    /** Pointer on the plan card: hold the countdown. */
    'runtime.holdPlan': (ownerId: string, hold: boolean) => Promise<void>
    'runtime.clearError': (agentId: string) => Promise<void>
    /** Condenses a chat into one summary message. */
    'runtime.summarize': (agentId: string, chatId: string) => Promise<boolean>
    'runtime.context': (agentId: string, chatId: string) => Promise<ContextInfo>
    /** Writes an attachment (pasted picture as PNG bytes) into the agent's attachments folder; returns its path. */
    'runtime.saveAttachment': (agentId: string, data: Uint8Array, ext: string) => Promise<string>
    /**
     * Takes picked or dropped files for the next message: pictures go to the agent's "Anhänge" folder (absolute paths in
     * `images`), other files are copied into its "Wissen" folder (`files`, paths as the agent sees them, for "📎 …").
     */
    'runtime.importAttachments': (agentId: string, paths: string[]) => Promise<{ images: string[]; files: string[] }>
    /** Removes a picture attached to the draft again. */
    'runtime.discardAttachment': (agentId: string, path: string) => Promise<void>
    /** What the chat header and composer need about an agent (Abo limits instead of budget, video studio). */
    'runtime.chatInfo': (agentId: string) => Promise<ChatInfo>
    /** Video studio (module D): the progress bar above the chat. */
    'runtime.beginVideoJob': (agentId: string, job: { modelName: string; typicalSeconds: number }) => Promise<void>
    'runtime.cancelVideoJob': (agentId: string) => Promise<void>

    'runtime.subscriptionUsage': () => Promise<SubscriptionUsage>
    /** Asks Claude Code for a tiny answer to get fresh limit values. */
    'runtime.refreshUsage': () => Promise<SubscriptionUsage>
    'runtime.claudeStatus': () => Promise<ClaudeCLIStatus>
    /** Saves (or with "" removes) the token from `claude setup-token`. Resolves to an error text or null. */
    'runtime.saveClaudeToken': (token: string) => Promise<string | null>
    'runtime.codexStatus': () => Promise<CodexCLIStatus>
    /** Checks an API key with a tiny request. Resolves to an error text or null when it works. */
    'runtime.testKey': (provider: 'anthropic' | 'openai', key: string) => Promise<string | null>

    /** Agents an agent may @-mention / hand work to (MentionEditor). */
    'runtime.mentionable': (agentId: string) => Promise<Pick<Agent, 'id' | 'name' | 'colorHex' | 'face' | 'role'>[]>
  }
  interface Events {
    /** One agent's live state changed. */
    'runtime.state': AgentLiveState
    /** Growing text of the answer being written (full text so far, not a delta). Saved to the database in batches. */
    'runtime.stream': { agentId: string; chatId: string; messageId: string; text: string }
    'runtime.handoff': Handoff
    'runtime.usage': SubscriptionUsage
  }
}
export {}
