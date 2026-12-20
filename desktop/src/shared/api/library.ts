// Channels of the "library" module (knowledge, skills, connections, automations, iPhone inbox, login item).
// Owner: Agent E, see desktop/SWARM.md.

/** One skill in Piko's library (SkillLibrary.swift). */
export interface Skill {
  /** Folder name in the library; agents store it in `skills` to switch the skill on. */
  id: string
  name: string
  description: string
  /** Absolute folder. */
  folder: string
  /** All other files, relative with "/". */
  files: string[]
  hasScripts: boolean
  /** Where it came from (folder, GitHub link, "~/.claude/skills"). */
  source: string
}

/** A skill found in a folder, ZIP or repository, before it is installed. */
export interface SkillCandidate {
  folder: string
  name: string
  description: string
  files: string[]
  hasScripts: boolean
  instructions: string
  source: string
}

/** What the import review sheet shows (ImportReview). */
export interface ImportReview {
  title: string
  candidates: (SkillCandidate & { slug: string; isUpdate: boolean })[]
  /** Temporary folder to delete afterwards (ZIP, GitHub). */
  temporary: string | null
}

export interface KnowledgeFile { name: string; path: string; size: number }

/** Knowledge files and a memory text: once for the agent, once for its folder's shared space. */
export interface KnowledgeArea {
  root: string
  /** "~/Piko/…" for display. */
  displayRoot: string
  knowledge: string
  memoryFile: string
  files: KnowledgeFile[]
  memory: string
}

export interface AgentKnowledge {
  own: KnowledgeArea
  /** The shared space of the agent's sidebar folder. */
  shared: (KnowledgeArea & { name: string; members: string[] }) | null
}

export type ConnectionState = 'unknown' | 'connected' | 'needsAuth' | 'failed'

export interface ConnectionPreset {
  name: string
  url: string
  label: string
  blurb: string
  /** lucide icon name. */
  icon: string
  website: string
  skillURL?: string
  setup?: string
  install?: string
}

export interface ConnectionInfo {
  state: ConnectionState
  /** Tool names without the mcp__<name>__ prefix. */
  tools: string[]
  checked: string | null
  /** Calls per tool, counted in chats. */
  uses: Record<string, number>
}

export interface ConnectionEntry {
  name: string
  url: string
  paused: boolean
  added: string
  label: string
  icon: string
  isLocal: boolean
  /** A local server's program that isn't on this computer. */
  missingProgram: string | null
  preset: ConnectionPreset | null
  /** Library id of the preset's skill, when installed. */
  skillID: string | null
}

export interface ConnectionsState {
  servers: ConnectionEntry[]
  info: Record<string, ConnectionInfo>
  checking: string[]
  /** Catalog entries not added yet. */
  missingPresets: ConnectionPreset[]
  /** Claude Code found (connections need it). */
  claudeInstalled: boolean
}

export interface PhoneInboxStatus {
  available: boolean
  enabled: boolean
  /** iCloud Drive/Piko. */
  root: string
  inbox: string
  /** The file being worked on. */
  current: string | null
}

declare module '../ipc' {
  interface Api {
    // Knowledge ("Dateien & Wissen")
    'library.knowledge.agent': (agentId: string) => Promise<AgentKnowledge | null>
    'library.knowledge.folder': (folderId: string) => Promise<(KnowledgeArea & { name: string; members: string[] }) | null>
    /** The files in a knowledge folder. */
    'library.knowledge.list': (knowledgeDir: string) => Promise<KnowledgeFile[]>
    /** Copies files into a knowledge folder (names made unique). Returns an error text or null. */
    'library.knowledge.addFiles': (knowledgeDir: string, paths: string[]) => Promise<string | null>
    'library.knowledge.trash': (path: string) => Promise<string | null>
    /** `header` is written above the text when the file didn't exist yet. */
    'library.knowledge.saveMemory': (memoryFile: string, text: string, header: string) => Promise<string | null>
    /** Creates the folder and opens it in Finder / Explorer. */
    'library.knowledge.open': (folder: string) => Promise<void>

    // Skills
    'library.skills.list': () => Promise<Skill[]>
    'library.skills.instructions': (id: string) => Promise<string>
    'library.skills.fromFolder': (path: string) => Promise<ImportReview>
    'library.skills.fromZip': (path: string) => Promise<ImportReview>
    'library.skills.fromGitHub': (link: string) => Promise<ImportReview>
    'library.skills.fromThisComputer': () => Promise<ImportReview>
    /** Installs the chosen candidates (by folder) and cleans up the review's temporary folder. */
    'library.skills.install': (review: ImportReview, folders: string[]) => Promise<Skill[]>
    'library.skills.cancelImport': (review: ImportReview) => Promise<void>
    'library.skills.remove': (id: string) => Promise<void>
    'library.skills.setForAgent': (skillId: string, agentId: string, on: boolean) => Promise<void>

    // Connections (MCP)
    'library.connections.state': () => Promise<ConnectionsState>
    /** Adopts agents' connections into the list and checks the unknown ones (on opening the section). */
    'library.connections.refresh': () => Promise<void>
    /** Validates (address answers like an MCP server, program exists) and adds. Returns an error text or null. */
    'library.connections.add': (name: string, url: string, local: boolean) => Promise<string | null>
    'library.connections.addPreset': (name: string) => Promise<void>
    'library.connections.check': (name: string) => Promise<void>
    'library.connections.signIn': (name: string) => Promise<void>
    'library.connections.setPaused': (name: string, paused: boolean) => Promise<void>
    'library.connections.remove': (name: string) => Promise<void>
    'library.connections.setForAgent': (name: string, agentId: string, on: boolean) => Promise<void>
    'library.connections.loadSkill': (name: string) => Promise<ImportReview>
    /** Installs the preset's skill and switches it on for the agents with this connection. */
    'library.connections.installSkill': (name: string, review: ImportReview, folders: string[]) => Promise<void>

    // Automations
    'library.automations.running': () => Promise<string[]>
    'library.automations.run': (scheduleId: string) => Promise<void>

    // iPhone inbox, login item
    'library.phone.status': () => Promise<PhoneInboxStatus>
    'library.phone.reveal': () => Promise<void>
    'library.loginItem.get': () => Promise<boolean>
    /** Returns an error text or null. */
    'library.loginItem.set': (on: boolean) => Promise<string | null>
  }
  interface Events {
    'library.skills.changed': Record<string, never>
    'library.connections.changed': Record<string, never>
    'library.automations.running': { ids: string[] }
    'library.phone.changed': { current: string | null }
  }
}
export {}
