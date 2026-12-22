import { useRef, useState } from 'react'
import { PLATFORMS, type Platform, type ProfileEntry } from '@shared/api/shorts'
import {
  ACTION_LABEL, CHECK_LABEL, FLOW, MIN_FACTS, WORK_LABEL, eventText, isRead, siteOf, isPublished, isWorkStage, openBlockers, openWarnings, speakerKey, speakersOf, voiceOf,
  type Fact, type Finding, type PlanScene, type ShortVideo, type UploadText, type VideoDetail
} from '@shared/api/shortsVideo'
import { invoke } from '@/lib/api'
import { Icon } from '@/components/Icon'
import { Orb } from '@/components/Orb'
import { Button, Field, TextArea, Toggle, Spinner } from '@/components/ui'
import { errorText, fileManager } from '../library/common'
import { ApprovalCard, PlanCard } from '../runtime/Cards'
import { Confirm } from '../shell/bits'
import { useLive } from '../shell/live'
import { NarrationText, elapsed, useFileURL, useTick } from '../video/bits'
import { VoiceNoteCard } from '../voice/VoiceNoteCard'
import { Problem } from './bits'
import { Cast } from './Cast'
import { VoicePicker, voiceName } from './Fields'
import { LivePreview } from './Preview'
import { continueVideo, openChannel, useVideo } from './state'

type Act = (work: Promise<unknown>) => Promise<boolean>
interface Props { folderId: string; d: VideoDetail; act: Act; busy: boolean }

/** One video, from its opening to the upload. Every step has one main action. */
export function VideoPage({ entry, id }: { entry: ProfileEntry; id: string }): React.JSX.Element {
  const { folderId } = entry
  const d = useVideo(folderId, id)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(false)
  const lock = useRef(false)
  const leave = (): void => openChannel(folderId, 'videos')
  const act: Act = async (work) => {
    if (lock.current) return false
    lock.current = true; setBusy(true); setProblem('')
    try { await work; return true } catch (e) { setProblem(errorText(e)); return false } finally { lock.current = false; setBusy(false) }
  }
  if (d === undefined) return <section className="panel grow" />
  if (d === null) return <section className="panel grow col shorts-panel"><div className="shorts-narrow"><p>Dieses Video gibt es nicht mehr.</p><div><Button onClick={leave}>Alle Videos</Button></div></div></section>
  const v = d.video, props: Props = { folderId, d, act, busy }

  return <section className="panel grow col shorts-panel">
    <header className="row drag shorts-bar">
      <Button className="no-drag" kind="ghost" icon="arrow-left" onClick={leave}>{entry.profile.name}</Button>
      <span className="grow" />
      <Button className="no-drag" kind="ghost" icon="folder-open" aria-label={`Im ${fileManager()} öffnen`} title={`Im ${fileManager()} öffnen`} onClick={() => void invoke('app.openPath', d.dir)} />
      {isPublished(v) ? <Button className="no-drag" kind="ghost" onClick={() => void act(invoke('shorts.video.hide', folderId, id, !v.hidden))}>{v.hidden ? 'Wieder zeigen' : 'Ausblenden'}</Button>
        : !d.run && <Button className="no-drag" kind="ghost" onClick={() => setRemoving(true)}>Löschen</Button>}
    </header>
    <div className="shorts-scroll"><div className={['review', 'ready'].includes(v.stage) ? 'shorts-wide' : 'shorts-narrow'}>
      <div className="col" style={{ gap: 8 }}>
        <h1>{v.title}</h1>
        <ol className="row shorts-flow" aria-label="Schritte">{FLOW.map((f) => {
          const now = f.stages.includes(v.stage), done = FLOW.findIndex((x) => x.stages.includes(v.stage)) > FLOW.indexOf(f)
          return <li key={f.label} className={now ? 'now' : done ? 'done' : ''} aria-current={now ? 'step' : undefined}>{f.label}</li>
        })}</ol>
      </div>
      <Questions crew={d.crew} />
      <Problem>{problem}</Problem>
      {v.note && !d.run && <p className="secondary">{v.note}</p>}
      {d.run ? <Working {...props} /> : isWorkStage(v.stage) ? <Paused {...props} />
        : v.stage === 'hook' ? <Hooks {...props} /> : v.stage === 'script' ? <Script {...props} />
          : v.stage === 'voice' ? <Voice {...props} /> : v.stage === 'review' ? <Review {...props} /> : <Upload {...props} story={entry.profile.type === 'story'} />}
    </div></div>
    {removing && <Confirm title={`„${v.title}“ löschen`} message="Skript, Aufnahmen und Video kommen in den Papierkorb." action="Löschen" onClose={() => setRemoving(false)}
      onConfirm={() => { setRemoving(false); void act(invoke('shorts.video.delete', folderId, id)).then((ok) => { if (ok) leave() }) }} />}
  </section>
}

/** What the animator wants to know before it runs a command. */
function Questions({ crew }: { crew: VideoDetail['crew'] }): React.JSX.Element | null {
  const live = useLive()
  const mine = crew.filter((a) => live[a.id]?.approval || (live[a.id]?.plan && live[a.id]?.team))
  if (!mine.length) return null
  const face = (id: string): string => crew.find((a) => a.id === id)?.face ?? 'classic'
  return <>{mine.map(({ id }) => {
    const s = live[id]
    return <div className="col" key={id} style={{ gap: 8 }}>
      {s.plan && s.team && <PlanCard plan={s.plan} team={s.team} actorColor={s.team.colorHex} face={face(s.plan.actorId)} onHold={(h) => void invoke('runtime.holdPlan', id, h)} onDecide={(x) => void invoke('runtime.decidePlan', id, x)} />}
      {s.approval && <ApprovalCard approval={s.approval} face={face(s.approval.actorId)} onDecide={(x) => void invoke('runtime.decide', id, x)} />}
    </div>
  })}</>
}

function Working({ folderId, d, act }: Props): React.JSX.Element {
  useTick()
  const { video: v, run } = d
  const stop = <Button onClick={() => void act(invoke('shorts.video.cancel', folderId, v.id))}>Anhalten</Button>
  if (v.stage === 'building' && run && !run.waiting) return <div className="col shorts-work live">
    <LivePreview key={run.startedAt} folderId={folderId} id={v.id} again={v.built} />
    <span className="row muted figure"><Spinner size={14} />{[run.step?.replace(/ · Bild \d+ von \d+$/, ''), `läuft seit ${elapsed(run.startedAt)}`].filter(Boolean).join(' · ')}</span>
    <span className="muted">Ein Video braucht oft 15 bis 40 Minuten. Du kannst Piko im Hintergrund weiterarbeiten lassen.</span>
    {stop}
  </div>
  return <div className="col shorts-work">
    <Orb color="#E8A549" size={72} mood={run?.waiting ? 'waiting' : 'working'} />
    <h2>{run?.waiting ? 'Wartet, bis das andere Video fertig ist' : WORK_LABEL[v.stage] ?? 'Piko prüft das Skript'}</h2>
    <span className="row muted figure">{run && !run.waiting && <Spinner size={14} />}{[run?.step, run && elapsed(run.startedAt)].filter(Boolean).join(' · ')}</span>
    {stop}
  </div>
}

function Paused({ folderId, d, act, busy }: Props): React.JSX.Element {
  const v = d.video, go = (fresh: boolean): void => { void act(invoke('shorts.video.resume', folderId, v.id, fresh)) }
  return <div className="col" style={{ gap: 12 }}>
    <h2>{v.problem ? 'Hier ging es nicht weiter' : 'Angehalten'}</h2>
    <Problem>{v.problem}</Problem>
    <span className="secondary">Hier geht es weiter: {WORK_LABEL[v.stage]}</span>
    <div className="row"><Button kind="accent" disabled={busy} onClick={() => go(false)}>Weitermachen</Button>
      {v.asked && <Button disabled={busy} onClick={() => go(true)}>Schritt neu beginnen</Button>}
      {(v.stage === 'building' || v.stage === 'checking') && <Button kind="ghost" disabled={busy} onClick={() => void act(invoke('shorts.video.back', folderId, v.id, 'voice'))}>Zurück zur Stimme</Button>}</div>
  </div>
}

// MARK: Opening

function Hooks({ folderId, d, act, busy }: Props): React.JSX.Element {
  const v = d.video, stopped = openBlockers(v).length > 0, unproven = !!v.research && v.research.facts.length < MIN_FACTS && !v.hooks.length
  const [editing, setEditing] = useState(false)
  return <>
    <Findings {...{ folderId, d, act, busy }} />
    {editing ? <IdeaForm v={v} busy={busy} onClose={() => setEditing(false)} onSave={(idea) => void act(invoke('shorts.video.idea', folderId, v.id, idea)).then((ok) => { if (ok) setEditing(false) })} /> : <>
      <div className="row"><h2 className="grow">{unproven ? 'Zu wenig Belege' : 'Wie soll es anfangen?'}</h2><Button kind="ghost" onClick={() => setEditing(true)}>Idee ändern</Button>
        <Button icon="refresh-cw" disabled={busy} onClick={() => void act(invoke('shorts.video.hooks', folderId, v.id))}>{unproven ? 'Noch einmal suchen' : 'Drei andere'}</Button></div>
      {v.hooks.map((h, i) => <article key={i} className="card shorts-hook">
        <div className="col grow" style={{ gap: 8 }}>
          <span className="shorts-line">„{h.line}“</span>
          <span className="secondary">{h.image}</span>
          {h.question && <span className="muted">Offen bleibt: {h.question}</span>}
        </div>
        <div className="col" style={{ gap: 8, alignItems: 'flex-end' }}>
          <Button kind={i === v.hookBest ? 'accent' : 'default'} disabled={busy || stopped} onClick={() => void act(invoke('shorts.video.hook', folderId, v.id, i))}>Nehmen</Button>
          {i === v.hookBest && <span className="muted">Pikos Favorit</span>}
        </div>
      </article>)}
      <Proof d={d} />
    </>}
  </>
}

function IdeaForm({ v, busy, onSave, onClose }: { v: ShortVideo; busy: boolean; onSave: (i: ShortVideo['idea']) => void; onClose: () => void }): React.JSX.Element {
  const [i, setI] = useState(v.idea)
  return <div className="col" style={{ gap: 12 }}>
    <Field label="Titel" value={i.title} onChange={(e) => setI({ ...i, title: e.target.value })} />
    <TextArea label="Worum es geht" rows={4} value={i.plot} onChange={(e) => setI({ ...i, plot: e.target.value })} />
    <TextArea label="Schluss" rows={2} value={i.ending} onChange={(e) => setI({ ...i, ending: e.target.value })} />
    <TextArea label="Dein eigener Dreh" rows={2} value={i.twist} onChange={(e) => setI({ ...i, twist: e.target.value })} />
    <div className="row"><Button kind="accent" disabled={busy || !i.title.trim()} onClick={() => onSave(i)}>{v.research ? 'Neue Belege suchen' : 'Neue Einstiege zeigen'}</Button><Button onClick={onClose}>Abbrechen</Button></div>
  </div>
}

// MARK: Sources

const SourceLinks = ({ facts }: { facts: Fact[] }): React.JSX.Element => <span className="row shorts-sources">{[...new Map(facts.flatMap((f) => f.sources).map((s) => [s.url, s])).values()].map((s) =>
  <a key={s.url} href={s.url} title={`${s.title}\n„${s.quote}“`} onClick={(e) => { e.preventDefault(); void invoke('app.openExternal', s.url) }}>{siteOf(s)}</a>)}</span>

/** What a facts video may claim, each with the passage it rests on. */
function Proof({ d }: { d: VideoDetail }): React.JSX.Element | null {
  const r = d.video.research
  if (!r || (!r.facts.length && !r.correction)) return null
  const used = new Set(d.plan?.scenes.flatMap((s) => s.facts))
  return <section className="card shorts-proof" aria-label="Belege">
    <h3>Belege</h3>
    {r.correction && <p>Hinweis aus der Recherche: {r.correction}</p>}
    {r.facts.map((f) => <div key={f.id} className="col" style={{ gap: 4 }}>
      <span>{f.claim}</span>
      {f.sources[0]?.quote && <q className="secondary">{(f.sources.find((s) => s.read) ?? f.sources[0]).quote}</q>}
      <span className="row" style={{ flexWrap: 'wrap' }}><SourceLinks facts={[f]} />
        <span className="muted">{[isRead(f) ? 'Von Piko nachgelesen' : 'Bitte selbst nachlesen', d.plan && !used.has(f.id) && 'nicht im Skript'].filter(Boolean).join(' · ')}</span></span>
    </div>)}
  </section>
}

// MARK: Findings

/** The report as a short list. Blockers name the way out, warnings want a yes. */
function Findings({ folderId, d, act, busy }: Props): React.JSX.Element | null {
  const { findings, id, stage } = d.video
  const order = (f: Finding): number => (f.level === 'blocker' ? 0 : f.level === 'warning' ? (f.confirmed ? 2 : 1) : 3)
  if (!findings.length) return null
  const toFix = findings.filter((f) => f.level !== 'hint' && !f.confirmed)
  const list = [...findings].sort((a, b) => order(a) - order(b))
  return <section className="card shorts-findings" aria-label="Prüfung">
    <div className="row"><h3 className="grow">{openBlockers(d.video).length ? 'Das hält das Video auf' : openWarnings(d.video).length ? 'Bitte bestätigen' : 'Prüfung'}</h3>
      {(stage === 'script' || stage === 'review') && toFix.length > 0 && <Button small disabled={busy}
        onClick={() => void act(invoke('shorts.video.revise', folderId, id, toFix.map((f) => `- ${f.text} ${f.fix}`).join('\n')))}>Beheben lassen</Button>}
      {stage === 'script' && <Button small kind="ghost" disabled={busy} onClick={() => void act(invoke('shorts.video.recheck', folderId, id))}>Neu prüfen</Button>}</div>
    {list.map((f) => <div key={f.id} className={`row shorts-finding ${f.confirmed ? 'confirmed' : f.level}`}>
      <Icon name={f.level === 'blocker' ? 'circle-x' : f.level === 'warning' ? (f.confirmed ? 'circle-check' : 'triangle-alert') : 'info'} size={16} />
      <span className="grow"><span>{f.text}</span>{f.fix && <span className="secondary">{f.fix}</span>}<span className="muted">{CHECK_LABEL[f.at]}{f.rule && ` · Regel ${f.rule}`}</span></span>
      {f.level === 'warning' && stage !== 'ready' && <Button small disabled={busy} onClick={() => void act(invoke('shorts.video.confirm', folderId, id, f.id, !f.confirmed))}>{f.confirmed ? 'Zurücknehmen' : 'So lassen'}</Button>}
    </div>)}
  </section>
}

/** The step's main action and, beside it, what should be different. */
function Decide({ folderId, d, act, busy, label, placeholder, learn, children }: Props & { label: string; placeholder: string; learn?: boolean; children?: React.ReactNode }): React.JSX.Element {
  const v = d.video
  const [wish, setWish] = useState('')
  const [always, setAlways] = useState(false)
  const open = openBlockers(v).length ? 'Löse zuerst, was das Video aufhält' : openWarnings(v).length ? 'Bestätige zuerst die offenen Punkte' : ''
  return <section className="col shorts-decide">
    <TextArea aria-label="Was soll anders werden" rows={2} placeholder={placeholder} value={wish} onChange={(e) => setWish(e.target.value)} />
    {learn && wish.trim() && <div className="row"><Toggle on={always} onChange={setAlways} labelledBy="shorts-always" /><span id="shorts-always">Auch bei allen späteren Videos beachten</span></div>}
    <div className="row">
      {wish.trim() ? <Button kind="accent" disabled={busy} onClick={() => void act(invoke('shorts.video.revise', folderId, v.id, wish, always ? [wish] : [])).then((ok) => { if (ok) setWish('') })}>Ändern lassen</Button>
        : <Button kind="accent" disabled={busy || (!!open && v.stage !== 'script')} onClick={() => void act(invoke('shorts.video.approve', folderId, v.id))}>{label}</Button>}
      {children}
      {!wish.trim() && open && <span className="muted">{open}</span>}
    </div>
  </section>
}

// MARK: Script and voice

/** Who speaks with which voice: one for the video, or one per speaker. */
function VoiceChange(p: Props): React.JSX.Element {
  const { settings, id, stage } = p.d.video, speakers = p.d.plan ? speakersOf(p.d.plan) : []
  const single = speakers.length === 1 && settings.cast.some((c) => speakerKey(c.speaker) === speakerKey(speakers[0]))
  if (speakers.length < 2 && !single) return <OneVoice {...p} />
  return <section className="card shorts-brand" aria-label="Stimmen">
    <span className="muted">{speakers.length > 1 ? 'Stimmen' : 'Stimme'}</span>
    <Cast folderId={p.folderId} language={settings.language} speakers={speakers} voiceFor={(s) => voiceOf(settings, s)} channel={settings} busy={p.busy}
      confirm={stage === 'voice' ? 'Mit dieser Stimme neu aufnehmen' : 'Für dieses Video nehmen'}
      onChange={(speaker, v) => void p.act(invoke('shorts.video.voice', p.folderId, id, v.voice, v.voiceDescription, speaker))} />
  </section>
}

/** The video keeps the voice it started with; here it gets another one. */
function OneVoice({ folderId, d, act, busy }: Props): React.JSX.Element {
  const { id, settings, stage } = d.video
  const [next, setNext] = useState<{ voice: string; voiceDescription: string } | null>(null)
  const same = !next || (next.voice === settings.voice && next.voiceDescription === settings.voiceDescription)
  return <section className="card shorts-brand">
    <div className="row"><span className="muted">Stimme</span><span className="grow ellipsis">{voiceName(settings.voice)}</span>
      <Button small disabled={busy} onClick={() => setNext(next ? null : { voice: settings.voice, voiceDescription: settings.voiceDescription })}>{next ? 'Schließen' : 'Ändern'}</Button></div>
    {next && <>
      <VoicePicker folderId={folderId} language={settings.language} value={next} onChange={setNext} />
      <div className="row"><Button kind="accent" disabled={busy || same}
        onClick={() => void act(invoke('shorts.video.voice', folderId, id, next.voice, next.voiceDescription)).then((ok) => { if (ok) setNext(null) })}>{stage === 'voice' ? 'Mit dieser Stimme neu aufnehmen' : 'Für dieses Video nehmen'}</Button>
        <span className="muted">Gilt nur für dieses Video</span></div>
    </>}
  </section>
}

function Script(p: Props): React.JSX.Element {
  const scenes = p.d.plan?.scenes ?? []
  return <>
    <Findings {...p} />
    <h2>{ACTION_LABEL.script}</h2>
    {p.d.plan?.summary.sentence && <p className="secondary">{p.d.plan.summary.sentence}</p>}
    <VoiceChange {...p} />
    {p.d.voiceNote && <span className="muted">{p.d.voiceNote}</span>}
    <ol className="shorts-scenes">{scenes.map((s, i) => <Scene key={s.id} {...p} s={s} n={i + 1} />)}</ol>
    <Proof d={p.d} />
    <Decide {...p} label="Stimme aufnehmen" placeholder="Was soll anders werden? Zum Beispiel: Der Schluss kommt zu früh" />
  </>
}

function Voice(p: Props): React.JSX.Element {
  const scenes = p.d.plan?.scenes ?? [], { seconds } = p.d.video
  return <>
    <Findings {...p} />
    <div className="row"><h2 className="grow">{ACTION_LABEL.voice}</h2>{seconds !== null && <span className="muted figure">{seconds.toFixed(1).replace('.', ',')} Sekunden</span>}</div>
    <VoiceChange {...p} />
    {p.d.voiceNote && <span className="muted">{p.d.voiceNote}</span>}
    <ol className="shorts-scenes">{scenes.map((s, i) => <Scene key={s.id} {...p} s={s} n={i + 1} take={p.d.files.recordings[i]?.path} />)}</ol>
    <Decide {...p} label="Video bauen" placeholder="Was soll anders werden? Einzelne Sätze änderst du direkt in der Szene">
      <Button kind="ghost" disabled={p.busy} onClick={() => void p.act(invoke('shorts.video.back', p.folderId, p.d.video.id, 'script'))}>Zurück zum Skript</Button>
    </Decide>
  </>
}

function Scene({ folderId, d, act, busy, s, n, take }: Props & { s: PlanScene; n: number; take?: string }): React.JSX.Element {
  const [text, setText] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const id = d.video.id, proof = d.video.research?.facts.filter((f) => s.facts.includes(f.id)) ?? []
  const save = (): void => { void act(invoke('shorts.video.text', folderId, id, s.id, text ?? '')).then((ok) => { if (ok) setText(null) }) }
  return <li className="shorts-scene">
    <span className="muted figure">{n}</span>
    <div className="col grow" style={{ gap: 8, minWidth: 0 }}>
      <span className="muted">{[s.purpose, s.speaker].filter(Boolean).join(' · ')}</span>
      {text === null ? <NarrationText text={s.text} size={16} /> : <>
        <TextArea aria-label={`Text von Szene ${n}`} rows={3} autoFocus value={text} onChange={(e) => setText(e.target.value)} />
        <div className="row"><Button small kind="primary" disabled={busy || !text.trim()} onClick={save}>{take ? 'Speichern und neu sprechen' : 'Speichern'}</Button><Button small onClick={() => setText(null)}>Abbrechen</Button>
          <span className="muted">Regie in Klammern: [leise], [Pause 0,3 s]</span></div></>}
      {take ? <VoiceNoteCard key={`${take}-${d.video.takes[n - 1]}-${d.video.updatedAt}`} path={take} title={`Szene ${n}`} /> : <span className={`secondary ${more ? '' : 'shorts-clamp'}`}>{s.picture}</span>}
      {proof.length > 0 && <span className="row muted" style={{ flexWrap: 'wrap' }}>Beleg: <SourceLinks facts={proof} /></span>}
      {more && <div className="col secondary" style={{ gap: 6 }}>
        {take && <span>{s.picture}</span>}<span>{s.motion}</span>
        {s.direction && <span>Haltung: {s.direction}{s.stress && ` · betont: ${s.stress}`}</span>}
        {s.overlay !== 'Keine' && <span>Im Bild steht: {s.overlay}</span>}
        {s.events.map((e, i) => <span key={i} className="figure">{eventText(e)}{e.at !== null && !e.exact && ' · Zeitpunkt nicht gefunden'}</span>)}
      </div>}
      {text === null && <div className="row">
        <Button small disabled={busy} onClick={() => setText(s.text)}>Text ändern</Button>
        {take && <Button small disabled={busy} onClick={() => void act(invoke('shorts.video.retake', folderId, id, s.id))}>Neu sprechen</Button>}
        <Button small kind="ghost" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Weniger' : 'Bild und Ton'}</Button>
      </div>}
    </div>
  </li>
}

// MARK: Finished video

function Player({ d }: { d: VideoDetail }): React.JSX.Element {
  const url = useFileURL(d.file)
  return <div className="shorts-player">{url ? <video src={url} controls preload="metadata" /> : <span className="muted">Die Videodatei fehlt</span>}</div>
}

function Review(p: Props): React.JSX.Element {
  return <div className="shorts-finished">
    <Player key={p.d.video.updatedAt} d={p.d} />
    <div className="col" style={{ gap: 16 }}>
      <h2>Passt es so?</h2>
      <span className="secondary">Sieh es dir einmal ganz an, am besten auch einmal ohne Ton</span>
      <Findings {...p} />
      <Decide {...p} learn label="Passt, weiter zum Upload" placeholder="Was soll am Bild anders werden? Die Stimme bleibt, wie sie ist">
        <Button kind="ghost" disabled={p.busy} onClick={() => void p.act(invoke('shorts.video.back', p.folderId, p.d.video.id, 'voice'))}>Text oder Stimme ändern</Button>
      </Decide>
    </div>
  </div>
}

// MARK: Upload

const UPLOAD_PAGE: Record<Platform, string> = { tiktok: 'https://www.tiktok.com/upload', youtube: 'https://studio.youtube.com' }

function Upload(p: Props & { story: boolean }): React.JSX.Element {
  const { video: v, file } = p.d, up = v.upload
  return <div className="shorts-finished">
    <Player key={v.id} d={p.d} />
    <div className="col" style={{ gap: 24 }}>
      {openBlockers(v).length > 0 && <Findings {...p} />}
      {file && <div className="row"><Button icon="folder-open" onClick={() => void invoke('app.revealPath', file)}>Video im {fileManager()} zeigen</Button>
        {p.story && <Button icon="plus" onClick={() => continueVideo(p.folderId, v)}>Fortsetzung schreiben</Button>}</div>}
      {up && PLATFORMS.filter((x) => v.settings.platforms.includes(x.id)).map(({ id, label }) => up.texts[id] && <PlatformCard key={id} {...p} id={id} label={label} text={up.texts[id]} />)}
      {!openBlockers(v).length && <Findings {...p} />}
    </div>
  </div>
}

function PlatformCard({ folderId, d, act, busy, id, label, text }: Props & { id: Platform; label: string; text: UploadText }): React.JSX.Element {
  const { video: v } = d, up = v.upload, post = v.posts[id]
  const [t, setT] = useState({ title: text.title, description: text.description, tags: text.hashtags.join(' ') })
  const [url, setUrl] = useState(post?.url ?? '')
  const [copied, setCopied] = useState('')
  const dirty = t.title !== text.title || t.description !== text.description || t.tags !== text.hashtags.join(' ')
  const copy = (what: string, value: string): void => { void navigator.clipboard.writeText(value).then(() => { setCopied(what); setTimeout(() => setCopied(''), 1500) }) }
  const caption = [t.description, t.tags].filter(Boolean).join('\n\n')
  return <section className="col shorts-platform">
    <div className="row"><h2 className="grow">{label}</h2>{post && <span className="row" style={{ gap: 6 }}><Icon name="circle-check" size={16} color="var(--ready)" />Hochgeladen</span>}</div>
    <Field label="Titel" value={t.title} maxLength={100} onChange={(e) => setT({ ...t, title: e.target.value })} />
    <TextArea label="Beschreibung" rows={5} value={t.description} onChange={(e) => setT({ ...t, description: e.target.value })} />
    <Field label="Hashtags" value={t.tags} onChange={(e) => setT({ ...t, tags: e.target.value })} />
    <div className="row">
      {dirty && <Button kind="primary" disabled={busy || !t.title.trim()} onClick={() => void act(invoke('shorts.video.upload', folderId, v.id, id, { title: t.title, description: t.description, hashtags: t.tags.split(/\s+/).filter(Boolean) }))}>Speichern</Button>}
      <Button icon={copied === 'title' ? 'check' : 'copy'} onClick={() => copy('title', t.title)}>Titel kopieren</Button>
      <Button icon={copied === 'text' ? 'check' : 'copy'} onClick={() => copy('text', caption)}>Beschreibung kopieren</Button>
    </div>
    <ul className="shorts-switches">
      {id === 'tiktok' ? <li>„KI-generierter Inhalt“ einschalten</li> : <>
        <li>{up?.kids ? '„Speziell für Kinder“ wählen' : '„Nicht speziell für Kinder“ wählen'}{up?.kidsReason && <span className="muted">{up.kidsReason}</span>}</li>
        <li>„Veränderte Inhalte“: Nein<span className="muted">Die Zeichnung wirkt nicht wie eine echte Aufnahme</span></li></>}
      <li>Musik erst beim Hochladen aus der Bibliothek von {label} wählen</li>
      <li>Bei Werbung oder Produktplatzierung den Schalter dafür einschalten</li>
    </ul>
    <form className="row" onSubmit={(e) => { e.preventDefault(); void act(invoke('shorts.video.post', folderId, v.id, id, url)) }}>
      <input className="field grow" aria-label={`Link zum Video auf ${label}`} placeholder="Link zum Video, wenn es online ist" value={url} onChange={(e) => setUrl(e.target.value)} />
      <Button type="submit" kind={post ? 'default' : 'accent'} disabled={busy || (!!post && url.trim() === post.url)}>{post ? 'Link speichern' : 'Ist hochgeladen'}</Button>
    </form>
    <div className="row"><Button small kind="ghost" onClick={() => void invoke('app.openExternal', post?.url || UPLOAD_PAGE[id])}>{post?.url ? 'Video ansehen' : `${label} öffnen`}</Button>
      {post && <Button small kind="ghost" disabled={busy} onClick={() => void act(invoke('shorts.video.post', folderId, v.id, id, null))}>Doch nicht hochgeladen</Button>}</div>
  </section>
}
