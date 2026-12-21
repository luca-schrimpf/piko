import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CAPTION_WORDS_FILE, type Script } from '@shared/api/video'
import { decodeAudio } from '../voice/service'
import { alignWords, cues, speechSpans, spokenWords, srt, type Word } from './align'

// Untertitel.json and Untertitel.srt next to the recordings: every spoken word with its time in the finished video
// (the scenes' recordings played one after another). The animator uses them instead of guessing the timing.

export interface SceneTiming { scene: number; file: string; start: number; duration: number; words: Word[] }

export async function writeSubtitles(script: Script, recordings: string[], partDir: string, signal?: AbortSignal): Promise<{ json: string; srt: string } | null> {
  if (!recordings.length || !script.scenes.length) return null
  const scenes: SceneTiming[] = []
  let offset = 0
  for (let i = 0; i < recordings.length; i++) {
    const audio = await decodeAudio(recordings[i], signal)
    const length = audio.length / 16_000
    const narration = script.scenes[i]?.narration ?? ''
    const words = alignWords(spokenWords(narration), speechSpans(audio), length)
      .map((w) => ({ text: w.text, start: round(w.start + offset), end: round(w.end + offset) }))
    scenes.push({ scene: i + 1, file: recordings[i].split(/[/\\]/).pop() ?? '', start: round(offset), duration: round(length), words })
    offset += length
  }
  const json = join(partDir, 'Untertitel.json'), file = join(partDir, 'Untertitel.srt')
  writeFileSync(json, JSON.stringify({ hinweis: 'Zeiten in Sekunden ab Videostart; die Aufnahmen laufen nacheinander.', szenen: scenes }, null, 2))
  writeFileSync(file, srt(cues(scenes.flatMap((s) => s.words))))
  // The same words in HyperFrames' caption format (references/captions.md): one entry per word, ids w0, w1, …
  writeFileSync(join(partDir, CAPTION_WORDS_FILE), JSON.stringify(scenes.flatMap((s) => s.words).map((w, i) => ({ id: `w${i}`, text: w.text, start: w.start, end: w.end })), null, 1))
  return { json, srt: file }
}

const round = (n: number): number => Math.round(n * 1000) / 1000
