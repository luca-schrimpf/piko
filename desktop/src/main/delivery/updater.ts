import { app, dialog } from 'electron'
import * as updaterPkg from 'electron-updater'
import type { AppUpdater } from 'electron-updater'
import { broadcast, handle } from '../ipc'
import { getSecret, setSecret } from '../secrets'
import { settings } from '../db'
import { mainWindow } from '../windows'
import type { UpdateConfig, UpdateStatus } from '@shared/api/delivery'

const DEFAULT_REPO = 'luca-schrimpf/piko'
const TOKEN_ACCOUNT = 'githubUpdateToken'
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000

// electron-updater is CommonJS: depending on how the main bundle is emitted the API sits on the namespace or on `default`.
const autoUpdater: AppUpdater = ((updaterPkg as unknown as { default?: { autoUpdater: AppUpdater } }).default ?? (updaterPkg as unknown as { autoUpdater: AppUpdater })).autoUpdater

let status: UpdateStatus = { state: 'idle', version: app.getVersion() }
let asked = false

function setStatus(patch: Partial<UpdateStatus>): UpdateStatus {
  status = { ...status, version: app.getVersion(), ...patch }
  broadcast('delivery.update', status)
  return status
}

function config(): UpdateConfig {
  const channel = settings.get('updateChannel') === 'beta' ? 'beta' : 'stable'
  const repo = String(settings.get('updateRepo') ?? '').trim()
  return { channel, repo, hasToken: !!getSecret(TOKEN_ACCOUNT), defaultRepo: DEFAULT_REPO }
}

function applyConfig(): void {
  const c = config()
  const [owner, repo] = (c.repo || DEFAULT_REPO).split('/')
  const token = getSecret(TOKEN_ACCOUNT)
  autoUpdater.setFeedURL({ provider: 'github', owner, repo, private: !!token, token: token ?? undefined })
  autoUpdater.allowPrerelease = c.channel === 'beta'
  autoUpdater.channel = null as unknown as string
}

async function check(): Promise<UpdateStatus> {
  if (!app.isPackaged) return setStatus({ state: 'disabled', message: 'Updates gibt es nur in der installierten App (nicht im Entwicklungsmodus).' })
  if (status.state === 'checking' || status.state === 'downloading') return status
  try {
    applyConfig()
    setStatus({ state: 'checking', message: undefined })
    await autoUpdater.checkForUpdates()
  } catch (e) {
    setStatus({ state: 'error', message: friendly(e), checkedAt: new Date().toISOString() })
  }
  return status
}

function friendly(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  if (/404|Not Found/i.test(m)) return 'Keine Veröffentlichung gefunden. Ist das Repository privat? Dann braucht es ein GitHub-Token (Einstellungen → Updates).'
  if (/401|403|rate limit/i.test(m)) return 'GitHub hat den Zugriff abgelehnt (Token fehlt, abgelaufen oder Limit erreicht).'
  if (/ENOTFOUND|ETIMEDOUT|ECONNRESET|network|net::/i.test(m)) return 'Keine Verbindung zu GitHub.'
  return m.split('\n')[0].slice(0, 300)
}

async function askToRestart(): Promise<void> {
  if (asked) return
  asked = true
  const w = mainWindow()
  const r = await dialog.showMessageBox(w, {
    type: 'info', buttons: ['Jetzt neu starten', 'Später'], defaultId: 0, cancelId: 1,
    title: 'Piko-Update bereit',
    message: `Piko ${status.newVersion ?? ''} ist heruntergeladen.`.replace('  ', ' '),
    detail: 'Piko startet neu, um das Update zu installieren. Laufende Arbeiten der Agenten werden dabei beendet. Wenn du „Später“ wählst, wird das Update beim nächsten Beenden installiert.'
  })
  if (r.response === 0) installNow()
  else asked = false
}

function installNow(): void {
  setImmediate(() => autoUpdater.quitAndInstall(false, true))
}

export function startUpdater(): void {
  status = { state: app.isPackaged ? 'idle' : 'disabled', version: app.getVersion(),
    message: app.isPackaged ? undefined : 'Updates gibt es nur in der installierten App (nicht im Entwicklungsmodus).' }

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowDowngrade = false
  autoUpdater.on('checking-for-update', () => setStatus({ state: 'checking' }))
  autoUpdater.on('update-available', (i) => setStatus({ state: 'downloading', newVersion: i.version, percent: 0, checkedAt: new Date().toISOString() }))
  autoUpdater.on('update-not-available', () => setStatus({ state: 'none', newVersion: undefined, percent: undefined, checkedAt: new Date().toISOString() }))
  autoUpdater.on('download-progress', (p) => setStatus({ state: 'downloading', percent: Math.round(p.percent) }))
  autoUpdater.on('update-downloaded', (i) => { setStatus({ state: 'ready', newVersion: i.version, percent: 100 }); void askToRestart() })
  autoUpdater.on('error', (e) => setStatus({ state: 'error', message: friendly(e), checkedAt: new Date().toISOString() }))

  handle('delivery.updateStatus', () => status)
  handle('delivery.checkUpdates', () => check())
  handle('delivery.installUpdate', () => installNow())
  handle('delivery.updateConfig', () => config())
  handle('delivery.setUpdateConfig', (patch) => {
    if (patch.channel) settings.set('updateChannel', patch.channel)
    if (patch.repo !== undefined) {
      const r = patch.repo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '')
      settings.set('updateRepo', /^[\w.-]+\/[\w.-]+$/.test(r) ? r : '')
    }
    if (patch.token !== undefined) setSecret(TOKEN_ACCOUNT, patch.token ? patch.token.trim() : null)
    return config()
  })

  if (app.isPackaged) {
    setTimeout(() => void check(), 15_000)
    setInterval(() => void check(), CHECK_EVERY_MS)
  }
}
