import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button, Toggle } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { invoke } from '@/lib/api'
import { ElevenVoices } from '../voice/ElevenVoices'
import { formatBytes, useCatalog, useLibrary } from '../voice/hooks'
import {
  BLENDER_URL, CLAUDE_API_MODELS, CLAUDE_SUBSCRIPTION_MODELS, CODEX_MODELS, companyOf, newestOnly, LENGTH_CUSTOM, MUSIC_VOLUMES, STOCK_KEYS, OPENAI_MODELS, STYLE_SOURCES, TIKTOK_FIRST_REFERENCE_LIMIT,
  CAPTION_STYLES, captionText, characterImages, TIKTOK_LANGUAGES, VIDEO_LENGTHS, VIDEO_STYLES, findLanguage, findStyle, flag, formatSeconds, languageCode, lengthText,
  modelDisplayName, providerOf, readiness, recommendedStory, recommendedVideo, styleAspect, tiktokModel, usageLevel, usageText,
  videoReadiness, type AIAccess, type CaptionStyle, type Recommendation, type RenderKind, type StyleSource, type TikTokModel, type TikTokCharacter, type TikTokProject, type TikTokVoiceSelection, type VideoStyle
} from '@shared/api/video'
import { QWEN_REFERENCE_MODEL, elevenVoiceOf, type LocalModelInfo } from '@shared/api/voice'
import { ChoiceCard, Hint, Segmented, SelectCard, SelectionDot, useFileURL } from './bits'
import { RefineBox } from './Refine'

// TikTokSetupView.swift: the setup of a TikTok project in seven steps, shown instead of Regie's chat until it's done.
// Opened again from the project's settings it starts filled in, lets you jump to any step and saves only on "Sichern".

const STEPS = ['Thema', 'Sprache', 'Stimme', 'Skripte', 'Video-Stil', 'Länge', 'KI-Modelle']
const noAccess: AIAccess = { claudeCode: false, codex: false, chatgpt: false, codexInstalled: false, anthropicKey: false, openaiKey: false }
type Patch = (change: Partial<TikTokProject>) => void
type Access = 'subscription' | 'apiKey'
const accessOptions = (company: Company): [Access, string][] => [['subscription', company === 'claude' ? 'Claude-Abo' : 'ChatGPT-Abo'], ['apiKey', 'API-Schlüssel']]
type Company = 'claude' | 'openai'

export function TikTokSetup({ initial, leadId, folderId, onClose, run, busy }: {
  initial: TikTokProject; leadId: string; folderId: string; onClose: () => void
  run: (work: () => Promise<void>) => Promise<void>; busy: boolean
}): React.JSX.Element {
  const editing = initial.setupComplete
  const [draft, setDraft] = useState(initial)
  const [originalFiles] = useState([...initial.referenceImages, ...characterImages(initial), ...initial.musicTracks])
  const [step, setStep] = useState(editing ? 0 : Math.max(0, Math.min(STEPS.length - 1, initial.setupStep)))
  const [access, setAccess] = useState(noAccess)
  const catalog = useCatalog()
  const patch: Patch = (change) => setDraft((current) => ({ ...current, ...change }))

  useEffect(() => { void invoke('video.tiktok.access').then(setAccess).catch(() => undefined) }, [])

  const voiceKnown = !catalog || !!elevenVoiceOf(draft.voice) || catalog.local.some((model) => model.voices.some((voice) => voice.id === draft.voice))
  const errors = [
    draft.topic.trim() ? '' : 'Beschreib kurz dein Thema',
    '',
    draft.voice && voiceKnown ? '' : 'Wähl ein Sprachmodell',
    '',
    draft.styleKind === 'preset' ? (findStyle(draft.stylePreset) ? '' : 'Wähl einen Stil')
      : (draft.referenceImages.length ? '' : 'Mindestens ein Referenzbild'),
    draft.lengthMode === 'exact' ? (draft.lengthSeconds >= 5 && draft.lengthSeconds <= 600 ? '' : 'Zwischen 5 Sekunden und 10 Minuten')
      : draft.lengthRange !== LENGTH_CUSTOM ? ''
        : draft.lengthMinSeconds <= 0 ? 'Die Spanne braucht einen Anfang über 0'
          : draft.lengthMaxSeconds <= draft.lengthMinSeconds ? '„bis“ muss größer sein als „von“'
            : draft.lengthMaxSeconds > 600 ? 'Höchstens 10 Minuten' : '',
    !tiktokModel(draft.storyModel) ? 'Wähl ein Modell für die Skripte' : !tiktokModel(draft.videoModel) ? 'Wähl ein Modell für die Videos' : ''
  ]
  const firstBlocked = errors.findIndex(Boolean)

  function go(target: number): void {
    if (target === step) return
    // Forward only past filled-in steps.
    const blocked = target > step ? errors.slice(step, target).findIndex(Boolean) : -1
    const next = blocked === -1 ? target : step + blocked
    if (next === step) return
    setStep(next)
    if (editing) return
    const saved = { ...draft, setupStep: Math.max(draft.setupStep, next) }
    setDraft(saved)
    void run(() => invoke('video.tiktok.save', folderId, saved))
  }

  async function finish(): Promise<void> {
    if (firstBlocked !== -1) { setStep(firstBlocked); return }
    await run(async () => {
      const removed = originalFiles.filter((path) => !draft.referenceImages.includes(path) && !characterImages(draft).includes(path) && !draft.musicTracks.includes(path))
      await invoke('video.tiktok.complete', leadId, { ...draft, topic: draft.topic.trim() }, removed)
      onClose()
    })
  }

  const last = step === STEPS.length - 1
  return <>
    <div className="row tiktok-stepline">
      <span className="muted" style={{ fontSize: 12 }}>Schritt {step + 1} von {STEPS.length} · {STEPS[step]}</span>
      <span className="grow" />
      <nav className="tiktok-stepbar" aria-label="Schritte der Einrichtung">
        {STEPS.map((title, index) => {
          const reachable = editing || index <= draft.setupStep || index < step
          return <button key={title} title={title} aria-label={`Schritt ${index + 1}: ${title}`} aria-current={index === step ? 'step' : undefined}
            disabled={!reachable || index === step || busy} onClick={() => go(index)}>
            <span className={index === step ? 'now' : index < step || editing ? 'done' : ''} />
          </button>
        })}
      </nav>
    </div>
    <div className="tiktok-scroll" key={step}>
      <div className={`tiktok-step col${step === 4 ? ' wide' : ''}`}>
        {step === 0 && <TopicStep draft={draft} patch={patch} />}
        {step === 1 && <LanguageStep draft={draft} patch={patch} />}
        {step === 2 && <VoiceStep draft={draft} patch={patch} catalog={catalog?.local} folderId={folderId} />}
        {step === 3 && <ScriptStep draft={draft} patch={patch} />}
        {step === 4 && <StyleStep draft={draft} patch={patch} folderId={folderId} editing={editing} run={run} />}
        {step === 5 && <LengthStep draft={draft} patch={patch} />}
        {step === 6 && <AIStep draft={draft} patch={patch} access={access} />}
      </div>
    </div>
    <footer className="row tiktok-footer">
      {editing && <Button kind="ghost" disabled={busy} onClick={onClose}>Abbrechen</Button>}
      <span className="grow" />
      {errors[step] && <span className="muted ellipsis" style={{ fontSize: 12 }} role="status">{errors[step]}</span>}
      {step > 0 && <Button disabled={busy} onClick={() => go(step - 1)}>Zurück</Button>}
      {!last && <Button kind={editing ? 'default' : 'primary'} disabled={!!errors[step] || busy} onClick={() => go(step + 1)}>Weiter</Button>}
      {(last || editing) && <Button kind="primary" disabled={busy || firstBlocked !== -1} onClick={() => void finish()}>{editing ? 'Sichern' : 'Fertig'}</Button>}
    </footer>
  </>
}

// MARK: Step layout

function StepFrame({ title, subtitle, hint = 'Das kannst du später jederzeit in den Projekt-Einstellungen anpassen.', children }: {
  title: string; subtitle?: string; hint?: string | null; children?: ReactNode
}): React.JSX.Element {
  return <div className="col" style={{ gap: 20 }}>
    <div className="col" style={{ gap: 8 }}>
      <h2 className="tiktok-question">{title}</h2>
      {subtitle && <p className="secondary" style={{ fontSize: 14 }}>{subtitle}</p>}
      {hint && <Hint>{hint}</Hint>}
    </div>
    {children}
  </div>
}

// MARK: 1 · Topic

const TOPIC_SUGGESTIONS = ['Wissen & Fakten', 'Geschichte', 'Storytime', 'Comedy', 'Mystery & Gruselgeschichten', 'Motivation',
  'Tech & KI', 'Gaming', 'Finanzen', 'Psychologie', 'Natur & Tiere', 'Essen & Kochen', 'Fitness', 'Reisen']

function TopicStep({ draft, patch }: { draft: TikTokProject; patch: Patch }): React.JSX.Element {
  const add = (suggestion: string): void => {
    const current = draft.topic.trim()
    if (current.toLowerCase().includes(suggestion.toLowerCase())) return
    patch({ topic: current ? `${current}, ${suggestion}` : suggestion })
  }
  return <StepFrame title="Worum geht es in deinem TikTok-Account?"
    subtitle="Grob reicht: ein Themengebiet oder ein paar Stichworte. Regie richtet Ideen und Skripte danach aus.">
    <div className="col" style={{ gap: 14 }}>
      <textarea className="tiktok-bigfield" rows={3} autoFocus value={draft.topic} aria-label="Thema"
        placeholder="z. B. Kuriose Fakten aus der Geschichte, locker erzählt" onChange={(e) => patch({ topic: e.target.value })} />
      <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>Oder als Anfang:</span>
      <div className="tiktok-chips">
        {TOPIC_SUGGESTIONS.map((suggestion) => {
          const on = draft.topic.toLowerCase().includes(suggestion.toLowerCase())
          return <button key={suggestion} className={on ? 'on' : ''} onClick={() => add(suggestion)}>{suggestion}</button>
        })}
      </div>
      <RefineBox kind="topic" project={draft} text={draft.topic} onApply={(topic) => patch({ topic })} />
    </div>
  </StepFrame>
}

// MARK: 2 · Language

function LanguageStep({ draft, patch }: { draft: TikTokProject; patch: Patch }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const entry = findLanguage(draft.language)
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? TIKTOK_LANGUAGES.filter((l) => [l.country, l.language, l.id].some((t) => t.toLowerCase().includes(q))) : TIKTOK_LANGUAGES
  }, [search])
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent): void => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', key) }
  }, [open])
  useEffect(() => { if (open) box.current?.querySelector('[data-current="true"]')?.scrollIntoView({ block: 'center' }) }, [open])

  const pick = (id: string): void => {
    // Another language: the voice of the old one may not speak it.
    const sameCode = languageCode(findLanguage(id)) === languageCode(entry)
    patch({ language: id, ...(sameCode ? {} : { voice: '' }) })
    setOpen(false)
  }
  return <StepFrame title="In welcher Sprache sollen die Videos sein?"
    subtitle="Wähl das Land, für das du postest. Sprechertext, Untertitel und Stimme richten sich danach.">
    <div ref={box} style={{ position: 'relative', maxWidth: 460 }}>
      <button className="tiktok-language" aria-label={`Sprache: ${entry.language}, ${entry.country}`} onClick={() => { setSearch(''); setOpen(!open) }}>
        <span style={{ fontSize: 30 }}>{flag(entry)}</span>
        <span className="col grow" style={{ gap: 2, alignItems: 'flex-start' }}>
          <span style={{ fontSize: 16, fontWeight: 500 }}>{entry.country}</span>
          <span className="secondary" style={{ fontSize: 13 }}>{entry.language}</span>
        </span>
        <Icon name="chevrons-up-down" size={14} color="var(--muted)" />
      </button>
      {open && <div className="tiktok-popover col">
        <div className="row" style={{ padding: '0 12px', height: 40, gap: 8, borderBottom: '1px solid var(--hairline)' }}>
          <Icon name="search" size={13} color="var(--muted)" />
          <input autoFocus className="tiktok-search" placeholder="Land oder Sprache suchen" value={search}
            onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && filtered[0]) pick(filtered[0].id) }} />
        </div>
        <div className="col tiktok-popover-list">
          {filtered.map((item) => <button key={item.id} data-current={item.id === draft.language} className={item.id === draft.language ? 'on' : ''} onClick={() => pick(item.id)}>
            <span style={{ fontSize: 22 }}>{flag(item)}</span>
            <span style={{ fontSize: 14 }}>{item.country}</span>
            <span className="muted grow" style={{ fontSize: 13 }}>{item.language}</span>
            {item.id === draft.language && <Icon name="check" size={13} color="var(--accent)" />}
          </button>)}
          {!filtered.length && <span className="muted" style={{ padding: 20, textAlign: 'center' }}>Nichts gefunden</span>}
        </div>
      </div>}
    </div>
  </StepFrame>
}

// MARK: 3 · Voice model

export function VoiceStep({ draft, patch, catalog, folderId }: { draft: TikTokProject; patch: Patch; catalog?: LocalModelInfo[]; folderId: string }): React.JSX.Element {
  const library = useLibrary()
  const lang = findLanguage(draft.language)
  const code = languageCode(lang)
  const selectedModel = draft.voice.split('/')[0] ?? ''
  // Models that speak the language first, then the rest.
  const models = [...(catalog ?? []).filter((m) => m.languages.includes(code)), ...(catalog ?? []).filter((m) => !m.languages.includes(code))]
  const [tab, setTab] = useState<'local' | 'eleven'>(elevenVoiceOf(draft.voice) ? 'eleven' : 'local')
  const choose = (model: LocalModelInfo): void => { if (selectedModel !== model.id) patch({ voice: model.voices[0]?.id ?? '' }) }

  // Nothing chosen yet: take a downloaded model that speaks the language.
  useEffect(() => {
    if (draft.voice || !catalog) return
    const ready = catalog.find((m) => m.installed && m.languages.includes(code))
    if (ready?.voices[0]) patch({ voice: ready.voices[0].id })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog])

  return <StepFrame title="Welche Stimme soll sprechen?"
    subtitle={tab === 'local' ? 'Lokale Stimmen lädst du einmal. Danach sprechen sie offline und gratis auf deinem Computer.' : 'Stimmen von ElevenLabs klingen ausdrucksstark und kosten Credits aus deinem Konto dort.'}
    hint="Die Stimme kannst du später jederzeit ändern.">
    <div><Segmented value={tab} options={[['local', 'Lokal'], ['eleven', 'ElevenLabs']]} onChange={setTab} /></div>
    {tab === 'eleven' ? <ElevenVoices language={code} value={draft.voice} onChange={(voice) => patch({ voice })} /> :
    <div className="col" style={{ gap: 10 }}>
      {code === 'de' && <p className="muted">Für Hochdeutsch kannst du im Qwen-Stimmdesign Jonas, Lena oder eine eigene Stimme testen. Vergleiche die bestätigten Stimmen mit demselben Satz.</p>}
      {!catalog && <span className="muted">Stimmen laden …</span>}
      {models.map((model) => {
        const selected = selectedModel === model.id
        const received = library.downloading[model.id]
        const speaks = model.languages.includes(code)
        const choice = model.voices.find((v) => v.id === draft.voice) ?? model.voices[0]
        return <SelectCard key={model.id} selected={selected} onClick={() => choose(model)} className="col" >
          <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
            <span style={{ marginTop: 2 }}><SelectionDot selected={selected} /></span>
            <div className="col grow" style={{ gap: 3 }}>
              <div className="row tiktok-wrap" style={{ gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 500 }}>{model.name}</span>
                <span className="muted tiktok-figure">{formatBytes(model.bytes)}</span>
                <span style={{ fontSize: 11, color: speaks ? 'var(--ready)' : 'var(--muted)' }}>{speaks ? `spricht ${lang.language}` : `kein ${lang.language}`}</span>
              </div>
              <span className="secondary" style={{ fontSize: 12 }}>{model.blurb}</span>
            </div>
            <span onClick={(e) => e.stopPropagation()}>
              {model.installed ? <span className="row muted" style={{ fontSize: 12, gap: 4 }}><Icon name="check" size={12} /> Geladen</span>
                : received !== undefined ? <Button small onClick={() => void invoke('voice.library.cancel', model.id)}>Abbrechen</Button>
                  : <Button small onClick={() => { choose(model); void invoke('voice.library.download', model.id) }}>Herunterladen</Button>}
            </span>
          </div>
          {received !== undefined && <div className="row" style={{ paddingLeft: 28, gap: 8 }}>
            <div className="tiktok-progress"><span style={{ width: `${Math.max(2, Math.min(100, (received / Math.max(1, model.bytes)) * 100))}%` }} /></div>
            <span className="muted tiktok-figure" style={{ width: 36, textAlign: 'right' }}>{Math.round((received / Math.max(1, model.bytes)) * 100)} %</span>
          </div>}
          {selected && model.installed && choice && <div className="row tiktok-wrap" style={{ paddingLeft: 28, gap: 10 }} onClick={(e) => e.stopPropagation()}>
            <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>Stimme</span>
            <select className="field" style={{ maxWidth: 320 }} value={choice.id} onChange={(e) => patch({ voice: e.target.value })}>
              {model.voices.map((v) => <option key={v.id} value={v.id}>{v.name} · {v.detail}</option>)}
            </select>
            {!model.supportsReference && <Button small icon={library.previewing === choice.id ? (library.previewLoading ? 'loader-circle' : 'square') : 'play'}
              onClick={() => void invoke('voice.preview', choice.id, code, '')}>{library.previewing !== choice.id ? 'Probe hören' : library.previewLoading ? 'Wird erzeugt …' : 'Stoppen'}</Button>}
          </div>}
          {selected && model.installed && choice?.voiceID === 'design' && <div className="col" style={{ paddingLeft: 28, gap: 6 }} onClick={(e) => e.stopPropagation()}>
            <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>Wie klingt deine Stimme?</span>
            <textarea className="field" rows={3} value={draft.voiceDescription}
              placeholder="z. B. „Frau, Ende 20, warm und leicht rauchig, spricht ruhig und deutlich“"
              onChange={(e) => patch({ voiceDescription: e.target.value })} />
            <span className="muted" style={{ fontSize: 11 }}>
              Beschreib Geschlecht, Alter, Klang und Tempo. Ohne Beschreibung nimmt Piko eine neutrale Stimme.</span>
            <RefineBox kind="voice" project={draft} text={draft.voiceDescription} onApply={(voiceDescription) => patch({ voiceDescription })} />
          </div>}
          {selected && model.installed && choice && model.supportsReference &&
            <QwenReference key={JSON.stringify([choice.id, code, choice.voiceID === 'design' ? draft.voiceDescription.trim() : ''])}
              folderId={folderId} voice={choice.id} language={draft.language}
              voiceDescription={choice.voiceID === 'design' ? draft.voiceDescription.trim() : ''} library={library} />}
          {selected && !model.installed && received !== undefined && <span className="muted" style={{ paddingLeft: 28, fontSize: 12 }}>
            Du kannst schon weitermachen, der Download läuft im Hintergrund.</span>}
        </SelectCard>
      })}
      {library.problem && <p className="tiktok-problem" role="alert">{library.problem}</p>}
    </div>}
  </StepFrame>
}

function QwenReference({ folderId, voice, language, voiceDescription, library }: TikTokVoiceSelection & {
  folderId: string; library: ReturnType<typeof useLibrary>
}): React.JSX.Element {
  const [line, setLine] = useState(language.startsWith('de') ? '[verunsichert] Mama hat Okay geschrieben. [Pause 0,3 s] [leise] Mit Punkt.' : '')
  const [heard, setHeard] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState('')
  const loading = library.previewing === voice && library.previewLoading
  const playing = library.previewing === voice
  const installed = library.installed.includes(QWEN_REFERENCE_MODEL)
  const downloading = library.downloading[QWEN_REFERENCE_MODEL] !== undefined

  useEffect(() => {
    let active = true
    void invoke('video.tiktok.voiceReference', folderId, { voice, language, voiceDescription })
      .then((ready) => { if (active) setConfirmed(ready) })
      .catch((e: Error) => { if (active) setProblem(e.message) })
    return () => { active = false }
  }, [folderId, voice, language, voiceDescription])

  async function confirm(): Promise<void> {
    setSaving(true)
    setProblem('')
    try {
      await invoke('video.tiktok.confirmVoiceReference', folderId, { voice, language, voiceDescription })
      setConfirmed(true)
    } catch (e) { setProblem((e as Error).message) }
    finally { setSaving(false) }
  }

  return <div className="col" style={{ paddingLeft: 28, gap: 6 }} onClick={(e) => e.stopPropagation()}>
    <div className="row tiktok-wrap" style={{ gap: 8 }}>
      <Button small icon={loading ? 'loader-circle' : playing ? 'square' : 'play'} onClick={() => {
        void invoke('video.tiktok.previewVoiceReference', folderId, { voice, language, voiceDescription })
          .then((played) => { if (played) setHeard(true) }).catch((e: Error) => setProblem(e.message))
      }}>{loading ? 'Wird erzeugt …' : playing ? 'Stoppen' : 'Probe hören'}</Button>
      {confirmed ? <span className="muted">Hörprobe als Vorlage gespeichert</span>
        : <Button small disabled={!heard || saving} onClick={() => void confirm()}>Diese Stimme verwenden</Button>}
    </div>
    {confirmed && installed && <>
      <label className="col" style={{ gap: 5 }}>Szenenprobe mit deiner gespeicherten Stimme
        <textarea className="field" rows={2} maxLength={140} value={line} onChange={(e) => setLine(e.target.value)} />
      </label>
      <div className="row tiktok-wrap" style={{ gap: 6 }}>
        {['leise', 'nervös', 'schnell', 'langsam', 'Pause 0,3 s'].map(tag =>
          <Button small key={tag} disabled={line.length + tag.length + 3 > 140} onClick={() => setLine(line + ' [' + tag + ']')}>[{tag}]</Button>)}
        <Button small disabled={!playing && !line.trim()} onClick={() => {
          setProblem('')
          void invoke('video.tiktok.previewVoiceReference', folderId, { voice, language, voiceDescription }, line)
            .catch((e: Error) => setProblem(e.message))
        }}>{playing ? 'Stoppen' : 'Szene hören'}</Button>
      </div>
      <span className="muted" style={{ fontSize: 12 }}>Setze Tags vor den Satz. Piko ändert Tempo, Lautstärke und Pausen. Lachen und Atemgeräusche gehören in den Bild- und Tonplan.</span>
    </>}
    {!installed && <div className="row tiktok-wrap" style={{ gap: 8 }}>
      <span className="muted">Für die Aufnahme mit dieser Vorlage braucht Piko das Qwen-Referenzmodell (ca. 2 GB).</span>
      <Button small onClick={() => void invoke(downloading ? 'voice.library.cancel' : 'voice.library.download', QWEN_REFERENCE_MODEL)}>
        {downloading ? 'Download abbrechen' : 'Referenzmodell laden'}
      </Button>
    </div>}
    {problem && <p className="tiktok-problem" role="alert">{problem}</p>}
  </div>
}

// MARK: 4 · Scripts

function ScriptStep({ draft, patch }: { draft: TikTokProject; patch: Patch }): React.JSX.Element {
  return <StepFrame title="Wer schreibt die Skripte?" subtitle="Hook, Ablauf und Sprechertext jedes Videos.">
    <div className="row" style={{ alignItems: 'stretch', gap: 12 }}>
      <ChoiceCard icon="sparkles" title="Piko-Assistent nutzen" badge="Empfohlen" selected={draft.scriptMode === 'assistant'}
        detail="Regie schreibt Hook, Skript und Sprechertext für jeden Part. Du gibst nur noch Feedback." onClick={() => patch({ scriptMode: 'assistant' })} />
      <ChoiceCard icon="pencil-line" title="Selbst schreiben" selected={draft.scriptMode === 'own'}
        detail="Du schreibst die Skripte, Regie setzt sie um und gibt dir auf Wunsch Tipps." onClick={() => patch({ scriptMode: 'own' })} />
    </div>
  </StepFrame>
}

// MARK: 5 · Style

function StyleStep({ draft, patch, folderId, editing, run }: {
  draft: TikTokProject; patch: Patch; folderId: string; editing: boolean; run: (work: () => Promise<void>) => Promise<void>
}): React.JSX.Element {
  // The styles made in the chosen format come first.
  const order: StyleSource[] = draft.format === '9:16' ? ['animation', 'shorts', 'stickman'] : ['stickman', 'animation', 'shorts']
  const chosen = findStyle(draft.stylePreset)
  const [source, setSource] = useState<StyleSource>(chosen?.source ?? order[0])
  const look = useRef<HTMLElement>(null)
  const captions = useRef<HTMLElement>(null)
  const cast = useRef<HTMLElement>(null)
  const extras = useRef<HTMLElement>(null)
  const sections = [look, captions, cast, extras]
  const [active, setActive] = useState(0)

  // The part in view lights up in the bar above, so it's clear there is more below the styles.
  useEffect(() => {
    const scroller = look.current?.closest('.tiktok-scroll')
    if (!scroller) return
    const update = (): void => {
      const top = scroller.getBoundingClientRect().top + 120
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4
      let index = 0
      sections.forEach((section, i) => { if (section.current && section.current.getBoundingClientRect().top <= top) index = i })
      setActive(atEnd ? sections.length - 1 : index)
    }
    update()
    scroller.addEventListener('scroll', update, { passive: true })
    return () => scroller.removeEventListener('scroll', update)
  }, [])
  // A direct jump: smooth scrolling stalled after a few pixels in Electron.
  const jump = (index: number): void => sections[index].current?.scrollIntoView({ block: 'start' })

  const lookValue = draft.styleKind === 'custom'
    ? (draft.referenceImages.length ? draft.customStyleName.trim() || 'Eigener Stil' : 'Noch offen')
    : chosen?.name ?? 'Noch offen'
  const extrasCount = draft.musicTracks.length + (draft.stockMedia ? 1 : 0)
  const parts: { title: string; value: string; done: boolean }[] = [
    { title: 'Look', value: lookValue, done: lookValue !== 'Noch offen' },
    { title: 'Untertitel', value: captionText(draft).replace(/^./, (c) => c.toUpperCase()), done: true },
    { title: 'Figuren', value: draft.characters.length ? `${draft.characters.length} ${draft.characters.length === 1 ? 'Figur' : 'Figuren'}` : 'Optional', done: draft.characters.length > 0 },
    { title: 'Extras', value: extrasCount ? `${extrasCount} gewählt` : 'Optional', done: extrasCount > 0 }
  ]

  return <>
    <StepFrame title="Welcher Stil passt zu deinen Videos?"
      subtitle="Vier Teile: der Look des Videos, die Untertitel, Figuren und – wenn du willst – Musik und Stock-Material." />
    <nav className="tiktok-sections" aria-label="Teile dieses Schritts">
        {parts.map((part, index) => <button key={part.title} className={index === active ? 'on' : ''} aria-current={index === active ? 'true' : undefined} onClick={() => jump(index)}>
          <span className={`tiktok-sections-num ${part.done ? 'done' : ''}`}>{part.done ? <Icon name="check" size={11} strokeWidth={3} /> : index + 1}</span>
          <span className="col" style={{ gap: 1, minWidth: 0 }}>
            <span className="tiktok-sections-title">{part.title}</span>
            <span className="tiktok-sections-value ellipsis">{part.value}</span>
          </span>
        </button>)}
      </nav>

    <section ref={look} className="col tiktok-part" style={{ gap: 16 }}>
      <PartHead number={1} title="Look" detail="Format, Render-Art und Stil des Videos." />
      <div className="col" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 12 }}>
          <span className="muted tiktok-rowlabel">Format</span>
          <Segmented value={draft.format} options={[['9:16', '9:16 Hochformat'], ['16:9', '16:9 Querformat']]} onChange={(format) => patch({ format })} />
        </div>
        <div className="row" style={{ gap: 12 }}>
          <span className="muted tiktok-rowlabel">Stil</span>
          <Segmented value={draft.styleKind} options={[['preset', 'Stil auswählen'], ['custom', 'Eigenen Stil hochladen']]} onChange={(styleKind) => patch({ styleKind })} />
        </div>
        <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
          <span className="muted tiktok-rowlabel" style={{ paddingTop: 6 }}>Render-Art</span>
          <RenderPicker value={draft.renderer} onChange={(renderer) => patch({ renderer })} />
        </div>
      </div>
      {draft.styleKind === 'preset'
        ? <>
          <div className="row tiktok-wrap" style={{ gap: 12 }}>
            <span className="muted tiktok-rowlabel">Sammlung</span>
            <Segmented value={source} onChange={setSource}
              options={order.map((s) => [s, `${STYLE_SOURCES[s].title.replace(/^Claude /, '')} · ${VIDEO_STYLES.filter((v) => v.source === s).length}`] as [StyleSource, string])} />
          </div>
          <StyleSection source={source} draft={draft} patch={patch} />
          {chosen && chosen.source !== source && <span className="muted" style={{ fontSize: 12 }}>
            Gewählt ist „{chosen.name}“ aus {STYLE_SOURCES[chosen.source].title}.{' '}
            <button className="tiktok-link" onClick={() => setSource(chosen.source)}>Zeigen</button></span>}
        </>
        : <CustomStyle draft={draft} patch={patch} folderId={folderId} editing={editing} run={run} />}
      <button className="tiktok-nextpart" onClick={() => jump(1)}>
        <span>Weiter zu den Untertiteln</span><Icon name="arrow-down" size={14} />
      </button>
    </section>

    <section ref={captions} className="col tiktok-part" style={{ gap: 16 }}>
      <PartHead number={2} title="Untertitel" detail="Passt zu jedem Stil. Piko legt sie nach dem Bau genau im Takt der Stimme über das Video und hält sie aus dem Bereich heraus, den TikToks Knöpfe verdecken. Fahr mit der Maus über einen Look für die Vorschau." />
      <CaptionPicker draft={draft} patch={patch} />
      <button className="tiktok-nextpart" onClick={() => jump(2)}>
        <span>Weiter zu den Figuren</span><Icon name="arrow-down" size={14} />
      </button>
    </section>

    <section ref={cast} className="col tiktok-part" style={{ gap: 16 }}>
      <PartHead number={3} title="Figuren" detail="Optional, für jeden Stil: Referenz-Characters, die in deinen Videos auftreten. Der Hauptcharakter ist in jedem Video dabei und sieht immer gleich aus." />
      <Characters draft={draft} patch={patch} folderId={folderId} run={run} />
      <button className="tiktok-nextpart" onClick={() => jump(3)}>
        <span>Weiter zu den Extras</span><Icon name="arrow-down" size={14} />
      </button>
    </section>

    <section ref={extras} className="col tiktok-part" style={{ gap: 16 }}>
      <PartHead number={4} title="Extras" detail="Optional: Hintergrundmusik und kostenlose Stock-Clips." />
      <Extras draft={draft} patch={patch} folderId={folderId} run={run} />
    </section>
  </>
}

function PartHead({ number, title, detail }: { number: number; title: string; detail: string }): React.JSX.Element {
  return <div className="row tiktok-parthead">
    <span className="tiktok-partnum">{number}</span>
    <div className="col" style={{ gap: 3, minWidth: 0 }}>
      <h3 className="tiktok-parttitle">{title}</h3>
      <span className="secondary" style={{ fontSize: 12, maxWidth: 680 }}>{detail}</span>
    </div>
  </div>
}

/** How the picture is made: as the style does it (2D, in code), or as a 3D scene with Blender or Three.js, both without a window. */
export function RenderPicker({ value, onChange }: { value: RenderKind; onChange: (r: RenderKind) => void }): React.JSX.Element {
  // undefined = still looking, null = the program is missing.
  const [found, setFound] = useState<{ blender?: string | null; three?: string | null }>({})
  const check = (): void => {
    void invoke('video.tiktok.blender').then((blender) => setFound((f) => ({ ...f, blender })))
    void invoke('video.tiktok.three').then((three) => setFound((f) => ({ ...f, three })))
  }
  useEffect(check, [])
  const missing = (text: string, name: string, url: string): React.JSX.Element => <div className="row tiktok-wrap" style={{ gap: 8, fontSize: 12 }}>
    <span style={{ color: 'var(--waiting)' }}>{text}</span>
    <a className="muted" style={{ fontSize: 12, cursor: 'pointer' }} onClick={() => void invoke('app.openExternal', url)}>{name}</a>
    <Button small kind="ghost" onClick={check}>Nochmal prüfen</Button>
  </div>
  return <div className="col" style={{ gap: 8 }}>
    <div><Segmented value={value} options={[['animation', 'Animation (Standard)'], ['blender', '3D mit Blender'], ['three', '3D mit Three.js']]} onChange={onChange} /></div>
    {value === 'blender' && (found.blender === null ? missing('Blender fehlt. Installier es kostenlos, dann baut der Animator deine Videos in 3D.', 'blender.org', BLENDER_URL)
      : <Hint>Der Animator baut jede Szene in Blender und rendert sie im Hintergrund. Gut für aufwendige Räume und Materialien, braucht am längsten.</Hint>)}
    {value === 'three' && (found.three === null ? missing('Zum Rendern fehlt ein Browser. Installier Google Chrome kostenlos.', 'google.com/chrome', 'https://www.google.com/chrome/')
      : <Hint>Der Animator nutzt Pikos 3D-Baukasten mit weichem Licht und Figuren, die blicken, blinzeln und sprechen. Gut für Cartoon-Geschichten und schneller als Blender.</Hint>)}
  </div>
}

/** Caption look for every style: the style's own, none, or one of HyperFrames' caption styles laid over the finished video. */
function CaptionPicker({ draft, patch }: { draft: TikTokProject; patch: Patch }): React.JSX.Element {
  const plain = (value: string, title: string, detail: string, icon: string): React.JSX.Element =>
    <button className={`tiktok-style ${draft.captionStyle === value ? 'on' : ''}`} aria-pressed={draft.captionStyle === value} onClick={() => patch({ captionStyle: value })}>
      <span className="tiktok-style-frame tiktok-caption-plain" style={{ aspectRatio: '16 / 9' }}>
        <Icon name={icon} size={22} color="var(--muted)" />
        {draft.captionStyle === value && <span className="tiktok-check"><Icon name="check" size={11} strokeWidth={3} /></span>}
      </span>
      <span className="col" style={{ gap: 2 }}>
        <span className="ellipsis" style={{ fontSize: 13, fontWeight: 500 }}>{title}</span>
        <span className="muted tiktok-twolines" style={{ fontSize: 11 }}>{detail}</span>
      </span>
    </button>
  return <div className="col" style={{ gap: 12 }}>
    <div className="tiktok-styles landscape">
      {plain('', 'Wie der Stil es macht', 'Untertitel so, wie der Videostil sie vorsieht', 'wand-sparkles')}
      {plain('none', 'Keine Untertitel', 'Nur die Texteinblendungen aus dem Skript', 'captions-off')}
      {CAPTION_STYLES.map((style) => <CaptionTile key={style.id} style={style} selected={draft.captionStyle === style.id} onClick={() => patch({ captionStyle: style.id })} />)}
    </div>
    <span className="muted" style={{ fontSize: 11 }}>Untertitel-Stile aus HyperFrames von HeyGen (Apache-2.0); die Vorschauen kommen aus dem Internet.</span>
  </div>
}

function CaptionTile({ style, selected, onClick }: { style: CaptionStyle; selected: boolean; onClick: () => void }): React.JSX.Element {
  const [hovered, setHovered] = useState(false)
  return <button className={`tiktok-style ${selected ? 'on' : ''}`} onClick={onClick} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
    aria-label={`${style.name}: ${style.blurb}`} aria-pressed={selected}>
    <span className="tiktok-style-frame" style={{ aspectRatio: '16 / 9' }}>
      <img src={style.poster} alt="" loading="lazy" />
      {hovered && !reducedMotion() && <video className="tiktok-caption-video" src={style.video} autoPlay muted loop playsInline />}
      {selected && <span className="tiktok-check"><Icon name="check" size={11} strokeWidth={3} /></span>}
    </span>
    <span className="col" style={{ gap: 2 }}>
      <span className="ellipsis" style={{ fontSize: 13, fontWeight: 500 }}>{style.name}</span>
      <span className="muted tiktok-twolines" style={{ fontSize: 11 }}>{style.blurb}</span>
    </span>
  </button>
}

function StyleSection({ source, draft, patch }: { source: StyleSource; draft: TikTokProject; patch: Patch }): React.JSX.Element {
  const styles = VIDEO_STYLES.filter((s) => s.source === source)
  const portrait = source !== 'stickman'
  return <section className="col" style={{ gap: 12 }}>
    <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
      <span style={{ fontSize: 13, fontWeight: 500 }}>{STYLE_SOURCES[source].title}</span>
      <a className="muted" style={{ fontSize: 12, cursor: 'pointer' }} onClick={() => void invoke('app.openExternal', STYLE_SOURCES[source].url)}>Skill auf GitHub</a>
    </div>
    <div className={`tiktok-styles ${portrait ? 'portrait' : 'landscape'}`}>
      {styles.map((style) => <StyleTile key={style.id} style={style} selected={draft.stylePreset === style.id} onClick={() => patch({ stylePreset: style.id })} />)}
    </div>
  </section>
}

const reducedMotion = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/** A style with its preview GIF: a still frame, playing while hovered or chosen (AnimatedGIF in Swift). */
export function StyleTile({ style, selected, onClick }: { style: VideoStyle; selected: boolean; onClick: () => void }): React.JSX.Element {
  const [hovered, setHovered] = useState(false)
  const [path, setPath] = useState<string | null>(null)
  const url = useFileURL(path)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [still, setStill] = useState(false)
  const playing = hovered || (selected && !reducedMotion())

  useEffect(() => {
    let current = true
    void invoke('video.tiktok.stylePreview', style.preview).then((p) => { if (current) setPath(p) }).catch(() => undefined)
    return () => { current = false }
  }, [style.preview])
  // The first frame, drawn once into a canvas, so 39 GIFs don't all play at once.
  useEffect(() => {
    if (!url) return
    const image = new Image()
    image.onload = () => {
      const c = canvas.current
      if (!c) return
      c.width = image.naturalWidth
      c.height = image.naturalHeight
      c.getContext('2d')?.drawImage(image, 0, 0)
      setStill(true)
    }
    image.src = url
    return () => { image.onload = null }
  }, [url])

  return <button className={`tiktok-style ${selected ? 'on' : ''}`} onClick={onClick} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
    title={`${style.name} · ${STYLE_SOURCES[style.source].title} ${style.skill}`} aria-label={`${style.name}: ${style.blurb}`} aria-pressed={selected}>
    <span className="tiktok-style-frame" style={{ aspectRatio: String(styleAspect(style)) }}>
      <canvas ref={canvas} style={{ opacity: still && !playing ? 1 : 0 }} />
      {playing && url && <img src={url} alt="" />}
      {selected && <span className="tiktok-check"><Icon name="check" size={11} strokeWidth={3} /></span>}
    </span>
    <span className="col" style={{ gap: 2 }}>
      <span className="ellipsis" style={{ fontSize: 13, fontWeight: 500 }}>{style.name}</span>
      <span className="muted tiktok-twolines" style={{ fontSize: 11 }}>{style.blurb}</span>
    </span>
  </button>
}

function CustomStyle({ draft, patch, folderId, editing, run }: {
  draft: TikTokProject; patch: Patch; folderId: string; editing: boolean; run: (work: () => Promise<void>) => Promise<void>
}): React.JSX.Element {
  const [root, setRoot] = useState('')
  const [problem, setProblem] = useState('')
  const [dropping, setDropping] = useState(false)
  const limit = editing ? Infinity : TIKTOK_FIRST_REFERENCE_LIMIT
  useEffect(() => { void invoke('video.tiktok.root', folderId).then(setRoot).catch(() => undefined) }, [folderId])

  async function add(paths: string[]): Promise<void> {
    setProblem('')
    const references = [...draft.referenceImages]
    for (const path of paths) {
      const name = path.split(/[/\\]/).pop() ?? path
      if (references.length >= limit) { setProblem(`Fürs Erste höchstens ${TIKTOK_FIRST_REFERENCE_LIMIT} Bilder – weitere kannst du später ergänzen.`); break }
      if (!/\.(png|jpe?g|webp|gif|heic|tiff?|bmp)$/i.test(name)) { setProblem(`${name} ist kein Bild.`); continue }
      try { references.push(await invoke('video.tiktok.addReference', folderId, path)) }
      catch (e) { setProblem(`${name} ließ sich nicht kopieren: ${e instanceof Error ? e.message : String(e)}`) }
    }
    patch({ referenceImages: references })
  }

  return <div className="col" style={{ gap: 18, maxWidth: 680 }}>
    <Hint>{editing ? 'Weitere Referenzbilder kannst du hier jederzeit ergänzen.'
      : 'Lade 1 bis 3 Referenzbilder hoch, die zeigen, wie deine Videos aussehen sollen. Weitere kannst du später ergänzen.'}</Hint>
    <div className="col" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 8 }}>
        <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>Referenzbilder</span>
        <span className="muted tiktok-figure">{editing ? draft.referenceImages.length : `${draft.referenceImages.length} von ${TIKTOK_FIRST_REFERENCE_LIMIT}`}</span>
      </div>
      <div className="tiktok-references">
        {draft.referenceImages.map((relative) => <ReferenceTile key={relative} path={root && `${root}/${relative}`}
          remove={() => patch({ referenceImages: draft.referenceImages.filter((item) => item !== relative) })} />)}
        {draft.referenceImages.length < limit && <button className={`tiktok-addtile ${dropping ? 'on' : ''}`}
          onClick={() => void run(async () => add(await invoke('app.pickFiles', { title: 'Referenzbilder wählen', multiple: true, extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'heic'] })))}
          onDragOver={(e) => { e.preventDefault(); setDropping(true) }} onDragLeave={() => setDropping(false)}
          onDrop={(e) => { e.preventDefault(); setDropping(false); void add([...e.dataTransfer.files].map((f) => window.piko.pathForFile(f)).filter(Boolean)) }}>
          <Icon name="image-plus" size={20} />
          <span style={{ fontSize: 12, fontWeight: 500 }}>Bild hinzufügen</span>
          <span className="muted" style={{ fontSize: 11 }}>oder hierher ziehen</span>
        </button>}
      </div>
      {problem && <p className="tiktok-problem" role="alert">{problem}</p>}
    </div>
    <label className="col" style={{ gap: 6 }}>
      <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>Name des Stils (optional)</span>
      <input className="field" placeholder="z. B. Kreide auf Tafel" value={draft.customStyleName} onChange={(e) => patch({ customStyleName: e.target.value })} />
    </label>
    <label className="col" style={{ gap: 6 }}>
      <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>Was macht den Stil aus? (optional)</span>
      <textarea className="field" rows={3} placeholder="Farben, Figuren, Schrift, Tempo …" value={draft.customStyleNotes} onChange={(e) => patch({ customStyleNotes: e.target.value })} />
    </label>
  </div>
}

// MARK: Characters (reference figures)

const IMAGE_RE = /\.(png|jpe?g|webp|gif|heic|tiff?|bmp)$/i

function Characters({ draft, patch, folderId, run }: { draft: TikTokProject; patch: Patch; folderId: string; run: (work: () => Promise<void>) => Promise<void> }): React.JSX.Element {
  const [root, setRoot] = useState('')
  const [problem, setProblem] = useState('')
  const [dropping, setDropping] = useState('')
  useEffect(() => { void invoke('video.tiktok.root', folderId).then(setRoot).catch(() => undefined) }, [folderId])
  const update = (id: string, change: Partial<TikTokCharacter>): void =>
    patch({ characters: draft.characters.map((c) => c.id === id ? { ...c, ...change } : c) })
  const add = (): void => patch({ characters: [...draft.characters, {
    id: `figur-${Date.now().toString(36)}`, name: '', notes: '', main: !draft.characters.some((c) => c.main), images: []
  }] })
  // One main character at a time: choosing another takes the mark from the first.
  const setMain = (id: string, main: boolean): void => patch({ characters: draft.characters.map((c) => c.id === id ? { ...c, main } : main ? { ...c, main: false } : c) })

  async function addImages(character: TikTokCharacter, paths: string[]): Promise<void> {
    setProblem('')
    const images = [...character.images]
    for (const path of paths) {
      const name = path.split(/[/\\]/).pop() ?? path
      if (!IMAGE_RE.test(name)) { setProblem(`${name} ist kein Bild.`); continue }
      try { images.push(await invoke('video.tiktok.addCharacterImage', folderId, path)) }
      catch (e) { setProblem(`${name} ließ sich nicht kopieren: ${e instanceof Error ? e.message : String(e)}`) }
    }
    update(character.id, { images })
  }

  return <div className="col" style={{ gap: 14, maxWidth: 680 }}>
    {draft.characters.length === 0 && <Hint>Noch keine Figur. Füge eine hinzu, lade ein oder mehrere Bilder hoch und schreib dazu, wer sie ist. Der Hauptcharakter taucht dann in jedem Video auf.</Hint>}
    {draft.characters.map((c) => <div key={c.id} className="card col" style={{ padding: 14, gap: 12 }}>
      <div className="row" style={{ gap: 10 }}>
        <input className="field grow" placeholder="Name, z. B. Piko der Fuchs" value={c.name} onChange={(e) => update(c.id, { name: e.target.value })} />
        <button className="tiktok-link" aria-label="Figur entfernen" title="Figur entfernen" onClick={() => patch({ characters: draft.characters.filter((x) => x.id !== c.id) })}><Icon name="trash-2" size={14} /></button>
      </div>
      <label className="row" style={{ gap: 8, fontSize: 13, cursor: 'pointer' }}>
        <input type="checkbox" checked={c.main} onChange={(e) => setMain(c.id, e.target.checked)} />
        <span>Hauptcharakter – muss in jedem Video vorkommen</span>
      </label>
      <textarea className="field" rows={2} placeholder="Wer ist die Figur? Aussehen, Charakter, was sie im Video macht …" value={c.notes} onChange={(e) => update(c.id, { notes: e.target.value })} />
      <div className="tiktok-references">
        {c.images.map((relative) => <ReferenceTile key={relative} path={root && `${root}/${relative}`}
          remove={() => update(c.id, { images: c.images.filter((item) => item !== relative) })} />)}
        <button className={`tiktok-addtile ${dropping === c.id ? 'on' : ''}`}
          onClick={() => void run(async () => addImages(c, await invoke('app.pickFiles', { title: 'Bilder der Figur wählen', multiple: true, extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'heic'] })))}
          onDragOver={(e) => { e.preventDefault(); setDropping(c.id) }} onDragLeave={() => setDropping('')}
          onDrop={(e) => { e.preventDefault(); setDropping(''); void addImages(c, [...e.dataTransfer.files].map((f) => window.piko.pathForFile(f)).filter(Boolean)) }}>
          <Icon name="image-plus" size={20} />
          <span style={{ fontSize: 12, fontWeight: 500 }}>Bild hinzufügen</span>
          <span className="muted" style={{ fontSize: 11 }}>oder hierher ziehen</span>
        </button>
      </div>
    </div>)}
    {problem && <p className="tiktok-problem" role="alert">{problem}</p>}
    <div><Button small icon="plus" onClick={add}>Figur hinzufügen</Button></div>
  </div>
}

// MARK: Extras: background music and stock material

const AUDIO = ['mp3', 'm4a', 'wav', 'aac', 'aiff', 'ogg', 'flac']

function Extras({ draft, patch, folderId, run }: { draft: TikTokProject; patch: Patch; folderId: string; run: (work: () => Promise<void>) => Promise<void> }): React.JSX.Element {
  const [problem, setProblem] = useState('')
  const [dropping, setDropping] = useState(false)
  async function add(paths: string[]): Promise<void> {
    setProblem('')
    const tracks = [...draft.musicTracks]
    for (const path of paths) {
      const name = path.split(/[/\\]/).pop() ?? path
      if (!new RegExp(`\\.(${AUDIO.join('|')})$`, 'i').test(name)) { setProblem(`${name} ist keine Musikdatei.`); continue }
      try { tracks.push(await invoke('video.tiktok.addMusic', folderId, path)) }
      catch (e) { setProblem(`${name} ließ sich nicht kopieren: ${e instanceof Error ? e.message : String(e)}`) }
    }
    patch({ musicTracks: tracks })
  }
  return <div className="col" style={{ gap: 12, maxWidth: 680 }}>
    <div className="card col" style={{ padding: 14, gap: 12 }}
      onDragOver={(e) => { e.preventDefault(); setDropping(true) }} onDragLeave={() => setDropping(false)}
      onDrop={(e) => { e.preventDefault(); setDropping(false); void add([...e.dataTransfer.files].map((f) => window.piko.pathForFile(f)).filter(Boolean)) }}>
      <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
        <span className="tiktok-logo"><Icon name="music" size={17} /></span>
        <div className="col grow" style={{ gap: 3 }}>
          <span style={{ fontSize: 14, fontWeight: 500 }}>Hintergrundmusik</span>
          <span className="secondary" style={{ fontSize: 12 }}>Piko legt sie nach dem Bau leise unter die Stimme, macht sie leiser, sobald gesprochen wird, und blendet sie am Ende aus. Bei mehreren Titeln bekommt jedes Video den nächsten.</span>
        </div>
      </div>
      {draft.musicTracks.length > 0 && <div className="col" style={{ gap: 4 }}>
        {draft.musicTracks.map((track) => <div key={track} className="row tiktok-track">
          <Icon name="audio-lines" size={13} color="var(--muted)" />
          <span className="grow ellipsis">{track.split('/').pop()}</span>
          <button aria-label="Entfernen" title="Entfernen" onClick={() => patch({ musicTracks: draft.musicTracks.filter((t) => t !== track) })}><Icon name="x" size={12} /></button>
        </div>)}
      </div>}
      <div className="row tiktok-wrap" style={{ gap: 10 }}>
        <Button small icon="plus" className={dropping ? 'accent' : ''} onClick={() => void run(async () => add(await invoke('app.pickFiles', { title: 'Musik wählen', multiple: true, extensions: AUDIO })))}>
          Musik hinzufügen</Button>
        {draft.musicTracks.length > 0 && <>
          <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>Lautstärke</span>
          <Segmented value={String(draft.musicVolume)} options={MUSIC_VOLUMES.map(([v, label]) => [String(v), label] as [string, string])}
            onChange={(v) => patch({ musicVolume: Number(v) })} />
        </>}
      </div>
      <Hint>Nur Musik, die du nutzen darfst – z. B. lizenzfreie Titel von Pixabay Music oder YouTube Audio Library. Du kannst Dateien auch hierher ziehen.</Hint>
      {problem && <p className="tiktok-problem" role="alert">{problem}</p>}
    </div>
    <StockCard draft={draft} patch={patch} />
  </div>
}

function StockCard({ draft, patch }: { draft: TikTokProject; patch: Patch }): React.JSX.Element {
  const [has, setHas] = useState<Record<string, boolean>>({})
  const load = (): void => { for (const account of Object.values(STOCK_KEYS)) void invoke('secrets.has', account).then((v) => setHas((h) => ({ ...h, [account]: v }))) }
  useEffect(load, [])
  const ready = has[STOCK_KEYS.pexels] || has[STOCK_KEYS.pixabay]
  return <div className="card col" style={{ padding: 14, gap: 12 }}>
    <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
      <span className="tiktok-logo"><Icon name="clapperboard" size={17} /></span>
      <div className="col grow" style={{ gap: 3 }}>
        <span style={{ fontSize: 14, fontWeight: 500 }}>Stock-Clips und -Fotos mitsuchen</span>
        <span className="secondary" style={{ fontSize: 12 }}>Vor dem Bau sucht Piko zu jeder Szene passende kostenlose Clips und Fotos (Pexels, Pixabay) und legt sie dem Animator hin.
          Dein Stil bleibt das Wichtigste: Er nutzt sie nur, wo sie zum Look passen – als Hintergrund, Einblendung oder im Bild einer Szene.</span>
      </div>
      <Toggle on={draft.stockMedia} onChange={(stockMedia) => patch({ stockMedia })} />
    </div>
    {draft.stockMedia && <div className="col" style={{ gap: 10, paddingLeft: 48 }}>
      <KeyField name="Pexels" account={STOCK_KEYS.pexels} url="https://www.pexels.com/api/" saved={!!has[STOCK_KEYS.pexels]} onSaved={load} />
      <KeyField name="Pixabay" account={STOCK_KEYS.pixabay} url="https://pixabay.com/api/docs/" saved={!!has[STOCK_KEYS.pixabay]} onSaved={load} />
      {!ready && <span style={{ fontSize: 12, color: 'var(--waiting)' }}>Ohne Schlüssel sucht Piko nichts. Ein Schlüssel reicht, beide sind kostenlos.</span>}
    </div>}
  </div>
}

function KeyField({ name, account, url, saved, onSaved }: { name: string; account: string; url: string; saved: boolean; onSaved: () => void }): React.JSX.Element {
  const [value, setValue] = useState('')
  const save = async (next: string | null): Promise<void> => { await invoke('secrets.set', account, next); setValue(''); onSaved() }
  return <div className="row tiktok-wrap" style={{ gap: 8 }}>
    <span style={{ fontSize: 12, fontWeight: 500, width: 56 }}>{name}</span>
    {saved ? <>
      <span className="row muted" style={{ fontSize: 12, gap: 4 }}><Icon name="check" size={12} /> Schlüssel hinterlegt</span>
      <Button small kind="ghost" onClick={() => void save(null)}>Entfernen</Button>
    </> : <>
      <input className="field" type="password" style={{ maxWidth: 260 }} placeholder={`${name}-API-Schlüssel`} value={value}
        onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && value.trim()) void save(value.trim()) }} />
      <Button small disabled={!value.trim()} onClick={() => void save(value.trim())}>Sichern</Button>
      <a className="muted" style={{ fontSize: 12, cursor: 'pointer' }} onClick={() => void invoke('app.openExternal', url)}>Kostenlos holen</a>
    </>}
  </div>
}

export function ReferenceTile({ path, remove }: { path: string; remove: () => void }): React.JSX.Element {
  const url = useFileURL(path || null)
  return <div className="tiktok-reftile">
    {url ? <img src={url} alt="" /> : <span />}
    <button aria-label="Entfernen" title="Entfernen" onClick={remove}><Icon name="x" size={10} strokeWidth={3} /></button>
  </div>
}

// MARK: 6 · Length

function LengthStep({ draft, patch }: { draft: TikTokProject; patch: Patch }): React.JSX.Element {
  return <StepFrame title="Wie lang sollen die Videos werden?" subtitle="Eine grobe Richtung oder genau auf die Sekunde.">
    <div className="col" style={{ gap: 18 }}>
      <Segmented value={draft.lengthMode} options={[['range', 'Grobe Richtung'], ['exact', 'Genau']]} onChange={(lengthMode) => patch({ lengthMode })} />
      {draft.lengthMode === 'range' ? <>
        <div className="tiktok-twocol">
          {VIDEO_LENGTHS.map((range) => <SelectCard key={range.id} selected={draft.lengthRange === range.id} onClick={() => patch({ lengthRange: range.id })}>
            <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
              <span style={{ marginTop: 1 }}><SelectionDot selected={draft.lengthRange === range.id} /></span>
              <div className="col" style={{ gap: 3 }}>
                <span style={{ fontSize: 14, fontWeight: 500 }}>{range.label}</span>
                <span className="secondary" style={{ fontSize: 12 }}>{range.detail}</span>
              </div>
            </div>
          </SelectCard>)}
        </div>
        <CustomSpan draft={draft} patch={patch} />
      </> : <ExactLength draft={draft} patch={patch} />}
    </div>
  </StepFrame>
}

/** "Eigene Spanne": the user's own rough length, e.g. 1 to 2 minutes. */
function CustomSpan({ draft, patch }: { draft: TikTokProject; patch: Patch }): React.JSX.Element {
  const selected = draft.lengthRange === LENGTH_CUSTOM
  const [minutes, setMinutes] = useState(draft.lengthMinSeconds % 60 === 0 && draft.lengthMaxSeconds % 60 === 0)
  const factor = minutes ? 60 : 1
  // Switching the unit keeps the numbers typed and reads them in the new unit ("1 bis 2" stays).
  const switchUnit = (next: boolean): void => {
    if (next === minutes) return
    const lower = Math.floor(draft.lengthMinSeconds / factor), upper = Math.floor(draft.lengthMaxSeconds / factor)
    const f = next ? 60 : 1
    setMinutes(next)
    patch({ lengthMinSeconds: Math.max(1, lower) * f, lengthMaxSeconds: Math.max(1, upper) * f })
  }
  const number = (value: number, set: (seconds: number) => void): React.JSX.Element =>
    <input className="field tiktok-number" type="number" min={0} value={Math.floor(value / factor) || ''} onClick={(e) => e.stopPropagation()}
      onChange={(e) => set(Math.max(0, Number(e.target.value) || 0) * factor)} />
  return <SelectCard selected={selected} onClick={() => patch({ lengthRange: LENGTH_CUSTOM })} className="col">
    <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
      <span style={{ marginTop: 1 }}><SelectionDot selected={selected} /></span>
      <div className="col" style={{ gap: 3 }}>
        <span style={{ fontSize: 14, fontWeight: 500 }}>Eigene Spanne</span>
        <span className="secondary" style={{ fontSize: 12 }}>{selected ? `Ungefähr ${lengthText(draft)}` : 'Deine eigene grobe Richtung, z. B. 1 bis 2 Minuten'}</span>
      </div>
    </div>
    {selected && <div className="row tiktok-wrap" style={{ paddingLeft: 26, gap: 10 }} onClick={(e) => e.stopPropagation()}>
      <span className="secondary">Von</span>
      {number(draft.lengthMinSeconds, (lengthMinSeconds) => patch({ lengthMinSeconds }))}
      <span className="secondary">bis</span>
      {number(draft.lengthMaxSeconds, (lengthMaxSeconds) => patch({ lengthMaxSeconds }))}
      <Segmented value={minutes} options={[[false, 'Sekunden'], [true, 'Minuten']]} onChange={switchUnit} />
    </div>}
  </SelectCard>
}

function ExactLength({ draft, patch }: { draft: TikTokProject; patch: Patch }): React.JSX.Element {
  const set = (seconds: number): void => patch({ lengthSeconds: seconds })
  return <div className="card col" style={{ padding: 18, gap: 14 }}>
    <div className="row" style={{ gap: 16 }}>
      <button className="tiktok-round" aria-label="5 Sekunden kürzer" onClick={() => set(Math.max(5, draft.lengthSeconds - 5))}><Icon name="minus" size={14} /></button>
      <span className="tiktok-figure" style={{ fontSize: 40, fontWeight: 500, minWidth: 150, textAlign: 'center' }}>{formatSeconds(draft.lengthSeconds)}</span>
      <button className="tiktok-round" aria-label="5 Sekunden länger" onClick={() => set(Math.min(600, draft.lengthSeconds + 5))}><Icon name="plus" size={14} /></button>
    </div>
    <input type="range" className="tiktok-slider" min={5} max={180} step={5} value={Math.min(180, draft.lengthSeconds)} aria-label="Länge"
      onChange={(e) => set(Number(e.target.value))} />
    <span className="muted" style={{ fontSize: 12 }}>TikTok erlaubt bis zu 10 Minuten; mit + geht es über 3 Minuten hinaus.</span>
  </div>
}

// MARK: 7 · AI models

const accessOf = (id: string): Access => (providerOf(id) === 'anthropic' || providerOf(id) === 'openai' ? 'apiKey' : 'subscription')
const modelsOf = (company: Company, a: Access): TikTokModel[] =>
  company === 'claude' ? (a === 'subscription' ? CLAUDE_SUBSCRIPTION_MODELS : CLAUDE_API_MODELS) : (a === 'subscription' ? CODEX_MODELS : OPENAI_MODELS)
/** The way in when nothing says otherwise: the subscription if it's there (or no key either). */
const defaultAccess = (company: Company, a: AIAccess): Access =>
  company === 'claude' ? (a.claudeCode || !a.anthropicKey ? 'subscription' : 'apiKey') : (a.chatgpt || !a.openaiKey ? 'subscription' : 'apiKey')
const sameLine = (list: TikTokModel[], id: string, fallback: string): string =>
  (list.find((m) => m.family === tiktokModel(id)?.family) ?? list.find((m) => m.family === fallback) ?? list[0]).id

/** Which AI writes the stories and which coding agent builds the videos; each part opens with a recommendation. */
function AIStep({ draft, patch, access }: { draft: TikTokProject; patch: Patch; access: AIAccess }): React.JSX.Element {
  const storyPick = recommendedStory(draft, access)
  const videoPick = recommendedVideo(draft, access)
  const [company, setCompany] = useState<Company>(companyOf(draft.storyModel || storyPick.modelID))
  const [storyAccess, setStoryAccess] = useState<Access>(accessOf(draft.storyModel || storyPick.modelID))
  const [videoAccess, setVideoAccess] = useState<Access>(accessOf(draft.videoModel || videoPick.modelID))
  const [allStory, setAllStory] = useState(false)
  const [allVideo, setAllVideo] = useState(false)
  const videoAgent = companyOf(draft.videoModel || videoPick.modelID) === 'openai' ? 'codex' : 'claudeCode'
  const codexReady = access.codex || access.openaiKey

  // Nothing chosen yet (or a model from an older version): start with the recommendation.
  useEffect(() => {
    const change: Partial<TikTokProject> = {}
    if (!tiktokModel(draft.storyModel)) change.storyModel = storyPick.modelID
    if (!tiktokModel(draft.videoModel)) change.videoModel = videoPick.modelID
    if (Object.keys(change).length) patch(change)
    if (change.storyModel) { setCompany(companyOf(change.storyModel)); setStoryAccess(accessOf(change.storyModel)) }
    if (change.videoModel) setVideoAccess(accessOf(change.videoModel))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storyPick.modelID, videoPick.modelID])

  const useStory = (id: string): void => { patch({ storyModel: id }); setCompany(companyOf(id)); setStoryAccess(accessOf(id)) }
  const useVideo = (id: string): void => { patch({ videoModel: id }); setVideoAccess(accessOf(id)) }

  /** A company: its recommended model when that's one of its own, else Sonnet (or Terra). */
  const chooseCompany = (option: Company): void => {
    if (option === company) return
    if (companyOf(storyPick.modelID) === option) { useStory(storyPick.modelID); return }
    const next = defaultAccess(option, access)
    setCompany(option); setStoryAccess(next)
    const list = modelsOf(option, next)
    patch({ storyModel: (list.find((m) => m.family === (option === 'claude' ? 'Sonnet' : 'Terra')) ?? list[0]).id })
  }
  /** Same model line, the other way in (Abo or API key). */
  const switchStoryAccess = (next: Access): void => {
    if (next === storyAccess) return
    setStoryAccess(next)
    patch({ storyModel: sameLine(modelsOf(company, next), draft.storyModel, company === 'claude' ? 'Sonnet' : 'Terra') })
  }
  const chooseAgent = (agent: 'claudeCode' | 'codex'): void => {
    if (agent === videoAgent) return
    const option: Company = agent === 'codex' ? 'openai' : 'claude'
    if (companyOf(videoPick.modelID) === option) { useVideo(videoPick.modelID); return }
    const next = defaultAccess(option, access)
    setVideoAccess(next)
    const list = modelsOf(option, next)
    patch({ videoModel: (list.find((m) => m.family === (option === 'claude' ? 'Opus' : 'Sol')) ?? list[0]).id })
  }
  const switchVideoAccess = (next: Access): void => {
    if (next === videoAccess) return
    setVideoAccess(next)
    const option: Company = videoAgent === 'codex' ? 'openai' : 'claude'
    patch({ videoModel: sameLine(modelsOf(option, next), draft.videoModel, option === 'claude' ? 'Opus' : 'Sol') })
  }

  const claudeStatus = access.claudeCode ? 'Abo verbunden' : access.anthropicKey ? 'API-Schlüssel hinterlegt' : 'Noch nicht verbunden'
  const openaiStatus = access.chatgpt ? 'ChatGPT-Abo verbunden (Codex)' : access.openaiKey ? 'API-Schlüssel hinterlegt' : 'Noch nicht verbunden'
  const storyAll = modelsOf(company, storyAccess)
  const videoAll = modelsOf(videoAgent === 'codex' ? 'openai' : 'claude', videoAccess)
  const storyList = allStory ? storyAll : newestOnly(storyAll, draft.storyModel)
  const videoList = allVideo ? videoAll : newestOnly(videoAll, draft.videoModel)

  return <StepFrame title="Welche KI übernimmt welche Arbeit?"
    subtitle="Piko schlägt vor, was zu deinem Projekt und zu deinen Zugängen passt – mit Blick darauf, wie viel es von deinem Abo braucht. Regie und alle Helfer, die sie anlegt, starten mit diesen Modellen.">
    <div className="col" style={{ gap: 28 }}>
      <section className="col" style={{ gap: 12 }}>
        <SectionLabel icon="quote" title="Story & Skripte" detail="Ideen, Hooks, Skripte und Sprechertexte." />
        <RecommendationCard pick={storyPick} maker={companyName(storyPick.modelID)} icon={companyOf(storyPick.modelID) === 'openai' ? 'bot' : 'sparkles'}
          chosen={draft.storyModel === storyPick.modelID} onUse={() => useStory(storyPick.modelID)} />
        <span className="muted" style={{ fontSize: 12, fontWeight: 500, marginTop: 4 }}>Oder selbst wählen</span>
        <div className="row" style={{ gap: 10, alignItems: 'stretch' }}>
          <ProviderCard icon="sparkles" title="Claude" status={claudeStatus} selected={company === 'claude'} onClick={() => chooseCompany('claude')} />
          <ProviderCard icon="bot" title="OpenAI" status={openaiStatus} selected={company === 'openai'} onClick={() => chooseCompany('openai')} />
        </div>
        <div className="row" style={{ gap: 12 }}>
          <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>Zugang</span>
          <Segmented value={storyAccess} options={accessOptions(company)} onChange={switchStoryAccess} />
        </div>
        <div className="col" style={{ gap: 6 }}>
          {storyList.map((model) => <ModelRow key={model.id} model={model} selected={draft.storyModel === model.id}
            recommended={model.id === storyPick.modelID} warning={readiness(model.id, access)} onClick={() => patch({ storyModel: model.id })} />)}
          <OlderToggle all={allStory} count={storyAll.length - newestOnly(storyAll).length} onToggle={() => setAllStory((v) => !v)} />
        </div>
      </section>

      <section className="col" style={{ gap: 12 }}>
        <SectionLabel icon="code-xml" title="Videogenerierung" detail="Ein Coding-Agent baut jedes Video als Animation im Code." />
        <p className="secondary" style={{ fontSize: 12 }}>Die Stile kommen aus Skill-Sammlungen für Claude Code: Der Agent schreibt die Animation mit dem Skill
          deines Stils und rendert sie im Format {draft.format} als MP4. Keine KI-Videogenerierung, keine Credits; bezahlt wird über dein Claude-
          oder ChatGPT-Abo oder deinen API-Schlüssel.</p>
        <RecommendationCard pick={videoPick} maker={makerText(videoPick.modelID)} icon={companyOf(videoPick.modelID) === 'openai' ? 'bot' : 'terminal'}
          chosen={draft.videoModel === videoPick.modelID} onUse={() => useVideo(videoPick.modelID)} />
        <span className="muted" style={{ fontSize: 12, fontWeight: 500, marginTop: 4 }}>Oder selbst wählen</span>
        <div className="row" style={{ gap: 10, alignItems: 'stretch' }}>
          <ProviderCard icon="terminal" title="Claude Code" status={access.claudeCode ? 'Auf diesem Computer installiert' : 'Nicht installiert'}
            selected={videoAgent === 'claudeCode'} onClick={() => chooseAgent('claudeCode')} />
          <ProviderCard icon="bot" title="OpenAI Codex" status={access.chatgpt ? 'Mit ChatGPT-Abo verbunden' : codexReady ? 'Verbunden' : 'Nicht verbunden – in den Einstellungen mit Codex verbinden'}
            selected={videoAgent === 'codex'} disabled={!codexReady} onClick={() => chooseAgent('codex')} />
        </div>
        <div className="row" style={{ gap: 12 }}>
          <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>Zugang</span>
          <Segmented value={videoAccess} options={accessOptions(videoAgent === 'codex' ? 'openai' : 'claude')} onChange={switchVideoAccess} />
        </div>
        <div className="col" style={{ gap: 6 }}>
          {videoList.map((model) => <ModelRow key={model.id} model={model} selected={draft.videoModel === model.id}
            recommended={model.id === videoPick.modelID} warning={videoReadiness(model.id, access)} onClick={() => patch({ videoModel: model.id })} />)}
          <OlderToggle all={allVideo} count={videoAll.length - newestOnly(videoAll).length} onToggle={() => setAllVideo((v) => !v)} />
        </div>
        <span className="muted" style={{ fontSize: 11 }}>{videoAgent === 'codex'
          ? 'Der Agent arbeitet im Projektordner; Codex fragt einmal pro Auftrag, ob er dort Dateien ändern und Befehle ausführen darf.'
          : 'Der Agent arbeitet im Projektordner; Befehle wie das Rendern gibst du frei.'}</span>
      </section>
    </div>
  </StepFrame>
}

function OlderToggle({ all, count, onToggle }: { all: boolean; count: number; onToggle: () => void }): React.JSX.Element | null {
  if (count <= 0) return null
  return <button className="tiktok-link" style={{ marginTop: 2 }} onClick={onToggle}>
    {all ? 'Nur die neuesten Versionen zeigen' : `Ältere Versionen zeigen (${count})`}
  </button>
}

const companyName = (id: string): string => (companyOf(id) === 'openai' ? (providerOf(id) === 'codex' ? 'OpenAI · ChatGPT-Abo' : 'OpenAI') : 'Claude')
function makerText(id: string): string {
  switch (providerOf(id)) {
    case 'codex': return 'OpenAI Codex · ChatGPT-Abo'
    case 'openai': return 'OpenAI Codex · API-Schlüssel'
    case 'anthropic': return 'Claude Code · API-Schlüssel'
    default: return 'Claude Code · Abo'
  }
}

function SectionLabel({ icon, title, detail }: { icon: string; title: string; detail: string }): React.JSX.Element {
  return <div className="row tiktok-wrap" style={{ gap: 8, alignItems: 'baseline' }}>
    <Icon name={icon} size={13} color="var(--accent)" style={{ alignSelf: 'center' }} />
    <span style={{ fontSize: 15, fontWeight: 600 }}>{title}</span>
    <span className="muted" style={{ fontSize: 12 }}>{detail}</span>
  </div>
}

/** The recommendation on top of a part: model, maker, why (with what it costs the subscription), and a button to take it. */
function RecommendationCard({ pick, maker, icon, chosen, onUse }: { pick: Recommendation; maker: string; icon: string; chosen: boolean; onUse: () => void }): React.JSX.Element {
  return <div className={`tiktok-select static row ${chosen ? 'on' : ''}`} style={{ gap: 14 }}>
    <span className="tiktok-logo big"><Icon name={icon} size={20} /></span>
    <div className="col grow" style={{ gap: 4 }}>
      <div className="row tiktok-wrap" style={{ gap: 8 }}>
        <span className="tiktok-badge">Empfohlen</span>
        <span style={{ fontSize: 14, fontWeight: 600 }}>{modelDisplayName(pick.modelID)}</span>
        <span className="muted" style={{ fontSize: 12 }}>{maker}</span>
        {usageText(pick.modelID) && <UsageMeter id={pick.modelID} />}
      </div>
      <span className="secondary" style={{ fontSize: 12 }}>{pick.reason}</span>
    </div>
    {chosen ? <span className="row" style={{ gap: 4, color: 'var(--accent)', fontSize: 12, fontWeight: 500 }}><Icon name="check" size={13} /> Gewählt</span>
      : <Button kind="primary" onClick={onUse}>Übernehmen</Button>}
  </div>
}

function ProviderCard({ icon, title, status, selected, disabled, onClick }: { icon: string; title: string; status: string; selected: boolean; disabled?: boolean; onClick: () => void }): React.JSX.Element {
  return <SelectCard selected={selected} disabled={disabled} onClick={onClick} className="row grow tiktok-provider">
    <span className="tiktok-logo"><Icon name={icon} size={18} /></span>
    <div className="col grow" style={{ gap: 2 }}>
      <span style={{ fontSize: 14, fontWeight: 500 }}>{title}</span>
      <span className="muted" style={{ fontSize: 12 }}>{status}</span>
    </div>
    {!disabled && <SelectionDot selected={selected} />}
  </SelectCard>
}

/** Four small bars: how much of the subscription's limit (or of the money) a model uses. */
function UsageMeter({ id }: { id: string }): React.JSX.Element {
  const level = usageLevel(id)
  return <span className="row tiktok-usage" title={usageText(id)} aria-label={usageText(id)}>
    <span className="bars">{[1, 2, 3, 4].map((n) => <span key={n} className={n <= level ? `on l${level}` : ''} />)}</span>
    <span>{usageText(id)}</span>
  </span>
}

function ModelRow({ model, selected, recommended, warning, onClick }: { model: TikTokModel; selected: boolean; recommended: boolean; warning: string | null; onClick: () => void }): React.JSX.Element {
  return <button className={`tiktok-modelrow ${selected ? 'on' : ''}`} aria-pressed={selected} onClick={onClick}>
    <span style={{ width: 8, height: 8, borderRadius: 4, background: model.colorHex, flex: 'none' }} />
    <span className="col grow" style={{ gap: 2, alignItems: 'flex-start', minWidth: 0 }}>
      <span className="row" style={{ gap: 6 }}>
        <span style={{ fontSize: 13, fontWeight: 500 }}>{model.name}</span>
        {recommended && <span className="tiktok-badge outline">Empfohlen</span>}
      </span>
      <span className="secondary ellipsis" style={{ fontSize: 12, maxWidth: '100%' }}>{model.blurb}</span>
      {warning && <span className="row" style={{ gap: 4, fontSize: 11, color: 'var(--waiting)' }}><Icon name="triangle-alert" size={11} /> {warning}</span>}
    </span>
    <UsageMeter id={model.id} />
    <SelectionDot selected={selected} />
  </button>
}
