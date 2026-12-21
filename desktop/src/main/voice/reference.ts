import { app } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { modelById, supportsVoiceReference, voiceByStored } from './library'
import type { VoiceReference } from './qwen'

export const sampleSentence = (lang: string): string => ({
  de: 'Hallo! So klinge ich, wenn ich deinen Text einspreche.', fr: 'Bonjour ! Voici comment je sonne quand je lis ton texte.',
  es: '¡Hola! Así sueno cuando leo tu texto.', it: 'Ciao! Ecco come suono quando leggo il tuo testo.',
  nl: 'Hallo! Zo klink ik als ik je tekst voorlees.', pt: 'Olá! É assim que eu soo quando leio o teu texto.',
  ru: 'Привет! Вот как звучит мой голос, когда я читаю твой текст.',
  ja: 'こんにちは。あなたの文章を読むときの私の声は、こんな感じです。',
  ko: '안녕하세요. 제가 당신의 글을 읽을 때는 이런 목소리가 나요.',
  zh: '你好！这就是我朗读你的文字时的声音。'
} as Record<string, string>)[lang] ?? 'Hi there! This is how I sound when I read your text.'

export function referenceSample(voiceId: string, language: string, description: string) {
  const voice = voiceByStored(voiceId)
  const model = voice && modelById(voice.model)
  if (!model || !supportsVoiceReference(model)) return null
  const lang = model.languages.includes(language) ? language : model.languages[0]
  const instruction = voiceId.endsWith('/design') ? description.trim() : ''
  const text = sampleSentence(lang)
  const key = createHash('sha256').update(JSON.stringify([voiceId, model.revision, lang, instruction, text])).digest('hex')
  return { key, text, lang, instruction, preview: join(app.getPath('temp'), `piko-reference-${key}.wav`) }
}

export function projectVoiceReference(root: string, voiceId: string, language: string, description: string): VoiceReference | null {
  const sample = referenceSample(voiceId, language, description)
  if (!sample) return null
  const base = join(root, 'Stimmvorlagen', sample.key)
  const audio = base + '.wav'
  try {
    if (existsSync(audio) && readFileSync(base + '.txt', 'utf8') === sample.text) return { audio, text: sample.text }
  } catch { /* an incomplete reference must be confirmed again */ }
  return null
}

export function confirmVoiceReference(root: string, voiceId: string, language: string, description: string): void {
  const sample = referenceSample(voiceId, language, description)
  if (!sample || !existsSync(sample.preview)) throw new Error('Spiele zuerst die Hörprobe ab.')
  if (projectVoiceReference(root, voiceId, language, description)) return
  const dir = join(root, 'Stimmvorlagen')
  mkdirSync(dir, { recursive: true })
  const base = join(dir, sample.key)
  const pending = base + '.' + randomUUID() + '.tmp'
  try {
    copyFileSync(sample.preview, pending)
    writeFileSync(base + '.txt', sample.text)
    renameSync(pending, base + '.wav')
  } finally { rmSync(pending, { force: true }) }
}
