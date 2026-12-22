import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PlanEvent, ScenePlan } from '@shared/api/shortsVideo'
import { WORK_FOLDER } from '@shared/api/video'
import type { Word } from '../video/align'
import { burnSubtitles } from '../video/ffmpeg'
import { finishedVideo, workDir, type Work } from '../video/production'
import type { SceneTiming } from '../video/subtitles'

// Subtitles of a channel's videos: Piko lays them over the finished picture itself, from the measured words. Bright
// letters, dark outline, the stressed word orange, two to five words at a time. No model call, the same in every video.

const CLEAN = 'Ohne Untertitel.mp4'
const ASS = 'Untertitel.ass'

export function timingOf(w: Work): SceneTiming[] {
  try { return (JSON.parse(readFileSync(join(workDir(w), 'Untertitel.json'), 'utf8')) as { szenen: SceneTiming[] }).szenen ?? [] } catch { return [] }
}

const key = (t: string): string => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Puts the measured time on every event. A word that can't be found points to its scene and is marked as inexact. */
export function timeEvents(plan: ScenePlan, timing: SceneTiming[]): void {
  plan.scenes.forEach((s, i) => {
    const t = timing[i]
    for (const e of s.events) Object.assign(e, t ? place(e, t) : { at: null, exact: false })
  })
}
function place(e: PlanEvent, t: SceneTiming): Pick<PlanEvent, 'at' | 'exact'> {
  const first = key(e.word.split(/\s+/)[0] ?? '')
  if (!first) return { at: t.start, exact: true }
  const word = t.words.find((w) => key(w.text) === first) ?? t.words.find((w) => key(w.text).startsWith(first))
  return word ? { at: word.start, exact: true } : { at: t.start, exact: false }
}

/** Two to five words: a new group at a sentence end, a pause or when the line gets long. A lone last word joins the group before. */
export function groups(words: Word[]): Word[][] {
  const out: Word[][] = []
  let now: Word[] = []
  const flush = (): void => { if (now.length) out.push(now); now = [] }
  for (const w of words) {
    const last = now[now.length - 1]
    if (last && (/[.!?…]$/.test(last.text) || w.start - last.end > 0.3 || now.length >= 5 || [...now, w].map((x) => x.text).join(' ').length > 26)) flush()
    now.push(w)
  }
  flush()
  return out.reduce<Word[][]>((all, g) => {
    const before = all[all.length - 1]
    if (before && g.length === 1 && before.length < 5 && !/[.!?…]$/.test(before[before.length - 1].text) && g[0].start - before[before.length - 1].end < 0.3) before.push(...g)
    else all.push(g)
    return all
  }, [])
}

const stamp = (s: number): string => {
  const c = Math.max(0, Math.round(s * 100))
  return `${Math.floor(c / 360_000)}:${String(Math.floor(c / 6000) % 60).padStart(2, '0')}:${String(Math.floor(c / 100) % 60).padStart(2, '0')}.${String(c % 100).padStart(2, '0')}`
}
/** Colors are &HAABBGGRR. The block stays inside SAFE_ZONE_RULE (production.ts): 120 to 780 px across, lower edge above 1248 px. */
const HEAD = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Piko,Arial,78,&H00F4F8FA,&H00F4F8FA,&H00181414,&H00000000,-1,0,0,0,100,100,0,0,1,7,0,2,128,310,680,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`
export function assText(plan: ScenePlan, timing: SceneTiming[]): string {
  const lines: string[] = []
  timing.forEach((t, i) => {
    const stress = new Set((plan.scenes[i]?.stress ?? '').split(/\s+/).map(key).filter(Boolean))
    const list = groups(t.words)
    list.forEach((g, n) => {
      const next = list[n + 1]?.[0].start ?? t.start + t.duration
      const end = Math.min(next, g[g.length - 1].end + 0.35)
      const text = g.map((w) => { const plain = w.text.replace(/[{}\\]/g, ''); return stress.has(key(w.text)) ? `{\\c&H2E93FF&}${plain}{\\r}` : plain }).join(' ')
      if (end > g[0].start) lines.push(`Dialogue: 0,${stamp(g[0].start)},${stamp(end)},Piko,,0,0,0,,${text}`)
    })
  })
  return HEAD + lines.join('\n') + '\n'
}

/** Keeps the picture without subtitles in Arbeitsdateien/ and draws them into the finished video. */
export async function captionVideo(w: Work, plan: ScenePlan, signal: AbortSignal): Promise<void> {
  const made = finishedVideo(w), timing = timingOf(w)
  if (!made || !timing.some((t) => t.words.length)) throw new Error('Die Untertitel konnten nicht entstehen, weil die gemessenen Wörter fehlen.')
  const dir = join(workDir(w), WORK_FOLDER)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, ASS), assText(plan, timing))
  const clean = join(dir, CLEAN), next = join(dir, 'Mit Untertiteln.tmp.mp4')
  copyFileSync(made, clean)
  try {
    await burnSubtitles(clean, dir, ASS, next, signal)
    renameSync(next, made)
  } finally { rmSync(next, { force: true }) }
}
