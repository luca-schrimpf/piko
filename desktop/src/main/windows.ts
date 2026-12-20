import { BrowserWindow, nativeTheme, shell } from 'electron'
import { join } from 'node:path'
import { isMac } from './platform'

// Window helpers (lead). Other windows (quick panel, tray popover) are made by module B with `createWindow`.

const BG = '#0E0E0F'
const here = import.meta.dirname
let main: BrowserWindow | null = null

/** Loads the renderer; `hash` picks the root view ("#/", "#/quick", "#/tray"). */
export function createWindow(opts: Electron.BrowserWindowConstructorOptions & { hash?: string } = {}): BrowserWindow {
  const { hash = '/', ...rest } = opts
  const w = new BrowserWindow({
    backgroundColor: BG,
    show: false,
    autoHideMenuBar: true,
    ...rest,
    webPreferences: { preload: join(here, '../preload/index.cjs'), sandbox: true, contextIsolation: true, ...rest.webPreferences }
  })
  w.webContents.setWindowOpenHandler(({ url }) => { void shell.openExternal(url); return { action: 'deny' } })
  if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`)
  else void w.loadFile(join(here, '../renderer/index.html'), { hash })
  return w
}

export function mainWindow(): BrowserWindow {
  if (main && !main.isDestroyed()) return main
  nativeTheme.themeSource = 'dark'
  main = createWindow({
    width: 1320, height: 860, minWidth: 900, minHeight: 600, title: 'Piko',
    // Mac: traffic lights over the content (hiddenTitleBar). Windows: our own title area with native controls.
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 18, y: 18 } } : { titleBarOverlay: { color: BG, symbolColor: '#A1A1A6', height: 40 } })
  })
  main.once('ready-to-show', () => main?.show())
  return main
}

export function showMain(): BrowserWindow {
  const w = mainWindow()
  if (w.isMinimized()) w.restore()
  w.show()
  w.focus()
  return w
}
