import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { app, shell } from 'electron'
import * as updaterPkg from 'electron-updater'
import type { AppUpdater, UpdateInfo } from 'electron-updater'
import { broadcast, handle } from '../ipc'
import { getSecret, setSecret } from '../secrets'
import { settings } from '../db'
import type { UpdateConfig, UpdateStatus } from '@shared/api/delivery'

const DEFAULT_REPO = 'luca-schrimpf/piko'
const TOKEN_ACCOUNT = 'githubUpdateToken'
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000
const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/
const UNPACKAGED = 'Updates gibt es in der installierten Piko-App.'

// electron-updater is CommonJS.
const autoUpdater: AppUpdater = ((updaterPkg as unknown as { default?: { autoUpdater: AppUpdater } }).default ?? (updaterPkg as unknown as { autoUpdater: AppUpdater })).autoUpdater

let status: UpdateStatus = { state: 'idle', version: app.getVersion() }
let releaseUrl: string | undefined
let installSupported: Promise<boolean>
let configRevision = 0

function setStatus(patch: Partial<UpdateStatus>): UpdateStatus {
  status = { ...status, ...patch }
  broadcast('delivery.update', status)
  return status
}

function config(): UpdateConfig {
  const channel = settings.get('updateChannel') === 'beta' ? 'beta' : 'stable'
  const repo = String(settings.get('updateRepo') ?? '').trim()
  return { channel, repo: REPO_PATTERN.test(repo) ? repo : '', hasToken: !!getSecret(TOKEN_ACCOUNT), defaultRepo: DEFAULT_REPO }
}

async function supportsInstall(): Promise<boolean> {
  if (process.platform !== 'darwin') return process.platform === 'win32'
  // Squirrel checks the new bundle against the code requirement of the installed app.
  try {
    const { stderr } = await promisify(execFile)('/usr/bin/codesign', ['-dv', '--verbose=4', app.getPath('exe')], { timeout: 5000 })
    return /^Authority=Developer ID Application:/m.test(stderr)
  } catch {
    return false
  }
}

function releasePage(repository: string, info: UpdateInfo): string {
  const tag = 'tag' in info && typeof info.tag === 'string' ? info.tag : `v${info.version}`
  return `https://github.com/${repository}/releases/tag/${encodeURIComponent(tag)}`
}

async function check(): Promise<UpdateStatus> {
  if (!app.isPackaged || busy()) return status
  const revision = configRevision
  releaseUrl = undefined
  setStatus({ state: 'checking', newVersion: undefined, percent: undefined, message: undefined })
  try {
    const c = config()
    const repository = c.repo || DEFAULT_REPO
    const [owner, repo] = repository.split('/')
    const token = getSecret(TOKEN_ACCOUNT)
    autoUpdater.setFeedURL({ provider: 'github', owner, repo, private: !!token, token: token ?? undefined })
    autoUpdater.allowPrerelease = c.channel === 'beta'
    const result = await autoUpdater.checkForUpdates()
    const canInstall = await installSupported
    if (revision !== configRevision) return setStatus({ state: 'idle' })
    const checkedAt = new Date().toISOString()
    if (!result?.isUpdateAvailable || (c.channel === 'stable' && result.updateInfo.version.split('+', 1)[0].includes('-'))) {
      return setStatus({ state: 'none', checkedAt })
    }
    releaseUrl = releasePage(repository, result.updateInfo)
    return setStatus({
      state: 'available', newVersion: result.updateInfo.version, checkedAt,
      action: canInstall ? 'install' : 'release'
    })
  } catch (e) {
    if (revision !== configRevision) return setStatus({ state: 'idle' })
    return setStatus({ state: 'error', message: friendly(e), checkedAt: new Date().toISOString() })
  }
}

function busy(): boolean {
  return status.state === 'checking' || status.state === 'downloading' || status.state === 'installing'
}

function friendly(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  if (/404|not found|no published versions/i.test(m)) return 'Keine Veröffentlichung gefunden. Für ein privates Repository braucht Piko ein GitHub-Token (Einstellungen → Updates).'
  if (/401|403|rate limit/i.test(m)) return 'GitHub hat den Zugriff abgelehnt (Token fehlt, abgelaufen oder Limit erreicht).'
  if (/ENOTFOUND|ETIMEDOUT|ECONNRESET|network|net::/i.test(m)) return 'Keine Verbindung zu GitHub.'
  return 'Das Update konnte nicht verarbeitet werden. Prüfe, ob die Veröffentlichung alle Pakete enthält, und versuche es erneut.'
}

async function updateNow(): Promise<void> {
  if (status.state !== 'available' || !releaseUrl) return
  if (status.action === 'release') {
    try {
      await shell.openExternal(releaseUrl)
    } catch {
      setStatus({ state: 'error', message: 'Die GitHub-Release-Seite konnte nicht geöffnet werden.' })
    }
    return
  }
  if (status.action !== 'install') return

  setStatus({ state: 'downloading', percent: 0 })
  try {
    await autoUpdater.downloadUpdate()
    setStatus({ state: 'installing', percent: 100 })
    autoUpdater.quitAndInstall(true, true)
  } catch (e) {
    setStatus({ state: 'error', message: friendly(e) })
  }
}

export function startUpdater(): void {
  status = { state: app.isPackaged ? 'idle' : 'disabled', version: app.getVersion(),
    message: app.isPackaged ? undefined : UNPACKAGED }
  installSupported = app.isPackaged ? supportsInstall() : Promise.resolve(false)
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.allowDowngrade = false
  autoUpdater.on('download-progress', (p) => {
    if (status.state === 'downloading') setStatus({ percent: Math.round(p.percent) })
  })
  autoUpdater.on('error', (e) => {
    if (status.state === 'installing') setStatus({ state: 'error', message: friendly(e) })
  })

  handle('delivery.updateStatus', () => status)
  handle('delivery.checkUpdates', () => check())
  handle('delivery.installUpdate', () => updateNow())
  handle('delivery.updateConfig', () => config())
  handle('delivery.setUpdateConfig', (patch) => {
    const before = config()
    const oldToken = getSecret(TOKEN_ACCOUNT)
    if (patch.channel) settings.set('updateChannel', patch.channel)
    if (patch.repo !== undefined) {
      const r = patch.repo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '')
      settings.set('updateRepo', REPO_PATTERN.test(r) ? r : '')
    }
    if (patch.token !== undefined) setSecret(TOKEN_ACCOUNT, patch.token?.trim() || null)
    const after = config()
    if (before.repo !== after.repo || before.channel !== after.channel || oldToken !== getSecret(TOKEN_ACCOUNT)) {
      configRevision++
      if (app.isPackaged && !busy()) {
        releaseUrl = undefined
        setStatus({ state: 'idle', newVersion: undefined, percent: undefined, message: undefined, checkedAt: undefined })
      }
    }
    return after
  })

  if (app.isPackaged) {
    setTimeout(() => { if (status.state === 'idle') void check() }, 15_000)
    setInterval(() => void check(), CHECK_EVERY_MS)
  }
}
