import { useEffect, useState } from 'react'
import type { Agent } from '@shared/models'
import { Button } from '@/components/ui'
import { invoke, useEvent } from '@/lib/api'
import { textId, useSpeakState } from './hooks'

// Reads an answer aloud with the agent's voice (or the default one); again = stop. Embedded under messages by module A.
export function SpeakButton({ text, agentId }: { text: string; agentId: string }): React.JSX.Element | null {
  const [agent, setAgent] = useState<Agent | null>(null)
  const state = useSpeakState()
  useEffect(() => { void invoke('db.agents.get', agentId).then(setAgent) }, [agentId])
  useEvent('db.changed', (c) => { if (c.table === 'agents' && (!c.id || c.id === agentId)) void invoke('db.agents.get', agentId).then(setAgent) })
  if (!text.trim()) return null
  const id = textId(agentId, text)
  const on = state.id === id
  return (
    <Button small kind="ghost" icon={on ? (state.preparing ? 'loader' : 'square') : 'volume-2'}
      title={on ? 'Vorlesen stoppen' : 'Vorlesen'} aria-label={on ? 'Vorlesen stoppen' : 'Vorlesen'}
      onClick={() => void invoke('voice.toggle', id, text, agent?.voiceID ?? '', agent?.speechRate ?? 0)} />
  )
}
