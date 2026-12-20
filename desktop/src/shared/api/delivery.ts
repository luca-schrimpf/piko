// Delivery module (agent F): auto-update and the setup assistant.

export type UpdateState = 'disabled' | 'idle' | 'checking' | 'available' | 'downloading' | 'installing' | 'none' | 'error'
export interface UpdateStatus {
  state: UpdateState
  version: string
  /** The newer version, when one was found. */
  newVersion?: string
  action?: 'install' | 'release'
  /** 0–100 while downloading. */
  percent?: number
  message?: string
  /** ISO time of the last check. */
  checkedAt?: string
}
export interface UpdateConfig {
  channel: 'stable' | 'beta'
  /** "owner/repo" of the repository whose releases are used; empty = the default (luca-schrimpf/piko). */
  repo: string
  /** A GitHub token is saved (needed when the releases repository is private). */
  hasToken: boolean
  defaultRepo: string
}
export type TerminalCommand = 'installClaude' | 'claudeLogin' | 'claudeSetupToken' | 'installCodex' | 'codexLogin'

export interface SetupStatus {
  platform: NodeJS.Platform
  claude: { installed: boolean; version: string | null; loggedIn: boolean; usesSubscription: boolean; detail: string }
  /** A token from `claude setup-token` is saved. */
  hasToken: boolean
  codex: { installed: boolean; loggedIn: boolean; usesChatGPT: boolean }
  node: boolean
  /** Which API keys are saved. */
  keys: { anthropic: boolean; openai: boolean; elevenlabs: boolean }
  /** The commands to copy, per platform. */
  commands: Record<TerminalCommand, string>
}

declare module '../ipc' {
  interface Api {
    'delivery.updateStatus': () => Promise<UpdateStatus>
    'delivery.checkUpdates': () => Promise<UpdateStatus>
    /** Installs the available update and restarts, or opens its GitHub release. */
    'delivery.installUpdate': () => Promise<void>
    'delivery.updateConfig': () => Promise<UpdateConfig>
    'delivery.setUpdateConfig': (patch: { channel?: 'stable' | 'beta'; repo?: string; token?: string | null }) => Promise<UpdateConfig>

    'delivery.setupStatus': () => Promise<SetupStatus>
    /** Saves the long-lived token of `claude setup-token`. Resolves to an error text, or null when saved. */
    'delivery.saveClaudeToken': (token: string) => Promise<string | null>
    /** Opens a terminal window (Terminal.app / PowerShell) running one of the fixed setup commands. */
    'delivery.openTerminal': (command: TerminalCommand) => Promise<void>
  }
  interface Events {
    'delivery.update': UpdateStatus
  }
}
export {}
