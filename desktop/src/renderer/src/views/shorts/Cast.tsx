import { useState } from 'react'
import { Button } from '@/components/ui'
import { Hint } from '../video/bits'
import { VoicePicker, voiceName } from './Fields'

export interface SpeakerVoice { voice: string; voiceDescription: string }

/** One row per speaker with its voice. `confirm`: a choice counts only after this button, because it costs a recording. */
export function Cast({ folderId, language, speakers, voiceFor, channel, busy, confirm, onChange }: {
  folderId: string; language: string; speakers: string[]; voiceFor: (speaker: string) => SpeakerVoice | null; channel: SpeakerVoice; busy?: boolean; confirm?: string
  onChange: (speaker: string, voice: SpeakerVoice) => void
}): React.JSX.Element {
  const [open, setOpen] = useState('')
  const [next, setNext] = useState<SpeakerVoice | null>(null)
  const show = (speaker: string): void => { setOpen(open === speaker ? '' : speaker); setNext(null) }
  const users = new Map<string, string[]>()
  for (const s of speakers) { const v = voiceFor(s)?.voice; if (v) users.set(v, [...(users.get(v) ?? []), s]) }
  const shared = [...users.values()].filter((x) => x.length > 1)
  return <div className="col" style={{ gap: 12 }}>
    {speakers.map((s) => {
      const have = voiceFor(s)
      return <div className="col" key={s} style={{ gap: 12 }}>
        <div className="row"><span className="shorts-speaker ellipsis">{s}</span><span className={`grow ellipsis ${have ? '' : 'muted'}`}>{have ? voiceName(have.voice) : 'Noch keine Stimme'}</span>
          {!have && channel.voice && <Button small kind="ghost" disabled={busy} onClick={() => { onChange(s, channel); setOpen('') }}>Stimme des Kanals</Button>}
          <Button small disabled={busy} aria-expanded={open === s} aria-label={`Stimme für ${s} ${have ? 'ändern' : 'wählen'}`} onClick={() => show(s)}>{open === s ? 'Schließen' : have ? 'Ändern' : 'Stimme wählen'}</Button></div>
        {open === s && <>
          <VoicePicker folderId={folderId} language={language} value={next ?? have ?? channel} onChange={(v) => { if (confirm) setNext(v); else onChange(s, v) }} />
          {confirm && <div className="row"><Button kind="accent" disabled={busy || !next || (next.voice === have?.voice && next.voiceDescription === have?.voiceDescription)}
            onClick={() => { if (next) onChange(s, next); show(s) }}>{confirm}</Button><span className="muted">Gilt nur für {s} in diesem Video</span></div>}
        </>}
      </div>
    })}
    {shared.map((x) => <Hint key={x[0]}>{x.slice(0, -1).join(', ')} und {x.at(-1)} haben dieselbe Stimme und sind schwer auseinanderzuhalten.</Hint>)}
  </div>
}
