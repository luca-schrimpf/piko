import { useEffect } from 'react'
import { Icon } from '@/components/Icon'
import { LogoOrb } from '@/components/Orb'
import { invoke, isMac } from '@/lib/api'
import { useLive } from './live'

// RailView (RootView.swift): the logo orb, one icon per section, settings at the bottom.
// Mac: the native traffic lights sit at the top left (trafficLightPosition 18/18), so the rail starts below them.
// Windows: the native buttons are at the top right; the rail's top is just a drag area.

const sections: { id: string; title: string; icon: string }[] = [
  { id: 'chats', title: 'Chats', icon: 'messages-square' },
  { id: 'shorts', title: 'Video-Shorts', icon: 'clapperboard' },
  { id: 'knowledge', title: 'Dateien & Wissen', icon: 'folder' },
  { id: 'skills', title: 'Skills', icon: 'puzzle' },
  { id: 'connections', title: 'Verbindungen', icon: 'waypoints' },
  { id: 'automations', title: 'Automationen', icon: 'clock' },
  { id: 'stats', title: 'Statistik', icon: 'chart-column' },
  { id: 'history', title: 'Verlauf', icon: 'rotate-ccw-clock' }
]

function RailButton({ icon, title, active, onClick }: { icon: string; title: string; active: boolean; onClick: () => void }): React.JSX.Element {
  return (
    <button title={title} aria-label={title} aria-pressed={active} onClick={onClick} className="no-drag rail-btn" style={{
      width: 40, height: 40, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: active ? 'var(--raised)' : 'transparent', border: `1px solid ${active ? 'var(--hairline)' : 'transparent'}`,
      color: active ? 'var(--text)' : 'var(--muted)', transition: 'background var(--t-fast) var(--ease), color var(--t-fast) var(--ease), transform var(--t-fast) var(--ease)'
    }}
    onMouseDown={(e) => { e.currentTarget.style.transform = 'scale(0.94)' }}
    onMouseUp={(e) => { e.currentTarget.style.transform = '' }}
    onMouseLeave={(e) => { e.currentTarget.style.transform = '' }}>
      <Icon name={icon} size={17} />
    </button>
  )
}

export function Rail({ section, onSection }: { section: string; onSection: (s: string) => void }): React.JSX.Element {
  const live = useLive()
  // The tray icon gets restless while any agent works (the main window always runs, even when hidden).
  const busy = Object.values(live).some((s) => s.busy)
  useEffect(() => { void invoke('shell.setBusy', busy).catch(() => {}) }, [busy])

  return (
    <div className="col drag" style={{ width: 64, flex: 'none', alignItems: 'center', gap: 4, padding: '12px 0', height: '100%' }}>
      {/* Room for the traffic lights on the Mac; a drag strip on Windows. */}
      <div style={{ height: isMac() ? 36 : 12, flex: 'none' }} />
      <div style={{ paddingBottom: 16 }}><LogoOrb size={28} /></div>
      {sections.map((s) => <RailButton key={s.id} icon={s.icon} title={s.title} active={section === s.id} onClick={() => onSection(s.id)} />)}
      <div className="grow" />
      <RailButton icon="sliders-horizontal" title="Einstellungen" active={section === 'settings'} onClick={() => onSection('settings')} />
    </div>
  )
}
