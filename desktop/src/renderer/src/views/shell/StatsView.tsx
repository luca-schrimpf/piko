import { useMemo, useState, type ReactNode } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Agent, Message } from '@shared/models'
import { modelFor, modelName, providerInfo } from '@shared/catalog'
import { Icon } from '@/components/Icon'
import { Orb, orbSeed } from '@/components/Orb'
import { invoke, useQuery, useSetting } from '@/lib/api'
import { Card, Segmented, budgetColor, budgetFormat, money } from './bits'

// "Statistik" (StatsView.swift): what Piko cost, per day, agent and model, with each agent's budget.

type Range = 'week' | 'thirtyDays' | 'month' | 'all'
const ranges: { value: Range; label: string }[] = [
  { value: 'week', label: '7 Tage' }, { value: 'thirtyDays', label: '30 Tage' }, { value: 'month', label: 'Dieser Monat' }, { value: 'all', label: 'Gesamt' }
]

const startOfDay = (d: Date): Date => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
const monthStart = (): Date => { const d = startOfDay(new Date()); d.setDate(1); return d }
function rangeStart(r: Range): Date {
  const today = startOfDay(new Date())
  if (r === 'week') { today.setDate(today.getDate() - 6); return today }
  if (r === 'thirtyDays') { today.setDate(today.getDate() - 29); return today }
  if (r === 'month') return monthStart()
  return new Date(0)
}
const dayKey = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const DELETED = 'Gelöscht'

type Billed = Message & { agentId: string }

export function StatsView(): React.JSX.Element {
  const [range, setRange] = useState<Range>('month')
  const [totalBudget] = useSetting<number>('totalBudgetUSD', 0)
  const agents = useQuery(() => invoke('shell.billedAgents'), ['agents']) ?? []
  // Everything billed since the earliest point any view needs (the range or this month for the budgets).
  const from = new Date(Math.min(rangeStart(range).getTime(), monthStart().getTime()))
  const billed = useQuery(async () => (await invoke('db.messages.range', from.toISOString(), new Date(Date.now() + 86_400_000).toISOString())).filter((m) => m.costUSD > 0),
    ['messages', 'chats', 'agents'], [range]) ?? []

  const start = rangeStart(range)
  const records = billed.filter((m) => new Date(m.createdAt) >= start)
  const total = records.reduce((s, m) => s + m.costUSD, 0)
  const byId = new Map(agents.map((a) => [a.id, a]))

  return (
    <div className="panel grow" style={{ overflow: 'auto' }}>
      <div className="drag" style={{ height: 'var(--titlebar)', position: 'sticky', top: 0 }} />
      <div className="col" style={{ gap: 16, padding: '0 32px 32px', maxWidth: 1100, margin: '0 auto' }}>
        <div className="row">
          <div className="display grow" style={{ fontSize: 28 }}>Statistik</div>
          <Segmented value={range} options={ranges} onChange={setRange} />
        </div>

        <Tiles records={records} total={total} range={range} />

        {records.length === 0 ? (
          <Card>
            <div className="col" style={{ alignItems: 'center', padding: '32px 0', gap: 10 }}>
              <Orb color="var(--text)" mood="sleeping" size={44} />
              <div className="muted">Keine Kosten in diesem Zeitraum</div>
            </div>
          </Card>
        ) : <>
          <Card>
            <CardTitle>Kosten pro Tag</CardTitle>
            <div style={{ height: 12 }} />
            <DailyChart records={records} agents={agents} range={range} />
          </Card>
          <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
            <Card style={{ flex: 1, minWidth: 0 }}><AgentBreakdown records={records} total={total} byId={byId} /></Card>
            <Card style={{ flex: 1, minWidth: 0 }}><ModelBreakdown records={records} total={total} /></Card>
          </div>
        </>}

        <Card><Budgets agents={agents} billed={billed} totalBudget={totalBudget} /></Card>
      </div>
    </div>
  )
}

function CardTitle({ children }: { children: ReactNode }): React.JSX.Element {
  return <div style={{ fontSize: 15, fontWeight: 500 }}>{children}</div>
}

function Tiles({ records, total, range }: { records: Billed[]; total: number; range: Range }): React.JSX.Element {
  const tokens = records.reduce((s, m) => s + m.inputTokens + m.outputTokens, 0)
  const answers = records.length
  let forecast: string | null = null
  if (range === 'month' && total > 0) {
    const now = new Date()
    const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
    forecast = money((total / now.getDate()) * days)
  }
  const tile = (title: string, value: string, key = false): React.JSX.Element => (
    <div className="card" style={{ flex: 1, minWidth: 0, padding: 20 }}>
      <div className="secondary ellipsis" style={{ fontSize: 13 }}>{title}</div>
      <div className="figure" style={{ fontSize: 28, fontWeight: 500, marginTop: 12, color: key ? 'var(--accent)' : 'var(--text)' }}>{value}</div>
    </div>
  )
  return (
    <div className="row" style={{ gap: 12 }}>
      {tile('Kosten', money(total), true)}
      {tile('Antworten und Werkzeug-Runden', answers.toLocaleString('de-DE'))}
      {tile('Tokens', tokens >= 10_000 ? `${Math.round(tokens / 1000).toLocaleString('de-DE')} Tsd.` : tokens.toLocaleString('de-DE'))}
      {forecast ? tile('Hochrechnung Monat', forecast) : tile('Ø pro Antwort', answers > 0 ? money(total / answers) : '–')}
    </div>
  )
}

function DailyChart({ records, agents, range }: { records: Billed[]; agents: Agent[]; range: Range }): React.JSX.Element {
  const { data, names, colors } = useMemo(() => {
    const byId = new Map(agents.map((a) => [a.id, a]))
    const sums = new Map<string, Map<string, number>>() // agent name → day → cost
    for (const r of records) {
      const name = byId.get(r.agentId)?.name ?? DELETED
      const day = dayKey(new Date(r.createdAt))
      const m = sums.get(name) ?? new Map<string, number>()
      m.set(day, (m.get(day) ?? 0) + r.costUSD)
      sums.set(name, m)
    }
    // Agents in list order, each in its own orb colour.
    const names = [...agents.map((a) => a.name).filter((n) => sums.has(n)), ...(sums.has(DELETED) ? [DELETED] : [])]
    const colors = names.map((n) => agents.find((a) => a.name === n)?.colorHex ?? '#85858B')
    const first = range === 'all'
      ? startOfDay(new Date(records.reduce((min, r) => (r.createdAt < min ? r.createdAt : min), records[0]?.createdAt ?? new Date().toISOString())))
      : rangeStart(range)
    const data: Record<string, number | string>[] = []
    for (let d = new Date(first); d <= new Date(); d.setDate(d.getDate() + 1)) {
      const key = dayKey(d)
      const row: Record<string, number | string> = { day: d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' }) }
      for (const n of names) row[n] = sums.get(n)?.get(key) ?? 0
      data.push(row)
    }
    return { data, names, colors }
  }, [records, agents, range])
  const yLabel = (usd: number): string => (usd === 0 ? '0 $' : usd.toLocaleString('de-DE', { minimumFractionDigits: usd < 0.01 ? 3 : 2, maximumFractionDigits: usd < 0.01 ? 3 : 2 }) + ' $')
  const tick = { fill: '#85858B', fontSize: 11 }
  return (
    <div style={{ height: 280 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="rgba(237,237,237,0.08)" />
          <XAxis dataKey="day" tick={tick} axisLine={false} tickLine={false} interval={range === 'week' ? 0 : 6} />
          <YAxis tick={tick} axisLine={false} tickLine={false} tickFormatter={yLabel} width={64} />
          <Tooltip cursor={{ fill: 'rgba(237,237,237,0.04)' }} formatter={(v) => money(Number(v))}
            contentStyle={{ background: 'var(--card)', border: '1px solid var(--hairline)', borderRadius: 8, fontSize: 12 }} labelStyle={{ color: 'var(--secondary)' }} />
          <Legend align="left" iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: 'var(--secondary)' }} />
          {names.map((n, i) => <Bar key={n} dataKey={n} stackId="a" fill={colors[i]} radius={i === names.length - 1 ? [2, 2, 0, 0] : 0} isAnimationActive={false} />)}
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

function ShareBar({ fraction, color }: { fraction: number; color: string }): React.JSX.Element {
  return (
    <div style={{ height: 4, borderRadius: 2, background: 'var(--raised)', position: 'relative', flex: 1 }}>
      <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 2, background: color, width: `max(4px, ${Math.min(1, fraction) * 100}%)`, transition: 'width var(--t-enter) var(--ease)' }} />
    </div>
  )
}

function ShareRow({ leading, name, detail, cost, share, color }: { leading: ReactNode; name: string; detail: string; cost: number; share: number; color: string }): React.JSX.Element {
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row" style={{ gap: 10 }}>
        <div style={{ width: 26, height: 26, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{leading}</div>
        <div className="grow">
          <div style={{ fontSize: 14, fontWeight: 500 }} className="ellipsis">{name}</div>
          <div className="muted" style={{ fontSize: 12 }}>{detail}</div>
        </div>
        <div className="figure" style={{ fontSize: 14, fontWeight: 500 }}>{money(cost)}</div>
        <div className="figure muted" style={{ fontSize: 12, width: 38, textAlign: 'right' }}>{Math.round(share * 100)} %</div>
      </div>
      <ShareBar fraction={share} color={color} />
    </div>
  )
}

function AgentBreakdown({ records, total, byId }: { records: Billed[]; total: number; byId: Map<string, Agent> }): React.JSX.Element {
  const groups = new Map<string, { cost: number; count: number }>()
  for (const r of records) {
    const key = byId.has(r.agentId) ? r.agentId : DELETED
    const g = groups.get(key) ?? { cost: 0, count: 0 }
    g.cost += r.costUSD; g.count += 1
    groups.set(key, g)
  }
  const rows = [...groups.entries()].sort((a, b) => b[1].cost - a[1].cost)
  return (
    <div className="col" style={{ gap: 12 }}>
      <CardTitle>Nach Agent</CardTitle>
      {rows.map(([id, g]) => {
        const a = byId.get(id)
        return <ShareRow key={id} name={a?.name ?? 'Gelöschte Agenten'} detail={`${g.count} Antworten`} cost={g.cost} share={total > 0 ? g.cost / total : 0}
          color={a?.colorHex ?? 'var(--muted)'}
          leading={a ? <Orb color={a.colorHex} face={a.face} seed={orbSeed(a.id)} size={22} animated={false} /> : <Icon name="trash" size={15} color="var(--muted)" />} />
      })}
    </div>
  )
}

function ModelBreakdown({ records, total }: { records: Billed[]; total: number }): React.JSX.Element {
  const groups = new Map<string, { cost: number; tokens: number }>()
  for (const r of records) {
    const key = r.modelID ?? '?'
    const g = groups.get(key) ?? { cost: 0, tokens: 0 }
    g.cost += r.costUSD; g.tokens += r.inputTokens + r.outputTokens
    groups.set(key, g)
  }
  const rows = [...groups.entries()].sort((a, b) => b[1].cost - a[1].cost)
  return (
    <div className="col" style={{ gap: 12 }}>
      <CardTitle>Nach Modell</CardTitle>
      {rows.map(([id, g]) => {
        const m = modelFor(id)
        return <ShareRow key={id} name={m ? modelName(m) : id} detail={`${g.tokens.toLocaleString('de-DE')} Tokens`} cost={g.cost} share={total > 0 ? g.cost / total : 0}
          color="var(--secondary)"
          leading={m ? <span title={providerInfo[m.provider].displayName} style={{ width: 10, height: 10, borderRadius: 5, background: m.colorHex }} /> : null} />
      })}
    </div>
  )
}

function Budgets({ agents, billed, totalBudget }: { agents: Agent[]; billed: Billed[]; totalBudget: number }): React.JSX.Element {
  const ms = monthStart()
  const thisMonth = billed.filter((m) => new Date(m.createdAt) >= ms)
  const spentBy = new Map<string, number>()
  for (const m of thisMonth) spentBy.set(m.agentId, (spentBy.get(m.agentId) ?? 0) + m.costUSD)
  const row = (key: string, name: string, leading: ReactNode, spent: number, limit: number): React.JSX.Element => {
    const f = limit > 0 ? spent / limit : 0
    return (
      <div key={key} className="row" style={{ gap: 12 }}>
        <div style={{ width: 26, height: 26, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{leading}</div>
        <div className="ellipsis" style={{ width: 140, fontSize: 14, fontWeight: 500 }}>{name}</div>
        <ShareBar fraction={Math.min(f, 1)} color={budgetColor(f)} />
        <div className="figure" style={{ width: 150, textAlign: 'right', fontSize: 12, color: limit > 0 && f >= 0.8 ? budgetColor(f) : 'var(--secondary)' }}>
          {limit > 0 ? `${money(spent)} / ${budgetFormat(limit)}` : `${money(spent)} · kein Limit`}
        </div>
      </div>
    )
  }
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="row">
        <div className="grow"><CardTitle>Budgets diesen Monat</CardTitle></div>
        <div className="muted" style={{ fontSize: 12 }}>ab 80 % Warnung · bei 100 % Stopp</div>
      </div>
      {totalBudget > 0 && row('total', 'Piko insgesamt', <Icon name="sigma" size={15} color="var(--secondary)" />, thisMonth.reduce((s, m) => s + m.costUSD, 0), totalBudget)}
      {agents.map((a) => row(a.id, a.name, <Orb color={a.colorHex} face={a.face} seed={orbSeed(a.id)} size={22} animated={false} />, spentBy.get(a.id) ?? 0, a.monthlyBudgetUSD))}
    </div>
  )
}
