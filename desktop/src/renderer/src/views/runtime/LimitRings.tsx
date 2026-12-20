import { useEffect, useRef, useState } from 'react'
import type { LimitWindow, SubscriptionUsage } from '@shared/api/runtime'
import { providerInfo } from '@shared/catalog'
import { invoke, useEvent } from '@/lib/api'
import { Button } from '@/components/ui'
import { budgetColor, relative } from '../shell/bits'

// Header pill for Claude (Abo): two rings for the 5-hour and the weekly limit (LimitRings.swift). Click for details.

const empty: SubscriptionUsage = { fiveHour: null, weekly: null, updatedAt: null, refreshing: false, refreshProblem: null }

export function useSubscriptionUsage(): SubscriptionUsage {
  const [u, setU] = useState<SubscriptionUsage>(empty)
  useEffect(() => { void invoke('runtime.subscriptionUsage').then(setU) }, [])
  useEvent('runtime.usage', setU)
  return u
}

/** Use of a window now: 0 once it has reset. */
const current = (w: LimitWindow | null): number | null => {
  if (!w) return null
  if (w.resetsAt && new Date(w.resetsAt).getTime() < Date.now()) return 0
  return w.utilization
}
const pct = (v: number | null): string => (v === null ? '–' : `${Math.round(v * 100)} %`)

export function LimitRing({ value, size, line }: { value: number | null; size: number; line: number }): React.JSX.Element {
  const r = (size - line) / 2
  const c = 2 * Math.PI * r
  const v = value === null ? 0 : Math.max(0.02, Math.min(1, value))
  return (
    <svg width={size} height={size} style={{ flex: 'none' }} aria-label={value === null ? 'Unbekannt' : `${Math.round(value * 100)} Prozent verbraucht`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--raised-hover)" strokeWidth={line} />
      {value !== null && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={budgetColor(value)} strokeWidth={line} strokeLinecap="round"
        strokeDasharray={`${c * v} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: 'stroke-dasharray var(--t-enter) var(--ease)' }} />}
    </svg>
  )
}

export function LimitRings({ compact = false }: { compact?: boolean }): React.JSX.Element {
  const usage = useSubscriptionUsage()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent): void => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    addEventListener('mousedown', down)
    return () => removeEventListener('mousedown', down)
  }, [open])
  const five = current(usage.fiveHour), week = current(usage.weekly)
  const ring = (v: number | null, label: string): React.JSX.Element => (
    <span className="row" style={{ gap: 6 }}>
      <LimitRing value={v} size={18} line={2.5} />
      {!compact && <span><span style={{ color: 'var(--text)' }}>{pct(v)}</span> <span className="muted">{label}</span></span>}
    </span>
  )
  const detail = (w: LimitWindow | null, title: string): React.JSX.Element => {
    const v = current(w)
    const reset = w?.resetsAt ? new Date(w.resetsAt) : null
    return (
      <div className="col" style={{ gap: 8 }}>
        <div style={{ position: 'relative', width: 64, height: 64 }}>
          <LimitRing value={v} size={64} line={5} />
          <span className="figure" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 500 }}>{pct(v)}</span>
        </div>
        <div>{title}</div>
        {reset && reset.getTime() > Date.now() && <div className="muted" style={{ fontSize: 12 }}>frei ab {reset.toLocaleString('de-DE', reset.getTime() - Date.now() > 86_400_000 ? { dateStyle: 'medium', timeStyle: 'short' } : { timeStyle: 'short' })}</div>}
      </div>
    )
  }
  return (
    <div ref={ref} style={{ position: 'relative', flex: 'none' }}>
      <button className="pill" style={{ gap: compact ? 6 : 10 }} onClick={() => setOpen(!open)}
        title={`Claude-Abo: verbraucht im 5-Stunden-Fenster und in dieser Woche (${pct(five)} · ${pct(week)})`}>
        {ring(five, '5 Std.')}{ring(week, 'Woche')}
      </button>
      {open && (
        <div className="card no-drag" style={{ position: 'absolute', right: 0, top: 38, zIndex: 50, padding: 18, width: 300, display: 'flex', flexDirection: 'column', gap: 16, animation: 'fade var(--t-fast) var(--ease)' }}>
          <div className="display" style={{ fontSize: 15 }}>Claude-Abo</div>
          <div className="row" style={{ gap: 24, alignItems: 'flex-start' }}>{detail(usage.fiveHour, '5-Stunden-Fenster')}{detail(usage.weekly, 'Diese Woche')}</div>
          <div className="muted" style={{ fontSize: 12 }}>
            {usage.updatedAt ? `Stand: ${relative(usage.updatedAt)}` : 'Noch keine Werte – sie kommen mit der ersten Antwort über das Abo.'}
          </div>
          {usage.refreshProblem && <div style={{ color: 'var(--error)', fontSize: 12 }}>{usage.refreshProblem}</div>}
          <div className="row">
            <Button small disabled={usage.refreshing} onClick={() => void invoke('runtime.refreshUsage')} title="Holt die aktuellen Werte mit einer winzigen Anfrage an Haiku">
              {usage.refreshing ? 'Aktualisiere …' : 'Aktualisieren'}
            </Button>
            <span className="grow" />
            <a href="#" onClick={(e) => { e.preventDefault(); void invoke('app.openExternal', providerInfo.claudeCode.consoleURL) }} style={{ fontSize: 12 }}>Auf claude.ai ansehen</a>
          </div>
        </div>
      )}
    </div>
  )
}
