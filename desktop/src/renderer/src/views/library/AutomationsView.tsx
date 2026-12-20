import { useEffect, useRef, useState } from 'react'
import { newSchedule, nextRun, type Agent, type Schedule, type ScheduleKind } from '@shared/models'
import { Button, Toggle } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { Orb } from '@/components/Orb'
import { invoke, useEvent, useQuery } from '@/lib/api'
import { Confirm, dateTime, DetailPanel, ListItem, Section, SidePanel } from './common'

// "Automationen" (Views/AutomationsView.swift): recurring tasks per agent. List on the left, editor on the right.

const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag']
const KINDS: { value: ScheduleKind; label: string }[] = [
  { value: 'daily', label: 'Täglich' }, { value: 'weekly', label: 'Wöchentlich' }, { value: 'interval', label: 'Alle … Minuten' }
]
const pad = (n: number): string => String(n).padStart(2, '0')

export function summaryOf(s: Schedule): string {
  const time = `${pad(s.hour)}:${pad(s.minute)}`
  if (s.kind === 'daily') return `Täglich um ${time}`
  if (s.kind === 'weekly') return `${WEEKDAYS[(s.weekday - 1) % 7]} um ${time}`
  return s.intervalMinutes % 60 === 0 ? `Alle ${s.intervalMinutes / 60} Std.` : `Alle ${s.intervalMinutes} Min.`
}

/** Saves a change and recomputes the next run (Schedule.reschedule). */
function save(s: Schedule, patch: Partial<Schedule>): void {
  const next = { ...s, ...patch }
  void invoke('db.schedules.patch', s.id, { ...patch, nextRunAt: next.isEnabled ? nextRun(next).toISOString() : null })
}

function useRunning(): string[] {
  const [ids, setIds] = useState<string[]>([])
  useEffect(() => { void invoke('library.automations.running').then(setIds) }, [])
  useEvent('library.automations.running', (e) => setIds(e.ids))
  return ids
}

export function AutomationsView({ onOpenAgent }: { onOpenAgent: (agentId: string) => void }): React.JSX.Element {
  const schedules = (useQuery(() => invoke('db.schedules.list'), ['schedules']) ?? []).slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const agents = useQuery(() => invoke('db.agents.list'), ['agents']) ?? []
  const running = useRunning()
  const [selectedID, setSelectedID] = useState<string | null>(null)
  const selected = schedules.find((s) => s.id === selectedID) ?? schedules[0] ?? null
  const agentOf = (s: Schedule): Agent | undefined => agents.find((a) => a.id === s.agentId)

  const add = async (): Promise<void> => {
    const main = agents.find((a) => a.isMain) ?? agents[0]
    const s = await invoke('db.schedules.put', newSchedule({ title: 'Neue Automation', prompt: '', agentId: main?.id ?? null, isEnabled: false }))
    setSelectedID(s.id)
  }

  return (
    <div className="row grow" style={{ gap: 8, alignItems: 'stretch', minWidth: 0 }}>
      <SidePanel title="Automationen" actions={<Button icon="plus" title="Neue Automation" aria-label="Neue Automation" style={{ borderRadius: 16, width: 32, height: 32 }} onClick={() => void add()} />}>
        {schedules.length === 0
          ? <div className="col" style={{ alignItems: 'center', paddingTop: 40, gap: 10 }}>
              <Orb color="#EDEDED" size={44} />
              <div className="muted" style={{ textAlign: 'center', whiteSpace: 'pre-line' }}>{'Noch keine Automationen.\nLeg eine an, z. B. ein Morgen-Briefing um 8 Uhr.'}</div>
            </div>
          : schedules.map((s) => {
              const a = agentOf(s), isRunning = running.includes(s.id)
              return (
                <ListItem key={s.id} active={s.id === selected?.id} onClick={() => setSelectedID(s.id)}>
                  {a && <Orb color={a.colorHex} face={a.face} size={30} mood={isRunning ? 'working' : 'idle'} />}
                  <div className="grow">
                    <div className="ellipsis" style={{ fontSize: 14, fontWeight: 500, color: s.isEnabled ? undefined : 'var(--muted)' }}>{s.title}</div>
                    <div className="ellipsis" style={{ fontSize: 12, color: isRunning ? 'var(--ready)' : 'var(--muted)' }}>
                      {isRunning ? 'läuft gerade …' : `${a?.name ?? '?'} · ${summaryOf(s)}`}
                    </div>
                  </div>
                  {s.lastFailed
                    ? <span title="Letzter Lauf hat nicht geklappt"><Icon name="triangle-alert" size={14} color="var(--error)" /></span>
                    : !s.isEnabled && <span className="muted" style={{ fontSize: 11, fontWeight: 600 }}>pausiert</span>}
                </ListItem>
              )
            })}
      </SidePanel>
      {selected
        ? <ScheduleEditor key={selected.id} schedule={selected} agents={agents} running={running.includes(selected.id)} onOpenAgent={onOpenAgent} />
        : <div className="panel grow" />}
    </div>
  )
}

function ScheduleEditor({ schedule: s, agents, running, onOpenAgent }: { schedule: Schedule; agents: Agent[]; running: boolean; onOpenAgent: (id: string) => void }): React.JSX.Element {
  const agent = agents.find((a) => a.id === s.agentId)
  const [title, setTitle] = useState(s.title)
  const [prompt, setPrompt] = useState(s.prompt)
  const [confirm, setConfirm] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const canEnable = prompt.trim() !== '' && !!agent

  // Typed text is saved shortly after typing stops (and when leaving the field).
  const saveText = (patch: Partial<Schedule>, now = false): void => {
    if (timer.current) clearTimeout(timer.current)
    const go = (): void => save(s, patch)
    if (now) go(); else timer.current = setTimeout(go, 500)
  }
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const time = `${pad(s.hour)}:${pad(s.minute)}`
  const setTime = (v: string): void => { const [h, m] = v.split(':').map(Number); if (!isNaN(h) && !isNaN(m)) save(s, { hour: h, minute: m }) }

  return (
    <DetailPanel maxWidth={820}>
      <div className="row" style={{ gap: 16 }}>
        {agent && <Orb color={agent.colorHex} face={agent.face} size={48} mood={running ? 'working' : 'idle'} />}
        <input className="grow display" value={title} placeholder="Name" aria-label="Name"
          style={{ fontSize: 22, border: 0, outline: 0, background: 'transparent', minWidth: 0 }}
          onChange={(e) => { setTitle(e.target.value); saveText({ title: e.target.value }) }}
          onBlur={() => saveText({ title }, true)} onKeyDown={(e) => { if (e.key === 'Enter') saveText({ title }, true) }} />
        <span className="secondary">Aktiv</span>
        <span title={canEnable ? 'Automation an- oder ausschalten' : 'Erst Agent und Auftrag festlegen'}>
          <Toggle on={s.isEnabled} disabled={!canEnable && !s.isEnabled} onChange={(on) => save(s, { isEnabled: on && canEnable, prompt })} />
        </span>
      </div>

      <Section title="Agent">
        <select className="field" style={{ maxWidth: 260 }} value={s.agentId ?? ''} onChange={(e) => save(s, { agentId: e.target.value || null })}>
          {!agent && <option value="">–</option>}
          {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </Section>

      <Section title="Auftrag" hint="Was der Agent jedes Mal tun soll – so, als würdest du ihm schreiben.">
        <textarea className="field" value={prompt} style={{ minHeight: 110, fontSize: 14, background: 'var(--card)', padding: 10 }}
          onChange={(e) => {
            const v = e.target.value
            setPrompt(v)
            saveText(v.trim() === '' && s.isEnabled ? { prompt: v, isEnabled: false } : { prompt: v }, v.trim() === '' && s.isEnabled)
          }}
          onBlur={() => saveText({ prompt }, true)} />
      </Section>

      <Section title="Wann">
        <div className="row raised" style={{ borderRadius: 8, padding: 2, gap: 2, width: 'fit-content' }}>
          {KINDS.map((k) => (
            <button key={k.value} onClick={() => save(s, { kind: k.value })}
              style={{ height: 26, padding: '0 12px', border: 0, borderRadius: 6, background: s.kind === k.value ? 'var(--raised-hover)' : 'transparent' }}>{k.label}</button>
          ))}
        </div>
        <div className="row" style={{ gap: 12 }}>
          {s.kind === 'daily' && <label className="row"><span className="secondary">Uhrzeit</span>
            <input type="time" className="field" style={{ width: 110 }} value={time} onChange={(e) => setTime(e.target.value)} /></label>}
          {s.kind === 'weekly' && <>
            <label className="row"><span className="secondary">Tag</span>
              <select className="field" style={{ width: 170 }} value={s.weekday} onChange={(e) => save(s, { weekday: Number(e.target.value) })}>
                {/* Monday first, like a German calendar. */}
                {[2, 3, 4, 5, 6, 7, 1].map((d) => <option key={d} value={d}>{WEEKDAYS[d - 1]}</option>)}
              </select></label>
            <label className="row"><span className="secondary">um</span>
              <input type="time" className="field" style={{ width: 110 }} value={time} onChange={(e) => setTime(e.target.value)} /></label>
          </>}
          {s.kind === 'interval' && <label className="row"><span className="secondary">Alle</span>
            <select className="field" style={{ width: 160 }} value={s.intervalMinutes} onChange={(e) => save(s, { intervalMinutes: Number(e.target.value) })}>
              {[15, 30, 60, 120, 240, 480, 720].map((m) => <option key={m} value={m}>{m < 60 ? `${m} Minuten` : `${m / 60} Stunden`}</option>)}
              {![15, 30, 60, 120, 240, 480, 720].includes(s.intervalMinutes) && <option value={s.intervalMinutes}>{s.intervalMinutes} Minuten</option>}
            </select></label>}
        </div>
      </Section>

      <label className="row" style={{ gap: 8 }}>
        <input type="checkbox" checked={s.notify} onChange={(e) => save(s, { notify: e.target.checked })} style={{ accentColor: 'var(--accent)' }} />
        <span>Mitteilung mit dem Ergebnis schicken</span>
      </label>

      <Section title="Status">
        <div className="col" style={{ gap: 6, alignItems: 'stretch' }}>
          <StatusLine icon="calendar" text={s.isEnabled ? `Nächster Lauf: ${dateTime(s.nextRunAt)}` : 'Ausgeschaltet'} />
          {agent?.status === 'paused' && <StatusLine icon="circle-pause" text={`${agent.name} ist pausiert – Läufe werden übersprungen.`} />}
          {s.lastRunAt && <>
            <StatusLine icon={s.lastFailed ? 'triangle-alert' : 'circle-check'} text={`Zuletzt: ${dateTime(s.lastRunAt)}`} />
            {s.lastResult && <div className="card selectable" style={{ padding: 10, fontSize: 13, color: s.lastFailed ? 'var(--error)' : 'var(--secondary)',
              display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{s.lastResult}</div>}
          </>}
        </div>
      </Section>

      <div className="row" style={{ gap: 10 }}>
        <Button kind="primary" icon="play" disabled={running || !canEnable}
          onClick={() => { save(s, { prompt, title }); void invoke('library.automations.run', s.id) }}>{running ? 'Läuft …' : 'Jetzt ausführen'}</Button>
        {agent && s.lastRunAt && <Button icon="message-circle" onClick={() => onOpenAgent(agent.id)}>Chat öffnen</Button>}
        <div className="grow" />
        <Button kind="danger" icon="trash-2" onClick={() => setConfirm(true)}>Löschen</Button>
      </div>

      {confirm && <Confirm title={`„${s.title}“ löschen?`} action="Löschen" detail="Der Chat mit den bisherigen Ergebnissen bleibt erhalten."
        onClose={() => setConfirm(false)} onConfirm={() => void invoke('db.schedules.delete', s.id)} />}
    </DetailPanel>
  )
}

function StatusLine({ icon, text }: { icon: string; text: string }): React.JSX.Element {
  return <div className="row secondary" style={{ fontSize: 13 }}><Icon name={icon} size={14} />{text}</div>
}
