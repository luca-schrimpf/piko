import { app } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { isMac, isWin, run, which } from '../platform'
import { bars as barsOf, decodeWav, encodeWav } from './wav'

// Writing audio files (AVAudioFile/AAC in Swift): WAV ourselves, m4a and mp3 with ffmpeg (bundled or on PATH).

export const ffmpeg = (): string | null => which('ffmpeg', { bundled: true })

export function tempFile(ext: string): string {
  const dir = join(app.getPath('temp'), 'piko-voice')
  mkdirSync(dir, { recursive: true })
  return join(dir, `${randomUUID()}.${ext}`)
}

/** Keep the reference timbre and pitch. Only fixed filters, never pass raw tags to ffmpeg. */
export async function directTake(samples: Float32Array, rate: number, tag: string): Promise<Float32Array> {
  const bin = ffmpeg()
  if (!bin || !samples.length) return samples
  const tempo = /panisch|hektisch|schnell/i.test(tag) ? 1.12 : /nervös|aufgeregt/i.test(tag) ? 1.06
    : /langsam|zöger|grübel|verunsichert/i.test(tag) ? 0.94 : 1
  const gain = /flüster|leise/i.test(tag) ? -5 : /kopfstimme|verlegen/i.test(tag) ? -2 : 0
  if (tempo === 1 && !gain) return samples
  const input = tempFile('wav'), output = tempFile('wav')
  try {
    writeFileSync(input, encodeWav(samples, rate))
    const result = await run(bin, ['-loglevel', 'error', '-i', input, '-af', `atempo=${tempo},volume=${gain}dB`, output], { timeoutMs: 30000 })
    if (result.code !== 0) throw new Error('Sprechtempo konnte nicht angepasst werden. ' + result.stderr.slice(-200))
    const audio = decodeWav(readFileSync(output), rate)
    return audio.length ? audio : samples
  } finally {
    rmSync(input, { force: true })
    rmSync(output, { force: true })
  }
}

/** Converts with ffmpeg; mono, bitrate fitting the sample rate (AAC refuses 128 kbit/s at 24 kHz). */
export async function convert(input: string, output: string, opts: { sampleRate?: number } = {}): Promise<void> {
  const bin = ffmpeg()
  if (!bin) throw new Error('ffmpeg fehlt')
  const ext = extname(output).toLowerCase()
  const rate = opts.sampleRate ?? 44_100
  const codec = ext === '.m4a' || ext === '.aac' ? ['-c:a', 'aac', '-b:a', rate >= 44_100 ? '128k' : rate >= 32_000 ? '96k' : '64k']
    : ext === '.mp3' ? ['-c:a', 'libmp3lame', '-b:a', '128k'] : []
  const r = await run(bin, ['-y', '-hide_banner', '-loglevel', 'error', '-i', input, '-ac', '1', ...codec, output], { timeoutMs: 600_000 })
  if (r.code !== 0) throw new Error('ffmpeg: ' + (r.stderr.trim().split('\n').pop() ?? 'Fehler'))
}

/**
 * Samples → file. `.wav` is written directly; `.m4a`/`.mp3` go through ffmpeg. Without ffmpeg the file becomes a WAV
 * next to the wanted name. Returns the path actually written.
 */
export async function writeSamples(samples: Float32Array, rate: number, out: string): Promise<string> {
  if (!samples.length) throw new Error('Das Sprachmodell hat keinen Ton erzeugt. Bitte noch einmal versuchen.')
  const ext = extname(out).toLowerCase()
  if (ext === '.wav') { writeFileSync(out, encodeWav(samples, rate)); return out }
  if (!ffmpeg()) {
    const wav = out.slice(0, out.length - ext.length) + '.wav'
    writeFileSync(wav, encodeWav(samples, rate))
    return wav
  }
  const tmp = tempFile('wav')
  writeFileSync(tmp, encodeWav(samples, rate))
  try { rmSync(out, { force: true }); await convert(tmp, out, { sampleRate: rate }) } finally { rmSync(tmp, { force: true }) }
  return out
}

/** mp3 pieces (online voices) → file. MP3 frames can simply follow each other; other formats via ffmpeg. */
export async function writeMp3(pieces: Buffer[], out: string): Promise<string> {
  const ext = extname(out).toLowerCase()
  const joined = Buffer.concat(pieces)
  if (ext === '.mp3') { writeFileSync(out, joined); return out }
  if (!ffmpeg()) { const mp3 = out.slice(0, out.length - ext.length) + '.mp3'; writeFileSync(mp3, joined); return mp3 }
  const tmp = tempFile('mp3')
  writeFileSync(tmp, joined)
  try { rmSync(out, { force: true }); await convert(tmp, out) } finally { rmSync(tmp, { force: true }) }
  return out
}

/** System voice → file (AVSpeechSynthesizer.write in Swift): `say` on the Mac, System.Speech on Windows. */
export async function systemToFile(text: string, voiceName: string, rate: number, out: string): Promise<string> {
  const wav = tempFile(isMac ? 'aiff' : 'wav')
  if (isMac) {
    const args = ['-o', wav, '-r', String(Math.round(185 * rate))]
    // speechSynthesis' voice name, e.g. "Anna (Deutsch (Deutschland))" or "Anna": `say -v` wants the plain name.
    const name = voiceName.replace(/\s*\(.*$/, '').trim()
    if (name) args.push('-v', name)
    let r = await run('say', [...args, '-f', '-'], { input: text, timeoutMs: 600_000 })
    if (r.code !== 0 && name) r = await run('say', ['-o', wav, '-r', String(Math.round(185 * rate)), '-f', '-'], { input: text, timeoutMs: 600_000 })
    if (r.code !== 0) throw new Error('Die Mac-Stimme konnte nicht aufnehmen.')
  } else if (isWin) {
    const textFile = tempFile('txt')
    writeFileSync(textFile, text, 'utf8')
    const ps = `Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$want = $env:PIKO_VOICE
if ($want) { foreach ($v in $s.GetInstalledVoices()) { $n = $v.VoiceInfo.Name; if ($want -like "*$($n -replace ' Desktop','')*" -or $n -like "*$want*") { $s.SelectVoice($n); break } } }
$s.Rate = [int]$env:PIKO_RATE
$s.SetOutputToWaveFile($env:PIKO_OUT)
$s.Speak([IO.File]::ReadAllText($env:PIKO_TEXT, [Text.Encoding]::UTF8))
$s.Dispose()`
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], {
      timeoutMs: 600_000,
      env: { ...process.env, PIKO_VOICE: voiceName.replace(/^Microsoft\s+/i, '').replace(/\s+-\s+.*$/, ''), PIKO_RATE: String(Math.max(-10, Math.min(10, Math.round((rate - 1) * 10)))), PIKO_OUT: wav, PIKO_TEXT: textFile }
    })
    rmSync(textFile, { force: true })
    if (r.code !== 0 || !existsSync(wav)) throw new Error('Die Windows-Stimme konnte nicht aufnehmen.')
  } else throw new Error('Systemstimmen gibt es hier nicht als Datei.')
  const ext = extname(out).toLowerCase()
  if (!isMac && ext === '.wav') { writeFileSync(out, readFileSync(wav)); rmSync(wav, { force: true }); return out }
  if (!ffmpeg()) {
    const keep = out.slice(0, out.length - ext.length) + extname(wav)
    writeFileSync(keep, readFileSync(wav)); rmSync(wav, { force: true }); return keep
  }
  try { await convert(wav, out) } finally { rmSync(wav, { force: true }) }
  return out
}

/** Mono 8 kHz samples of any audio file (ffmpeg), or of a WAV without it. */
async function pcm8k(path: string): Promise<Float32Array | null> {
  const bin = ffmpeg()
  if (!bin) {
    if (extname(path).toLowerCase() !== '.wav') return null
    try { return decodeWav(readFileSync(path), 8000) } catch { return null }
  }
  return new Promise((resolve) => {
    const child = spawn(bin, ['-hide_banner', '-loglevel', 'error', '-i', path, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { windowsHide: true })
    const chunks: Buffer[] = []
    child.stdout.on('data', (c: Buffer) => chunks.push(c))
    child.on('error', () => resolve(null))
    child.on('close', () => {
      const b = Buffer.concat(chunks)
      const out = new Float32Array(Math.floor(b.length / 2))
      for (let i = 0; i < out.length; i++) out[i] = b.readInt16LE(i * 2) / 32768
      resolve(out)
    })
  })
}

const infoCache = new Map<string, { bars: number[]; duration: number }>()

export async function audioInfo(path: string, count: number): Promise<{ bars: number[]; duration: number }> {
  // A new take replaces the file under the same name.
  const stat = statSync(path, { throwIfNoEntry: false })
  const key = `${path}|${count}|${stat?.size}|${stat?.mtimeMs}`
  const hit = infoCache.get(key)
  if (hit) return hit
  const samples = await pcm8k(path)
  const info = samples ? { bars: barsOf(samples, count), duration: samples.length / 8000 } : { bars: [], duration: 0 }
  if (infoCache.size > 200) infoCache.clear()
  infoCache.set(key, info)
  return info
}

/** Long recordings for the 25 MB / length limit of the transcription API: mono 16 kHz mp3 pieces of 10 minutes. */
export async function transcriptionPieces(path: string): Promise<{ files: string[]; cleanup: () => void }> {
  const bin = ffmpeg()
  if (!bin) return { files: [path], cleanup: () => undefined }
  const dir = tempFile('parts')
  mkdirSync(dir, { recursive: true })
  const r = await run(bin, ['-y', '-hide_banner', '-loglevel', 'error', '-i', path, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '32k',
    '-f', 'segment', '-segment_time', '600', join(dir, 'part%03d.mp3')], { timeoutMs: 1_800_000 })
  const { readdirSync } = await import('node:fs')
  const files = r.code === 0 ? readdirSync(dir).filter((f) => f.endsWith('.mp3')).sort().map((f) => join(dir, f)) : []
  return { files: files.length ? files : [path], cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}
