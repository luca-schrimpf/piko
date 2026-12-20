import { useEffect, useState } from 'react'
import type { HistoryHit, HistoryKind } from '@shared/api/shell'
import { Icon } from '@/components/Icon'
import { Orb, orbSeed } from '@/components/Orb'
import { invoke, useQuery } from '@/lib/api'
import { Confirm, Segmented, relative, useMenu } from './bits'
import { useLive } from './live'

// "Verlauf" (HistoryView.swift): every chat of every agent – including Piko's orders and automation runs – searchable.

const kinds: { value: HistoryKind; label: string }[] = [
  { value: 'all', label: 'Alle' }, { value: 'chats', label: 'Chats' }, { value: 'automations', label: 'Automationen' }, { value: 'orders', label: 'Aufträge von Piko' }
]

export function HistoryView({ onOpen }: { onOpen: (agentId: string, chatId: string) => void }): React.JSX.Element {
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<HistoryKind>('all')
  const [agentFilter, setAgentFilter] = useState<string | null>(null)
  const [toDelete, setToDelete] = useState<HistoryHit | null>(null)
  const live = useLive()
  const { menu, openAt } = useMenu()
  // Search after a short pause in typing.
  useEffect(() => { const t = setTimeout(() => setQuery(search), 180); return () => clearTimeout(t) }, [search])
  const agents = useQuery(() => invoke('db.agents.list'), ['agents']) ?? []
  const hits = useQuery(() => invoke('shell.history', { search: query, kind, agentId: agentFilter }), ['chats', 'messages', 'agents'], [query, kind, agentFilter])
  const byId = new Map(agents.map((a) => [a.id, a]))
  const open = (h: HistoryHit): void => {
    // Let the chat view pick this chat, then switch to it.
    void invoke('shell.openMain', { section: 'chats', agentId: h.chat.agentId, chatId: h.chat.id })
    onOpen(h.chat.agentId, h.chat.id)
  }

  return (
    <div className="panel grow col" style={{ gap: 16, padding: '0 32px 32px', minHeight: 0 }}>
      <div className="drag" style={{ height: 'var(--titlebar)', flex: 'none', margin: '0 -32px -16px' }} />
      <div className="row" style={{ gap: 12 }}>
        <div className="display grow" style={{ fontSize: 28 }}>Verlauf</div>
        <label className="row raised no-drag" style={{ width: 280, height: 32, padding: '0 12px', borderRadius: 8, gap: 8 }}>
          <Icon name="search" size={14} color="var(--muted)" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Suchen"
            style={{ flex: 1, background: 'transparent', border: 'none', outline: 'none', fontSize: 13 }} />
        </label>
      </div>

      <div className="row" style={{ gap: 12 }}>
        <Segmented value={kind} options={kinds} onChange={setKind} />
        <select className="field" style={{ width: 'auto' }} value={agentFilter ?? ''} onChange={(e) => setAgentFilter(e.target.value || null)}>
          <option value="">Alle Agenten</option>
          {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <div className="grow" />
        <div className="figure muted" style={{ fontSize: 12 }}>{hits ? (hits.length === 1 ? '1 Chat' : `${hits.length} Chats`) : ''}</div>
      </div>

      {hits && hits.length === 0 ? (
        <div className="col" style={{ alignItems: 'center', paddingTop: 60, gap: 10 }}>
          <Orb color="var(--text)" mood="thinking" size={44} />
          <div className="muted">{search ? `Nichts gefunden für „${search}“` : 'Noch keine Chats'}</div>
        </div>
      ) : (
        <div className="col" style={{ gap: 4, overflow: 'auto', minHeight: 0, flex: 1 }}>
          {(hits ?? []).map((h) => {
            const a = byId.get(h.chat.agentId)
            const busy = !!live[h.chat.agentId]?.busy
            return (
              <button key={h.chat.id} onClick={() => open(h)} className="row" style={{
                gap: 12, padding: '8px 12px', borderRadius: 14, border: 'none', textAlign: 'left', background: 'rgba(255,255,255,0.035)', flex: 'none'
              }}
              onContextMenu={(e) => openAt(e, [
                { label: 'Öffnen', icon: 'message-square', onClick: () => open(h) },
                { separator: true },
                { label: 'Chat löschen …', icon: 'trash', danger: true, disabled: busy, onClick: () => setToDelete(h) }
              ])}>
                {a && <div style={{ width: 34, height: 34, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Orb color={a.colorHex} face={a.face} seed={orbSeed(a.id)} size={30} animated={false} />
                </div>}
                <div className="grow col" style={{ gap: 4 }}>
                  <div className="row" style={{ gap: 6 }}>
                    <span className="ellipsis" style={{ fontSize: 14, fontWeight: 500 }}>{h.chat.title}</span>
                    <span className="muted" style={{ fontSize: 11, padding: '2px 6px', borderRadius: 4, background: 'var(--raised)', flex: 'none' }}>{a?.name ?? ''}</span>
                  </div>
                  <div className="muted ellipsis" style={{ fontSize: 13 }}>{h.snippet}</div>
                </div>
                <div className="col" style={{ gap: 4, alignItems: 'flex-end', flex: 'none', marginLeft: 16 }}>
                  <span className="muted" style={{ fontSize: 12 }}>{relative(h.chat.updatedAt)}</span>
                  <span className="muted figure" style={{ fontSize: 12 }}>
                    {h.count} Nachr.{h.cost > 0 ? ' · ' + (h.cost < 0.01 ? '< 0,01 $' : h.cost.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' $') : ''}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      )}
      {menu}
      {toDelete && <Confirm title={`„${toDelete.chat.title}“ löschen?`} message="Alle Nachrichten dieses Chats werden gelöscht. Das lässt sich nicht rückgängig machen."
        action="Chat löschen" onConfirm={() => void invoke('db.chats.delete', toDelete.chat.id)} onClose={() => setToDelete(null)} />}
    </div>
  )
}
