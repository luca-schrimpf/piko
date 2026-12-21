import { shell } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { agents, folders } from './db'
import { handle } from './ipc'
import { pikoRoot } from './platform'
import { sharedBase } from './video/paths'

// Deleting an agent or a sidebar folder also moves its folder on disk to the Trash (recoverable), so no leftovers
// like "Animator 2" pile up under ~/Piko. ~/Piko is shared with the Swift app: only the exact folder name saved on
// the deleted row is touched, never a folder another agent or folder still uses, never a coding agent's project.

/** A saved folder name we may trash: one plain name, nothing that climbs out of its parent. */
const plainName = (name: string): boolean =>
  !!name && name.trim() === name && name !== '.' && name !== '..' && !/[/\\]/.test(name)

async function trash(path: string): Promise<void> {
  if (!existsSync(path)) return
  try { await shell.trashItem(path) } catch (e) { console.warn('[removal] Papierkorb fehlgeschlagen:', path, e) }
}

/** Removes the agent (chats, schedules) and moves ~/Piko/<its folder> to the Trash. */
export async function removeAgent(id: string): Promise<void> {
  const agent = agents.get(id)
  if (!agent || agent.isMain) return
  agents.delete(id)
  const name = agent.workspaceFolder
  if (!plainName(name) || name === 'Ordner (gemeinsam)') return
  if (agents.list().some((a) => a.workspaceFolder === name)) return
  await trash(join(pikoRoot(), name))
}

/** Removes the folder with every agent in it (a TikTok project: Regie and its helpers) and trashes its shared space. */
export async function removeFolder(id: string): Promise<void> {
  const folder = folders.get(id)
  if (!folder) return
  for (const a of agents.list().filter((a) => a.folderId === id && !a.isMain)) await removeAgent(a.id)
  folders.delete(id)
  const name = folder.workspaceFolder
  if (!plainName(name) || folders.list().some((f) => f.workspaceFolder === name)) return
  await trash(join(sharedBase(), name))
}

export function registerRemoval(): void {
  handle('db.agents.delete', (id) => removeAgent(id))
  handle('db.folders.delete', (id) => removeFolder(id))
}
