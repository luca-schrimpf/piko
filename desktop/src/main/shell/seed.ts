import { agents, chats, messages, settings } from '../db'
import { which } from '../platform'
import { newAgent, newChat, newMessage, type Agent } from '@shared/models'
import { migratedModelID, modelFor, subscriptionPrefix } from '@shared/catalog'

// SeedData.swift plus the one-time fixes RootView.swift runs at start.

/** Creates the main agent "Piko" on first launch (with its welcome chat). */
export function ensureMainAgent(): Agent {
  const existing = agents.main()
  if (existing) return existing
  // The Mac app seeds Opus via API key. On a fresh machine without a key but with Claude Code installed,
  // the Abo variant works right away (Piko normally runs on the subscription).
  const modelID = which('claude') ? 'abo:claude-opus-5-5' : 'claude-opus-5-5'
  const piko = agents.put(newAgent({
    name: 'Piko',
    role: 'Hauptagent',
    systemPrompt: 'Du bist Piko, der Hauptagent. Du beantwortest Fragen selbst oder leitest sie an den passenden Agenten weiter.',
    colorHex: '#5AA9FF',
    modelID,
    effort: 'medium',
    isMain: true,
    sortIndex: 0,
    monthlyBudgetUSD: 10
  }))
  const chat = chats.put(newChat({ agentId: piko.id, title: 'Willkommen' }))
  messages.put(newMessage({
    chatId: chat.id, role: 'assistant',
    text: 'Hi, ich bin Piko! Frag mich alles – oder ich leite an Agenten weiter.\nLeg links mit + deine ersten Agenten und Ordner an.'
  }))
  return piko
}

/** Seed and migrations, once per start (RootView.task). */
export function seedAndMigrate(): void {
  for (const a of agents.list()) {
    const id = migratedModelID(a.modelID)
    if (id !== a.modelID) agents.patch(a.id, { modelID: id })
  }
  // "Antworten automatisch vorlesen" used to be one global switch; now it's per agent.
  if (settings.get<boolean>('autoSpeak', false)) {
    for (const a of agents.list()) agents.patch(a.id, { speakReplies: true })
    settings.set('autoSpeak', null)
  }
  const main = ensureMainAgent()
  // Piko itself becomes the personal assistant once; it can be switched off in the editor.
  if (!settings.get<boolean>('mainAssistantEnabled', false)) {
    agents.patch(main.id, { macAssistant: true })
    settings.set('mainAssistantEnabled', true)
  }
  // Piko offers to do things itself and may look things up on the web (free with the Claude subscription).
  if (!settings.get<boolean>('mainHelperTraits', false)) {
    const m = agents.get(main.id) ?? main
    const traits = m.traits.includes('offersHelp') ? m.traits : [...m.traits, 'offersHelp']
    const abo = migratedModelID(m.modelID).startsWith(subscriptionPrefix) && !!modelFor(migratedModelID(m.modelID))
    agents.patch(m.id, { traits, ...(abo ? { webSearch: true } : {}) })
    settings.set('mainHelperTraits', true)
  }
}
