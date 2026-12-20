import { clipboard, globalShortcut, shell, systemPreferences } from 'electron'
import { readFileSync } from 'node:fs'
import { basename, extname } from 'node:path'
import type { DictationShortcut, DictationStatus } from '@shared/api/voice'
import { dictationAccelerator, dictationShortcutLabel, voiceKeys } from '@shared/api/voice'
import { agents, settings } from '../db'
import { isMac, isWin, run } from '../platform'
import { complete } from '../runtime/service'
import { transcriptionPieces } from './audio'
import { hostCall, onLevel } from './host'
import * as rules from './rules'
import { stopSpeaking } from './speaker'
import { listenEngine, noEngineMessage, transcribeLocal, transcribeLocalBytes, warmListen } from './listen'
import { transcribeBytes } from './tts'
import { hideWidget, showWidget, updateWidget, type WidgetState } from './widget'

// Dictation anywhere (VoiceMemo.swift) and smart dictation (DictationCleanup.swift).
// Differences to the Mac app: globalShortcut only reports the press, not the release, so the shortcut toggles
// (press to start, press again to insert: the Mac app's "tap" mode). Speech recognition is Whisper on this computer
// (listen.ts, free and offline like SFSpeechRecognizer) or, if chosen, OpenAI's gpt-4o-transcribe; either way the
// words appear when you stop, not while you speak.
// Cleanup uses complete() (Claude Haiku) instead of Apple Intelligence.

const cleanupModel = 'claude-haiku-5-5'

// MARK: - Smart dictation

export function vocabulary(): string[] {
  const own = rules.parseVocabulary(settings.get<string>(voiceKeys.smartDictationVocabulary, '') ?? '')
  const seen = new Set<string>()
  return ['Piko', ...agents.list().map((a) => a.name), ...own].filter((w) => { const k = w.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true })
}

const smartEnabled = (): boolean => settings.get<boolean>(voiceKeys.smartDictation, true) !== false
const usesAppStyle = (): boolean => settings.get<boolean>(voiceKeys.smartDictationAppStyle, true) !== false

function styleFor(app: string | null): rules.Style {
  const s = rules.styleFor(app)
  // Code and terminals always stay word for word; the other styles only when the user wants them.
  return s === 'literal' || usesAppStyle() ? s : 'neutral'
}

export const willClean = (raw: string, app: string | null): boolean => smartEnabled() && rules.worthCleaning(raw) && styleFor(app) !== 'literal'

/** The tidied text, or `raw` (with only the name fixes) when smart dictation is off, fails or takes too long. */
export async function cleanup(raw: string, app: string | null = null): Promise<{ text: string; cleaned: boolean }> {
  const words = vocabulary()
  const named = rules.applyVocabulary(raw, words)
  if (!willClean(raw, app)) return { text: named, cleaned: false }
  // Settings → "Aufräumen mit": the API key (fast) or the subscription (no key, a few seconds). "mac" from the Swift app reads as the subscription.
  const viaAPI = settings.get<string>(voiceKeys.smartDictationEngine, '') === 'claudeAPI'
  const timeoutMs = viaAPI ? 6_000 : 15_000
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const answer = await Promise.race([
      complete({ system: rules.fullInstructions, prompt: rules.prompt(named, styleFor(app), words), modelID: cleanupModel, maxTokens: 2048, signal: ctl.signal, prefer: viaAPI ? 'api' : 'abo' }),
      new Promise<null>((resolve) => ctl.signal.addEventListener('abort', () => resolve(null), { once: true }))
    ])
    const cleaned = answer ? rules.accept(named, answer) : null
    return cleaned ? { text: rules.applyVocabulary(cleaned, words), cleaned: cleaned !== named } : { text: named, cleaned: false }
  } catch {
    return { text: named, cleaned: false }
  } finally { clearTimeout(timer) }
}

// MARK: - Speech to text

const mimeOf = (path: string): string => ({ '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.webm': 'audio/webm', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.mp4': 'video/mp4' } as Record<string, string>)[extname(path).toLowerCase()] ?? 'application/octet-stream'

export async function transcribeRecording(data: Uint8Array, mime: string): Promise<string> {
  const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : 'webm'
  const prompt = vocabulary().join(', ')
  const engine = listenEngine()
  if (engine === 'local') return transcribeLocalBytes(data, ext, { prompt })
  if (engine === 'openai') return transcribeBytes(data, `diktat.${ext}`, mime.split(';')[0] || 'audio/webm', { prompt })
  throw new Error(noEngineMessage)
}

/** Any audio or video file → text (long files in 10-minute pieces). */
export async function transcribeFile(path: string, opts: { language?: string; signal?: AbortSignal } = {}): Promise<string> {
  const engine = listenEngine()
  if (engine === 'local') return transcribeLocal(path, { language: opts.language, signal: opts.signal })
  if (!engine) throw new Error(noEngineMessage)
  const { files, cleanup: done } = await transcriptionPieces(path)
  try {
    const texts: string[] = []
    for (const f of files) {
      if (opts.signal?.aborted) throw new DOMException('abgebrochen', 'AbortError')
      texts.push(await transcribeBytes(readFileSync(f), basename(f), mimeOf(f), { language: opts.language, signal: opts.signal }))
    }
    return texts.filter(Boolean).join(' ')
  } finally { done() }
}

// MARK: - Inserting text

/** Mac: Piko may send ⌘V (Bedienungshilfen). Windows needs no permission. */
export const isTrusted = (): boolean => (isMac ? systemPreferences.isTrustedAccessibilityClient(false) : true)
export function requestTrust(): void {
  if (!isMac) return
  systemPreferences.isTrustedAccessibilityClient(true)
  void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility')
}

/** Pastes into the focused field of the frontmost app and puts the old clipboard back afterwards. */
export async function paste(text: string): Promise<boolean> {
  // Electron 45: the async clipboard (ClipboardItem), which also keeps images and rich text.
  const saved = await clipboard.read().catch(() => [] as Electron.ClipboardItem[])
  await clipboard.writeText(text)
  let ok = false
  try {
    if (isMac) {
      if (!isTrusted()) return false
      const r = await run('osascript', ['-e', 'tell application "System Events" to keystroke "v" using command down'], { timeoutMs: 5000 })
      ok = r.code === 0
    } else if (isWin) {
      const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait("^v")'], { timeoutMs: 8000 })
      ok = r.code === 0
    }
  } catch { ok = false }
  if (ok) {
    // Give the app time to read the clipboard, then restore it (unless something else was copied meanwhile).
    setTimeout(() => {
      void (async () => {
        if ((await clipboard.readText()) !== text || !saved.length) return
        await clipboard.write(saved).catch(() => undefined)
      })()
    }, 800)
  }
  return ok
}

/** The app the text goes into: bundle id on the Mac, process name on Windows (for the writing style). */
async function frontmostApp(): Promise<string | null> {
  try {
    if (isMac) {
      const front = (await run('lsappinfo', ['front'], { timeoutMs: 2000 })).stdout.trim()
      if (!front) return null
      const info = (await run('lsappinfo', ['info', '-only', 'bundleid', front], { timeoutMs: 2000 })).stdout
      return info.match(/"CFBundleIdentifier"="([^"]+)"/)?.[1] ?? null
    }
    if (isWin) {
      const ps = `Add-Type @"
using System; using System.Runtime.InteropServices;
public class PikoFg { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); }
"@
$p = 0; [void][PikoFg]::GetWindowThreadProcessId([PikoFg]::GetForegroundWindow(), [ref]$p); (Get-Process -Id $p).ProcessName`
      const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeoutMs: 6000 })
      return r.stdout.trim().split(/\r?\n/).pop()?.toLowerCase() || null
    }
  } catch { /* unknown */ }
  return null
}

// MARK: - Voice memo (the shortcut)

type Phase = 'idle' | 'listening' | 'finishing' | 'cleaning' | 'notice'
let phase: Phase = 'idle'
let session = 0
let levels: number[] = []
let lastLoud = 0
let silenceTimer: NodeJS.Timeout | null = null
let noticeTimer: NodeJS.Timeout | null = null
let targetApp: Promise<string | null> = Promise.resolve(null)
let stopLevel: (() => void) | null = null

const currentShortcut = (): DictationShortcut => {
  const s = settings.get<string>(voiceKeys.dictationShortcut, 'optionD')
  return (['optionD', 'controlOptionD', 'commandD', 'off'].includes(s) ? s : 'optionD') as DictationShortcut
}
const keysLabel = (): string => dictationShortcutLabel(currentShortcut(), process.platform).replace(' ', '')
const color = (): string => agents.main()?.colorHex || '#E8A549'

function widget(caption: string): WidgetState {
  return { phase: phase === 'idle' ? 'listening' : phase, caption, color: color(), levels }
}

function notice(text: string, seconds: number): void {
  phase = 'notice'
  void showWidget(widget(text))
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { if (phase === 'notice') { phase = 'idle'; hideWidget() } }, seconds * 1000)
}

function clearTimers(): void {
  if (silenceTimer) clearInterval(silenceTimer)
  silenceTimer = null
  stopLevel?.()
  stopLevel = null
}

export function pressed(): void {
  if (phase === 'listening') { void finish(); return }
  if (phase === 'finishing' || phase === 'cleaning') return
  void start()
}

async function start(): Promise<void> {
  const my = ++session
  if (noticeTimer) clearTimeout(noticeTimer)
  stopSpeaking()
  if (!listenEngine()) { notice(noEngineMessage, 8); return }
  warmListen()
  if (isMac && systemPreferences.getMediaAccessStatus('microphone') !== 'granted') {
    const ok = await systemPreferences.askForMediaAccess('microphone')
    if (!ok) { notice('Piko darf das Mikrofon nicht nutzen. Erlaube es in Systemeinstellungen → Datenschutz & Sicherheit → Mikrofon.', 6); return }
  }
  phase = 'listening'
  levels = Array(56).fill(0)
  lastLoud = Date.now()
  targetApp = frontmostApp()
  const caption = `Sprich … ${keysLabel()} drücken zum Einfügen`
  void showWidget(widget(caption))
  stopLevel = onLevel((l) => {
    levels = [...levels.slice(1), l]
    if (l > 0.08) lastLoud = Date.now()
    updateWidget(widget(caption))
  })
  try {
    await hostCall('recStart')
  } catch (e) {
    clearTimers()
    if (session === my) notice(`Mikrofon konnte nicht starten: ${(e as Error).message}`, 5)
    return
  }
  const startedAt = Date.now()
  // Stops by itself after 12 s without speaking, and after 10 minutes in any case.
  silenceTimer = setInterval(() => {
    if (session !== my || phase !== 'listening') return
    if (Date.now() - lastLoud > 12_000 || Date.now() - startedAt > 600_000) void finish()
  }, 500)
}

async function finish(): Promise<void> {
  if (phase !== 'listening') return
  const my = session
  phase = 'finishing'
  clearTimers()
  updateWidget(widget('Piko schreibt mit …'))
  // A moment for the last word to arrive before the microphone closes.
  await new Promise((r) => setTimeout(r, 300))
  let rec: { data: Uint8Array; mime: string } | null = null
  try { rec = await hostCall<{ data: Uint8Array; mime: string } | null>('recStop') } catch { rec = null }
  if (session !== my) return
  if (!rec || rec.data.byteLength < 2000) { phase = 'idle'; hideWidget(); return }
  let heard = ''
  try {
    heard = (await transcribeRecording(rec.data, rec.mime)).trim()
  } catch (e) {
    if (session === my) notice((e as Error).message, 6)
    return
  }
  if (session !== my) return
  if (!heard) { phase = 'idle'; hideWidget(); return }
  const app = await targetApp
  if (willClean(heard, app)) { phase = 'cleaning'; updateWidget(widget('Piko räumt auf …')) }
  const { text } = await cleanup(heard, app)
  if (session !== my) return
  phase = 'idle'
  hideWidget()
  const ok = await paste(text)
  if (!ok) {
    await clipboard.writeText(text)
    if (isMac && !isTrusted()) {
      requestTrust()
      notice('In der Zwischenablage – mit ⌘V einfügen. Zum direkten Einfügen erlaube Piko unter Bedienungshilfen.', 6)
    } else notice(`In der Zwischenablage – mit ${isMac ? '⌘V' : 'Strg+V'} einfügen.`, 3)
  }
}

// MARK: - Shortcut

let registered = ''
let conflict = false

export function applyShortcut(): DictationStatus {
  if (registered) { try { globalShortcut.unregister(registered) } catch { /* gone */ } }
  registered = ''
  conflict = false
  const s = currentShortcut()
  const acc = dictationAccelerator(s)
  if (acc) {
    try {
      if (globalShortcut.register(acc, pressed)) registered = acc
      else conflict = true
    } catch { conflict = true }
  }
  return dictationStatus()
}

export function dictationStatus(): DictationStatus {
  const s = currentShortcut()
  return { accelerator: registered, label: dictationShortcutLabel(s, process.platform), conflict, trusted: isTrusted(), engine: listenEngine() }
}
