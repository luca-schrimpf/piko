import { useEffect, useRef, useState } from 'react'
import { Button, Field, Select } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { invoke } from '@/lib/api'
import { fmtNumber, STUDIO_FORMATS, STUDIO_MAX_PICTURES, STUDIO_MODELS, STUDIO_MODES, studioCredits,
  type StudioMode, type StudioOrder } from '@shared/api/video'
import { Segmented, useFileURL, useThumbnail } from './bits'
import './studio.css'

export interface StudioPrefill { path: string; mode: 'reference' | 'extend' }
interface Picture { id: string; path: string; label: string }
const videoExt = /\.(mp4|mov|m4v)$/i
const imageExt = /\.(png|jpe?g|webp|gif|bmp)$/i
const filename = (path: string): string => path.split(/[/\\]/).pop() ?? path

export function VideoStudioPanel({ agentId, note, disabled, hidden, prefill, onPrefill, onReferences, onMention, chatVideos, onGenerate }: {
  agentId: string; note: string; disabled: boolean; hidden: boolean
  prefill: StudioPrefill | null; onPrefill: () => void
  onReferences: (names: string[]) => void; onMention: (name: string) => void; chatVideos: string[]
  onGenerate: (order: StudioOrder) => Promise<void>
}): React.JSX.Element {
  const [mode, setMode] = useState<StudioMode>('reference')
  const [expanded, setExpanded] = useState(true)
  const [modelIDs, setModelIDs] = useState<Partial<Record<StudioMode, string>>>({})
  const [video, setVideo] = useState<string | null>(null)
  const [duration, setDuration] = useState<number | null>(null)
  const [pictures, setPictures] = useState<Picture[]>([])
  const [seconds, setSeconds] = useState(5)
  const [referenceSeconds, setReferenceSeconds] = useState<number | null>(null)
  const [format, setFormat] = useState('9:16')
  const [problem, setProblem] = useState('')
  const [activity, setActivity] = useState('')
  const [recent, setRecent] = useState<string[] | null>(null)
  const active = useRef(false)
  const models = STUDIO_MODELS[mode]
  const model = models.find((item) => item.id === modelIDs[mode]) ?? models[0]
  const selectedSeconds = model.durations.includes(seconds) ? seconds : model.durations[0]
  const lengths = mode === 'reference' && model.usesPeople
    ? model.durations.filter((value) => duration !== null && value < duration - 0.5)
    : model.durations
  const referenceLength = referenceSeconds !== null && lengths.includes(referenceSeconds) ? referenceSeconds : null
  const length = mode === 'reference' ? referenceLength : selectedSeconds
  const pricedSeconds = mode === 'reference' ? referenceLength ?? duration : length
  const credits = pricedSeconds === null ? null : studioCredits(model, pricedSeconds)
  const videoName = mode === 'extend' ? 'Video zum Verlängern' : 'Referenzvideo'
  const pictureType = model.usesPeople ? 'Person' : 'Bild'
  const locked = disabled || !!activity
  const hasNote = !!note.trim()
  const missing = mode === 'create' ? (hasNote ? '' : 'Beschreib im Chat-Eingabefeld, was im Video passieren soll.')
    : !video ? (mode === 'extend' ? 'Wähl das Video, das länger werden soll.' : 'Wähl ein Referenzvideo.')
      : mode === 'reference' && model.usesPeople && !pictures.length ? 'Füge mindestens ein Foto einer Person hinzu.'
        : mode === 'reference' && !model.usesPeople && !hasNote ? 'Beschreib im Chat-Eingabefeld, was sich ändern soll.' : ''

  useEffect(() => {
    let current = true
    if (video) void invoke('video.duration', video).then((value) => { if (current) setDuration(value) }).catch(() => undefined)
    return () => { current = false }
  }, [video])

  useEffect(() => {
    if (!prefill || locked) return
    setExpanded(true)
    setMode(prefill.mode)
    useVideo(prefill.path)
    onPrefill()
  }, [prefill, locked, onPrefill])

  useEffect(() => {
    const names = pictures.map((_, index) => `${pictureType} ${index + 1}`)
    if (mode !== 'create' && video) names.unshift('Video')
    onReferences(names)
  }, [mode, pictureType, pictures, video, onReferences])

  function useVideo(path: string | null): void {
    setProblem('')
    setDuration(null)
    setReferenceSeconds(null)
    setVideo(path)
  }

  async function perform(label: string, work: () => Promise<void>): Promise<void> {
    if (disabled || active.current) return
    active.current = true
    setActivity(label)
    setProblem('')
    try { await work() }
    catch (error) { setProblem(error instanceof Error ? error.message : String(error)) }
    finally { active.current = false; setActivity('') }
  }

  async function add(paths: string[], wantsVideo: boolean): Promise<void> {
    let count = pictures.length
    const skipped: string[] = []
    for (const path of paths) {
      if (videoExt.test(path)) {
        const stored = await invoke('video.studio.store', agentId, path)
        useVideo(stored)
        if (mode === 'create') setMode('reference')
      } else if (imageExt.test(path) && !wantsVideo && count < STUDIO_MAX_PICTURES) {
        const stored = await invoke('video.studio.store', agentId, path)
        const picture = { id: crypto.randomUUID(), path: stored, label: '' }
        setPictures((current) => [...current, picture])
        count++
      } else skipped.push(filename(path))
    }
    if (skipped.length) setProblem(`Übersprungen: ${skipped.join(', ')}. Das Studio nimmt MP4, MOV und bis zu ${STUDIO_MAX_PICTURES} Bilder an.`)
  }

  function pick(wantsVideo: boolean): void {
    void perform('Dateien übernehmen …', async () => {
      const paths = await invoke('app.pickFiles', {
        title: wantsVideo ? videoName : 'Referenzbilder wählen', multiple: !wantsVideo,
        extensions: wantsVideo ? ['mp4', 'mov', 'm4v'] : ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']
      })
      await add(paths, wantsVideo)
    })
  }

  function listVideos(): void {
    void perform('Videos suchen …', async () => {
      const stored = await invoke('video.studio.recentVideos', agentId)
      setRecent([...new Set([...chatVideos.filter((path) => videoExt.test(path)), ...stored])])
    })
  }

  function drop(event: React.DragEvent, wantsVideo: boolean): void {
    event.preventDefault()
    event.stopPropagation()
    if (locked) return
    const paths = [...event.dataTransfer.files].map((file) => window.piko.pathForFile(file)).filter(Boolean)
    void perform('Dateien übernehmen …', () => add(paths, wantsVideo))
  }

  function generate(): void {
    if (missing || locked) return
    const trim = mode === 'reference' && model.usesPeople && referenceLength !== null
    void perform(trim ? 'Kürzt Video …' : 'Sendet Auftrag …', async () => {
      let source = mode === 'create' ? null : video
      if (source && trim) source = await invoke('video.studio.trim', source, referenceLength)
      const relative = (path: string): Promise<string> => invoke('video.studio.relative', agentId, path)
      const order: StudioOrder = {
        mode, modelID: model.id, modelName: model.name, video: source ? await relative(source) : null,
        people: await Promise.all(pictures.map(async (picture) => ({ path: await relative(picture.path), label: picture.label.trim() }))),
        seconds: length, format: mode === 'create' ? format : null, credits, note: note.trim()
      }
      await onGenerate(order)
      useVideo(null)
      setPictures([])
      setRecent(null)
    })
  }

  const dragOver = (event: React.DragEvent): void => {
    if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.stopPropagation() }
  }
  return <section aria-label="Video-Studio" className="card studio-panel" hidden={hidden} onDragOver={dragOver} onDrop={(e) => drop(e, false)}>
    <div className="row studio-wrap">
      <Icon name="film" color="var(--accent)" /><strong className="grow">Video-Studio</strong>
      {expanded && <fieldset className="studio-fields" disabled={locked}>
        <Segmented value={mode} options={STUDIO_MODES.map(({ id, label }) => [id, label])} onChange={(value) => {
          setMode(value); setReferenceSeconds(null); setRecent(null); setProblem('')
        }} />
      </fieldset>}
      <Button kind="ghost" small icon={expanded ? 'chevron-up' : 'chevron-down'} aria-expanded={expanded}
        aria-label={expanded ? 'Video-Studio einklappen' : 'Video-Studio ausklappen'} onClick={() => setExpanded(!expanded)} />
    </div>
    {expanded && <fieldset className="studio-fields col" disabled={locked}>
      <div className="row studio-slots">
        {mode !== 'create' && <div className="studio-slot col" onDragOver={dragOver} onDrop={(e) => drop(e, true)}>
          <div className="row"><strong className="grow">{videoName}</strong>{video && <Button kind="ghost" small icon="x" aria-label="Video entfernen" onClick={() => useVideo(null)} />}</div>
          {video ? <StudioMedia path={video} video onMention={() => onMention('Video')} name="@Video" /> : <Button icon="file-video" onClick={() => pick(true)}>Video wählen</Button>}
          {video && <Button small kind="ghost" onClick={() => pick(true)}>Video wechseln</Button>}
          <Button small kind="ghost" onClick={listVideos}>Vorhandene Videos</Button>
          {duration !== null && <span className="muted">{fmtNumber(duration)} s</span>}
        </div>}
        {pictures.map((picture, index) => <div key={picture.id} className="studio-slot col">
          <div className="row"><strong className="grow">{pictureType} {index + 1}</strong>
            <Button kind="ghost" small icon="x" aria-label={`${pictureType} ${index + 1} entfernen`}
              onClick={() => setPictures((current) => current.filter((item) => item.id !== picture.id))} /></div>
          <StudioMedia path={picture.path} name={`@${pictureType} ${index + 1}`} onMention={() => onMention(`${pictureType} ${index + 1}`)} />
          {model.usesPeople && <Field aria-label={`Beschreibung für Person ${index + 1}`} placeholder="z. B. Person links" value={picture.label}
            onChange={(e) => setPictures((current) => current.map((item) => item.id === picture.id ? { ...item, label: e.target.value } : item))} />}
        </div>)}
        {pictures.length < STUDIO_MAX_PICTURES && <Button kind="ghost" icon={model.usesPeople ? 'user-plus' : 'image-plus'} onClick={() => pick(false)}>
          {model.usesPeople ? 'Foto hinzufügen' : 'Bild hinzufügen'}
        </Button>}
      </div>
      {recent && <div className="row studio-wrap">
        {recent.length ? <Select label="Vorhandenes Video verwenden" value="" options={[
          { value: '', label: 'Video wählen …' }, ...recent.map((path) => ({ value: path, label: filename(path) }))
        ]} onChange={(path) => { if (path) { useVideo(path); setRecent(null) } }} /> : <span className="muted">Keine Videos vorhanden.</span>}
        <Button small kind="ghost" onClick={() => setRecent(null)}>Schließen</Button>
      </div>}
      <div className="row studio-wrap studio-controls">
        <Select label="Modell" value={model.id} options={models.map((item) => ({ value: item.id, label: item.name }))}
          onChange={(id) => { setModelIDs({ ...modelIDs, [mode]: id }); setReferenceSeconds(null) }} />
        <Select label={mode === 'extend' ? 'Verlängern um' : 'Länge'} value={length === null ? '' : String(length)}
          options={[...(mode === 'reference' ? [{ value: '', label: 'Wie das Video' }] : []),
            ...lengths.map((value) => ({ value: String(value), label: `${value} s` }))]}
          onChange={(value) => mode === 'reference' ? setReferenceSeconds(value ? Number(value) : null) : setSeconds(Number(value))} />
        {mode === 'create' && <Select label="Format" value={format} options={STUDIO_FORMATS.map((value) => ({ value, label: value }))} onChange={setFormat} />}
        <div className="col grow studio-price">
          <span>{credits === null ? 'Preis nach Schätzung' : `≈ ${fmtNumber(credits)} Credits`}</span>
          <span className="muted">{model.freeRuns ? 'Gratis-Läufe möglich' : model.resolution}</span>
        </div>
        <Button kind="accent" icon="sparkles" disabled={!!missing || locked} onClick={generate}>{activity || 'Generieren'}</Button>
      </div>
      <span className="muted">{model.blurb}</span>
      {problem ? <span role="alert" style={{ color: 'var(--error)' }}>{problem}</span>
        : <span className="muted" role="status">{missing || 'Piko prüft den Preis vor der Generierung.'}</span>}
    </fieldset>}
  </section>
}

export function StudioMedia({ path, name, video, onMention }: { path?: string | null; name: string; video?: boolean; onMention?: () => void }): React.JSX.Element {
  const thumb = useThumbnail(video ? path : null, 200)
  const image = useFileURL(video ? null : path)
  const src = video ? thumb : image
  const contents = <>{src ? <img src={src} alt="" /> : <Icon name={video ? 'film' : 'image'} />}
    <span>{name}</span></>
  return onMention ? <button className="studio-media" type="button" title={path ? filename(path) : undefined}
    aria-label={`${name} in die Beschreibung einfügen`} onClick={onMention}>{contents}</button>
    : <div className="studio-media" title={path ? filename(path) : undefined}>{contents}</div>
}
