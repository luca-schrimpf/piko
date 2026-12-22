import { app } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Agent, AgentFolder, Chat, Message, Schedule } from '@shared/models'
import type { Table } from '@shared/api/db'
import { broadcast, handle } from './ipc'

// Piko's database (replaces SwiftData). Each row keeps its whole object as JSON in `data`, plus the columns we
// sort and filter by. New fields need no migration: readers merge stored data over the defaults.

let db: DatabaseSync

export function openDatabase(): void {
  const dir = app.getPath('userData')
  mkdirSync(dir, { recursive: true })
  db = new DatabaseSync(join(dir, 'piko.sqlite'))
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS folders  (id TEXT PRIMARY KEY, sort INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS agents   (id TEXT PRIMARY KEY, sort INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS chats    (id TEXT PRIMARY KEY, agentId TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
                                         updatedAt TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, chatId TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
                                         createdAt TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS schedules(id TEXT PRIMARY KEY, agentId TEXT REFERENCES agents(id) ON DELETE CASCADE, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS chats_agent ON chats(agentId, updatedAt);
    CREATE INDEX IF NOT EXISTS messages_chat ON messages(chatId, createdAt);
    CREATE INDEX IF NOT EXISTS messages_time ON messages(createdAt);
  `)
}

const parse = <T>(row: unknown): T => JSON.parse((row as { data: string }).data) as T
const changed = (table: Table, id?: string): void => broadcast('db.changed', { table, id })

// MARK: - Folders

export const folders = {
  list: (): AgentFolder[] => db.prepare('SELECT data FROM folders ORDER BY sort').all().map(parse<AgentFolder>),
  get: (id: string): AgentFolder | null => { const r = db.prepare('SELECT data FROM folders WHERE id = ?').get(id); return r ? parse(r) : null },
  put(f: AgentFolder): AgentFolder {
    db.prepare('INSERT INTO folders (id, sort, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET sort = excluded.sort, data = excluded.data')
      .run(f.id, f.sortIndex, JSON.stringify(f))
    changed('folders', f.id)
    return f
  },
  patch(id: string, p: Partial<AgentFolder>): AgentFolder | null { const f = folders.get(id); return f ? folders.put({ ...f, ...p, id }) : null },
  delete(id: string): void {
    // Agents still in it stay, outside any folder (deleteRule: .nullify). The sidebar deletes them first (removal.ts).
    for (const a of agents.list().filter((a) => a.folderId === id)) agents.put({ ...a, folderId: null })
    db.prepare('DELETE FROM folders WHERE id = ?').run(id)
    changed('folders', id)
  }
}

// MARK: - Agents

const isChannel = (f: AgentFolder): boolean => f.kind === 'shorts'
/** The folders of the sidebar. Channel profiles live only under "Video-Shorts". */
export const teamFolders = (): AgentFolder[] => folders.list().filter((f) => !isChannel(f))
/** The agents a user or another agent can pick: not those of channel profiles, unless you belong to the same one. */
export function teamAgents(from?: Agent): Agent[] {
  const channels = new Set(folders.list().filter(isChannel).map((f) => f.id))
  return agents.list().filter((a) => !a.folderId || !channels.has(a.folderId) || a.folderId === from?.folderId)
}

export const agents = {
  list: (): Agent[] => db.prepare('SELECT data FROM agents ORDER BY sort').all().map(parse<Agent>),
  get: (id: string): Agent | null => { const r = db.prepare('SELECT data FROM agents WHERE id = ?').get(id); return r ? parse(r) : null },
  main: (): Agent | null => agents.list().find((a) => a.isMain) ?? null,
  put(a: Agent): Agent {
    db.prepare('INSERT INTO agents (id, sort, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET sort = excluded.sort, data = excluded.data')
      .run(a.id, a.sortIndex, JSON.stringify(a))
    changed('agents', a.id)
    return a
  },
  patch(id: string, p: Partial<Agent>): Agent | null { const a = agents.get(id); return a ? agents.put({ ...a, ...p, id }) : null },
  delete(id: string): void { db.prepare('DELETE FROM agents WHERE id = ?').run(id); changed('agents', id); changed('chats'); changed('schedules') },
  /** Spend in the current calendar month, summed from stored message costs. */
  spentThisMonth(id: string): number {
    const start = new Date(); start.setDate(1); start.setHours(0, 0, 0, 0)
    const r = db.prepare(`SELECT COALESCE(SUM(json_extract(m.data, '$.costUSD')), 0) AS s FROM messages m JOIN chats c ON c.id = m.chatId
                          WHERE c.agentId = ? AND m.createdAt >= ?`).get(id, start.toISOString()) as { s: number }
    return r.s
  }
}

// MARK: - Chats

export const chats = {
  list: (agentId: string): Chat[] => db.prepare('SELECT data FROM chats WHERE agentId = ? ORDER BY updatedAt DESC').all(agentId).map(parse<Chat>),
  get: (id: string): Chat | null => { const r = db.prepare('SELECT data FROM chats WHERE id = ?').get(id); return r ? parse(r) : null },
  put(c: Chat): Chat {
    db.prepare('INSERT INTO chats (id, agentId, updatedAt, data) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET agentId = excluded.agentId, updatedAt = excluded.updatedAt, data = excluded.data')
      .run(c.id, c.agentId, c.updatedAt, JSON.stringify(c))
    changed('chats', c.id)
    return c
  },
  patch(id: string, p: Partial<Chat>): Chat | null { const c = chats.get(id); return c ? chats.put({ ...c, ...p, id }) : null },
  delete(id: string): void { db.prepare('DELETE FROM chats WHERE id = ?').run(id); changed('chats', id); changed('messages') }
}

// MARK: - Messages

export const messages = {
  list: (chatId: string): Message[] => db.prepare('SELECT data FROM messages WHERE chatId = ? ORDER BY createdAt').all(chatId).map(parse<Message>),
  get: (id: string): Message | null => { const r = db.prepare('SELECT data FROM messages WHERE id = ?').get(id); return r ? parse(r) : null },
  put(m: Message): Message {
    db.prepare('INSERT INTO messages (id, chatId, createdAt, data) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data')
      .run(m.id, m.chatId, m.createdAt, JSON.stringify(m))
    // A new or changed message makes its chat the newest.
    db.prepare(`UPDATE chats SET updatedAt = ?, data = json_set(data, '$.updatedAt', ?) WHERE id = ? AND updatedAt < ?`)
      .run(m.createdAt, m.createdAt, m.chatId, m.createdAt)
    changed('messages', m.id)
    return m
  },
  patch(id: string, p: Partial<Message>): Message | null { const m = messages.get(id); return m ? messages.put({ ...m, ...p, id }) : null },
  delete(id: string): void { db.prepare('DELETE FROM messages WHERE id = ?').run(id); changed('messages', id) },
  range(fromISO: string, toISO: string): (Message & { agentId: string })[] {
    return db.prepare(`SELECT m.data AS data, c.agentId AS agentId FROM messages m JOIN chats c ON c.id = m.chatId
                       WHERE m.createdAt >= ? AND m.createdAt < ? ORDER BY m.createdAt`).all(fromISO, toISO)
      .map((r) => ({ ...parse<Message>(r), agentId: (r as { agentId: string }).agentId }))
  }
}

// MARK: - Schedules

export const schedules = {
  list: (): Schedule[] => db.prepare('SELECT data FROM schedules').all().map(parse<Schedule>),
  get: (id: string): Schedule | null => { const r = db.prepare('SELECT data FROM schedules WHERE id = ?').get(id); return r ? parse(r) : null },
  put(s: Schedule): Schedule {
    db.prepare('INSERT INTO schedules (id, agentId, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET agentId = excluded.agentId, data = excluded.data')
      .run(s.id, s.agentId, JSON.stringify(s))
    changed('schedules', s.id)
    return s
  },
  patch(id: string, p: Partial<Schedule>): Schedule | null { const s = schedules.get(id); return s ? schedules.put({ ...s, ...p, id }) : null },
  delete(id: string): void { db.prepare('DELETE FROM schedules WHERE id = ?').run(id); changed('schedules', id) }
}

// MARK: - Settings (UserDefaults)

export const settings = {
  get<T = unknown>(key: string, fallback?: T): T {
    const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
    return r ? (JSON.parse(r.value) as T) : (fallback as T)
  },
  set(key: string, value: unknown): void {
    if (value === undefined || value === null) db.prepare('DELETE FROM settings WHERE key = ?').run(key)
    else db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value))
    changed('settings', key)
  },
  all(): Record<string, unknown> {
    return Object.fromEntries((db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]).map((r) => [r.key, JSON.parse(r.value)]))
  }
}

export function registerDatabase(): void {
  handle('db.agents.list', () => teamAgents())
  handle('db.agents.get', (id) => agents.get(id))
  handle('db.agents.put', (a) => agents.put(a))
  handle('db.agents.patch', (id, p) => agents.patch(id, p))
  handle('db.agents.spentThisMonth', (id) => agents.spentThisMonth(id))
  handle('db.folders.list', () => teamFolders())
  handle('db.folders.put', (f) => folders.put(f))
  handle('db.folders.patch', (id, p) => folders.patch(id, p))
  handle('db.chats.list', (id) => chats.list(id))
  handle('db.chats.get', (id) => chats.get(id))
  handle('db.chats.put', (c) => chats.put(c))
  handle('db.chats.patch', (id, p) => chats.patch(id, p))
  handle('db.chats.delete', (id) => chats.delete(id))
  handle('db.messages.list', (id) => messages.list(id))
  handle('db.messages.put', (m) => messages.put(m))
  handle('db.messages.patch', (id, p) => messages.patch(id, p))
  handle('db.messages.delete', (id) => messages.delete(id))
  handle('db.messages.range', (f, t) => messages.range(f, t))
  handle('db.schedules.list', () => schedules.list())
  handle('db.schedules.put', (s) => schedules.put(s))
  handle('db.schedules.patch', (id, p) => schedules.patch(id, p))
  handle('db.schedules.delete', (id) => schedules.delete(id))
  handle('settings.get', (k) => settings.get(k))
  handle('settings.set', (k, v) => settings.set(k, v))
  handle('settings.all', () => settings.all())
}
