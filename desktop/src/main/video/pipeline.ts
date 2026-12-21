import { app, shell } from 'electron'
import { closeSync, fstatSync, lstatSync, openSync, readSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import extract from 'extract-zip'
import { newAgent, type Agent, type AgentFolder } from '@shared/models'
import {
  type PartFiles, type PartKind, type PipelineState, type Script, type TikTokPart, type TikTokProject,
  ANTIALGORITHM_ID, ANTIALGORITHM_REPO, STOCK_FOLDER, STYLE_SOURCES, TIKTOK_REFERENCES, WORK_FOLDER, findStyle, formatLabel,
  CAPTION_STYLES, CAPTION_WORDS_FILE, FEEDBACK_FILE, isAbo, formatSeconds, isOwnVoice, isWork, lengthText as lengthTextOf, minSeconds, maxSeconds, typicalSeconds, parseBeginnings, parseScript, partFolderName, projectSummary, providerOf,
  spokenCharacters, styleText, characterRules
} from '@shared/api/video'
import { agents, settings } from '../db'
import { broadcast } from '../ipc'
import { runPrompt } from '../runtime/service'
import { projectVoiceReference, requireLocalVoice, supportsVoiceReference, synthesize } from '../voice/service'
import { folderRoot, mtime } from './paths'
import { duration, mixMusic, muxNarration, probe, detectExportIssues } from './ffmpeg'
import { readableCopy } from './readable'
import { writeSubtitles } from './subtitles'
import { fetchHyperframesSkills } from './hyperframes'
import { BLENDER_MISSING, blenderImproveRule, blenderPath, blenderRules } from './blender'
import { fetchStock, hasStockKey, type StockItem } from './stock'
import { freeColor, helperSetup, languageOf, leadFolder, leadPrompt, nextSort, projectFor, randomFace, saveProject, storyModelFor, updateProject, videoModelFor } from './tiktok'

// One part of a TikTok project: Autor (script) → local recording (one file per scene) → Animator (video in code).
// Everything lands in the project folder under Parts/Part NN/.

interface Run { controller: AbortController; startedAt: string }
const runs = new Map<string, Run>()
const steps = new Map<string, string>()
const beginningsProblems = new Map<string, string>()

const changed = (folderId: string): void => broadcast('video.tiktok.changed', { folderId })
const setStep = (folderId: string, text: string | null): void => { if (text) steps.set(folderId, text); else steps.delete(folderId); changed(folderId) }

export function pipelineState(folderId: string): PipelineState {
  const r = runs.get(folderId)
  return {
    running: !!r, startedAt: r?.startedAt ?? null, beginningsProblem: beginningsProblems.get(folderId) ?? null, step: steps.get(folderId) ?? null,
    estimateSeconds: r ? estimates.get(folderId) ?? null : null
  }
}

// MARK: Rough time estimates
// How long a step took before, per second of video (median of the last runs on this computer), so the window can say
// "noch ca. 4 Min.". Time spent waiting for the user's OK counts too; the median keeps such outliers small.

const estimates = new Map<string, number>()
const DURATION_KEY = 'tiktok.stepSeconds'
type Timed = 'writing' | 'recording' | 'building'
/** Seconds of work per second of video, before anything was measured. */
const FIRST_GUESS: Record<Timed, number> = { writing: 1.5, recording: 1.5, building: 10 }

function estimateFor(stage: Timed, p: TikTokProject): number {
  const past = settings.get<Record<string, number[]>>(DURATION_KEY, {})?.[stage] ?? []
  const sorted = [...past].sort((a, b) => a - b)
  const rate = sorted.length ? sorted[Math.floor(sorted.length / 2)] : FIRST_GUESS[stage]
  return Math.max(30, Math.round(rate * typicalSeconds(p)))
}

function rememberDuration(stage: Timed, seconds: number, p: TikTokProject): void {
  if (seconds < 5) return
  const all = settings.get<Record<string, number[]>>(DURATION_KEY, {}) ?? {}
  all[stage] = [...(all[stage] ?? []), seconds / Math.max(5, typicalSeconds(p))].slice(-7)
  settings.set(DURATION_KEY, all)
}

export const isRunning = (folderId: string): boolean => runs.has(folderId)
export function cancel(folderId: string): void { runs.get(folderId)?.controller.abort() }

class Cancelled extends Error { constructor() { super('Abgebrochen.') } }

/** Runs `work` as the folder's one task; problems land where `fail` puts them. */
function launch(folder: AgentFolder, work: (signal: AbortSignal) => Promise<void>, fail: (message: string) => void): void {
  if (runs.has(folder.id)) return
  const controller = new AbortController()
  runs.set(folder.id, { controller, startedAt: new Date().toISOString() })
  changed(folder.id)
  void (async () => {
    try { await work(controller.signal) } catch (e) {
      fail(controller.signal.aborted || e instanceof Cancelled ? 'Abgebrochen.' : (e as Error).message || String(e))
    } finally {
      runs.delete(folder.id)
      steps.delete(folder.id)
      changed(folder.id)
    }
  })()
}

// MARK: Helpers

type Role = 'story' | 'video'
const ROLE_NAME: Record<Role, string> = { story: 'Autor', video: 'Animator' }
const ROLE_TEXT: Record<Role, string> = {
  story: 'Schreibt die Skripte des TikTok-Projekts',
  video: 'Baut die Videos des TikTok-Projekts im Code'
}
export const roleName = (r: Role): string => ROLE_NAME[r]

function briefing(role: Role, project: TikTokProject, folder: AgentFolder): string {
  if (role === 'story') {
    return `Du bist der Autor des TikTok-Projekts „${project.name}“. Du schreibst die Skripte der Serie: jedes Video als Szenen, ` +
      'mit allem, was im Bild passiert, und dem Sprechertext für Pikos KI-Stimme. Regie gibt dir die Aufträge.\n\n' + projectSummary(project)
  }
  return `Du bist der Animator des TikTok-Projekts „${project.name}“. ${helperSetup(project, folder, 'video').note}\n\n` + projectSummary(project)
}

/** The helper for a role: the one made before (brought up to date with the settings), else a new one. */
function helper(role: Role, project: TikTokProject, folder: AgentFolder): Agent {
  const model = role === 'video' ? videoModelFor(project) : storyModelFor(project)
  const known = project.helpers[role] ? agents.get(project.helpers[role]) : null
  const base = known ?? newAgent({ name: ROLE_NAME[role], role: ROLE_TEXT[role], colorHex: freeColor(), modelID: model, sortIndex: nextSort(), face: randomFace(), folderId: folder.id })
  const patch: Partial<Agent> = { modelID: model, systemPrompt: briefing(role, project, folder) }
  if (role === 'story') patch.webSearch = isAbo(model)
  if (role === 'video') { patch.projectPath = folderRoot(folder); patch.browserTesting = false; patch.allowWrites = true }
  const agent = agents.put({ ...base, ...patch })
  if (project.helpers[role] !== agent.id) {
    project.helpers[role] = agent.id
    saveProject(project, folder)
  }
  return agent
}

/** Like runtime.assign in Swift: the task as a message from Regie in the helper's "Regie" chat, run to its answer. */
async function assign(task: string, to: Agent, lead: Agent, signal: AbortSignal, unattended: boolean): Promise<string> {
  if (signal.aborted) throw new Cancelled()
  const r = await runPrompt({ agentId: to.id, prompt: task, chatTitle: `Aufträge von ${lead.name}`, unattended, signal })
  if (signal.aborted) throw new Cancelled()
  if (r.failed) throw new Error(r.text || `${to.name} hat den Auftrag nicht geschafft.`)
  return r.text
}

// MARK: Skills from GitHub (SkillLibrary.download)

/** Downloads a GitHub repository as ZIP and unpacks it; returns its top folder (caller removes `temp`). */
async function downloadGitHub(link: string, signal?: AbortSignal): Promise<{ folder: string; temp: string }> {
  const m = /github\.com\/([^/]+)\/([^/#?]+)/.exec(link)
  if (!m) throw new Error('Das ist kein GitHub-Link wie https://github.com/<besitzer>/<repo>.')
  const res = await fetch(`https://api.github.com/repos/${m[1]}/${m[2].replace(/\.git$/, '')}/zipball`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Piko' }, signal
  })
  if (!res.ok) throw new Error(res.status === 404 ? 'Das Repository wurde nicht gefunden (oder ist privat).' : `GitHub antwortete mit Fehler ${res.status}.`)
  const temp = join(tmpdir(), `PikoSkill-${crypto.randomUUID()}`)
  mkdirSync(temp, { recursive: true })
  const zip = join(temp, 'repo.zip')
  writeFileSync(zip, Buffer.from(await res.arrayBuffer()))
  const out = join(temp, 'x')
  await extract(zip, { dir: out })
  const top = readdirSync(out).filter((n) => !n.startsWith('.') && !n.startsWith('__MACOSX'))
  return { folder: top.length === 1 ? join(out, top[0]) : out, temp }
}

/** Piko's skill library (module E). On the Mac the Swift app keeps it in Application Support/Piko/Skills. */
export const skillsRoot = (): string => join(app.getPath('userData'), 'Skills')

function findSkill(dir: string, name: string, depth = 6): string | null {
  const manifest = join(dir, 'SKILL.md')
  if (existsSync(manifest)) {
    const text = readFileSync(manifest, 'utf8')
    const n = /^name:\s*(.+)$/m.exec(text)?.[1]?.trim().replace(/^["']|["']$/g, '')
    return (n ?? '').toLowerCase() === name || dir.toLowerCase().endsWith(name) ? dir : null
  }
  if (depth <= 0) return null
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue
    const f = findSkill(join(dir, e.name), name, depth - 1)
    if (f) return f
  }
  return null
}

/** The antialgorithm skill from the library, installed from GitHub the first time it's needed. Returns its id. */
async function antialgorithm(signal: AbortSignal): Promise<string> {
  const target = join(skillsRoot(), ANTIALGORITHM_ID)
  if (existsSync(join(target, 'SKILL.md'))) return ANTIALGORITHM_ID
  const { folder, temp } = await downloadGitHub(ANTIALGORITHM_REPO, signal)
  try {
    const found = findSkill(folder, ANTIALGORITHM_ID)
    if (!found) throw new Error('Der Skill antialgorithm ließ sich nicht von GitHub laden.')
    mkdirSync(skillsRoot(), { recursive: true })
    cpSync(found, target, { recursive: true, filter: (src) => !/[/\\](\.git|node_modules|\.venv|venv)([/\\]|$)/.test(src) })
    writeFileSync(join(target, '.piko-source'), ANTIALGORITHM_REPO)
  } finally { rmSync(temp, { recursive: true, force: true }) }
  return ANTIALGORITHM_ID
}

/** Downloads the style's repository into the project's Skills/ folder once; returns its path relative to the project. */
async function fetchStyleSkill(styleId: string, folder: AgentFolder, signal: AbortSignal): Promise<string | null> {
  const style = findStyle(styleId)
  if (!style) return null
  const url = STYLE_SOURCES[style.source].url
  const name = url.split('/').pop() ?? style.source
  const relative = `Skills/${name}`
  const target = join(folderRoot(folder), 'Skills', name)
  if (existsSync(target)) return relative
  const { folder: dl, temp } = await downloadGitHub(url, signal)
  try {
    mkdirSync(join(folderRoot(folder), 'Skills'), { recursive: true })
    cpSync(dl, target, { recursive: true })
  } finally { rmSync(temp, { recursive: true, force: true }) }
  return relative
}

// MARK: Files

export const partDir = (part: Pick<TikTokPart, 'number'>, folder: AgentFolder): string => join(folderRoot(folder), 'Parts', partFolderName(part))
const scriptPath = (part: TikTokPart, folder: AgentFolder): string => join(partDir(part, folder), 'Skript.md')
const voiceDir = (part: TikTokPart, folder: AgentFolder): string => join(partDir(part, folder), 'Stimme')
const videoDir = (part: TikTokPart, folder: AgentFolder): string => join(partDir(part, folder), 'Video')
const readScript = (part: TikTokPart, folder: AgentFolder): string => { try { return readFileSync(scriptPath(part, folder), 'utf8') } catch { return '' } }

function recordings(part: TikTokPart, folder: AgentFolder): string[] {
  const dir = voiceDir(part, folder)
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((f) => /\.(m4a|mp3|wav)$/i.test(f)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((f) => join(dir, f))
}

function video(part: TikTokPart, folder: AgentFolder): string | null {
  const dir = videoDir(part, folder)
  if (!existsSync(dir)) return null
  const files = readdirSync(dir).filter((f) => /\.mp4$/i.test(f)).map((f) => join(dir, f))
  return files.sort((a, b) => mtime(b) - mtime(a))[0] ?? null
}

async function recordedSeconds(part: TikTokPart, folder: AgentFolder): Promise<number> {
  let total = 0
  for (const f of recordings(part, folder)) total += (await duration(f)) ?? 0
  return total
}

/** Keeps only finished videos in Video/; everything else the animator left there moves to Arbeitsdateien/. */
function tidyVideoFolder(part: TikTokPart, folder: AgentFolder): void {
  const dir = videoDir(part, folder)
  if (!existsSync(dir)) return
  const work = join(partDir(part, folder), WORK_FOLDER)
  for (const item of readdirSync(dir)) {
    if (/\.mp4$/i.test(item) || item === '.DS_Store') continue
    mkdirSync(work, { recursive: true })
    const dest = join(work, item)
    rmSync(dest, { recursive: true, force: true })
    try { renameSync(join(dir, item), dest) } catch { /* in use */ }
  }
}

export async function exportCopy(folder: AgentFolder, number: number): Promise<string> {
  const part = projectFor(folder).parts.find(x => x.number === number && x.stage === 'done')
  const original = part && video(part, folder)
  if (!part || !original || isRunning(folder.id)) throw new Error('Warte, bis die Videoproduktion abgeschlossen ist.')
  const dir = partDir(part, folder)
  return readableCopy(dir, original, join(dir, WORK_FOLDER, 'Ohne Untertitel.mp4'), recordings(part, folder),
    parseScript(readScript(part, folder)).scenes.map(scene => scene.narration))
}

/** Check on opening a finished detail, never while rendering or for every gallery thumbnail. */
export async function checkExport(folder: AgentFolder, number: number): Promise<{ summary: string; warnings: string[] }> {
  const project = projectFor(folder)
  const part = project.parts.find(item => item.number === number && item.stage === 'done')
  const file = part && video(part, folder)
  if (!file || !part) throw new Error('Das fertige Video fehlt.')
  const info = await probe(file)
  if (!info?.hasVideo) throw new Error('Keine lesbare Videospur gefunden.')
  const warnings: string[] = []
  const vertical = project.format === '9:16'
  if (info.width !== (vertical ? 1080 : 1920) || info.height !== (vertical ? 1920 : 1080)) warnings.push('Auflösung weicht vom aktuellen Projektformat ab.')
  const spoken = await recordedSeconds(part, folder)
  if (spoken > info.duration + 0.1) warnings.push('Das Bild endet vor den Aufnahmen.')
  if (spoken && info.duration - spoken > 2) warnings.push('Mehr als zwei Sekunden Nachlauf. Prüfe das Schlussbild.')
  if (!info.hasAudio) warnings.push('Tonspur fehlt.')
  if (info.duration <= 90) {
    try { warnings.push(...await detectExportIssues(file, info.hasAudio)) }
    catch { warnings.push('Bild- und Pegelprüfung nicht verfügbar.') }
  }
  return { summary: `${info.width} × ${info.height} · ${info.duration.toFixed(1).replace('.', ',')} s · ${info.hasAudio ? 'mit Tonspur' : 'ohne Tonspur'}`, warnings }
}

export async function partFiles(folder: AgentFolder, number: number): Promise<PartFiles> {
  const part: TikTokPart = { number, idea: '', stage: 'done' }
  const recs = recordings(part, folder)
  const withSeconds = await Promise.all(recs.map(async (path) => ({ path, seconds: (await duration(path)) ?? 0 })))
  return { script: readScript(part, folder), scriptPath: scriptPath(part, folder), voiceDir: voiceDir(part, folder), partDir: partDir(part, folder), recordings: withSeconds, video: video(part, folder) }
}

// MARK: Script rules

/** How fast Piko's voices speak, measured on real recordings. */
const CHARS_PER_SECOND = 13
function wordsPerSecond(code: string): number {
  if (code === 'en') return 2.4
  if (['de', 'nl', 'fi', 'hu'].includes(code)) return 2.1
  if (['es', 'it', 'pt', 'fr'].includes(code)) return 2.6
  return 2.2
}
const targetSeconds = (p: TikTokProject): number => minSeconds(p)
const ceilingSeconds = (p: TikTokProject): number => maxSeconds(p)
const characterLimit = (p: TikTokProject): number => Math.floor(ceilingSeconds(p) * CHARS_PER_SECOND)
const characterFloor = (p: TikTokProject): number => Math.floor(targetSeconds(p) * CHARS_PER_SECOND * 0.95)

function wordBudget(p: TikTokProject): string {
  const wps = wordsPerSecond(languageOf(p).code)
  const low = Math.floor(targetSeconds(p) * wps * 0.9), high = Math.round(ceilingSeconds(p) * wps)
  return `Ziel: ${low} bis ${high} gesprochene Wörter insgesamt (ohne Klammern). Plane Reaktionszeit und Pausen in die Gesamtlänge ein.`
}

const KNOWLEDGE_RULES = '- Wissen zuerst: Der Sprechtext ist das Rückgrat. Hook mit einer konkreten, überraschenden Behauptung, dann zwei bis drei ' +
  'aufeinander aufbauende Fakten (eine Zahl, das Warum oder Wie, ein Beispiel) und am Ende ein Twist oder Aha. Jeder Satz ' +
  'bringt neue Information, keine Füll- oder Mitmach-Sätze. Prüf die Fakten (Websuche, wenn du sie hast). Bei Comedy oder Storytime gilt das sinngemäß für die Handlung.\n' +
  '- Quellen: Alles in „Sprecher:“ wird vorgelesen. Deshalb gehören Quellenlisten, Links und Hinweise wie „nicht geprüft“ nie dorthin, ' +
  'sondern ganz ans Ende, nach der letzten Szene, als eigene Zeile „Quellen: …“ – die liest niemand vor. Im Sprechtext nennst du eine Quelle ' +
  'nur, wenn sie den Satz stärker macht und natürlich klingt, z. B. „Forscher aus Harvard haben gezeigt, dass …“; keine Aufzählung, keine Links.\n' +
  '- Bildplan: Er macht den gerade gesprochenen Fakt sichtbar. Zahlen und Schlüsselwörter gehören bei Bedarf in die Einblendung.'

/** Beginning and end decide whether a video works: what every script has to get right there. */
const ARC_RULES = `Aufbau – Anfang und Schluss entscheiden, ob das Video funktioniert:
- Szene 1 heißt „Hook“: Der erste gesprochene Satz kommt sofort, ohne Begrüßung, ohne „Heute zeige ich euch“, ohne Vorrede – eine konkrete, überraschende Behauptung, eine Frage, die man beantwortet haben will, oder mitten hinein in die Handlung. Das Bild ist ab dem ersten Moment in Bewegung und zeigt genau das.
- Die Mitte hält die Spannung: Jede Szene beantwortet eine Frage und öffnet die nächste.
- Die letzte Szene heißt „Schluss“: Sie löst ein, was der Hook versprochen hat, und endet mit dem stärksten Satz des Videos – einer Pointe, einem Twist oder einem Rückbezug auf den ersten Satz, so dass das Video beim Neustart nahtlos weiterläuft. Keine Zusammenfassung, kein „Das war's“, kein „Folgt mir für mehr“. Wenn es zur Serie passt, darf ein halber Satz Neugier auf den nächsten Part wecken.
- Prüf dich vor dem Antworten: Würde ich nach dem ersten Satz weiterwischen? Ist der letzte Satz der stärkste? Wenn nicht, schreib beide neu.`

function beginningsTask(p: TikTokProject, covered: string[]): string {
  const past = covered.length ? '\nBereits behandelte Themen:\n' + covered.map((idea) => '- ' + idea).join('\n') + '\n' : ''
  const previous = p.beginnings.length ? '\nDiese Vorschläge wurden schon gezeigt. Wähle andere Themen und Fakten:\n' +
    p.beginnings.map((idea) => '- ' + idea).join('\n') + '\n' : ''
  return `Schlag drei verschiedene Ideen für ${p.parts.length ? 'ein neues, eigenständiges Video' : 'das erste Video'} der Serie „${p.name}“ vor.

- Thema des Accounts: ${p.topic}
- Sprache der Videos: ${languageOf(p).language}; deine Vorschläge schreibst du auf Deutsch.
- Stil: ${styleText(p)}; Länge ${lengthTextOf(p)}.
${characterRules(p, false) ? characterRules(p, false) + '\n' : ''}- Jede Idee ist ein eigenes Videothema mit einem starken Hook. Wähle drei deutlich verschiedene Themen.
- Jede Idee hat einen Kern aus zwei bis drei konkreten Fakten oder Handlungsschritten (eine Zahl, eine Ursache, ein Beispiel), die zusammen ${formatSeconds(targetSeconds(p))} Sprechtext füllen – nicht bloß einen Bildgag oder einen Mitmach-Trick. Nenn die Fakten in der Beschreibung.
- Jede Idee hat schon ihren ersten Satz (den Hook, ohne Begrüßung) und ihren Schluss (Pointe, Twist oder Rückbezug zum Hook).
- Nenne eine kurze Bildidee für den Hook. Sag konkret, welches Motiv zu Beginn zu sehen ist und was sich im Bild verändert.
${past}${previous}

Antworte nur mit drei Zeilen in genau diesem Format, ohne Einleitung:
1. <kurzer Titel> – <der Hook, die zwei bis drei Fakten, der Schluss und eine kurze Bildidee>
2. …
3. …`
}


const SCENE_PLAN = 'Jede Szene enthält Bild, Bewegung, Einblendung und Sprecher. Bild: Motive, Zeichenobjekte, Hintergrund, Größenverhältnis, Position und Kameraperspektive. ' +
  'Bewegung: was beim Einstieg, am entscheidenden Sprecherwort und am Ende sichtbar passiert, inklusive Kamerabewegung oder Schnitt. ' +
  'Einblendung: genaue Texte, Zahlen, Pfeile oder Markierungen mit Position und Zeitpunkt. Wenn nichts eingeblendet wird, schreibe „Keine“.'

function hasManuscript(part: TikTokPart): boolean {
  return (!part.kind || part.kind === 'own') && /Sprechfassung|Sprecher(?:text)?:|Drehbuch unverändert|^## Szene /im.test(part.idea ?? '')
}

const directing = `Regie für Figuren und Kurzgeschichten, soweit mit der Vorlage vereinbar:
- Entwirf intern drei Einstiege. Wähle den klarsten Konflikt in den ersten zwei Sekunden. Streich Erklärungen, die nur den Witz wiederholen.
- Gib jeder Szene eine sichtbare Reaktion mit Auslöser, Blick, Haltung und Handbewegung. Wechsle zwischen Raum, Detail und Gesicht. Veranschauliche einen Gedanken bei Bedarf in einer kurzen Rückblende.
- Plane einen hörbaren Wechsel vor der Pointe. Nutze vor dem jeweiligen Satz [leise], [verunsichert], [nervös], [schnell] oder [langsam]. Für Stille [Pause 0,5 s]. Atem und echtes Lachen als optionale Tonhinweise in Bewegung. Reine Reaktionsszene mit expliziter Pause statt gesprochenem Geräusch.
- Auflösung zuerst zeigen, dann kommentieren. Prüfe Zahlen, Requisiten und wiederholte Symbole gegen den Text. Zeitpunkte relativ zur jeweiligen Szene. Keine Untertitellisten im Bildplan.`

function storyTask(part: TikTokPart, p: TikTokProject, brief: string): string {
  const lang = languageOf(p)
  const length = lengthTextOf(p)
  const supplied = hasManuscript(part)
  const budget = supplied
    ? 'Die mitgelieferte Sprechfassung und ihre Zeitvorgaben haben Vorrang. Übernimm den Wortlaut samt Pausen exakt einmal. Ergänze nur fehlende Regie. Keine SRT-Dopplungen.'
    : `Gesamtdauer ${length} inklusive Pausen. ${wordBudget(p)} Bei einer Spanne genügt eine runde Geschichte innerhalb der Grenzen.`
  return `Schreib das komplette Skript für Part ${part.number} der Serie „${p.name}“.

${brief}

Rahmen:
- Thema des Accounts: ${p.topic}
- Sprache: ${lang.language} (${lang.country}) – Sprechertext komplett in dieser Sprache.
- ${budget}
${p.characters.length || supplied ? directing : KNOWLEDGE_RULES}
- Stil: ${styleText(p)}; Format ${formatLabel(p.format)}.
${characterRules(p, false) ? characterRules(p, false) + '\n' : ''}
${ARC_RULES}

Sprechertext für Pikos KI-Stimme:
- So schreiben, wie es gesprochen wird: Zahlen und Abkürzungen ausgeschrieben, keine Markdown-Zeichen, keine Emojis.
- Stimmung und Tempo ergeben sich aus der gewählten Projektstimme und deiner Wortwahl. Setz Pausen sparsam in eckige Klammern: [kurze Pause], [Pause], [lange Pause] oder [Pause 2s].
- Ton und Anweisungen passen zum Thema und zum Stil: Bei Wissen und Fakten ruhig, klar und neugierig wie ein guter Lehrer, kaum Lachen, Pausen vor überraschenden Fakten; bei Comedy oder Storytime lebendig, mit Lachen und Timing; bei Mystery und Grusel leise, mit Flüstern und langen Pausen. Sparsam: etwa eine Anweisung alle zwei, drei Sätze, dort, wo sie wirkt.

Bildplan für den Videoagenten:
- ${SCENE_PLAN}
- Mach den gesprochenen Fakt sichtbar. Benenne, was gezeichnet werden soll und woran man den Unterschied erkennt. Nenne bei wiederkehrenden Figuren ihre festen Merkmale und halte den gewählten Projektstil ein.
- Trenne den Text im Bild von den automatisch erzeugten Untertiteln. Benutze für Beschriftungen die Videosprache, sofern das Projekt keine andere Vorgabe macht.

Antworte nur mit dem Skript in genau diesem Format, ohne Einleitung und ohne Codeblock:

# Part ${part.number}: <Titel>

Gesamtlänge: ca. <Sekunden> s

## Szene 1: Hook (ca. <Sekunden> s)
Bild: <Figuren und Objekte mit Aussehen, Position, Umgebung und Ausschnitt>
Bewegung: <Startbild, sichtbare Änderung am Sprecherhinweis und Übergang oder Schlussbild>
Einblendung: <Wortlaut oder grafische Markierung mit Position und Zeitpunkt, sonst „Keine“>
Sprecher: <gesprochener Text mit Regieanweisungen>

## Szene 2: <kurzer Name> (ca. <Sekunden> s)
…

## Szene <letzte>: Schluss (ca. <Sekunden> s)
…`
}

function lengthenTask(script: string, have: string, p: TikTokProject): string {
  return `Das Skript ist zu kurz: ${have}. Das Video soll mindestens ${formatSeconds(targetSeconds(p))} dauern, darf bis etwa ${formatSeconds(ceilingSeconds(p))} gehen. ${wordBudget(p)} ` +
    'Verlängere mit echtem Inhalt – einem weiteren Fakt, einer Zahl, dem Warum oder einem Beispiel –, nicht mit Pausen, ' +
    'Wiederholungen oder Füllsätzen. Hook und Schluss bleiben, der neue Inhalt kommt in die Mitte. ' +
    `Passe den Bildplan an den neuen Inhalt an. ${SCENE_PLAN} Antworte mit dem kompletten Skript.\n\n` + script
}

function shortenTask(script: string, characters: number, limit: number, p: TikTokProject): string {
  return `Das Skript ist zu lang: ${characters} Zeichen Sprechtext, erlaubt sind höchstens ${limit} ` +
    `(das Video darf höchstens etwa ${formatSeconds(ceilingSeconds(p))} dauern). Kürz den Sprechtext, ` +
    'ohne Hook und Schluss zu verlieren – gekürzt wird in der Mitte; passe den Bildplan und die Szenenlängen an. ' +
    `${SCENE_PLAN} Antworte mit dem kompletten Skript.\n\n` + script
}

const revisionTask = (previous: string, feedback: string): string =>
  `Überarbeite das Skript nach diesem Wunsch des Nutzers: ${feedback}\n\nHalte dich an dieselben Regeln wie beim ersten Mal – vor allem: Szene 1 ist der Hook, die letzte Szene der Schluss mit dem stärksten Satz. ${SCENE_PLAN} Antworte mit dem kompletten Skript.\n\nBisheriges Skript:\n\n${previous}`

function hasScenePlan(script: Script): boolean {
  return script.scenes.length > 0 && script.scenes.every(({ picture, action, overlay, narration }) => picture && action && overlay && narration)
}

function sameScenePlan(before: Script, after: Script): boolean {
  const plan = (script: Script): string => JSON.stringify(script.scenes.map(({ picture, action, overlay }) => [picture, action, overlay]))
  return plan(before) === plan(after)
}

async function recordScenes(part: TikTokPart, p: TikTokProject, script: Script, folder: AgentFolder, signal: AbortSignal): Promise<void> {
  const { model } = requireLocalVoice(p.voice)
  const code = languageOf(p).code
  const language = model.languages.includes(code) ? code : model.languages[0]
  const reference = projectVoiceReference(folderRoot(folder), p.voice, code, p.voiceDescription)
  if (supportsVoiceReference(model) && !reference) {
    throw new Error('Bestätige die Qwen-Hörprobe in den Projekteinstellungen unter „Stimme“.')
  }
  if (!script.scenes.length || script.scenes.some((scene) => !scene.narration.trim())) {
    throw new Error('Das Skript braucht für jede Szene einen Sprechertext.')
  }
  const dir = voiceDir(part, folder)
  const take = mkdtempSync(join(partDir(part, folder), '.Stimme-'))
  const previous = join(take, 'vorher')
  const next = join(take, 'neu')
  try {
    mkdirSync(next)
    for (const [i, scene] of script.scenes.entries()) {
      if (signal.aborted) throw new Cancelled()
      setStep(folder.id, `Spricht Szene ${i + 1} von ${script.scenes.length} ein`)
      const outPath = join(next, `${String(i + 1).padStart(2, '0')} Szene ${scene.number}.wav`)
      await synthesize(scene.narration, `local:${p.voice}`, { language, signal, outPath, exactVoice: true,
        style: isOwnVoice(p.voice) ? p.voiceDescription.trim() : undefined, reference: reference ?? undefined })
    }
    if (signal.aborted) throw new Cancelled()
    // Keep the previous take available until every new scene has succeeded.
    if (existsSync(dir)) renameSync(dir, previous)
    try { renameSync(next, dir) }
    catch (e) {
      if (existsSync(previous)) renameSync(previous, dir)
      throw e
    }
  } finally { rmSync(take, { recursive: true, force: true }); setStep(folder.id, null) }
}

/** `blender`: the Blender program when the project renders in 3D with Blender, else null. */
interface Extras { subtitles: boolean; stock: StockItem[]; hyperframes: string | null; blender: string | null }

/** The finished video once more, with the user's points; the animator works from its own project files. */
function improveTask(part: TikTokPart, p: TikTokProject, extras: Extras): string {
  const dir = `Parts/${partFolderName(part)}`
  return `Der Nutzer hat sich Part ${part.number} angesehen (${dir}/Video/${partFolderName(part)}.mp4) und möchte diese Punkte verbessert haben:
${part.feedback}

- Setz genau diese Punkte um und lass alles andere, wie es ist. Stimme, Skript und Szenenlängen bleiben gleich.
- Lies den freigegebenen Bildplan in ${dir}/Skript.md. Motive, Bewegungen und Einblendungen daraus gelten weiter, soweit das Feedback sie nicht ändert.
- Piko fügt die Sprecheraufnahmen selbst zum gerenderten Bild hinzu. Geräusche exportierst du separat als ${dir}/${WORK_FOLDER}/Geräusche.wav (ab Videostart, ohne Stimme und Musik).
- Arbeite mit deinen Projektdateien in ${dir}/${WORK_FOLDER}/ weiter, nicht mit dem fertigen MP4: Darin steckt schon die Hintergrundmusik, die Piko danach wieder selbst untermischt.${p.captionStyle && p.captionStyle !== 'none' ? ` Betrifft ein Punkt nur die Untertitel, reicht der Untertitel-Durchgang (${dir}/${WORK_FOLDER}/Untertitel-Projekt/).` : ''}
- ${p.format === '9:16' ? 'Die Sicherheitszone für TikTok gilt weiter. ' : ''}${extras.hyperframes ? 'Bei HyperFrames vor dem Rendern wieder check --json und jeden Fehler beheben.' : ''}
${extras.blender ? blenderImproveRule(`${dir}/${WORK_FOLDER}`, extras.blender) + '\n' : ''}- Am Ende ersetzt du ${dir}/Video/${partFolderName(part)}.mp4 durch die neue Fassung (in Video/ liegt nur dieses MP4).

Antworte kurz, was du geändert hast.` + (extras.hyperframes ? '\n\n' + hyperframesRules(extras.hyperframes, p) : '')
}

/** TikTok, Reels and Shorts draw their buttons and captions over the frame (HyperFrames' types/vertical.md). */
const SAFE_ZONE_RULE = '- Sicherheitszone (9:16): TikTok legt Knöpfe, Beschriftung und Suchleiste über das Bild. Alles, was man lesen soll (Texte, Zahlen, ' +
  'Untertitel), liegt im freien Bereich: 288 bis 1248 px von oben und 120 bis 888 px von links, unterhalb von 840 px nur bis 780 px (dort ist die Knopfleiste ' +
  'rechts breiter). Untertitel sitzen unten in diesem Bereich (Unterkante bei höchstens 1248 px). Außerhalb nur Hintergrund und Deko. Lesbare Schrift mindestens 28 px.'

/** What the user chose for the captions. */
function captionRule(p: TikTokProject, dir: string, extras: Extras): string {
  if (p.captionStyle === 'none') return 'Untertitel: keine. Das Video hat keine Untertitel, auch wenn der Stil welche vorsieht; Texteinblendungen aus dem Skript (Zahlen, Schlüsselwörter) bleiben.'
  const style = CAPTION_STYLES.find((c) => c.id === p.captionStyle)
  const words = extras.subtitles ? `${dir}/${CAPTION_WORDS_FILE} (jedes Wort mit start und end in Sekunden ab Videostart, schon im Format von HyperFrames)` : 'den Zeiten der Aufnahme (selbst bestimmen, z. B. mit `transcribe`)'
  if (!extras.hyperframes) {
    return `Untertitel im Stil „${style?.name ?? p.captionStyle}“: ${style?.blurb ?? ''}. Bau diesen Look selbst nach, Wort für Wort im Takt nach ${words}; die Untertitel des Stils selbst lässt du weg.`
  }
  return `Untertitel im Stil „${style?.name ?? p.captionStyle}“ (HyperFrames-Baustein ${p.captionStyle}), in einem eigenen Durchgang nach dem Bauen – so passen sie zu jedem Stil:
  1. Bau das Video ohne Untertitel (auch wenn dein Stil welche vorsieht; Texteinblendungen aus dem Skript bleiben) und leg es als ${dir}/${WORK_FOLDER}/Ohne Untertitel.mp4 ab.
  2. Leg in ${dir}/${WORK_FOLDER}/Untertitel-Projekt/ ein HyperFrames-Projekt an (init mit --non-interactive), Größe und fps wie das Video. Die Wurzel spielt Ohne Untertitel.mp4 über die ganze Länge und die Untertitel darüber. Piko fügt den Ton danach hinzu.
  3. \`add ${p.captionStyle} --no-clipboard --json\` und bau die Untertitel nach ${extras.hyperframes}/hyperframes/references/captions.md: Wörter und Zeiten aus ${words} – nichts schätzen, nicht neu transkribieren. Gruppen von 3 bis 5 Wörtern, Umbruch an Satzenden und Pausen ab 0,15 s, immer nur eine Gruppe sichtbar, Schrift mit fitTextFontSize anpassen.
  4. \`check --json\`${p.format === '9:16' ? ' --safe-zone tiktok' : ''}, Fehler beheben, mit \`snapshot\` ein paar Stellen ansehen, dann lokal rendern (\`render -o …\`) als fertige Datei.`
}

/** How the animator runs HyperFrames: the free parts only, nothing sent to HeyGen. */
function hyperframesRules(skills: string, p: TikTokProject): string {
  return `HyperFrames (kostenlos, Apache-2.0): Die Skills liegen in ${skills}/ (hyperframes, hyperframes-registry, hyperframes-cli). Wenn du HyperFrames nutzt:
- Verwende den bereits installierten Browser. Wenn HyperFrames seinen Cache nicht beschreiben kann, nutze für HYPERFRAMES_CACHE_DIR einen eigenen Unterordner in den Arbeitsdateien und für HYPERFRAMES_BROWSER_PATH den bereits installierten vertrauenswürdigen Chrome-Browser. Keine Zugriffsrechte ändern.
- Schreibe die Prüf- und Renderprotokolle direkt in die Arbeitsdateien: Bild-Check.log, Bild-Render.log, Untertitel-Check.log, Untertitel-Render.log. So erkennt Piko den aktuellen Schritt.
- Jeder Befehl \`npx hyperframes <befehl>\` aus den Skills heißt bei dir: \`node "<Projektordner>/${skills}/hyperframes/scripts/plugin-cli.mjs" <befehl>\`, ausgeführt im Ordner des HyperFrames-Projekts (braucht Node.js 22.19 oder neuer).
- Nur die kostenlosen, lokalen Befehle: init, add, catalog, check, snapshot, render, doctor, timeline. Nicht: events (Nutzungsmeldungen – die Frage danach beantwortest du still mit Nein), usage, auth, billing, cloud, templates, reverse, share, preview, feedback, memory. Kein HeyGen-Konto, keine Credits.
- Vor dem Rendern immer \`check --json\`${p.format === '9:16' ? ' --safe-zone tiktok' : ''} und jeden Fehler beheben; Warnungen abwägen.
- Für Übergänge zwischen Szenen, Diagramme, Zahlen-Einblendungen oder Effekte zuerst im Katalog suchen (\`catalog --query "<englisch>" --json\`), dann \`add <name> --no-clipboard --json\`, statt selbst zu schreiben – passend zum Stil.
- Rendert dein Stil-Skill schon selbst mit HyperFrames (eigene Version), bleib dafür bei seinem Weg; die Skills hier nimmst du für Prüfung, Bausteine und Untertitel.`
}

function videoTask(part: TikTokPart, project: TikTokProject, script: Script, recs: { name: string; seconds: number }[], skillFolder: string | null, extras: Extras): string {
  // Blender doesn't draw captions: "as the style does it" becomes the first caption style, laid over in the HyperFrames pass.
  const p = extras.blender && !project.captionStyle ? { ...project, captionStyle: CAPTION_STYLES[0].id } : project
  const size = p.format === '9:16' ? '1080×1920' : '1920×1080'
  const dir = `Parts/${partFolderName(part)}`
  let text = `Bau Part ${part.number} als fertiges Video.

- Lies ${dir}/Skript.md komplett. Der freigegebene Bildplan bestimmt Motive, Positionen, Bewegungen und Einblendungen. Der Projektstil bestimmt, wie sie aussehen.
- Setz jede Szene um und nutze ihre zugeordnete Sprecheraufnahme aus ${dir}/Stimme/. Die genannten Sprecherwörter geben den Einsatzzeitpunkt für Bewegung und Einblendungen.
- Zeig die vorgesehenen Einblendungen mit dem angegebenen Wortlaut. „Einblendung: Keine“ lässt das Szenenbild an dieser Stelle ohne zusätzliche Beschriftung.

Freigegebener Bildplan:`
  for (const [i, scene] of script.scenes.entries()) {
    const r = recs[i]
    text += `\n\nSzene ${scene.number}: ${scene.title} (${r.name}, ${r.seconds.toFixed(2)} s)`
    if (scene.picture) text += '\nBild: ' + scene.picture
    if (scene.action) text += '\nBewegung: ' + scene.action
    if (scene.overlay) text += '\nEinblendung: ' + scene.overlay
  }
  text += '\n\nStil:\n'
  const style = p.styleKind === 'preset' ? findStyle(p.stylePreset) : undefined
  if (style && skillFolder && extras.blender) {
    text += `- Stil „${style.name}“ (${style.blurb}): Der Skill dazu liegt in ${skillFolder}/ (${style.skill}). Lies seine SKILL.md nur als Vorlage für Farben, ` +
      'Figuren, Schrift und Tempo und übertrag diesen Look in 3D. Gebaut wird mit Blender, nicht mit den Werkzeugen des Skills.\n\n'
  } else if (style && skillFolder) {
    text += `- Pflicht: Der Skill für den Stil „${style.name}“ liegt schon in ${skillFolder}/ (aus ${STYLE_SOURCES[style.source].url}). ` +
      `Such dort den passenden Skill (${style.skill}), lies zuerst seine SKILL.md samt den Dateien, auf die sie verweist, ` +
      'und bau das Video mit seinen Werkzeugen und Vorgaben. Nicht ohne den Skill bauen.\n' +
      '- Wo der Skill etwas anderes sagt als die Regeln unten (Untertitel, Länge, Stimme, Format), gelten die Regeln unten.\n\n'
  } else if (p.styleKind === 'custom') {
    text += `- Eigener Stil „${p.customStyleName}“: ${p.customStyleNotes}. Die Referenzen liegen in ${TIKTOK_REFERENCES}/ – triff ihren Look so genau wie möglich.\n`
    if (extras.blender) {
      text += '- Schau dir jede Referenz an, schreib ihren Look (Farben als Hex, Formen, Licht, Kamera, Tempo) als SPEC.md in den Arbeitsordner und bau ihn in Blender in 3D nach.\n'
    } else if (extras.hyperframes) {
      text += `- Bau das Video mit HyperFrames (Skills in ${extras.hyperframes}/, siehe unten). Lies zuerst ${extras.hyperframes}/hyperframes/SKILL.md und dann ` +
        `references/look.md, Abschnitt „From a reference“: Schau dir jede Referenz an und schreib ihren Look als Zahlen auf (Farben als Hex, Schriften mit Gewicht, ` +
        'Größen, Schnittlängen, wie Titel kommen und gehen, Art der Übergänge), getrennt nach gemessen und geschätzt. Leg das als SPEC.md im Arbeitsordner ab ' +
        'und halte dich daran. Vergleiche mit `snapshot --at <Zeiten> --against <Referenzvideo>` (bei Bildern: Standbilder nebeneinander ansehen), bevor du renderst. ' +
        'Für Übergänge, Diagramme oder Effekte suchst du zuerst im Katalog (`catalog --query "<englisch>" --json`, dann `add <name> --no-clipboard --json`), statt sie selbst zu schreiben.\n'
    }
    text += '\n'
  }
  const styleCaptions = extras.subtitles
    ? `Wenn dein Stil Untertitel hat: Den Takt hat Piko schon gemessen. ${dir}/Untertitel.json enthält jedes gesprochene Wort mit Start und Ende in Sekunden ab Videostart (die Aufnahmen hintereinander), ${dir}/Untertitel.srt dieselben Zeilen fertig gruppiert. Nimm genau diese Zeiten – nicht selbst schätzen, kein whisper nötig. Der Text ist der Sprechtext ohne Regieanweisungen.`
    : 'Wenn dein Stil Untertitel hat: genau der gesprochene Text ohne die Regieanweisungen in eckigen Klammern, Wort für Wort im Takt der Aufnahme (Zeitpunkte aus der Aufnahme bestimmen, z. B. mit whisper; wenn das nicht geht, nach Silben verteilen).'
  const textRules = [
    p.captionStyle ? '- ' + captionRule(p, dir, extras) : '- ' + styleCaptions,
    p.format === '9:16' ? SAFE_ZONE_RULE : ''
  ].filter(Boolean).join('\n')
  const cast = characterRules(p, true)
  if (cast) text += 'Figuren:\n' + cast + '\n\n'
  text += `Regeln:
- Jede Szene dauert genau so lange wie ihre Aufnahme. Piko setzt beim Export diese Aufnahmen in Reihenfolge unter das gerenderte Bild.
- Anfang: Schon das allererste Bild zeigt Inhalt und Bewegung – kein Logo, kein Titelbild, kein Schwarzbild, kein langsames Einblenden. Die erste Szene ist der Hook und muss sofort packen.
- Schluss: Nach dem letzten Wort bleibt das Schlussbild noch etwa eine Sekunde stehen (leise ausklingen, kein harter Schnitt mitten in einer Bewegung). Wenn es zum Skript passt, ähnelt das letzte Bild dem ersten, damit das Video beim Neustart nahtlos loopt.
${textRules}
- Vor Abgabe pro Szene Anfang und Reaktion als Standbilder prüfen. Stimmen Zahl und Reihenfolge der Symbole mit dem Skript überein? Bleiben Gesicht, Hände und wichtige Details frei? Untertitel einheitlich groß, höchstens zwei Zeilen. Korrigiere Überschneidungen.
- Bei Figuren verschiedene Posen und Blickrichtungen sichtbar ausspielen. Ein Zoom allein ersetzt keine Handlung. Zeige die Pointe vor ihrem Kommentar. Keine Rauschimpulse als künstliches Lachen oder Atmen. Im Zweifel die Pause stehen lassen.
- Format ${formatLabel(p.format)}, ${size}, 30 fps, H.264. Rendere das Bild ohne Ton. Geräusche exportierst du separat als ${dir}/${WORK_FOLDER}/Geräusche.wav (ab Videostart, ohne Stimme und Musik).
- Fertige Datei: ${dir}/Video/${partFolderName(part)}.mp4. In Video/ liegt nur dieses MP4; alle Arbeitsdateien (Code, Zwischenbilder, Ton-Spuren, Python- oder Node-Umgebungen) gehören nach ${dir}/${WORK_FOLDER}/.
- Arbeite selbstständig, bis das MP4 fertig ist. Fehlt ein Werkzeug (z. B. Node oder ffmpeg), sag kurz, was du installierst.
- Piko läuft auf ${process.platform === 'win32' ? 'Windows (PowerShell, Pfade mit \\)' : process.platform === 'darwin' ? 'macOS' : 'Linux'}.

Antworte am Ende kurz mit dem Pfad des Videos und was du gebaut hast.`
  if (extras.blender) text += '\n\n' + blenderRules(p, dir, `${dir}/${WORK_FOLDER}`, extras.blender)
  if (extras.hyperframes) text += '\n\n' + hyperframesRules(extras.hyperframes, p)
  if (extras.stock.length) {
    text += `\n\nZusätzliches Material: Piko hat zu den Szenen passende Stock-Clips und -Fotos (Pexels, Pixabay) geladen, nach Szenen sortiert in ${dir}/${STOCK_FOLDER}/ (Quellen in ${STOCK_FOLDER}/Quellen.md):`
    for (const item of extras.stock) text += `\n  • Szene ${item.scene}: ${dir}/${item.file}`
    text += '\nDer Stil bleibt das Wichtigste: Nutze das Material nur, wo es dem Stil dient – z. B. als Hintergrund, im Bildschirm oder Bilderrahmen einer Szene, ' +
      'als kurze Einblendung zu einem Fakt oder im Look des Stils nachbearbeitet. Was den Look bricht, lässt du weg; ein Video ganz ohne Stock-Material ist in Ordnung.'
  }
  return text
}

/** What the author is to write about: the user's idea, or the earlier parts to continue or to differ from. */
function brief(part: TikTokPart, p: TikTokProject, folder: AgentFolder): string {
  if (part.kind === 'fresh' && part.idea) {
    return `Was passieren soll (ausgewählte Video-Idee): ${part.idea}\nDas Video soll für sich allein verständlich sein.`
  }
  const earlier = p.parts.filter((x) => x.number < part.number && x.stage === 'done')
  switch (part.kind ?? 'own') {
    case 'own': return `Was passieren soll (Vorgabe des Nutzers): ${part.idea}`
    case 'sequel': {
      const prev = earlier[earlier.length - 1]
      if (!prev) return 'Was passieren soll: Denk dir selbst einen starken Einstieg aus, der zum Thema passt.'
      return `Was passieren soll: eine Fortsetzung von Part ${prev.number}. Knüpf an dessen Geschichte, Figuren und Welt an ` +
        `und führ sie weiter – mit einer neuen Wendung, ohne Part ${prev.number} zu wiederholen. ` +
        `Wer Part ${prev.number} nicht kennt, soll trotzdem mitkommen.\n\nSkript von Part ${prev.number}:\n\n${readScript(prev, folder).trim()}`
    }
    default: {
      const titles = earlier.map((x) => `- Part ${x.number}: ${parseScript(readScript(x, folder)).title}`)
      return 'Was passieren soll: Denk dir selbst einen neuen, eigenständigen Part aus, der zum Thema des Accounts passt ' +
        'und für sich allein funktioniert – mit einem Kern aus zwei bis drei konkreten Fakten, nicht bloß einem Bildgag.' +
        (titles.length ? ' Nimm ein anderes Thema als die bisherigen Parts:\n' + titles.join('\n') : '')
    }
  }
}

/** The script from the answer: without a code fence or a sentence before the title. */
function cleaned(answer: string): string {
  let text = answer.trim().replace(/^```[a-z]*\n/, '').replace(/\n```$/, '')
  if (!text.startsWith('# ')) { const i = text.indexOf('\n# '); if (i >= 0) text = text.slice(i + 1) }
  return text.trim() + '\n'
}

const ANTI_STORY = '\n\nWeg vom Durchschnitt: Lade zuerst mit use_skill den Skill „antialgorithm“ und arbeite danach. Nenn dir für Hook, ' +
  'Wendung und Bilder jeweils die naheliegendste Idee, die fast jedes Video nehmen würde, und geh bewusst davon weg – ' +
  'mit einem Grund aus diesem Projekt, nicht bloß um anders zu sein. Was passieren soll, bleibt der Kern. Ungewöhnlich ' +
  'wird der Winkel oder der Fakt, nie auf Kosten von Wortzahl und Informationsgehalt. Deine Überlegungen gehören nicht ins Skript.'
const ANTI_BEGINNINGS = '\n\nWeg vom Durchschnitt: Lade zuerst mit use_skill den Skill „antialgorithm“. Nenn dir die drei Ideen, die fast ' +
  'jeder Account zu diesem Thema nehmen würde, und schlag andere vor – mit einem Grund aus diesem Projekt. ' +
  'Ungewöhnlich wird der Fakt oder der Winkel, der Wissenskern bleibt so dicht wie gefordert.'

/** Turns "antialgorithm" on or off in the author's skills for this run. */
async function withAntialgorithm(author: Agent, on: boolean, folderId: string, signal: AbortSignal): Promise<boolean> {
  let id: string | null = null
  if (on) {
    setStep(folderId, 'Lädt den Skill antialgorithm')
    id = await antialgorithm(signal)
    setStep(folderId, null)
  }
  const skills = author.skills.filter((s) => s !== ANTIALGORITHM_ID)
  if (id) skills.push(id)
  agents.patch(author.id, { skills })
  return !!id
}

// MARK: Beginnings

const ideaTitle = (idea: string): string => idea.split(/\s+[–—-]\s+/, 1)[0].toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Suggests three ideas for the next video. The previous set stays available until a full replacement arrives. */
export function suggestBeginnings(leadId: string): void {
  const { lead, folder } = leadFolder(leadId)
  if (runs.has(folder.id)) return
  const project = projectFor(folder)
  const last = project.parts.at(-1)
  if (last && last.stage !== 'done') throw new Error('Das aktuelle Video ist noch nicht fertig.')
  beginningsProblems.delete(folder.id)
  launch(folder, async (signal) => {
    const author = helper('story', project, folder)
    const covered = project.parts.map((part) => {
      const title = parseScript(readScript(part, folder)).title
      return [...new Set([title, part.idea].filter(Boolean))].join(' – ')
    }).filter(Boolean)
    let task = beginningsTask(project, covered) + lessons(folder)
    if (await withAntialgorithm(author, project.antialgorithm, folder.id, signal)) task += ANTI_BEGINNINGS
    const excluded = [...project.beginnings, ...covered].map(ideaTitle)
    for (let attempt = 0; attempt < 2; attempt++) {
      const seen = new Set(excluded)
      const found = parseBeginnings(await assign(task, author, lead, signal, true)).filter((idea) => {
        const key = ideaTitle(idea)
        if (!key || seen.has(key)) return false
        seen.add(key)
        return true
      })
      if (found.length === 3) {
        updateProject(folder, (p) => { p.beginnings = found })
        return
      }
      task += '\n\nDer vorige Versuch enthielt keine drei neuen Ideen. Antworte mit genau drei verschiedenen nummerierten Vorschlägen im verlangten Format.'
    }
    throw new Error('Piko konnte keine drei unterschiedlichen neuen Ideen liefern. Versuch es noch einmal.')
  }, (message) => { beginningsProblems.set(folder.id, message) })
}

// MARK: Steps

function updateLast(folder: AgentFolder, change: (part: TikTokPart) => void): void {
  updateProject(folder, (p) => { const last = p.parts[p.parts.length - 1]; if (last) change(last) })
}

/** "Ich gebe den Anfang vor" (or a chosen beginning): part 1 from the idea, straight to the author. */
export function startFirstPart(leadId: string, idea: string): void {
  const { folder } = leadFolder(leadId)
  if (runs.has(folder.id)) return
  if (projectFor(folder).parts.length) throw new Error('Das erste Video wurde bereits gestartet.')
  updateProject(folder, (p) => { p.parts = [{ number: 1, idea, kind: 'own', stage: 'writing' }]; p.beginnings = [] })
  beginningsProblems.delete(folder.id)
  runStep(leadId)
}

/** The next part: a sequel, a new one Piko thinks of, or the user's own idea. Returns its number. */
export function startNextPart(leadId: string, kind: PartKind, idea: string): number | null {
  const { folder } = leadFolder(leadId)
  if (runs.has(folder.id)) return null
  const p = projectFor(folder)
  const last = p.parts[p.parts.length - 1]
  if (last && last.stage !== 'done') return null
  const number = Math.max(0, ...p.parts.map((x) => x.number)) + 1
  const chosen = idea.trim()
  if (kind === 'fresh' && !p.beginnings.includes(chosen)) throw new Error('Wähl zuerst eine von Pikos Video-Ideen aus.')
  p.parts.push({ number, idea: kind === 'sequel' ? '' : chosen, kind, stage: 'writing' })
  p.beginnings = []
  beginningsProblems.delete(folder.id)
  saveProject(p, folder)
  runStep(leadId)
  return number
}

/** OK for the script or the recording: on to the next step. */
export function approve(leadId: string): void {
  const { folder } = leadFolder(leadId)
  updateLast(folder, (part) => {
    if (part.stage === 'script') part.stage = 'recording'
    else if (part.stage === 'voice') part.stage = 'building'
    part.feedback = null
  })
  runStep(leadId)
}

/** The script or the recording again, with the user's change request. */
export function revise(leadId: string, feedback: string): void {
  const { folder } = leadFolder(leadId)
  updateLast(folder, (part) => {
    if (part.stage === 'script') part.stage = 'writing'
    else if (part.stage === 'voice') part.stage = 'recording'
    part.feedback = feedback
  })
  runStep(leadId)
}

export function retry(leadId: string): void { runStep(leadId, false) }
export function continueStep(leadId: string): void { runStep(leadId, true) }

// MARK: Feedback on finished videos
// The points the user writes next to a finished video land in the folder's knowledge (Wissen/Video-Feedback.md, shown
// under "Dateien & Wissen"), and every helper gets them with its next task, so later parts learn from them.

const feedbackPath = (folder: AgentFolder): string => join(folderRoot(folder), ...FEEDBACK_FILE.split('/'))
const FEEDBACK_HEAD = '# Feedback zu den Videos\n\nWas der Nutzer an fertigen Videos verbessert haben möchte. Piko gibt diese Punkte Autor und Animator bei jedem neuen Part mit. Du kannst hier Punkte ändern oder löschen.\n'

function keepFeedback(folder: AgentFolder, part: TikTokPart, points: string[]): void {
  const clean = points.map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean)
  if (!clean.length) return
  const file = feedbackPath(folder)
  mkdirSync(dirname(file), { recursive: true })
  const before = existsSync(file) ? readFileSync(file, 'utf8').trimEnd() + '\n' : FEEDBACK_HEAD
  const title = parseScript(readScript(part, folder)).title
  const date = new Date().toLocaleDateString('de-DE')
  writeFileSync(file, `${before}\n## Part ${part.number}${title ? ` · ${title}` : ''} (${date})\n${clean.map((x) => `- ${x}`).join('\n')}\n`)
}

/** The user's earlier feedback, for the helpers' tasks; the newest part wins when it gets long. */
function lessons(folder: AgentFolder): string {
  let text = ''
  try { text = readFileSync(feedbackPath(folder), 'utf8') } catch { return '' }
  const body = text.replace(/^# .*\n(?:\n?[^#\n].*\n)*/m, '').trim()
  if (!body.includes('- ')) return ''
  const cut = body.length > 4000 ? '…\n' + body.slice(-4000) : body
  return `\n\nFeedback des Nutzers zu früheren Videos dieser Serie (aus ${FEEDBACK_FILE}) – beachte es, soweit es deine Aufgabe betrifft; was sich widerspricht, gilt in der neueren Fassung:\n${cut}`
}

export function feedbackInfo(folder: AgentFolder): { path: string; points: number } {
  const path = feedbackPath(folder)
  let points = 0
  try { points = readFileSync(path, 'utf8').split('\n').filter((l) => l.startsWith('- ')).length } catch { /* none yet */ }
  return { path, points }
}

export function finishPart(leadId: string, number: number, points: string[]): void {
  const { folder } = leadFolder(leadId)
  const part = projectFor(folder).parts.find((x) => x.number === number)
  if (!part) throw new Error(`Part ${number} gibt es nicht.`)
  keepFeedback(folder, part, points)
  updateProject(folder, (p) => { const x = p.parts.find((y) => y.number === number); if (x) x.finished = true })
}

/** Only the newest part can be built again: the pipeline always works on the last one. */
export function improveVideo(leadId: string, points: string[]): void {
  const { folder } = leadFolder(leadId)
  if (runs.has(folder.id)) throw new Error('Piko arbeitet gerade schon an diesem Projekt.')
  const last = projectFor(folder).parts.at(-1)
  const clean = points.map((x) => x.trim()).filter(Boolean)
  if (!last || last.stage !== 'done') throw new Error('Nur das neueste fertige Video kann neu gebaut werden.')
  if (!clean.length) throw new Error('Schreib zuerst auf, was besser werden soll.')
  keepFeedback(folder, last, clean)
  updateLast(folder, (x) => { x.stage = 'building'; x.feedback = clean.map((t) => `- ${t}`).join('\n'); x.finished = false })
  runStep(leadId)
}

export async function deletePart(folder: AgentFolder, number: number): Promise<void> {
  if (runs.has(folder.id)) throw new Error('Piko arbeitet gerade an diesem Projekt – erst abbrechen oder warten.')
  const part = projectFor(folder).parts.find((x) => x.number === number)
  if (!part) return
  const dir = partDir(part, folder)
  if (existsSync(dir)) await shell.trashItem(dir)
  updateProject(folder, (p) => { p.parts = p.parts.filter((x) => x.number !== number) })
}

/** Read only the tail of a local render log. Omit untrusted free-form text from the UI. */
function frameProgress(path: string): string {
  let fd: number | undefined
  try {
    if (!lstatSync(path).isFile()) return ''
    fd = openSync(path, 'r')
    const length = fstatSync(fd).size
    const tail = Buffer.alloc(Math.min(length, 4096))
    readSync(fd, tail, 0, tail.length, length - tail.length)
    const line = tail.toString().split(/\r?\n/).reverse().find(s => s.startsWith('@hf-progress ') && s.endsWith('}'))
    if (!line) return ''
    const { code, done, total } = JSON.parse(line.slice('@hf-progress '.length))
    if (code !== 'capture' || !Number.isSafeInteger(done) || !Number.isSafeInteger(total) || total < 1 || done < 0 || done > total) return ''
    return ` · Bild ${done} von ${total}`
  } catch { return '' }
  finally { if (fd !== undefined) closeSync(fd) }
}

function runStep(leadId: string, resume = false): void {
  const { lead, folder } = leadFolder(leadId)
  if (runs.has(folder.id)) return
  updateLast(folder, (part) => { part.problem = null })
  const project = projectFor(folder)
  const stage = project.parts.at(-1)?.stage
  const timed = stage === 'writing' || stage === 'recording' || stage === 'building' ? stage : null
  if (timed) estimates.set(folder.id, estimateFor(timed, project)); else estimates.delete(folder.id)
  const started = Date.now()
  launch(folder, async (signal) => {
    await step(lead, folder, signal, resume)
    // Only whole runs count: a resumed one is missing its beginning.
    if (timed && !resume) rememberDuration(timed, (Date.now() - started) / 1000, project)
  }, (message) => updateLast(folder, (part) => { part.problem = message }))
}

async function step(lead: Agent, folder: AgentFolder, signal: AbortSignal, resume = false): Promise<void> {
  const project = projectFor(folder)
  const part = project.parts[project.parts.length - 1]
  if (!part || !isWork(part)) return
  mkdirSync(partDir(part, folder), { recursive: true })

  if (part.stage === 'writing') {
    // A complete, native script needs no model round trip or rewriting.
    if (!resume && !part.feedback && hasManuscript(part) && hasScenePlan(parseScript(part.idea))) {
      writeFileSync(scriptPath(part, folder), part.idea.trim())
      updateLast(folder, (x) => { x.stage = 'script'; x.feedback = null })
      return
    }
    const author = helper('story', project, folder)
    const anti = await withAntialgorithm(author, project.antialgorithm, folder.id, signal)
    const previous = readScript(part, folder)
    const task = resume ? 'weiter' : (part.feedback ? revisionTask(previous, part.feedback) : storyTask(part, project, brief(part, project, folder))) + (anti ? ANTI_STORY : '') + lessons(folder)
    let script = cleaned(await assign(task, author, lead, signal, true))
    if (!parseScript(script).scenes.length) throw new Error('Der Autor hat kein Skript mit Szenen geliefert. Versuch es noch einmal.')
    // Too long for the chosen length: one round of shortening before the user sees it; too short: one round of adding.
    const limit = characterLimit(project), chars = spokenCharacters(parseScript(script))
    if (!hasManuscript(part) && !part.feedback && chars > limit) {
      setStep(folder.id, 'Kürzt das Skript auf die gewählte Länge')
      const shorter = cleaned(await assign(shortenTask(script, chars, limit, project), author, lead, signal, true))
      if (parseScript(shorter).scenes.length) script = shorter
    } else if (!hasManuscript(part) && !part.feedback && chars < characterFloor(project)) {
      setStep(folder.id, 'Verlängert das Skript auf die gewählte Länge')
      const longer = cleaned(await assign(lengthenTask(script, `${chars} Zeichen Sprechtext, nötig sind mindestens ${characterFloor(project)}`, project), author, lead, signal, true))
      if (parseScript(longer).scenes.length) script = longer
    }
    if (!hasScenePlan(parseScript(script))) {
      setStep(folder.id, 'Vervollständigt den Bildplan')
      script = cleaned(await assign(`Vervollständige die fehlenden Angaben im folgenden Skript. Behalte vorhandenen Sprechertext und die Reihenfolge der Szenen bei. ${SCENE_PLAN}\n\n${script}`, author, lead, signal, true))
      if (!hasScenePlan(parseScript(script))) throw new Error('Das Skript braucht für jede Szene Bild, Bewegung, Einblendung und Sprechertext.')
    }
    setStep(folder.id, null)
    writeFileSync(scriptPath(part, folder), script)
    updateLast(folder, (x) => { x.stage = 'script'; x.feedback = null })
    return
  }

  if (part.stage === 'recording') {
    const currentScript = readScript(part, folder)
    const approved = parseScript(currentScript)
    let takeScript = currentScript
    if (part.feedback?.trim()) {
      const author = helper('story', project, folder)
      setStep(folder.id, 'Passt den Sprechertext an dein Feedback an')
      takeScript = cleaned(await assign(`Überarbeite nur die Sprecherzeilen im Skript nach diesem Wunsch: ${part.feedback}
Behalte alle Szenenüberschriften, Bilder, Bewegungen und Einblendungen wortgetreu bei. Gib das vollständige Skript zurück.\n\n${currentScript}`,
      author, lead, signal, true))
      if (!sameScenePlan(approved, parseScript(takeScript))) throw new Error('Bei der Überarbeitung wurde der freigegebene Bildplan verändert. Versuch es noch einmal.')
    }
    await recordScenes(part, project, parseScript(takeScript), folder, signal)
    if (takeScript !== currentScript) writeFileSync(scriptPath(part, folder), takeScript)
    // Only expand generated drafts below the lower bound.
    const target = targetSeconds(project)
    const recorded = await recordedSeconds(part, folder)
    if (!hasManuscript(part) && !part.feedback && recorded > 0 && recorded < target * 0.9) {
      const author = helper('story', projectFor(folder), folder)
      setStep(folder.id, 'Verlängert das Skript, die Stimme ist zu kurz')
      const current = readScript(part, folder)
      const longer = cleaned(await assign(lengthenTask(current, `die Aufnahme dauert nur ${recorded.toFixed(1)} s`, project), author, lead, signal, true))
      setStep(folder.id, null)
      const extended = parseScript(longer)
      if (extended.scenes.length && extended.scenes.every((scene) => scene.narration) && spokenCharacters(extended) > spokenCharacters(approved)) {
        if (sameScenePlan(approved, extended)) {
          await recordScenes(part, project, extended, folder, signal)
          writeFileSync(scriptPath(part, folder), longer)
        } else if (hasScenePlan(extended)) {
          writeFileSync(scriptPath(part, folder), longer)
          updateLast(folder, (x) => {
            x.stage = 'script'; x.feedback = null
            x.problem = 'Die Aufnahme war zu kurz. Piko hat das Skript verlängert und den Bildplan angepasst. Bitte prüfe die Änderungen vor der Aufnahme.'
          })
          return
        }
      }
    }
    const actual = recorded < target * 0.9 ? await recordedSeconds(part, folder) : recorded
    updateLast(folder, (x) => {
      x.stage = 'voice'
      x.feedback = null
      x.problem = actual > 0 && (actual > maxSeconds(project) + 0.5 || actual < minSeconds(project) - 0.5)
        ? `Aufnahme ${actual.toFixed(1)} s · Ziel ${lengthTextOf(project)}. Du kannst den Text vor dem Rendern über Feedback anpassen.` : null
    })
    return
  }

  if (part.stage === 'building') {
    const animator = helper('video', project, folder)
    const before = video(part, folder)
    const beforeDate = before ? mtime(before) : 0
    const script = parseScript(readScript(part, folder))
    const audioFiles = recordings(part, folder)
    const recs: { path: string; name: string; seconds: number }[] = []
    for (const f of audioFiles) recs.push({ path: f, name: f.split(/[/\\]/).pop() ?? f, seconds: (await duration(f)) ?? 0 })
    if (recs.length !== script.scenes.length || !recs.length || recs.some((r) => !r.seconds)) {
      throw new Error('Für jede Skriptszene wird eine lesbare Sprecheraufnahme benötigt.')
    }
    // 3D with Blender: the program must be there before the animator starts.
    let blender: string | null = null
    if (project.renderer === 'blender') {
      blender = blenderPath()
      if (!blender) throw new Error(BLENDER_MISSING)
    }
    // The style's skill, fetched by Piko so the animator always builds with it.
    let skillFolder: string | null = null
    if (project.styleKind === 'preset' && findStyle(project.stylePreset)) {
      setStep(folder.id, 'Lädt den Stil-Skill von GitHub')
      skillFolder = await fetchStyleSkill(project.stylePreset, folder, signal)
      setStep(folder.id, null)
    }
    // HyperFrames' free skills: caption styles, the TikTok safe zone and the check before rendering; the tool kit for own styles.
    setStep(folder.id, 'Lädt die HyperFrames-Werkzeuge')
    const hyperframes = await fetchHyperframesSkills(folder, signal)
    setStep(folder.id, null)
    const extras: Extras = { subtitles: existsSync(join(partDir(part, folder), 'Untertitel.json')), stock: [], hyperframes, blender }
    if (!resume) {
      // The timing of every word, measured on the recordings, so the subtitles sit exactly on the voice.
      setStep(folder.id, 'Misst den Takt für die Untertitel')
      try { extras.subtitles = !!await writeSubtitles(script, audioFiles, partDir(part, folder), signal) }
      catch (e) { if (signal.aborted) throw new Cancelled(); extras.subtitles = false }
      // Extra material from the stock libraries, only when the user wants it and a key is there.
      if (project.stockMedia && hasStockKey() && !part.feedback) {
        setStep(folder.id, 'Sucht passende Stock-Clips und -Fotos')
        try { extras.stock = await fetchStock(script, project, partDir(part, folder), signal) }
        catch (e) { if (signal.aborted) throw new Cancelled() }
      }
      setStep(folder.id, null)
    }
    // Commands of the coding agent are asked in its chat (not unattended), like on the Mac.
    const workDir = join(partDir(part, folder), WORK_FOLDER)
    const since = Date.now()
    const milestones = [
      ['Bild-Projekt', 'Zeichnet die Szenen'],
      ['Bild-Check.log', 'Prüft die Bildkomposition'],
      ['Bild-Render.log', 'Rendert die Animation'],
      ['Ohne Untertitel.mp4', 'Erstellt die Bildspur'],
      ['Untertitel-Projekt', 'Gestaltet die Untertitel'],
      ['Untertitel-Check.log', 'Prüft die Untertitel'],
      ['Untertitel-Render.log', 'Rendert Bild und Untertitel']
    ]
    setStep(folder.id, 'Animator verarbeitet Bildplan und Aufnahmen')
    const timer = setInterval(() => {
      let newest = since
      let label = ''
      for (const [file, description] of milestones) {
        const timestamp = mtime(join(workDir, file))
        if (timestamp > newest) {
          newest = timestamp
          label = description + (file.endsWith('-Render.log') ? frameProgress(join(workDir, file)) : '')
        }
      }
      if (label && steps.get(folder.id) !== label) setStep(folder.id, label)
    }, 3000)
    let answer: string
    try {
      answer = await assign(resume ? 'weiter' : (part.feedback ? improveTask(part, project, extras) : videoTask(part, project, script, recs, skillFolder, extras) + lessons(folder)), animator, lead, signal, false)
    } finally { clearInterval(timer) }
    tidyVideoFolder(part, folder)
    const made = video(part, folder)
    if (!made || mtime(made) <= beforeDate) throw new Error(`Es liegt noch kein fertiges Video im Ordner. Antwort des Animators: ${answer.slice(0, 300)}`)
    const work = join(partDir(part, folder), WORK_FOLDER)
    mkdirSync(work, { recursive: true })
    const effects = join(work, 'Geräusche.wav')
    const withVoice = join(work, 'Video mit Stimme.tmp.mp4')
    setStep(folder.id, 'Setzt die freigegebenen Sprecheraufnahmen ins Video')
    try {
      await muxNarration(made, recs, existsSync(effects) ? effects : null, withVoice, signal)
      if (signal.aborted) throw new Cancelled()
      renameSync(withVoice, made)
    } finally { rmSync(withVoice, { force: true }) }
    await addMusic(made, part, project, folder, signal)
    updateLast(folder, (x) => { x.stage = 'done'; x.feedback = null; x.finished = false })
  }
}

/** Background music under the finished video (part N takes track N); the version without stays in Arbeitsdateien/. */
async function addMusic(made: string, part: TikTokPart, project: TikTokProject, folder: AgentFolder, signal: AbortSignal): Promise<void> {
  const tracks = project.musicTracks.map((t) => join(folderRoot(folder), ...t.split('/'))).filter((t) => existsSync(t))
  if (!tracks.length) return
  const track = tracks[(part.number - 1) % tracks.length]
  const work = join(partDir(part, folder), WORK_FOLDER)
  mkdirSync(work, { recursive: true })
  const plain = join(work, 'Video ohne Musik.mp4')
  setStep(folder.id, 'Mischt die Hintergrundmusik unter')
  const mixed = join(work, 'Video mit Musik.tmp.mp4')
  try {
    rmSync(plain, { force: true })
    cpSync(made, plain)
    await mixMusic(plain, track, project.musicVolume, mixed, signal)
    renameSync(mixed, made)
  } catch (e) {
    // Without music is better than no video: the animator's file stays as it was.
    rmSync(mixed, { force: true })
    if (signal.aborted) throw new Cancelled()
    console.warn('Hintergrundmusik:', e)
  } finally { setStep(folder.id, null) }
}

/** Saves the first-part choice and Regie's briefing. */
export function saveFirstPart(leadId: string, first: NonNullable<TikTokProject['firstPart']>): void {
  const { lead, folder } = leadFolder(leadId)
  const p = updateProject(folder, (x) => { x.firstPart = first })
  agents.patch(lead.id, { systemPrompt: leadPrompt(p) })
}

export const pipelineHelpers = { helper, roleName }
