import { useEffect, useState } from 'react'
import { Button, Field, Select, TextArea } from '@/components/ui'
import { invoke } from '@/lib/api'
import { formatBytes, useCatalog, useLibrary } from '../voice/hooks'
import { ALL_TIKTOK_MODELS, LENGTH_CUSTOM, TIKTOK_LANGUAGES, TIKTOK_REFERENCES, VIDEO_LENGTHS, VIDEO_STYLES,
  findLanguage, findStyle, flag, languageCode, modelDisplayName, readiness, recommendedStory, recommendedVideo,
  videoReadiness, type AIAccess, type TikTokProject } from '@shared/api/video'
import { Segmented, useFileURL } from './bits'

const steps = ['Thema', 'Sprache', 'Stimme', 'Skripte', 'Video-Stil', 'Länge', 'KI-Modelle']
const noAccess: AIAccess = { claudeCode: false, codex: false, codexInstalled: false, anthropicKey: false, openaiKey: false }

export function TikTokSetup({ initial, leadId, folderId, onClose, run, busy }: {
  initial: TikTokProject; leadId: string; folderId: string; onClose: () => void
  run: (work: () => Promise<void>) => Promise<void>; busy: boolean
}): React.JSX.Element {
  const [draft, setDraft] = useState(initial)
  const [originalReferences] = useState(initial.referenceImages)
  const [step, setStep] = useState(initial.setupComplete ? 0 : Math.max(0, Math.min(steps.length - 1, initial.setupStep)))
  const [pending, setPending] = useState<string[]>([])
  const [access, setAccess] = useState(noAccess)
  const [previewPath, setPreviewPath] = useState<string | null>(null)
  const [root, setRoot] = useState('')
  const preview = useFileURL(previewPath)
  const catalog = useCatalog()
  const library = useLibrary()
  const lang = languageCode(findLanguage(draft.language))
  const voices = (catalog?.local ?? []).filter((model) => model.languages.includes(lang))
  const selectedVoice = voices.some((model) => model.voices.some((voice) => voice.id === draft.voice))
  const patch = (change: Partial<TikTokProject>): void => setDraft((current) => ({ ...current, ...change }))

  useEffect(() => { void invoke('video.tiktok.access').then(setAccess).catch(() => undefined) }, [])
  useEffect(() => { void invoke('video.tiktok.root', folderId).then(setRoot).catch(() => undefined) }, [folderId])
  useEffect(() => {
    let current = true
    setPreviewPath(null)
    const style = findStyle(draft.stylePreset)
    if (style) void invoke('video.tiktok.stylePreview', style.preview).then((path) => {
      if (current) setPreviewPath(path)
    }).catch(() => undefined)
    return () => { current = false }
  }, [draft.stylePreset])

  const story = recommendedStory(draft, access)
  const video = recommendedVideo(draft, access)
  const errors = [
    draft.topic.trim() ? '' : 'Beschreib kurz dein Thema.',
    '',
    draft.voice && (!catalog || selectedVoice) ? '' : 'Wähl eine Stimme für die Projektsprache.',
    '',
    draft.styleKind === 'preset' ? (findStyle(draft.stylePreset) ? '' : 'Wähl einen Stil.')
      : (draft.referenceImages.length + pending.length ? '' : 'Füge mindestens ein Referenzbild hinzu.'),
    draft.lengthMode === 'exact' && !(draft.lengthSeconds >= 5 && draft.lengthSeconds <= 600) ? 'Gib eine Länge zwischen 5 und 600 Sekunden ein.'
      : (draft.lengthMode === 'range' && draft.lengthRange === LENGTH_CUSTOM &&
        !(draft.lengthMinSeconds > 0 && draft.lengthMaxSeconds > draft.lengthMinSeconds && draft.lengthMaxSeconds <= 600)
        ? '„Bis“ muss größer als „Von“ und höchstens 600 Sekunden sein.' : ''),
    draft.storyModel && draft.videoModel ? '' : 'Wähl ein Modell für Skripte und Videos.'
  ]

  function go(target: number): void {
    const blocked = errors.slice(0, target).findIndex(Boolean)
    const next = target > step && blocked !== -1 ? blocked : target
    setStep(next)
    if (initial.setupComplete) return
    const saved = { ...draft, setupStep: next }
    setDraft(saved)
    void run(() => invoke('video.tiktok.save', folderId, saved))
  }

  async function finish(): Promise<void> {
    const blocked = errors.findIndex(Boolean)
    if (blocked !== -1) { setStep(blocked); return }
    await run(async () => {
      const references = [...draft.referenceImages]
      if (draft.styleKind === 'custom') {
        for (const path of pending) {
          references.push(await invoke('video.tiktok.addReference', folderId, path))
          patch({ referenceImages: [...references] })
          setPending((files) => files.filter((file) => file !== path))
        }
      }
      const removed = originalReferences.filter((path) => !references.includes(path))
      await invoke('video.tiktok.complete', leadId, { ...draft, referenceImages: references, topic: draft.topic.trim() }, removed)
      onClose()
    })
  }

  return <>
    <nav className="tiktok-steps" aria-label="Projekteinrichtung">
      {steps.map((title, index) => <Button key={title} small kind={step === index ? 'accent' : 'ghost'}
        disabled={busy} aria-current={step === index ? 'step' : undefined} onClick={() => go(index)}>{title}</Button>)}
    </nav>
    <div className="tiktok-scroll" key={step}>
      <div className="tiktok-content col">
        <h2>{steps[step]}</h2>
        <fieldset disabled={busy} className="col tiktok-fields">
          {step === 0 && <TextArea label="Worum geht es in deiner Serie?" rows={5} value={draft.topic} onChange={(e) => patch({ topic: e.target.value })} />}
          {step === 1 && <Select label="Sprache der Videos" value={draft.language}
            options={TIKTOK_LANGUAGES.map((item) => ({ value: item.id, label: `${flag(item)} ${item.language} · ${item.country}` }))}
            onChange={(language) => patch({ language, voice: languageCode(findLanguage(language)) === lang ? draft.voice : '' })} />}
          {step === 2 && <>
            {!voices.length && <p className="muted">Für diese Sprache steht in Electron derzeit keine lokale Stimme bereit.</p>}
            {draft.voice && catalog && !selectedVoice && <p className="muted">Die bisherige Stimme „{draft.voice}“ ist hier nicht verfügbar.</p>}
            {voices.map((model) => {
              const downloaded = library.downloading[model.id]
              const choice = model.voices.find((voice) => voice.id === draft.voice)
              return <div key={model.id} className="card col tiktok-card">
                <strong>{model.name}</strong>
                <span className="muted">{model.blurb} · {formatBytes(model.bytes)}</span>
                {model.installed ? <div className="row tiktok-wrap">
                  <Select label="Stimme" value={choice?.id ?? ''} options={[{ value: '', label: 'Stimme wählen' },
                    ...model.voices.map((voice) => ({ value: voice.id, label: voice.name }))]} onChange={(voice) => patch({ voice })} />
                  {choice && <Button icon={library.previewing === choice.id ? 'square' : 'play'} onClick={() => void run(
                    () => invoke('voice.preview', choice.id, lang, ''))}>{library.previewing === choice.id ? 'Stoppen' : 'Probe hören'}</Button>}
                </div> : downloaded !== undefined ? <div className="row">
                  <progress aria-label={model.name} value={downloaded} max={model.bytes} />
                  <Button onClick={() => void run(() => invoke('voice.library.cancel', model.id))}>Abbrechen</Button>
                </div> : <Button icon="download" onClick={() => void run(() => invoke('voice.library.download', model.id))}>Herunterladen</Button>}
              </div>
            })}
            {library.problem && <p role="alert">{library.problem}</p>}
          </>}
          {step === 3 && <Select label="Wer schreibt das Skript?" value={draft.scriptMode}
            options={[{ value: 'assistant', label: 'Piko schreibt die Skripte' }, { value: 'own', label: 'Ich schreibe meine Skripte selbst' }]}
            onChange={(scriptMode) => patch({ scriptMode })} />}
          {step === 4 && <>
            <Segmented value={draft.styleKind} options={ [['preset', 'Vorlage'], ['custom', 'Eigener Stil']] } onChange={(styleKind) => patch({ styleKind })} />
            {draft.styleKind === 'preset' ? <>
              <Select label="Vorlage" value={draft.stylePreset} options={[{ value: '', label: 'Stil wählen' },
                ...VIDEO_STYLES.map((style) => ({ value: style.id, label: style.name }))]} onChange={(stylePreset) => patch({ stylePreset })} />
              {findStyle(draft.stylePreset)?.blurb && <p className="muted">{findStyle(draft.stylePreset)?.blurb}</p>}
              {preview && <img className="tiktok-style-preview" src={preview} alt="Vorschau des gewählten Video-Stils" />}
            </> : <>
              <Field label="Name des Stils" value={draft.customStyleName} onChange={(e) => patch({ customStyleName: e.target.value })} />
              <TextArea label="Was zeichnet den Stil aus?" rows={3} value={draft.customStyleNotes} onChange={(e) => patch({ customStyleNotes: e.target.value })} />
              <Button icon="image-plus" onClick={() => void run(async () => {
                const files = await invoke('app.pickFiles', { title: 'Stil-Referenzen wählen', multiple: true, extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] })
                setPending((current) => [...new Set([...current, ...files])])
              })}>Referenzbilder hinzufügen</Button>
              <div className="tiktok-grid">
                {draft.referenceImages.map((path) => <Reference key={path} path={root && `${root}/${path}`}
                  name={path.replace(`${TIKTOK_REFERENCES}/`, '')} remove={() => patch({ referenceImages: draft.referenceImages.filter((item) => item !== path) })} />)}
                {pending.map((path) => <Reference key={path} path={path} name={path.split(/[/\\]/).pop() ?? path}
                  remove={() => setPending((files) => files.filter((item) => item !== path))} />)}
              </div>
            </>}
            <Select label="Format" value={draft.format} options={[{ value: '9:16', label: '9:16 Hochformat' }, { value: '16:9', label: '16:9 Querformat' }]}
              onChange={(format) => patch({ format })} />
          </>}
          {step === 5 && <>
            <Segmented value={draft.lengthMode} options={ [['range', 'Spanne'], ['exact', 'Feste Länge']] } onChange={(lengthMode) => patch({ lengthMode })} />
            {draft.lengthMode === 'exact' ? <Field label="Länge in Sekunden" type="number" min={5} max={600} value={draft.lengthSeconds || ''}
              onChange={(e) => patch({ lengthSeconds: Number(e.target.value) })} /> : <>
              <Select label="Längenspanne" value={draft.lengthRange} options={[...VIDEO_LENGTHS.map((item) => ({ value: item.id, label: item.label })),
                { value: LENGTH_CUSTOM, label: 'Eigene Spanne' }]} onChange={(lengthRange) => patch({ lengthRange })} />
              {draft.lengthRange === LENGTH_CUSTOM && <div className="row">
                <Field label="Von (Sekunden)" type="number" min={1} max={599} value={draft.lengthMinSeconds || ''} onChange={(e) => patch({ lengthMinSeconds: Number(e.target.value) })} />
                <Field label="Bis (Sekunden)" type="number" min={2} max={600} value={draft.lengthMaxSeconds || ''} onChange={(e) => patch({ lengthMaxSeconds: Number(e.target.value) })} />
              </div>}
            </>}
          </>}
          {step === 6 && <>
            <ModelChoice label="Skript-Modell" value={draft.storyModel} recommendation={story}
              warning={draft.storyModel ? readiness(draft.storyModel, access) : null} onChange={(storyModel) => patch({ storyModel })} />
            <ModelChoice label="Video-Modell" value={draft.videoModel} recommendation={video}
              warning={draft.videoModel ? videoReadiness(draft.videoModel, access) : null} onChange={(videoModel) => patch({ videoModel })} />
          </>}
        </fieldset>
      </div>
    </div>
    <footer className="row tiktok-footer tiktok-wrap">
      {initial.setupComplete && <Button kind="ghost" disabled={busy} onClick={onClose}>Abbrechen</Button>}
      <span className="grow muted" role="status">{errors[step]}</span>
      <Button disabled={!step || busy} onClick={() => go(step - 1)}>Zurück</Button>
      {step < steps.length - 1
        ? <Button kind="primary" disabled={!!errors[step] || busy} onClick={() => go(step + 1)}>Weiter</Button>
        : <Button kind="primary" disabled={busy || !!errors[step]} onClick={() => void finish()}>{initial.setupComplete ? 'Sichern' : 'Fertig'}</Button>}
    </footer>
  </>
}

function ModelChoice({ label, value, recommendation, warning, onChange }: {
  label: string; value: string; recommendation: { modelID: string; reason: string }; warning: string | null; onChange: (value: string) => void
}): React.JSX.Element {
  const options = ALL_TIKTOK_MODELS.map((model) => ({ value: model.id, label: modelDisplayName(model.id) }))
  if (value && !options.some((option) => option.value === value)) options.unshift({ value, label: modelDisplayName(value) })
  return <div className="card col tiktok-card">
    <Select label={label} value={value} options={[{ value: '', label: 'Modell wählen' }, ...options]} onChange={onChange} />
    {warning && <span className="muted">{warning}</span>}
    <div className="row tiktok-wrap">
      <span className="grow muted">{recommendation.reason}</span>
      <Button small onClick={() => onChange(recommendation.modelID)}>Übernehmen</Button>
    </div>
  </div>
}

function Reference({ path, name, remove }: { path: string; name: string; remove: () => void }): React.JSX.Element {
  const url = useFileURL(path)
  return <div className="card col tiktok-card">
    {url && <img className="tiktok-reference" src={url} alt={name} />}
    <span className="ellipsis" title={name}>{name}</span>
    <Button small kind="ghost" onClick={remove}>Entfernen</Button>
  </div>
}
