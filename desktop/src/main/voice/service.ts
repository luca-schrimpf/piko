// What other modules may call from the voice module (runtime: read replies aloud; video: voiceovers). Owner: module C.
import { randomUUID } from 'node:crypto'
import { transcribeFile } from './dictation'
import { allModels } from './library'
import { speakAs, stopSpeaking as stop, synthesizeFile, type SynthesizeOptions } from './speaker'

/** "<engine>:<voice>" as stored in Agent.voiceID; empty = default voice from settings. */
export type VoiceRef = string

/** Speaks text aloud now (queued). Resolves when done or stopped. */
export async function speak(text: string, voice: VoiceRef, opts: { rate?: number } = {}): Promise<void> {
  await speakAs('runtime:' + randomUUID(), text, voice, opts.rate ?? 0)
}

export function stopSpeaking(): void { stop() }

/** Renders speech to an audio file (m4a/wav/mp3) and returns its absolute path. `style`, `language`, `expressive`: see SynthesizeOptions. */
export async function synthesize(text: string, voice: VoiceRef, opts: SynthesizeOptions = {}): Promise<string> {
  return synthesizeFile(text, voice, opts)
}

/** Transcribes an audio file (dictation, video analysis). */
export async function transcribe(audioPath: string, opts: { language?: string; signal?: AbortSignal } = {}): Promise<string> {
  return transcribeFile(audioPath, opts)
}

/** Any audio file as 16 kHz mono samples (video: subtitle timing). */
export { decodeAudio } from './listen'
export { requireLocalVoice } from './local'
export { ELEVEN_MISSING, elevenAccess, elevenTakes, knownTier } from './eleven'
export { convert } from './audio'
export { supportsVoiceReference } from './library'
export { confirmVoiceReference, projectVoiceReference } from './reference'
export { previewVoice } from './preview'

/** Piko's voice models on this computer (built-in ones fit for this OS, plus the user's own), for picking a voice by name. */
export function localVoiceModels(): { id: string; languages: string[]; voices: { id: string; model: string; voiceID: string; name: string; detail: string }[] }[] {
  return allModels().map((m) => ({ id: m.id, languages: m.languages, voices: m.voices }))
}
