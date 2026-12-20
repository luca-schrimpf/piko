import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '@/components/Icon'
import { Orb, orbSeed, presenceOf } from '@/components/Orb'
import { Button } from '@/components/ui'
import { invoke, modKey, useEvent, useQuery } from '@/lib/api'
import { relative } from './bits'
import { isBusy, moodOf, useLive } from './live'

// The popover behind Piko's tray icon (MenuBarView.swift): who's doing what, the next automations, open/quit.

export function TrayView(): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const live = useLive()
  const agents = useQuery(() => invoke('db.agents.list'), ['agents']) ?? []
  const schedules = useQuery(() => invoke('db.schedules.list'), ['schedules']) ?? []
  const [running, setRunning] = useState<string[]>([])
  useEffect(() => { invoke('library.automations.running').then(setRunning).catch(() => {}) }, [])
  useEvent('library.automations.running', (e) => setRunning(e.ids))
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t) }, [])

  const active = schedules.filter((schedule) => running.includes(schedule.id))
    .sort((a, b) => (a.lastRunAt ?? '').localeCompare(b.lastRunAt ?? ''))
  const upcoming = schedules.filter((s) => s.isEnabled && s.nextRunAt && !running.includes(s.id))
    .sort((a, b) => (a.nextRunAt! < b.nextRunAt! ? -1 : 1)).slice(0, 3)
  const anyBusy = agents.some((a) => isBusy(a.id, live))

  // The window is as tall as its content.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const report = (): void => { void invoke('shell.tray.resize', el.getBoundingClientRect().height).catch(() => {}) }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const k = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') void invoke('shell.tray.hide')
      if (!(e.metaKey || e.ctrlKey)) return
      if (e.key.toLowerCase() === 'o') { e.preventDefault(); void invoke('shell.openMain') }
      if (e.key.toLowerCase() === 'q') { e.preventDefault(); void invoke('app.quit') }
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [])

  const open = (agentId?: string): void => { void invoke('shell.openMain', agentId ? { section: 'chats', agentId } : undefined) }

  return (
    <div ref={ref} className="col" style={{ gap: 12, padding: 16, width: 300, maxHeight: 640, overflowY: 'auto', background: 'var(--panel)' }}>
      <div className="row" style={{ gap: 10 }}>
        <div style={{ width: 34, height: 34, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Orb color="var(--text)" mood={anyBusy ? 'writing' : 'idle'} size={30} />
        </div>
        <div className="display" style={{ fontSize: 17 }}>Piko</div>
      </div>

      <div className="col" style={{ gap: 2 }}>
        {agents.map((a) => {
          const mood = moodOf(a, live)
          return (
            <button key={a.id} className="list-row" onClick={() => open(a.id)} style={{ border: 'none', background: 'transparent', padding: '4px 8px', textAlign: 'left' }}>
              <div style={{ width: 26, height: 26, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Orb color={a.colorHex} face={a.face} seed={orbSeed(a.id)} mood={mood} size={22} animated={isBusy(a.id, live)} />
              </div>
              <span className="grow ellipsis" style={{ fontSize: 13, fontWeight: 500 }}>{a.name}</span>
              <span className="muted" style={{ fontSize: 12 }}>{presenceOf(mood).short}</span>
            </button>
          )
        })}
      </div>

      {active.length > 0 && <>
        <div style={{ height: 1, background: 'var(--hairline)' }} />
        <section className="col" aria-label="Läuft gerade" style={{ gap: 6 }}>
          <div className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Läuft gerade</div>
          {active.map((schedule) => (
            <div key={schedule.id} className="row" style={{ gap: 8 }} title={schedule.title}>
              <Icon name="circle-play" size={14} color="var(--accent)" />
              <span className="grow ellipsis" style={{ fontSize: 13 }}>{schedule.title}</span>
            </div>
          ))}
        </section>
      </>}

      {upcoming.length > 0 && <>
        <div style={{ height: 1, background: 'var(--hairline)' }} />
        <div className="col" style={{ gap: 6 }}>
          <div className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Als Nächstes</div>
          {upcoming.map((s) => (
            <div key={s.id} className="row" style={{ gap: 8 }}>
              <Icon name="clock" size={14} color="var(--muted)" />
              <span className="grow ellipsis" style={{ fontSize: 13 }}>{s.title}</span>
              <span className="muted" style={{ fontSize: 12 }}>{relative(s.nextRunAt!)}</span>
            </div>
          ))}
        </div>
      </>}

      <div style={{ height: 1, background: 'var(--hairline)' }} />
      <div className="row">
        <Button small onClick={() => open()} title={`${modKey()}O`}>Piko öffnen</Button>
        <div className="grow" />
        <Button small onClick={() => void invoke('app.quit')} title={`${modKey()}Q`}>Beenden</Button>
      </div>
    </div>
  )
}
