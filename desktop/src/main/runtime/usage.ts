import type { LimitWindow, SubscriptionUsage } from '@shared/api/runtime'
import { settings } from '../db'
import { broadcast } from '../ipc'

// How much of the Claude subscription is used (SubscriptionUsage.swift). Claude Code reports the 5-hour and weekly
// windows with every answer (`rate_limit_event`); Piko keeps the latest values in the setting "subscriptionUsage".

const storeKey = 'subscriptionUsage'
let state: SubscriptionUsage | null = null

function load(): SubscriptionUsage {
  if (state) return state
  const stored = settings.get<{ fiveHour?: LimitWindow | null; weekly?: LimitWindow | null; updatedAt?: string | null } | null>(storeKey, null)
  state = { fiveHour: stored?.fiveHour ?? null, weekly: stored?.weekly ?? null, updatedAt: stored?.updatedAt ?? null, refreshing: false, refreshProblem: null }
  return state
}

export const usage = (): SubscriptionUsage => ({ ...load() })

/** After the reset the window starts empty again. 0…1 */
export function current(w: LimitWindow | null): number {
  if (!w) return 0
  if (w.resetsAt && new Date(w.resetsAt).getTime() < Date.now()) return 0
  return Math.min(1, Math.max(0, w.utilization))
}

export const fiveHourUse = (): number => current(load().fiveHour)
export const weeklyUse = (): number => current(load().weekly)

function publish(): void {
  const s = load()
  settings.set(storeKey, { fiveHour: s.fiveHour, weekly: s.weekly, updatedAt: s.updatedAt })
  broadcast('runtime.usage', usage())
}

/** Reads a `rate_limit_info` object from Claude Code. */
export function updateUsage(info: Record<string, unknown>): void {
  const win = (raw: unknown): LimitWindow | null => {
    const r = raw as { utilization?: number; resetsAt?: number } | undefined
    if (!r || typeof r.utilization !== 'number') return null
    return { utilization: r.utilization, resetsAt: typeof r.resetsAt === 'number' ? new Date(r.resetsAt * 1000).toISOString() : null }
  }
  const windows = (info.unifiedWindows ?? {}) as Record<string, unknown>
  let five = win(windows.five_hour), week = win(windows.seven_day)
  // Older format: one window at the top level.
  if (!five && !week) {
    const single = win(info)
    if (single) { if (info.rateLimitType === 'seven_day') week = single; else five = single }
  }
  if (!five && !week) return
  const s = load()
  if (five) s.fiveHour = five
  if (week) s.weekly = week
  s.updatedAt = new Date().toISOString()
  publish()
}

export function setRefreshing(refreshing: boolean, problem: string | null = null): void {
  const s = load()
  s.refreshing = refreshing
  s.refreshProblem = problem
  broadcast('runtime.usage', usage())
}
