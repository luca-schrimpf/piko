import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '@/components/Icon'
import { Button, Modal } from '@/components/ui'
import { isWin } from '@/lib/api'

// Small building blocks of the shell views: segmented picker, menus, dialogs, money formatting.

/** SegmentedPicker (Theme.swift). */
export function Segmented<T extends string | number | boolean>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }): React.JSX.Element {
  return (
    <div className="row no-drag" style={{ gap: 2, padding: 2, background: 'var(--card)', border: '1px solid var(--hairline)', borderRadius: 8, flex: 'none' }}>
      {options.map((o) => {
        const on = o.value === value
        return (
          <button key={String(o.value)} onClick={() => onChange(o.value)} aria-pressed={on} style={{
            height: 28, padding: '0 12px', borderRadius: 6, border: 'none', whiteSpace: 'nowrap', fontSize: 13,
            fontWeight: on ? 500 : 400, color: on ? 'var(--text)' : 'var(--secondary)', background: on ? 'var(--raised-hover)' : 'transparent',
            transition: 'background var(--t-fast) var(--ease), color var(--t-fast) var(--ease)'
          }}>{o.label}</button>
        )
      })}
    </div>
  )
}

export interface MenuItem {
  label?: string
  icon?: string
  danger?: boolean
  disabled?: boolean
  checked?: boolean
  separator?: boolean
  onClick?: () => void
  submenu?: MenuItem[]
}

/** A floating menu at a point (context menus, the "+" menu). Escape or a click outside closes it. */
export function PopupMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })
  const [open, setOpen] = useState<number | null>(null)
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    setPos({ x: Math.max(4, Math.min(x, innerWidth - r.width - 6)), y: Math.max(4, Math.min(y, innerHeight - r.height - 6)) })
  }, [x, y])
  useEffect(() => {
    const down = (e: MouseEvent): void => { if (!ref.current?.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose() }
    const t = setTimeout(() => { addEventListener('mousedown', down); addEventListener('contextmenu', down) })
    addEventListener('keydown', key)
    addEventListener('blur', onClose)
    return () => { clearTimeout(t); removeEventListener('mousedown', down); removeEventListener('contextmenu', down); removeEventListener('keydown', key); removeEventListener('blur', onClose) }
  }, [onClose])
  return (
    <div ref={ref} className="no-drag" style={{
      position: 'fixed', left: pos.x, top: pos.y, zIndex: 100, minWidth: 200, padding: 4, background: 'var(--card)',
      border: '1px solid var(--hairline)', borderRadius: 10, animation: 'fade var(--t-fast) var(--ease)'
    }}>
      {items.map((it, i) => it.separator
        ? <div key={i} style={{ height: 1, background: 'var(--hairline)', margin: '4px 6px' }} />
        : (
          <div key={i} style={{ position: 'relative' }} onMouseEnter={() => setOpen(it.submenu ? i : null)}>
            <button disabled={it.disabled} onClick={() => { if (it.submenu) { setOpen(i); return } onClose(); it.onClick?.() }}
              className="list-row" style={{
                width: '100%', border: 'none', background: open === i ? 'var(--raised)' : 'transparent', padding: '6px 8px', gap: 8, fontSize: 13,
                color: it.danger ? 'var(--error)' : 'var(--text)', opacity: it.disabled ? 0.45 : 1, textAlign: 'left', borderRadius: 6
              }}>
              <span style={{ width: 16, display: 'inline-flex' }}>{it.checked ? <Icon name="check" size={14} /> : it.icon ? <Icon name={it.icon} size={14} /> : null}</span>
              <span className="grow">{it.label}</span>
              {it.submenu && <Icon name="chevron-right" size={13} color="var(--muted)" />}
            </button>
            {it.submenu && open === i && (
              <div style={{ position: 'absolute', left: '100%', top: -4, minWidth: 180, padding: 4, background: 'var(--card)', border: '1px solid var(--hairline)', borderRadius: 10 }}>
                {it.submenu.map((s, j) => (
                  <button key={j} className="list-row" onClick={() => { onClose(); s.onClick?.() }}
                    style={{ width: '100%', border: 'none', background: 'transparent', padding: '6px 8px', gap: 8, fontSize: 13, textAlign: 'left', borderRadius: 6 }}>
                    <span style={{ width: 16, display: 'inline-flex' }}>{s.checked && <Icon name="check" size={14} />}</span>
                    <span className="grow ellipsis">{s.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
    </div>
  )
}

/** Menu state for a component: open at the mouse (`onContextMenu`) or under a button. */
export function useMenu(): { menu: ReactNode; openAt: (e: React.MouseEvent, items: MenuItem[]) => void; openBelow: (el: HTMLElement, items: MenuItem[]) => void } {
  const [state, setState] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  return {
    menu: state ? <PopupMenu x={state.x} y={state.y} items={state.items} onClose={() => setState(null)} /> : null,
    openAt: (e, items) => { e.preventDefault(); e.stopPropagation(); setState({ x: e.clientX, y: e.clientY, items }) },
    openBelow: (el, items) => { const r = el.getBoundingClientRect(); setState({ x: r.left, y: r.bottom + 4, items }) }
  }
}

/** Destructive confirmation (confirmationDialog). */
export function Confirm({ title, message, action, onConfirm, onClose }: { title: string; message?: string; action: string; onConfirm: () => void; onClose: () => void }): React.JSX.Element {
  return (
    <Modal onClose={onClose} width={400}>
      <div className="col" style={{ gap: 12 }}>
        <div className="display" style={{ fontSize: 16 }}>{title}</div>
        {message && <div className="secondary">{message}</div>}
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
          <Button onClick={onClose}>Abbrechen</Button>
          <Button kind="danger" autoFocus onClick={() => { onConfirm(); onClose() }}>{action}</Button>
        </div>
      </div>
    </Modal>
  )
}

/** A name prompt (alert with a text field). */
export function Prompt({ title, initial = '', action, onSubmit, onClose }: { title: string; initial?: string; action: string; onSubmit: (v: string) => void; onClose: () => void }): React.JSX.Element {
  const [v, setV] = useState(initial)
  const submit = (): void => { const t = v.trim(); if (t) onSubmit(t); onClose() }
  return (
    <Modal onClose={onClose} width={360}>
      <div className="col" style={{ gap: 12 }}>
        <div className="display" style={{ fontSize: 16 }}>{title}</div>
        <input className="field" autoFocus placeholder="Name" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit() }} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button onClick={onClose}>Abbrechen</Button>
          <Button kind="primary" disabled={!v.trim()} onClick={submit}>{action}</Button>
        </div>
      </div>
    </Modal>
  )
}

/** Money like StatsView.money. */
export function money(usd: number): string {
  if (usd === 0) return '0 $'
  if (usd < 0.01) return '< 0,01 $'
  return usd.toLocaleString('de-DE', { minimumFractionDigits: usd < 100 ? 2 : 0, maximumFractionDigits: usd < 100 ? 2 : 0 }) + ' $'
}

/** Budget.format */
export const budgetFormat = (usd: number): string =>
  usd.toLocaleString('de-DE', { minimumFractionDigits: usd < 10 ? 2 : 0, maximumFractionDigits: usd < 10 ? 2 : 0 }) + ' $'

/** Budget.color: grey, orange from 80 %, red at the limit. */
export const budgetColor = (f: number): string => (f >= 1 ? 'var(--error)' : f >= 0.8 ? 'var(--waiting)' : 'var(--secondary)')

/** "vor 5 Minuten" (relative, named). */
export function relative(iso: string): string {
  const diff = (new Date(iso).getTime() - Date.now()) / 1000
  const rtf = new Intl.RelativeTimeFormat('de', { numeric: 'auto' })
  const abs = Math.abs(diff)
  if (abs < 60) return rtf.format(Math.round(diff), 'second')
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour')
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day')
  if (abs < 86400 * 365) return rtf.format(Math.round(diff / (86400 * 30)), 'month')
  return rtf.format(Math.round(diff / (86400 * 365)), 'year')
}

/** Room for the native window buttons (Windows: top right, 40 px high). */
export const winControlsRoom = (): number => (isWin() ? 140 : 0)

/** A content card (StatsView.card). */
export function Card({ children, style }: { children: ReactNode; style?: React.CSSProperties }): React.JSX.Element {
  return <div className="card" style={{ padding: 20, borderRadius: 14, ...style }}>{children}</div>
}
