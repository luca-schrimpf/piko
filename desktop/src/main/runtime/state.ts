import type { Agent } from '@shared/models'
import type { AgentLiveState, Decision, PendingApproval, PlanApproval, PlanDecision, RuntimeError, RuntimeMood, TeamRun, VideoJob } from '@shared/api/runtime'
import { broadcast } from '../ipc'
import { notify } from '../shell/notify'

// The live, non-persisted part of AgentRuntime.swift: moods, running tasks, approvals, plans, teams, errors.
// Every change goes out as the agent's whole AgentLiveState ("runtime.state").

interface Approval {
  card: Omit<PendingApproval, 'queued'>
  resolve: (d: Decision) => void
}

interface Plan {
  id: string
  actorId: string
  actorName: string
  /** ms timestamp; null while paused. */
  deadline: number | null
  pausedRemaining: number | null
  total: number
  resolve: (d: PlanDecision) => void
}

const moods = new Map<string, RuntimeMood>()
const errors = new Map<string, RuntimeError>()
const steps = new Map<string, string>()
const startedAt = new Map<string, string>()
const chatOf = new Map<string, string>()
const videoJobs = new Map<string, VideoJob>()
/** Running top-level requests, keyed by the agent whose chat started them. */
export const tasks = new Map<string, AbortController>()
/** Agents working on a task from another agent → the owner of the run. */
export const delegatedBy = new Map<string, string>()
const approvals = new Map<string, Approval>()
const queued = new Map<string, Approval[]>()
const plans = new Map<string, Plan>()
export const teams = new Map<string, TeamRun>()
/** Team helpers and leads (memory only) → the owner whose team they work in and their place (null = lead). */
export const helpers = new Map<string, { owner: string; index: number | null }>()

export const isHelper = (id: string): boolean => helpers.has(id)
export const isBusy = (id: string): boolean => tasks.has(id) || delegatedBy.has(id)

export function helpersOf(owner: string): string[] {
  return [...delegatedBy.entries()].filter(([, o]) => o === owner).map(([id]) => id)
    .sort((a, b) => (startedAt.get(a) ?? '').localeCompare(startedAt.get(b) ?? '') || a.localeCompare(b))
}

export function stateOf(agentId: string): AgentLiveState {
  const a = approvals.get(agentId)
  const p = plans.get(agentId)
  const plan: PlanApproval | null = p ? {
    id: p.id, actorId: p.actorId, actorName: p.actorName,
    deadline: p.deadline === null ? null : new Date(p.deadline).toISOString(), pausedRemaining: p.pausedRemaining, total: p.total
  } : null
  return {
    agentId, mood: moods.get(agentId) ?? 'idle', busy: isBusy(agentId), chatId: chatOf.get(agentId) ?? null,
    startedAt: startedAt.get(agentId) ?? null, step: steps.get(agentId) ?? null, error: errors.get(agentId) ?? null,
    approval: a ? { ...a.card, queued: queued.get(agentId)?.length ?? 0 } : null, plan, team: teams.get(agentId) ?? null,
    helpers: helpersOf(agentId), delegatedBy: delegatedBy.get(agentId) ?? null, videoJob: videoJobs.get(agentId) ?? null
  }
}

/** Sends the agent's state to every window (helpers are shown through their owner's team card). */
export function emit(agentId: string): void {
  const h = helpers.get(agentId)
  if (h) { emit(h.owner); return }
  broadcast('runtime.state', stateOf(agentId))
}

export function allStates(): AgentLiveState[] {
  const ids = new Set([...moods.keys(), ...errors.keys(), ...tasks.keys(), ...delegatedBy.keys(), ...approvals.keys(), ...plans.keys(), ...teams.keys(), ...videoJobs.keys()])
  return [...ids].filter((id) => !helpers.has(id)).map(stateOf)
}

export function setMood(agentId: string, mood: RuntimeMood | null): void {
  if (mood && mood !== 'idle') moods.set(agentId, mood); else moods.delete(agentId)
  emit(agentId)
}
export const moodOf = (agentId: string): RuntimeMood => moods.get(agentId) ?? 'idle'

export function setStep(agentId: string, step: string | null): void {
  if (step) steps.set(agentId, step); else steps.delete(agentId)
  const h = helpers.get(agentId)
  if (h) {
    const team = teams.get(h.owner)
    if (team) {
      if (h.index === null) team.lead = { ...team.lead, step }
      else if (team.members[h.index]) team.members[h.index] = { ...team.members[h.index], step }
    }
  }
  emit(agentId)
}

export function setRunning(agentId: string, running: boolean, chatId?: string | null): void {
  if (running) { startedAt.set(agentId, new Date().toISOString()); if (chatId) chatOf.set(agentId, chatId) } else { startedAt.delete(agentId); chatOf.delete(agentId) }
  steps.delete(agentId)
  emit(agentId)
}

export function setError(agentId: string, e: RuntimeError | null): void {
  if (e) errors.set(agentId, e); else errors.delete(agentId)
  emit(agentId)
}
export const errorOf = (agentId: string): RuntimeError | null => errors.get(agentId) ?? null

/** Shows the error and the error face for a moment (AgentRuntime.fail). */
export function fail(agentId: string, e: RuntimeError): void {
  errors.set(agentId, e)
  setMood(agentId, 'error')
  setTimeout(() => { if (moods.get(agentId) === 'error') setMood(agentId, null) }, 2500)
}

export function happy(agentId: string): void {
  setMood(agentId, 'happy')
  setTimeout(() => { if (moods.get(agentId) === 'happy') setMood(agentId, null) }, 1300)
}

export function setVideoJob(agentId: string, job: VideoJob | null): void {
  if (job) videoJobs.set(agentId, job); else videoJobs.delete(agentId)
  emit(agentId)
}
export const videoJobOf = (agentId: string): VideoJob | null => videoJobs.get(agentId) ?? null

/** Forget everything about a helper when its work is done. */
export function forget(agentId: string): void {
  moods.delete(agentId); errors.delete(agentId); steps.delete(agentId); startedAt.delete(agentId); chatOf.delete(agentId)
}

// MARK: Approvals

export interface ApprovalRequest { title: string; detail: string; preview: string | null; canAlwaysAllow: boolean }

/** Shows the card in the owner's chat and waits; the acting agent (and the owner) show the waiting face. */
export function askApproval(req: ApprovalRequest, actor: Agent, owner: string, signal: AbortSignal): Promise<Decision> {
  if (signal.aborted) return Promise.resolve('deny')
  setMood(actor.id, 'waiting')
  if (owner !== actor.id) setMood(owner, 'waiting')
  notify({ title: `${actor.name} wartet auf dich`, body: req.title, agentId: owner, onlyInBackground: true })
  return new Promise<Decision>((resolve) => {
    let done = false
    const approval: Approval = {
      card: { id: crypto.randomUUID(), actorId: actor.id, actorName: actor.name, actorColor: actor.colorHex, title: req.title, detail: req.detail, preview: req.preview, canAlwaysAllow: req.canAlwaysAllow },
      resolve: (d) => {
        if (done) return
        done = true
        signal.removeEventListener('abort', onAbort)
        setMood(actor.id, 'tool')
        if (owner !== actor.id) setMood(owner, 'tool')
        resolve(d)
      }
    }
    const onAbort = (): void => {
      // A stopped run: take the card (or its place in the queue) away and deny.
      if (approvals.get(owner) === approval) { decide(owner, 'deny'); return }
      const q = queued.get(owner)
      if (q) { const i = q.indexOf(approval); if (i >= 0) q.splice(i, 1); if (!q.length) queued.delete(owner) }
      approval.resolve('deny')
      emit(owner)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    if (!approvals.has(owner)) approvals.set(owner, approval)
    else queued.set(owner, [...(queued.get(owner) ?? []), approval])
    emit(owner)
  })
}

export function decide(owner: string, d: Decision): void {
  const a = approvals.get(owner)
  if (!a) return
  approvals.delete(owner)
  // The next helper's request (if any) takes the card's place.
  const q = queued.get(owner)
  if (q?.length) { approvals.set(owner, q.shift()!); if (!q.length) queued.delete(owner) }
  a.resolve(d)
  emit(owner)
}

export function denyAll(owner: string): void {
  for (const q of queued.get(owner) ?? []) q.resolve('deny')
  queued.delete(owner)
  decide(owner, 'deny')
}

// MARK: Plans (start_team / start_chain)

export const planSeconds = 30

export function askPlan(actor: Agent, owner: string, signal: AbortSignal): Promise<PlanDecision> {
  if (signal.aborted) return Promise.resolve('cancel')
  setMood(actor.id, 'waiting')
  if (owner !== actor.id) setMood(owner, 'waiting')
  notify({ title: `${actor.name} hat einen Plan`, body: `Startet in ${planSeconds} Sekunden von selbst.`, agentId: owner, onlyInBackground: true })
  return new Promise<PlanDecision>((resolve) => {
    // One plan per chat at a time; an older one still waiting counts as cancelled.
    decidePlan(owner, 'cancel')
    const id = crypto.randomUUID()
    let timer: ReturnType<typeof setInterval> | null = null
    const finish = (d: PlanDecision): void => {
      if (timer) clearInterval(timer)
      signal.removeEventListener('abort', onAbort)
      setMood(actor.id, 'tool')
      if (owner !== actor.id) setMood(owner, 'tool')
      resolve(d)
    }
    const onAbort = (): void => { if (plans.get(owner)?.id === id) decidePlan(owner, 'cancel') }
    plans.set(owner, { id, actorId: actor.id, actorName: actor.name, deadline: Date.now() + planSeconds * 1000, pausedRemaining: null, total: planSeconds, resolve: finish })
    signal.addEventListener('abort', onAbort, { once: true })
    // The countdown lives here, not in the card: it runs out even while another chat is open.
    timer = setInterval(() => {
      const p = plans.get(owner)
      if (!p || p.id !== id) { if (timer) clearInterval(timer); return }
      if (p.deadline !== null && p.deadline <= Date.now()) decidePlan(owner, 'start')
    }, 200)
    emit(owner)
  })
}

export function decidePlan(owner: string, d: PlanDecision): void {
  const p = plans.get(owner)
  if (!p) return
  plans.delete(owner)
  p.resolve(d)
  emit(owner)
}

/** The pointer is on the plan card: hold the countdown so there is time to read. */
export function holdPlan(owner: string, hold: boolean): void {
  const p = plans.get(owner)
  if (!p) return
  if (hold && p.pausedRemaining === null && p.deadline !== null) { p.pausedRemaining = Math.max(0, (p.deadline - Date.now()) / 1000); p.deadline = null }
  else if (!hold && p.pausedRemaining !== null) { p.deadline = Date.now() + p.pausedRemaining * 1000; p.pausedRemaining = null }
  emit(owner)
}
