import { app, dialog, nativeImage, shell } from 'electron'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, registerDatabase } from './db'
import { broadcast, handle } from './ipc'
import { fixPath, home, pikoRoot } from './platform'
import { fileURL, handleFileScheme, registerFileScheme } from './files'
import { registerRemoval } from './removal'
import { registerSecrets } from './secrets'
import { mainWindow, showMain } from './windows'
import { startRuntime } from './runtime'
import { startShell } from './shell'
import { startVoice } from './voice'
import { startVideo } from './video'
import { startShorts } from './shorts'
import { startLibrary } from './library'
import { startDelivery } from './delivery'

// Piko keeps running with the window closed (menu bar / tray, hotkeys, automations). Quit from the tray or ⌘Q.

// On the Mac, ~/Library/Application Support/Piko belongs to the Swift app; keep this one's data apart while both exist.
if (process.platform === 'darwin') app.setPath('userData', join(app.getPath('appData'), 'Piko Desktop'))
// Isolated tests in development only: own data folder (start with HOME=<test folder> too, so ~/Piko is the test's).
if (!app.isPackaged && process.env.PIKO_TEST_DATA) app.setPath('userData', process.env.PIKO_TEST_DATA)
// "Piko Dev.app" (scripts/make-dev-app.sh): a Dock click starts `npm run dev` with this same Electron and closes itself.
const devLauncher = !app.isPackaged && process.execPath.includes('Piko Dev.app') && !process.env.ELECTRON_RENDERER_URL
if (devLauncher) {
  const root = app.getAppPath()
  let running = false
  try { execFileSync('pgrep', ['-f', `${root}/node_modules/.bin/electron-vite`]); running = true } catch { /* none */ }
  if (!running) {
    const log = openSync(join(home, 'Library/Logs/PikoDev.log'), 'w')
    spawn('/bin/zsh', ['-lc', `cd "${root}" && npm run dev`], {
      detached: true, stdio: ['ignore', log, log], env: { ...process.env, ELECTRON_EXEC_PATH: process.execPath }
    }).unref()
  }
  app.exit(0)
} else if (!app.requestSingleInstanceLock()) app.quit()
app.setAppUserModelId('de.piko.app')
registerFileScheme()
let quitting = false

function registerApp(): void {
  handle('app.info', () => ({ version: app.getVersion(), platform: process.platform, arch: process.arch, home, pikoRoot: pikoRoot(), userData: app.getPath('userData') }))
  handle('app.openExternal', (url) => shell.openExternal(url))
  handle('app.openPath', (p) => shell.openPath(p))
  handle('app.revealPath', (p) => shell.showItemInFolder(p))
  handle('app.pickFolder', async (title) => {
    const r = await dialog.showOpenDialog(mainWindow(), { title, properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  })
  handle('app.pickFiles', async (o) => {
    const r = await dialog.showOpenDialog(mainWindow(), {
      title: o?.title, properties: o?.multiple ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: o?.extensions ? [{ name: 'Dateien', extensions: o.extensions }] : undefined
    })
    return r.canceled ? [] : r.filePaths
  })
  handle('app.readTextFile', (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null))
  handle('app.fileURL', (p) => fileURL(p))
  handle('app.quit', () => { quitting = true; app.quit() })
  handle('app.showMainWindow', (o) => { showMain(); if (o) broadcast('app.navigate', o) })
}

app.on('second-instance', () => showMain())
app.on('activate', () => showMain())
app.on('before-quit', () => { quitting = true })
// Closing the last window doesn't quit (Mac and Windows alike): the tray keeps Piko alive.
app.on('window-all-closed', () => { /* stay */ })

if (!devLauncher) void app.whenReady().then(() => {
  // The packaged Mac app gets its icon from the bundle. Electron's dev launcher needs it explicitly.
  if (!app.isPackaged && app.dock) {
    void app.dock.show() // started from a script, macOS can leave the process without a Dock tile
    // Inside "Piko Dev.app" the bundle already carries the icon.
    const icon = process.execPath.includes('Piko Dev.app') ? undefined : nativeImage.createFromPath(join(app.getAppPath(), 'resources', 'icon.png'))
    if (icon && !icon.isEmpty()) app.dock.setIcon(icon)
  }
  fixPath()
  openDatabase()
  registerDatabase()
  registerRemoval()
  registerSecrets()
  handleFileScheme()
  registerApp()
  for (const [name, start] of [['runtime', startRuntime], ['shell', startShell], ['voice', startVoice], ['video', startVideo], ['shorts', startShorts], ['library', startLibrary], ['delivery', startDelivery]] as const) {
    try { start() } catch (e) { console.error(`[${name}] start failed`, e) }
  }
  const w = mainWindow()
  // Hide instead of close, so the window comes back with its state.
  w.on('close', (e) => { if (!quitting) { e.preventDefault(); w.hide() } })
})
