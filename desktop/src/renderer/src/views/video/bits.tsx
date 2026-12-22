import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { invoke, useEvent } from '@/lib/api'
import { Icon } from '@/components/Icon'
import { Toggle } from '@/components/ui'
import { ANTIALGORITHM_REPO, narrationRuns, type PipelineState, type TikTokProject } from '@shared/api/video'

// Small pieces shared by the TikTok views and the video studio (module D).

// MARK: Pane state per lead (TikTokProjects.modes / openParts / editing in Swift)

export const GALLERY_PART = 0
interface PaneState { mode: 'home' | 'chat'; openPart: number | null; editing: boolean }
const panes = new Map<string, PaneState>()
const listeners = new Set<() => void>()
const emit = (): void => { for (const l of listeners) l() }
const defaultPane: PaneState = { mode: 'home', openPart: null, editing: false }
const get = (id: string): PaneState => panes.get(id) ?? defaultPane
const set = (id: string, p: Partial<PaneState>): void => { panes.set(id, { ...get(id), ...p }); emit() }

export function usePane(leadId: string): PaneState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => get(leadId))
}
/** The project's home (parts and videos) for a lead; `part` a part number, GALLERY_PART for the grid, null = default. */
export const openPart = (leadId: string, part: number | null): void => set(leadId, { mode: 'home', openPart: part })
export const showChat = (leadId: string): void => set(leadId, { mode: 'chat' })
/** For the sidebar's context menu (module B): "Projekt-Übersicht" and "Projekt-Einstellungen". */
export const showTikTokHome = (leadId: string): void => set(leadId, { mode: 'home', openPart: null })
export const openTikTokSettings = (leadId: string): void => set(leadId, { editing: true })
export const closeTikTokSettings = (leadId: string): void => set(leadId, { editing: false })

// MARK: Data hooks

export function useProject(folderId: string | null): [TikTokProject | undefined, () => void] {
  const [p, setP] = useState<TikTokProject>()
  const load = (): void => { if (folderId) void invoke('video.tiktok.get', folderId).then(setP) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [folderId])
  useEvent('video.tiktok.changed', (e) => { if (e.folderId === folderId) load() })
  return [p, load]
}

export function usePipeline(folderId: string): PipelineState {
  const [s, setS] = useState<PipelineState>({ running: false, startedAt: null, beginningsProblem: null, step: null })
  const load = (): void => { void invoke('video.tiktok.state', folderId).then(setS) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [folderId])
  useEvent('video.tiktok.changed', (e) => { if (e.folderId === folderId) load() })
  return s
}

/** Re-renders every second (timers). */
export function useTick(on = true): number {
  const [n, setN] = useState(0)
  useEffect(() => { if (!on) return; const t = setInterval(() => setN((x) => x + 1), 1000); return () => clearInterval(t) }, [on])
  return n
}

export function useFileURL(path: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    setUrl(null)
    if (path) void invoke('app.fileURL', path).then((next) => {
      if (current) setUrl(next)
    }).catch(() => undefined)
    return () => { current = false }
  }, [path])
  return url
}

/** A still frame of a video (ffmpeg in the main process). */
export function useThumbnail(video: string | null | undefined, side = 480): string | null {
  const [thumb, setThumb] = useState<string | null>(null)
  useEffect(() => { setThumb(null); if (video) void invoke('video.thumbnail', video, side).then(setThumb) }, [video, side])
  return useFileURL(thumb)
}

export const elapsed = (startISO: string | null): string => {
  if (!startISO) return ''
  const s = Math.max(0, Math.floor((Date.now() - new Date(startISO).getTime()) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// MARK: Pieces

export function SelectionDot({ selected }: { selected: boolean }): React.JSX.Element {
  return (
    <span style={{ width: 16, height: 16, borderRadius: 8, flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      border: `1.5px solid ${selected ? 'var(--accent)' : 'color-mix(in srgb, var(--muted) 60%, transparent)'}` }}>
      {selected && <span style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--accent)' }} />}
    </span>
  )
}

export const cardStyle = (selected: boolean): React.CSSProperties => ({
  background: 'var(--card)', borderRadius: 'var(--r-card)', padding: 14, textAlign: 'left', cursor: 'pointer', color: 'var(--text)',
  border: selected ? '1.5px solid var(--accent)' : '1px solid var(--hairline)', transition: 'border-color var(--t-fast) var(--ease)'
})

/** A large selectable card with an icon, a title and a line of detail. */
export function ChoiceCard({ icon, title, detail, badge, selected, onClick }: { icon: string; title: string; detail: string; badge?: string; selected: boolean; onClick: () => void }): React.JSX.Element {
  return (
    <button className="grow" style={{ ...cardStyle(selected), display: 'flex', flexDirection: 'column', gap: 10, font: 'inherit' }} onClick={onClick}>
      <div className="row" style={{ width: '100%' }}>
        <span style={{ width: 34, height: 34, borderRadius: 8, background: 'var(--raised)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={17} color={selected ? 'var(--accent)' : 'var(--secondary)'} />
        </span>
        <span className="grow" />
        {badge && <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--ink)', background: 'var(--accent)', borderRadius: 10, padding: '2px 7px' }}>{badge}</span>}
        <SelectionDot selected={selected} />
      </div>
      <div style={{ fontSize: 14, fontWeight: 500 }}>{title}</div>
      <div className="secondary" style={{ fontSize: 12 }}>{detail}</div>
    </button>
  )
}

export function Chip({ children }: { children: ReactNode }): React.JSX.Element {
  return <span className="secondary ellipsis" style={{ fontSize: 12, padding: '0 8px', height: 22, lineHeight: '22px', borderRadius: 6, background: 'var(--raised)', maxWidth: 260 }}>{children}</span>
}

export function Hint({ children }: { children: ReactNode }): React.JSX.Element {
  return <div className="row muted" style={{ fontSize: 12, alignItems: 'flex-start', gap: 6 }}><Icon name="info" size={12} style={{ marginTop: 2, flex: 'none' }} /><span>{children}</span></div>
}

/** Two to four options side by side (SegmentedPicker). */
export function Segmented<T extends string | boolean>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }): React.JSX.Element {
  return (
    <div className="row" style={{ gap: 2, padding: 2, background: 'var(--card)', border: '1px solid var(--hairline)', borderRadius: 8, display: 'inline-flex' }}>
      {options.map(([v, label]) => (
        <button key={String(v)} onClick={() => onChange(v)} style={{ border: 'none', font: 'inherit', fontSize: 12, height: 26, padding: '0 10px', borderRadius: 6, cursor: 'pointer',
          background: v === value ? 'var(--raised-hover)' : 'transparent', color: v === value ? 'var(--text)' : 'var(--secondary)' }}>{label}</button>
      ))}
    </div>
  )
}

/** Narration with [stage directions] in the accent colour, so they read as directions, not words. */
export function NarrationText({ text, size = 14 }: { text: string; size?: number }): React.JSX.Element {
  return <span style={{ fontSize: size, userSelect: 'text' }}>{narrationRuns(text).map((r, i) => <span key={i} style={r.direction ? { color: 'var(--accent)' } : undefined}>{r.text}</span>)}</span>
}

/** „Weg vom Durchschnitt“ before a part starts: the author uses the antialgorithm skill. */
export function AntialgorithmToggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }): React.JSX.Element {
  return (
    <div className="card row" style={{ padding: 12, alignItems: 'flex-start', gap: 12 }}>
      <div className="grow">
        <div className="row" style={{ gap: 6 }}>
          <span style={{ fontSize: 13, fontWeight: 500 }}>Weg vom Durchschnitt</span>
          <a className="muted" style={{ fontSize: 11, cursor: 'pointer' }} onClick={() => void invoke('app.openExternal', ANTIALGORITHM_REPO)}>antialgorithm</a>
        </div>
        <div className="secondary" style={{ fontSize: 12, marginTop: 3 }}>Der Autor nennt sich zuerst die Idee, die fast jedes Video nehmen würde, und geht dann bewusst davon weg – für Hooks und Wendungen, die nicht austauschbar klingen.</div>
      </div>
      <Toggle on={on} onChange={onChange} />
    </div>
  )
}

/** A thin bar 0…1. */
export function Bar({ fraction, height = 4 }: { fraction: number; height?: number }): React.JSX.Element {
  return (
    <div style={{ height, borderRadius: height, background: 'var(--raised)', overflow: 'hidden', flex: 1 }}>
      <div style={{ width: `${Math.max(2, Math.min(100, fraction * 100))}%`, height: '100%', background: 'var(--accent)', transition: 'width 0.8s var(--ease)' }} />
    </div>
  )
}

/** Header row of the TikTok screens. */
export function PaneHeader({ orb, title, subtitle, subtitleColor, children }: { orb: ReactNode; title: string; subtitle: string; subtitleColor?: string; children?: ReactNode }): React.JSX.Element {
  return (
    <div className="row drag" style={{ padding: '12px 20px', gap: 12, borderBottom: '1px solid var(--hairline)' }}>
      <div style={{ width: 48, height: 48, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>{orb}</div>
      <div className="grow">
        <div className="display ellipsis" style={{ fontSize: 19 }}>{title}</div>
        <div style={{ fontSize: 12, color: subtitleColor ?? 'var(--muted)', marginTop: 4 }}>{subtitle}</div>
      </div>
      <div className="row no-drag">{children}</div>
    </div>
  )
}

/** A selectable card with the accent border when chosen (radius of a card, like Swift's cards). */
export function SelectCard({ selected, onClick, children, className = '', disabled }: { selected: boolean; onClick: () => void; children: ReactNode; className?: string; disabled?: boolean }): React.JSX.Element {
  return <div role="button" tabIndex={disabled ? -1 : 0} aria-pressed={selected} aria-disabled={disabled}
    className={`tiktok-select ${selected ? 'on' : ''} ${disabled ? 'off' : ''} ${className}`}
    onClick={() => { if (!disabled) onClick() }} onKeyDown={(e) => { if (!disabled && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onClick() } }}>
    {children}
  </div>
}
