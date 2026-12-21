import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { run } from '../platform'
import { decodeWav } from '../voice/wav'
import { alignWords, cues, speechSpans, spokenWords, srt, type Word } from './align'
import { needFfmpeg, probe } from './ffmpeg'

function clock(seconds: number): string {
  const cs = Math.round(seconds * 100)
  const pad = (n: number): string => String(Math.floor(n) % 60).padStart(2, '0')
  return Math.floor(cs / 360000) + ':' + pad(cs / 6000) + ':' + pad(cs / 100) + '.' + String(cs % 100).padStart(2, '0')
}

export function captions(lines: Word[]): string {
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
ScaledBorderAndShadow: yes
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Pip,Arial,75,&H00FFFFFF,&H00FFFFFF,&H001F140C,&H660A0804,-1,0,0,0,100,100,0,0,1,6,3,2,100,175,510,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`
  return header + lines.map(line => {
    const text = line.text.replace(/[{}\\\r\n]/g, ' ')
    const words = text.split(' ')
    const last = words.pop() ?? ''
    const label = words.length ? words.join(' ') + ' {\\c&H69C0FF&}' + last : last
    return `Dialogue: 0,${clock(line.start)},${clock(line.end)},Pip,,0,0,0,,${label}`
  }).join('\n') + '\n'
}

/** Preserve the approved sound mix and original MP4, writing a sibling export from the clean animation. */
export async function readableCopy(folder: string, original: string, clean: string, takes: string[], narration: string[]): Promise<string> {
  if (!existsSync(clean)) throw new Error('Das Projekt hat keine separate Bildspur ohne Untertitel.')
  const [mix, image] = await Promise.all([probe(original), probe(clean)])
  if (!mix?.hasAudio || !image?.hasVideo || image.width !== 1080 || image.height !== 1920 || Math.abs(mix.duration - image.duration) > 0.15)
    throw new Error('Die Bildspur muss zum fertigen Hochformatvideo passen.')
  if (!takes.length || takes.length !== narration.length || takes.some(t => !t.endsWith('.wav'))) throw new Error('Die passenden WAV-Aufnahmen fehlen.')
  const lines: Word[] = []
  let offset = 0
  for (const [i, file] of takes.entries()) {
    const samples = decodeWav(readFileSync(file), 16000)
    const duration = samples.length / 16000
    const words = alignWords(spokenWords(narration[i]), speechSpans(samples), duration)
    lines.push(...cues(words, 31).map(w => ({ ...w, start: w.start + offset, end: w.end + offset })))
    offset += duration
  }
  if (!lines.length || Math.abs(image.duration - offset) > 1.5) throw new Error('Die Untertitel passen zeitlich nicht zur Bildspur.')
  const dest = join(folder, 'Exporte')
  mkdirSync(dest, { recursive: true })
  const base = join(dest, 'Große Untertitel ' + randomUUID().slice(0, 8))
  const temp = mkdtempSync(join(tmpdir(), 'piko-untertitel-'))
  try {
    writeFileSync(join(temp, 'text.ass'), captions(lines))
    const result = await run(needFfmpeg(), ['-nostdin', '-n', '-v', 'error', '-i', clean, '-i', original,
      '-map', '0:v:0', '-map', '1:a:0', '-vf', 'ass=text.ass', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16',
      '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', base + '.mp4'], { cwd: temp, timeoutMs: 600000 })
    if (result.code !== 0) throw new Error('Untertitelexport fehlgeschlagen. ' + result.stderr.slice(-260))
    writeFileSync(base + '.srt', srt(lines))
    return base + '.mp4'
  } finally { rmSync(temp, { recursive: true, force: true }) }
}
