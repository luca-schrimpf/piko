// Channels of the "shell" module (agent B): tray, quick window, global shortcut, notifications, list/history helpers.
import type { Agent, Chat } from '../models'

/** Shortcut for the quick window (QuickShortcut in GlobalHotKeys.swift). Same setting key and raw values. */
export type QuickShortcut = 'optionSpace' | 'commandShiftSpace' | 'controlOptionSpace' | 'off'
export const quickShortcutKey = 'quickShortcut'
export const quickShortcutDefault: QuickShortcut = 'optionSpace'
export const quickShortcuts: QuickShortcut[] = ['optionSpace', 'commandShiftSpace', 'controlOptionSpace', 'off']

/** Electron accelerator per platform: ⌘ on the Mac, Strg on Windows. */
export function quickAccelerator(s: QuickShortcut, platform: string): string | null {
  const mac = platform === 'darwin'
  switch (s) {
    case 'optionSpace': return 'Alt+Space'
    case 'commandShiftSpace': return mac ? 'Command+Shift+Space' : 'Control+Shift+Space'
    case 'controlOptionSpace': return 'Control+Alt+Space'
    default: return null
  }
}

export function quickShortcutLabel(s: QuickShortcut, platform: string): string {
  const mac = platform === 'darwin'
  switch (s) {
    case 'optionSpace': return mac ? '⌥ Leertaste' : 'Alt + Leertaste'
    case 'commandShiftSpace': return mac ? '⇧⌘ Leertaste' : 'Strg + Umschalt + Leertaste'
    case 'controlOptionSpace': return mac ? '⌃⌥ Leertaste' : 'Strg + Alt + Leertaste'
    default: return 'Aus'
  }
}

/** Title of the chat the quick window writes into (QuickWindow.chatTitle). */
export const quickChatTitle = '⚡ Schnellfenster'
/** Chat that collects the tasks Piko hands an agent (AgentRuntime.delegationChatTitle). */
export const delegationChatTitle = 'Aufträge von Piko'

export interface Notice {
  title: string
  body: string
  /** Clicking the notification opens this agent. */
  agentId?: string | null
  /** Only when no Piko window is in front. */
  onlyInBackground?: boolean
}

export type HistoryKind = 'all' | 'chats' | 'automations' | 'orders'
export interface HistoryHit {
  chat: Chat
  snippet: string
  /** Messages other than tool rows. */
  count: number
  cost: number
}

declare module '../ipc' {
  interface Api {
    /** Hides the quick window (esc, click elsewhere). */
    'shell.quick.hide': () => Promise<void>
    /** The quick window's card height, so the transparent rest doesn't block clicks. */
    'shell.quick.resize': (height: number) => Promise<void>
    'shell.tray.hide': () => Promise<void>
    'shell.tray.resize': (height: number) => Promise<void>
    /** Hides quick window and tray popover, brings up the main window and navigates. */
    'shell.openMain': (target?: { section?: string; agentId?: string; chatId?: string }) => Promise<void>
    /** Re-registers the global shortcut from the settings; returns the labels another app already owns. */
    'shell.shortcuts.apply': () => Promise<string[]>
    'shell.shortcuts.conflicts': () => Promise<string[]>
    /** Shows or removes the tray icon after "showMenuBar" changed. */
    'shell.tray.apply': () => Promise<void>
    /** The main window reports whether any agent is working (the tray icon gets restless). */
    'shell.setBusy': (busy: boolean) => Promise<void>
    /** A system notification (Notifier.post); respects "notificationsEnabled". */
    'shell.notify': (notice: Notice) => Promise<void>
    /** One-line preview of each agent's last message (AgentRow), by agent id. */
    'shell.previews': () => Promise<Record<string, string>>
    /** "Verlauf": chats with messages, newest first, filtered and searched. */
    /** Everyone who may have costs, including the agents of channel profiles that the lists leave out. */
    'shell.billedAgents': () => Promise<Agent[]>
    'shell.history': (q: { search: string; kind: HistoryKind; agentId: string | null }) => Promise<HistoryHit[]>
  }
  interface Events {
    /** The quick window was shown (focus the field; `fresh` = start a new round). */
    'shell.quick.shown': { fresh: boolean }
  }
}
export {}
