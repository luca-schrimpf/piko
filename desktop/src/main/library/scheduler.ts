import { powerMonitor } from 'electron'
import { nextRun, type Schedule } from '@shared/models'
import { agents as agentsTable, schedules as schedulesTable } from '../db'
import { broadcast } from '../ipc'
import { runPrompt } from '../runtime/service'
import { notify, plain } from './notify'

// Automations (Piko/Services/Scheduler.swift): runs due schedules every 30 seconds while Piko is running (also with the
// window closed, from the tray). Runs missed while Piko was closed or the computer slept happen once, right away.

const running = new Set<string>()
let timer: NodeJS.Timeout | null = null

export const runningSchedules = (): string[] => [...running]
const announce = (): void => broadcast('library.automations.running', { ids: [...running] })

/** The chat an automation writes to. */
export const chatTitleOf = (s: Schedule): string => `⏱ ${s.title}`

export function startScheduler(): void {
  if (timer) return
  // Fill in missing next-run dates.
  for (const s of schedulesTable.list()) {
    if (s.isEnabled && !s.nextRunAt) schedulesTable.patch(s.id, { nextRunAt: nextRun(s).toISOString() })
  }
  timer = setInterval(tick, 30_000)
  setTimeout(tick, 3_000)
  // After sleep the interval may have skipped due times: look right away (and once more when the network is back).
  powerMonitor.on('resume', () => { setTimeout(tick, 5_000); setTimeout(tick, 30_000) })
  powerMonitor.on('unlock-screen', () => setTimeout(tick, 2_000))
}

export function tick(): void {
  const now = Date.now()
  for (const s of schedulesTable.list()) {
    if (!s.isEnabled || !s.nextRunAt || Date.parse(s.nextRunAt) > now || running.has(s.id)) continue
    const agent = s.agentId ? agentsTable.get(s.agentId) : null
    if (!agent) continue
    if (agent.status === 'paused') {
      // Paused agents skip their turn instead of piling up runs.
      schedulesTable.patch(s.id, { nextRunAt: nextRun(s, new Date(now)).toISOString() })
      continue
    }
    runSchedule(s.id)
  }
}

/** Runs one automation now: prompt into its chat, wait for the answer, store the result, notify. */
export function runSchedule(id: string): void {
  const s = schedulesTable.get(id)
  if (!s || running.has(s.id)) return
  const agent = s.agentId ? agentsTable.get(s.agentId) : null
  if (!agent) return
  running.add(s.id)
  announce()
  const started = new Date()
  schedulesTable.patch(s.id, { lastRunAt: started.toISOString(), nextRunAt: s.isEnabled ? nextRun(s, started).toISOString() : null })
  void (async () => {
    let text: string, failed: boolean, chatId: string | null = null
    try {
      const r = await runPrompt({
        agentId: agent.id, chatTitle: chatTitleOf(s), unattended: true,
        prompt: `**Automation „${s.title}“:** ${s.prompt}`
      })
      chatId = r.chatId
      failed = r.failed
      text = r.text.trim() || (failed ? `${agent.name} ist gerade beschäftigt.` : 'Keine Antwort.')
    } catch (e) {
      failed = true
      text = e instanceof Error ? e.message : String(e)
    } finally {
      running.delete(s.id)
      announce()
    }
    const p = plain(text)
    schedulesTable.patch(s.id, { lastResult: p.slice(0, 400), lastFailed: failed })
    const fresh = schedulesTable.get(s.id) ?? s
    if (fresh.notify || failed) {
      notify(failed ? `${agent.name}: „${s.title}“ hat nicht geklappt` : `${agent.name} · ${s.title}`, p.slice(0, 220), agent.id, chatId)
    }
  })()
}
