import type { Chat, Message } from '@shared/models'
import { chats, messages } from '../db'

// Where a run keeps its chat: the database, or (team helpers) memory only – no sidebar entry, nothing left after a crash.

export interface Store {
  readonly scratch: boolean
  chat(id: string): Chat | null
  patchChat(id: string, p: Partial<Chat>): void
  messages(chatId: string): Message[]
  put(m: Message): void
}

export const dbStore: Store = {
  scratch: false,
  chat: (id) => chats.get(id),
  patchChat: (id, p) => { chats.patch(id, p) },
  messages: (id) => messages.list(id),
  put: (m) => { messages.put({ ...m, images: [...m.images] }) }
}

export function scratchStore(): Store & { addChat(c: Chat): void } {
  const cs = new Map<string, Chat>()
  const ms = new Map<string, Message[]>()
  return {
    scratch: true,
    addChat: (c) => { cs.set(c.id, c); ms.set(c.id, []) },
    chat: (id) => cs.get(id) ?? null,
    patchChat: (id, p) => { const c = cs.get(id); if (c) cs.set(id, { ...c, ...p }) },
    messages: (id) => [...(ms.get(id) ?? [])],
    put: (m) => {
      const list = ms.get(m.chatId) ?? []
      const i = list.findIndex((x) => x.id === m.id)
      if (i >= 0) list[i] = { ...m }; else list.push({ ...m })
      ms.set(m.chatId, list)
    }
  }
}
