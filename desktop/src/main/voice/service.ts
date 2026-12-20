// What other modules may call from the voice module (runtime: read replies aloud; video: voiceovers). Owner: module C.
import { randomUUID } from 'node:crypto'
import { transcribeFile } from './dictation'
import { speakAs, stopSpeaking as stop, synthesizeFile } from './speaker'

/** "<engine>:<voice>" as stored in Agent.voiceID; empty = default voice from settings. */
export type VoiceRef = string

/** Speaks text aloud now (queued). Resolves when done or stopped. */
export async function speak(text: string, voice: VoiceRef, opts: { rate?: number } = {}): Promise<void> {
  await speakAs('runtime:' + randomUUID(), text, voice, opts.rate ?? 0)
}

export function stopSpeaking(): void { stop() }

/** Renders speech to an audio file (m4a/wav/mp3) and returns its absolute path. */
export async function synthesize(text: string, voice: VoiceRef, opts: { rate?: number; outPath?: string; signal?: AbortSignal } = {}): Promise<string> {
  return synthesizeFile(text, voice, opts)
}

/** Transcribes an audio file (dictation, video analysis). */
export async function transcribe(audioPath: string, opts: { language?: string; signal?: AbortSignal } = {}): Promise<string> {
  return transcribeFile(audioPath, opts)
}
