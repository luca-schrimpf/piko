import { app, dialog, systemPreferences } from 'electron'
import type { VoiceCatalog, VoiceOption } from '@shared/api/voice'
import { elevenAccount, elevenVoiceOf, voiceKeys } from '@shared/api/voice'
import { settings } from '../db'
import { broadcast, handle } from '../ipc'
import { isMac } from '../platform'
import { getSecret } from '../secrets'
import { audioInfo } from './audio'
import { designEleven, elevenStatus, previewEleven, saveEleven, searchEleven } from './eleven'
import * as dictation from './dictation'
import { warmHost } from './host'
import { warmListen } from './listen'
import * as library from './library'
import * as local from './local'
import { helperPath, qwenSupported, quitQwen } from './qwen'
import { previewVoice } from './preview'
import { defaultVoice, speakState, stopSpeaking, systemVoices, toggle } from './speaker'
import * as studio from './studio'
import { elevenVoices } from './tts'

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
  handle('voice.preview', (v, l, t, d) => (elevenVoiceOf(v) ? previewEleven(v) : previewVoice(v, l, t, d)))
  handle('voice.eleven.status', () => elevenStatus())
  handle('voice.eleven.search', (query, language) => searchEleven(query, language))
  handle('voice.eleven.design', (description, sample, language) => designEleven(description, sample, language))
  handle('voice.eleven.save', (id, name, description) => saveEleven(id, name, description))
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
