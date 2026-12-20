// What other modules may call from the video module (owner: module D). Keep these signatures.
import type { Agent } from '@shared/models'
import { folders } from '../db'
import { noteVideoStep } from './studio'
import { BALANCE_TOOL, updateFromToolOutput } from './higgsfield'
import { helperSetup, projectFor } from './tiktok'
import { watchVideo } from './watch'

export { voiceoverHint } from './voiceover'
export { HIGGSFIELD_MCP_URL } from './higgsfield'

/**
 * The runtime (module A) calls this for every tool call an agent makes, also for MCP tools through Claude Code
 * ("mcp__higgsfield__generate_video" …): it moves the video-studio progress bar on and reads Higgsfield's balance.
 * `output` is the tool's result text when it is known.
 */
export function noteToolCall(agentId: string, toolName: string, output?: string): void {
  noteVideoStep(agentId, toolName)
  if (toolName === BALANCE_TOOL && output) updateFromToolOutput(output)
}

/**
 * create_agent inside a TikTok project (AgentRuntime.swift, `purpose`): the helper starts with the AI the user chose in
 * the project's setup. Returns null when `lead` is not a TikTok lead. `model` null = keep the asked one.
 */
export function tiktokHelperFor(lead: Agent, purpose: string): { model: string | null; projectPath: string; note: string } | null {
  if (!lead.tiktokLead || !lead.folderId) return null
  const folder = folders.get(lead.folderId)
  if (!folder || folder.kind !== 'tiktok') return null
  return helperSetup(projectFor(folder), folder, purpose)
}

/** "Video schauen" outside a chat (the phone inbox of module E files the notes into `notesFolder`). */
export async function watchVideoFor(agent: Agent, source: string, opts: { notesFolder?: string; signal?: AbortSignal; focus?: string } = {}): Promise<{ text: string; savedFile: string | null }> {
  return watchVideo({ source, focus: opts.focus }, agent, { signal: opts.signal ?? new AbortController().signal, progress: () => {}, notesFolder: opts.notesFolder })
}
