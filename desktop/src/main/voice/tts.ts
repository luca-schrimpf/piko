import type { VoiceOption } from '@shared/api/voice'
import { elevenAccount } from '@shared/api/voice'
import { getSecret } from '../secrets'
import { elevenLabs as elevenScript, emotionalDirections, hasDirections, plain, scriptDirections } from './script'

// TTSClient (Speech.swift): spoken audio (mp3) from OpenAI or ElevenLabs, and speech to text from OpenAI.

export const openAIKey = (): string | null => getSecret('openai')
export const elevenKey = (): string | null => getSecret(elevenAccount)

async function send(url: string, init: RequestInit, service: string, timeoutMs = 60_000): Promise<Response> {
  const timeout = AbortSignal.timeout(Math.max(60_000, timeoutMs))
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  const res = await fetch(url, { ...init, signal })
  if (res.ok) return res
  const body = await res.text().catch(() => '')
  if (res.status === 401 || res.status === 403) throw new Error(`${service}: Key ungültig oder ohne Berechtigung.`)
  if (res.status === 429) throw new Error(`${service}: Gerade zu viele Anfragen oder Limit erreicht.`)
  if (body.includes('quota_exceeded')) throw new Error('ElevenLabs: Keine Credits mehr für diesen Monat.')
  if (body.includes('insufficient_quota')) throw new Error('OpenAI: Kein Guthaben mehr.')
  throw new Error(`${service} antwortet mit Fehler ${res.status}.`)
}

/** `instructions`: how OpenAI voices speak; `expressive`: with emotion (OpenAI directions, ElevenLabs Eleven v4). */
export async function onlineAudio(text: string, engine: 'openai' | 'elevenlabs', voice: string,
  opts: { instructions?: string; previous?: string; next?: string; expressive?: boolean; signal?: AbortSignal } = {}): Promise<Buffer> {
  const directed = hasDirections(text)
  if (engine === 'openai') {
    const key = openAIKey()
    if (!key) throw new Error('Für OpenAI-Stimmen fehlt der OpenAI-Key.')
    const res = await send('https://api.openai.com/v1/audio/speech', {
      method: 'POST', signal: opts.signal,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-4o-mini-tts', voice: voice || 'marin', input: directed ? plain(text) : text,
        instructions: (opts.instructions ?? (opts.expressive || directed ? emotionalDirections
          : 'Sprich natürlich, locker und freundlich, wie in einem echten Gespräch. Nicht vorlesen wie ein Nachrichtensprecher.'))
          + (directed ? ' ' + scriptDirections(text) : ''),
        response_format: 'mp3'
      })
    }, 'OpenAI')
    return Buffer.from(await res.arrayBuffer())
  }
  const key = elevenKey()
  if (!key) throw new Error('Für ElevenLabs-Stimmen fehlt der ElevenLabs-Key.')
  if (!voice) throw new Error('Keine ElevenLabs-Stimme gewählt.')
  const v4 = !!opts.expressive || directed
  const body: Record<string, unknown> = { text: directed ? elevenScript(text) : text, model_id: v4 ? 'eleven_v4' : 'eleven_multilingual_v2' }
  if (!v4 && opts.previous) body.previous_text = opts.previous.slice(-1000)
  if (!v4 && opts.next) body.next_text = opts.next.slice(0, 1000)
  const res = await send(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
    method: 'POST', signal: opts.signal,
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify(body)
  }, 'ElevenLabs')
  return Buffer.from(await res.arrayBuffer())
}

export async function elevenVoices(key: string): Promise<VoiceOption[]> {
  const res = await send('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key } }, 'ElevenLabs')
  const json = (await res.json()) as { voices: { voice_id: string; name: string; labels?: Record<string, string> }[] }
  return json.voices.map((v) => {
    const traits = [v.labels?.gender, v.labels?.accent].filter(Boolean).join(', ')
    return { id: v.voice_id, name: traits ? `${v.name} – ${traits}` : v.name }
  }).sort((a, b) => a.name.localeCompare(b.name))
}

/** Speech to text with OpenAI (gpt-4o-transcribe). `prompt`: names and words to spell right. */
export async function transcribeBytes(data: Uint8Array, filename: string, mime: string, opts: { language?: string; prompt?: string; signal?: AbortSignal } = {}): Promise<string> {
  const key = openAIKey()
  if (!key) throw new Error('Zum Diktieren braucht Piko einen OpenAI-Key (Einstellungen → API-Keys).')
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(data)], { type: mime }), filename)
  form.append('model', 'gpt-4o-transcribe')
  form.append('response_format', 'json')
  if (opts.language) form.append('language', opts.language)
  if (opts.prompt) form.append('prompt', opts.prompt)
  const res = await send('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST', signal: opts.signal, headers: { Authorization: `Bearer ${key}` }, body: form
  }, 'OpenAI', 300_000)
  const json = (await res.json()) as { text?: string }
  return (json.text ?? '').trim()
}
