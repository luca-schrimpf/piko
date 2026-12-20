// Shared shapes of the model clients (AnthropicClient.swift: ClaudeTurn, TurnEnd, ClaudeStreamEvent, ClaudeAPIError).

/** One text turn of the stored conversation. */
export interface Turn {
  role: 'user' | 'assistant'
  text: string
  /** Pictures the user attached (absolute paths). */
  images: string[]
}

export interface ToolCall {
  id: string
  name: string
  argumentsJSON: string
}

/** Parsed arguments; null when the JSON is invalid. */
export function argsOf(call: ToolCall): Record<string, unknown> | null {
  if (!call.argumentsJSON) return {}
  try {
    const v = JSON.parse(call.argumentsJSON) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch { return null }
}

/** How one model call ended: what to append to the transcript and which tools to run. */
export interface TurnEnd {
  stopReason: string | null
  outputTokens: number
  /** Final input count when the provider reports it only at the end. */
  inputTokens: number | null
  /** Anthropic: the assistant's content blocks. OpenAI: the response's output items. */
  assistantItems: Record<string, unknown>[]
  toolCalls: ToolCall[]
  webSearches: number
  container: string | null
}

export const emptyEnd = (stopReason: string | null = null): TurnEnd =>
  ({ stopReason, outputTokens: 0, inputTokens: null, assistantItems: [], toolCalls: [], webSearches: 0, container: null })

export type StreamEvent =
  | { type: 'started'; model: string | null; inputTokens: number; cacheWriteTokens: number; cacheReadTokens: number }
  | { type: 'thinking' }
  /** A tool (local or server-side search) is being prepared. */
  | { type: 'toolActivity' }
  | { type: 'text'; text: string }
  | { type: 'finished'; end: TurnEnd }
  /** Claude Code / Codex: one of its own tools was called (Read, Edit, Bash, …). */
  | { type: 'externalTool'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'toolResult'; id: string; output: string; isError: boolean }
  /** Claude Code: the session this run belongs to (for --resume). */
  | { type: 'session'; id: string }
  | { type: 'connectionProblem'; name: string; status: string }
  | { type: 'connectionStatus'; name: string; status: string; tools: string[] }

export class APIError extends Error {
  constructor(message: string, readonly status: number | null = null) { super(message) }
}

/** Thrown by tools; the message goes back to the model. */
export class ToolError extends Error {}

export class Cancelled extends Error { constructor() { super('Abgebrochen.') } }

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** A pushable async queue: producers push events, the consumer iterates (ends with `finish`, fails with `finish(error)`). */
export class EventQueue<T> implements AsyncIterable<T> {
  private items: T[] = []
  private waiter: { resolve: (r: IteratorResult<T>) => void; reject: (e: unknown) => void } | null = null
  private failure: { error: unknown } | null = null
  private closed = false

  push(item: T): void {
    if (this.closed) return
    if (this.waiter) { const w = this.waiter; this.waiter = null; w.resolve({ value: item, done: false }) } else this.items.push(item)
  }

  finish(error?: unknown): void {
    if (this.closed) return
    this.closed = true
    if (error !== undefined) this.failure = { error }
    if (this.waiter) {
      const w = this.waiter
      this.waiter = null
      if (this.failure) { const f = this.failure; this.failure = null; w.reject(f.error) } else w.resolve({ value: undefined as never, done: true })
    }
  }

  get isClosed(): boolean { return this.closed }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: (): Promise<IteratorResult<T>> => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift() as T, done: false })
        if (this.closed) {
          if (this.failure) { const f = this.failure; this.failure = null; return Promise.reject(f.error) }
          return Promise.resolve({ value: undefined as never, done: true })
        }
        return new Promise((resolve, reject) => { this.waiter = { resolve, reject } })
      }
    }
  }
}
