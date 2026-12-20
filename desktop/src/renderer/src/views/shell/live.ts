import { useEffect, useState, useSyncExternalStore } from 'react'
import type { AgentLiveState, Handoff } from '@shared/api/runtime'
import { invoke } from '@/lib/api'
import { agentMood, type OrbMood } from '@/components/Orb'

// The runtime's live state per agent (AgentRuntime.activity / isBusy / errors), shared by every view of this window.

let states: Record<string, AgentLiveState> = {}
const listeners = new Set<() => void>()
let started = false

function start(): void {
  if (started) return
  started = true
  window.piko.on('runtime.state', (s) => {
    states = { ...states, [s.agentId]: s }
    listeners.forEach((l) => l())
  })
  invoke('runtime.states').then((all) => {
    const next = { ...states }
    for (const s of all) if (!next[s.agentId]) next[s.agentId] = s
    states = next
    listeners.forEach((l) => l())
  }).catch(() => { /* runtime not ready yet */ })
}

const subscribe = (l: () => void): (() => void) => { start(); listeners.add(l); return () => listeners.delete(l) }

/** Live state of every agent that has some. */
export function useLive(): Record<string, AgentLiveState> {
  return useSyncExternalStore(subscribe, () => states)
}

/** Mood of an agent for its orb: live activity, else resting or paused. */
export const moodOf = (agent: { id: string; status: string }, live: Record<string, AgentLiveState>): OrbMood =>
  agentMood(agent.status, live[agent.id]?.mood ?? null)

export const isBusy = (id: string, live: Record<string, AgentLiveState>): boolean => !!live[id]?.busy

export interface Flight extends Handoff { start: number }

/** Tasks flying between agents; each stays for its animation plus half a second. */
export function useHandoffs(): Flight[] {
  const [list, setList] = useState<Flight[]>([])
  useEffect(() => window.piko.on('runtime.handoff', (h) => {
    const f: Flight = { ...h, start: performance.now() }
    setList((l) => [...l, f])
    setTimeout(() => setList((l) => l.filter((x) => x.id !== f.id)), (h.duration + 0.5) * 1000)
  }), [])
  return list
}
