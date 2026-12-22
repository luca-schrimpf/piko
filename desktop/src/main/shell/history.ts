import type { HistoryHit, HistoryKind } from '@shared/api/shell'
import { delegationChatTitle } from '@shared/api/shell'
import { chats, messages, teamAgents } from '../db'
import { plain } from './notify'

// Read-only helpers for the agent list (last-message previews) and "Verlauf" (HistoryView.swift).

export function previews(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const a of teamAgents()) {
    const chat = chats.list(a.id)[0]
    const last = chat ? messages.list(chat.id).filter((m) => m.role !== 'system').at(-1) : undefined
    out[a.id] = last ? plain(last.text) : a.role
  }
  return out
}

/** ~120 characters around the first match. */
function snippet(text: string, query: string): string {
  const i = text.toLowerCase().indexOf(query.toLowerCase())
  if (i < 0) return text
  const start = Math.max(0, i - 50), end = Math.min(text.length, i + query.length + 70)
  return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '')
}

export function history(q: { search: string; kind: HistoryKind; agentId: string | null }): HistoryHit[] {
  const query = q.search.trim().toLowerCase()
  const hits: HistoryHit[] = []
  for (const a of teamAgents()) {
    if (q.agentId && a.id !== q.agentId) continue
    for (const chat of chats.list(a.id)) {
      const isAutomation = chat.title.startsWith('⏱')
      const isOrder = chat.title === delegationChatTitle
      if (q.kind === 'chats' && (isAutomation || isOrder)) continue
      if (q.kind === 'automations' && !isAutomation) continue
      if (q.kind === 'orders' && !isOrder) continue
      const all = messages.list(chat.id)
      if (all.length === 0) continue
      const readable = all.filter((m) => m.role === 'user' || m.role === 'assistant')
      const count = all.filter((m) => m.role !== 'tool').length
      const cost = all.reduce((s, m) => s + (m.costUSD || 0), 0)
      const lastText = plain(readable.at(-1)?.text ?? '')
      if (!query || chat.title.toLowerCase().includes(query)) { hits.push({ chat, snippet: lastText, count, cost }); continue }
      const match = [...readable].reverse().find((m) => m.text.toLowerCase().includes(query))
      if (match) hits.push({ chat, snippet: snippet(plain(match.text), query), count, cost })
    }
  }
  return hits.sort((x, y) => (x.chat.updatedAt < y.chat.updatedAt ? 1 : -1))
}
