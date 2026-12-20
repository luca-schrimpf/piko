import { app } from 'electron'
import { spawn, execFileSync, type SpawnOptions } from 'node:child_process'
import { existsSync, mkdirSync, accessSync, constants } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export const isWin = process.platform === 'win32'
export const isMac = process.platform === 'darwin'
export const home = homedir()

/** ~/Piko: the agents' workspaces and shared knowledge (same place as the Mac app, so both see the same files). */
export function pikoRoot(): string {
  const p = join(home, 'Piko')
  mkdirSync(p, { recursive: true })
  return p
}

/** "~/…" for display. */
export const displayPath = (p: string): string => (p.startsWith(home) ? '~' + p.slice(home.length) : p)

/**
 * GUI apps on the Mac don't get the login shell's PATH (Homebrew, ~/.local/bin, npm). Read it once at start so
 * `claude`, `codex`, `ffmpeg`, `yt-dlp`, `node` are found like in the Terminal. On Windows PATH is already right,
 * but npm's and the Claude installer's folders are added in case the user installed them after login.
 */
export function fixPath(): void {
  const extra: string[] = []
  if (isMac) {
    try {
      const shell = process.env.SHELL || '/bin/zsh'
      const out = execFileSync(shell, ['-ilc', 'printf "__PIKO__%s" "$PATH"'], { encoding: 'utf8', timeout: 5000 })
      const p = out.split('__PIKO__').pop()?.trim()
      if (p) process.env.PATH = p
    } catch { /* keep the default */ }
    extra.push(join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', join(home, '.npm-global/bin'), join(home, '.bun/bin'))
  } else if (isWin) {
    const appData = process.env.APPDATA ?? join(home, 'AppData', 'Roaming')
    const local = process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local')
    extra.push(join(home, '.local', 'bin'), join(appData, 'npm'), join(local, 'Microsoft', 'WinGet', 'Links'),
      join(local, 'Programs', 'claude'), join(home, '.bun', 'bin'))
  }
  const parts = (process.env.PATH ?? '').split(delimiter)
  for (const e of extra) if (!parts.includes(e)) parts.push(e)
  process.env.PATH = parts.join(delimiter)
}

/** Bundled helper binaries (ffmpeg, yt-dlp …) live in resources/bin/<platform>-<arch> (see delivery module). */
export function bundledBin(name: string): string | null {
  const exe = isWin ? `${name}.exe` : name
  const base = app.isPackaged
    ? join(process.resourcesPath, 'bin')
    : join(app.getAppPath(), 'resources', 'bin', `${process.platform}-${process.arch}`)
  const p = join(base, exe)
  return existsSync(p) ? p : null
}

/** Finds a command like the shell would: bundled copy first (if `bundled`), then PATH, then `extra` candidates. */
export function which(name: string, opts: { bundled?: boolean; extra?: string[] } = {}): string | null {
  if (opts.bundled) { const b = bundledBin(name); if (b) return b }
  const exts = isWin ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').map((e) => e.toLowerCase()) : ['']
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  const candidates = [...dirs.flatMap((d) => exts.map((e) => join(d, name + e))), ...(opts.extra ?? [])]
  for (const c of candidates) {
    try { accessSync(c, isWin ? constants.F_OK : constants.X_OK); return c } catch { /* next */ }
  }
  return null
}

export interface RunResult { code: number | null; stdout: string; stderr: string; timedOut: boolean }

/**
 * Runs a program and collects its output. On Windows, .cmd/.bat shims (npm installs `claude.cmd`, `codex.cmd`)
 * need a shell; arguments are quoted for cmd.exe then. Use `onStdout` for streaming (JSON lines).
 */
export function run(file: string, args: string[], opts: SpawnOptions & {
  input?: string; timeoutMs?: number; signal?: AbortSignal; onStdout?: (chunk: string) => void; onStderr?: (chunk: string) => void
} = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const needsShell = isWin && /\.(cmd|bat)$/i.test(file)
    const quote = (a: string): string => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a)
    const child = needsShell
      ? spawn(quote(file), args.map(quote), { ...opts, shell: true, windowsHide: true })
      : spawn(file, args, { ...opts, windowsHide: true })
    let stdout = '', stderr = '', timedOut = false
    child.stdout?.setEncoding('utf8').on('data', (c: string) => { stdout += c; opts.onStdout?.(c) })
    child.stderr?.setEncoding('utf8').on('data', (c: string) => { stderr += c; opts.onStderr?.(c) })
    const kill = (): void => { try { isWin && child.pid ? spawn('taskkill', ['/pid', String(child.pid), '/t', '/f']) : child.kill('SIGTERM') } catch { /* gone */ } }
    const timer = opts.timeoutMs ? setTimeout(() => { timedOut = true; kill() }, opts.timeoutMs) : null
    opts.signal?.addEventListener('abort', kill, { once: true })
    child.on('error', (e) => { if (timer) clearTimeout(timer); reject(e) })
    child.on('close', (code) => { if (timer) clearTimeout(timer); resolve({ code, stdout, stderr, timedOut }) })
    if (opts.input !== undefined) child.stdin?.end(opts.input)
    else child.stdin?.end()
  })
}
