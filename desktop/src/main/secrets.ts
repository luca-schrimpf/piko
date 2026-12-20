import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { handle } from './ipc'

// Replaces the Mac Keychain (KeychainStore.swift). Values are encrypted with the OS (Keychain on Mac, DPAPI on
// Windows) and kept in userData/secrets.json. Account names stay the same as in the Swift app
// (API keys: "anthropic", "openai", "elevenlabs" = Provider.rawValue / Speech.elevenAccount; "claudeCodeOAuthToken").

const file = (): string => join(app.getPath('userData'), 'secrets.json')
let cache: Record<string, string> | null = null

function load(): Record<string, string> {
  if (cache) return cache
  cache = existsSync(file()) ? (JSON.parse(readFileSync(file(), 'utf8')) as Record<string, string>) : {}
  return cache
}

function save(): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(file(), JSON.stringify(cache ?? {}, null, 1), { mode: 0o600 })
}

export function getSecret(account: string): string | null {
  const enc = load()[account]
  if (!enc) return null
  try {
    const buf = Buffer.from(enc, 'base64')
    return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8')
  } catch { return null }
}

export function setSecret(account: string, value: string | null): void {
  const all = load()
  if (value === null || value === '') delete all[account]
  else all[account] = (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(value) : Buffer.from(value, 'utf8')).toString('base64')
  save()
}

export function registerSecrets(): void {
  handle('secrets.get', (a) => getSecret(a))
  handle('secrets.set', (a, v) => setSecret(a, v))
  handle('secrets.has', (a) => !!getSecret(a))
}
