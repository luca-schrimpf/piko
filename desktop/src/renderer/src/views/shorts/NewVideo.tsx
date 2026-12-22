import { useState } from 'react'
import { LENGTH_LIMITS, PLATFORMS, figureCast, type ChannelType, type ProfileEntry } from '@shared/api/shorts'
import { belowRewards, blankVideo, draftManuscript, manuscriptLines, renameIn, settingsFrom, settingsProblem, speakerKey, type CastVoice, type VideoIdea, type VideoSettings } from '@shared/api/shortsVideo'
import { RenderPicker } from '../video/TikTokSetup'
import { invoke } from '@/lib/api'
import { Button, Field, Select, TextArea, ToggleRow } from '@/components/ui'
import { errorText } from '../library/common'
import { Hint, Segmented } from '../video/bits'
import { Checks, Labelled, Problem } from './bits'
import { VoicePicker, languageOptions, voiceName } from './Fields'
import { Cast } from './Cast'
import { StyleField } from './Styles'
import { ImportButtons, ImportReview, draftSeconds, newNames } from './ScriptImport'
import { draftVideo, openChannel, openVideo, patchImport, useIdeas, useShorts, useVideos } from './state'

const HELP: Record<ChannelType, { plot: string; script: string }> = {
  comedy: { plot: 'Was passiert, was geht schief, wie endet es', script: 'Sprecher: Ich bin auf dem Weg nach Österreich.\nBild: Riesiger Koffer am Bahnsteig' },
  facts: { plot: 'Welche Frage soll das Video beantworten, und was ist daran überraschend', script: 'Sprecher: Ein Oktopus hat drei Herzen.\nBild: Drei Herzen schlagen im durchsichtigen Körper' },
  story: { plot: 'Was stimmt hier nicht, welche Hinweise gibt es, was steckt dahinter', script: 'Sprecher: Der Fahrstuhl hält im dreizehnten Stock. Das Haus hat zwölf.\nBild: Die Anzeige springt auf 13' },
  lyrics: { plot: 'Welche Bildgeschichte läuft zum Song', script: '' }
}

/** An idea from the stock or the user's own; everything else comes from the profile. */
export function NewVideoForm({ entry }: { entry: ProfileEntry }): React.JSX.Element {
  const { folderId, profile } = entry
  const draft = useShorts().newVideos[folderId] ?? { idea: blankVideo, ideaId: null, follows: null, settings: {} }
  const { idea } = draft
  const settings = { ...settingsFrom(profile), ...draft.settings }
  const videos = useVideos(folderId)
  const used = new Set(videos?.map((v) => v.video.ideaId))
  const stock = useIdeas(folderId)?.filter((i) => i.status === 'open' && !used.has(i.id)) ?? []
  // Any earlier video that has a story can go on.
  const earlier = profile.type === 'story' ? videos?.filter((v) => v.video.summary?.sentence) ?? [] : []
  const facts = profile.type === 'facts'
  const [adapt, setAdapt] = useState(false)
  const [own, setOwn] = useState(!!idea.manuscript)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const leave = (): void => { draftVideo(folderId, null); openChannel(folderId, 'videos') }
  const patchIdea = (change: Partial<VideoIdea>): void => draftVideo(folderId, { ...draft, idea: { ...idea, ...change } })
  const patchSettings = (change: Partial<VideoSettings>): void => draftVideo(folderId, { ...draft, settings: { ...draft.settings, ...change } })
  const imported = useShorts().imports[folderId]
  // Whoever speaks in the user's own script gets a voice.
  const speakers = own ? [...new Map(manuscriptLines(idea.manuscript).filter((l) => l.speaker).map((l) => [speakerKey(l.speaker), l.speaker])).values()] : []
  const castOf = (speaker: string): CastVoice | null => settings.cast.find((c) => speakerKey(c.speaker) === speakerKey(speaker)) ?? null
  const mute = speakers.length > 1 ? speakers.filter((s) => !castOf(s)) : []
  const take = (): void => {
    const d = imported?.draft
    if (!d) return
    const manuscript = draftManuscript(d, newNames(imported), imported.answers)
    // The voices from the profile first, then what a figure had in an earlier video; the main figure may have the channel's.
    const known = [...figureCast(profile.figures), ...d.known, ...(profile.figures[0] ? [{ speaker: profile.figures[0].name, voice: profile.voice, voiceDescription: profile.voiceDescription }] : [])]
    const names = new Map(manuscriptLines(manuscript).map((l) => [speakerKey(l.speaker), l.speaker]))
    const cast = [...names].flatMap(([key, speaker]) => { const k = known.find((c) => speakerKey(c.speaker) === key && c.voice); return k ? [{ ...k, speaker }] : [] })
    // An own script is never stretched, so the wanted length follows the script.
    const seconds = draftSeconds(d), clamp = (n: number): number => Math.min(LENGTH_LIMITS.max, Math.max(LENGTH_LIMITS.min, Math.round(n)))
    // Pauses and scenes without words come on top of the text, about a quarter. Only a script that clearly doesn't fit changes the length.
    const length = seconds * 1.25 < settings.lengthMin || seconds > settings.lengthMax
      ? { lengthMin: clamp(seconds * 0.8), lengthMax: seconds < 60 ? clamp(Math.min(60, seconds * 1.4)) : clamp(seconds * 1.4) } : {}
    draftVideo(folderId, { ...draft, settings: { ...draft.settings, cast, ...length }, idea: { ...idea, title: renameIn(idea.title.trim() || d.title, newNames(imported)), plot: renameIn(idea.plot.trim() || d.plot, newNames(imported)), manuscript } })
    patchImport(folderId, null)
  }
  const missing = !idea.title.trim() ? 'Gib der Idee einen Titel' : mute.length ? `Es fehlt noch die Stimme für ${mute[0]}` : settingsProblem(settings, profile.goal)
  const start = async (): Promise<void> => {
    setBusy(true); setProblem('')
    try {
      const id = await invoke('shorts.video.create', folderId, { ...draft, settings: { ...settings, cast: settings.cast.filter((c) => !speakers.length || speakers.some((s) => speakerKey(s) === speakerKey(c.speaker))) }, idea: { ...idea, manuscript: own ? idea.manuscript.trim() : '' } })
      draftVideo(folderId, null)
      openVideo(folderId, id)
    } catch (e) { setProblem(errorText(e)); setBusy(false) }
  }

  return <section className="panel grow col shorts-panel">
    <header className="row drag shorts-bar">
      <Button className="no-drag" kind="ghost" icon="arrow-left" aria-label="Zurück" onClick={() => openChannel(folderId, 'videos')} />
      <span className="display grow" style={{ fontSize: 15 }}>Neues Video</span>
      <Button className="no-drag" kind="ghost" onClick={leave}>Verwerfen</Button>
    </header>
    <div className="shorts-scroll"><div className="shorts-narrow">
      {earlier.length > 0 && <Select label="Fortsetzung von" value={draft.follows ?? ''} options={[{ value: '', label: 'Keine, eine neue Geschichte' }, ...earlier.map((v) => ({ value: v.video.id, label: v.video.title }))]}
        onChange={(id) => draftVideo(folderId, { ...draft, follows: id || null })} />}
      {stock.length > 0 && <Select label="Idee aus dem Vorrat" value={draft.ideaId ?? ''} options={[{ value: '', label: 'Eigene Idee' }, ...stock.map((i) => ({ value: i.id, label: i.title }))]}
        onChange={(id) => {
          const i = stock.find((x) => x.id === id)
          draftVideo(folderId, { ...draft, ideaId: i?.id ?? null, idea: i ? { title: i.title, hook: i.hook, plot: i.plot, ending: i.ending, twist: i.twist, manuscript: idea.manuscript } : { ...blankVideo, manuscript: idea.manuscript } })
        }} />}
      <Field label="Titel" value={idea.title} maxLength={120} onChange={(e) => patchIdea({ title: e.target.value })} />
      <TextArea label="Worum es geht" rows={3} placeholder={HELP[profile.type].plot} value={idea.plot} onChange={(e) => patchIdea({ plot: e.target.value })} />
      <TextArea label="Dein eigener Dreh" rows={2} placeholder="Etwas, das nur du beisteuern kannst: ein Erlebnis, eine Meinung, ein Witz" value={idea.twist} onChange={(e) => patchIdea({ twist: e.target.value })} />
      <Labelled label="Skript"><div><Segmented value={own} options={[[false, 'Piko schreibt'], [true, 'Ich habe eins']]} onChange={setOwn} /></div></Labelled>
      {own && <><TextArea aria-label="Dein Skript" rows={10} placeholder={HELP[profile.type].script} value={idea.manuscript} onChange={(e) => patchIdea({ manuscript: e.target.value })} />
        <Hint>Füg ein beliebiges Skript ein oder öffne eine Datei. Piko sortiert, was gesprochen wird und was Bild oder Ton ist, und übernimmt jedes Wort.</Hint>
        {imported?.draft ? <ImportReview folderId={folderId} channel={profile.name} value={imported} draft={imported.draft} onTake={take} /> : <ImportButtons folderId={folderId} text={idea.manuscript} onText={(manuscript) => patchIdea({ manuscript })} />}
        {!imported?.draft && speakers.length > 1 && <section className="card shorts-brand" aria-label="Stimmen">
          <h3>Im Skript sprechen {speakers.length} Personen. Wer bekommt welche Stimme?</h3>
          <Cast folderId={folderId} language={settings.language} speakers={speakers} voiceFor={castOf} channel={settings}
            onChange={(speaker, { voice, voiceDescription }) => patchSettings({ cast: [...settings.cast.filter((c) => speakerKey(c.speaker) !== speakerKey(speaker)), { speaker, voice, voiceDescription }] })} />
        </section>}</>}
      {facts && <Hint>{own ? 'Piko sucht zu deinen Aussagen Quellen und zeigt dir, was sich nicht belegen lässt.' : 'Piko sucht zuerst Quellen und schreibt nur, was dort steht. Das dauert ein paar Minuten.'}</Hint>}
      <div><Button kind="ghost" icon={adapt ? 'chevron-down' : 'chevron-right'} aria-expanded={adapt} onClick={() => setAdapt(!adapt)}>Für dieses Video anpassen</Button></div>
      {adapt && <Adapt folderId={folderId} goal={profile.goal} s={settings} onChange={patchSettings} />}
      {belowRewards(settings, profile.goal) && <Hint>Unter einer Minute zahlt TikTok nichts. Als Probe oder für YouTube ist das in Ordnung.</Hint>}
      <Problem>{problem}</Problem>
      <div className="row"><Button kind="accent" icon={busy ? 'loader-circle' : undefined} disabled={busy || !!missing || (own && !!imported) || (own && !idea.manuscript.trim())} onClick={() => void start()}>{facts ? 'Belege suchen' : own ? 'Szenenplan erstellen' : 'Drei Einstiege zeigen'}</Button>
        <span className="muted">{own && imported?.draft ? 'Übernimm zuerst das sortierte Skript' : idea.title.trim() || idea.plot ? missing : ''}</span></div>
    </div></div>
  </section>
}

function Adapt({ folderId, s, goal, onChange }: { folderId: string; s: VideoSettings; goal: ProfileEntry['profile']['goal']; onChange: (c: Partial<VideoSettings>) => void }): React.JSX.Element {
  const [voice, setVoice] = useState(false)
  const length = (key: 'lengthMin' | 'lengthMax', label: string): React.JSX.Element =>
    <input className="field shorts-seconds" type="number" aria-label={label} min={LENGTH_LIMITS.min} max={LENGTH_LIMITS.max} value={s[key] || ''} onChange={(e) => onChange({ [key]: Number(e.target.value) })} />
  return <section className="card shorts-brand">
    <div className="shorts-two">
      <Labelled label="Plattformen"><Checks label="Plattformen" value={s.platforms} options={PLATFORMS} onChange={(platforms) => onChange({ platforms })} /></Labelled>
      <Labelled label="Länge in Sekunden"><div className="row">{length('lengthMin', 'Kürzeste Dauer')}<span className="muted">bis</span>{length('lengthMax', 'Längste Dauer')}</div></Labelled>
      <Select label="Sprache" value={s.language} options={languageOptions} onChange={(language) => onChange({ language })} />
      <Labelled label="Freigaben"><div><Segmented value={s.approvals} options={[['steps', 'Skript und Stimme'], ['final', 'Nur fertiges Video']]} onChange={(approvals) => onChange({ approvals })} /></div></Labelled>
    </div>
    <StyleField goal={goal} value={s.styleId} onChoose={onChange} />
    <Labelled label="Render-Art"><RenderPicker value={s.renderer} onChange={(renderer) => onChange({ renderer })} /></Labelled>
    <Labelled label="Stimme"><div className="row"><span className="grow ellipsis">{voiceName(s.voice)}</span><Button small onClick={() => setVoice(!voice)}>{voice ? 'Schließen' : 'Stimme wählen'}</Button></div></Labelled>
    {voice && <VoicePicker folderId={folderId} language={s.language} value={s} onChange={onChange} />}
    <ToggleRow title="Untertitel" on={s.captions} onChange={(captions) => onChange({ captions })} />
  </section>
}
