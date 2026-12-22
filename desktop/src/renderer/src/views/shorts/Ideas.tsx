import { useState } from 'react'
import type { Idea, ProfileEntry } from '@shared/api/shorts'
import { VIDEO_TYPES } from '@shared/api/shortsVideo'
import { invoke } from '@/lib/api'
import { Button, Empty, Field, Modal, TextArea } from '@/components/ui'
import { errorText } from '../library/common'
import { Segmented } from '../video/bits'
import { Problem } from './bits'
import { newVideo, useActivity, useIdeas, useVideos } from './state'

/** The stock: keep, dismiss, sharpen. New ones only when the user asks. */
export function Ideas({ entry }: { entry: ProfileEntry }): React.JSX.Element {
  const { folderId } = entry
  const videos = useVideos(folderId)
  // An idea with a video has left the stock.
  const used = new Set(videos?.map((v) => v.video.ideaId))
  const ideas = useIdeas(folderId)?.filter((i) => !used.has(i.id))
  const canStart = VIDEO_TYPES.includes(entry.profile.type)
  const activity = useActivity(folderId)
  const [own, setOwn] = useState('')
  const [show, setShow] = useState<Idea['status']>('open')
  const [editing, setEditing] = useState<Idea | null>(null)
  const [problem, setProblem] = useState('')
  const attempt = (work: Promise<unknown>): Promise<void> => { setProblem(''); return work.then(() => undefined, (e) => setProblem(errorText(e))) }
  const status = (i: Idea, next: Idea['status']): void => { void attempt(invoke('shorts.ideas.patch', folderId, i.id, { status: next })) }
  const dismissed = ideas?.filter((i) => i.status === 'dismissed').length ?? 0
  const shown = ideas?.filter((i) => i.status === (dismissed ? show : 'open')) ?? []

  return <div className="col" style={{ gap: 16 }}>
    <div className="row shorts-tools">
      <form className="row grow" onSubmit={(e) => { e.preventDefault(); const t = own.trim(); if (t) void attempt(invoke('shorts.ideas.add', folderId, t).then(() => { setOwn(''); setShow('open') })) }}>
        <input className="field" aria-label="Eigene Idee" placeholder="Eigene Idee notieren" maxLength={120} value={own} onChange={(e) => setOwn(e.target.value)} />
        <Button disabled={!own.trim()}>Notieren</Button>
      </form>
      <Button kind={ideas?.length ? 'default' : 'accent'} icon={activity?.ideas ? 'loader-circle' : 'lightbulb'} disabled={!activity || activity.ideas} onClick={() => { setShow('open'); void attempt(invoke('shorts.ideas.suggest', folderId)) }}>
        {activity?.ideas ? 'Ideen entstehen' : 'Fünf neue Ideen'}</Button>
    </div>
    <Problem>{problem || activity?.ideasProblem}</Problem>
    {dismissed > 0 && <div><Segmented value={show} options={[['open', 'Vorrat'], ['dismissed', `Verworfen (${dismissed})`]]} onChange={setShow} /></div>}
    {ideas && !shown.length && !activity?.ideas && <div style={{ height: 200 }}><Empty icon="lightbulb" title="Der Vorrat ist leer" detail="Notiere eine eigene Idee oder lass dir fünf vorschlagen" /></div>}
    <div className="shorts-ideas">
      {shown.map((i) => <article key={i.id} className="card shorts-idea">
        <button className="shorts-idea-open" onClick={() => setEditing(i)}>
          <h3>{i.title}</h3>
          {i.hook && <span>{i.hook}</span>}
          {i.plot && <span className="secondary">{i.plot}</span>}
          {i.ending && <span className="secondary">{i.ending}</span>}
          {i.twist && <span className="shorts-twist">{i.twist}</span>}
        </button>
        <div className="row">
          {canStart && i.status === 'open' && <Button small kind="primary" onClick={() => newVideo(entry, i)}>Video starten</Button>}
          <Button small onClick={() => setEditing(i)}>{i.twist ? 'Bearbeiten' : 'Eigener Dreh'}</Button>
          <span className="grow" />
          {i.status === 'open' ? <Button small kind="ghost" onClick={() => status(i, 'dismissed')}>Verwerfen</Button> : <Button small onClick={() => status(i, 'open')}>Zurückholen</Button>}
        </div>
      </article>)}
    </div>
    {editing && <IdeaEditor idea={editing} onClose={() => setEditing(null)} onSave={(change) => { setEditing(null); void attempt(invoke('shorts.ideas.patch', folderId, editing.id, change)) }} />}
  </div>
}

function IdeaEditor({ idea, onClose, onSave }: { idea: Idea; onClose: () => void; onSave: (i: Pick<Idea, 'title' | 'hook' | 'plot' | 'ending' | 'twist'>) => void }): React.JSX.Element {
  const [v, setV] = useState({ title: idea.title, hook: idea.hook, plot: idea.plot, ending: idea.ending, twist: idea.twist })
  const area = (key: 'hook' | 'plot' | 'ending', label: string, rows: number): React.JSX.Element => <TextArea label={label} rows={rows} value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} />
  return <Modal onClose={onClose} width={560}>
    <div className="col" style={{ gap: 12 }}>
      <Field label="Titel" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />
      <TextArea label="Dein eigener Dreh" rows={3} autoFocus placeholder="Etwas, das nur du beisteuern kannst: ein Erlebnis, eine Meinung, ein Witz" value={v.twist} onChange={(e) => setV({ ...v, twist: e.target.value })} />
      {area('hook', 'Einstieg', 2)}{area('plot', 'Handlung', 4)}{area('ending', 'Schluss', 2)}
      <div className="row" style={{ justifyContent: 'flex-end' }}><Button onClick={onClose}>Abbrechen</Button><Button kind="primary" disabled={!v.title.trim()} onClick={() => onSave(v)}>Speichern</Button></div>
    </div>
  </Modal>
}
