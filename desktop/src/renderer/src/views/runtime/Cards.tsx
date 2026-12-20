import { useEffect, useState } from 'react'
import type { Decision, PendingApproval, PlanApproval, PlanDecision, TeamMember, TeamRun } from '@shared/api/runtime'
import { modelDisplayName } from '@shared/catalog'
import { Icon } from '@/components/Icon'
import { Orb, orbSeed, type OrbMood } from '@/components/Orb'
import { Button } from '@/components/ui'
import { useLive } from '../shell/live'
import { DiffText } from './Markdown'

// Cards above the composer and in the list: approvals, team plans, a team at work (ChatView.ApprovalCard, TeamViews.swift).

export function Dots(): React.JSX.Element { return <span className="dots"><i /><i /><i /></span> }

export function RoleTag({ text }: { text: string }): React.JSX.Element {
  return <span className="ellipsis" style={{ fontSize: 11, color: 'var(--secondary)', background: 'var(--raised)', borderRadius: 6, padding: '2px 7px', maxWidth: 200, flex: 'none' }}>{text}</span>
}

/** "12 s", "3:05", "1:02:09". */
export function elapsed(startISO: string, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - new Date(startISO).getTime()) / 1000))
  if (s < 60) return `${s} s`
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  const two = (n: number): string => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`
}

export function useTick(on = true, ms = 1000): number {
  const [n, setN] = useState(0)
  useEffect(() => { if (!on) return; const t = setInterval(() => setN((x) => x + 1), ms); return () => clearInterval(t) }, [on, ms])
  return n
}

export function ApprovalCard({ approval, face, onDecide }: { approval: PendingApproval; face: string; onDecide: (d: Decision) => void }): React.JSX.Element {
  useEffect(() => {
    const k = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); onDecide('deny') }
      if (e.key === 'Enter' && e.shiftKey && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onDecide('allow') }
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [onDecide])
  return (
    <div className="card chat-enter" style={{ padding: 16, borderRadius: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="row" style={{ gap: 12 }}>
        <Orb color={approval.actorColor} face={face} mood="waiting" size={34} />
        <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 500 }}>{approval.title}</div>
          <div className="secondary ellipsis selectable" style={{ fontSize: 12, fontFamily: 'var(--font-mono)' }} title={approval.detail}>{approval.detail}</div>
        </div>
        {approval.queued > 0 && <span className="muted" style={{ fontSize: 12 }}>+{approval.queued} warten</span>}
      </div>
      {approval.preview && <DiffText text={approval.preview} maxHeight={220} />}
      <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
        <Button onClick={() => onDecide('deny')}>Ablehnen</Button>
        {approval.canAlwaysAllow && <Button onClick={() => onDecide('always')} title={`${approval.actorName} darf das ab jetzt ohne Nachfrage (im Agent-Editor umstellbar).`}>Immer erlauben</Button>}
        <Button kind="primary" onClick={() => onDecide('allow')}>Erlauben</Button>
      </div>
    </div>
  )
}

function CountdownRing({ remaining, total, paused }: { remaining: number; total: number; paused: boolean }): React.JSX.Element {
  const size = 26, line = 2.5, r = (size - line) / 2, c = 2 * Math.PI * r
  const f = total > 0 ? Math.max(0, Math.min(1, remaining / total)) : 0
  return (
    <span style={{ position: 'relative', width: size, height: size, flex: 'none' }} title={paused ? 'Countdown pausiert' : `Startet in ${Math.ceil(remaining)} Sekunden`}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--raised-hover)" strokeWidth={line} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={paused ? 'var(--muted)' : 'var(--accent)'} strokeWidth={line} strokeLinecap="round"
          strokeDasharray={`${c * f} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <span className="figure" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10 }}>
        {paused ? <Icon name="pause" size={10} /> : Math.ceil(remaining)}
      </span>
    </span>
  )
}

export function PlanCard({ plan, team, actorColor, face, onHold, onDecide }: {
  plan: PlanApproval; team: TeamRun; actorColor: string; face: string; onHold: (h: boolean) => void; onDecide: (d: PlanDecision) => void
}): React.JSX.Element {
  useTick(plan.pausedRemaining === null, 200)
  useEffect(() => () => onHold(false), [onHold])
  const paused = plan.pausedRemaining !== null
  const remaining = paused ? plan.pausedRemaining ?? 0 : Math.max(0, (new Date(plan.deadline ?? 0).getTime() - Date.now()) / 1000)
  const row = (n: string, name: string, text: string, modelID: string, skills: string[], last: boolean): React.JSX.Element => (
    <div key={n} className="row" style={{ alignItems: 'flex-start', gap: 10, padding: '9px 12px', borderBottom: last ? 'none' : '1px solid var(--hairline)' }}>
      <span className="figure muted" style={{ width: 14, fontSize: 12 }}>{n}</span>
      <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
        <div style={{ fontWeight: 500 }}>{name}</div>
        <div className="secondary" style={{ fontSize: 12, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }} title={text}>{text}</div>
        {skills.length > 0 && <div className="muted row" style={{ fontSize: 11, gap: 4 }}><Icon name="puzzle" size={11} />{skills.join(', ')}</div>}
      </div>
      <RoleTag text={modelDisplayName(modelID)} />
    </div>
  )
  return (
    <div className="card chat-enter" style={{ padding: 16, borderRadius: 14, display: 'flex', flexDirection: 'column', gap: 14 }}
      onMouseEnter={() => onHold(true)} onMouseLeave={() => onHold(false)}>
      <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
        <Orb color={actorColor} face={face} mood="waiting" size={34} />
        <div className="col" style={{ gap: 3, minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 500 }}>{plan.actorName} möchte {team.isChain ? 'eine Arbeitskette' : 'ein Team'} starten: {team.title}</div>
          <div className="secondary selectable" style={{ fontSize: 13 }}>{team.goal}</div>
        </div>
      </div>
      <div style={{ background: 'color-mix(in srgb, var(--raised) 50%, transparent)', borderRadius: 10 }}>
        {team.members.map((m, i) => row(String(i + 1), m.name, m.task, m.modelID, m.skills, team.isChain && i === team.members.length - 1))}
        {!team.isChain && row('∑', team.lead.name, 'Führt die Ergebnisse zusammen, prüft sie gegen und schreibt den Bericht.', team.lead.modelID, [], true)}
      </div>
      {team.note && <div className="row secondary" style={{ fontSize: 12, gap: 6 }}><Icon name="gauge" size={13} />{team.note}</div>}
      <div className="row" style={{ gap: 8 }}>
        <span className="muted figure" style={{ fontSize: 12 }}>{paused ? 'Pausiert, solange du liest' : `Startet in ${Math.ceil(remaining)} s von selbst`}</span>
        <span className="grow" />
        <Button onClick={() => onDecide('cancel')}>Abbrechen</Button>
        <Button onClick={() => onDecide('adjust')} title="Schreib im Chat, was am Plan anders sein soll.">Anpassen</Button>
        <CountdownRing remaining={remaining} total={plan.total} paused={paused} />
        <Button kind="primary" onClick={() => onDecide('start')}>Plan freigeben</Button>
      </div>
    </div>
  )
}

export function TeamProgressCard({ team }: { team: TeamRun }): React.JSX.Element {
  useTick()
  const live = useLive()
  const done = team.members.filter((m) => m.state.kind === 'done').length
  const phase = team.isChain && team.phase === 'working' ? `Schritt ${Math.min(done + 1, team.members.length)} von ${team.members.length}`
    : team.phase === 'planning' ? 'wartet auf Freigabe' : team.phase === 'working' ? `${done} von ${team.members.length} fertig` : 'Teamleitung führt zusammen'
  const row = (m: TeamMember, isLead = false): React.JSX.Element => {
    const s = m.state
    const mood: OrbMood = s.kind === 'queued' ? 'idle' : s.kind === 'done' ? 'happy' : s.kind === 'failed' ? 'error' : (live[m.id]?.mood as OrbMood | undefined) ?? 'thinking'
    const status = s.kind === 'queued' ? (isLead ? 'wartet auf die Helfer' : team.isChain ? 'wartet auf den Schritt davor' : 'wartet')
      : s.kind === 'done' ? 'fertig' : s.kind === 'failed' ? s.reason : m.step ?? 'recherchiert'
    return (
      <div key={m.id} className="row" style={{ gap: 10, fontSize: 13 }}>
        <span style={{ opacity: s.kind === 'queued' ? 0.45 : 1, display: 'inline-flex' }}><Orb color={team.colorHex} mood={mood} size={18} animated={s.kind === 'working'} seed={orbSeed(m.id)} /></span>
        <span style={{ fontWeight: 500, flex: 'none' }}>{m.name}</span>
        <span className="muted ellipsis grow" title={status}>{status}</span>
        {s.kind === 'working' && <span className="muted"><Dots /></span>}
        {s.kind === 'done' && <Icon name="check" size={13} color="var(--ready)" />}
        {s.kind === 'failed' && <Icon name="triangle-alert" size={13} color="var(--error)" />}
        <RoleTag text={modelDisplayName(m.modelID)} />
      </div>
    )
  }
  return (
    <div className="card chat-enter" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="row" style={{ gap: 8, fontSize: 13 }}>
        <Icon name={team.isChain ? 'git-branch' : 'users'} size={14} color="var(--secondary)" />
        <span style={{ fontWeight: 500 }}>{team.isChain ? `Kette „${team.title}“` : `Team „${team.title}“`}</span>
        <span className="muted">{phase}</span>
        <span className="grow" />
        <span className="muted figure" style={{ fontSize: 12 }}>{elapsed(team.startedAt)}</span>
      </div>
      <div className="col" style={{ gap: 6 }}>
        {team.members.map((m) => row(m))}
        {!team.isChain && row(team.lead, true)}
      </div>
    </div>
  )
}
