import type { Agent } from '@shared/models'

// Every tool an agent can call, from every module, registered in one place. The runtime (module A) decides which
// groups an agent gets (from its flags), sends their schemas to the model, asks the user where `approval` says so,
// and calls `run`. Modules register their tools at start in their own index.ts: registerTools([...]).
// Mirrors ToolSpec / ToolCall in Piko/Services/AgentTools.swift.

/** Which agents get the tool. The runtime maps agent flags to groups (see runtime). */
export type ToolGroup =
  | 'files'        // workspace files (always)
  | 'orchestrate'  // list/ask/create agents (main agent, canCreateAgents)
  | 'assistant'    // personal assistant: open apps, fetch pages, system scripts (agent.macAssistant)
  | 'skills'       // skill library
  | 'cards'        // result cards
  | 'gallery'      // image gallery
  | 'media'        // images, attachments
  | 'voiceover'    // voiceovers (agent.allowVoiceovers asks less)
  | 'video'        // video analysis, downloads, studio
  | 'tiktok'       // TikTok project tools
  | 'connections'  // uploads to MCP connections
  | (string & {})

export interface ToolContext {
  agent: Agent
  chatId: string
  /** The agent's workspace folder (absolute). */
  workspace: string
  signal: AbortSignal
  /** Updates the tool row's detail text while running (progress, diff, output). */
  progress(detail: string): void
}

export interface Approval { title: string; detail: string; preview?: string }

export interface ToolSpec {
  name: string
  description: string
  /** JSON-schema properties. The runtime sends the strict form: all required, no extras. */
  properties: Record<string, unknown>
  group: ToolGroup
  /** Row in the chat while/after it runs. `icon` is a lucide icon name (e.g. "calendar", "globe"). */
  summary(args: Record<string, unknown>): { icon: string; text: string }
  /** null = runs without asking. */
  approval?(args: Record<string, unknown>, agent: Agent): Approval | null
  /** The agent flag that "Immer erlauben" sets (e.g. 'allowWrites'); without it "Immer" is not offered. */
  alwaysFlag?: keyof Agent
  /** Returns the text the model gets back. Throw an Error to report a failure to the model. */
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<string>
}

const tools = new Map<string, ToolSpec>()

export function registerTools(specs: ToolSpec[]): void {
  for (const s of specs) {
    if (tools.has(s.name)) console.warn(`[tools] ${s.name} registered twice; the last one wins`)
    tools.set(s.name, s)
  }
}

export const allTools = (): ToolSpec[] => [...tools.values()]
export const toolNamed = (name: string): ToolSpec | undefined => tools.get(name)
export const toolsIn = (groups: ToolGroup[]): ToolSpec[] => allTools().filter((t) => groups.includes(t.group))

/** Strict JSON schema of a tool (both Anthropic and OpenAI accept this form). */
export function schemaOf(t: ToolSpec): Record<string, unknown> {
  return { type: 'object', properties: t.properties, required: Object.keys(t.properties).sort(), additionalProperties: false }
}
