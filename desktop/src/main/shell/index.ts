// Module "shell" (agent B, see desktop/SWARM.md): seed data, tray, quick window and its global shortcut,
// notifications, and read helpers for the agent list and the history.
import { app, globalShortcut } from 'electron'
import { agents } from '../db'
import { broadcast, handle } from '../ipc'
import { showMain } from '../windows'
import { history, previews } from './history'
import { notify } from './notify'
import { applyShortcuts, hideQuick, preloadQuick, resizeQuick, shortcutConflicts } from './quick'
import { seedAndMigrate } from './seed'
import { applyTray, hidePopover, resizePopover, setTrayBusy } from './tray'

export { notify } from './notify'

export function startShell(): void {
  try { seedAndMigrate() } catch (e) { console.error('[shell] seed failed', e) }

  handle('shell.quick.hide', () => hideQuick())
  handle('shell.quick.resize', (h) => resizeQuick(h))
  handle('shell.tray.hide', () => hidePopover())
  handle('shell.tray.resize', (h) => resizePopover(h))
  handle('shell.tray.apply', () => applyTray())
  handle('shell.openMain', (target) => {
    hideQuick()
    hidePopover()
    showMain()
    if (target && (target.section || target.agentId || target.chatId)) broadcast('app.navigate', target)
  })
  handle('shell.shortcuts.apply', () => applyShortcuts())
  handle('shell.shortcuts.conflicts', () => shortcutConflicts())
  handle('shell.setBusy', (b) => setTrayBusy(b))
  handle('shell.notify', (n) => notify(n))
  handle('shell.previews', () => previews())
  handle('shell.billedAgents', () => agents.list())
  handle('shell.history', (q) => history(q))

  try { applyTray() } catch (e) { console.error('[shell] tray failed', e) }
  try { applyShortcuts() } catch (e) { console.error('[shell] shortcut failed', e) }
  app.on('will-quit', () => globalShortcut.unregisterAll())
  try { preloadQuick() } catch (e) { console.error('[shell] quick window failed', e) }
}
