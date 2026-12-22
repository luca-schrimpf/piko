import { useEffect, useRef, useState } from 'react'
import { STYLE_FILE_EXTENSION, STYLE_IMAGE_LIMIT, STYLE_LOOK_LIMIT, allowedStyles, blankStyle, isOwnStyle, ownStyle, styleOf, type Goal, type OwnStyle, type StyleDraft } from '@shared/api/shorts'
import { findStyle, type RenderKind } from '@shared/api/video'
import { invoke } from '@/lib/api'
import { Icon } from '@/components/Icon'
import { Button, Field, Modal, TextArea, Working } from '@/components/ui'
import { errorText } from '../library/common'
import { Hint, Segmented, elapsed, useTick } from '../video/bits'
import { RenderPicker, StyleTile } from '../video/TikTokSetup'
import { Labelled, Picture, Problem } from './bits'
import { References } from './References'
import { clearLearning, learnStyle, useOwnStyles, useShorts } from './state'

type Choice = { styleId: string; renderer?: RenderKind }
/** The chosen style with its picture, and the way to another one. */
export function StyleField({ goal, value, onChoose }: { goal: Goal; value: string; onChoose: (c: Choice) => void }): React.JSX.Element {
  useOwnStyles()
  const [open, setOpen] = useState(false)
  const style = styleOf(value), own = ownStyle(value), template = findStyle(value)
  const [preview, setPreview] = useState('')
  useEffect(() => {
    let current = true
    setPreview('')
    if (template) void invoke('video.tiktok.stylePreview', template.preview).then((p) => { if (current) setPreview(p ?? '') }).catch(() => undefined)
    return () => { current = false }
  }, [template])
  return <Labelled label="Bildstil">
    <div className="card row shorts-style-now">
      <Picture className="shorts-style-thumb" path={own?.preview || preview} />
      <span className="col grow" style={{ gap: 2, minWidth: 0 }}><strong>{style?.name ?? 'Kein Stil'}</strong><span className="secondary">{style?.blurb}</span>
        <span className="muted">{own ? 'Eigener Stil' : style ? 'Vorlage' : 'Den gewählten Stil gibt es nicht mehr'}</span></span>
      <Button onClick={() => setOpen(true)}>Stil wählen</Button>
    </div>
    {open && <StylePicker goal={goal} value={value} onClose={() => setOpen(false)} onChoose={(c) => { onChoose(c); setOpen(false) }} />}
  </Labelled>
}

type Page = { at: 'list' } | { at: 'edit'; draft: StyleDraft } | { at: 'video' }
export function StylePicker({ goal, value, onChoose, onClose }: { goal: Goal; value: string; onChoose: (c: Choice) => void; onClose: () => void }): React.JSX.Element {
  const own = useOwnStyles() ?? []
  const { learning } = useShorts()
  const [tab, setTab] = useState<'templates' | 'own'>(isOwnStyle(value) || learning ? 'own' : 'templates')
  const [page, setPage] = useState<Page>(learning ? { at: 'video' } : { at: 'list' })
  const [problem, setProblem] = useState('')
  const templates = allowedStyles(goal)
  const attempt = (work: Promise<unknown>): void => { setProblem(''); void work.catch((e) => setProblem(errorText(e))) }
  const pick = async (): Promise<void> => {
    const [file] = await invoke('app.pickFiles', { title: 'Stil-Datei öffnen', extensions: [STYLE_FILE_EXTENSION] })
    if (file) await invoke('shorts.styles.import', file)
  }
  const back = (): void => { if (learning?.problem || learning?.id) clearLearning(); setProblem(''); setPage({ at: 'list' }); setTab('own') }
  const edit = (s: OwnStyle): void => { setProblem(''); setPage({ at: 'edit', draft: s }) }

  return <Modal width={880} onClose={onClose}>
    <div className="col shorts-panel" style={{ gap: 16 }}>
      <div className="row">
        {page.at !== 'list' && <Button kind="ghost" icon="arrow-left" aria-label="Zurück zu den Stilen" onClick={back} />}
        <h2 className="grow" style={{ fontSize: 16 }}>{page.at === 'edit' ? (page.draft.id ? 'Stil bearbeiten' : 'Eigenen Stil erstellen') : page.at === 'video' ? 'Stil aus einem Video' : 'Bildstil'}</h2>
        <Button onClick={onClose}>Schließen</Button>
      </div>
      {page.at === 'edit' ? <StyleEditor start={page.draft} onDone={back} /> : page.at === 'video' ? <LearnStyle onDone={(id) => { const s = ownStyle(id); if (s) edit(s); else back() }} /> : <>
        <div><Segmented value={tab} options={[['templates', `Vorlagen · ${templates.length}`], ['own', `Eigene · ${own.length}`]]} onChange={(t) => { setProblem(''); setTab(t) }} /></div>
        {tab === 'templates' ? <>
          {goal === 'earn' && <Hint>Stile, die wie fremde Spiele aussehen, fehlen hier, weil du mit dem Kanal Geld verdienen willst</Hint>}
          <div className="tiktok-styles portrait">{templates.map((s) => <StyleTile key={s.id} style={s} selected={s.id === value} onClick={() => onChoose({ styleId: s.id })} />)}</div>
        </> : <>
          <div className="row shorts-tools">
            <Button icon="plus" onClick={() => setPage({ at: 'edit', draft: blankStyle() })}>Selbst erstellen</Button>
            <Button icon="clapperboard" onClick={() => setPage({ at: 'video' })}>Aus einem Video</Button>
            <Button icon="folder-open" onClick={() => attempt(pick())}>Datei importieren</Button>
          </div>
          <Problem>{problem}</Problem>
          {!own.length && <span className="muted">Noch kein eigener Stil. Erstell einen, lass Piko den Look eines Videos beschreiben oder öffne eine Stil-Datei, die dir jemand geschickt hat.</span>}
          <div className="shorts-own-styles">{own.map((s) => <OwnTile key={s.id} style={s} selected={s.id === value} onChoose={() => onChoose({ styleId: s.id, renderer: s.renderer })} onEdit={() => edit(s)} attempt={attempt} />)}</div>
        </>}
      </>}
    </div>
  </Modal>
}

function OwnTile({ style: s, selected, onChoose, onEdit, attempt }: { style: OwnStyle; selected: boolean; onChoose: () => void; onEdit: () => void; attempt: (work: Promise<unknown>) => void }): React.JSX.Element {
  const [removing, setRemoving] = useState(false)
  return <article className="shorts-own-style">
    <button className={`tiktok-style ${selected ? 'on' : ''}`} aria-pressed={selected} aria-label={`${s.name} nehmen`} onClick={onChoose}>
      <span className="tiktok-style-frame" style={{ aspectRatio: '4 / 5' }}>
        {s.preview ? <Picture className="shorts-fill" path={s.preview} /> : <span className="shorts-style-empty"><Icon name="image" size={22} /></span>}
        {selected && <span className="tiktok-check"><Icon name="check" size={11} strokeWidth={3} /></span>}
      </span>
      <span className="col" style={{ gap: 2 }}><strong className="ellipsis">{s.name}</strong><span className="muted tiktok-twolines" style={{ fontSize: 12 }}>{s.blurb}</span></span>
    </button>
    {removing ? <div className="row"><Button small kind="danger" onClick={() => { setRemoving(false); attempt(invoke('shorts.styles.delete', s.id)) }}>Löschen</Button><Button small kind="ghost" onClick={() => setRemoving(false)}>Behalten</Button></div>
      : <div className="row" style={{ gap: 4 }}>
        <Button small onClick={onEdit}>Bearbeiten</Button><span className="grow" />
        <Button small kind="ghost" icon="share" title="Als Datei exportieren" aria-label={`${s.name} als Datei exportieren`} onClick={() => attempt(invoke('shorts.styles.export', s.id))} />
        <Button small kind="ghost" icon="trash-2" title="Löschen" aria-label={`${s.name} löschen`} onClick={() => setRemoving(true)} />
      </div>}
  </article>
}

function StyleEditor({ start, onDone }: { start: StyleDraft; onDone: () => void }): React.JSX.Element {
  const [draft, setDraft] = useState<StyleDraft>(start)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const patch = (change: Partial<StyleDraft>): void => setDraft((d) => ({ ...d, ...change }))
  const preview = draft.preview || draft.images[0] || ''
  const ready = draft.name.trim() && (draft.look.trim() || draft.images.length)
  const other = async (): Promise<void> => {
    const [file] = await invoke('app.pickFiles', { title: 'Vorschaubild wählen', extensions: ['png', 'jpg', 'jpeg', 'webp', 'heic'] })
    if (file) await invoke('shorts.figure.picture', file).then((p) => { setProblem(''); patch({ preview: p }) }, (e) => setProblem(errorText(e)))
  }
  const save = (): void => { setBusy(true); void invoke('shorts.styles.save', draft).then(onDone, (e) => { setProblem(errorText(e)); setBusy(false) }) }
  return <div className="shorts-style-editor">
    <div className="col" style={{ gap: 8 }}>
      <span className="tiktok-style-frame" style={{ aspectRatio: '4 / 5' }}>{preview ? <Picture className="shorts-fill" path={preview} alt="Vorschau" /> : <span className="shorts-style-empty"><Icon name="image" size={24} /></span>}</span>
      <Button small onClick={() => void other()}>Vorschaubild wählen</Button>
      <span className="muted" style={{ fontSize: 12 }}>Ohne eigenes nimmt Piko das erste Referenzbild</span>
    </div>
    <div className="col" style={{ gap: 12, minWidth: 0 }}>
      <Field label="Name" value={draft.name} maxLength={60} autoFocus={!draft.name} onChange={(e) => patch({ name: e.target.value })} />
      <Field label="In einem Satz" value={draft.blurb} maxLength={160} placeholder="Weiches 3D mit Spielzeugfarben" onChange={(e) => patch({ blurb: e.target.value })} />
      <TextArea label="Look im Detail" rows={11} maxLength={STYLE_LOOK_LIMIT} value={draft.look} onChange={(e) => patch({ look: e.target.value })}
        placeholder={'Farben: warmes Gelb #F7DCAA, Mint #A9D9C6\nFormen und Figuren: runde Köpfe, kurze Arme\nLicht: weich, von links oben\nKamera: ruhig, auf Augenhöhe'} />
      <References label="Referenzbilder" title="Referenzbilder wählen" limit={STYLE_IMAGE_LIMIT} images={draft.images} onChange={(images) => patch({ images })} hint="Bilder, die den Look zeigen. Der Animator sieht sie sich vor dem Bauen an." />
      <Labelled label="Render-Art"><RenderPicker value={draft.renderer} onChange={(renderer) => patch({ renderer })} /></Labelled>
      <Problem>{problem}</Problem>
      <div className="row"><Button kind="accent" icon={busy ? 'loader-circle' : undefined} disabled={busy || !ready} onClick={save}>Stil speichern</Button>{!ready && <span className="muted">{draft.name.trim() ? 'Beschreib den Look oder füg ein Bild hinzu' : 'Gib dem Stil einen Namen'}</span>}</div>
    </div>
  </div>
}

function LearnStyle({ onDone }: { onDone: (id: string) => void }): React.JSX.Element {
  const { learning } = useShorts()
  const [source, setSource] = useState('')
  const [name, setName] = useState('')
  const running = !!learning && !learning.problem && !learning.id
  useTick(running)
  const done = useRef(onDone)
  done.current = onDone
  const id = learning?.id
  const styles = useOwnStyles()
  useEffect(() => { if (id && styles?.some((s) => s.id === id)) { clearLearning(); done.current(id) } }, [id, styles])
  const file = async (): Promise<void> => {
    const [path] = await invoke('app.pickFiles', { title: 'Video wählen', extensions: ['mp4', 'mov', 'm4v', 'webm', 'mkv'] })
    if (path) learnStyle(path, name)
  }
  return <form className="col" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); if (source.trim()) learnStyle(source, name) }}>
    <p className="secondary">Piko sieht sich Standbilder aus dem Video an und schreibt daraus eine Stilbeschreibung: Farben, Formen, Licht, Kamera und Tempo. Die Geschichte und die Figuren übernimmt es nicht.</p>
    <Field label="Link zu einem Short, YouTube-Video oder TikTok" autoFocus disabled={running} value={source} placeholder="https://" onChange={(e) => setSource(e.target.value)} />
    <Field label="Name (freiwillig)" disabled={running} value={name} maxLength={60} placeholder="Sonst denkt sich Piko einen aus" onChange={(e) => setName(e.target.value)} />
    <Problem>{learning?.problem}</Problem>
    {running ? <div className="row card shorts-waiting"><div className="grow"><Working detail={`Dauert etwa eine Minute · ${elapsed(learning.since)}`}>Piko sieht sich das Video an und beschreibt den Look</Working></div><Button type="button" onClick={() => void invoke('shorts.styles.stop')}>Stoppen</Button></div>
      : <div className="row"><Button kind="accent" disabled={!source.trim()}>Look übernehmen</Button><Button type="button" icon="folder-open" onClick={() => void file()}>Videodatei nehmen</Button></div>}
  </form>
}
