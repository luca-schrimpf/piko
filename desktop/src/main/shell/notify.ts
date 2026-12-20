import { BrowserWindow, Notification } from 'electron'
import type { Notice } from '@shared/api/shell'
import { settings } from '../db'
import { broadcast } from '../ipc'
import { showMain } from '../windows'

// Notifier (Scheduler.swift): system notifications that open the agent when clicked.

const alive = new Set<Notification>() // keeps them from being collected before they're clicked

export function notify(n: Notice): void {
  if (!settings.get<boolean>('notificationsEnabled', true)) return
  if (n.onlyInBackground && BrowserWindow.getFocusedWindow()) return
  if (!Notification.isSupported()) return
  const note = new Notification({ title: n.title, body: n.body, silent: false })
  alive.add(note)
  note.on('click', () => {
    alive.delete(note)
    showMain()
    broadcast('app.navigate', { section: 'chats', ...(n.agentId ? { agentId: n.agentId } : {}) })
  })
  note.on('close', () => alive.delete(note))
  note.show()
}

/** One readable line from Markdown (Notifier.plain). */
export function plain(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```\w*/g, ''))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|\s)[*_](\S[^*_]*)[*_]/g, '$1$2')
    .split('\n')
    .map((l) => l.replace(/^[#\s]+/, ''))
    .filter((l) => l.length > 0)
    .join(' ')
}
