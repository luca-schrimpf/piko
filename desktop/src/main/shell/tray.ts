import { app, BrowserWindow, Menu, screen, Tray } from 'electron'
import { settings } from '../db'
import { isMac } from '../platform'
import { createWindow, showMain } from '../windows'
import { trayIcon } from './icon'

// MenuBarExtra → Tray. Mac: the menu bar; Windows: the notification area. A click opens a small popover window
// ("#/tray", MenuBarView): who's doing what, the next automations, open/quit. Busy agents make the icon restless.

const WIDTH = 300
let tray: Tray | null = null
let popover: BrowserWindow | null = null
let busy = false
let glanceTimer: NodeJS.Timeout | null = null
let glance = 0
let hiddenAt = 0
let height = 360

function popoverWindow(): BrowserWindow {
  if (popover && !popover.isDestroyed()) return popover
  popover = createWindow({
    hash: '/tray', width: WIDTH, height, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
    fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, show: false, title: 'Piko',
    backgroundColor: '#151516', ...(isMac ? { type: 'panel', roundedCorners: true } : {})
  })
  popover.setAlwaysOnTop(true, 'pop-up-menu')
  if (isMac) popover.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  popover.on('blur', () => hidePopover())
  return popover
}

function place(w: BrowserWindow): void {
  const b = tray?.getBounds()
  const anchor = b && b.width > 0 ? b : { ...screen.getCursorScreenPoint(), width: 0, height: 0 }
  const display = screen.getDisplayMatching({ x: anchor.x, y: anchor.y, width: Math.max(1, anchor.width), height: Math.max(1, anchor.height) })
  const wa = display.workArea
  let x = Math.round(anchor.x + anchor.width / 2 - WIDTH / 2)
  x = Math.min(Math.max(x, wa.x + 8), wa.x + wa.width - WIDTH - 8)
  let y: number
  if (anchor.y > wa.y + wa.height / 2) y = wa.y + wa.height - height - 8 // taskbar at the bottom (Windows)
  else y = Math.max(wa.y + 4, anchor.y + anchor.height + 4)              // menu bar / taskbar at the top
  w.setBounds({ x, y, width: WIDTH, height })
}

function togglePopover(): void {
  const w = popoverWindow()
  if (w.isVisible()) { hidePopover(); return }
  // The click that blurred (and hid) the popover is the same one that lands here: don't reopen it.
  if (Date.now() - hiddenAt < 250) return
  place(w)
  w.show()
  w.focus()
}

export function hidePopover(): void {
  if (popover && !popover.isDestroyed() && popover.isVisible()) {
    hiddenAt = Date.now()
    popover.hide()
  }
}

export function resizePopover(h: number): void {
  height = Math.max(120, Math.min(640, Math.ceil(h)))
  const w = popover
  if (w && !w.isDestroyed()) {
    if (w.isVisible()) place(w)
    else w.setSize(WIDTH, height)
  }
}

function contextMenu(): Menu {
  return Menu.buildFromTemplate([
    { label: 'Piko öffnen', click: () => { hidePopover(); showMain() } },
    { type: 'separator' },
    { label: 'Beenden', click: () => app.quit() }
  ])
}

function refreshIcon(): void {
  if (!tray || tray.isDestroyed()) return
  tray.setImage(trayIcon(busy, busy ? glance : 0))
}

/** Busy agents: narrowed eyes that glance left and right. */
export function setTrayBusy(b: boolean): void {
  if (b === busy) return
  busy = b
  if (glanceTimer) { clearInterval(glanceTimer); glanceTimer = null }
  glance = 0
  if (busy) {
    const steps = [0, -1, 0, 1]
    let i = 0
    glanceTimer = setInterval(() => { i = (i + 1) % steps.length; glance = steps[i]; refreshIcon() }, 450)
  }
  refreshIcon()
  tray?.setToolTip(busy ? 'Piko – arbeitet' : 'Piko')
}

/** Shows or removes the tray icon per the "showMenuBar" setting (default on). */
export function applyTray(): void {
  const show = settings.get<boolean>('showMenuBar', true)
  if (!show) {
    hidePopover()
    tray?.destroy()
    tray = null
    return
  }
  if (tray && !tray.isDestroyed()) return
  tray = new Tray(trayIcon(busy))
  tray.setToolTip('Piko')
  if (isMac) tray.setIgnoreDoubleClickEvents(true)
  tray.on('click', () => togglePopover())
  tray.on('right-click', () => tray?.popUpContextMenu(contextMenu()))
  // Load the popover early, so the first click opens it without a delay.
  popoverWindow()
}
