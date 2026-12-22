import { useState } from 'react'
import {
  CHANNEL_TYPES, LENGTH_LIMITS, PLATFORMS, channelInfo, cleanHandle, defaultLength, earnHints, type ChannelType, type ProfileFields
} from '@shared/api/shorts'
import { LOCAL_VOICE_MODELS, TIKTOK_LANGUAGES, newProject } from '@shared/api/video'
import { elevenVoiceOf } from '@shared/api/voice'
import { Field, Select, TextArea } from '@/components/ui'
import { Hint, Segmented } from '../video/bits'
import { RenderPicker, VoiceStep } from '../video/TikTokSetup'
import { useCatalog } from '../voice/hooks'
import '../video/tiktok.css'
import { Checks, Labelled } from './bits'
import { Figures } from './Figures'
import { StyleField } from './Styles'

export const languageOptions = TIKTOK_LANGUAGES.map((l) => ({ value: l.id, label: `${l.language} (${l.country})` }))

export type FieldPart = 'channel' | 'figures' | 'style' | 'videos'
/** Every field of a channel, for a proposal and a blank profile; "Profil" shows one part at a time. */
export function FieldsForm({ fields: f, root, folderId, part, onChange }: { fields: ProfileFields; /** The profile's folder, once it exists. */ root?: string; folderId?: string; part?: FieldPart; onChange: (f: ProfileFields) => void }): React.JSX.Element {
  const patch = (change: Partial<ProfileFields>): void => {
    const next = { ...f, ...change }
    // The length follows goal and platform until the user sets their own.
    const old = defaultLength(f.goal, f.platforms)
    if ((change.goal || change.platforms) && f.lengthMin === old.lengthMin && f.lengthMax === old.lengthMax) Object.assign(next, defaultLength(next.goal, next.platforms))
    onChange(next)
  }
  const length = (key: 'lengthMin' | 'lengthMax', label: string): React.JSX.Element =>
    <input className="field shorts-seconds" type="number" aria-label={label} min={LENGTH_LIMITS.min} max={LENGTH_LIMITS.max} value={f[key] || ''} onChange={(e) => patch({ [key]: Number(e.target.value) })} />

  const on = (p: FieldPart): boolean => !part || part === p
  return <div className="shorts-form">
    {on('channel') && <>
    <section>
      <h3>Kanal</h3>
      <div className="shorts-two">
        <Field label="Name" value={f.name} maxLength={60} onChange={(e) => patch({ name: e.target.value })} />
        <Field label="Handle" value={f.handle ? '@' + f.handle : ''} placeholder="@name" onChange={(e) => patch({ handle: cleanHandle(e.target.value) })} />
      </div>
      <TextArea label="Beschreibung auf dem Kanal" rows={2} value={f.bio} onChange={(e) => patch({ bio: e.target.value })} />
      <div className="shorts-two">
        <Labelled label="Plattformen"><Checks label="Plattformen" value={f.platforms} options={PLATFORMS} onChange={(platforms) => patch({ platforms })} /></Labelled>
        <Labelled label="Ziel"><div><Segmented value={f.goal} options={[['earn', 'Einnahmen'], ['fun', 'Nur zum Spaß']]} onChange={(goal) => patch({ goal })} /></div></Labelled>
      </div>
      {earnHints(f).map((h) => <Hint key={h}>{h}</Hint>)}
    </section>
    <section>
      <h3>Inhalt</h3>
      <Select<ChannelType> label="Art" value={f.type} options={CHANNEL_TYPES.map((c) => ({ value: c.id, label: c.label }))} onChange={(type) => patch({ type })} />
      <span className="muted" style={{ fontSize: 12 }}>{channelInfo(f.type).blurb}</span>
      <TextArea label="Thema und Blickwinkel" rows={3} value={f.topic} onChange={(e) => patch({ topic: e.target.value })} />
      <TextArea label="Ton und Humor" rows={2} value={f.tone} onChange={(e) => patch({ tone: e.target.value })} />
      <Field label="Zielgruppe" value={f.audience} onChange={(e) => patch({ audience: e.target.value })} />
    </section>
    </>}
    {on('figures') && <section>
      <h3>Figuren</h3>
      <Figures figures={f.figures} root={root} folderId={folderId} language={f.language} earn={f.goal === 'earn'} onChange={(figures) => patch({ figures })} />
    </section>}
    {on('style') && <section>
      {!part && <h3>Bildstil</h3>}
      <StyleField goal={f.goal} value={f.styleId} onChoose={(c) => patch(c)} />
      <Labelled label="Render-Art"><RenderPicker value={f.renderer} onChange={(renderer) => patch({ renderer })} /></Labelled>
    </section>}
    {on('videos') && <section>
      <h3>Videos</h3>
      <div className="shorts-two">
        <Select label="Sprache" value={f.language} options={languageOptions} onChange={(language) => patch({ language })} />
        <Labelled label="Länge in Sekunden"><div className="row">{length('lengthMin', 'Kürzeste Dauer')}<span className="muted">bis</span>{length('lengthMax', 'Längste Dauer')}</div></Labelled>
      </div>
    </section>}
  </div>
}

export const voiceName = (id: string): string => {
  const eleven = elevenVoiceOf(id)
  return eleven ? `${eleven.name} · ElevenLabs` : LOCAL_VOICE_MODELS.flatMap((m) => m.voices.map((v) => ({ id: v.id, label: `${v.name} · ${m.name}` }))).find((v) => v.id === id)?.label ?? (id || 'Noch keine gewählt')
}

interface Voice { voice: string; voiceDescription: string }
/** The voice step of the TikTok setup, for a profile or a single video. */
export function VoicePicker({ folderId, language, value, onChange }: { folderId: string; language: string; value: Voice; onChange: (v: Voice) => void }): React.JSX.Element {
  const catalog = useCatalog()
  // Kept here as well: typing must not wait for the saved profile to come back.
  const [local, setLocal] = useState<Voice>({ voice: value.voice, voiceDescription: value.voiceDescription })
  return <VoiceStep draft={{ ...newProject(''), language, ...local }} catalog={catalog?.local} folderId={folderId} patch={(change) => {
    const next = { voice: change.voice ?? local.voice, voiceDescription: change.voiceDescription ?? local.voiceDescription }
    setLocal(next)
    onChange(next)
  }} />
}
