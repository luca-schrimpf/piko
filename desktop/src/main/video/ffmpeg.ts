import { mkdirSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { isMac, isWin, run, which } from '../platform'
import { mtime } from './paths'

// Everything the Swift app does with AVFoundation (length, export, trimming, frames, audio) runs through ffmpeg here.
// ffmpeg and yt-dlp come with the app (resources/bin, module F) or from PATH.

export const ffmpegPath = (): string | null => which('ffmpeg', { bundled: true })
export const ytDlpPath = (): string | null => which('yt-dlp', { bundled: true })

export function needFfmpeg(): string {
  const p = ffmpegPath()
  if (!p) {
    throw new Error(isWin
      ? 'Piko findet ffmpeg nicht. Es kommt normalerweise mit Piko mit; sonst mit „winget install Gyan.FFmpeg“ installieren und Piko neu starten.'
      : isMac ? 'Piko findet ffmpeg nicht. Es kommt normalerweise mit Piko mit; sonst im Terminal mit „brew install ffmpeg“ installieren.'
        : 'Piko findet ffmpeg nicht. Bitte ffmpeg installieren.')
  }
  return p
}

export interface Probe { duration: number; hasVideo: boolean; hasAudio: boolean; width: number; height: number }

/** Reads length and streams from ffmpeg's own report (no ffprobe needed). */
export async function probe(file: string): Promise<Probe | null> {
  const ff = ffmpegPath()
  if (!ff || !existsSync(file)) return null
  const r = await run(ff, ['-hide_banner', '-i', file], { timeoutMs: 30_000 }).catch(() => null)
  if (!r) return null
  const text = r.stderr
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text)
  const duration = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0
  const video = /Stream #[^\n]*Video:[^\n]*?(\d{2,5})x(\d{2,5})/.exec(text)
  // Rotated phone videos: ffmpeg reports the stored size and "rotate"/displaymatrix separately.
  const rotated = /rotate\s*:\s*-?(90|270)|rotation of -?(90|270)/.test(text)
  let width = video ? Number(video[1]) : 0, height = video ? Number(video[2]) : 0
  if (rotated) [width, height] = [height, width]
  return { duration, hasVideo: !!video, hasAudio: /Stream #[^\n]*Audio:/.test(text), width, height }
}

export async function duration(file: string): Promise<number | null> {
  const p = await probe(file)
  return p && p.duration > 0 ? p.duration : null
}

async function ffmpeg(args: string[], opts: { timeoutMs?: number; signal?: AbortSignal; loglevel?: string; cwd?: string } = {}): Promise<string> {
  const ff = needFfmpeg()
  const r = await run(ff, ['-hide_banner', '-loglevel', opts.loglevel ?? 'error', '-y', ...args], { timeoutMs: opts.timeoutMs ?? 600_000, signal: opts.signal, cwd: opts.cwd })
  if (r.code !== 0) throw new Error(r.timedOut ? 'ffmpeg hat zu lange gebraucht.' : (r.stderr.trim().split('\n').pop() || 'ffmpeg ist fehlgeschlagen.'))
  return r.stderr
}

/** A small, low-rate decode is sufficient for long black gaps and audio peak checks. */
export async function detectExportIssues(file: string, hasAudio: boolean): Promise<string[]> {
  const report = await ffmpeg(['-nostats', '-i', file, '-vf', 'fps=8,scale=160:-2,blackdetect=d=0.4:pix_th=0.06',
    ...(hasAudio ? ['-af', 'volumedetect'] : []), '-f', 'null', '-'], { loglevel: 'info', timeoutMs: 60000 })
  const warnings: string[] = []
  const black = /black_start:([\d.]+)/.exec(report)
  if (black) warnings.push(`Schwarzbild ab ${black[1]} s. Ist die Blende beabsichtigt?`)
  const peak = /max_volume:\s*(-?[\d.]+)/.exec(report)
  if (peak && Number(peak[1]) < -45) warnings.push('Die Tonspur ist sehr leise. Prüfe die Stimme.')
  if (peak && Number(peak[1]) >= -0.1) warnings.push('Spitzenpegel am Limit. Prüfe laute Stellen auf Verzerrung.')
  return warnings
}

/** The first `seconds` of a video, copied without re-encoding (AVAssetExportPresetPassthrough). */
export async function trimStart(input: string, seconds: number, output: string): Promise<void> {
  mkdirSync(dirname(output), { recursive: true })
  try {
    await ffmpeg(['-i', input, '-t', String(seconds), '-c', 'copy', '-movflags', '+faststart', output])
  } catch {
    // Some sources cut badly without re-encoding.
    await ffmpeg(['-i', input, '-t', String(seconds), '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac', output])
  }
}

/** The sound track as 16 kHz mono WAV (for transcription). */
export async function extractAudio(input: string, output: string, signal?: AbortSignal): Promise<void> {
  await ffmpeg(['-i', input, '-vn', '-ac', '1', '-ar', '16000', output], { signal })
}

/** One frame about `at` seconds in, longest side `maxSide`. */
export async function frameAt(input: string, at: number, output: string, maxSide = 480): Promise<void> {
  const scale = `scale='if(gt(iw,ih),min(${maxSide},iw),-2)':'if(gt(iw,ih),-2,min(${maxSide},ih))'`
  await ffmpeg(['-ss', String(at), '-i', input, '-frames:v', '1', '-vf', scale, '-q:v', '4', output], { timeoutMs: 60_000 })
}

/** A cached thumbnail in the temp folder (the gallery tiles, the studio slots). */
export async function thumbnail(video: string, maxSide = 480): Promise<string | null> {
  if (!ffmpegPath() || !existsSync(video)) return null
  const dir = join(tmpdir(), 'piko-thumbs')
  mkdirSync(dir, { recursive: true })
  const key = createHash('sha1').update(`${video}|${mtime(video)}|${maxSide}`).digest('hex').slice(0, 20)
  const out = join(dir, key + '.jpg')
  if (existsSync(out)) return out
  const len = (await duration(video)) ?? 0
  try { await frameAt(video, len > 2 ? 1 : 0, out, maxSide) } catch { return null }
  return existsSync(out) ? out : null
}

export interface KeyFrame { time: number; path: string }

/**
 * Key frames like VideoTools.keyFrames: sample about 240 looks, keep a frame when the picture changes (scene cut,
 * new text) or after a while without change, then thin out evenly to `maxFrames`.
 */
export async function keyFrames(input: string, len: number, dir: string, opts: { maxFrames: number; side: number; signal?: AbortSignal }): Promise<KeyFrame[]> {
  mkdirSync(dir, { recursive: true })
  const step = Math.max(0.5, len / 240)
  const maxGap = Math.max(4, len / opts.maxFrames)
  const scale = `scale='if(gt(iw,ih),min(${opts.side},iw),-2)':'if(gt(iw,ih),-2,min(${opts.side},ih))'`
  // fps= samples, select= keeps changes (scene score) or a frame after maxGap seconds, showinfo prints the times.
  const select = `select='isnan(prev_selected_t)+gt(scene\\,0.12)+gte(t-prev_selected_t\\,${maxGap.toFixed(2)})'`
  const log = await ffmpeg(['-i', input, '-vf', `fps=1/${step.toFixed(3)},${select},showinfo,${scale}`,
    '-vsync', 'vfr', '-q:v', '5', join(dir, 'f%04d.jpg')], { signal: opts.signal, timeoutMs: 900_000, loglevel: 'info' })
  const times = [...log.matchAll(/pts_time:\s*([\d.]+)/g)].map((m) => Number(m[1]))
  const files = readdirSync(dir).filter((f) => /^f\d{4}\.jpg$/.test(f)).sort()
  let frames = files.map((f, i) => ({ time: times[i] ?? i * step, path: join(dir, f) }))
  if (frames.length > opts.maxFrames) {
    const stride = frames.length / opts.maxFrames
    frames = Array.from({ length: opts.maxFrames }, (_, i) => frames[Math.floor(i * stride)])
  }
  return frames
}

export function clock(seconds: number): string {
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${Math.floor(total / 60)}:${String(s).padStart(2, '0')}`
}

/** Uses the approved scene recordings as the narration track, with effects from a separate file if supplied. */
export async function muxNarration(video: string, scenes: { path: string; seconds: number }[], effects: string | null, output: string, signal: AbortSignal): Promise<void> {
  const picture = await probe(video)
  if (!picture?.hasVideo || !picture.duration) throw new Error('Das gerenderte Video ließ sich nicht lesen.')
  if (!scenes.length || scenes.some((scene) => !scene.seconds)) throw new Error('Die Sprecheraufnahmen fehlen oder sind unlesbar.')
  const narrationSeconds = scenes.reduce((total, scene) => total + scene.seconds, 0)
  if (picture.duration + 0.1 < narrationSeconds) throw new Error('Das gerenderte Bild endet vor dem Sprechertext. Das Video muss neu gebaut werden.')

  const inputs = scenes.flatMap(({ path }) => ['-i', path])
  const filters = scenes.map((_, i) => `[${i + 1}:a]aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[s${i}]`)
  filters.push(scenes.map((_, i) => `[s${i}]`).join('') + `concat=n=${scenes.length}:v=0:a=1,apad=whole_dur=${picture.duration}[voice]`)
  if (effects) {
    inputs.push('-i', effects)
    filters.push(`[${scenes.length + 1}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=0.25[effects]`)
    filters.push('[voice][effects]amix=inputs=2:duration=first:normalize=0[mix]')
  }
  await ffmpeg(['-i', video, ...inputs, '-filter_complex', filters.join(';'), '-map', '0:v:0', '-map', effects ? '[mix]' : '[voice]',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', output], { signal })
}

/** Draws an ASS subtitle file into the picture. It is named relative to its folder: the filter reads ":" and "\\" in paths its own way. */
export async function burnSubtitles(video: string, dir: string, assName: string, output: string, signal?: AbortSignal): Promise<void> {
  await ffmpeg(['-i', video, '-vf', `ass=${assName}`, '-map', '0:v:0', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p',
    '-c:a', 'copy', '-movflags', '+faststart', output], { signal, cwd: dir, timeoutMs: 1_200_000 })
}

/**
 * Background music under a finished video: looped to the video's length, ducked while the voice speaks (sidechain),
 * faded in over 1 s and out over the last 3 s (like MoneyPrinterTurbo). The picture is copied, not re-encoded.
 */
export async function mixMusic(video: string, music: string, volume: number, output: string, signal?: AbortSignal): Promise<void> {
  const info = await probe(video)
  if (!info || info.duration <= 0) throw new Error('Die Länge des Videos ließ sich nicht lesen.')
  const d = info.duration
  const fadeOut = Math.max(0, d - 3).toFixed(2)
  const bed = `[1:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${volume.toFixed(3)},afade=t=in:d=1,afade=t=out:st=${fadeOut}:d=3`
  const filter = info.hasAudio
    ? `[0:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit=2[voice][key];${bed}[bed];` +
      '[bed][key]sidechaincompress=threshold=0.03:ratio=6:attack=15:release=350[duck];' +
      '[voice][duck]amix=inputs=2:duration=first:normalize=0[a]'
    : `${bed}[a]`
  mkdirSync(dirname(output), { recursive: true })
  await ffmpeg(['-i', video, '-stream_loop', '-1', '-i', music, '-filter_complex', filter, '-map', '0:v', '-map', '[a]',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-t', d.toFixed(3), '-movflags', '+faststart', output], { signal })
}
