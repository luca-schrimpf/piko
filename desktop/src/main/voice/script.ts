// Stage directions inside narration (SpeechScript.swift): „[lacht] Das war knapp. [Pause] Jetzt aber [flüstert] ganz
// leise.“ A direction applies to the sentence that follows it; a pause ([Pause], [kurze Pause], [lange Pause], [Pause 2s],
// [2 Sekunden]) becomes silence. Voices that can act a direction get it, the others leave it out: never read aloud.
// Also: text helpers shared by the engines (sentences, plain text from Markdown, language guess).

export interface Part {
  /** Silence before the text, in seconds. */
  pause: number
  text: string
  /** How to speak this text, from the tag before it ("lacht", "flüstert"); null = as usual. */
  direction: string | null
}

const tagRe = (): RegExp => /\[([^[\]\n]{1,60})\]/g

export const hasDirections = (text: string): boolean => tagRe().test(text)

const sentenceSegmenter = new Intl.Segmenter('de', { granularity: 'sentence' })

/** Sentences of a text, each with its trailing spaces (like enumerateSubstrings(.bySentences)). */
export function sentences(text: string): string[] {
  return [...sentenceSegmenter.segment(text)].map((s) => s.segment).filter((s) => s.trim() !== '')
}

function firstSentence(text: string): [string, string] {
  const trimmed = text.trim()
  const first = sentences(trimmed)[0]
  if (first === undefined) return ['', '']
  return [first.trim(), trimmed.slice(first.length)]
}

export function parts(text: string): Part[] {
  const result: Part[] = []
  let pause = 0
  let direction: string | null = null
  const add = (span: string): void => {
    let rest = span
    if (direction !== null) {
      // The direction takes the first sentence; the rest is spoken as usual.
      const [first, remainder] = firstSentence(rest)
      if (first) {
        result.push({ pause, text: first, direction })
        pause = 0
        direction = null
      }
      rest = remainder
    }
    const plainText = rest.trim()
    if (plainText) { result.push({ pause, text: plainText, direction: null }); pause = 0 }
  }
  let cursor = 0
  for (const m of text.matchAll(tagRe())) {
    add(text.slice(cursor, m.index))
    cursor = m.index + m[0].length
    const content = m[1].trim()
    const seconds = pauseLength(content)
    if (seconds !== null) pause += seconds
    else if (content) direction = direction === null ? content : direction + ', ' + content // "[leise] [traurig]" together
  }
  add(text.slice(cursor))
  // A direction at the very end ("… überrascht. [lacht]") goes with the last sentence.
  const last = result[result.length - 1]
  if (direction !== null && last && last.text) {
    last.direction = last.direction !== null ? last.direction + ', danach ' + direction : 'am Ende ' + direction
  }
  if (pause > 0) result.push({ pause, text: '', direction: null })
  return result
}

/** The text without directions, for voices that can't act them; pauses become "…". */
export function plain(text: string): string {
  return parts(text).map((p) => (p.pause > 0 && p.text ? '… ' : '') + p.text).filter(Boolean).join(' ')
}

/** Seconds of a pause tag, or null when the tag is something else. */
export function pauseLength(tag: string): number | null {
  const lower = tag.toLowerCase()
  const num = lower.match(/(\d+(?:[.,]\d+)?)/)
  const number = num ? Number(num[1].replace(',', '.')) || 0 : null
  const isPause = lower.includes('pause') || lower.includes('stille') || lower === '…' || lower === '...'
  const isTime = /^\d+(?:[.,]\d+)?\s*(s|sek|sek\.|sekunden?|seconds?|sec)$/.test(lower)
  if (!isPause && !isTime) return null
  if (number !== null && number > 0) {
    const ms = lower.includes('ms') || lower.includes('millisek')
    return Math.min(10, ms ? number / 1000 : number)
  }
  if (lower.includes('kurz') || lower.includes('short')) return 0.4
  if (lower.includes('lang') || lower.includes('long')) return 1.5
  return 0.8
}

const englishTags: [string, string][] = [
  ['lacht', 'laughs'], ['lachen', 'laughs'], ['lachend', 'laughing'], ['kichert', 'giggles'], ['grinst', 'grinning'],
  ['flüstert', 'whispers'], ['flüstern', 'whispers'], ['leise', 'quietly'], ['seufzt', 'sighs'], ['seufzen', 'sighs'],
  ['atmet tief ein', 'inhales deeply'], ['atmet', 'breathes'], ['räuspert sich', 'clears throat'], ['hustet', 'coughs'],
  ['schreit', 'shouts'], ['ruft', 'shouts'], ['aufgeregt', 'excited'], ['begeistert', 'excited'], ['fröhlich', 'cheerful'],
  ['traurig', 'sad'], ['wütend', 'angry'], ['genervt', 'annoyed'], ['ironisch', 'sarcastic'], ['sarkastisch', 'sarcastic'],
  ['überrascht', 'surprised'], ['erstaunt', 'amazed'], ['nachdenklich', 'thoughtful'], ['ernst', 'serious'],
  ['ängstlich', 'nervous'], ['nervös', 'nervous'], ['neugierig', 'curious'], ['geheimnisvoll', 'mysterious'],
  ['dramatisch', 'dramatic'], ['ruhig', 'calm'], ['sanft', 'softly'], ['schnell', 'fast'], ['langsam', 'slowly'],
  ['lächelnd', 'smiling'], ['weint', 'crying'], ['schluchzt', 'sobbing']
]

/** For ElevenLabs (Eleven v4 acts audio tags in English): common German directions in English, pauses as tags too. */
export function elevenLabs(text: string): string {
  return text.replace(tagRe(), (_whole, inner: string) => {
    const content = inner.trim()
    const s = pauseLength(content)
    if (s !== null) return s >= 1.2 ? '[long pause]' : s <= 0.5 ? '[short pause]' : '[pause]'
    const lower = content.toLowerCase()
    return '[' + (englishTags.find(([de]) => de === lower)?.[1] ?? content) + ']'
  })
}

/** The text's stage directions as one instruction for OpenAI, which can't take them inline. */
export function scriptDirections(text: string): string {
  const directed = parts(text).filter((p) => p.direction !== null)
  if (directed.length === 0) return 'Mach die Pausen, die im Text mit „…“ markiert sind.'
  const list = directed.slice(0, 12).map((p) => `„${[...p.text].slice(0, 60).join('')}“: ${p.direction}`).join('; ')
  return `Regieanweisungen für einzelne Sätze, so umsetzen: ${list}. Mach die Pausen, die mit „…“ markiert sind.`
}

/** How OpenAI voices act when "Mit Emotionen sprechen" is on. */
export const emotionalDirections =
  'Sprich mit echten, hörbaren Emotionen, passend zum Inhalt jedes Satzes: Freude und Begeisterung, Spannung, ' +
  'Überraschung, Nachdenklichkeit oder Ernst. Variiere Tempo, Lautstärke und Tonhöhe lebendig, mach Pausen an ' +
  'spannenden Stellen und lächle hörbar bei schönen Momenten. Natürlich bleiben, nicht übertreiben.'

/** Markdown → what is read aloud (Notifier.plain): no formatting marks, headings and lines joined. */
export function plainFromMarkdown(md: string): string {
  let t = md
  t = t.replace(/```[\s\S]*?```/g, ' ')
  t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  t = t.replace(/`([^`]*)`/g, '$1')
  t = t.replace(/(\*\*|__)(.+?)\1/g, '$2').replace(/(\*|_)(\S(?:.*?\S)?)\1/g, '$2').replace(/~~(.+?)~~/g, '$1')
  t = t.replace(/^\s*>\s?/gm, '').replace(/^\s*([-*+]|\d+\.)\s+/gm, '').replace(/^\s*\|?[-:| ]+\|?\s*$/gm, '').replace(/\|/g, ' ')
  return t.split('\n').map((l) => l.replace(/^[#\s]+/, '')).filter((l) => l.trim() !== '').join(' ').replace(/\s{2,}/g, ' ').trim()
}

/** Splits at sentence ends into pieces of at most ~1200 characters (short first piece = quick start). */
export function chunks(text: string): string[] {
  const pieces: string[] = []
  let current = ''
  for (const s of sentences(text)) {
    const limit = pieces.length === 0 ? 300 : 1200
    if (current && current.length + s.length > limit) { pieces.push(current); current = '' }
    current += s
  }
  if (current.trim()) pieces.push(current)
  // Very long sentences: hard split so no request gets too big.
  return pieces.flatMap((p) => {
    if (p.length <= 3000) return [p]
    const out: string[] = []
    for (let i = 0; i < p.length; i += 3000) out.push(p.slice(i, i + 3000))
    return out
  })
}

// Language of a text among the models' languages; German when unsure (NLLanguageRecognizer in Swift). A small
// stop-word count is enough to pick between the languages a narration is likely in.
const stopWords: Record<string, string[]> = {
  de: ['der', 'die', 'das', 'und', 'ist', 'nicht', 'ich', 'du', 'wir', 'ein', 'eine', 'mit', 'auf', 'für', 'zu', 'es', 'sie', 'den', 'dem', 'auch', 'wie', 'aber'],
  en: ['the', 'and', 'is', 'are', 'you', 'not', 'this', 'that', 'with', 'for', 'of', 'to', 'it', 'we', 'a', 'in', 'on', 'be', 'have', 'what'],
  fr: ['le', 'la', 'les', 'et', 'est', 'une', 'un', 'des', 'pas', 'je', 'vous', 'nous', 'pour', 'avec', 'que', 'qui', 'dans', 'ce'],
  es: ['el', 'los', 'las', 'y', 'es', 'una', 'un', 'no', 'yo', 'que', 'para', 'con', 'por', 'del', 'como', 'pero', 'se'],
  it: ['il', 'lo', 'gli', 'e', 'è', 'una', 'non', 'che', 'per', 'con', 'sono', 'della', 'come', 'ma', 'questo'],
  nl: ['de', 'het', 'een', 'en', 'is', 'niet', 'ik', 'je', 'wij', 'met', 'voor', 'van', 'op', 'dat', 'zijn'],
  pt: ['o', 'os', 'as', 'e', 'é', 'uma', 'um', 'não', 'eu', 'que', 'para', 'com', 'por', 'do', 'da', 'como']
}

export function detectLanguage(text: string): string {
  const words = text.slice(0, 600).toLowerCase().match(/[\p{L}']+/gu) ?? []
  if (words.length < 3) return 'de'
  let best = 'de', bestScore = 0, total = 0
  for (const [lang, list] of Object.entries(stopWords)) {
    const set = new Set(list)
    const score = words.filter((w) => set.has(w)).length
    total += score
    if (score > bestScore) { best = lang; bestScore = score }
  }
  return bestScore > 0 && bestScore / Math.max(1, total) > 0.45 ? best : 'de'
}
