import type { Agent } from '@shared/models'
import { agents, messages, settings } from '../db'
import { notify } from '../shell/notify'

// Monthly limits (Budget.swift): per agent (monthlyBudgetUSD) and optionally for all of Piko ("totalBudgetUSD").
// From 80 % Piko warns, at 100 % it stops new requests and running tool loops.

const warnAt = 0.8
export const formatUSD = (usd: number): string => usd.toLocaleString('de-DE', { minimumFractionDigits: usd < 10 ? 2 : 0, maximumFractionDigits: usd < 10 ? 2 : 0 }) + ' $'

function monthStart(): Date { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d }

export function totalSpentThisMonth(): number {
  return messages.range(monthStart().toISOString(), new Date(Date.now() + 86_400_000).toISOString()).reduce((s, m) => s + (m.costUSD > 0 ? m.costUSD : 0), 0)
}

const spent = (agent: Agent): number => (agents.get(agent.id) ? agents.spentThisMonth(agent.id) : 0)

/** Why `agent` may not start (or continue) a request, if it may not. */
export function blockReason(agent: Agent): string | null {
  if (agent.monthlyBudgetUSD > 0 && spent(agent) >= agent.monthlyBudgetUSD) {
    return `${agent.name} hat das Monatsbudget von ${formatUSD(agent.monthlyBudgetUSD)} erreicht. Erhöhe es im Agent-Editor, um weiterzumachen.`
  }
  const total = settings.get<number>('totalBudgetUSD', 0)
  if (total > 0 && totalSpentThisMonth() >= total) return `Das Gesamtbudget von ${formatUSD(total)} für diesen Monat ist erreicht. Du kannst es in den Einstellungen erhöhen.`
  return null
}

function warn(key: string, fraction: number, name: string, limit: number, agentId: string | null): void {
  const level = fraction >= 1 ? 2 : fraction >= warnAt ? 1 : 0
  if (!level) return
  const d = new Date()
  const storeKey = `budgetWarned.${key}.${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  if (settings.get<number>(storeKey, 0) >= level) return
  settings.set(storeKey, level)
  if (level === 2) notify({ title: `Budget erreicht: ${name}`, body: `${formatUSD(limit)} für diesen Monat sind aufgebraucht. Neue Anfragen sind gestoppt, bis du das Budget erhöhst.`, agentId })
  else notify({ title: `Budget fast aufgebraucht: ${name}`, body: `${Math.floor(fraction * 100)} % von ${formatUSD(limit)} für diesen Monat sind verbraucht.`, agentId })
}

/** One notification per month and level (80 %, 100 %) for the agent and for the total. */
export function checkWarnings(agent: Agent): void {
  if (agent.monthlyBudgetUSD > 0 && agents.get(agent.id)) warn(agent.id, spent(agent) / agent.monthlyBudgetUSD, agent.name, agent.monthlyBudgetUSD, agent.id)
  const total = settings.get<number>('totalBudgetUSD', 0)
  if (total > 0) warn('total', totalSpentThisMonth() / total, 'Piko insgesamt', total, null)
}
