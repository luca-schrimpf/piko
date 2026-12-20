import { useEffect, useState } from 'react'
import type { SpeakState, VoiceCatalog, VoiceLibraryState, VoiceOption } from '@shared/api/voice'
import { invoke, useEvent } from '@/lib/api'

// Shared state of the voice module in the window.

export function useSpeakState(): SpeakState {
  const [s, setS] = useState<SpeakState>({ id: null, preparing: false, problem: null })
  useEffect(() => { void invoke('voice.state').then(setS) }, [])
  useEvent('voice.speaking', setS)
  return s
}

export function useLibrary(): VoiceLibraryState {
  const [s, setS] = useState<VoiceLibraryState>({ installed: [], downloading: {}, problem: null, previewing: null, previewLoading: false })
  useEffect(() => { void invoke('voice.library').then(setS) }, [])
  useEvent('voice.library', setS)
  return s
}

/** The catalog; reloads when keys, ElevenLabs voices or the library change. */
export function useCatalog(): VoiceCatalog | undefined {
  const [c, setC] = useState<VoiceCatalog>()
  const reload = (): void => { void invoke('voice.catalog').then(setC) }
  useEffect(reload, [])
  useEvent('voice.catalogChanged', setC)
  useEvent('voice.library', reload)
  useEvent('db.changed', (e) => { if (e.table === 'settings') reload() })
  return c
}

let systemCache: VoiceOption[] | null = null
export function useSystemVoices(): VoiceOption[] {
  const [v, setV] = useState<VoiceOption[]>(systemCache ?? [])
  useEffect(() => { if (!systemCache) void invoke('voice.systemVoices').then((list) => { systemCache = list; setV(list) }) }, [])
  return v
}

export const formatBytes = (n: number): string =>
  n >= 1e9 ? `${(n / 1e9).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB` : `${Math.round(n / 1e6)} MB`

/** Language name in German ("de" → "Deutsch"). */
export const languageName = (code: string): string => {
  try { return new Intl.DisplayNames(['de'], { type: 'language' }).of(code) ?? code } catch { return code }
}

/** Short stable id for a text (which message is being read). */
export function textId(prefix: string, text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0
  return `${prefix}:${h.toString(16)}:${text.length}`
}
