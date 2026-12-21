import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { newFolder, type Agent, type AgentFolder } from '@shared/models'
import { TIKTOK_LEAD_NAME } from '@shared/api/video'
import { Icon } from '@/components/Icon'
import { Orb, orbSeed, presenceOf, type OrbMood } from '@/components/Orb'
import { Button, Modal } from '@/components/ui'
import { invoke, useEvent, useQuery } from '@/lib/api'
import { FolderKnowledgeSheet } from '../library/KnowledgeView'
import { openTikTokSettings, showTikTokHome } from '../video/bits'
import { AgentEditor, type EditorTarget } from './AgentEditor'
import { Confirm, Prompt, useMenu } from './bits'
import { moodOf, useHandoffs, useLive, type Flight } from './live'

// AgentListView.swift: search, the "+" menu, Piko on top, folders (collapsible, context menu), unassigned agents.
// Agents can be dragged into folders and reordered; tasks fly between orbs when agents hand work to each other.

export function AgentList({ selectedAgentId, onSelect }: { selectedAgentId: string | null; onSelect: (id: string) => void }): React.JSX.Element {
  const agents = useQuery(() => invoke('db.agents.list'), ['agents']) ?? []
  const folders = useQuery(() => invoke('db.folders.list'), ['folders']) ?? []
  const previews = usePreviews()
  const live = useLive()
  const handoffs = useHandoffs()
  const [search, setSearch] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [editor, setEditor] = useState<EditorTarget | null>(null)
  const [newFolderOpen, setNewFolderOpen] = useState(false)
  const [renaming, setRenaming] = useState<AgentFolder | null>(null)
  const [knowledgeOf, setKnowledgeOf] = useState<string | null>(null)
  const [toDelete, setToDelete] = useState<Agent | null>(null)
  const [folderToDelete, setFolderToDelete] = useState<AgentFolder | null>(null)
  const [newTikTok, setNewTikTok] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<string | null>(null)
  const { menu, openAt, openBelow } = useMenu()
  const anchors = useRef(new Map<string, HTMLElement>())
  const scroller = useRef<HTMLDivElement>(null)

  const q = search.trim().toLowerCase()
  const matches = (a: Agent): boolean => !q || a.name.toLowerCase().includes(q) || a.role.toLowerCase().includes(q)
  const mains = agents.filter((a) => a.isMain && matches(a))
  const unassigned = agents.filter((a) => !a.isMain && (!a.folderId || !folders.some((f) => f.id === a.folderId)) && matches(a))
  const members = (f: AgentFolder): Agent[] => agents.filter((a) => a.folderId === f.id && !a.isMain && matches(a))
  const toggle = (id: string): void => setCollapsed((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })

  // MARK: Drag & drop

  /** Moves the dragged agent into `folderId`, before `beforeId` (or at the end). */
  async function move(id: string, folderId: string | null, beforeId: string | null): Promise<void> {
    const dragged = agents.find((a) => a.id === id)
    if (!dragged || dragged.isMain || id === beforeId) return
    const group = agents.filter((a) => !a.isMain && (a.folderId ?? null) === folderId && a.id !== id)
    const at = beforeId ? group.findIndex((a) => a.id === beforeId) : -1
    const order = [...group]
    order.splice(at < 0 ? order.length : at, 0, dragged)
    const pool = [...group.map((a) => a.sortIndex), dragged.sortIndex].sort((x, y) => x - y)
    // Keep indices unique within the group.
    for (let i = 1; i < pool.length; i++) if (pool[i] <= pool[i - 1]) pool[i] = pool[i - 1] + 1
    for (let i = 0; i < order.length; i++) {
      const a = order[i]
      const patch: Partial<Agent> = {}
      if (a.sortIndex !== pool[i]) patch.sortIndex = pool[i]
      if (a.id === id && (a.folderId ?? null) !== folderId) patch.folderId = folderId
      if (Object.keys(patch).length) await invoke('db.agents.patch', a.id, patch)
    }
    if (folderId) setCollapsed((s) => { const n = new Set(s); n.delete(folderId); return n })
  }

  const dropProps = (key: string, folderId: string | null, beforeId: string | null): Pick<React.HTMLAttributes<HTMLElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'> => ({
    onDragOver: (e) => { if (!dragId) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (dropAt !== key) setDropAt(key) },
    onDragLeave: () => { if (dropAt === key) setDropAt(null) },
    onDrop: (e) => { e.preventDefault(); const id = dragId; setDragId(null); setDropAt(null); if (id) void move(id, folderId, beforeId) }
  })

  // MARK: Menus

  const plusItems = [
    { label: 'Neuer Agent …', icon: 'plus', onClick: () => setEditor({ kind: 'new' }) },
    { label: 'Neuer Video-Agent …', icon: 'film', onClick: () => setEditor({ kind: 'newVideo' }) },
    { label: 'Neuer Voice-Agent …', icon: 'audio-lines', onClick: () => setEditor({ kind: 'newVoice' }) },
    { label: 'Neues TikTok-Projekt …', icon: 'clapperboard', onClick: () => setNewTikTok(true) },
    { label: 'Neuer Ordner …', icon: 'folder-plus', onClick: () => setNewFolderOpen(true) }
  ]

  const folderMenu = (e: React.MouseEvent, f: AgentFolder): void => openAt(e, [
    { label: 'Wissen anzeigen', icon: 'library', onClick: () => setKnowledgeOf(f.id) },
    { separator: true },
    { label: 'Umbenennen …', onClick: () => setRenaming(f) },
    { label: f.kind === 'tiktok' ? 'Projekt löschen …' : 'Ordner löschen …', danger: true, onClick: () => setFolderToDelete(f) }
  ])

  const agentMenu = (e: React.MouseEvent, a: Agent): void => openAt(e, [
    ...(a.tiktokLead && a.folderId ? [
      { label: 'Projekt-Übersicht', icon: 'clapperboard', onClick: () => { showTikTokHome(a.id); onSelect(a.id) } },
      { label: 'Projekt-Einstellungen …', icon: 'settings', onClick: () => { openTikTokSettings(a.id); onSelect(a.id) } },
      { separator: true }
    ] : []),
    { label: 'Bearbeiten …', icon: 'sliders-horizontal', onClick: () => setEditor({ kind: 'edit', agent: a }) },
    ...(!a.isMain ? [{
      label: 'In Ordner verschieben', submenu: [
        { label: 'Nicht zugeordnet', checked: !a.folderId, onClick: () => void invoke('db.agents.patch', a.id, { folderId: null }) },
        ...folders.map((f) => ({ label: f.name, checked: a.folderId === f.id, onClick: () => void invoke('db.agents.patch', a.id, { folderId: f.id }) }))
      ]
    }] : []),
    {
      label: a.status === 'paused' ? 'Fortsetzen' : 'Pausieren', icon: a.status === 'paused' ? 'play' : 'pause',
      onClick: () => void invoke('db.agents.patch', a.id, { status: a.status === 'paused' ? 'ready' : 'paused' })
    },
    ...(!a.isMain ? [{ separator: true }, { label: 'Löschen …', icon: 'trash', danger: true, onClick: () => setToDelete(a) }] : [])
  ])

  const row = (a: Agent, folderId: string | null): React.JSX.Element => {
    const mood = moodOf(a, live)
    return (
      <div key={a.id} {...(a.isMain ? {} : dropProps(`row:${a.id}`, folderId, a.id))}
        style={{ borderTop: `2px solid ${dropAt === `row:${a.id}` ? 'var(--accent)' : 'transparent'}`, marginTop: -2 }}>
        <AgentRow agent={a} mood={mood} preview={previews[a.id] ?? a.role} selected={selectedAgentId === a.id}
          anchor={(el) => { if (el) anchors.current.set(a.id, el); else anchors.current.delete(a.id) }}
          onClick={() => onSelect(a.id)} onContextMenu={(e) => agentMenu(e, a)}
          draggable={!a.isMain} dragging={dragId === a.id}
          onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', a.id); setDragId(a.id) }}
          onDragEnd={() => { setDragId(null); setDropAt(null) }} />
      </div>
    )
  }

  return (
    <div className="panel col" style={{ flex: 1, gap: 0, minWidth: 0 }}>
      <div className="row drag" style={{ padding: '12px 12px 8px', gap: 8 }}>
        <label className="row raised no-drag grow" style={{ height: 32, padding: '0 12px', borderRadius: 8, gap: 8 }}>
          <Icon name="search" size={14} color="var(--muted)" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Suchen"
            style={{ flex: 1, minWidth: 0, background: 'transparent', border: 'none', outline: 'none', fontSize: 14 }} />
        </label>
        <button className="raised no-drag" title="Neuer Agent, Ordner oder TikTok-Projekt" onClick={(e) => openBelow(e.currentTarget, plusItems)}
          style={{ width: 32, height: 32, borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
          <Icon name="plus" size={16} />
        </button>
      </div>

      <div ref={scroller} style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', position: 'relative', padding: '0 12px 16px' }}>
        <div className="col" style={{ gap: 2 }}>
          {mains.map((a) => row(a, null))}

          {folders.map((f) => {
            const items = members(f)
            if (items.length === 0 && q) return null
            const isCollapsed = collapsed.has(f.id)
            return (
              <div key={f.id} className="col" style={{ gap: 2 }}>
                <FolderHeader title={f.name} collapsed={isCollapsed} icon={f.kind === 'tiktok' ? 'clapperboard' : undefined}
                  highlight={dropAt === `folder:${f.id}`} onFlip={() => toggle(f.id)} onContextMenu={(e) => folderMenu(e, f)}
                  {...dropProps(`folder:${f.id}`, f.id, null)} />
                {!isCollapsed && items.length === 0 && (
                  <div className="muted" style={{ fontSize: 12, padding: '6px 12px', opacity: 0.8 }}>Leer – Agenten hierher ziehen oder per Rechtsklick verschieben</div>
                )}
                {!isCollapsed && items.map((a) => row(a, f.id))}
              </div>
            )
          })}

          {(unassigned.length > 0 || (dragId && folders.length > 0)) && (
            <div className="col" style={{ gap: 2 }}>
              <FolderHeader title="Nicht zugeordnet" collapsed={collapsed.has('__none')} highlight={dropAt === 'folder:none'}
                onFlip={() => toggle('__none')} {...dropProps('folder:none', null, null)} />
              {!collapsed.has('__none') && unassigned.map((a) => row(a, null))}
            </div>
          )}
        </div>
        <HandoffLayer flights={handoffs} anchors={anchors.current} container={scroller} />
      </div>

      {menu}
      {editor && <AgentEditor target={editor} onClose={() => setEditor(null)} onCreate={(a) => onSelect(a.id)} />}
      {newFolderOpen && <Prompt title="Neuer Ordner" action="Anlegen" onClose={() => setNewFolderOpen(false)}
        onSubmit={(name) => void invoke('db.folders.put', newFolder({ name, sortIndex: Math.max(0, ...folders.map((f) => f.sortIndex)) + 1 }))} />}
      {renaming && <Prompt title="Ordner umbenennen" initial={renaming.name} action="Sichern" onClose={() => setRenaming(null)}
        onSubmit={(name) => void invoke('db.folders.patch', renaming.id, { name })} />}
      {knowledgeOf && <FolderKnowledgeSheet folderId={knowledgeOf} onClose={() => setKnowledgeOf(null)} />}
      {toDelete && <Confirm title={`„${toDelete.name}“ löschen?`} message="Alle Chats werden gelöscht. Der Ordner des Agenten kommt in den Papierkorb." action="Agent und alle Chats löschen"
        onClose={() => setToDelete(null)} onConfirm={() => {
          if (selectedAgentId === toDelete.id) { const m = agents.find((a) => a.isMain); if (m) onSelect(m.id) }
          void invoke('db.agents.delete', toDelete.id)
        }} />}
      {folderToDelete && (() => {
        const inside = agents.filter((a) => a.folderId === folderToDelete.id && !a.isMain)
        const names = inside.map((a) => a.name).join(', ')
        return <Confirm title={`„${folderToDelete.name}“ löschen?`}
          message={(inside.length ? `Auch ${inside.length === 1 ? 'dieser Agent wird' : 'diese Agenten werden'} mit allen Chats gelöscht: ${names}. ` : '') +
            'Der gemeinsame Ordner und die Ordner der Agenten kommen in den Papierkorb.'}
          action={inside.length ? 'Ordner und Agenten löschen' : 'Ordner löschen'}
          onClose={() => setFolderToDelete(null)} onConfirm={() => {
            if (inside.some((a) => a.id === selectedAgentId)) { const m = agents.find((a) => a.isMain); if (m) onSelect(m.id) }
            void invoke('db.folders.delete', folderToDelete.id)
          }} />
      })()}
      {newTikTok && <NewTikTokProject onClose={() => setNewTikTok(false)} onCreated={(id) => onSelect(id)} />}
    </div>
  )
}

/** Last-message previews, reloaded shortly after messages change (not per streamed token). */
function usePreviews(): Record<string, string> {
  const [p, setP] = useState<Record<string, string>>({})
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const load = (): void => { invoke('shell.previews').then(setP).catch(() => {}) }
  useEffect(load, [])
  useEvent('db.changed', (c) => {
    if (!['messages', 'chats', 'agents'].includes(c.table)) return
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(load, 500)
  })
  return p
}

function FolderHeader({ title, collapsed, icon, highlight, onFlip, onContextMenu, ...drop }: {
  title: string; collapsed: boolean; icon?: string; highlight: boolean; onFlip: () => void; onContextMenu?: (e: React.MouseEvent) => void
} & Pick<React.HTMLAttributes<HTMLElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'>): React.JSX.Element {
  return (
    <button onClick={onFlip} onContextMenu={onContextMenu} {...drop} className="row" style={{
      gap: 6, padding: '20px 10px 4px', border: 'none', background: highlight ? 'rgba(232,165,73,0.10)' : 'transparent',
      color: highlight ? 'var(--accent)' : 'var(--muted)', borderRadius: 8, textAlign: 'left', width: '100%'
    }}>
      <span style={{ width: 12, display: 'inline-flex', transform: `rotate(${collapsed ? 0 : 90}deg)`, transition: 'transform var(--t-enter) var(--ease)' }}>
        <Icon name="chevron-right" size={11} strokeWidth={2.5} />
      </span>
      {icon && <Icon name={icon} size={12} />}
      <span className="grow ellipsis" style={{ fontSize: 12, fontWeight: 500 }}>{title}</span>
    </button>
  )
}

function AgentRow({ agent, mood, preview, selected, anchor, onClick, onContextMenu, draggable, dragging, onDragStart, onDragEnd }: {
  agent: Agent; mood: OrbMood; preview: string; selected: boolean; anchor: (el: HTMLElement | null) => void
  onClick: () => void; onContextMenu: (e: React.MouseEvent) => void; draggable: boolean; dragging: boolean
  onDragStart: (e: React.DragEvent) => void; onDragEnd: () => void
}): React.JSX.Element {
  const presence = presenceOf(mood)
  const [pressed, setPressed] = useState(false)
  return (
    <button onClick={onClick} onContextMenu={onContextMenu} draggable={draggable} onDragStart={onDragStart} onDragEnd={onDragEnd}
      onMouseDown={() => setPressed(true)} onMouseUp={() => setPressed(false)} onMouseLeave={() => setPressed(false)}
      title={`${agent.name} – ${agent.role}`} className="row" style={{
        width: '100%', gap: 10, padding: `${agent.isMain ? 10 : 8}px 8px`, borderRadius: 10, textAlign: 'left',
        background: selected ? 'var(--raised)' : 'transparent', border: `1px solid ${selected ? 'var(--hairline)' : 'transparent'}`,
        opacity: dragging ? 0.4 : 1, transform: pressed ? 'scale(0.98)' : undefined,
        transition: 'background var(--t-fast) var(--ease), transform var(--t-fast) var(--ease)'
      }}>
      <div ref={anchor} style={{ width: 44, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
        {/* Only working orbs move in the list; idle ones rest, so a long list costs no frames. */}
        <Orb color={agent.colorHex} face={agent.face} seed={orbSeed(agent.id)} mood={mood} size={agent.isMain ? 40 : 32}
          animated={mood !== 'idle' && mood !== 'sleeping'} />
      </div>
      <div className="col grow" style={{ gap: 4, minWidth: 0 }}>
        <div className="row" style={{ gap: 8, minWidth: 0 }}>
          <span className="display ellipsis" style={{ fontSize: 15, flex: '0 1 auto', minWidth: 0 }}>{agent.name}</span>
          <span className="ellipsis" style={{ flex: '0 100 auto', minWidth: 0, fontSize: 11, color: 'var(--secondary)', padding: '1px 6px', borderRadius: 4, background: 'var(--raised)', border: '1px solid var(--hairline)' }}>{agent.role}</span>
          <span className="grow" style={{ minWidth: 4 }} />
          <span style={{ fontSize: 11, fontWeight: 500, color: presence.color, flex: 'none', whiteSpace: 'nowrap' }}>{presence.short}</span>
        </div>
        <div className="muted ellipsis" style={{ fontSize: 13 }}>{preview}</div>
      </div>
    </button>
  )
}

// MARK: - Handoffs

/** Draws the flights; rows that aren't visible (collapsed folder, search) simply get none. */
function HandoffLayer({ flights, anchors, container }: { flights: Flight[]; anchors: Map<string, HTMLElement>; container: React.RefObject<HTMLDivElement | null> }): React.JSX.Element | null {
  if (flights.length === 0) return null
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      {flights.map((f) => <HandoffFlight key={f.id} flight={f} anchors={anchors} container={container} />)}
    </div>
  )
}

/** A small orb in the sender's colour arcs from one row to the other and lands with a soft ring. */
function HandoffFlight({ flight, anchors, container }: { flight: Flight; anchors: Map<string, HTMLElement>; container: React.RefObject<HTMLDivElement | null> }): React.JSX.Element | null {
  const [, frame] = useState(0)
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  useLayoutEffect(() => {
    let raf = 0
    const step = (): void => { frame((n) => n + 1); if ((performance.now() - flight.start) / 1000 < flight.duration + 0.5) raf = requestAnimationFrame(step) }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [flight])
  const box = container.current?.getBoundingClientRect()
  const a = anchors.get(flight.from)?.getBoundingClientRect(), b = anchors.get(flight.to)?.getBoundingClientRect()
  if (!box || !a || !b || !container.current) return null
  const sx = container.current.scrollLeft, sy = container.current.scrollTop
  const from = { x: a.left + a.width / 2 - box.left + sx, y: a.top + a.height / 2 - box.top + sy }
  const to = { x: b.left + b.width / 2 - box.left + sx, y: b.top + b.height / 2 - box.top + sy }
  const elapsed = (performance.now() - flight.start) / 1000
  const t = Math.min(1, Math.max(0, elapsed / flight.duration))
  const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
  // A gentle arc that bows out to the right of the list, so it never hides the names.
  const c = { x: Math.max(from.x, to.x) + 40 + Math.abs(to.y - from.y) * 0.15, y: (from.y + to.y) / 2 }
  const u = 1 - eased
  const p = { x: u * u * from.x + 2 * u * eased * c.x + eased * eased * to.x, y: u * u * from.y + 2 * u * eased * c.y + eased * eased * to.y }
  const landing = reduce ? Math.min(1, elapsed / 0.8) : (elapsed - flight.duration * 0.8) / 0.5
  return <>
    {!reduce && t < 1 && (
      <div style={{ position: 'absolute', left: p.x - 9, top: p.y - 10, opacity: Math.min(1, t * 6, (1 - t) * 6), transform: `scale(${0.6 + 0.4 * Math.sin(Math.PI * t)})` }}>
        <Orb color={flight.colorHex} face={flight.face} mood={flight.returning ? 'happy' : 'tool'} size={18} animated={false} />
      </div>
    )}
    {landing > 0 && landing < 1 && (
      <div style={{
        position: 'absolute', left: to.x - 15, top: to.y - 15, width: 30, height: 30, borderRadius: 15,
        border: `2px solid ${flight.colorHex}`, opacity: 0.7 * (1 - landing), transform: `scale(${reduce ? 1.2 : 0.8 + 0.7 * landing})`
      }} />
    )}
  </>
}

// MARK: - New TikTok project (NewTikTokProjectSheet)

function NewTikTokProject({ onClose, onCreated }: { onClose: () => void; onCreated: (leadId: string) => void }): React.JSX.Element {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const trimmed = name.trim()
  const create = async (): Promise<void> => {
    if (!trimmed || busy) return
    setBusy(true)
    try { const id = await invoke('video.tiktok.create', trimmed); onCreated(id); onClose() } catch (e) { setProblem(String((e as Error).message ?? e)); setBusy(false) }
  }
  return (
    <Modal onClose={onClose} width={440}>
      <div className="col" style={{ gap: 20, padding: 4 }}>
        <div className="col" style={{ gap: 6 }}>
          <div className="display" style={{ fontSize: 20 }}>Neues TikTok-Projekt</div>
          <div className="secondary">Piko legt dafür einen eigenen Ordner an, mit „{TIKTOK_LEAD_NAME}“ als Hauptagent, der sich um das Projekt kümmert.</div>
        </div>
        <label className="col" style={{ gap: 6 }}>
          <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>Projektname</span>
          <input className="field" autoFocus style={{ height: 40, fontSize: 15 }} placeholder="z. B. Fakten in 30 Sekunden" value={name}
            onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void create() }} />
        </label>
        {problem && <div style={{ color: 'var(--error)', fontSize: 12 }}>{problem}</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button onClick={onClose}>Abbrechen</Button>
          <Button kind="primary" disabled={!trimmed || busy} onClick={() => void create()}>Projekt anlegen</Button>
        </div>
      </div>
    </Modal>
  )
}
