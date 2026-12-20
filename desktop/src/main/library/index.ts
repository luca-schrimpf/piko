import { app } from 'electron'
import { basename } from 'node:path'
import type { ImportReview, SkillCandidate } from '@shared/api/library'
import { agents as agentsTable } from '../db'
import { broadcast, handle } from '../ipc'
import { registerTools } from '../tools/registry'
import * as conn from './connections'
import * as knowledge from './knowledge'
import { mediaTools } from './mediaTools'
import { phoneStatus, revealInbox, startPhoneInbox } from './phoneInbox'
import { runningSchedules, runSchedule, startScheduler } from './scheduler'
import * as skills from './skills'

// Module "library" (see desktop/SWARM.md): knowledge, skills, connections (MCP), automations, iPhone inbox, login item.
// Other modules use the helpers in ./workspace, ./skills and ./connections directly (signatures in the report).

const skillsChanged = (): void => broadcast('library.skills.changed', {})

function review(title: string, found: SkillCandidate[], temporary: string | null): ImportReview {
  if (!found.length) {
    skills.cleanUp(temporary)
    throw new Error('Darin wurde kein Skill gefunden. Ein Skill ist ein Ordner mit einer Datei SKILL.md.')
  }
  const installed = new Set(skills.listSkills(true).map((s) => s.id))
  return { title, temporary, candidates: found.map((c) => ({ ...c, slug: skills.slugOf(c), isUpdate: installed.has(skills.slugOf(c)) })) }
}

async function install(r: ImportReview, folders: string[]): Promise<ReturnType<typeof skills.listSkills>> {
  try {
    const chosen = r.candidates.filter((c) => folders.includes(c.folder))
    return await skills.installSkills(chosen)
  } finally {
    skills.cleanUp(r.temporary)
    skillsChanged()
  }
}

export function startLibrary(): void {
  // Knowledge
  handle('library.knowledge.agent', (id) => knowledge.agentKnowledge(id))
  handle('library.knowledge.folder', (id) => knowledge.folderKnowledge(id))
  handle('library.knowledge.list', (dir) => knowledge.listKnowledge(dir))
  handle('library.knowledge.addFiles', (dir, paths) => knowledge.addFiles(dir, paths))
  handle('library.knowledge.trash', (p) => knowledge.trash(p))
  handle('library.knowledge.saveMemory', (f, t, h) => knowledge.saveMemory(f, t, h))
  handle('library.knowledge.open', (f) => knowledge.openFolder(f))

  // Skills
  registerTools(skills.skillTools)
  handle('library.skills.list', () => skills.listSkills(true))
  handle('library.skills.instructions', (id) => { const s = skills.skillById(id); return s ? skills.instructionsOf(s) : '' })
  handle('library.skills.fromFolder', (p) => review(basename(p), skills.candidates(p, p), null))
  handle('library.skills.fromZip', async (p) => {
    const folder = await skills.unzip(p)
    return review(basename(p), skills.candidates(folder, basename(p)), folder)
  })
  handle('library.skills.fromGitHub', async (link) => {
    const folder = await skills.downloadGitHub(link)
    const source = link.trim()
    return review(source, skills.candidates(folder, source), folder)
  })
  handle('library.skills.fromThisComputer', () => review('Claude Code auf diesem Computer', skills.onThisComputer(), null))
  handle('library.skills.install', (r, folders) => install(r, folders))
  handle('library.skills.cancelImport', (r) => skills.cleanUp(r.temporary))
  handle('library.skills.remove', async (id) => { await skills.removeSkill(id); skillsChanged() })
  handle('library.skills.setForAgent', (skillId, agentId, on) => {
    const a = agentsTable.get(agentId)
    if (!a) return
    const has = a.skills.includes(skillId)
    if (on && !has) agentsTable.patch(a.id, { skills: [...a.skills, skillId] })
    if (!on && has) agentsTable.patch(a.id, { skills: a.skills.filter((s) => s !== skillId) })
  })

  // Connections
  registerTools(mediaTools)
  handle('library.connections.state', () => conn.connectionsState())
  handle('library.connections.refresh', () => { conn.adopt(agentsTable.list().flatMap(conn.connectionsOf)); conn.checkUnknown() })
  handle('library.connections.add', (n, u, local) => conn.addOwn(n, u, local))
  handle('library.connections.addPreset', (n) => { const p = conn.presetFor(n); if (p) conn.addConnection({ name: p.name, url: p.url }) })
  handle('library.connections.check', (n) => conn.check(n))
  handle('library.connections.signIn', (n) => conn.signIn(n))
  handle('library.connections.setPaused', (n, p) => conn.setPaused(n, p))
  handle('library.connections.remove', (n) => conn.removeConnection(n))
  handle('library.connections.setForAgent', (n, a, on) => conn.setForAgent(n, a, on))
  handle('library.connections.loadSkill', async (n) => {
    const url = conn.presetFor(n)?.skillURL
    if (!url) throw new Error('Für diese Verbindung gibt es keinen Skill.')
    const c = await skills.downloadSkillFile(url)
    return review(url, [c], c.folder)
  })
  handle('library.connections.installSkill', async (n, r, folders) => {
    const installed = await install(r, folders)
    for (const a of agentsTable.list()) {
      if (!conn.connectionsOf(a).some((c) => c.name === n)) continue
      const add = installed.map((s) => s.id).filter((id) => !a.skills.includes(id))
      if (add.length) agentsTable.patch(a.id, { skills: [...a.skills, ...add] })
    }
    broadcast('library.connections.changed', {})
  })
  // Sign-ins happen in a terminal: check again once Piko is back in front.
  app.on('browser-window-focus', () => conn.recheckSignIns())

  // Automations
  handle('library.automations.running', () => runningSchedules())
  handle('library.automations.run', (id) => runSchedule(id))
  startScheduler()

  // iPhone inbox
  handle('library.phone.status', () => phoneStatus())
  handle('library.phone.reveal', () => revealInbox())
  startPhoneInbox()

  // "Bei Anmeldung starten" (SMAppService → app.setLoginItemSettings).
  handle('library.loginItem.get', () => app.getLoginItemSettings().openAtLogin)
  handle('library.loginItem.set', (on) => {
    try {
      app.setLoginItemSettings({ openAtLogin: on })
      return app.getLoginItemSettings().openAtLogin === on ? null : 'Ging nicht: Das System hat es nicht übernommen.'
    } catch (e) { return `Ging nicht: ${e instanceof Error ? e.message : String(e)}` }
  })
}
