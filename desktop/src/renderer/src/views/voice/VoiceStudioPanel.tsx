import { useEffect, useState } from 'react'
import { qwenTemplates, voiceKeys, type LocalModelInfo, type StudioState } from '@shared/api/voice'
import { Button } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { invoke, useEvent, useSetting } from '@/lib/api'
import { formatBytes, languageName, useCatalog, useLibrary } from './hooks'

// The voice agent's studio (VoiceStudioBar / VoiceStudioStatus in VoiceStudioPanel.swift): pick a Piko voice, hear a
// sample, set language and speed, and record ("Einsprechen") a text into the agent's "Sprecher" folder; the recording
// lands in the chat as a voice note.
// Difference to the Mac app: there the studio *is* the composer (mode switch "Einsprechen | Chat" on one send button).
// Here it sits above the chat composer with its own text field, so chatting and recording stay side by side.
// Qwen3-TTS and own models (Mac with Apple chip) add "Stimme beschreiben": how the voice speaks, with templates.

const speeds = [0.8, 0.9, 1, 1.1, 1.25, 1.5]
const speedLabel = (v: number): string => (v === 1 ? 'Normal' : `${v.toLocaleString('de-DE')}×`)

export function VoiceStudioPanel({ agentId }: { agentId: string }): React.JSX.Element | null {
  const catalog = useCatalog()
  const lib = useLibrary()
  const [stored, setStored] = useSetting<string>(voiceKeys.studioChoice(agentId), '')
  const [speed, setSpeed] = useSetting<number>(voiceKeys.studioSpeed(agentId), 1)
  const [language, setLanguage] = useSetting<string>(voiceKeys.studioLanguage(agentId), 'de')
  const [description, setDescription] = useSetting<string>(voiceKeys.studioDescription(agentId), '')
  const [describing, setDescribing] = useState(false)
  const [text, setText] = useState('')
  const [state, setState] = useState<StudioState>({ agentId, recording: false, startedAt: null, expected: 5, problem: null })
  const [open, setOpen] = useState(true)
  const [now, setNow] = useState(Date.now())

  useEffect(() => { void invoke('voice.studio.state', agentId).then(setState) }, [agentId])
  useEvent('voice.studio', (s) => { if (s.agentId === agentId) setState(s) })
  useEffect(() => {
    if (!state.recording) return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [state.recording])

  if (!catalog) return null
  const installed = catalog.local.filter((m) => m.installed)

  // No Piko voice on this computer yet: offer the library first.
  if (installed.length === 0) return <FirstModel models={catalog.local} downloading={lib.downloading} problem={lib.problem} />

  // The saved voice, or the first one of an installed model (the saved model may have been removed).
  const [savedModel, savedVoice] = stored.split('/')
  const model: LocalModelInfo = installed.find((m) => m.id === savedModel) ?? installed[0]
  const voice = model.voices.find((v) => v.voiceID === savedVoice) ?? model.voices[0]
  const lang = model.languages.includes(language) ? language : model.languages[0]
  const previewing = lib.previewing === voice.id
  const canRecord = text.trim().length > 0 && !state.recording
  const elapsed = state.startedAt ? (now - state.startedAt) / 1000 : 0

  const record = async (): Promise<void> => {
    if (!canRecord) return
    const r = await invoke('voice.studio.record', agentId, null, text)
    if (r) setText('')
  }

  return (
    <div className="card" style={{ margin: '0 0 8px', padding: open ? 10 : '6px 10px' }}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <Icon name="audio-waveform" size={14} color="var(--accent)" />
        <span className="display" style={{ fontSize: 13 }}>Sprachstudio</span>
        <select className="field" style={{ width: 'auto', height: 26, fontSize: 12.5 }} value={voice.id} title="Stimme und Sprachmodell wählen"
          onChange={(e) => setStored(e.target.value)}>
          {installed.map((m) => (
            <optgroup key={m.id} label={m.name}>
              {m.voices.map((v) => <option key={v.id} value={v.id}>{v.name}{v.detail ? ` – ${v.detail}` : ''}</option>)}
            </optgroup>
          ))}
        </select>
        <Button small kind="ghost" icon={previewing ? (lib.previewLoading ? 'loader-circle' : 'square') : 'play'}
          title={text.trim() ? `Die ersten Worte deines Textes mit ${voice.name} anhören` : `Hörprobe von ${voice.name}`}
          onClick={() => void invoke('voice.preview', voice.id, lang, text, model.describes ? description : '')} />
        {model.describes && (
          <Button small kind="ghost" icon="wand-sparkles" title={description.trim() || 'Beschreib, wie die Stimme klingen soll – mit Vorlagen'}
            onClick={() => setDescribing(!describing)}>
            <span style={{ color: description.trim() ? 'var(--accent)' : undefined }}>Stimme beschreiben</span>
          </Button>
        )}
        {model.languages.length > 1 && (
          <select className="field" style={{ width: 'auto', height: 26, fontSize: 12.5 }} value={lang} title="Sprache des Textes" onChange={(e) => setLanguage(e.target.value)}>
            {model.languages.map((c) => <option key={c} value={c}>{languageName(c)}</option>)}
          </select>
        )}
        {model.adjustableSpeed && (
          <select className="field figure" style={{ width: 'auto', height: 26, fontSize: 12.5 }} value={speed || 1} title="Sprechtempo" onChange={(e) => setSpeed(Number(e.target.value))}>
            {speeds.map((v) => <option key={v} value={v}>{speedLabel(v)}</option>)}
          </select>
        )}
        <span className="grow" />
        <Button small kind="ghost" icon={open ? 'chevron-up' : 'chevron-down'} title={open ? 'Einklappen' : 'Aufklappen'} onClick={() => setOpen(!open)} />
      </div>

      {open && model.describes && describing && (
        <div style={{ marginTop: 8 }}>
          <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
            {qwenTemplates.map((t) => (
              <button key={t.name} type="button" className="chip" style={{ fontSize: 11.5, cursor: 'pointer' }} onClick={() => setDescription(t.text)}>{t.name}</button>
            ))}
          </div>
          <textarea className="field" rows={2} value={description} onChange={(e) => setDescription(e.target.value)}
            placeholder={voice.voiceID === 'design' ? 'Wie klingt die Stimme? z. B. „Frau, Ende 20, warm, leicht rauchig, spricht ruhig“' : 'Wie soll gesprochen werden? z. B. „begeistert und schnell“'}
            style={{ resize: 'vertical' }} />
        </div>
      )}

      {open && <>
        <textarea className="field" rows={3} value={text} onChange={(e) => setText(e.target.value)} disabled={state.recording}
          placeholder={`Text, den ${voice.name} einsprechen soll … Regieanweisungen wie [lacht] oder [Pause 2s] wirken für den folgenden Satz.`}
          onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void record() } }}
          style={{ marginTop: 8, resize: 'vertical', minHeight: 64 }} />
        {state.recording ? (
          <div className="row" style={{ marginTop: 8 }}>
            <div className="grow col" style={{ gap: 4 }}>
              <div className="row" style={{ fontSize: 12 }}>
                <span className="grow secondary">Spricht ein mit {voice.name}</span>
                <span className="figure muted">{Math.floor(elapsed)} s</span>
              </div>
              <div style={{ height: 4, borderRadius: 2, background: 'var(--raised)', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${Math.min(95, (elapsed / Math.max(state.expected, 1)) * 100)}%`, background: 'var(--accent)', transition: 'width 250ms linear' }} />
              </div>
            </div>
            <Button small onClick={() => void invoke('voice.studio.cancel', agentId)}>Abbrechen</Button>
          </div>
        ) : (
          <div className="row" style={{ marginTop: 8 }}>
            {state.problem
              ? <span className="grow" style={{ color: 'var(--error)', fontSize: 12 }}>{state.problem}</span>
              : <span className="grow muted" style={{ fontSize: 12 }}>{model.name} · gratis und offline auf diesem Rechner · ⌘/Strg+↩</span>}
            <Button small kind="accent" icon="mic" disabled={!canRecord} onClick={() => void record()}>Einsprechen</Button>
          </div>
        )}
      </>}
    </div>
  )
}

/** "Wähl zuerst ein Sprachmodell, dann spricht Piko selbst" (VoiceStudioStatus, first model). */
function FirstModel({ models, downloading, problem }: { models: LocalModelInfo[]; downloading: Record<string, number>; problem: string | null }): React.JSX.Element {
  return (
    <div className="card" style={{ margin: '0 0 8px', padding: 12 }}>
      <div className="display" style={{ fontSize: 13 }}>Wähl zuerst ein Sprachmodell, dann spricht Piko selbst</div>
      <div className="muted" style={{ fontSize: 12, margin: '2px 0 8px' }}>Einmal laden, danach läuft es offline und gratis auf diesem Rechner. Weitere Modelle kannst du später in den Einstellungen → Stimme & Diktat laden.</div>
      {problem && <div style={{ color: 'var(--error)', fontSize: 12, marginBottom: 6 }}>{problem}</div>}
      {models.map((m) => {
        const got = downloading[m.id]
        return (
          <div key={m.id} className="row" style={{ padding: '6px 0', borderTop: '1px solid var(--hairline)' }}>
            <div className="grow">
              <div style={{ fontSize: 12.5 }}>{m.name}</div>
              <div className="muted" style={{ fontSize: 12 }}>{m.blurb} · {formatBytes(m.bytes)}, danach offline</div>
              {got !== undefined && (
                <div style={{ height: 4, borderRadius: 2, background: 'var(--raised)', marginTop: 4, overflow: 'hidden' }}>
                  <div style={{ height: '100%', width: `${Math.min(100, (got / Math.max(m.bytes, 1)) * 100)}%`, background: 'var(--accent)' }} />
                </div>
              )}
            </div>
            {got !== undefined
              ? <><span className="figure muted" style={{ fontSize: 12 }}>{Math.round((got / Math.max(m.bytes, 1)) * 100)} %</span><Button small onClick={() => void invoke('voice.library.cancel', m.id)}>Abbrechen</Button></>
              : <Button small icon="download" onClick={() => void invoke('voice.library.download', m.id)}>Laden</Button>}
          </div>
        )
      })}
    </div>
  )
}
