import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { quickChatTitle } from '@shared/api/shell'
import { newChat, type Message } from '@shared/models'
import { Icon } from '@/components/Icon'
import { Orb, orbSeed, type OrbMood } from '@/components/Orb'
import { invoke, isMac, useEvent, useQuery } from '@/lib/api'
import { useLive } from './live'

// The quick window (QuickPanel.swift): a shortcut from anywhere, ask Piko, read the answer, done.
// Writes into Piko's chat "⚡ Schnellfenster"; shows this round's questions and answers.

/** Start of this round (module state: the window stays loaded between uses). */
let shownSince = 0
let lastUsed = 0

export function QuickPanel(): React.JSX.Element {
  const card = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState('')
  const [since, setSince] = useState(shownSince)
  const [stream, setStream] = useState<{ messageId: string; text: string } | null>(null)
  const live = useLive()
  const agents = useQuery(() => invoke('db.agents.list'), ['agents'])
  const piko = agents?.find((a) => a.isMain) ?? null
  const chats = useQuery(() => (piko ? invoke('db.chats.list', piko.id) : Promise.resolve([])), ['chats'], [piko?.id])
  const chat = chats?.find((c) => c.title === quickChatTitle) ?? null
  const msgs = useQuery(() => (chat ? invoke('db.messages.list', chat.id) : Promise.resolve([] as Message[])), ['messages'], [chat?.id]) ?? []
  const state = piko ? live[piko.id] : undefined
  const busy = !!state?.busy
  const error = state?.error ?? null

  // This window is see-through around the card.
  useEffect(() => {
    for (const el of [document.documentElement, document.body, document.getElementById('root')]) if (el) el.style.background = 'transparent'
  }, [])

  useEvent('shell.quick.shown', ({ fresh }) => {
    // A new round after a while away; a quick follow-up keeps the last answer visible.
    if (fresh) { shownSince = Date.now(); setSince(shownSince) }
    requestAnimationFrame(() => field.current?.focus())
  })
  useEvent('runtime.stream', (s) => { if (chat && s.chatId === chat.id) setStream({ messageId: s.messageId, text: s.text }) })
  useEffect(() => { if (!busy) setStream(null) }, [busy])

  const shown = msgs.filter((m) => new Date(m.createdAt).getTime() >= since && (m.role === 'user' || m.role === 'assistant'))
    .map((m) => (stream && m.id === stream.messageId ? { ...m, text: stream.text } : m))
  if (stream && !shown.some((m) => m.id === stream.messageId) && stream.text) {
    shown.push({ id: stream.messageId, role: 'assistant', text: stream.text } as Message)
  }
  const last = shown.at(-1)
  const waiting = busy && (!last || last.role !== 'assistant' || !last.text)

  // The window is as tall as the card, so the see-through rest doesn't catch clicks.
  useLayoutEffect(() => {
    const el = card.current
    if (!el) return
    const report = (): void => { void invoke('shell.quick.resize', el.getBoundingClientRect().height).catch(() => {}) }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [last?.text.length, shown.length])

  const close = (): void => { lastUsed = Date.now(); void invoke('shell.quick.hide') }
  const openInWindow = (): void => { if (piko && chat) void invoke('shell.openMain', { section: 'chats', agentId: piko.id, chatId: chat.id }) }

  async function send(): Promise<void> {
    const text = draft.trim()
    if (!text || !piko || busy) return
    let c = chat
    if (!c) c = await invoke('db.chats.put', newChat({ agentId: piko.id, title: quickChatTitle }))
    if (Date.now() - lastUsed > 5 * 60_000 && shown.length === 0) { shownSince = Date.now() - 1000; setSince(shownSince) }
    setDraft('')
    lastUsed = Date.now()
    try { await invoke('runtime.send', { agentId: piko.id, chatId: c.id, text }) } catch (e) { console.error(e) }
  }

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); openInWindow() }
    else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() }
  }
  useEffect(() => {
    const k = (e: KeyboardEvent): void => { if (e.key === 'Escape') close() }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [])

  const mood: OrbMood = (state && state.mood !== 'idle' ? state.mood : null) ?? (draft ? 'listening' : 'idle')
  const rows = Math.min(4, Math.max(1, draft.split('\n').length))

  return (
    <div ref={card} className="drag" style={{
      width: '100%', background: 'var(--panel)', border: '1px solid rgba(237,237,237,0.10)', borderRadius: 20, overflow: 'hidden'
    }}>
      <div className="row" style={{ gap: 16, padding: '16px 20px' }}>
        {piko && <div style={{ width: 38, height: 38, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
          <Orb color={piko.colorHex} face={piko.face} seed={orbSeed(piko.id)} mood={mood} size={34} gaze />
        </div>}
        <textarea ref={field} className="no-drag" autoFocus rows={rows} value={draft} placeholder="Frag Piko …" onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey}
          style={{ flex: 1, resize: 'none', background: 'transparent', border: 'none', outline: 'none', fontSize: 20, lineHeight: 1.35, color: 'var(--text)', padding: 0 }} />
        {busy && piko && (
          <button className="no-drag" title="Antwort stoppen" onClick={() => void invoke('runtime.stop', piko.id)} style={{
            width: 30, height: 30, borderRadius: 15, border: 'none', background: 'rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none'
          }}><Icon name="square" size={11} fill="currentColor" /></button>
        )}
      </div>

      {(shown.length > 0 || error || waiting) && <>
        <div style={{ height: 1, background: 'var(--hairline)' }} />
        <div className="no-drag selectable" style={{ maxHeight: 340, overflow: 'auto', padding: '16px 24px' }}>
          <div className="col" style={{ gap: 16 }}>
            {shown.map((m) => m.role === 'user'
              ? <div key={m.id} className="muted" style={{ fontSize: 14, fontWeight: 500, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{m.text}</div>
              : <div key={m.id} className="quick-md" style={{ fontSize: 14, lineHeight: 1.55 }}><ReactMarkdown remarkPlugins={[remarkGfm]}>{m.text}</ReactMarkdown></div>)}
            {waiting && <Loader label="denkt nach" />}
            {error && <div className="row" style={{ gap: 6, color: 'var(--error)', fontSize: 13 }}><Icon name="triangle-exclamation-point" size={14} />{error.message}</div>}
            <div ref={end} style={{ height: 1 }} />
          </div>
        </div>
      </>}

      <div className="row" style={{ gap: 16, padding: '10px 20px', background: 'rgba(255,255,255,0.03)' }}>
        <Hint keys="↩" text="Senden" />
        <Hint keys="esc" text="Schließen" />
        <div className="grow" />
        {chat && shown.length > 0 && (
          <button className="no-drag" onClick={openInWindow} style={{ border: 'none', background: 'transparent', padding: 0 }}>
            <Hint keys={isMac() ? '⌘↩' : 'Strg+↩'} text="Im Fenster öffnen" />
          </button>
        )}
      </div>
    </div>
  )
}

function Hint({ keys, text }: { keys: string; text: string }): React.JSX.Element {
  return (
    <span className="row muted" style={{ gap: 6, fontSize: 12 }}>
      <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 11, padding: '2px 6px', borderRadius: 5, background: 'rgba(255,255,255,0.08)' }}>{keys}</span>
      {text}
    </span>
  )
}

/** AILoader (dots) with an elapsed counter. */
function Loader({ label }: { label: string }): React.JSX.Element {
  const [start] = useState(() => performance.now())
  const [now, setNow] = useState(start)
  useEffect(() => { const t = setInterval(() => setNow(performance.now()), 100); return () => clearInterval(t) }, [])
  const t = (now - start) / 1000
  const pulse = (delay: number): number => 0.3 + 0.7 * (0.5 - 0.5 * Math.cos(2 * Math.PI * ((t - delay) / 1.2)))
  return (
    <div className="row muted" style={{ gap: 8, fontSize: 13 }}>
      <span>{label}</span>
      <span className="row" style={{ gap: 3 }}>{[0, 1, 2].map((i) => <span key={i} style={{ width: 4, height: 4, borderRadius: 2, background: 'currentColor', opacity: pulse(i * 0.2) }} />)}</span>
      <span className="figure" style={{ opacity: 0.6 }}>{t.toFixed(1)}s</span>
    </div>
  )
}
