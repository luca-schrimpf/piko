import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Modal } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { isWin } from '@/lib/api'

// Small building blocks shared by the library views (knowledge, skills, connections, automations).

/** "Finder" on the Mac, "Explorer" on Windows. */
export const fileManager = (): string => (isWin() ? 'Explorer' : 'Finder')
export const thisComputer = (): string => (isWin() ? 'diesem PC' : 'diesem Mac')

/** The left list panel of a section (330 wide like the Swift views). */
export function SidePanel({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }): React.JSX.Element {
  return (
    <div className="panel col" style={{ width: 330, flex: 'none', padding: 16, gap: 10, alignItems: 'stretch' }}>
      <div className="row drag" style={{ padding: '0 6px', minHeight: 32 }}>
        <span className="display grow" style={{ fontSize: 15 }}>{title}</span>
        <div className="row no-drag">{actions}</div>
      </div>
      <div className="col grow" style={{ overflowY: 'auto', gap: 4, minHeight: 0 }}>{children}</div>
    </div>
  )
}

/** A scrolling detail panel on the right. */
export function DetailPanel({ children, maxWidth }: { children: ReactNode; maxWidth?: number }): React.JSX.Element {
  return (
    <div className="panel grow" style={{ overflowY: 'auto', minWidth: 0 }}>
      <div className="col" style={{ padding: 24, gap: 24, maxWidth, margin: maxWidth ? '0 auto' : undefined, alignItems: 'stretch' }}>{children}</div>
    </div>
  )
}

export function Section({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }): React.JSX.Element {
  return (
    <div className="col" style={{ gap: 8, alignItems: 'stretch' }}>
      <div className="display" style={{ fontSize: 14 }}>{title}</div>
      {hint && <div className="muted" style={{ fontSize: 13 }}>{hint}</div>}
      {children}
    </div>
  )
}

/** A round "+" button with a small menu underneath. */
export function PlusMenu({ label, items, disabled }: { label: string; items: ({ label: string; icon: string; onClick: () => void } | 'divider')[]; disabled?: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent): void => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(false) }
    addEventListener('mousedown', close)
    addEventListener('keydown', key)
    return () => { removeEventListener('mousedown', close); removeEventListener('keydown', key) }
  }, [open])
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <Button icon="plus" title={label} aria-label={label} disabled={disabled} onClick={() => setOpen(!open)} style={{ borderRadius: 16, width: 32, height: 32 }} />
      {open && (
        <div className="card" style={{ position: 'absolute', right: 0, top: 36, zIndex: 20, minWidth: 260, padding: 4 }}>
          {items.map((it, i) => it === 'divider'
            ? <div key={i} style={{ height: 1, background: 'var(--hairline)', margin: '4px 0' }} />
            : <button key={i} className="list-row" style={{ width: '100%', border: 0, background: 'transparent', textAlign: 'left' }}
                onClick={() => { setOpen(false); it.onClick() }}>
                <Icon name={it.icon} size={15} color="var(--secondary)" /><span>{it.label}</span>
              </button>)}
        </div>
      )}
    </div>
  )
}

/** "Hat nicht geklappt" alert. */
export function Problem({ text, onClose }: { text: string | null; onClose: () => void }): React.JSX.Element | null {
  if (!text) return null
  return (
    <Modal onClose={onClose} width={420}>
      <div className="col" style={{ gap: 12, alignItems: 'stretch' }}>
        <div className="display" style={{ fontSize: 16 }}>Hat nicht geklappt</div>
        <div className="secondary selectable" style={{ whiteSpace: 'pre-wrap' }}>{text}</div>
        <div className="row" style={{ justifyContent: 'flex-end' }}><Button kind="primary" onClick={onClose}>OK</Button></div>
      </div>
    </Modal>
  )
}

/** A yes/no question before something destructive. */
export function Confirm({ title, detail, action, onConfirm, onClose }: { title: string; detail: string; action: string; onConfirm: () => void; onClose: () => void }): React.JSX.Element {
  return (
    <Modal onClose={onClose} width={420}>
      <div className="col" style={{ gap: 12, alignItems: 'stretch' }}>
        <div className="display" style={{ fontSize: 16 }}>{title}</div>
        <div className="secondary">{detail}</div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button onClick={onClose}>Abbrechen</Button>
          <Button kind="danger" onClick={() => { onConfirm(); onClose() }}>{action}</Button>
        </div>
      </div>
    </Modal>
  )
}

export function Badge({ children, color = 'var(--waiting)' }: { children: ReactNode; color?: string }): React.JSX.Element {
  return <span style={{ fontSize: 11, color, padding: '2px 6px', borderRadius: 4, background: 'var(--raised)' }}>{children}</span>
}

/** "12 KB" like ByteCountFormatter (.file). */
export function bytes(n: number): string {
  if (n < 1000) return `${n} Byte`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = n / 1000, i = 0
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++ }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1).replace('.', ',')} ${units[i]}`
}

/** "vor 5 Minuten" (relative, named). */
export function relative(iso: string | null): string {
  if (!iso) return ''
  const s = (Date.parse(iso) - Date.now()) / 1000
  const rtf = new Intl.RelativeTimeFormat('de', { numeric: 'auto' })
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [[60, 'second'], [3600, 'minute'], [86400, 'hour'], [604800, 'day'], [2629800, 'week'], [31557600, 'month']]
  for (const [limit, unit] of steps) {
    if (Math.abs(s) < limit) {
      const div = unit === 'second' ? 1 : unit === 'minute' ? 60 : unit === 'hour' ? 3600 : unit === 'day' ? 86400 : unit === 'week' ? 604800 : 2629800
      return rtf.format(Math.round(s / div), unit)
    }
  }
  return rtf.format(Math.round(s / 31557600), 'year')
}

export const dateTime = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : '–'

export const errorText = (e: unknown): string => {
  const m = e instanceof Error ? e.message : String(e)
  // Electron prefixes errors thrown in a handler.
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/** "bei keinem Agenten an" / "bei 1 Agenten an" / "bei 3 Agenten an". */
export const usersText = (n: number): string => (n === 0 ? 'bei keinem Agenten an' : n === 1 ? 'bei 1 Agenten an' : `bei ${n} Agenten an`)

/** A selectable row in a side list (hover and selection from theme.css). */
export function ListItem({ active, onClick, children, style }: { active?: boolean; onClick?: () => void; children: ReactNode; style?: React.CSSProperties }): React.JSX.Element {
  return (
    <div role="button" tabIndex={0} className={`list-row ${active ? 'active' : ''}`} style={{ cursor: 'default', ...style }} onClick={onClick}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onClick?.() } }}>
      {children}
    </div>
  )
}
