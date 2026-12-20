import { memo, useState } from 'react'
import type { Agent, Message } from '@shared/models'
import { modelDisplayName } from '@shared/catalog'
import { invoke } from '@/lib/api'
import { Icon } from '@/components/Icon'
import { Orb, orbSeed } from '@/components/Orb'
import { studioOrderFromDetail } from '@shared/api/video'
import { StudioOrderCard } from '../video/StudioOrderCard'
import type { StudioPrefill } from '../video/VideoStudioPanel'
import { SpeakButton } from '../voice/SpeakButton'
import { DiffText, Markdown } from './Markdown'
import { ImageGallery, ImageThumb, ResultCardGrid, VoiceNoteList, cardsMarker, isAudio, resultCardsFrom } from './Results'

// One message in the chat (MessageRow in ChatView.swift).

/** Tool rows of a helper agent store its colour as "orb:#RRGGBB" ("ghost:" in rows saved before the orb redesign). */
const orbColor = (icon: string): string | null => {
  for (const p of ['orb:', 'ghost:']) if (icon.startsWith(p)) return icon.slice(p.length)
  return null
}

function metaOf(m: Message): string | null {
  if (!m.modelID) return null
  const parts = [(m.autoRouted ? 'Auto · ' : '') + modelDisplayName(m.modelID)]
  if (m.costUSD > 0) parts.push((m.costUSD < 0.001 ? '< 0,001' : m.costUSD.toLocaleString('de-DE', { maximumSignificantDigits: 2 })) + ' $')
  if (m.outputTokens > 0) parts.push(`${m.inputTokens.toLocaleString('de-DE')} → ${m.outputTokens.toLocaleString('de-DE')} Tokens`)
  return parts.join(' · ')
}

function ToolRow({ m, onVideo }: { m: Message; onVideo?: (value: StudioPrefill) => void }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const hasMedia = m.images.length > 0
  const cards = hasMedia ? null : resultCardsFrom(m.detail)
  const expandable = !!m.detail && !hasMedia && !m.detail.startsWith(cardsMarker)
  const hex = orbColor(m.icon)
  const audio = m.images.filter(isAudio)
  const visual = m.images.filter((p) => !isAudio(p))
  return (
    <div className="col" style={{ gap: 6, marginLeft: 42, marginTop: -8, marginBottom: -8 }}>
      <div>
        <button className={`tool-row ${expandable ? 'expandable' : ''}`} onClick={() => expandable && setOpen(!open)} title={expandable ? 'Details zeigen' : undefined}>
          {hex ? <Orb color={hex} size={18} animated={false} seed={orbSeed(m.id)} /> : <Icon name={m.icon || 'wrench'} size={13} color="var(--muted)" style={{ flex: 'none' }} />}
          <span className="text">{m.text}</span>
          {expandable && <Icon name="chevron-right" size={11} color="var(--muted)" style={{ transform: open ? 'rotate(90deg)' : undefined, transition: 'transform var(--t-fast) var(--ease)', flex: 'none' }} />}
        </button>
      </div>
      {visual.length > 0 && <div style={{ paddingTop: 10, paddingBottom: 4 }}><ImageGallery paths={visual} captions={m.detail.split('\n')} onVideo={onVideo} /></div>}
      {audio.length > 0 && <div style={{ paddingTop: 6, paddingBottom: 4 }}><VoiceNoteList paths={audio} /></div>}
      {cards && <div style={{ paddingTop: 10, paddingBottom: 4 }}><ResultCardGrid cards={cards} /></div>}
      {open && expandable && <div style={{ animation: 'fade var(--t-fast) var(--ease)' }}><DiffText text={m.detail} maxHeight={280} /></div>}
    </div>
  )
}

function SummaryRow({ m }: { m: Message }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const meta = metaOf(m)
  return (
    <div className="col" style={{ gap: 10, padding: '4px 0' }}>
      <button onClick={() => setOpen(!open)} className="row" style={{ background: 'none', border: 'none', padding: 0, gap: 10 }}
        title="Ältere Nachrichten oben zählen nicht mehr zum Kontext. Klicken, um die Zusammenfassung zu lesen.">
        <span className="grow" style={{ height: 1, background: 'var(--hairline)' }} />
        <span className="row" style={{ gap: 6, fontSize: 12, flex: 'none' }}>
          <Icon name="text-quote" size={13} color="var(--muted)" />
          <span className="secondary">Chat zusammengefasst</span>
          {meta && <span className="muted">· {meta}</span>}
          <Icon name="chevron-right" size={10} color="var(--muted)" style={{ transform: open ? 'rotate(90deg)' : undefined }} />
        </span>
        <span className="grow" style={{ height: 1, background: 'var(--hairline)' }} />
      </button>
      {open && <div className="card" style={{ padding: 16 }}><Markdown text={m.text} /></div>}
    </div>
  )
}

export const MessageRow = memo(function MessageRow({ m, agent, streamText, onVideo }: { m: Message; agent: Agent; streamText?: string; onVideo?: (value: StudioPrefill) => void }): React.JSX.Element {
  if (m.role === 'tool') return <ToolRow m={m} onVideo={onVideo} />
  if (m.role === 'system') return <SummaryRow m={m} />
  if (m.role === 'user') {
    const order = studioOrderFromDetail(m.detail)
    if (order && Array.isArray(order.people)) return <StudioOrderCard order={order} agentId={agent.id} />
    const n = m.images.length
    return (
      <div className="col" style={{ alignItems: 'flex-end', gap: 6 }}>
        {n > 0 && (
          <div className="row" style={{ gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap', paddingLeft: 80 }}>
            {m.images.map((p) => <ImageThumb key={p} path={p} width={n === 1 ? 260 : 130} height={n === 1 ? 200 : 110} fit={n === 1} title="Öffnen" onClick={() => void invoke('app.openPath', p)} />)}
          </div>
        )}
        {m.text && <div className="user-bubble"><Markdown text={m.text} className="md" /></div>}
      </div>
    )
  }
  const text = streamText && streamText.length > m.text.length ? streamText : m.text
  const meta = metaOf(m)
  return (
    <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
      <Orb color={agent.colorHex} face={agent.face} size={30} animated={false} seed={orbSeed(agent.id)} />
      <div className="col grow" style={{ gap: 6, minWidth: 0, paddingRight: 40 }}>
        <Markdown text={text} />
        {meta && (
          <div className="row" style={{ gap: 8 }}>
            <span className="meta">{meta}</span>
            <SpeakButton text={m.text} agentId={agent.id} />
          </div>
        )}
      </div>
    </div>
  )
})
