import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { StudioState } from '@shared/api/voice'
import { voiceKeys } from '@shared/api/voice'
import { newChat, newMessage } from '@shared/models'
import { agents, chats, messages, settings } from '../db'
import { workspaceOf } from '../library/workspace'
import { broadcast } from '../ipc'
import { ffmpeg, writeSamples } from './audio'
import * as library from './library'
import * as local from './local'

// The voice studio (VoiceStudioSession in VoiceStudioPanel.swift): records text with a Piko voice into the agent's
// "Sprecher" folder and puts the recording into the chat as a voice note.

const jobs = new Map<string, { abort: AbortController; state: StudioState }>()

export function studioState(agentId: string): StudioState {
  return jobs.get(agentId)?.state ?? lastProblem.get(agentId) ?? { agentId, recording: false, startedAt: null, expected: 5, problem: null }
}
const lastProblem = new Map<string, StudioState>()
const emit = (s: StudioState): void => broadcast('voice.studio', s)

/** The studio's voice for an agent ("pocket-de/alba"); the first installed model when the saved one is gone. */
export function choice(agentId: string): string {
  const stored = settings.get<string>(voiceKeys.studioChoice(agentId), '')
  if (stored && library.voiceByStored(stored)) {
    const [m] = library.splitVoice(stored)
    const model = library.modelById(m)
    if (model && library.folderOf(model)) return stored
  }
  const models = library.allModels()
  const installed = models.find((m) => library.folderOf(m))
  return installed ? installed.voices[0].id : stored || models[0].voices[0].id
}

/** Measured on an M-series Mac: Supertonic about a quarter of the audio's length, Pocket TTS about a fifth plus loading,
 * Qwen3-TTS about real time plus loading the model. */
export function estimate(kind: library.ModelKind, text: string, speed: number): number {
  if (kind === 'supertonic') return 1 + text.length / 15 * 0.27 / speed
  if (kind === 'pocket') return 3 + text.length / 15 * 0.2
  if (kind === 'kokoro') return 2 + text.length / 15 * 0.25 / speed
  return 15 + text.length / 15
}

/** "Stimme beschreiben" in the studio, per agent (VoiceStudioSession.voiceDescription); for Qwen3-TTS and own models. */
export const description = (agentId: string): string => settings.get<string>(voiceKeys.studioDescription(agentId), '') ?? ''

const fileSafe = (name: string): string => {
  const cleaned = name.replace(/[^\p{L}\p{N} \-_.]/gu, '-').trim()
  return cleaned ? cleaned.slice(0, 60) : 'Stimme'
}

const stamp = (d = new Date()): string => {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`
}

export async function record(agentId: string, chatId: string | null, input: string): Promise<{ path: string; messageId: string } | null> {
  const text = input.trim()
  const agent = agents.get(agentId)
  if (!text || !agent || jobs.has(agentId)) return null
  lastProblem.delete(agentId)
  const stored = choice(agentId)
  const voice = library.voiceByStored(stored)
  const model = voice && library.modelById(voice.model)
  if (!voice || !model) return null
  const speed = model.adjustableSpeed ? settings.get<number>(voiceKeys.studioSpeed(agentId), 1) || 1 : 1
  const language = settings.get<string>(voiceKeys.studioLanguage(agentId), 'de') || 'de'
  const lang = model.languages.includes(language) ? language : model.languages[0]
  const abort = new AbortController()
  const state: StudioState = { agentId, recording: true, startedAt: Date.now(), expected: estimate(model.kind, text, speed), problem: null }
  jobs.set(agentId, { abort, state })
  emit(state)
  let file = ''
  try {
    const folder = join(workspaceOf(agent).root, 'Sprecher')
    mkdirSync(folder, { recursive: true })
    file = join(folder, `${stamp()} ${fileSafe(voice.name)}.${ffmpeg() ? 'm4a' : 'wav'}`)
    const r = await local.samples(text, stored, lang, { speed, signal: abort.signal, instruction: description(agentId) })
    if (abort.signal.aborted) return null
    file = await writeSamples(r.samples, r.rate, file)
    if (abort.signal.aborted) { rmSync(file, { force: true }); return null }
    const chat = (chatId && chats.get(chatId)) || chats.list(agentId)[0] || chats.put(newChat({ agentId }))
    if (chat.title === 'Neuer Chat') chats.patch(chat.id, { title: text.slice(0, 40) })
    const m = messages.put(newMessage({
      chatId: chat.id, role: 'tool', text: `Eingesprochen mit ${voice.name} · ${model.name}`, icon: 'audio-waveform', detail: text, images: [file]
    }))
    return { path: file, messageId: m.id }
  } catch (e) {
    if (abort.signal.aborted || (e as Error).name === 'AbortError' || (e as Error).message === 'Abgebrochen') return null
    const failed = { ...state, recording: false, startedAt: null, problem: (e as Error).message }
    lastProblem.set(agentId, failed)
    emit(failed)
    return null
  } finally {
    jobs.delete(agentId)
    if (!lastProblem.has(agentId)) emit({ ...state, recording: false, startedAt: null })
  }
}

export function cancel(agentId: string): void {
  jobs.get(agentId)?.abort.abort()
  lastProblem.delete(agentId)
}

export function clearProblem(agentId: string): void { lastProblem.delete(agentId); emit(studioState(agentId)) }
