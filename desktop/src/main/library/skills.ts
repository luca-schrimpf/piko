import { app, shell } from 'electron'
import { accessSync, constants, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, sep } from 'node:path'
import extractZip from 'extract-zip'
import type { Agent } from '@shared/models'
import type { Skill, SkillCandidate } from '@shared/api/library'
import { agents as agentsTable } from '../db'
import { home, isWin } from '../platform'
import type { ToolSpec } from '../tools/registry'
import { realPath, readText } from './workspace'

// Piko's skill library (Piko/Services/SkillLibrary.swift, SkillTools.swift). Each skill is a folder with a SKILL.md
// (name and description in its front matter, the instructions below) and optionally more files. Same format as
// Claude's skills. Mac app: ~/Library/Application Support/Piko/Skills; here: <userData>/Skills.

export const skillsRoot = (): string => join(app.getPath('userData'), 'Skills')
const TEMP_PREFIX = 'PikoSkillImport-'

/** SKILL.md front matter: the `name:` and `description:` lines between the leading `---` lines. */
export function parseSkillFile(text: string): { fields: Record<string, string>; body: string } {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  if (lines[0]?.trim() !== '---') return { fields: {}, body: text }
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---')
  if (end < 0) return { fields: {}, body: text }
  const fields: Record<string, string> = {}
  let i = 1
  const indented = (l: string): boolean => l === '' || /^\s/.test(l)
  while (i < end) {
    const line = lines[i++]
    // Only top-level keys; nested ones (metadata: …) are indented.
    if (!line || /^\s/.test(line)) continue
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const key = line.slice(0, colon).trim().toLowerCase()
    let value = line.slice(colon + 1).trim()
    const block = ['>', '|', '>-', '|-', '>+', '|+'].includes(value)
    if (value === '' || block) {
      const parts: string[] = []
      while (i < end && indented(lines[i])) parts.push(lines[i++].trim())
      value = block ? parts.filter(Boolean).join(' ') : ''
    }
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
      const q = value[0]
      value = value.slice(1, -1)
      if (q === '"') value = value.replace(/\\"/g, '"')
    }
    fields[key] = value
  }
  return { fields, body: lines.slice(end + 1).join('\n').trim() }
}

const SKIPPED = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.DS_Store', '.piko-source'])
const SCRIPT_EXT = new Set(['sh', 'bash', 'zsh', 'py', 'js', 'mjs', 'cjs', 'ts', 'rb', 'pl', 'php', 'swift', 'applescript', 'scpt', 'ps1', 'bat', 'cmd'])

const isDir = (p: string): boolean => { try { return statSync(p).isDirectory() } catch { return false } }
const realOrSelf = (p: string): string => { try { return realpathSync.native(p) } catch { return p } }

/** Every file below `folder` except SKILL.md, relative with "/", sorted (at most 500). */
export function listFiles(folder: string): string[] {
  const out: string[] = []
  const walk = (dir: string, rel: string): void => {
    let entries: import('node:fs').Dirent[]
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (out.length >= 500) return
      if (SKIPPED.has(e.name)) continue
      const r = rel ? `${rel}/${e.name}` : e.name
      const full = join(dir, e.name)
      if (e.isDirectory()) walk(full, r)
      else if (e.isFile() || (e.isSymbolicLink() && !isDir(full))) { if (r !== 'SKILL.md') out.push(r) }
    }
  }
  walk(folder, '')
  return out.sort()
}

export function hasScripts(files: string[], folder: string): boolean {
  return files.some((f) => {
    if (SCRIPT_EXT.has(extname(f).slice(1).toLowerCase())) return true
    if (isWin) return false
    try { accessSync(join(folder, f), constants.X_OK); return true } catch { return false }
  })
}

function load(folder: string): Skill | null {
  const text = readText(join(folder, 'SKILL.md'))
  if (text === null) return null
  const { fields } = parseSkillFile(text)
  const files = listFiles(folder)
  const source = (readText(join(folder, '.piko-source')) ?? '').trim()
  const id = basename(folder)
  return { id, name: fields.name || id, description: fields.description ?? '', folder, files, hasScripts: hasScripts(files, folder), source }
}

let cache: Skill[] | null = null

/** All installed skills, by name. */
export function listSkills(reload = false): Skill[] {
  if (cache && !reload) return cache
  const root = skillsRoot()
  mkdirSync(root, { recursive: true })
  const found: Skill[] = []
  for (const e of readdirSync(root, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue
    const s = load(join(root, e.name))
    if (s) found.push(s)
  }
  cache = found.sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }))
  return cache
}

export const skillById = (id: string): Skill | null => listSkills().find((s) => s.id === id) ?? null

/** The installed skills among `ids`, in library order. */
export function skillsWithIds(ids: string[]): Skill[] { const w = new Set(ids); return listSkills().filter((s) => w.has(s.id)) }

/** The agent's skills that are still installed. */
export const skillsOf = (agent: Agent): Skill[] => skillsWithIds(agent.skills)

/** SKILL.md without its front matter. */
export function instructionsOf(skill: Skill): string {
  return parseSkillFile(readText(join(skill.folder, 'SKILL.md')) ?? '').body
}

/** Names → installed skills (by name or id, case-insensitive), and the names not found (Team.swift's resolve). */
export function resolveSkills(names: string[]): { skills: Skill[]; missing: string[] } {
  const all = listSkills(), skills: Skill[] = [], missing: string[] = []
  for (const raw of names) {
    const n = raw.trim().toLowerCase()
    if (!n) continue
    const s = all.find((x) => x.name.toLowerCase() === n || x.id === n || x.id === slug(raw, ''))
    if (s) { if (!skills.includes(s)) skills.push(s) } else missing.push(raw)
  }
  return { skills, missing }
}

// MARK: Finding skills

/** Skill folders inside `folder`: the folder itself if it has a SKILL.md, otherwise the ones below it. */
export function candidates(folderIn: string, source: string, depth = 6): SkillCandidate[] {
  // ~/.claude/skills often holds symlinks; work with the real folder (and copy that, not the link).
  const folder = realOrSelf(folderIn)
  const text = readText(join(folder, 'SKILL.md'))
  if (text !== null) {
    const parsed = parseSkillFile(text)
    const files = listFiles(folder)
    return [{ folder, name: parsed.fields.name || basename(folder), description: parsed.fields.description ?? '', files,
      hasScripts: hasScripts(files, folder), instructions: parsed.body, source }]
  }
  if (depth <= 0) return []
  let children: string[]
  try { children = readdirSync(folder) } catch { return [] }
  return children.filter((c) => !SKIPPED.has(c)).sort()
    .map((c) => realOrSelf(join(folder, c))).filter(isDir)
    .flatMap((c) => candidates(c, source, depth - 1))
}

/** Skills already on this computer for Claude Code: ~/.claude/skills and the installed plugins. */
export function onThisComputer(): SkillCandidate[] {
  const claude = join(home, '.claude')
  const found = candidates(join(claude, 'skills'), '~/.claude/skills', 2)
  try {
    const json = JSON.parse(readFileSync(join(claude, 'plugins', 'installed_plugins.json'), 'utf8')) as { plugins?: Record<string, { installPath?: string }[]> }
    for (const [plugin, installs] of Object.entries(json.plugins ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
      const path = installs[0]?.installPath
      if (!path) continue
      found.push(...candidates(join(path, 'skills'), 'Plugin ' + (plugin.split('@')[0] || plugin), 2))
    }
  } catch { /* no plugins */ }
  return found
}

// MARK: Importing

const newTemp = (): string => { const d = join(tmpdir(), TEMP_PREFIX + crypto.randomUUID()); mkdirSync(d, { recursive: true }); return d }

/** Unpacks a ZIP into a new temporary folder (extract-zip instead of /usr/bin/ditto). */
export async function unzip(zip: string): Promise<string> {
  const target = newTemp()
  try { await extractZip(zip, { dir: target }) } catch {
    rmSync(target, { recursive: true, force: true })
    throw new Error('Die ZIP-Datei ließ sich nicht entpacken.')
  }
  return target
}

/** Downloads a GitHub repository (or one folder of it: …/tree/<branch>/<path>) and unpacks it. Returns the folder. */
export async function downloadGitHub(link: string): Promise<string> {
  const invalid = new Error('Das ist kein GitHub-Link wie https://github.com/<besitzer>/<repo>.')
  let text = link.trim()
  if (!text.includes('://')) text = 'https://' + text
  let url: URL
  try { url = new URL(text) } catch { throw invalid }
  if (!['github.com', 'www.github.com'].includes(url.hostname.toLowerCase())) throw invalid
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  if (parts.length < 2) throw invalid
  const owner = parts[0], repo = parts[1].replace('.git', '')
  let ref = '', sub: string[] = []
  if (parts.length >= 4 && (parts[2] === 'tree' || parts[2] === 'blob')) {
    ref = parts[3]
    sub = parts.slice(4)
    // A link straight to SKILL.md means its folder.
    if (sub.at(-1)?.toLowerCase() === 'skill.md') sub.pop()
  }
  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/zipball${ref ? '/' + ref : ''}`,
    { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Piko' }, redirect: 'follow' })
  if (res.status !== 200) {
    throw new Error(res.status === 404 ? 'Das Repository wurde nicht gefunden (oder ist privat).' : `GitHub antwortete mit Fehler ${res.status}.`)
  }
  const zip = join(tmpdir(), `PikoSkill-${crypto.randomUUID()}.zip`)
  writeFileSync(zip, Buffer.from(await res.arrayBuffer()))
  let unpacked: string
  try { unpacked = await unzip(zip) } finally { rmSync(zip, { force: true }) }
  // GitHub wraps everything in one "<owner>-<repo>-<sha>" folder.
  const top = readdirSync(unpacked).filter((n) => !n.startsWith('.') && !n.startsWith('__MACOSX'))
  let folder = top.length === 1 ? join(unpacked, top[0]) : unpacked
  for (const p of sub) folder = join(folder, p)
  if (!existsSync(folder)) throw new Error(`Den Ordner „${sub.join('/')}“ gibt es in dem Repository nicht.`)
  return folder
}

/** A service's SKILL.md into a temporary skill folder, to show in the import review (ConnectionLibrary.downloadSkill). */
export async function downloadSkillFile(url: string): Promise<SkillCandidate> {
  const fail = new Error('Der Skill ließ sich gerade nicht laden.')
  let text: string
  try {
    const res = await fetch(url)
    if (res.status !== 200) throw fail
    text = await res.text()
  } catch { throw fail }
  if (!text.startsWith('---')) throw fail
  const folder = join(newTemp(), 'skill')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), text, 'utf8')
  const c = candidates(folder, url, 0)[0]
  if (!c) throw fail
  return c
}

/** Folder name in the library for a skill name: lowercase letters, digits and dashes. */
export function slug(name: string, fallback: string): string {
  const lowered = name.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '')
  let s = ''
  for (const c of lowered) {
    if (/[a-z0-9]/.test(c)) s += c
    else if (!s.endsWith('-')) s += '-'
  }
  s = s.replace(/^-+|-+$/g, '')
  return s ? s.slice(0, 64) : (fallback || 'skill')
}

export const slugOf = (c: SkillCandidate): string => slug(c.name, basename(c.folder))

/**
 * Copies the chosen skills into the library. A skill with the same name is replaced (an update), so the agents that
 * use it keep it.
 */
export async function installSkills(chosen: SkillCandidate[]): Promise<Skill[]> {
  const root = skillsRoot()
  mkdirSync(root, { recursive: true })
  const ids: string[] = []
  for (const c of chosen) {
    const id = slugOf(c)
    const target = join(root, id)
    const staging = join(root, `.${id}-${crypto.randomUUID()}`)
    cpSync(c.folder, staging, { recursive: true, dereference: true })
    // Drop what a skill doesn't need (version control, installed packages).
    for (const junk of ['.git', 'node_modules', '.venv', 'venv']) rmSync(join(staging, junk), { recursive: true, force: true })
    try { writeFileSync(join(staging, '.piko-source'), c.source, 'utf8') } catch { /* optional */ }
    if (existsSync(target)) {
      try { await shell.trashItem(target) } catch { rmSync(target, { recursive: true, force: true }) }
    }
    renameSync(staging, target)
    ids.push(id)
  }
  listSkills(true)
  return skillsWithIds(ids)
}

/** Moves a skill to the trash and switches it off for every agent. */
export async function removeSkill(id: string): Promise<void> {
  const s = skillById(id)
  if (s) await shell.trashItem(s.folder)
  for (const a of agentsTable.list()) if (a.skills.includes(id)) agentsTable.patch(a.id, { skills: a.skills.filter((x) => x !== id) })
  listSkills(true)
}

/** Removes temporary import folders (from unzip, downloadGitHub, downloadSkillFile). */
export function cleanUp(folder: string | null | undefined): void {
  if (!folder) return
  const temp = realPath(tmpdir())
  let f = realPath(folder)
  while (dirname(f) !== f && realPath(dirname(f)) !== temp) f = dirname(f)
  if (basename(f).startsWith(TEMP_PREFIX)) rmSync(f, { recursive: true, force: true })
}

// MARK: The use_skill tool

const TOOL = 'use_skill'

/** The part of the system prompt that lists the agent's skills (SkillTools.prompt). */
export function skillsPrompt(skills: Skill[], viaClaudeCode: boolean): string | null {
  if (!skills.length) return null
  const list = skills.map((s) => `- ${s.name}${s.description ? ': ' + s.description.slice(0, 600) : ''}`).join('\n')
  const tool = viaClaudeCode ? `mcp__piko__${TOOL}` : TOOL
  return `Du hast Skills – Anleitungen für bestimmte Aufgaben, die der Nutzer dir gegeben hat. ` +
    `Passt eine Aufgabe zu einem Skill, lade ihn zuerst mit ${tool} (skill = Name, file leer) und folge seiner Anleitung; ` +
    `braucht die Anleitung weitere Dateien des Skills, lies sie mit ${tool} und file. Lade nur Skills, die wirklich passen.\n` +
    `Deine Skills:\n${list}`
}

const cut = (t: string): string => (t.length > 60_000 ? t.slice(0, 60_000) + '\n\n[… gekürzt]' : t)

export const skillTools: ToolSpec[] = [{
  name: TOOL,
  group: 'skills',
  description: 'Lädt einen deiner Skills: ohne file die Anleitung (SKILL.md) und die Liste seiner weiteren Dateien, mit file eine dieser Dateien (z. B. "references/guide.md"). Lade einen Skill, bevor du eine Aufgabe erledigst, zu der er passt, und folge dann seiner Anleitung.',
  properties: {
    skill: { type: 'string', description: 'Name des Skills, wie er in deiner Skill-Liste steht' },
    file: { type: 'string', description: 'Leer für die Anleitung, sonst der relative Pfad einer Datei des Skills' }
  },
  summary(args) {
    const skill = String(args.skill ?? '')
    const file = String(args.file ?? '').trim()
    return { icon: 'puzzle', text: !file || file === 'SKILL.md' ? `Nutzt den Skill „${skill}“` : `Liest ${file} aus dem Skill „${skill}“` }
  },
  async run(args, ctx) {
    const skills = skillsOf(ctx.agent)
    const wanted = String(args.skill ?? '').trim()
    const skill = skills.find((s) => s.name.toLowerCase() === wanted.toLowerCase() || s.id === wanted.toLowerCase())
    if (!skill) {
      const names = skills.map((s) => s.name).join(', ')
      throw new Error(`Den Skill „${wanted}“ hast du nicht. Deine Skills: ${names || 'keine'}.`)
    }
    const file = String(args.file ?? '').trim()
    if (!file || file === 'SKILL.md') {
      let text = cut(`# Skill: ${skill.name}\n\n${instructionsOf(skill)}`)
      if (skill.files.length) {
        text += `\n\n---\nWeitere Dateien des Skills (mit use_skill und file lesen):\n${skill.files.slice(0, 200).map((f) => '- ' + f).join('\n')}`
        if (skill.files.length > 200) text += `\n- … und ${skill.files.length - 200} weitere`
      }
      text += `\n\nOrdner des Skills: ${skill.folder}`
      if (skill.hasScripts) {
        // Coding agents run commands (Swift: canRunCommands = agent.isCoder).
        text += ctx.agent.projectPath !== ''
          ? '\nSkripte des Skills startest du mit Bash aus diesem Ordner.'
          : '\nDu kannst die Skripte dieses Skills nicht ausführen. Erledige die Aufgabe mit deinen eigenen Werkzeugen nach der Anleitung, und sag dem Nutzer, wenn ein Schritt ein Skript bräuchte.'
      }
      return text
    }
    const base = realPath(skill.folder)
    const target = realPath(join(base, file))
    const c = (p: string): string => (isWin ? p.toLowerCase() : p)
    if (!c(target).startsWith(c(base) + sep)) throw new Error('Nur Dateien im Ordner des Skills sind lesbar.')
    if (!existsSync(target)) throw new Error(`Die Datei „${file}“ gibt es im Skill „${skill.name}“ nicht.`)
    const text = readText(target)
    if (text === null || text.includes('\u0000')) throw new Error(`„${file}“ ist keine Textdatei.`)
    return cut(text)
  }
}]
