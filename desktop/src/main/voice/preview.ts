import { app } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { hostCall } from './host'
import * as library from './library'
import * as local from './local'
import type { VoiceReference } from './qwen'
import { referenceSample, sampleSentence } from './reference'
import { stopSpeaking } from './speaker'
import { encodeWav } from './wav'

/** The start of a text, enough to judge a voice: whole sentences up to about 140 characters (LocalVoiceStore.excerpt). */
function excerpt(input: string): string {
  const text = input.replace(/\s+/g, ' ').trim()
  if (text.length <= 140) return text
  let result = ''
  for (const s of new Intl.Segmenter('de', { granularity: 'sentence' }).segment(text)) {
    const sentence = s.segment.trim()
    if (!sentence) continue
    if (!result || result.length + sentence.length + 1 <= 140) result += (result ? ' ' : '') + sentence
    if (result.length >= 60) break
  }
  if (result.length <= 180) return result
  let words = ''
  for (const w of result.split(' ')) { if (words.length + w.length + 1 > 140) break; words += (words ? ' ' : '') + w }
  return words.replace(/[,;:–-]+$/, '') + '.'
}

let previewToken = 0
export async function previewVoice(voiceId: string, language: string, text: string, description = '', asReference = false, approved?: VoiceReference | null): Promise<boolean> {
  const lib = library.libraryState()
  if (lib.previewing === voiceId) { previewToken++; library.setPreview(null, false); void hostCall('stopPlay').catch(() => undefined); return false }
  const my = ++previewToken
  stopSpeaking()
  void hostCall('stopPlay').catch(() => undefined)
  const voice = library.voiceByStored(voiceId)
  const model = voice && library.modelById(voice.model)
  if (!voice || !model) return false
  const lang = model.languages.includes(language) ? language : model.languages[0]
  library.setPreview(voiceId, true)
  try {
    const ref = asReference ? referenceSample(voiceId, language, description) : null
    const words = ref?.text ?? excerpt(text)
    const dir = join(app.getPath('userData'), 'Stimmproben')
    mkdirSync(dir, { recursive: true })
    let file = join(dir, `${voice.model}_${voice.voiceID}_${lang}.wav`)
    // "Stimme beschreiben" changes how a Qwen voice sounds: its samples are cached per description.
    const how = ref?.instruction ?? (local.describesVoice(model) ? description.trim() : '')
    if (approved && words && !asReference) {
      const key = createHash('sha256').update('regie1|' + voiceId + lang + words).update(readFileSync(approved.audio)).digest('hex')
      file = join(app.getPath('temp'), 'piko-szene-' + key + '.wav')
    } else if (approved) file = approved.audio
    else if (ref) file = ref.preview
    else if (words || how) file = join(app.getPath('temp'), `piko-probe-${createHash('sha256').update(voiceId + '|' + lang + '|' + how + '|' + words).digest('hex').slice(0, 32)}.wav`)
    if (!existsSync(file)) {
      const r = await local.samples(words || sampleSentence(lang), voiceId, lang, { instruction: how || null, exactVoice: true, reference: approved ?? undefined })
      if (!r.samples.length) throw new Error('Das Sprachmodell hat keinen Ton erzeugt.')
      writeFileSync(file, encodeWav(r.samples, r.rate))
    }
    if (my !== previewToken) return false
    library.setPreview(voiceId, false)
    const played = await hostCall('play', { url: pathToFileURL(file).href, rate: 1 })
    return played === true && my === previewToken
  } catch (e) {
    if (my === previewToken) library.setProblem((e as Error).message)
    return false
  } finally {
    if (my === previewToken) library.setPreview(null, false)
  }
}

