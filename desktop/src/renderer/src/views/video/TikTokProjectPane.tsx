import { useEffect, useRef, useState } from 'react'
import { Button, Modal, TextArea } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { Orb } from '@/components/Orb'
import { invoke, useEvent, useQuery } from '@/lib/api'
import { findLanguage, formatLabel, isWork, lengthText, modelDisplayName, parseScript, styleText, voiceText,
  type PartFiles, type PartKind, type PartStage, type PipelineState, type TikTokPart, type TikTokProject } from '@shared/api/video'
import { ChatView } from '../runtime/ChatView'
import { VoiceNoteCard } from '../voice/VoiceNoteCard'
import { AntialgorithmToggle, ChoiceCard, Chip, GALLERY_PART, NarrationText, PaneHeader, Segmented,
  closeTikTokSettings, elapsed, openPart, openTikTokSettings, showChat, useFileURL, usePane, useThumbnail, useTick } from './bits'
import { TikTokSetup } from './TikTokSetup'
import './tiktok.css'

type Run = (work: () => Promise<void>) => Promise<void>

const stageLabel: Record<PartStage, string> = {
  writing: 'Skript wird geschrieben', script: 'Skript prüfen', recording: 'Stimme wird aufgenommen',
  voice: 'Aufnahme anhören', building: 'Video wird gebaut', done: 'Video fertig'
}

export function TikTokProjectPane({ agentId }: { agentId: string }): React.JSX.Element {
  const agent = useQuery(() => invoke('db.agents.get', agentId), ['agents'], [agentId])
  return agent?.folderId ? <ProjectScreen key={agent.folderId} agentId={agentId} folderId={agent.folderId} color={agent.colorHex} />
    : <div className="panel grow">{agent === null ? 'Dieser Agent wurde entfernt.' : 'Projekt lädt …'}</div>
}

function ProjectScreen({ agentId, folderId, color }: { agentId: string; folderId: string; color: string }): React.JSX.Element {
  const pane = usePane(agentId)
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
    ? (last?.stage === 'done' ? undefined : last)
    : project.parts.find((item) => item.number === pane.openPart)
  const setup = !project.setupComplete || (pane.editing && !pipeline.running)
  const chat = !setup && pane.mode === 'chat'
  const subtitle = setup ? 'Projekt-Einstellungen' : chat ? 'Regie-Chat' : part
    ? `Part ${part.number} · ${stageLabel[part.stage]}` : last ? 'Alle Videos' : 'Projektübersicht'

  return <section className="panel grow col tiktok-pane">
    <PaneHeader title={project.name} subtitle={subtitle} orb={<Orb color={color} size={36} mood={pipeline.running ? 'working' : 'idle'} />}>
      {!setup && <>
        {(part || chat) && <Button kind="ghost" icon="layout-grid" onClick={() => openPart(agentId, GALLERY_PART)}>{last ? 'Alle Videos' : 'Übersicht'}</Button>}
        <Button kind="ghost" icon="settings" disabled={busy || pipeline.running} onClick={() => openTikTokSettings(agentId)}>Einstellungen</Button>
        {!chat && <Button kind="ghost" icon="message-circle" onClick={() => showChat(agentId)}>Zum Chat</Button>}
      </>}
    </PaneHeader>
    {problem && <p className="tiktok-error" role="alert">{problem}</p>}
    {setup ? <TikTokSetup initial={project} leadId={agentId} folderId={folderId} busy={busy} run={run}
      onClose={() => closeTikTokSettings(agentId)} /> : chat ? <div className="col grow tiktok-chat"><ChatView agentId={agentId} /></div>
      : <div className="tiktok-scroll" key={part?.number ?? 'overview'}><div className="tiktok-content col">
        {part ? <PartDetail key={part.number} part={part} folderId={folderId} agentId={agentId} project={project}
          current={part.number === last?.number} pipeline={pipeline} busy={busy} run={run} />
          : last ? <Gallery project={project} folderId={folderId} agentId={agentId} busy={busy} pipeline={pipeline} run={run} />
            : <FirstPart project={project} folderId={folderId} agentId={agentId} busy={busy} pipeline={pipeline} run={run} />}
      </div></div>}
  </section>
}

interface ProjectProps {
  project: TikTokProject
  folderId: string
  agentId: string
  pipeline: PipelineState
  busy: boolean
  run: Run
}

function FirstPart({ project, folderId, agentId, pipeline, busy, run }: ProjectProps): React.JSX.Element {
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
        ['KI-Modelle', `${modelDisplayName(project.storyModel)} · ${modelDisplayName(project.videoModel)}`]
      ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <h2>Der erste Part</h2>
    {pipeline.running ? <Working state={pipeline} label="Piko denkt sich Anfänge aus" cancel={() => void run(() => invoke('video.tiktok.cancel', folderId))} />
      : <fieldset disabled={busy} className="col tiktok-fields">
        <div className="row tiktok-wrap">
          <ChoiceCard icon="sparkles" title="Piko macht den Anfang" detail="Drei Anfänge zur Auswahl"
            selected={mode === 'piko'} onClick={() => setMode('piko')} />
          <ChoiceCard icon="pencil" title="Ich gebe den Anfang vor" detail="Deine Idee geht direkt ins Skript"
            selected={mode === 'own'} onClick={() => setMode('own')} />
        </div>
        {mode === 'own' && <TextArea label={project.scriptMode === 'own' ? 'Dein Skript oder deine Idee' : 'Was passiert im ersten Part?'}
          rows={4} value={idea} onChange={(e) => setIdea(e.target.value)} />}
        <AntialgorithmToggle on={project.antialgorithm} onChange={(antialgorithm) => void run(
          () => invoke('video.tiktok.save', folderId, { ...project, antialgorithm }))} />
        {pipeline.beginningsProblem && <p role="alert">{pipeline.beginningsProblem}</p>}
        {mode === 'piko' && project.beginnings.map((beginning, index) => <ChoiceCard key={beginning} icon="book-open"
          title={`Anfang ${index + 1}`} detail={beginning} selected={chosen === beginning} onClick={() => setChosen(beginning)} />)}
        <div className="row tiktok-wrap">
          <Button kind={project.beginnings.length && mode === 'piko' ? 'default' : 'primary'}
            disabled={mode === 'own' && !idea.trim()} onClick={start}>
            {mode === 'own' ? 'Ersten Part erstellen lassen' : project.beginnings.length ? 'Neue Vorschläge' : 'Drei Anfänge vorschlagen lassen'}
          </Button>
          {mode === 'piko' && project.beginnings.length > 0 && <Button kind="primary" disabled={!project.beginnings.includes(chosen)}
            onClick={() => void run(() => invoke('video.tiktok.startFirstPart', agentId, chosen))}>Mit diesem Anfang starten</Button>}
        </div>
      </fieldset>}
  </>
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

function PartDetail({ part, current, ...props }: ProjectProps & { part: TikTokPart; current: boolean }): React.JSX.Element {
  const { agentId, folderId, pipeline, busy, run, project } = props
  const { files, problem } = usePartFiles(folderId, part)
  const [feedback, setFeedback] = useState<string | null>(null)
  const videoUrl = useFileURL(part.stage === 'done' ? files?.video : null)
  useEffect(() => { setFeedback(null) }, [part.stage])

  if (isWork(part)) return <>
    <h2>Part {part.number}</h2>
    {part.idea && <p className="secondary">{part.idea}</p>}
    {pipeline.running && current ? <Working state={pipeline} label={stageLabel[part.stage]}
      cancel={() => void run(() => invoke('video.tiktok.cancel', folderId))} /> : <div className="col card tiktok-card">
      <strong>{part.problem ? 'Das hat nicht geklappt' : 'Dieser Schritt wurde unterbrochen'}</strong>
      {part.problem && <p role="alert">{part.problem}</p>}
      {current && <Button kind="primary" disabled={busy} onClick={() => void run(() => invoke('video.tiktok.retry', agentId))}>Noch mal versuchen</Button>}
    </div>}
  </>
  if (!files) return <p role={problem ? 'alert' : 'status'}>{problem || 'Dateien laden …'}</p>

  const script = parseScript(files.script)
  const review = current && !pipeline.running && (part.stage === 'script' || part.stage === 'voice')
  const canApprove = part.stage === 'script' ? !!files.script.trim() : files.recordings.length > 0
  return <>
    <h2>{script.title || `Part ${part.number}`}</h2>
    <div className="row tiktok-wrap"><Chip>{formatLabel(project.format)}</Chip><Chip>{stageLabel[part.stage]}</Chip></div>
    {part.stage === 'script' && <>
      {script.voiceStyle && <p className="secondary">{script.voiceStyle}</p>}
      {script.scenes.map((scene) => <article className="card col tiktok-card" key={scene.number}>
        <strong>{scene.number}. {scene.title}</strong>
        {scene.picture && <p className="secondary">{scene.picture}</p>}
        <NarrationText text={scene.narration} />
      </article>)}
      {!script.scenes.length && <p className="tiktok-script">{files.script || 'Die Skriptdatei fehlt.'}</p>}
    </>}
    {part.stage === 'voice' && (files.recordings.length ? files.recordings.map(({ path }) => <VoiceNoteCard key={path} path={path} />)
      : <p role="status">Die Aufnahmedateien fehlen.</p>)}
    {part.stage === 'done' && (videoUrl ? <video key={videoUrl} className="tiktok-video" src={videoUrl} controls preload="metadata" />
      : <p role="status">Die Videodatei wurde nicht gefunden.</p>)}
    <div className="row tiktok-wrap">
      <Button icon="folder-open" onClick={() => void run(() => invoke('app.revealPath',
        (part.stage === 'done' ? files.video : part.stage === 'script' && files.script ? files.scriptPath : null) ?? files.partDir))}>Im Finder zeigen</Button>
      {review && feedback === null && <>
        <Button disabled={busy} onClick={() => setFeedback('')}>Ändern …</Button>
        <Button disabled={busy || !canApprove} kind="primary" onClick={() => void run(() => invoke('video.tiktok.approve', agentId))}>
          {part.stage === 'script' ? 'Passt so – Stimme aufnehmen' : 'Passt so – Video erstellen'}
        </Button>
      </>}
    </div>
    {review && feedback !== null && <div className="col">
      <TextArea label={part.stage === 'script' ? 'Was soll am Skript anders werden?' : 'Was soll an der Aufnahme anders werden?'}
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

function Working({ state, label, cancel }: { state: PipelineState; label: string; cancel: () => void }): React.JSX.Element {
  useTick()
  return <div className="card col tiktok-card">
    <div className="row"><Icon name="loader" className="tiktok-spinner" /><strong>{label}</strong><span className="grow" />
      <span className="muted">{elapsed(state.startedAt)}</span></div>
    {state.step && <span className="secondary">{state.step}</span>}
    <Button onClick={cancel}>Abbrechen</Button>
  </div>
}

function Gallery({ project, folderId, agentId, pipeline, busy, run }: ProjectProps): React.JSX.Element {
  const [adding, setAdding] = useState(false)
  const [kind, setKind] = useState<PartKind>('sequel')
  const [idea, setIdea] = useState('')
  const last = project.parts.at(-1)
  const number = Math.max(0, ...project.parts.map((part) => part.number)) + 1
  const canAdd = !pipeline.running && last?.stage === 'done'
  return <>
    <h2>Alle Videos</h2>
    <div className="tiktok-grid">
      {project.parts.map((part) => <PartTile key={part.number} part={part} folderId={folderId} onClick={() => openPart(agentId, part.number)} />)}
      {canAdd && <button className="card tiktok-tile tiktok-next" disabled={busy} onClick={() => { setKind('sequel'); setIdea(''); setAdding(true) }}>
        <Icon name="plus" size={26} /> Part {number} erstellen
      </button>}
    </div>
    {adding && <Modal onClose={() => { if (!busy) setAdding(false) }}>
      <div className="col tiktok-content">
        <h2>Part {number} erstellen</h2>
        <fieldset className="col tiktok-fields" disabled={busy}>
          <Segmented value={kind} options={ [['sequel', 'Fortsetzung'], ['fresh', 'Neue Idee von Piko'], ['own', 'Eigene Idee']] } onChange={setKind} />
          {kind === 'own' && <TextArea label="Was soll passieren?" rows={4} value={idea} onChange={(e) => setIdea(e.target.value)} />}
          <AntialgorithmToggle on={project.antialgorithm} onChange={(antialgorithm) => void run(
            () => invoke('video.tiktok.save', folderId, { ...project, antialgorithm }))} />
          <div className="row">
            <Button onClick={() => setAdding(false)}>Abbrechen</Button>
            <Button kind="primary" disabled={!canAdd || (kind === 'own' && !idea.trim())} onClick={() => void run(async () => {
              const next = await invoke('video.tiktok.startNextPart', agentId, kind, idea.trim())
              if (next === null) throw new Error('Der nächste Part kann gerade nicht gestartet werden.')
              setAdding(false)
              openPart(agentId, next)
            })}>Part erstellen lassen</Button>
          </div>
        </fieldset>
      </div>
    </Modal>}
  </>
}

function PartTile({ part, folderId, onClick }: { part: TikTokPart; folderId: string; onClick: () => void }): React.JSX.Element {
  const { files } = usePartFiles(folderId, part)
  const thumbnail = useThumbnail(part.stage === 'done' ? files?.video : null, 360)
  const title = files?.script ? parseScript(files.script).title : ''
  return <button className="card tiktok-tile" onClick={onClick}>
    <div className="tiktok-tile-image">{thumbnail ? <img src={thumbnail} alt="" /> : <Icon name={part.stage === 'done' ? 'film' : 'clapperboard'} size={28} />}</div>
    <div className="col tiktok-tile-label"><strong>Part {part.number}{title ? ` · ${title}` : ''}</strong>
      <span className="muted">{stageLabel[part.stage]}</span></div>
  </button>
}
