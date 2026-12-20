import { Notification } from 'electron'
import { settings } from '../db'
import { broadcast } from '../ipc'
import { showMain } from '../windows'

// Mitteilungen of automations and the iPhone inbox (Notifier in Scheduler.swift). A click opens the agent's chat.
// Respects the "notificationsEnabled" setting like the Mac app.

const alive = new Set<Notification>()

export function notify(title: string, body: string, agentId?: string | null, chatId?: string | null): void {
  if (settings.get<boolean>('notificationsEnabled', true) === false) return
  if (!Notification.isSupported()) return
  const n = new Notification({ title, body, silent: false })
  // Keep a reference until it's gone, or Windows drops the click handler with the object.
  alive.add(n)
  n.on('close', () => alive.delete(n))
  n.on('click', () => {
    alive.delete(n)
    showMain()
    broadcast('app.navigate', { section: 'chats', agentId: agentId ?? undefined, chatId: chatId ?? undefined })
  })
  n.show()
}

/** One readable line from Markdown (Notifier.plain). */
export function plain(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|`|~~|\*)/g, '')
    .split('\n').map((l) => l.replace(/^[#\s>-]+/, '').trim()).filter(Boolean).join(' ')
}
