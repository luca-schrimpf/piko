import { powerMonitor, shell } from 'electron'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, watch, writeFileSync, copyFileSync, type FSWatcher } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { PhoneInboxStatus } from '@shared/api/library'
import { newChat, newMessage, type Agent } from '@shared/models'
import { agents as agentsTable, chats as chatsTable, folders as foldersTable, messages as messagesTable, settings } from '../db'
import { broadcast } from '../ipc'
import { home, isMac, run, which } from '../platform'
import { watchVideo } from '../video/watch'
import { notify, plain } from './notify'
import { sharedFolderOf, workspaceOf, Workspace } from './workspace'

// "iPhone-Eingang" (Piko/Services/PhoneInbox.swift): a Kurzbefehl in the iPhone's share sheet drops a small file into
// iCloud Drive/Piko/Eingang; Piko picks it up, watches the video and files the notes in the chosen folder's knowledge.
// Orders from the phone can only watch videos and save notes, nothing else. Files that arrive while the computer
// sleeps are handled when it wakes up. Mac: iCloud Drive; Windows: iCloud für Windows (%USERPROFILE%\iCloudDrive).

export const ENABLED_KEY = 'phoneInboxEnabled'
const NO_FOLDER = 'Ohne Ordner'
const CHAT_TITLE = '📱 Vom iPhone'

export const iCloudDrive = (): string => (isMac ? join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs') : join(home, 'iCloudDrive'))
const root = (): string => join(iCloudDrive(), 'Piko')
const inbox = (): string => join(root(), 'Eingang')
const failedDir = (): string => join(inbox(), 'Fehlgeschlagen')
const answers = (): string => join(root(), 'Antworten')
/** One folder name per line, read by the Kurzbefehl for its "In welchen Ordner?" list. */
const folderList = (): string => join(root(), 'Ordner.txt')

export const isAvailable = (): boolean => existsSync(iCloudDrive())
// Off until switched on: the iPhone inbox is one shared iCloud folder, and on a Mac that also runs the Swift app
// both would grab the same jobs and rewrite Ordner.txt. Turn it on in Einstellungen → iPhone & Start.
const isEnabled = (): boolean => settings.get<boolean>(ENABLED_KEY, false) === true

let current: string | null = null
let watcher: FSWatcher | null = null
let debounce: NodeJS.Timeout | null = null
let started = false

const setCurrent = (v: string | null): void => { current = v; broadcast('library.phone.changed', { current }) }

export function phoneStatus(): PhoneInboxStatus {
  return { available: isAvailable(), enabled: isEnabled(), root: root(), inbox: inbox(), current }
}

export function startPhoneInbox(): void {
  if (started) return
  started = true
  setInterval(() => { ensureWatcher(); tick() }, 15_000)
  // iCloud needs a moment after waking.
  powerMonitor.on('resume', () => setTimeout(tick, 10_000))
  setTimeout(() => { ensureWatcher(); tick() }, 4_000)
}

/** Reacts to new files right away; polling stays as the safety net (watching iCloud folders isn't always reliable). */
function ensureWatcher(): void {
  if (watcher || !isEnabled() || !isAvailable()) return
  try {
    mkdirSync(inbox(), { recursive: true })
    watcher = watch(inbox(), () => {
      if (debounce) clearTimeout(debounce)
      debounce = setTimeout(tick, 4_000)
    })
    watcher.on('error', () => { watcher?.close(); watcher = null })
  } catch { watcher = null }
}

export function revealInbox(): void {
  try { mkdirSync(inbox(), { recursive: true }) } catch { /* iCloud off */ }
  tick()
  void shell.openPath(inbox())
}

// MARK: Watching

export function tick(): void {
  if (!isEnabled() || !isAvailable() || current) return
  try {
    mkdirSync(inbox(), { recursive: true })
    mkdirSync(answers(), { recursive: true })
  } catch { return }
  writeFolderList()
  const ready: { path: string; created: number }[] = []
  for (const name of readdirSync(inbox())) {
    const path = join(inbox(), name)
    // Not downloaded yet (Mac): ".Name.json.icloud" stands in for it.
    if (name.startsWith('.') && name.endsWith('.icloud')) {
      download(join(inbox(), name.slice(1, -'.icloud'.length)))
      continue
    }
    if (name.startsWith('.') || name.toLowerCase() === 'desktop.ini') continue
    let st
    try { st = statSync(path) } catch { continue }
    if (st.isDirectory()) continue
    // Still being written by iCloud.
    if (st.mtimeMs > Date.now() - 3_000) continue
    ready.push({ path, created: st.birthtimeMs || st.mtimeMs })
  }
  const next = ready.sort((a, b) => a.created - b.created)[0]
  if (!next) { pruneAnswers(); return }
  void processFile(next.path)
}

/** Mac only: asks iCloud to download a placeholder (brctl). iCloud für Windows downloads on access. */
function download(file: string): void {
  if (!isMac) return
  const brctl = which('brctl', { extra: ['/usr/bin/brctl'] })
  if (brctl) void run(brctl, ['download', file], { timeoutMs: 60_000 }).catch(() => undefined)
}

/** Rewrites Ordner.txt only when the folders changed, so iCloud doesn't sync it every 15 seconds. */
function writeFolderList(): void {
  const text = [NO_FOLDER, ...foldersTable.list().map((f) => f.name)].join('\n') + '\n'
  let old: string | null = null
  try { old = readFileSync(folderList(), 'utf8') } catch { /* none */ }
  if (old !== text) try { writeFileSync(folderList(), text, 'utf8') } catch { /* iCloud busy */ }
}

/** Answers older than 30 days go. */
function pruneAnswers(): void {
  const limit = Date.now() - 30 * 86_400_000
  try {
    for (const name of readdirSync(answers())) {
      const p = join(answers(), name)
      try { const st = statSync(p); if ((st.birthtimeMs || st.mtimeMs) < limit) rmSync(p, { force: true }) } catch { /* gone */ }
    }
  } catch { /* none */ }
}

// MARK: Reading an order

interface Job { source: string; folder: string; note: string }

const firstLink = (text: string): string | null => text.match(/https?:\/\/[^\s<>"'„“]+/i)?.[0]?.replace(/[.,;:!?)\]]+$/, '') ?? null

/** A JSON dictionary from the Kurzbefehl ({"link", "ordner", "notiz"}), or plain text with a link in it. */
export function parseOrder(data: string): Job | null {
  const job: Job = { source: '', folder: '', note: '' }
  let dict: Record<string, unknown> | null = null
  try { const o = JSON.parse(data) as unknown; if (o && typeof o === 'object' && !Array.isArray(o)) dict = o as Record<string, unknown> } catch { /* text */ }
  if (dict) {
    const value = (names: string[]): string => {
      for (const [k, raw] of Object.entries(dict)) {
        if (!names.includes(k.toLowerCase())) continue
        if (typeof raw === 'string') return raw
        if (Array.isArray(raw)) { const f = raw.find((x) => typeof x === 'string'); if (f) return f as string }
      }
      return ''
    }
    job.source = value(['link', 'url', 'source', 'quelle', 'video'])
    job.folder = value(['ordner', 'folder'])
    job.note = value(['notiz', 'note', 'focus', 'fokus', 'hinweis'])
  } else {
    const rest: string[] = []
    for (const line of data.split('\n').map((l) => l.trim()).filter(Boolean)) {
      if (line.toLowerCase().startsWith('ordner:')) job.folder = line.slice('ordner:'.length)
      else rest.push(line)
    }
    const joined = rest.join('\n')
    job.source = firstLink(joined) ?? ''
    job.note = job.source ? joined.replace(job.source, '') : joined
  }
  // Shared text often wraps the link ("Schau mal: https://vm.tiktok.com/…").
  const t = job.source.trim()
  job.source = t.startsWith('http') && !t.includes(' ') ? t : (firstLink(t) ?? '')
  job.folder = job.folder.trim()
  job.note = job.note.trim()
  return job.source ? job : null
}

// MARK: Working

function mainAgent(): Agent | null {
  const all = agentsTable.list()
  return all.find((a) => a.isMain) ?? all[0] ?? null
}

/** Markdown files in `dirs`, with their modification time. */
function snapshot(dirs: string[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const d of dirs) {
    try { for (const n of readdirSync(d)) if (extname(n).toLowerCase() === '.md') m.set(join(d, n), statSync(join(d, n)).mtimeMs) } catch { /* none */ }
  }
  return m
}

async function processFile(file: string): Promise<void> {
  let data: string
  try { data = readFileSync(file, 'utf8') } catch { return }
  const job = parseOrder(data)
  const main = mainAgent()
  if (!job) { fail(file, 'In der Datei war kein Link zu finden.', null, main); return }

  // Where it goes: the folder's shared knowledge, or the main agent's own.
  const folder = !job.folder || job.folder === NO_FOLDER ? null
    : foldersTable.list().find((f) => f.name.toLocaleLowerCase('de') === job.folder.toLocaleLowerCase('de')) ?? null
  const agent = folder ? (agentsTable.list().filter((a) => a.folderId === folder.id).sort((a, b) => a.sortIndex - b.sortIndex)[0] ?? main) : main
  let workspace: Workspace, place: string
  if (folder) {
    const space = sharedFolderOf(folder)
    workspace = new Workspace(space.root, space, 'iPhone')
    place = `Ordner „${folder.name}“`
  } else if (main) {
    workspace = workspaceOf(main)
    place = main.name
  } else {
    fail(file, 'Es gibt noch keinen Agenten, bei dem Piko das Wissen ablegen kann.', job, null)
    return
  }
  if (!agent) { fail(file, 'Es gibt noch keinen Agenten, bei dem Piko das Wissen ablegen kann.', job, null); return }
  const knowledge = workspace.shared?.knowledge ?? workspace.knowledge
  const unknownFolder = !folder && !!job.folder && job.folder !== NO_FOLDER

  setCurrent(basename(file))
  try {
    workspace.prepare()
    mkdirSync(knowledge, { recursive: true })
    // Where the video tool may put its notes: straight into the knowledge, or "Video-Notizen" of the workspace.
    const notesDirs = [knowledge, join(workspace.root, 'Video-Notizen'), join(workspaceOf(agent).root, 'Video-Notizen'),
      ...(workspaceOf(agent).shared ? [join(workspaceOf(agent).shared!.root, 'Video-Notizen')] : [])]
    const before = snapshot(notesDirs)
    const chat = logChat(agent)
    let text: string
    const cost = 0, modelID: string | null = null
    // Like the Mac app: only the video tool runs, no other tools, no questions.
    logRequest(chat, job)
    const result = await watchVideo({ source: job.source, focus: job.note, language: '' }, agent, {
      signal: AbortSignal.timeout(45 * 60_000), progress: () => undefined, notesFolder: knowledge, workspace: workspace.root
    })
    text = result.text

    // Find the notes file and file it into the knowledge.
    const fresh = [...snapshot(notesDirs).entries()].filter(([p, t]) => (before.get(p) ?? -1) < t).map(([p]) => p)
    let saved = result.savedFile ?? fresh.find((p) => p.startsWith(knowledge)) ?? null
    if (!saved && fresh[0]) {
      let target = join(knowledge, basename(fresh[0])), n = 2
      while (existsSync(target)) target = join(knowledge, `${basename(fresh[0], '.md')} ${n++}.md`)
      try { renameSync(fresh[0], target) } catch { copyFileSync(fresh[0], target) }
      saved = target
    }
    rmSync(file, { force: true })
    const savedName = saved ? basename(saved) : ''
    let headline = savedName ? `Gespeichert in ${place} → Wissen/${savedName}` : 'Notizen geschrieben (Speichern hat nicht geklappt).'
    if (unknownFolder) headline += ` (Den Ordner „${job.folder}“ gibt es nicht, darum bei ${place}.)`
    logAnswer(chat, `**${headline}**\n\n${text}`, cost, modelID)
    // The notes file starts with the date already; the answer's own stamp has it too.
    const title = (savedName ? basename(savedName, '.md') : 'Video').replace(/^\d{4}-\d{2}-\d{2} /, '')
    writeAnswer(title, `✅ ${headline}\n\nQuelle: ${job.source}\n\n${text}\n`)
    notify(`Vom iPhone: ${place}`, plain(text).slice(0, 200), agent.id, chat)
  } catch (e) {
    fail(file, e instanceof Error ? e.message : String(e), job, agent)
  } finally {
    setCurrent(null)
  }
  // More waiting? Don't wait for the next tick.
  setTimeout(tick, 1_000)
}

/** The order goes to "Fehlgeschlagen" (so it isn't tried again and again), the reason to "Antworten". */
function fail(file: string, reason: string, job: Job | null, agent: Agent | null): void {
  try {
    mkdirSync(failedDir(), { recursive: true })
    let target = join(failedDir(), basename(file))
    if (existsSync(target)) target = join(failedDir(), `${crypto.randomUUID().slice(0, 6)} ${basename(file)}`)
    renameSync(file, target)
  } catch { rmSync(file, { force: true }) }
  writeAnswer('Fehler', `❌ Hat nicht geklappt: ${reason}\n\nQuelle: ${job?.source ?? '–'}\n`)
  if (job && agent) {
    const chat = logChat(agent)
    if (!messagesTable.list(chat).some((m) => m.role === 'user' && m.text.includes(job.source))) logRequest(chat, job)
    logAnswer(chat, `Hat nicht geklappt: ${reason}`, 0, null)
  }
  notify('Vom iPhone: hat nicht geklappt', reason.slice(0, 200), agent?.id)
}

function writeAnswer(title: string, text: string): void {
  const d = new Date(), z = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}-${z(d.getMinutes())}`
  const cleaned = title.replace(/[/\\:?*"<>|\n]/g, ' ').slice(0, 60)
  try {
    mkdirSync(answers(), { recursive: true })
    writeFileSync(join(answers(), `${stamp} ${cleaned}.md`), text, 'utf8')
  } catch { /* iCloud off */ }
}

/** The agent's "📱 Vom iPhone" chat (made on first use). */
function logChat(agent: Agent): string {
  const existing = chatsTable.list(agent.id).find((c) => c.title === CHAT_TITLE)
  return existing?.id ?? chatsTable.put(newChat({ agentId: agent.id, title: CHAT_TITLE })).id
}

function logRequest(chatId: string, job: Job): void {
  let request = `**Vom iPhone:** ${job.source}`
  if (job.folder) request += `\nOrdner: ${job.folder}`
  if (job.note) request += `\nNotiz: ${job.note}`
  messagesTable.put(newMessage({ chatId, role: 'user', text: request }))
}

/** The cost counts for stats and budget. */
function logAnswer(chatId: string, text: string, cost: number, modelID: string | null): void {
  messagesTable.put(newMessage({ chatId, role: 'assistant', text, costUSD: cost, modelID }))
}
