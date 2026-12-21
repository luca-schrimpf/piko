// Subtitles in time with the voice, without speech recognition: Piko knows the exact text of every scene (its own voice
// spoke it) and has one recording per scene. So it only has to find where speech and pauses are in the recording and
// lay the words of the script onto the speech, with sentence ends snapped to the pauses. (MoneyPrinterTurbo aligns
// Whisper's output to the script; here the script is the truth from the start.) Pure functions, no Electron.

export interface Word { text: string; start: number; end: number }
export interface Span { start: number; end: number }

/** Speech regions of 16 kHz mono audio: 10 ms energy frames, short gaps filled, blips dropped. */
export function speechSpans(audio: Float32Array, rate = 16_000): Span[] {
  const hop = Math.round(rate / 100)
  const frames = Math.floor(audio.length / hop)
  if (!frames) return []
  const energy = new Float32Array(frames)
  for (let f = 0; f < frames; f++) {
    let sum = 0
    for (let i = f * hop; i < (f + 1) * hop; i++) sum += audio[i] * audio[i]
    energy[f] = Math.sqrt(sum / hop)
  }
  const sorted = [...energy].sort((a, b) => a - b)
  const floor = sorted[Math.floor(frames * 0.1)] ?? 0
  const peak = sorted[Math.floor(frames * 0.98)] ?? 0
  const threshold = Math.max(floor * 3, peak * 0.06, 0.003)
  let spans: Span[] = []
  let open = -1
  for (let f = 0; f <= frames; f++) {
    const on = f < frames && energy[f] > threshold
    if (on && open < 0) open = f
    if (!on && open >= 0) { spans.push({ start: open / 100, end: f / 100 }); open = -1 }
  }
  // Gaps under 120 ms are inside a word or between words that run together.
  const merged: Span[] = []
  for (const s of spans) {
    const last = merged[merged.length - 1]
    if (last && s.start - last.end < 0.12) last.end = s.end
    else merged.push({ ...s })
  }
  spans = merged.filter((s) => s.end - s.start >= 0.06)
  return spans
}

/** Words of a narration as subtitles show them: without [stage directions]. */
export function spokenWords(narration: string): string[] {
  return narration.replace(/\[[^\]]*\]/g, ' ').split(/\s+/).map((w) => w.trim()).filter((w) => /[\p{L}\p{N}]/u.test(w))
}

/** Rough speaking time of a word: its letters plus a little for the word itself (syllables follow letters well enough). */
const weight = (word: string): number => word.replace(/[^\p{L}\p{N}]/gu, '').length + 1.5
const endsSentence = (word: string): boolean => /[.!?…:;]["“”»«')]*$/.test(word)
const endsClause = (word: string): boolean => /[,–—]["“”»«')]*$/.test(word)

/**
 * Lays the words onto the speech. Each sentence or clause end that has a pause near where it is expected starts the
 * next piece after that pause; inside a piece the words share its speech time by their weight.
 */
export function alignWords(words: string[], spans: Span[], total: number): Word[] {
  if (!words.length) return []
  if (!spans.length) spans = [{ start: 0, end: Math.max(0.1, total) }]
  const speech = spans.reduce((n, s) => n + s.end - s.start, 0)
  // Speech time → real time; a word that starts exactly at a pause starts after it.
  const toReal = (t: number, starting = false): number => {
    let left = t
    for (const s of spans) {
      const len = s.end - s.start
      if (starting ? left < len - 1e-6 : left <= len + 1e-6) return s.start + Math.max(0, Math.min(left, len))
      left -= len
    }
    return spans[spans.length - 1].end
  }
  const gaps = spans.slice(1).map((s, i) => ({ at: spans.slice(0, i + 1).reduce((n, x) => n + x.end - x.start, 0), length: s.start - spans[i].end }))
  const weights = words.map(weight)
  const sum = weights.reduce((a, b) => a + b, 0)
  // Breaks: after which word a pause may sit, and where in speech time it is expected.
  const anchors: { word: number; speechAt: number }[] = []
  let acc = 0
  words.forEach((w, i) => {
    acc += weights[i]
    if (i < words.length - 1 && (endsSentence(w) || endsClause(w))) anchors.push({ word: i, speechAt: (acc / sum) * speech })
  })
  // Snap each break to the nearest free pause in order (sentence ends may take a pause from further away).
  const cuts: { word: number; speechAt: number }[] = []
  let next = 0
  for (const a of anchors) {
    const tolerance = speech * (endsSentence(words[a.word]) ? 0.18 : 0.08)
    let best = -1, bestScore = Infinity
    for (let g = next; g < gaps.length; g++) {
      const d = Math.abs(gaps[g].at - a.speechAt)
      // A deliberate sentence break outweighs a nearby short breath.
      const score = d - Math.min(0.65, gaps[g].length) * (endsSentence(words[a.word]) ? 0.5 : 0)
      if (gaps[g].length >= 0.15 && d <= tolerance && score < bestScore) { best = g; bestScore = score }
      if (gaps[g].at > a.speechAt + tolerance) break
    }
    if (best >= 0) { cuts.push({ word: a.word, speechAt: gaps[best].at }); next = best + 1 }
  }
  // Pieces between the cuts, each spread over its own stretch of speech time.
  const out: Word[] = []
  let from = 0, fromAt = 0
  for (const piece of [...cuts, { word: words.length - 1, speechAt: speech }]) {
    const slice = weights.slice(from, piece.word + 1)
    const pieceSum = slice.reduce((a, b) => a + b, 0) || 1
    let t = fromAt
    for (let i = from; i <= piece.word; i++) {
      const len = (weights[i] / pieceSum) * (piece.speechAt - fromAt)
      const start = toReal(t, true), end = toReal(t + len)
      out.push({ text: words[i], start: round(start), end: round(Math.max(start + 0.05, end)) })
      t += len
    }
    from = piece.word + 1
    fromAt = piece.speechAt
  }
  return out
}

const round = (n: number): number => Math.round(n * 1000) / 1000

/** Cues for an SRT file: a few words at a time, broken at sentence ends, at most ~32 characters. */
export function cues(words: Word[], maxChars = 32): Word[] {
  const out: Word[] = []
  let group: Word[] = []
  const flush = (): void => {
    if (!group.length) return
    out.push({ text: group.map(w => w.text).join(' '), start: group[0].start, end: group[group.length - 1].end })
    group = []
  }
  for (const w of words) {
    const last = group.at(-1)
    if (last && w.start - last.end > 0.6) flush()
    if (group.length && [...group, w].map(x => x.text).join(' ').length > maxChars) {
      // Avoid flashing a lone final word such as „sollen?“ for a fraction of a second.
      const carry = endsSentence(w.text) && group.length >= 4 && last && last.text.length + 1 + w.text.length <= maxChars
        ? group.pop() : undefined
      flush()
      if (carry) group.push(carry)
    }
    group.push(w)
    if (endsSentence(w.text)) flush()
  }
  flush()
  return out
}

const stamp = (t: number): string => {
  const ms = Math.round(t * 1000)
  const h = Math.floor(ms / 3_600_000), m = Math.floor(ms / 60_000) % 60, s = Math.floor(ms / 1000) % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`
}

export function srt(list: Word[]): string {
  return list.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}\n`).join('\n')
}
