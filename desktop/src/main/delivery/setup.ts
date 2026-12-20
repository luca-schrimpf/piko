import { existsSync, readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { handle } from '../ipc'
import { getSecret, setSecret } from '../secrets'
import { home, isMac, isWin, run, which } from '../platform'
import type { SetupStatus, TerminalCommand } from '@shared/api/delivery'

// Same account names as the Swift KeychainStore: provider raw values and "elevenlabs", "claudeCodeOAuthToken".
const TOKEN_ACCOUNT = 'claudeCodeOAuthToken'

const COMMANDS: Record<TerminalCommand, string> = {
  installClaude: isWin ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash',
  claudeLogin: 'claude auth login',
  claudeSetupToken: 'claude setup-token',
  installCodex: 'npm install -g @openai/codex',
  codexLogin: 'codex login'
}

function claudePath(): string | null {
  return which('claude', { extra: isWin ? [join(home, '.local', 'bin', 'claude.exe')] : [join(home, '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'] })
}

function codexLogin(): { loggedIn: boolean; usesChatGPT: boolean } {
  try {
    const dir = process.env.CODEX_HOME || join(home, '.codex')
    const f = join(dir, 'auth.json')
    if (!existsSync(f)) return { loggedIn: false, usesChatGPT: false }
    const j = JSON.parse(readFileSync(f, 'utf8')) as { OPENAI_API_KEY?: string; tokens?: Record<string, unknown> }
    const chatGPT = !!(j.tokens?.refresh_token || j.tokens?.access_token || j.tokens?.id_token)
    return { loggedIn: chatGPT || !!j.OPENAI_API_KEY?.trim(), usesChatGPT: chatGPT }
  } catch { return { loggedIn: false, usesChatGPT: false } }
}

async function setupStatus(): Promise<SetupStatus> {
  const claude = { installed: false, version: null as string | null, loggedIn: false, usesSubscription: false, detail: '' }
  const exe = claudePath()
  if (exe) {
    claude.installed = true
    try { claude.version = (await run(exe, ['--version'], { timeoutMs: 15_000 })).stdout.trim().split('\n')[0] || null } catch { /* installed, but no answer */ }
    try {
      const env = { ...process.env }
      delete env.ANTHROPIC_API_KEY
      const token = getSecret(TOKEN_ACCOUNT)?.trim()
      if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token
      const r = await run(exe, ['auth', 'status'], { timeoutMs: 20_000, env })
      const j = JSON.parse(r.stdout) as { loggedIn?: boolean; authMethod?: string }
      const method = (j.authMethod ?? '').toLowerCase()
      claude.loggedIn = !!j.loggedIn
      claude.usesSubscription = claude.loggedIn && !method.includes('api') && !method.includes('console')
      claude.detail = method
    } catch { /* not parseable: treat as not signed in */ }
  }
  const codexExe = which('codex')
  return {
    platform: process.platform,
    claude,
    hasToken: !!getSecret(TOKEN_ACCOUNT),
    codex: { installed: !!codexExe, ...codexLogin() },
    node: !!which('node'),
    keys: { anthropic: !!getSecret('anthropic'), openai: !!getSecret('openai'), elevenlabs: !!getSecret('elevenlabs') },
    commands: COMMANDS
  }
}

function openTerminal(id: TerminalCommand): void {
  const cmd = COMMANDS[id]
  if (!cmd) return
  if (isWin) {
    // detached = its own console window on Windows; -NoExit keeps it open after the command.
    spawn('powershell.exe', ['-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', cmd], { detached: true, stdio: 'ignore', windowsHide: false }).unref()
  } else if (isMac) {
    const esc = cmd.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    spawn('osascript', ['-e', 'tell application "Terminal" to activate', '-e', `tell application "Terminal" to do script "${esc}"`], { detached: true, stdio: 'ignore' }).unref()
  }
}

export function startSetup(): void {
  handle('delivery.setupStatus', () => setupStatus())
  handle('delivery.saveClaudeToken', (token) => {
    const t = token.trim()
    if (!t) { setSecret(TOKEN_ACCOUNT, null); return null }
    if (!t.startsWith('sk-ant-oat') || /\s/.test(t)) return 'Das sieht nicht nach einem Token aus „claude setup-token“ aus (beginnt mit sk-ant-oat).'
    setSecret(TOKEN_ACCOUNT, t)
    return null
  })
  handle('delivery.openTerminal', (c) => openTerminal(c))
}
