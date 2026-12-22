import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import type { Agent } from '@shared/models'
import { settings } from '../db'
import { isMac, isWin, run } from '../platform'
import { complete } from '../runtime/service'
import { transcribe } from '../voice/service'
import type { ToolContext, ToolSpec } from '../tools/registry'
import { agentRoot, agentSharedRoot, displayForAgent, fileSafe, uniquePath } from './paths'
import { clock, extractAudio, ffmpegPath, keyFrames, probe, ytDlpPath } from './ffmpeg'

// VideoTools.swift, "Video schauen": a link (TikTok, YouTube, Instagram …) or a video file → key frames and spoken text
// → notes with timestamps from a separate, cheap model call. Only the notes go back into the chat, never the pictures.
// Everything Piko downloads or extracts lives in a temporary folder that is deleted when the tool ends, also on errors.
// Differences to the Mac: no on-screen text recognition (Vision) – the model reads the text in the frames itself; the
// speech comes from the voice module's transcribe() without word timestamps.

const MAX_FRAMES = 40
const FRAME_SIDE = 768
const MAX_DURATION = 60 * 60

/** The model that looks at the frames (setting "videoAnalysisModelID", an Anthropic id), else Haiku. */
function analysisModel(agent: Agent): string[] {
  const chosen = String(settings.get('videoAnalysisModelID', '') ?? '')
  const id = /^claude-/.test(chosen) ? chosen : 'claude-haiku-5-5'
  // On "Claude (Abo)" the analysis goes through the subscription first; the other way is the fallback.
  return agent.modelID.startsWith('abo:') ? ['abo:' + id, id] : [id, 'abo:' + id]
}

const NOTES_SYSTEM = 'Du schaust dir Videos anhand von Standbildern mit Zeitstempeln und dem gesprochenen Text an und schreibst knappe, sachliche Notizen.'

function notesRequest(o: { duration: number; transcript: string; title: string; caption: string; source: string; focus: string; frameTimes: number[] }): string {
  const transcript = o.transcript ? o.transcript.slice(0, 60_000) : '(nichts Gesprochenes erkannt)'
  const frames = o.frameTimes.map((t, i) => `Bild ${i + 1} bei ${clock(t)}`).join('\n')
  return `Die ${o.frameTimes.length} angehängten Bilder sind Standbilder aus dem Video, in dieser Reihenfolge:
${frames}

Video: ${o.title || o.source}
Länge: ${clock(o.duration)}
${o.focus ? `Besonders achten auf: ${o.focus}\n` : ''}${o.caption && o.caption !== o.title ? `Caption bzw. Beschreibung unter dem Video (vom Ersteller; gehört zum Inhalt, oft mit Details, Listen oder Links, auf die das Video nur verweist):\n${o.caption.slice(0, 8000)}\n` : ''}
Gesprochener Text (automatisch erkannt, kann Fehler haben):
${transcript}

Schreib Notizen zu diesem Video auf Deutsch:
1. Ein bis zwei Sätze, worum es geht.
2. Die wichtigen Punkte in zeitlicher Reihenfolge als Liste, jeder mit Zeitstempel [m:ss]: was passiert, was gezeigt oder gesagt wird, Zahlen, Namen, Produkte, Schritte.
3. Falls passend: konkrete Infos zum Mitnehmen (Rezept, Anleitung, Links, Preise).
Halte dich an das, was in den Bildern, im Bildtext, im Gesprochenen und in der Caption wirklich vorkommt; rate nichts dazu. Verweist das Video auf die Caption, übernimm die Punkte daraus vollständig. Beschreibe Personen nur über das, was sie tun und sagen.
Antworte nur mit den Notizen.`
}

/** The video, its title and its caption (TikTok/Instagram text under the video, YouTube description). */
export async function download(url: string, folder: string, signal: AbortSignal): Promise<{ video: string; title: string; caption: string }> {
  const yt = ytDlpPath()
  if (!yt) {
    throw new Error('Zum Laden von Videos aus dem Netz braucht Piko das Programm yt-dlp. ' +
      (isWin ? 'Es kommt normalerweise mit Piko mit; sonst mit „winget install yt-dlp“ installieren.' : isMac ? 'Der Nutzer kann es im Terminal mit „brew install yt-dlp“ installieren.' : '') +
      ' Eine Videodatei auf dem Computer geht auch ohne.')
  }
  const ff = ffmpegPath()
  const args = ['--no-playlist', '--no-progress', '--no-part', '--no-cache-dir', '--no-mtime',
    '-f', 'b[ext=mp4][height<=720]/bv*[ext=mp4][height<=720]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b',
    '--merge-output-format', 'mp4', '--match-filter', `!is_live & duration < ${MAX_DURATION}`, '--max-filesize', '800M',
    '--print', 'after_move:title', '--write-description', '-o', join(folder, 'video.%(ext)s')]
  if (ff) args.push('--ffmpeg-location', dirname(ff))
  args.push(url)
  const r = await run(yt, args, { timeoutMs: 300_000, signal })
  const output = r.stdout + '\n' + r.stderr
  const files = readdirSync(folder)
  const video = files.find((f) => f.startsWith('video.') && !f.endsWith('.description'))
  if (!video) {
    const reason = output.split('\n').reverse().find((l) => l.includes('ERROR')) ?? output.slice(-400)
    if (reason.includes('does not pass filter')) throw new Error('Das Video ist länger als eine Stunde oder ein Livestream – das schaut Piko nicht an.')
    throw new Error(`Das Video konnte nicht geladen werden (privat, gelöscht oder gesperrt?). ${reason.trim()}`)
  }
  const title = r.stdout.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('WARNING') && !l.startsWith('ERROR')).pop() ?? ''
  const desc = files.find((f) => f.endsWith('.description'))
  const caption = desc ? readFileSync(join(folder, desc), 'utf8').trim() : ''
  return { video: join(folder, video), title, caption }
}

/** Temp folders from a run that crashed or was killed. */
function removeLeftovers(): void {
  const t = tmpdir()
  for (const n of readdirSync(t)) {
    if (!n.startsWith('piko-video-')) continue
    try { if (statSync(join(t, n)).mtimeMs < Date.now() - 3_600_000) rmSync(join(t, n), { recursive: true, force: true }) } catch { /* in use */ }
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms)
    p.then((v) => { clearTimeout(t); resolve(v) }, () => { clearTimeout(t); resolve(fallback) })
  })
}

/** Writes the notes to "Video-Notizen/<Datum> <Titel>.md" (in a sidebar folder: in the shared space). */
function saveNotes(notes: string, title: string, source: string, agent: Agent, folder?: string): string {
  const dir = folder ?? join(agentSharedRoot(agent) ?? agentRoot(agent), 'Video-Notizen')
  mkdirSync(dir, { recursive: true })
  const date = new Date().toISOString().slice(0, 10)
  const cleaned = fileSafe(title).slice(0, 60)
  const file = uniquePath(dir, `${date} ${title.trim() ? cleaned : 'Video'}.md`)
  writeFileSync(file, `# ${title || 'Video'}\n\nQuelle: ${source}\n\n${notes}\n`)
  return file
}

export interface WatchResult { text: string; savedFile: string | null }

/** Runs "Video schauen". `notesFolder` files the notes elsewhere (the phone inbox of module E). */
export async function watchVideo(args: { source: string; focus?: string; language?: string }, agent: Agent, opts: {
  signal: AbortSignal; progress: (text: string) => void; notesFolder?: string; workspace?: string
}): Promise<WatchResult> {
  const source = (args.source ?? '').trim()
  if (!source) throw new Error('Bitte einen Link oder eine Videodatei angeben.')
  if (!ffmpegPath()) throw new Error('Zum Video-Schauen braucht Piko ffmpeg. Es kommt normalerweise mit Piko mit.')
  removeLeftovers()
  const temp = join(tmpdir(), `piko-video-${crypto.randomUUID()}`)
  mkdirSync(temp, { recursive: true })
  try {
    let video: string, title = '', caption = ''
    if (/^https?:\/\//i.test(source)) {
      opts.progress('Lädt das Video')
      ;({ video, title, caption } = await download(source, temp, opts.signal))
    } else {
      const path = source.startsWith('~') ? join(homedir(), source.slice(1)) : source
      if (!isAbsolute(path) || !existsSync(path)) throw new Error(`Die Datei ${source} gibt es nicht.`)
      // The user's own file is only read, never moved or deleted.
      video = path
      title = path.split(/[/\\]/).pop()?.replace(/\.[^.]+$/, '') ?? ''
    }

    opts.progress('Schaut das Video')
    const info = await probe(video)
    if (!info || !(info.duration > 0)) throw new Error('Die Datei ist kein lesbares Video.')
    if (info.duration > MAX_DURATION) throw new Error('Das Video ist länger als eine Stunde – das schaut Piko nicht an.')
    if (!info.hasVideo) throw new Error('Die Datei hat keine Bildspur.')

    // Speech recognition may hang: after a while, go on without the words.
    const listen = async (): Promise<string> => {
      if (!info.hasAudio) return ''
      const wav = join(temp, 'audio.wav')
      await extractAudio(video, wav, opts.signal)
      const lang = (args.language ?? '').trim() || undefined
      return (await transcribe(wav, { language: lang, signal: opts.signal })).trim()
    }
    const [frames, transcript] = await Promise.all([
      keyFrames(video, info.duration, join(temp, 'frames'), { maxFrames: MAX_FRAMES, side: FRAME_SIDE, signal: opts.signal }),
      withTimeout(listen(), (90 + info.duration / 2) * 1000, '')
    ])
    if (!frames.length) throw new Error('Aus dem Video kamen keine Bilder.')
    if (opts.signal.aborted) throw new Error('Abgebrochen.')

    opts.progress('Schreibt Notizen')
    const prompt = notesRequest({ duration: info.duration, transcript, title, caption, source, focus: (args.focus ?? '').trim(), frameTimes: frames.map((f) => f.time) })
    let notes = '', used = '', lastError: unknown = null
    for (const modelID of analysisModel(agent)) {
      try {
        notes = (await complete({ system: NOTES_SYSTEM, prompt, modelID, images: frames.map((f) => f.path), maxTokens: 4000, signal: opts.signal })).trim()
        used = modelID
        if (notes) break
      } catch (e) {
        if (opts.signal.aborted) throw new Error('Abgebrochen.')
        lastError = e
      }
    }
    if (!notes) throw lastError instanceof Error ? lastError : new Error('Das Modell hat keine Notizen geliefert.')

    let saved: string | null = null
    try { saved = saveNotes(notes, title, source, agent, opts.notesFolder) } catch { saved = null }
    let text = notes
    if (saved) text += `\n\n(Gespeichert unter ${displayForAgent(saved, agent, opts.workspace)})`
    text += `\n\n[Video ${clock(info.duration)}, ${frames.length} Bilder angesehen mit ${used.replace(/^abo:/, '')}; das Video ist wieder gelöscht.]`
    return { text, savedFile: saved }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

export const watchVideoTool: ToolSpec = {
  name: 'watch_video',
  group: 'video',
  description: 'Schaut ein Video an und notiert die wichtigen Punkte mit Zeitstempeln: was gezeigt wird, was gesagt wird und welcher Text im Bild steht. source ist ein Link (TikTok, YouTube, Instagram, X …) oder der Pfad einer Videodatei auf dem Computer (~ erlaubt). focus sagt, worauf besonders geachtet werden soll (z. B. "Rezept und Mengen", "Produktnamen und Preise"), oder "". language ist die gesprochene Sprache als "de", "en" usw. oder "", dann erkennt Piko sie selbst. Die Notizen werden unter Video-Notizen gespeichert (bist du in einem Ordner, im gemeinsamen Bereich für alle); ein heruntergeladenes Video wird danach wieder gelöscht.',
  properties: {
    source: { type: 'string', description: 'Link oder Dateipfad' },
    focus: { type: 'string', description: 'Worauf achten, oder ""' },
    language: { type: 'string', description: 'Sprachcode wie "de" oder ""' }
  },
  summary(args) {
    const source = String(args.source ?? '').trim()
    let label = source.split(/[/\\]/).pop() ?? source
    try { if (/^https?:/i.test(source)) label = new URL(source).host.replace(/^www\./, '') } catch { /* path */ }
    return { icon: 'circle-play', text: `Schaut Video: ${label}` }
  },
  async run(args, ctx: ToolContext) {
    const title = this.summary(args).text
    const r = await watchVideo({ source: String(args.source ?? ''), focus: String(args.focus ?? ''), language: String(args.language ?? '') }, ctx.agent, {
      signal: ctx.signal, workspace: ctx.workspace, progress: (stage) => ctx.progress(`${title} – ${stage}`)
    })
    return r.text
  }
}
