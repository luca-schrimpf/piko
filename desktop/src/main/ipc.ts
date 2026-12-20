import { BrowserWindow, ipcMain } from 'electron'
import type { ArgsOf, Channel, EventName, Events, ResultOf } from '@shared/ipc'

/** Registers the main-process side of a channel declared in src/shared/api/*. One handler per channel. */
export function handle<K extends Channel>(channel: K, fn: (...args: ArgsOf<K>) => ResultOf<K> | Promise<ResultOf<K>>): void {
  ipcMain.removeHandler(channel)
  ipcMain.handle(channel, async (_e, ...args) => fn(...(args as ArgsOf<K>)))
}

/** Sends an event to every open window (main window, quick panel, tray popover). */
export function broadcast<E extends EventName>(event: E, payload: Events[E]): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(event, payload)
}
