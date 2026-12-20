import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Agent, Chat, Effort, Message } from '@shared/models'
import { effortLabel } from '@shared/models'
import type { ChatInfo, ContextInfo } from '@shared/api/runtime'
import { codexChatID, modelDisplayName } from '@shared/catalog'
import { invoke, modKey, useEvent, useQuery } from '@/lib/api'
import { Icon } from '@/components/Icon'
import { Modal } from '@/components/ui'
import { ModelPicker } from '@/components/ModelPicker'
import { Orb, agentMood, orbSeed, presenceOf, type OrbMood } from '@/components/Orb'
import { useLive } from '../shell/live'
import { Confirm, budgetColor, useMenu, type MenuItem } from '../shell/bits'
import { AgentEditor } from '../shell/AgentEditor'
import { VoiceStudioPanel } from '../voice/VoiceStudioPanel'
import { ComposerMic } from '../voice/ComposerMic'
import { jobProgress, JOB_LABELS, type StudioOrder, type VideoJob } from '@shared/api/video'
import { VideoStudioPanel, type StudioPrefill } from '../video/VideoStudioPanel'
import { HiggsfieldPill } from '../video/HiggsfieldPill'
import { ApprovalCard, Dots, PlanCard, RoleTag, TeamProgressCard, elapsed, useTick } from './Cards'
import { LimitRings } from './LimitRings'
import { MessageRow } from './MessageRow'
import { ImageThumb, isVideo } from './Results'
import './chat.css'

// The chat with one agent (ChatView.swift): header, messages, approvals and team cards, composer.

type Mentionable = Pick<Agent, 'id' | 'name' | 'colorHex' | 'face' | 'role'>
const maxImages = 10
const imageExt = /\.(png|jpe?g|gif|webp|heic|heif|bmp|tiff?)$/i

export function ChatView({ agentId }: { agentId: string }): React.JSX.Element {
  const agent = useQuery(() => invoke('db.agents.get', agentId), ['agents'], [agentId])
  const everyone = useQuery(() => invoke('db.agents.list'), ['agents']) ?? []
  const chats = useQuery(() => invoke('db.chats.list', agentId), ['chats'], [agentId])
  const [chatId, setChatId] = useState<string | null>(null)
  const sorted = useMemo(() => [...(chats ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [chats])
  const current: Chat | null = sorted.find((c) => c.id === chatId) ?? (chatId === 'new' ? null : sorted[0] ?? null)
  const messages = useQuery<Message[]>(() => (current ? invoke('db.messages.list', current.id) : Promise.resolve([])), ['messages'], [current?.id]) ?? []
  const live = useLive()
  const state = live[agentId]
  const busy = !!state?.busy
  const [stream, setStream] = useState<Record<string, string>>({})
  useEffect(() => setStream({}), [current?.id])
  useEvent('runtime.stream', (e) => { if (e.agentId === agentId && e.chatId === current?.id) setStream((s) => ({ ...s, [e.messageId]: e.text })) })
  useEvent('app.navigate', (n) => { if (n.agentId === agentId && n.chatId) setChatId(n.chatId) })

  const [info, setInfo] = useState<ChatInfo | null>(null)
  const loadInfo = useCallback(() => { void invoke('runtime.chatInfo', agentId).then(setInfo) }, [agentId])
  useEffect(loadInfo, [loadInfo, agent?.modelID])
  useEvent('db.changed', (c) => { if (c.table === 'settings' || c.table === 'messages') loadInfo() })

  const [ctx, setCtx] = useState<ContextInfo | null>(null)
  useEffect(() => { if (current) void invoke('runtime.context', agentId, current.id).then(setCtx); else setCtx(null) }, [agentId, current?.id, messages.length, busy, agent?.modelID])

  const [draft, setDraft] = useState('')
  const [studioReferences, setStudioReferences] = useState<string[]>([])
  const [studioPrefill, setStudioPrefill] = useState<StudioPrefill | null>(null)
  const [studioJob, setStudioJob] = useState<VideoJob | null>(null)
  const clearStudioPrefill = useCallback(() => setStudioPrefill(null), [])
  useEvent('video.studio.job', (event) => { if (event.agentId === agentId) setStudioJob(event.job) })
  useEffect(() => {
    let current = true
    void invoke('video.studio.job', agentId).then((job) => { if (current) setStudioJob(job) }).catch(() => undefined)
    return () => { current = false }
  }, [agentId])
  const chatVideos = useMemo(() => [...new Set(messages.slice().reverse().flatMap((message) => message.images.filter(isVideo)))], [messages])
  const [images, setImages] = useState<string[]>([])
  const [files, setFiles] = useState<string[]>([])
  const [dropping, setDropping] = useState(false)
  const [editing, setEditing] = useState(false)
  const [pickingModel, setPickingModel] = useState(false)
  const [modelProblem, setModelProblem] = useState<string | null>(null)
  const [savingModel, setSavingModel] = useState(false)
  const modelButton = useRef<HTMLButtonElement>(null)
  const modelWrite = useRef(false)
  const [deleting, setDeleting] = useState<Chat | null>(null)
  const [dismissed, setDismissed] = useState<{ chat: string; tokens: number } | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const { menu, openBelow, openAt } = useMenu()
  const input = useRef<HTMLTextAreaElement>(null)

  // MARK: Scrolling: follow new rows and the streaming answer while near the bottom.
  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const onScroll = (): void => { const s = scroller.current; if (s) pinned.current = s.scrollHeight - s.scrollTop - s.clientHeight < 80 }
  useLayoutEffect(() => { pinned.current = true }, [current?.id])
  useLayoutEffect(() => {
    const s = scroller.current
    if (s && pinned.current) s.scrollTop = s.scrollHeight
  })

  // The field was locked while working: put the cursor back.
  useEffect(() => { if (!busy) input.current?.focus() }, [busy, agentId])
  useEffect(() => {
    const k = (e: KeyboardEvent): void => { if ((e.metaKey || e.ctrlKey) && e.key === '.') { e.preventDefault(); void invoke('runtime.stop', agentId) } }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [agentId])

  const mentionable = useQuery<Mentionable[]>(() => invoke('runtime.mentionable', agentId), ['agents'], [agentId]) ?? []
  const [mention, setMention] = useState<{ query: string; start: number; selected: number } | null>(null)
  const suggestions = mention ? [
    ...(info?.hasVideoStudio ? studioReferences.map((name) => ({ name, agent: null })) : []),
    ...mentionable.map((agent) => ({ name: agent.name, agent }))
  ].filter((item) => item.name.toLowerCase().startsWith(mention.query.toLowerCase())).slice(0, 6) : []

  // Grows up to about ten lines, then scrolls.
  useLayoutEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(216, el.scrollHeight)}px`
  })

  if (!agent) return <div className="panel grow" />

  // With auto-read on, the answer isn't streamed: it appears with the voice.
  const holdingBack = busy && agent.speakReplies
  const lastUser = messages.map((m) => m.role).lastIndexOf('user')
  const visible = holdingBack ? messages.filter((m, i) => i <= lastUser || m.role !== 'assistant') : messages
  const mood: OrbMood = !state?.mood || state.mood === 'idle'
    ? (draft && agent.status !== 'paused' ? 'listening' : agentMood(agent.status, null))
    : (state.mood as OrbMood)
  const presence = presenceOf(mood)
  const error = state?.error ?? (localError ? { message: localError, needsKey: false } : null)
  const usesSubscription = !!info?.usesSubscription
  const budgetFraction = agent.monthlyBudgetUSD > 0 ? (info?.spentThisMonth ?? 0) / agent.monthlyBudgetUSD : 0
  const contextPercent = Math.round((ctx?.fraction ?? 0) * 100)
  const contextLabel = (ctx?.fraction ?? 0) > 0 && contextPercent < 1 ? '< 1 %' : `${contextPercent} %`
  const canSummarize = !!ctx?.canSummarize && !busy && messages[messages.length - 1]?.role !== 'system'
  const showSummaryOffer = canSummarize && !!ctx?.needsSummary && !error && !state?.approval && !state?.plan
    && !(dismissed && dismissed.chat === current?.id && (ctx?.tokens ?? 0) < dismissed.tokens + 50_000)
  const canSend = !busy && !studioJob && (!!draft.trim() || images.length > 0 || files.length > 0)

  // MARK: Actions

  const send = async (): Promise<void> => {
    if (!canSend) return
    let text = draft.trim()
    if (files.length) {
      const list = files.map((f) => `📎 ${f}`).join('\n')
      text = text ? `${text}\n\n${list}` : `Ich habe dir Dateien gegeben:\n${list}`
    }
    const pics = images
    setDraft(''); setImages([]); setFiles([]); setMention(null); setLocalError(null)
    pinned.current = true
    const r = await invoke('runtime.send', { agentId, chatId: current?.id ?? null, text, images: pics })
    setChatId(r.chatId)
  }

  const attachPaths = async (paths: string[]): Promise<void> => {
    if (!paths.length) return
    try {
      const r = await invoke('runtime.importAttachments', agentId, paths)
      setImages((l) => [...l, ...r.images].slice(0, maxImages))
      setFiles((l) => [...l, ...r.files])
      input.current?.focus()
    } catch (e) { setLocalError(`Datei konnte nicht übernommen werden: ${e instanceof Error ? e.message : String(e)}`) }
  }

  const attachBlob = async (blob: Blob): Promise<void> => {
    const ext = blob.type.includes('jpeg') ? 'jpg' : blob.type.split('/')[1] || 'png'
    try {
      const path = await invoke('runtime.saveAttachment', agentId, new Uint8Array(await blob.arrayBuffer()), ext)
      setImages((l) => [...l, path].slice(0, maxImages))
    } catch (e) { setLocalError(e instanceof Error ? e.message : String(e)) }
  }

  const pickFiles = async (): Promise<void> => attachPaths(await invoke('app.pickFiles', { title: 'Bilder oder Dateien anhängen', multiple: true }))

  const onPaste = (e: React.ClipboardEvent): void => {
    if (busy) return
    const pics = [...e.clipboardData.items].filter((i) => i.kind === 'file' && i.type.startsWith('image/')).map((i) => i.getAsFile()).filter((f): f is File => !!f)
    if (!pics.length) return
    e.preventDefault()
    pics.slice(0, maxImages).forEach((f) => void attachBlob(f))
  }

  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    setDropping(false)
    if (busy) return
    const list = [...e.dataTransfer.files]
    const paths: string[] = []
    for (const f of list) {
      const p = window.piko.pathForFile(f)
      if (p) paths.push(p)
      else if (f.type.startsWith('image/') || imageExt.test(f.name)) void attachBlob(f)
    }
    void attachPaths(paths)
  }

  const removeImage = (p: string): void => { setImages((l) => l.filter((x) => x !== p)); void invoke('runtime.discardAttachment', agentId, p) }

  const updateMention = (text: string, caret: number): void => {
    const m = /(^|\s)@([\p{L}\d_.-]*)$/u.exec(text.slice(0, caret))
    setMention(m && (mentionable.length || (info?.hasVideoStudio && studioReferences.length)) ? { query: m[2], start: caret - m[2].length - 1, selected: 0 } : null)
  }
  const insertMention = (name: string, start?: number): void => {
    const el = input.current
    const caret = el?.selectionStart ?? draft.length
    const from = start ?? caret
    const text = `${start === undefined && from > 0 && !/\s/.test(draft[from - 1]) ? ' ' : ''}@${name} `
    setDraft(draft.slice(0, from) + text + draft.slice(start === undefined ? el?.selectionEnd ?? caret : caret))
    setMention(null)
    requestAnimationFrame(() => { el?.setSelectionRange(from + text.length, from + text.length); el?.focus() })
  }

  const sendStudioOrder = async (order: StudioOrder): Promise<void> => {
    const result = await invoke('video.studio.send', agentId, order, current?.id)
    setChatId(result.chatId)
    setDraft((text) => text.trim() === order.note ? '' : text)
    setLocalError(null)
    setMention(null)
    pinned.current = true
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (suggestions.length && mention) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const d = e.key === 'ArrowDown' ? 1 : -1
        setMention({ ...mention, selected: (mention.selected + d + suggestions.length) % suggestions.length })
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insertMention(suggestions[Math.min(mention.selected, suggestions.length - 1)].name, mention.start); return }
      if (e.key === 'Escape') { e.preventDefault(); setMention(null); return }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() }
  }

  const chatMenu = (el: HTMLElement): void => {
    const items: MenuItem[] = [{ label: 'Neuer Chat', icon: 'square-pen', onClick: () => { setChatId('new'); input.current?.focus() } }]
    if (sorted.length) {
      items.push({ separator: true })
      for (const c of sorted.slice(0, 30)) items.push({ label: c.title, checked: c.id === current?.id, onClick: () => setChatId(c.id) })
      items.push({ separator: true }, { label: 'Diesen Chat löschen …', icon: 'trash-2', danger: true, disabled: busy || !current, onClick: () => setDeleting(current) })
    }
    openBelow(el, items)
  }

  const closeModelPicker = (): void => {
    setPickingModel(false)
    requestAnimationFrame(() => modelButton.current?.focus())
  }

  const changeModel = async (patch: { modelID?: string; effort?: Effort }): Promise<void> => {
    if (modelWrite.current) return
    modelWrite.current = true
    setSavingModel(true)
    setModelProblem(null)
    try {
      if (!await invoke('db.agents.patch', agentId, patch)) throw new Error('Diesen Agenten gibt es nicht mehr.')
    } catch (error) {
      setModelProblem(error instanceof Error ? error.message : String(error))
    } finally {
      modelWrite.current = false
      setSavingModel(false)
    }
  }

  const summarize = (): void => { if (current) void invoke('runtime.summarize', agentId, current.id) }
  const openSettings = (): void => { void invoke('app.showMainWindow', { section: 'settings' }) }

  // MARK: Pieces

  const helpers = (state?.helpers ?? []).map((id) => everyone.find((a) => a.id === id)).filter((a): a is Agent => !!a)
  const workingIndicator = (): React.JSX.Element => {
    const helper = helpers[0]
    const actor = helper ?? agent
    const actorState = live[actor.id]
    const actorMood = (actorState?.mood ?? 'thinking') as OrbMood
    const waiting = !!state?.approval || !!state?.plan
    let what: string
    if (waiting) what = 'wartet auf deine Freigabe'
    else if (helpers.length > 1) what = 'arbeiten gleichzeitig an ihren Aufträgen …'
    else if ((actorState?.step) && (actorMood === 'tool' || helper)) what = actorState.step
    else what = actorMood === 'writing' ? (holdingBack ? 'formuliert die Antwort …' : 'schreibt …') : actorMood === 'tool' ? 'arbeitet …' : 'denkt nach …'
    const start = state?.startedAt ?? actorState?.startedAt
    return (
      <div className="card row chat-enter" style={{ padding: '8px 12px', gap: 12 }}>
        <div className="row" style={{ gap: 0 }}>
          {(helpers.length ? helpers.slice(0, 3) : [agent]).map((a, i) => (
            <span key={a.id} style={{ marginLeft: i ? -10 : 0, display: 'inline-flex' }}>
              <Orb color={a.colorHex} face={a.face} mood={(live[a.id]?.mood ?? 'thinking') as OrbMood} size={30} seed={orbSeed(a.id)} />
            </span>
          ))}
        </div>
        <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
          {helpers.length > 1 && <div style={{ fontWeight: 500 }}>{helpers.map((h) => h.name).join(', ')} arbeiten für {agent.name}</div>}
          {helpers.length === 1 && <div style={{ fontWeight: 500 }}>{helper.name} arbeitet für {agent.name}</div>}
          <div className="row muted" style={{ gap: 7, fontSize: helper ? 12.5 : 14, minWidth: 0 }}>
            <span className="ellipsis">{!waiting && what.endsWith(' …') ? what.slice(0, -2) : what}</span>
            {!waiting && <Dots />}
          </div>
        </div>
        {start && <span className="muted figure" style={{ fontSize: 12 }} title={`Arbeitet seit ${new Date(start).toLocaleTimeString('de-DE', { timeStyle: 'short' })} – ${modKey()}. stoppt`}>{elapsed(start)}</span>}
      </div>
    )
  }

  const banner = (icon: string, iconColor: string, text: React.ReactNode, actions: React.ReactNode, onClose: () => void): React.JSX.Element => (
    <div className="card row chat-enter" style={{ padding: '12px 16px', gap: 10, alignItems: 'flex-start' }}>
      <Icon name={icon} size={15} color={iconColor} style={{ marginTop: 2, flex: 'none' }} />
      <div className="grow selectable" style={{ fontSize: 13 }}>{text}</div>
      {actions}
      <button className="icon-btn" style={{ width: 20, height: 20 }} onClick={onClose} aria-label="Hinweis schließen"><Icon name="x" size={12} /></button>
    </div>
  )
  const link = (label: string, onClick: () => void): React.JSX.Element => (
    <button onClick={onClick} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--accent)', fontWeight: 500, fontSize: 13, flex: 'none' }}>{label}</button>
  )

  const summaryText = (): string => {
    const rest = 'Eine Zusammenfassung macht jede weitere Antwort günstiger – der Verlauf bleibt sichtbar.'
    if ((ctx?.fraction ?? 0) >= 0.8) return `Dieser Chat ist zu ${contextPercent} % voll. ${rest}`
    return `Dieser Chat ist schon rund ${Math.floor((ctx?.tokens ?? 0) / 1000).toLocaleString('de-DE')}.000 Tokens lang, und jede Antwort schickt ihn ganz mit. ${rest}`
  }

  const team = state?.team ?? null
  const plan = state?.plan ?? null
  const approval = state?.approval ?? null
  const actorFace = (id: string): string => everyone.find((a) => a.id === id)?.face ?? 'classic'
  const lastIsUser = messages[messages.length - 1]?.role === 'user'

  return (
    <div className="panel grow col" style={{ position: 'relative', minWidth: 0, gap: 0 }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); if (!busy) setDropping(true) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false) }}
      onDrop={onDrop}>
      {/* Header */}
      <div className="row drag" style={{ padding: '12px 20px', gap: 12, borderBottom: '1px solid var(--hairline)', minHeight: 72 }}>
        <Orb color={agent.colorHex} face={agent.face} mood={mood} size={42} gaze seed={orbSeed(agent.id)} />
        <div className="col" style={{ gap: 4, minWidth: 0, flex: '1 1 auto' }}>
          <div className="row" style={{ gap: 8, minWidth: 0 }}>
            <span className="display ellipsis" style={{ fontSize: 19 }}>{agent.name}</span>
            {agent.role && <span className="header-role"><RoleTag text={agent.role} /></span>}
          </div>
          <div className="row" style={{ gap: 6, fontSize: 12, color: presence.color }}>
            <span style={{ width: 6, height: 6, borderRadius: 3, background: presence.color }} />
            <span className="ellipsis">{presence.label}</span>
          </div>
        </div>
        <div className="row no-drag" style={{ gap: 8, flex: 'none' }}>
          <button className="pill" onClick={(e) => chatMenu(e.currentTarget)} title={`Chats von ${agent.name}`}>
            <Icon name="messages-square" size={14} />{sorted.length}
          </button>
          <button className="pill" ref={modelButton} aria-haspopup="dialog" aria-expanded={pickingModel}
            onClick={() => { setModelProblem(null); setPickingModel(true) }} title={`Modell und Gründlichkeit: ${modelDisplayName(agent.modelID)} · ${effortLabel[agent.effort]}`}>
            <span style={{ color: 'var(--text)' }}>{modelDisplayName(agent.modelID)}</span>
            <span className="muted">· {effortLabel[agent.effort]}</span>
            <Icon name="chevron-down" size={12} color="var(--muted)" />
          </button>
          <button className="pill" onClick={canSummarize ? summarize : undefined}
            onContextMenu={(e) => openAt(e, [{ label: 'Chat jetzt zusammenfassen', icon: 'text-quote', disabled: !canSummarize, onClick: summarize }])}
            title={`Kontext: wie voll das Gedächtnis dieses Chats ist (${contextLabel}). Rechtsklick zum Zusammenfassen.`}>
            Kontext
            <span style={{ width: 38, height: 6, borderRadius: 3, background: 'rgba(255,255,255,0.12)', overflow: 'hidden', display: 'inline-block' }}>
              <span style={{ display: 'block', height: '100%', width: `${Math.max(8, contextPercent)}%`, borderRadius: 3, background: ctx?.needsSummary ? 'var(--waiting)' : 'var(--thinking)' }} />
            </span>
            <span style={{ color: 'var(--text)', fontWeight: 500 }}>{contextLabel}</span>
          </button>
          {usesSubscription
            ? <LimitRings compact={!!info?.hasVideoStudio} />
            : agent.modelID === codexChatID ? null : (
              <span className="pill" title={budgetFraction >= 1 ? 'Monatsbudget erreicht – neue Anfragen sind gestoppt' : `Verbrauch diesen Monat / Budget (${Math.round(budgetFraction * 100)} %)`}>
                <Icon name={budgetFraction >= 1 ? 'octagon-alert' : budgetFraction >= 0.8 ? 'triangle-alert' : 'circle-dollar-sign'} size={14} color={budgetColor(budgetFraction)} />
                <span style={{ color: 'var(--text)', fontWeight: 500 }}>{(info?.spentThisMonth ?? 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $</span>
                <span>/ {agent.monthlyBudgetUSD.toLocaleString('de-DE', { maximumFractionDigits: 2 })} $</span>
              </span>
            )}
          {info?.hasVideoStudio && <HiggsfieldPill compact={usesSubscription} />}
          <button className="pill" style={{ width: 32, padding: 0, justifyContent: 'center', borderRadius: 16 }} onClick={() => setEditing(true)} title="Agent bearbeiten" aria-label="Agent bearbeiten">
            <Icon name="sliders-horizontal" size={14} />
          </button>
        </div>
      </div>

      {/* Messages */}
      <div className="chat-scroll" ref={scroller} onScroll={onScroll}>
        <div className="chat-column">
          {messages.length === 0 && (
            <div className="col" style={{ alignItems: 'center', gap: 12, paddingTop: 80, textAlign: 'center' }}>
              <Orb color={agent.colorHex} face={agent.face} mood="idle" size={72} gaze seed={orbSeed(agent.id)} />
              <div className="display" style={{ fontSize: 18, marginTop: 6 }}>Neuer Chat mit {agent.name}</div>
              <div className="muted" style={{ maxWidth: 420, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{agent.systemPrompt || agent.role}</div>
            </div>
          )}
          {visible.map((m) => <MessageRow key={m.id} m={m} agent={agent} streamText={stream[m.id]} onVideo={info?.hasVideoStudio ? setStudioPrefill : undefined} />)}
          {busy && team && team.phase !== 'planning' && <TeamProgressCard team={team} />}
          {busy && workingIndicator()}
        </div>
      </div>

      {/* Composer */}
      <div style={{ maxWidth: 760, width: '100%', margin: '0 auto', padding: '12px 24px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {plan && team && <PlanCard plan={plan} team={team} actorColor={team.colorHex} face={actorFace(plan.actorId)}
          onHold={(h) => void invoke('runtime.holdPlan', agentId, h)}
          onDecide={(d) => { void invoke('runtime.decidePlan', agentId, d); if (d === 'adjust') input.current?.focus() }} />}
        {approval && <ApprovalCard approval={approval} face={actorFace(approval.actorId)} onDecide={(d) => void invoke('runtime.decide', agentId, d)} />}
        {images.length > 0 && (
          <div className="row" style={{ gap: 8, padding: '6px 6px 0', overflowX: 'auto' }}>
            {images.map((p) => (
              <div key={p} style={{ position: 'relative', flex: 'none' }}>
                <ImageThumb path={p} width={64} height={64} />
                <button onClick={() => removeImage(p)} aria-label="Bild entfernen" style={{ position: 'absolute', top: -5, right: -5, width: 18, height: 18, borderRadius: 9, border: '1px solid rgba(255,255,255,0.25)', background: 'rgba(0,0,0,0.7)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}>
                  <Icon name="x" size={9} />
                </button>
              </div>
            ))}
          </div>
        )}
        {files.length > 0 && (
          <div className="row" style={{ gap: 6, overflowX: 'auto' }}>
            {files.map((f) => (
              <span key={f} className="pill" style={{ height: 28, fontSize: 12 }}>
                <Icon name="file" size={12} />{f.split('/').pop()}
                <button className="icon-btn" style={{ width: 16, height: 16 }} onClick={() => setFiles((l) => l.filter((x) => x !== f))} aria-label="Anhang entfernen"><Icon name="x" size={10} /></button>
              </span>
            ))}
          </div>
        )}
        {error && banner('triangle-alert', 'var(--error)', error.message,
          error.needsKey ? link('Einstellungen', openSettings) : current && lastIsUser && !busy ? link('Nochmal', () => { setLocalError(null); void invoke('runtime.respond', agentId, current.id) }) : null,
          () => { setLocalError(null); void invoke('runtime.clearError', agentId) })}
        {info?.hasVideoStudio && <VideoStudioPanel agentId={agentId} note={draft} disabled={busy || agent.status === 'paused'}
          hidden={!!studioJob} prefill={studioPrefill} onPrefill={clearStudioPrefill} onReferences={setStudioReferences}
          onMention={insertMention} chatVideos={chatVideos} onGenerate={sendStudioOrder} />}
        {studioJob && <VideoJobBar job={studioJob} onStop={() => void invoke('runtime.stop', agentId)} />}
        {agent.voiceStudio && <VoiceStudioPanel agentId={agentId} />}
        {showSummaryOffer && current && banner('text-quote', 'var(--secondary)', summaryText(), link('Zusammenfassen', summarize),
          () => setDismissed({ chat: current.id, tokens: ctx?.tokens ?? 0 }))}
        {suggestions.length > 0 && mention && (
          <div className="card" style={{ padding: 4, alignSelf: 'flex-start', minWidth: 220 }}>
            {suggestions.map(({ name, agent: target }, i) => (
              <button key={target?.id ?? name} className={`list-row ${i === mention.selected ? 'active' : ''}`} style={{ width: '100%', border: 'none', background: i === mention.selected ? 'var(--raised)' : 'transparent', padding: '6px 8px' }}
                onMouseDown={(e) => { e.preventDefault(); insertMention(name, mention.start) }}>
                {target ? <Orb color={target.colorHex} face={target.face} size={18} animated={false} seed={orbSeed(target.id)} /> : <Icon name="paperclip" size={14} />}
                <span style={{ fontWeight: 500 }}>{name}</span>
                <span className="muted ellipsis" style={{ fontSize: 12 }}>{target?.role ?? 'Studio-Referenz'}</span>
              </button>
            ))}
          </div>
        )}
        <div className="composer" style={{ boxShadow: busy ? 'inset 0 0 0 999px rgba(0,0,0,0.18)' : undefined }}>
          <div className="row" style={{ alignItems: 'flex-end', gap: 6 }}>
            <textarea ref={input} rows={1} value={draft} disabled={busy}
              placeholder={busy ? `${agent.name} arbeitet … ${modKey()}. stoppt` : `Nachricht an ${agent.name} – @ für ${info?.hasVideoStudio ? 'Agenten und Referenzen' : 'Agenten'}, ⇧↩ für neue Zeile`}
              onChange={(e) => { setDraft(e.target.value); updateMention(e.target.value, e.target.selectionStart) }}
              onKeyDown={onKeyDown} onPaste={onPaste} onBlur={() => setTimeout(() => setMention(null), 100)} />
            <button className="icon-btn" disabled={busy} onClick={() => void pickFiles()} title={`Bilder oder Dateien anhängen – Bilder kannst du auch mit ${modKey()}V einfügen`} aria-label="Dateien anhängen">
              <Icon name="paperclip" size={16} />
            </button>
            <ComposerMic disabled={busy} onText={(t) => setDraft((d) => (d.trim() ? `${d.trimEnd()} ${t}` : t))} />
            {busy
              ? <button className="send-btn stop" onClick={() => void invoke('runtime.stop', agentId)} title={`Antwort stoppen (${modKey()}.)`} aria-label="Antwort stoppen"><Icon name="square" size={12} fill="currentColor" /></button>
              : <button className={`send-btn ${canSend ? 'ready' : ''}`} disabled={!canSend} onClick={() => void send()} title="Senden (↩)" aria-label="Senden"><Icon name="arrow-up" size={16} /></button>}
          </div>
        </div>
        <div className="row muted" style={{ gap: 6, fontSize: 12, justifyContent: 'center' }}>
          {modelDisplayName(agent.modelID)} · {effortLabel[agent.effort]}
        </div>
      </div>

      {dropping && <div className="drop-overlay">Loslassen, um Dateien an {agent.name} zu geben</div>}
      {menu}
      {pickingModel && <Modal onClose={closeModelPicker} width={570}>
        <ModelPicker name={agent.name} modelID={agent.modelID} effort={agent.effort} saving={savingModel} problem={modelProblem}
          onChange={(patch) => void changeModel(patch)} onClose={closeModelPicker} />
      </Modal>}
      {editing && <AgentEditor target={{ kind: 'edit', agent }} onClose={() => setEditing(false)} onCreate={() => undefined} />}
      {deleting && <Confirm title={`„${deleting.title}“ löschen?`} message="Alle Nachrichten dieses Chats werden gelöscht. Das lässt sich nicht rückgängig machen."
        action="Chat löschen" onClose={() => setDeleting(null)}
        onConfirm={() => { if (deleting.id === current?.id) setChatId(null); void invoke('db.chats.delete', deleting.id) }} />}
    </div>
  )
}

/** Video studio generation at work (VideoProgressBar): stage, a bar against the model's typical time, stop. */
function VideoJobBar({ job, onStop }: { job: VideoJob; onStop: () => void }): React.JSX.Element {
  useTick()
  const fraction = jobProgress(job)
  const label = job.stage === 'generating' ? `${job.modelName} erzeugt das Video` : JOB_LABELS[job.stage]
  return (
    <div className="card chat-enter" style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="row" style={{ gap: 8, fontSize: 13 }}>
        <Icon name="clapperboard" size={14} color="var(--secondary)" />
        <span className="grow">{label}</span>
        <span className="muted figure" style={{ fontSize: 12 }}>{elapsed(job.started)}</span>
        <button className="btn small" onClick={onStop}>Stoppen</button>
      </div>
      <div style={{ height: 4, borderRadius: 2, background: 'var(--raised)', overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${fraction * 100}%`, background: 'var(--accent)', transition: 'width 1s linear' }} />
      </div>
    </div>
  )
}
