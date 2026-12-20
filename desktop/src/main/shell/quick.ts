import { app, BrowserWindow, globalShortcut, screen } from 'electron'
import { quickAccelerator, quickShortcutDefault, quickShortcutKey, quickShortcutLabel, type QuickShortcut } from '@shared/api/shell'
import { settings } from '../db'
import { isMac } from '../platform'
import { createWindow, mainWindow } from '../windows'

// The quick window (QuickPanel.swift): a shortcut from anywhere, ask Piko, read the answer, done.
// Opens and closes without animation – it is used many times a day. Clicking elsewhere closes it;
// a running answer keeps going and stays in the chat.

const WIDTH = 680
let win: BrowserWindow | null = null
let lastUsed = 0
let height = 120
let registered: string | null = null
let conflicts: string[] = []

function quickWindow(): BrowserWindow {
  if (win && !win.isDestroyed()) return win
  win = createWindow({
    hash: '/quick', width: WIDTH, height, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
    show: false, title: 'Piko', ...(isMac ? { type: 'panel' } : {})
  })
  win.setAlwaysOnTop(true, 'floating')
  if (isMac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.on('blur', () => hideQuick())
  return win
}

export function showQuick(): void {
  const w = quickWindow()
  const fresh = Date.now() - lastUsed > 5 * 60_000
  const wa = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  w.setBounds({ x: Math.round(wa.x + wa.width / 2 - WIDTH / 2), y: Math.round(wa.y + wa.height * 0.18), width: WIDTH, height })
  w.show()
  w.focus()
  w.webContents.send('shell.quick.shown', { fresh })
}

export function hideQuick(): void {
  if (!win || win.isDestroyed() || !win.isVisible()) return
  lastUsed = Date.now()
  win.hide()
  // Give the keyboard back to the app that had it (the Mac would otherwise leave Piko active).
  if (isMac && !mainWindow().isVisible()) app.hide()
}

export const toggleQuick = (): void => { if (win && !win.isDestroyed() && win.isVisible()) hideQuick(); else showQuick() }

export function resizeQuick(h: number): void {
  height = Math.max(80, Math.min(620, Math.ceil(h)))
  if (win && !win.isDestroyed()) {
    const b = win.getBounds()
    win.setBounds({ x: b.x, y: b.y, width: WIDTH, height })
  }
}

/** Loads the window early, so the shortcut opens it instantly. */
export function preloadQuick(): void { quickWindow() }

/** (Re-)registers the global shortcut from the setting "quickShortcut". Returns the labels another app owns. */
export function applyShortcuts(): string[] {
  if (registered) { globalShortcut.unregister(registered); registered = null }
  conflicts = []
  const choice = settings.get<QuickShortcut>(quickShortcutKey, quickShortcutDefault)
  const acc = quickAccelerator(choice, process.platform)
  if (acc) {
    let ok = false
    try { ok = globalShortcut.register(acc, toggleQuick) } catch { ok = false }
    if (ok) registered = acc
    else conflicts.push(quickShortcutLabel(choice, process.platform))
  }
  return conflicts
}

export const shortcutConflicts = (): string[] => conflicts
