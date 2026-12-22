import { useEffect, useState } from 'react'
import type { BrandKind, ImageAccess, ProfileEntry } from '@shared/api/shorts'
import { invoke } from '@/lib/api'
import { Button, Working } from '@/components/ui'
import { Hint, elapsed, useTick } from '../video/bits'
import { errorText, fileManager } from '../library/common'
import { Avatar, Picture, Problem } from './bits'
import { inRoot, useActivity, useDrafts } from './state'

const TEXT: Record<BrandKind, { title: string; count: number; make: string; wish: string }> = {
  avatar: { title: 'Avatar', count: 3, make: 'Drei Avatare erstellen', wish: 'Wunsch, zum Beispiel: grimmiger Blick, roter Hintergrund' },
  banner: { title: 'YouTube-Banner', count: 2, make: 'Zwei Banner erstellen', wish: 'Wunsch, zum Beispiel: Schulhof am Abend' }
}

/** Avatar or banner: have drafts made, pick one, or take an own picture. */
export function BrandPicker({ entry, kind }: { entry: ProfileEntry; kind: BrandKind }): React.JSX.Element {
  const { folderId, root, profile } = entry
  const t = TEXT[kind]
  const activity = useActivity(folderId)
  const drafts = useDrafts(folderId, kind) ?? []
  const [access, setAccess] = useState<ImageAccess | null>(null)
  const [wish, setWish] = useState('')
  const [problem, setProblem] = useState('')
  const [picked, setPicked] = useState('')
  useEffect(() => { void invoke('shorts.images.access').then(setAccess) }, [])
  const running = activity?.images ?? null
  const mine = running?.kind === kind
  useTick(mine)
  const ready = !!access?.installed && access.chatgpt
  const attempt = (work: Promise<unknown>): Promise<void> => { setProblem(''); return work.then(() => undefined, (e) => setProblem(errorText(e))) }
  const own = async (): Promise<void> => {
    const [file] = await invoke('app.pickFiles', { title: `${t.title} wählen`, extensions: ['png', 'jpg', 'jpeg'] })
    if (file) await attempt(invoke('shorts.images.import', folderId, kind, file).then(() => setPicked('')))
  }

  return <section className="card shorts-brand">
    <div className="row" style={{ gap: 12 }}>
      {kind === 'avatar' && <Avatar entry={entry} size={56} />}
      <div className="col grow" style={{ gap: 2 }}><h3>{t.title}</h3><span className="muted">{profile[kind] ? 'Gespeichert' : 'Noch keiner gewählt'}</span></div>
      {profile[kind] && <Button icon="folder-open" onClick={() => void invoke('app.revealPath', inRoot(root, profile[kind]))}>Im {fileManager()} zeigen</Button>}
      <Button onClick={() => void own()}>Eigenes Bild</Button>
    </div>
    {kind === 'banner' && profile.banner && <Picture className="shorts-banner" path={inRoot(root, profile.banner)} alt="Banner" />}
    {access && !ready ? <Hint>Piko erstellt Bilder über dein ChatGPT-Abo. Richte Codex in den Einstellungen unter „KI-Anbieter“ ein oder nimm ein eigenes Bild.</Hint>
      : <form className="row" onSubmit={(e) => { e.preventDefault(); setPicked(''); void attempt(invoke('shorts.images.generate', folderId, kind, wish)) }}>
        <input className="field" aria-label={`Wunsch für ${t.title}`} placeholder={t.wish} value={wish} onChange={(e) => setWish(e.target.value)} />
        {mine ? <Button type="button" onClick={() => void invoke('shorts.images.cancel', folderId)}>Stoppen</Button>
          : <Button disabled={!ready || !!running}>{drafts.length ? 'Neu erstellen' : t.make}</Button>}
      </form>}
    {mine && running && <Working detail={`Dauert etwa ${t.count} Minuten, du kannst Piko weiter benutzen · ${elapsed(running.startedAt)}`}>Piko malt {t.title === 'Avatar' ? 'deine Avatare' : 'deine Banner'}</Working>}
    <Problem>{problem || (!running && activity?.imageProblem)}</Problem>
    {drafts.length > 0 && <div className={`shorts-drafts ${kind}`}>
      {drafts.map((d, i) => <button key={d} type="button" className={picked === d ? 'on' : ''} aria-label={`Entwurf ${i + 1} nehmen`} aria-pressed={picked === d}
        onClick={() => void attempt(invoke('shorts.images.choose', folderId, kind, d).then(() => setPicked(d)))}><Picture className="shorts-fill" path={inRoot(root, d)} /></button>)}
    </div>}
  </section>
}
