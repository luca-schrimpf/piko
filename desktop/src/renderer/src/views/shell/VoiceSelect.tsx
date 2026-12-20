import { useEffect, useState } from 'react'
import { openAIVoices, type VoiceCatalog, type VoiceOption } from '@shared/api/voice'
import { invoke } from '@/lib/api'

// A compact VoicePicker (VoicePicker.swift) for the agent editor: "<engine>:<voice>", "" = default voice.

export function VoiceSelect({ value, onChange, allowsDefault }: { value: string; onChange: (v: string) => void; allowsDefault?: boolean }): React.JSX.Element {
  const [catalog, setCatalog] = useState<VoiceCatalog | null>(null)
  const [system, setSystem] = useState<VoiceOption[]>([])
  useEffect(() => {
    invoke('voice.catalog').then(setCatalog).catch(() => {})
    invoke('voice.systemVoices').then(setSystem).catch(() => {})
  }, [])
  const local = (catalog?.local ?? []).filter((m) => m.installed)
  const known = new Set<string>([''])
  const group = (label: string, items: { id: string; name: string }[]): React.JSX.Element | null => {
    if (items.length === 0) return null
    items.forEach((i) => known.add(i.id))
    return <optgroup label={label}>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</optgroup>
  }
  const groups = [
    group('Piko-Stimmen', local.flatMap((m) => m.voices.map((v) => ({ id: `local:${v.voiceID}`, name: `${v.name} – ${m.name}` })))),
    group('System', system.map((v) => ({ id: `system:${v.id}`, name: v.name }))),
    catalog?.hasOpenAIKey ? group('OpenAI', openAIVoices.map((v) => ({ id: `openai:${v.id}`, name: v.name }))) : null,
    catalog?.hasElevenKey ? group('ElevenLabs', catalog.elevenVoices.map((v) => ({ id: `elevenlabs:${v.id}`, name: v.name }))) : null
  ]
  return (
    <label style={{ display: 'block' }}>
      <span className="label">Stimme</span>
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        {allowsDefault && <option value="">Standardstimme (Einstellungen)</option>}
        {!allowsDefault && <option value="system:">Systemstimme</option>}
        {groups}
        {!known.has(value) && value !== 'system:' && <option value={value}>{value}</option>}
      </select>
    </label>
  )
}
