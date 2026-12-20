import { useEffect } from 'react'
import { engineLabel, openAIVoices, parseVoiceRef } from '@shared/api/voice'
import { Button } from '@/components/ui'
import { invoke } from '@/lib/api'
import { textId, useCatalog, useSpeakState, useSystemVoices } from './hooks'

// Picks a voice from the system, OpenAI, ElevenLabs and Piko's own voices, with "Probe hören" (VoicePicker.swift).

export function VoicePicker({ value, onChange, allowsDefault = false, sampleName = 'Piko', rate = 0, label = 'Stimme' }: {
  value: string; onChange: (v: string) => void
  /** Agents can say "Standard" (empty) and follow the voice from Settings. */
  allowsDefault?: boolean; sampleName?: string
  /** Reading speed for the sample; 0 = speed from Settings. */
  rate?: number; label?: string
}): React.JSX.Element {
  const catalog = useCatalog()
  const system = useSystemVoices()
  const speaking = useSpeakState()
  const platform = window.piko.platform
  const ref = parseVoiceRef(value)
  const sample = `Hallo, ich bin ${sampleName}. So klinge ich, wenn ich dir deine Antworten vorlese.`
  const sampleId = textId('sample', sample)
  useEffect(() => {
    if (catalog?.hasElevenKey && catalog.elevenVoices.length === 0 && !catalog.elevenProblem) void invoke('voice.loadElevenVoices')
  }, [catalog?.hasElevenKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const nameOf = (stored: string): string => {
    const r = parseVoiceRef(stored)
    if (r.engine === 'system') return r.voice ? system.find((v) => v.id === r.voice)?.name ?? r.voice : 'Beste Systemstimme'
    if (r.engine === 'openai') return 'OpenAI ' + (openAIVoices.find((v) => v.id === r.voice)?.name.split(' – ')[0] ?? r.voice)
    if (r.engine === 'elevenlabs') return 'ElevenLabs ' + (catalog?.elevenVoices.find((v) => v.id === r.voice)?.name ?? '')
    for (const m of catalog?.local ?? []) { const v = m.voices.find((x) => x.id === r.voice); if (v) return 'Piko ' + v.name }
    return 'Piko-Stimme'
  }
  const installed = (catalog?.local ?? []).filter((m) => m.installed)
  const localKnown = installed.some((m) => m.voices.some((v) => 'local:' + v.id === value))
  const playing = speaking.id === sampleId

  return (
    <div className="col" style={{ gap: 6 }}>
      <label style={{ display: 'block' }}>
        <span className="label">{label}</span>
        <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
          {allowsDefault && <option value="">Standard ({nameOf(catalog?.defaultVoice ?? 'system:')})</option>}
          <optgroup label={engineLabel('system', platform)}>
            <option value="system:">{platform === 'darwin' ? 'Beste Mac-Stimme (Siri, falls geladen)' : 'Beste Windows-Stimme'}</option>
            {system.map((v) => <option key={v.id} value={'system:' + v.id}>{v.name}</option>)}
            {ref.engine === 'system' && ref.voice && !system.some((v) => v.id === ref.voice) && <option value={value}>{ref.voice}</option>}
          </optgroup>
          {(catalog?.hasOpenAIKey || ref.engine === 'openai') && (
            <optgroup label={engineLabel('openai', platform)}>
              {openAIVoices.map((v) => <option key={v.id} value={'openai:' + v.id}>{v.name}</option>)}
            </optgroup>
          )}
          {(catalog?.hasElevenKey || ref.engine === 'elevenlabs') && (
            <optgroup label={engineLabel('elevenlabs', platform)}>
              {(catalog?.elevenVoices ?? []).map((v) => <option key={v.id} value={'elevenlabs:' + v.id}>{v.name}</option>)}
              {ref.engine === 'elevenlabs' && !catalog?.elevenVoices.some((v) => v.id === ref.voice) && <option value={value}>ElevenLabs-Stimme</option>}
            </optgroup>
          )}
          {(installed.length > 0 || ref.engine === 'local') && (
            <optgroup label={engineLabel('local', platform)}>
              {installed.flatMap((m) => m.voices.map((v) => <option key={v.id} value={'local:' + v.id}>{v.name} – {m.name}</option>))}
              {ref.engine === 'local' && !localKnown && <option value={value}>Piko-Stimme (nicht geladen)</option>}
            </optgroup>
          )}
        </select>
      </label>
      <div className="row">
        <Button small kind="ghost" icon={playing ? (speaking.preparing ? 'loader' : 'circle-stop') : 'circle-play'}
          onClick={() => void invoke('voice.toggle', sampleId, sample, value || (catalog?.defaultVoice ?? ''), rate)}>
          {playing ? (speaking.preparing ? 'Lädt …' : 'Stopp') : 'Probe hören'}
        </Button>
        <div className="grow" />
        {speaking.problem && <span style={{ color: 'var(--error)', fontSize: 12 }}>{speaking.problem}</span>}
      </div>
    </div>
  )
}
