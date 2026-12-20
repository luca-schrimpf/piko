import type { Agent, AgentFolder, Chat, Message, Schedule } from '../models'

export type Table = 'agents' | 'folders' | 'chats' | 'messages' | 'schedules' | 'settings'

declare module '../ipc' {
  interface Api {
    'db.agents.list': () => Promise<Agent[]>
    'db.agents.get': (id: string) => Promise<Agent | null>
    'db.agents.put': (agent: Agent) => Promise<Agent>
    'db.agents.patch': (id: string, patch: Partial<Agent>) => Promise<Agent | null>
    'db.agents.delete': (id: string) => Promise<void>
    'db.agents.spentThisMonth': (id: string) => Promise<number>

    'db.folders.list': () => Promise<AgentFolder[]>
    'db.folders.put': (folder: AgentFolder) => Promise<AgentFolder>
    'db.folders.patch': (id: string, patch: Partial<AgentFolder>) => Promise<AgentFolder | null>
    'db.folders.delete': (id: string) => Promise<void>

    /** Newest first. */
    'db.chats.list': (agentId: string) => Promise<Chat[]>
    'db.chats.get': (id: string) => Promise<Chat | null>
    'db.chats.put': (chat: Chat) => Promise<Chat>
    'db.chats.patch': (id: string, patch: Partial<Chat>) => Promise<Chat | null>
    'db.chats.delete': (id: string) => Promise<void>

    /** Oldest first. */
    'db.messages.list': (chatId: string) => Promise<Message[]>
    'db.messages.put': (message: Message) => Promise<Message>
    'db.messages.patch': (id: string, patch: Partial<Message>) => Promise<Message | null>
    'db.messages.delete': (id: string) => Promise<void>
    /** Messages of all chats in a time range (statistics, history). */
    'db.messages.range': (fromISO: string, toISO: string) => Promise<(Message & { agentId: string })[]>

    'db.schedules.list': () => Promise<Schedule[]>
    'db.schedules.put': (schedule: Schedule) => Promise<Schedule>
    'db.schedules.patch': (id: string, patch: Partial<Schedule>) => Promise<Schedule | null>
    'db.schedules.delete': (id: string) => Promise<void>

    /** Replaces UserDefaults / @AppStorage. Values are any JSON. */
    'settings.get': (key: string) => Promise<unknown>
    'settings.set': (key: string, value: unknown) => Promise<void>
    'settings.all': () => Promise<Record<string, unknown>>
  }
  interface Events {
    /** Something in a table changed; `id` when one row did. Views re-query. */
    'db.changed': { table: Table; id?: string }
  }
}
