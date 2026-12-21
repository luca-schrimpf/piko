import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Modal, TextArea } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { Orb } from '@/components/Orb'
import { invoke, useEvent, useQuery } from '@/lib/api'
import { captionText, findLanguage, formatLabel, isWork, lengthText, modelDisplayName, parseScript, spoken, styleText, voiceText,
  type PartFiles, type PartKind, type PartStage, type PipelineState, type TikTokPart, type TikTokProject } from '@shared/api/video'
import { ChatView } from '../runtime/ChatView'
import { ApprovalCard, PlanCard } from '../runtime/Cards'
import { useLive } from '../shell/live'
import { Confirm, useMenu } from '../shell/bits'
import { VoiceNoteCard } from '../voice/VoiceNoteCard'
import { AntialgorithmToggle, ChoiceCard, Chip, GALLERY_PART, NarrationText, PaneHeader, Segmented,
  closeTikTokSettings, elapsed, openPart, openTikTokSettings, showChat, useFileURL, usePane, useThumbnail, useTick } from './bits'
import { TikTokSetup } from './TikTokSetup'
import { RefineBox } from './Refine'
import './tiktok.css'

type Run = (work: () => Promise<void>) => Promise<void>

const stageLabel: Record<PartStage, string> = {
  writing: 'Skript und Bildplan werden geschrieben', script: 'Skript und Bildplan prüfen', recording: 'Stimme wird aufgenommen',
  voice: 'Aufnahme anhören', building: 'Video wird gebaut', done: 'Video fertig'
}

export function TikTokProjectPane({ agentId }: { agentId: string }): React.JSX.Element {
  const agent = useQuery(() => invoke('db.agents.get', agentId), ['agents'], [agentId])
  return agent?.folderId ? <ProjectScreen key={agent.folderId} agentId={agentId} folderId={agent.folderId} color={agent.colorHex} />
    : <div className="panel grow">{agent === null ? 'Dieser Agent wurde entfernt.' : 'Projekt lädt …'}</div>
}

function ProjectScreen({ agentId, folderId, color }: { agentId: string; folderId: string; color: string }): React.JSX.Element {
  const pane = usePane(agentId)
  const live = useLive()
  const allAgents = useQuery(() => invoke('db.agents.list'), ['agents'], []) ?? []
  const [project, setProject] = useState<TikTokProject>()
  const [pipeline, setPipeline] = useState<PipelineState>()
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const revision = useRef(0)
  const [reload, setReload] = useState(0)
  useEvent('video.tiktok.changed', (event) => {
    if (event.folderId === folderId) setReload((count) => count + 1)
  })
  useEffect(() => {
    const current = ++revision.current
    void Promise.all([invoke('video.tiktok.get', folderId), invoke('video.tiktok.state', folderId)])
      .then(([next, state]) => {
        if (revision.current === current) { setProject(next); setPipeline(state) }
      }).catch((error: unknown) => { if (revision.current === current) setProblem(String(error)) })
    return () => { revision.current++ }
  }, [folderId, reload])

  const run: Run = async (work) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setProblem('')
    try { await work() } catch (error) { setProblem(error instanceof Error ? error.message : String(error)) }
    finally { lock.current = false; setBusy(false); setReload((count) => count + 1) }
  }

  if (!project || !pipeline) return <div className="panel grow tiktok-content">
    {problem ? <><p role="alert">{problem}</p><Button onClick={() => { setProblem(''); setReload((count) => count + 1) }}>Erneut laden</Button></> : 'Projekt lädt …'}
  </div>

  const last = project.parts.at(-1)
  const part = pane.openPart === GALLERY_PART ? undefined : pane.openPart === null
    ? (last?.stage === 'done' && last.finished ? undefined : last)
    : project.parts.find((item) => item.number === pane.openPart)
  const setup = !project.setupComplete || (pane.editing && !pipeline.running)
  const chat = !setup && pane.mode === 'chat'
  const subtitleBase = setup ? (project.setupComplete ? 'Projekt-Einstellungen' : `„${project.name}“ einrichten`) : chat ? 'Regie-Chat' : part
    ? `Video ${part.number} · ${stageLabel[part.stage]}` : last ? 'Alle Videos' : 'Projektübersicht'

  const projectAgentIds = Array.from(new Set([
    agentId,
    ...Object.values(project.helpers),
    ...allAgents.filter((a) => a.folderId === folderId).map((a) => a.id)
  ].filter(Boolean)))
  const pending = projectAgentIds
    .map((id) => ({ ownerId: id, state: live[id] }))
    .filter((entry) => !!entry.state?.approval || (!!entry.state?.plan && !!entry.state?.team))
  const visiblePending = chat ? pending.filter((entry) => entry.ownerId !== agentId) : pending
  const actorFace = (id: string): string => allAgents.find((a) => a.id === id)?.face ?? 'classic'
  const approvalCards = visiblePending.map(({ ownerId, state }) => <div className="col" key={ownerId} style={{ gap: 8 }}>
    {state?.plan && state.team && <PlanCard plan={state.plan} team={state.team} actorColor={state.team.colorHex}
      face={actorFace(state.plan.actorId)} onHold={(h) => void invoke('runtime.holdPlan', ownerId, h)}
      onDecide={(d) => void invoke('runtime.decidePlan', ownerId, d)} />}
    {state?.approval && <ApprovalCard approval={state.approval} face={actorFace(state.approval.actorId)}
      onDecide={(d) => void invoke('runtime.decide', ownerId, d)} />}
  </div>)

  const waiting = pending.length > 0
  const subtitle = waiting && !setup ? `${part ? `Video ${part.number} · ` : ''}Wartet auf deine Entscheidung` : subtitleBase

  return <section className="panel grow col tiktok-pane">
    <PaneHeader title={project.name} subtitle={subtitle} orb={<Orb color={color} size={36} mood={pending.length > 0 ? 'waiting' : pipeline.running ? 'working' : 'idle'} />}>
      {!setup && <>
        {(part || chat) && <Button kind="ghost" icon="layout-grid" onClick={() => openPart(agentId, GALLERY_PART)}>{last ? 'Alle Videos' : 'Übersicht'}</Button>}
        <Button kind="ghost" icon="settings" disabled={busy || pipeline.running} onClick={() => openTikTokSettings(agentId)}>Einstellungen</Button>
        {!chat && <Button kind="ghost" icon="message-circle" onClick={() => showChat(agentId)}>Zum Chat</Button>}
      </>}
    </PaneHeader>
    {problem && <p className="tiktok-error" role="alert">{problem}</p>}
    {setup ? <TikTokSetup initial={project} leadId={agentId} folderId={folderId} busy={busy} run={run}
      onClose={() => closeTikTokSettings(agentId)} /> : chat ? <div className="col grow tiktok-chat">
        {visiblePending.length > 0 && <div style={{ maxWidth: 760, width: '100%', margin: '12px auto 0', padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 8 }}>{approvalCards}</div>}
        <ChatView agentId={agentId} />
      </div>
      : <div className="tiktok-scroll" key={part?.number ?? 'overview'}><div className="tiktok-content col">
        {visiblePending.length > 0 && <Attention>{approvalCards}</Attention>}
        {part ? <PartDetail key={part.number} part={part} folderId={folderId} agentId={agentId} project={project}
          current={part.number === last?.number} pipeline={pipeline} busy={busy} run={run} waiting={waiting} />
          : last ? <Gallery project={project} folderId={folderId} agentId={agentId} busy={busy} pipeline={pipeline} run={run} waiting={waiting} />
            : <FirstPart project={project} folderId={folderId} agentId={agentId} busy={busy} pipeline={pipeline} run={run} waiting={waiting} />}
      </div></div>}
  </section>
}

/** The questions of the helpers, hard to miss: it scrolls itself into view when it appears. */
function Attention({ children }: { children: ReactNode }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [])
  return <div ref={box} className="col tiktok-attention" role="alert">
    <div className="row" style={{ gap: 8 }}><span className="tiktok-attention-dot" /><strong>Piko braucht deine Entscheidung</strong></div>
    <span className="secondary" style={{ fontSize: 12 }}>Bis du entscheidest, ist die Arbeit pausiert.</span>
    {children}
  </div>
}

interface ProjectProps {
  /** A helper asks the user something (approval or plan): the work stands still until then. */
  waiting?: boolean
  project: TikTokProject
  folderId: string
  agentId: string
  pipeline: PipelineState
  busy: boolean
  run: Run
}

function FirstPart({ project, folderId, agentId, pipeline, busy, run, waiting }: ProjectProps): React.JSX.Element {
  const [mode, setMode] = useState(project.firstPart?.mode ?? 'piko')
  const [idea, setIdea] = useState(project.firstPart?.idea ?? '')
  const [chosen, setChosen] = useState('')
  const start = (): void => {
    setChosen('')
    void run(async () => {
      await invoke('video.tiktok.saveFirstPart', agentId, { mode, idea: mode === 'own' ? idea.trim() : '', savedAt: new Date().toISOString() })
      if (mode === 'own') await invoke('video.tiktok.startFirstPart', agentId, idea.trim())
      else await invoke('video.tiktok.suggestBeginnings', agentId)
    })
  }
  return <>
    <h2>Projektübersicht</h2>
    <dl className="card tiktok-summary">
      {[
        ['Thema', project.topic], ['Sprache', findLanguage(project.language).language], ['Stimme', voiceText(project)],
        ['Skripte', project.scriptMode === 'own' ? 'Eigene Skripte' : 'Piko schreibt'],
        ['Video-Stil', styleText(project)], ['Länge', lengthText(project)], ['Format', formatLabel(project.format)],
        ['KI-Modelle', `${modelDisplayName(project.storyModel)} · ${modelDisplayName(project.videoModel)}`],
        ['Untertitel', captionText(project)],
        ['Extras', [project.musicTracks.length ? `Musik (${project.musicTracks.length})` : '', project.stockMedia ? 'Stock-Clips' : ''].filter(Boolean).join(' · ') || '–']
      ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <h2>Das erste Video</h2>
    {pipeline.running ? <Working state={pipeline} waiting={waiting} label="Piko denkt sich Anfänge aus" cancel={() => void run(() => invoke('video.tiktok.cancel', folderId))} />
      : <fieldset disabled={busy} className="col tiktok-fields">
        <div className="row tiktok-wrap">
          <ChoiceCard icon="sparkles" title="Piko macht den Anfang" detail="Drei Anfänge zur Auswahl"
            selected={mode === 'piko'} onClick={() => setMode('piko')} />
          <ChoiceCard icon="pencil" title="Ich gebe den Anfang vor" detail="Deine Idee geht direkt ins Skript"
            selected={mode === 'own'} onClick={() => setMode('own')} />
        </div>
        {mode === 'own' && <TextArea label={project.scriptMode === 'own' ? 'Dein Skript oder deine Idee' : 'Was passiert im ersten Video?'}
          rows={4} value={idea} onChange={(e) => setIdea(e.target.value)} />}
        {mode === 'own' && <ScriptFileButton run={run} onLoad={setIdea} />}
        {mode === 'own' && <RefineBox kind="idea" project={project} text={idea} partNumber={1} onApply={setIdea} />}
        <AntialgorithmToggle on={project.antialgorithm} onChange={(antialgorithm) => void run(
          () => invoke('video.tiktok.save', folderId, { ...project, antialgorithm }))} />
        {pipeline.beginningsProblem && <p role="alert">{pipeline.beginningsProblem}</p>}
        {mode === 'piko' && project.beginnings.map((beginning, index) => <ChoiceCard key={beginning} icon="book-open"
          title={`Anfang ${index + 1}`} detail={beginning} selected={chosen === beginning} onClick={() => setChosen(beginning)} />)}
        <div className="row tiktok-wrap">
          <Button kind={project.beginnings.length && mode === 'piko' ? 'default' : 'primary'}
            disabled={mode === 'own' && !idea.trim()} onClick={start}>
            {mode === 'own' ? 'Erstes Video erstellen lassen' : project.beginnings.length ? 'Neue Vorschläge' : 'Drei Anfänge vorschlagen lassen'}
          </Button>
          {mode === 'piko' && project.beginnings.length > 0 && <Button kind="primary" disabled={!project.beginnings.includes(chosen)}
            onClick={() => void run(() => invoke('video.tiktok.startFirstPart', agentId, chosen))}>Mit diesem Anfang starten</Button>}
        </div>
      </fieldset>}
  </>
}

/** Loads a script file (.md or .txt) into the idea field, where it can still be edited before the video starts. */
function ScriptFileButton({ run, onLoad }: { run: Run; onLoad: (text: string) => void }): React.JSX.Element {
  const [loaded, setLoaded] = useState('')
  const pick = (): Promise<void> => run(async () => {
    const [path] = await invoke('app.pickFiles', { title: 'Skript-Datei wählen', extensions: ['md', 'markdown', 'txt'] })
    if (!path) return
    const text = (await invoke('app.readTextFile', path))?.trim()
    if (!text) throw new Error('Die Datei ist leer oder lässt sich nicht lesen.')
    onLoad(text)
    setLoaded(path.split(/[\\/]/).at(-1) ?? '')
  })
  return <div className="row tiktok-wrap">
    <Button small icon="file-up" onClick={() => void pick()}>Skript-Datei hochladen (.md)</Button>
    {loaded && <span className="muted" style={{ fontSize: 11 }}>„{loaded}“ übernommen – du kannst den Text oben noch ändern.</span>}
  </div>
}

function usePartFiles(folderId: string, part: TikTokPart): { files?: PartFiles; problem: string } {
  const [result, setResult] = useState<{ files?: PartFiles; problem: string }>({ problem: '' })
  useEffect(() => {
    let current = true
    setResult({ problem: '' })
    void invoke('video.tiktok.partFiles', folderId, part.number)
      .then((files) => { if (current) setResult({ files, problem: '' }) })
      .catch((error: unknown) => { if (current) setResult({ problem: String(error) }) })
    return () => { current = false }
  }, [folderId, part.number, part.stage])
  return result
}

function ExportCheck({ folderId, number }: { folderId: string; number: number }): React.JSX.Element {
  const [check, setCheck] = useState<{ summary: string; warnings: string[] }>()
  useEffect(() => {
    let current = true
    void invoke('video.tiktok.checkExport', folderId, number)
      .then(result => { if (current) setCheck(result) })
      .catch(() => { if (current) setCheck({ summary: 'Exportprüfung nicht verfügbar', warnings: [] }) })
    return () => { current = false }
  }, [folderId, number])
  return <div className="col" style={{ gap: 5 }} role="status">
    <strong>Exportprüfung · {check?.summary ?? 'Prüfe Bild und Ton …'}</strong>
    {check?.warnings.map(w => <span key={w} className="secondary">{w}</span>)}
  </div>
}

function PartDetail({ part, current, ...props }: ProjectProps & { part: TikTokPart; current: boolean }): React.JSX.Element {
  const { agentId, folderId, pipeline, busy, run, project } = props
  const { files, problem } = usePartFiles(folderId, part)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [copy, setCopy] = useState('')
  useEffect(() => { setCopy('') }, [part.number, part.stage])
  const videoUrl = useFileURL(part.stage === 'done' ? files?.video : null)
  useEffect(() => { setFeedback(null) }, [part.stage])

  if (isWork(part)) return <>
    <h2>Video {part.number}</h2>
    {part.idea && (part.idea.length > 300 ? <details><summary>Auftrag anzeigen</summary><p className="secondary">{part.idea}</p></details> : <p className="secondary">{part.idea}</p>)}
    {pipeline.running && current ? <Working state={pipeline} waiting={props.waiting} label={stageLabel[part.stage]}
      cancel={() => void run(() => invoke('video.tiktok.cancel', folderId))} /> : <div className="col card tiktok-card">
      <strong>{part.problem ? 'Das hat nicht geklappt' : 'Dieser Schritt wurde unterbrochen'}</strong>
      {part.problem && <p role="alert">{part.problem}</p>}
      {current && <div className="row tiktok-wrap">
        {part.problem && <Button kind="primary" disabled={busy} onClick={() => void run(() => invoke('video.tiktok.continue', agentId))}>Weiter</Button>}
        <Button kind={part.problem ? 'default' : 'primary'} disabled={busy} onClick={() => void run(() => invoke('video.tiktok.retry', agentId))}>Noch mal versuchen</Button>
      </div>}
    </div>}
  </>
  if (!files) return <p role={problem ? 'alert' : 'status'}>{problem || 'Dateien laden …'}</p>

  const script = parseScript(files.script)
  const review = current && !pipeline.running && (part.stage === 'script' || part.stage === 'voice')
  const canApprove = part.stage === 'script' ? !!files.script.trim() : files.recordings.length > 0
  return <>
    <h2>{script.title || `Video ${part.number}`}</h2>
    <div className="row tiktok-wrap"><Chip>{formatLabel(project.format)}</Chip><Chip>{part.stage === 'done' && !part.finished ? 'Feedback offen' : stageLabel[part.stage]}</Chip></div>
    {part.stage === 'voice' && part.problem && <p role="status">{part.problem}</p>}
    {part.stage === 'script' && <>
      {part.problem && <p role="status">{part.problem}</p>}
      {script.scenes.length > 0 && <div className="card col tiktok-card">
        <strong>Regiecheck · {script.scenes.length} Szenen · {script.scenes.reduce((n, s) => n + spoken(s.narration).split(/\s+/).filter(Boolean).length, 0)} Wörter</strong>
        <span className="muted">Ziel {lengthText(project)} · Die tatsächliche Länge steht nach der Aufnahme fest.</span>
        {spoken(script.scenes[0].narration).split(/[.!?]/)[0].split(/\s+/).length > 7 && <span>Der Einstieg ist lang. Lässt sich der Konflikt in einem kurzen Satz zeigen?</span>}
        {script.scenes.map(s => !spoken(s.narration) && !/\[(?:[^\]]*pause|stille|\d+\s*s)/i.test(s.narration) ? <span key={s.number}>Szene {s.number} bleibt ohne Sprache. Plane die Reaktion und ihre Dauer mit einem Pausen-Tag.</span> : null)}
        {!script.scenes.some(s => /\[(leise|flüster|nervös|schnell|langsam|panisch|verunsichert)/i.test(s.narration)) && <span>Gleichmäßiger Vortrag geplant. Über Feedback kannst du etwa [leise] vor der Pointe ergänzen lassen.</span>}
        {review && <div className="row tiktok-wrap">
          <Button small disabled={busy || feedback !== null} onClick={() => setFeedback('Überarbeite den Einstieg für die ersten zwei Sekunden. Streiche doppelte Erklärungen. Spiele die Reaktion mit Blick, Haltung und Perspektivwechsel aus. Setze passende Tempo- und Pausen-Tags vor einzelne Sätze. Prüfe Zahlen und Symbole, zeige die Auflösung vor dem letzten Satz. Behalte Figuren und Kernidee bei.')}>KI-Regie vorschlagen</Button>
          <span className="muted">Du kannst den Auftrag vor dem Senden bearbeiten.</span>
        </div>}
      </div>}
      {script.scenes.length > 1 && <ArcCheck first={script.scenes[0].narration} last={script.scenes[script.scenes.length - 1].narration} />}
      {script.scenes.map((scene) => <article className="card col tiktok-card" key={scene.number}>
        <strong>{scene.number}. {scene.title}</strong>
        <dl className="tiktok-scene-plan">
          {([['Bild', scene.picture], ['Bewegung', scene.action], ['Einblendung', scene.overlay]] as const)
            .filter(([, text]) => !!text)
            .map(([label, text]) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}
        </dl>
        <span className="muted">Sprechertext</span>
        <NarrationText text={scene.narration} />
      </article>)}
      {script.sources && <p className="muted" style={{ fontSize: 12, userSelect: 'text' }}>Quellen (werden nicht vorgelesen): {script.sources}</p>}
      {!script.scenes.length && <p className="tiktok-script">{files.script || 'Die Skriptdatei fehlt.'}</p>}
    </>}
    {part.stage === 'voice' && (files.recordings.length ? <>
      <strong>Aufnahme · {files.recordings.reduce((sum, item) => sum + item.seconds, 0).toFixed(1).replace('.', ',')} s</strong>
      {files.recordings.map(({ path, seconds }, i) => <div key={path} className="col" style={{ gap: 5 }}>
        <span className="muted">Szene {i + 1} · {seconds.toFixed(2).replace('.', ',')} s</span>
        {script.scenes[i] && <NarrationText text={script.scenes[i].narration} />}
        <VoiceNoteCard path={path} />
      </div>)}
    </>
      : <p role="status">Die Aufnahmedateien fehlen.</p>)}
    {part.stage === 'done' && files.video && <ExportCheck key={part.number} folderId={folderId} number={part.number} />}
    {part.stage === 'done' && <div className="tiktok-review">
      {videoUrl ? <video key={videoUrl} className="tiktok-video" src={videoUrl} controls preload="metadata" />
        : <p role="status">Die Videodatei wurde nicht gefunden.</p>}
      <FeedbackPanel part={part} latest={current} busy={busy || pipeline.running} agentId={agentId} folderId={folderId} run={run} />
    </div>}
    <div className="row tiktok-wrap">
      <Button icon="folder-open" onClick={() => void run(() => invoke('app.revealPath',
        (part.stage === 'done' ? files.video : part.stage === 'script' && files.script ? files.scriptPath : null) ?? files.partDir))}>Im Finder zeigen</Button>
      {part.stage === 'done' && project.format === '9:16' && files.video && <>
        <Button disabled={busy || pipeline.running} onClick={() => void run(async () => {
          const path = await invoke('video.tiktok.readableCopy', folderId, part.number)
          setCopy(path)
        })}>Kopie mit großen Untertiteln</Button>
        {copy && <Button onClick={() => void invoke('app.revealPath', copy)}>Export anzeigen</Button>}
      </>}
      {review && feedback === null && <>
        <Button disabled={busy} onClick={() => setFeedback('')}>Ändern …</Button>
        <Button disabled={busy || !canApprove} kind="primary" onClick={() => void run(() => invoke('video.tiktok.approve', agentId))}>
          {part.stage === 'script' ? 'Passt so – Stimme aufnehmen' : 'Passt so – Video erstellen'}
        </Button>
      </>}
    </div>
    {review && feedback !== null && <div className="col">
      <TextArea label={part.stage === 'script' ? 'Was soll sich am Skript oder Bildplan ändern?' : 'Was soll an der Aufnahme anders werden?'}
        rows={3} value={feedback} onChange={(e) => setFeedback(e.target.value)} />
      <div className="row">
        <Button onClick={() => setFeedback(null)}>Abbrechen</Button>
        <Button kind="primary" disabled={busy || !feedback.trim()} onClick={() => void run(async () => {
          await invoke('video.tiktok.revise', agentId, feedback.trim())
          setFeedback(null)
        })}>Überarbeiten lassen</Button>
      </div>
    </div>}
  </>
}

/** Beginning and end at a glance: the first and the last spoken sentence decide whether the video works. */
function ArcCheck({ first, last }: { first: string; last: string }): React.JSX.Element {
  const sentences = (text: string): string[] => spoken(text).match(/[^.!?…]+[.!?…]*/g)?.map((x) => x.trim()).filter(Boolean) ?? []
  const opening = sentences(first)[0] ?? ''
  const closing = sentences(last).at(-1) ?? ''
  return <div className="card col tiktok-card" style={{ gap: 8 }}>
    <strong>Anfang und Schluss</strong>
    <div className="col" style={{ gap: 2 }}><span className="muted" style={{ fontSize: 11 }}>Erster Satz – packt er in zwei Sekunden?</span><span>{opening || '–'}</span></div>
    <div className="col" style={{ gap: 2 }}><span className="muted" style={{ fontSize: 11 }}>Letzter Satz – ist er der stärkste?</span><span>{closing || '–'}</span></div>
  </div>
}

function Working({ state, label, cancel, waiting = false }: { state: PipelineState; label: string; cancel: () => void; waiting?: boolean }): React.JSX.Element {
  useTick(!waiting)
  if (waiting) return <div className="card col tiktok-card tiktok-paused">
    <div className="row" style={{ gap: 8 }}><Icon name="circle-pause" size={16} /><strong>{label} · pausiert</strong></div>
    <span className="secondary">Piko wartet oben auf deine Entscheidung und macht danach sofort weiter.</span>
  </div>
  const started = state.startedAt ? new Date(state.startedAt).getTime() : Date.now()
  const passed = Math.max(0, (Date.now() - started) / 1000)
  const total = state.estimateSeconds ?? null
  // Never shows "done" before it is: past the estimate the bar creeps towards 97 %.
  const share = total ? (passed <= total ? (passed / total) * 0.9 : 0.9 + 0.07 * (1 - Math.exp(-(passed - total) / total))) : null
  const left = total ? total - passed : null
  const until = total ? new Date(started + total * 1000).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : ''
  return <div className="card col tiktok-card tiktok-working">
    <div className="row" style={{ gap: 12, width: '100%' }}>
      <ProgressRing share={share} />
      <div className="col grow" style={{ gap: 2 }}>
        <strong>{label}</strong>
        {state.step && <span className="secondary" style={{ fontSize: 12 }}>{state.step}</span>}
      </div>
      <div className="col" style={{ gap: 2, alignItems: 'flex-end' }}>
        <span className="tiktok-left">{left === null ? elapsed(state.startedAt) : left > 60 ? `noch ca. ${Math.round(left / 60)} Min.` : left > 0 ? 'noch ca. 1 Min.' : 'In Arbeit'}</span>
        <span className="muted" style={{ fontSize: 11 }}>{total ? (left !== null && left > 0 ? `grob geschätzt · fertig gegen ${until}` : `dauert länger als sonst · läuft seit ${elapsed(state.startedAt)}`) : 'Laufzeit'}</span>
      </div>
    </div>
    {share !== null && <div className="tiktok-progress tiktok-progress-wide"><span style={{ width: `${Math.round(share * 100)}%` }} /></div>}
    <Button onClick={cancel}>Abbrechen</Button>
  </div>
}

/** A small circular progress; without a share it just turns. */
function ProgressRing({ share }: { share: number | null }): React.JSX.Element {
  const r = 12, c = 2 * Math.PI * r
  return <svg width="32" height="32" viewBox="0 0 32 32" className={share === null ? 'spin' : undefined} aria-hidden>
    <circle cx="16" cy="16" r={r} fill="none" stroke="var(--hairline)" strokeWidth="3" />
    <circle cx="16" cy="16" r={r} fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round"
      strokeDasharray={c} strokeDashoffset={c * (1 - (share ?? 0.25))} transform="rotate(-90 16 16)" style={{ transition: 'stroke-dashoffset 1s linear' }} />
  </svg>
}

/**
 * The last step of a part: watch the video, note what should be better. "Umsetzen" builds the newest video again with the
 * points; "Fertigstellen" closes it. Either way the points go into the folder's knowledge, so later parts learn from them.
 */
function FeedbackPanel({ part, latest, busy, agentId, folderId, run }: {
  part: TikTokPart; latest: boolean; busy: boolean; agentId: string; folderId: string; run: Run
}): React.JSX.Element {
  const [points, setPoints] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  const [open, setOpen] = useState(!part.finished)
  const [saved, setSaved] = useState('')
  useEffect(() => { setPoints([]); setDraft(''); setOpen(!part.finished); setSaved('') }, [part.number, part.finished])
  const all = (): string[] => [...points, draft].map((x) => x.trim()).filter(Boolean)
  const add = (): void => { const t = draft.trim(); if (t) { setPoints((list) => [...list, t]); setDraft('') } }
  const knowledge = (): void => void run(async () => { const info = await invoke('video.tiktok.feedbackInfo', folderId); await invoke('app.openPath', info.path) })

  if (!open) return <aside className="card col tiktok-feedback">
    <div className="row" style={{ gap: 8 }}><Icon name="circle-check" size={16} color="var(--ready)" /><strong>Fertig</strong></div>
    {saved && <span className="secondary" style={{ fontSize: 12 }}>{saved}</span>}
    <Button icon="message-square-plus" onClick={() => setOpen(true)}>Feedback nachtragen</Button>
    <button className="tiktok-link" onClick={knowledge}>Gesammeltes Feedback ansehen</button>
  </aside>

  const count = all().length
  return <aside className="card col tiktok-feedback">
    <div className="col" style={{ gap: 3 }}>
      <strong>{part.finished ? 'Feedback nachtragen' : 'Wie findest du das Video?'}</strong>
      <span className="secondary" style={{ fontSize: 12 }}>Schreib auf, was besser werden soll – ein Punkt pro Zeile. Piko merkt sich jeden Punkt in der Wissensbasis dieses Projekts, damit die nächsten Videos daraus lernen.</span>
    </div>
    {points.length > 0 && <ul className="col tiktok-points">
      {points.map((point, index) => <li key={`${index}-${point}`} className="row">
        <span className="grow">{point}</span>
        <button aria-label="Punkt entfernen" title="Entfernen" onClick={() => setPoints((list) => list.filter((_, i) => i !== index))}><Icon name="x" size={12} /></button>
      </li>)}
    </ul>}
    <div className="row" style={{ gap: 6 }}>
      <input className="field grow" value={draft} placeholder={points.length ? 'Noch ein Punkt …' : 'z. B. „Untertitel größer“ oder „Hook schneller“'}
        onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
      <Button small icon="plus" disabled={!draft.trim()} onClick={add} aria-label="Punkt hinzufügen" />
    </div>
    <div className="col" style={{ gap: 6 }}>
      {latest && <Button kind={count ? 'primary' : 'default'} icon="wand-sparkles" disabled={busy || !count}
        onClick={() => void run(() => invoke('video.tiktok.improveVideo', agentId, all()))}>
        {count ? `${count === 1 ? 'Punkt' : `${count} Punkte`} umsetzen` : 'Feedback umsetzen'}
      </Button>}
      <Button kind={count && latest ? 'default' : 'primary'} icon="check" disabled={busy || (part.finished && !count)} onClick={() => void run(async () => {
        await invoke('video.tiktok.finishPart', agentId, part.number, all())
        setSaved(count ? `${count === 1 ? 'Ein Punkt' : `${count} Punkte`} gemerkt – die nächsten Videos lernen daraus.` : '')
        setPoints([]); setDraft(''); setOpen(false)
      })}>{part.finished ? 'Für die nächsten Videos merken' : count ? 'Fertigstellen und merken' : 'Passt so – fertigstellen'}</Button>
      {part.finished && <Button kind="ghost" onClick={() => setOpen(false)}>Abbrechen</Button>}
      {!latest && count > 0 && <span className="muted" style={{ fontSize: 11 }}>Neu bauen geht nur beim neuesten Video; hier merkt Piko sich die Punkte für die nächsten.</span>}
    </div>
  </aside>
}

function Gallery({ project, folderId, agentId, pipeline, busy, run, waiting }: ProjectProps): React.JSX.Element {
  const [sourceVideo, setSourceVideo] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<number | null>(null)
  const [kind, setKind] = useState<PartKind>('sequel')
  const [idea, setIdea] = useState('')
  const [chosen, setChosen] = useState('')
  const last = project.parts.at(-1)
  const number = Math.max(0, ...project.parts.map((part) => part.number)) + 1
  const canAdd = !pipeline.running && last?.stage === 'done'
  const suggest = (): void => {
    setChosen('')
    void run(() => invoke('video.tiktok.suggestBeginnings', agentId))
  }
  const chooseKind = (next: PartKind): void => {
    setKind(next)
    if (next === 'fresh' && !project.beginnings.length && !pipeline.beginningsProblem) suggest()
  }
  const selectedIdea = kind === 'fresh' ? chosen : idea.trim()
  const canStart = canAdd && (kind === 'sequel' || (kind === 'fresh' ? project.beginnings.includes(chosen) : !!selectedIdea))
  return <>
    <h2>Alle Videos</h2>
    <div className="tiktok-grid">
      {project.parts.map((part) => <PartTile key={part.number} part={part} folderId={folderId} project={project} busy={busy || pipeline.running}
        onVersion={canAdd ? (script) => {
          setSourceVideo(part.number)
          setKind('own')
          setIdea(script.replace(/^# Part [0-9]+:/m, '# Part ' + number + ': Fassung von Video ' + part.number + ' ·'))
          setAdding(true)
        } : undefined}
        onOpen={() => openPart(agentId, part.number)} onDelete={() => setDeleting(part.number)} />)}
      {canAdd && <button className="card tiktok-tile tiktok-next" disabled={busy} onClick={() => { setSourceVideo(null); setKind('sequel'); setIdea(''); setChosen(''); setAdding(true) }}>
        <Icon name="plus" size={26} /> Neues Video erstellen
      </button>}
    </div>
    {deleting !== null && <Confirm title={`Video ${deleting} löschen?`}
      message="Video, Skript und Aufnahmen kommen in den Papierkorb. Dein Feedback in der Wissensbasis bleibt."
      action="In den Papierkorb" onClose={() => setDeleting(null)}
      onConfirm={() => void run(() => invoke('video.tiktok.deletePart', folderId, deleting))} />}
    {adding && <Modal onClose={() => { if (!busy && !pipeline.running) setAdding(false) }}>
      <div className="col tiktok-content">
        <h2>{sourceVideo ? 'Neue Fassung von Video ' + sourceVideo : 'Neues Video erstellen'}</h2>
        {sourceVideo && <span className="muted">Das Original bleibt erhalten. Bearbeite die Kopie oder lass das Skript im nächsten Schritt von der KI überarbeiten. Stimme und Bild werden neu erstellt.</span>}
        {kind === 'fresh' && pipeline.running && <Working state={pipeline} waiting={waiting}
          label="Piko sammelt drei Video-Ideen" cancel={() => void run(() => invoke('video.tiktok.cancel', folderId))} />}
        <fieldset className="col tiktok-fields" disabled={busy || pipeline.running}>
          {!sourceVideo && <Segmented value={kind} options={ [['sequel', 'Fortsetzung'], ['fresh', 'Neue Video-Idee von Piko'], ['own', 'Eigene Idee']] } onChange={chooseKind} />}
          {kind === 'own' && <TextArea label={sourceVideo ? 'Skript der neuen Fassung' : 'Was soll passieren?'} rows={sourceVideo ? 10 : 4} value={idea} onChange={(e) => setIdea(e.target.value)} />}
          {kind === 'own' && <ScriptFileButton run={run} onLoad={setIdea} />}
          {kind === 'own' && <RefineBox kind="idea" project={project} text={idea} partNumber={number} onApply={setIdea} />}
          <AntialgorithmToggle on={project.antialgorithm} onChange={(antialgorithm) => void run(
            () => invoke('video.tiktok.save', folderId, { ...project, antialgorithm }))} />
          {kind === 'fresh' && <>
            {pipeline.beginningsProblem && <p role="alert">{pipeline.beginningsProblem}</p>}
            {project.beginnings.map((proposal, index) => {
              const split = proposal.match(/^(.+?)\s+[–—-]\s+(.+)$/)
              return <ChoiceCard key={proposal} icon="sparkles" title={split?.[1] ?? `Idee ${index + 1}`}
                detail={split?.[2] ?? proposal} selected={chosen === proposal} onClick={() => setChosen(proposal)} />
            })}
            <Button icon="refresh-cw" onClick={suggest}>{project.beginnings.length ? 'Drei andere Ideen' : 'Drei Ideen vorschlagen lassen'}</Button>
          </>}
          <div className="row">
            <Button onClick={() => setAdding(false)}>Abbrechen</Button>
            <Button kind="primary" disabled={!canStart} onClick={() => void run(async () => {
              const next = await invoke('video.tiktok.startNextPart', agentId, kind, selectedIdea)
              if (next === null) throw new Error('Das neue Video kann gerade nicht gestartet werden.')
              setAdding(false)
              openPart(agentId, next)
            })}>Video erstellen lassen</Button>
          </div>
        </fieldset>
      </div>
    </Modal>}
  </>
}

function PartTile({ part, folderId, project, busy, onOpen, onDelete, onVersion }: {
  part: TikTokPart; folderId: string; project: TikTokProject; busy: boolean; onOpen: () => void; onDelete: () => void; onVersion?: (script: string) => void
}): React.JSX.Element {
  const { files } = usePartFiles(folderId, part)
  const done = part.stage === 'done'
  const thumbnail = useThumbnail(done ? files?.video : null, 480)
  const title = files?.script ? parseScript(files.script).title : ''
  const { menu, openBelow } = useMenu()
  const status = done ? (part.finished ? 'Fertig' : 'Feedback offen') : stageLabel[part.stage]
  const options = (el: HTMLElement): void => openBelow(el, [
    { label: done ? 'Ansehen und Feedback geben' : 'Öffnen', icon: done ? 'message-square-plus' : 'folder-open', onClick: onOpen },
    { label: 'Im Finder zeigen', icon: 'folder', onClick: () => void invoke('app.revealPath', (done ? files?.video : null) ?? files?.partDir ?? '') },
    { label: 'Neue Fassung aus Skript …', icon: 'copy', disabled: busy || !onVersion || !done || !files?.script.trim(), onClick: () => { if (files?.script) onVersion?.(files.script) } },
    { label: 'Auf TikTok hochladen · bald', icon: 'upload', disabled: true },
    { separator: true },
    { label: 'Video löschen …', icon: 'trash-2', danger: true, disabled: busy, onClick: onDelete }
  ])
  return <div className={`card tiktok-tile ${project.format === '9:16' ? 'portrait' : ''}`}>
    <button className="tiktok-tile-open" onClick={onOpen} aria-label={`Video ${part.number} öffnen`}>
      <div className="tiktok-tile-image">
        {thumbnail ? <img src={thumbnail} alt="" /> : <Icon name={done ? 'film' : 'clapperboard'} size={28} />}
        {done && <span className="tiktok-tile-play"><Icon name="play" size={18} /></span>}
        <span className={`tiktok-tile-status ${done ? (part.finished ? 'ready' : 'open') : 'work'}`}>{status}</span>
      </div>
      <div className="col tiktok-tile-label">
        <span className="muted" style={{ fontSize: 11 }}>Video {part.number}</span>
        <strong className="tiktok-twolines">{title || part.idea || `Video ${part.number}`}</strong>
      </div>
    </button>
    <button className="tiktok-tile-more" aria-label="Optionen" title="Optionen" onClick={(e) => options(e.currentTarget)}><Icon name="ellipsis" size={16} /></button>
    {menu}
  </div>
}
