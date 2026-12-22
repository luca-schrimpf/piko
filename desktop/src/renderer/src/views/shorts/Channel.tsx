import { useState } from 'react'
import { channelInfo, fieldsProblem, goalText, normalizeFields, platformText, type ProfileEntry, type ShortsProfile } from '@shared/api/shorts'
import { invoke } from '@/lib/api'
import { Button } from '@/components/ui'
import { errorText, fileManager } from '../library/common'
import { ChatView } from '../runtime/ChatView'
import { Confirm } from '../shell/bits'
import { Segmented } from '../video/bits'
import { Avatar, Picture, Problem } from './bits'
import { BrandPicker } from './Brand'
import { ModelsButton } from './Models'
import { FieldsForm, VoicePicker, voiceName, type FieldPart } from './Fields'
import { Ideas } from './Ideas'
import { NewVideoForm } from './NewVideo'
import { VideoPage } from './Video'
import { Videos } from './Videos'
import { editProfile, goTo, inRoot, openChannel, useIdeas, useShorts, useVideos, type ChannelTab } from './state'

/** A channel like on the platform: banner, avatar, tabs. A new one first gets its pictures and its voice. */
export function Channel({ entry, tab, video }: { entry: ProfileEntry; tab: ChannelTab; video?: string }): React.JSX.Element {
  const { folderId, leadId, profile, root } = entry
  const used = new Set(useVideos(folderId)?.map((v) => v.video.ideaId))
  const ideas = useIdeas(folderId)?.filter((i) => i.status === 'open' && !used.has(i.id)).length ?? 0
  const setup = profile.setup !== 'done'
  const show = (t: ChannelTab): void => openChannel(folderId, t)

  if (tab === 'chat' && leadId) return <section className="grow col" style={{ gap: 8, minHeight: 0 }}>
    <div className="panel row drag" style={{ flex: 'none', padding: '8px 12px' }}>
      <Button className="no-drag" kind="ghost" icon="arrow-left" aria-label="Zurück zum Kanal" onClick={() => show('videos')} />
      <Avatar entry={entry} size={28} /><span className="display grow ellipsis" style={{ fontSize: 15 }}>{profile.name}</span>
    </div>
    <div className="grow" style={{ display: 'flex', minHeight: 0 }}><ChatView agentId={leadId} /></div>
  </section>

  if (tab === 'videos' && !setup && video === 'new') return <NewVideoForm entry={entry} />
  if (tab === 'videos' && !setup && video) return <VideoPage key={video} entry={entry} id={video} />

  return <section className="panel grow col shorts-panel">
    <header className="row drag shorts-bar">
      <Button className="no-drag" kind="ghost" icon="arrow-left" onClick={() => goTo({ at: 'overview' })}>Alle Profile</Button>
      <span className="grow" />
      {!setup && leadId && <Button className="no-drag" icon="message-circle" onClick={() => show('chat')}>Mit Regie sprechen</Button>}
      <ModelsButton iconOnly />
    </header>
    <div className="shorts-scroll"><div className="shorts-wide">
      {profile.banner && <Picture className="shorts-banner" path={inRoot(root, profile.banner)} alt={`Banner von ${profile.name}`} />}
      <div className="row shorts-head">
        <Avatar entry={entry} size={96} />
        <div className="col grow" style={{ gap: 4 }}>
          <h1>{profile.name}</h1>
          <span className="muted">{[profile.handle && '@' + profile.handle, platformText(profile), channelInfo(profile.type).label, goalText(profile.goal)].filter(Boolean).join(' · ')}</span>
          {profile.bio && <span className="secondary">{profile.bio}</span>}
        </div>
      </div>
      {setup ? <Setup entry={entry} /> : <>
        <div className="row shorts-tabs" role="tablist">
          {([['videos', 'Videos'], ['ideas', ideas ? `Ideen ${ideas}` : 'Ideen'], ['profile', 'Profil']] as const).map(([id, label]) =>
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => show(id)}>{label}</button>)}
        </div>
        {tab === 'videos' && <Videos entry={entry} />}
        {tab === 'ideas' && <Ideas entry={entry} />}
        {tab === 'profile' && <Profile entry={entry} />}
      </>}
    </div></div>
  </section>
}

const patch = (folderId: string, change: Partial<ShortsProfile>): Promise<void> => invoke('shorts.update', folderId, change)

function Setup({ entry }: { entry: ProfileEntry }): React.JSX.Element {
  const { folderId, profile } = entry
  const youtube = profile.platforms.includes('youtube')
  // Lyrics videos have no narrator.
  const withVoice = profile.type !== 'lyrics'
  if (profile.setup === 'images') return <div className="col" style={{ gap: 16 }}>
    <h2>{youtube ? 'Avatar und Banner' : 'Avatar'}</h2>
    <BrandPicker entry={entry} kind="avatar" />
    {youtube && <BrandPicker entry={entry} kind="banner" />}
    <div className="row"><span className="grow" />
      <Button kind={profile.avatar ? 'accent' : 'default'} onClick={() => void patch(folderId, { setup: withVoice ? 'voice' : 'done' })}>
        {profile.avatar ? (withVoice ? 'Weiter zur Stimme' : 'Fertig') : 'Später machen'}</Button></div>
  </div>
  return <div className="col" style={{ gap: 16 }}>
    <VoicePicker folderId={folderId} language={profile.language} value={profile} onChange={(voice) => void patch(folderId, voice)} />
    <div className="row"><Button onClick={() => void patch(folderId, { setup: 'images' })}>Zurück</Button><span className="grow" />
      <Button kind={profile.voice ? 'accent' : 'default'} onClick={() => void patch(folderId, { setup: 'done' })}>{profile.voice ? 'Fertig' : 'Später machen'}</Button></div>
  </div>
}

function Profile({ entry }: { entry: ProfileEntry }): React.JSX.Element {
  const { folderId, root, profile } = entry
  const { edits } = useShorts()
  const [problem, setProblem] = useState('')
  const [voice, setVoice] = useState(false)
  const [part, setPart] = useState<FieldPart | 'pictures'>('channel')
  const [removing, setRemoving] = useState(false)
  const edited = edits[folderId]
  const fields = edited ?? normalizeFields(profile)
  const missing = edited ? fieldsProblem(edited) : ''
  const save = (): void => { if (edited) void patch(folderId, edited).then(() => { editProfile(folderId, null); setProblem('') }, (e) => setProblem(errorText(e))) }

  return <div className="col" style={{ gap: 24 }}>
    <nav aria-label="Bereiche des Profils"><Segmented value={part} options={[['channel', 'Kanal'], ['figures', profile.figures.length ? `Figuren & Stimmen · ${fields.figures.length}` : 'Figuren & Stimmen'], ['style', 'Bildstil'], ['videos', 'Sprache & Länge'], ['pictures', profile.platforms.includes('youtube') ? 'Avatar & Banner' : 'Avatar']]} onChange={setPart} /></nav>
    {part !== 'pictures' && <FieldsForm part={part} fields={fields} root={root} folderId={folderId} onChange={(f) => editProfile(folderId, f)} />}
    {part === 'figures' && profile.type !== 'lyrics' && <section className="card shorts-brand">
      <div className="row"><div className="col grow" style={{ gap: 2 }}><h3>Erzählstimme</h3><span className="muted">Spricht alles, was keine Figur mit eigener Stimme sagt</span></div>
        <span className="secondary ellipsis">{voiceName(profile.voice)}</span><Button onClick={() => setVoice(!voice)}>{voice ? 'Schließen' : profile.voice ? 'Ändern' : 'Wählen'}</Button></div>
      {voice && <VoicePicker folderId={folderId} language={profile.language} value={profile} onChange={(voice) => void patch(folderId, voice)} />}
    </section>}
    {part === 'videos' && <section className="card shorts-brand">
      <div className="row"><div className="col grow" style={{ gap: 2 }}><h3>Freigaben</h3>
        <span className="muted">{profile.approvals === 'steps' ? 'Piko zeigt dir Skript und Stimme, bevor das Video gebaut wird' : 'Piko arbeitet durch und meldet sich mit dem fertigen Video, außer der Prüfer findet etwas'}</span></div>
        <Segmented value={profile.approvals} options={[['steps', 'Skript und Stimme'], ['final', 'Nur fertiges Video']]} onChange={(approvals) => void patch(folderId, { approvals })} /></div>
      <div className="row"><div className="col grow" style={{ gap: 2 }}><h3>Untertitel</h3>
        <span className="muted">{profile.captionLook === 'serif' ? 'Wie im Film: Serifenschrift, eine Farbe je Sprecher' : 'Kräftig, das betonte Wort in Orange'}</span></div>
        <Segmented value={profile.captionLook} options={[['bold', 'Kräftig'], ['serif', 'Film']]} onChange={(captionLook) => void patch(folderId, { captionLook })} /></div>
    </section>}
    {part === 'pictures' && <><BrandPicker entry={entry} kind="avatar" />
      {profile.platforms.includes('youtube') && <BrandPicker entry={entry} kind="banner" />}</>}
    {part === 'channel' && <div className="row">
      <Button icon="folder-open" onClick={() => void invoke('app.openPath', root)}>Im {fileManager()} öffnen</Button><span className="grow" />
      <Button kind="danger" onClick={() => setRemoving(true)}>Profil löschen</Button>
    </div>}
    {(edited || problem) && <div className="row shorts-save">
      <span className="grow muted">{problem ? <Problem>{problem}</Problem> : missing || 'Änderungen noch nicht gespeichert'}</span>
      <Button onClick={() => { editProfile(folderId, null); setProblem('') }}>Verwerfen</Button>
      <Button kind="accent" disabled={!edited || !!missing} onClick={save}>Speichern</Button>
    </div>}
    {removing && <Confirm title={`„${profile.name}“ löschen`} message="Das Profil, seine Ideen, Videos und Chats verschwinden aus Piko. Der Ordner mit allen Dateien kommt in den Papierkorb."
      action="Löschen" onClose={() => setRemoving(false)} onConfirm={() => { editProfile(folderId, null); void invoke('shorts.images.cancel', folderId).then(() => invoke('db.folders.delete', folderId)).then(() => goTo({ at: 'overview' })) }} />}
  </div>
}
