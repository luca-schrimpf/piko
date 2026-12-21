import { app, dialog, systemPreferences } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { VoiceCatalog, VoiceOption } from '@shared/api/voice'
import { elevenAccount, voiceKeys } from '@shared/api/voice'
import { settings } from '../db'
import { broadcast, handle } from '../ipc'
import { isMac } from '../platform'
import { getSecret } from '../secrets'
import { audioInfo } from './audio'
import * as dictation from './dictation'
import { hostCall, warmHost } from './host'
import { warmListen } from './listen'
import * as library from './library'
import * as local from './local'
import { helperPath, qwenSupported, quitQwen } from './qwen'
import { defaultVoice, speakState, stopSpeaking, systemVoices, toggle } from './speaker'
import * as studio from './studio'
import { elevenVoices } from './tts'
import { encodeWav } from './wav'

// Module "voice" (module C): voices, reading aloud, the voice studio and dictation. The Swift app has no agent tools
// of its own for voices (make_voiceover belongs to the video module, which calls synthesize() from service.ts).

let elevenProblem: string | null = null

function catalog(): VoiceCatalog {
  const cached = settings.get<string[][]>(voiceKeys.elevenVoices, []) ?? []
  return {
    hasOpenAIKey: !!getSecret('openai'), hasElevenKey: !!getSecret(elevenAccount),
    elevenVoices: cached.filter((v) => v.length === 2).map(([id, name]) => ({ id, name })),
    elevenProblem, local: library.infos(), listen: library.listenInfos(), defaultVoice: defaultVoice()
  }
}

async function loadEleven(): Promise<VoiceCatalog> {
  const key = getSecret(elevenAccount)
  if (!key) { settings.set(voiceKeys.elevenVoices, []); elevenProblem = null }
  else {
    try {
      const list: VoiceOption[] = await elevenVoices(key)
      settings.set(voiceKeys.elevenVoices, list.map((v) => [v.id, v.name]))
      elevenProblem = null
    } catch (e) { elevenProblem = (e as Error).message }
  }
  const c = catalog()
  broadcast('voice.catalogChanged', c)
  return c
}

const sampleSentence = (lang: string): string => ({
  de: 'Hallo! So klinge ich, wenn ich deinen Text einspreche.', fr: 'Bonjour ! Voici comment je sonne quand je lis ton texte.',
  es: '¡Hola! Así sueno cuando leo tu texto.', it: 'Ciao! Ecco come suono quando leggo il tuo testo.',
  nl: 'Hallo! Zo klink ik als ik je tekst voorlees.', pt: 'Olá! É assim que eu soo quando leio o teu texto.'
} as Record<string, string>)[lang] ?? 'Hi there! This is how I sound when I read your text.'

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
async function preview(voiceId: string, language: string, text: string, description = ''): Promise<void> {
  const lib = library.libraryState()
  if (lib.previewing === voiceId) { previewToken++; library.setPreview(null, false); void hostCall('stopPlay').catch(() => undefined); return }
  const my = ++previewToken
  stopSpeaking()
  void hostCall('stopPlay').catch(() => undefined)
  const voice = library.voiceByStored(voiceId)
  const model = voice && library.modelById(voice.model)
  if (!voice || !model) return
  const lang = model.languages.includes(language) ? language : model.languages[0]
  library.setPreview(voiceId, true)
  try {
    const words = excerpt(text)
    const dir = join(app.getPath('userData'), 'Stimmproben')
    mkdirSync(dir, { recursive: true })
    let file = join(dir, `${voice.model}_${voice.voiceID}_${lang}.wav`)
    // "Stimme beschreiben" changes how a Qwen voice sounds: its samples are cached per description.
    const how = local.describesVoice(model) ? description.trim() : ''
    if (words || how) file = join(app.getPath('temp'), `piko-probe-${createHash('sha256').update(voiceId + '|' + lang + '|' + how + '|' + words).digest('hex').slice(0, 32)}.wav`)
    if (!existsSync(file)) {
      const r = await local.samples(words || sampleSentence(lang), voiceId, lang, { instruction: how || null })
      writeFileSync(file, encodeWav(r.samples, r.rate))
    }
    if (my !== previewToken) return
    library.setPreview(voiceId, false)
    await hostCall('play', { url: pathToFileURL(file).href, rate: 1 })
  } catch (e) {
    if (my === previewToken) library.setProblem((e as Error).message)
  } finally {
    if (my === previewToken) library.setPreview(null, false)
  }
}

export function startVoice(): void {
  library.refresh()
  handle('voice.catalog', () => catalog())
  handle('voice.systemVoices', () => systemVoices())
  handle('voice.loadElevenVoices', () => loadEleven())
  handle('voice.toggle', (id, text, voice, rate) => toggle(id, text, voice, rate))
  handle('voice.stop', () => stopSpeaking())
  handle('voice.state', () => speakState())

  handle('voice.library', () => library.libraryState())
  handle('voice.library.download', (id) => library.download(id))
  handle('voice.library.cancel', (id) => library.cancelDownload(id))
  handle('voice.library.delete', (id) => { local.unload(id); library.remove(id); broadcast('voice.catalogChanged', catalog()) })
  handle('voice.library.clearProblem', () => library.setProblem(null))
  handle('voice.preview', (v, l, t, d) => preview(v, l, t, d))
  handle('voice.qwenStatus', () => ({ supported: qwenSupported, helper: !!helperPath() }))
  handle('voice.library.addFolder', async () => {
    const r = await dialog.showOpenDialog({ title: 'Modell-Ordner wählen', message: 'Wähl den Ordner des Sprachmodells (mit config.json und .safetensors-Dateien).', properties: ['openDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    try { library.addFolder(r.filePaths[0]); broadcast('voice.catalogChanged', catalog()); return null } catch (e) { return (e as Error).message }
  })
  handle('voice.library.addRepo', async (link) => {
    try { await library.addRepo(link); broadcast('voice.catalogChanged', catalog()); return null } catch (e) { return (e as Error).message }
  })

  handle('voice.studio.record', (a, c, t) => studio.record(a, c, t))
  handle('voice.studio.cancel', (a) => studio.cancel(a))
  handle('voice.studio.state', (a) => studio.studioState(a))

  handle('voice.micAccess', async () => {
    if (!isMac) return systemPreferences.getMediaAccessStatus?.('microphone') !== 'denied'
    if (systemPreferences.getMediaAccessStatus('microphone') === 'granted') return true
    return systemPreferences.askForMediaAccess('microphone')
  })
  handle('voice.transcribeAudio', (data, mime) => dictation.transcribeRecording(data, mime))
  handle('voice.warmListen', () => warmListen())
  handle('voice.cleanup', (raw) => dictation.cleanup(raw, null))
  handle('voice.applyShortcut', () => dictation.applyShortcut())
  handle('voice.dictationStatus', () => dictation.dictationStatus())
  handle('voice.requestTrust', () => dictation.requestTrust())
  handle('voice.audioInfo', (p, n) => audioInfo(p, n))

  app.on('will-quit', quitQwen)
  dictation.applyShortcut()
  // The page for audio, system voices and the microphone, ready before the first ▶︎.
  setTimeout(warmHost, 1500)
  if (getSecret(elevenAccount) && !(settings.get<string[][]>(voiceKeys.elevenVoices, []) ?? []).length) void loadEleven()
}
