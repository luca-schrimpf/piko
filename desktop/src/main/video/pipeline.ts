import { app } from 'electron'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import extract from 'extract-zip'
import { newAgent, type Agent, type AgentFolder } from '@shared/models'
import {
  type PartFiles, type PartKind, type PipelineState, type Script, type TikTokPart, type TikTokProject,
  ANTIALGORITHM_ID, ANTIALGORITHM_REPO, STYLE_SOURCES, TIKTOK_REFERENCES, WORK_FOLDER, findLocalVoice, findStyle, formatLabel,
  formatSeconds, isWork, lengthText as lengthTextOf, maxSeconds, parseBeginnings, parseScript, partFolderName, projectSummary, providerOf,
  spokenCharacters, styleText, voiceText
} from '@shared/api/video'
import { agents } from '../db'
import { broadcast } from '../ipc'
import { runPrompt } from '../runtime/service'
import { folderRoot, mtime } from './paths'
import { duration } from './ffmpeg'
import { freeColor, helperSetup, languageOf, leadFolder, leadPrompt, nextSort, projectFor, randomFace, saveProject, storyModelFor, updateProject, videoModelFor } from './tiktok'

// TikTokPipeline.swift: one part of a TikTok project. Regie hands the work to three helpers in the project folder and
// stops for the user's OK in between: Autor (script) → Sprecher (voice, one file per scene) → Animator (video in code).
// Everything lands in the project folder under Parts/Part NN/.

interface Run { controller: AbortController; startedAt: string }
const runs = new Map<string, Run>()
const steps = new Map<string, string>()
const beginningsProblems = new Map<string, string>()

const changed = (folderId: string): void => broadcast('video.tiktok.changed', { folderId })
const setStep = (folderId: string, text: string | null): void => { if (text) steps.set(folderId, text); else steps.delete(folderId); changed(folderId) }

export function pipelineState(folderId: string): PipelineState {
  const r = runs.get(folderId)
  return { running: !!r, startedAt: r?.startedAt ?? null, beginningsProblem: beginningsProblems.get(folderId) ?? null, step: steps.get(folderId) ?? null }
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

type Role = 'story' | 'voice' | 'video'
const ROLE_NAME: Record<Role, string> = { story: 'Autor', voice: 'Sprecher', video: 'Animator' }
const ROLE_TEXT: Record<Role, string> = {
  story: 'Schreibt die Skripte des TikTok-Projekts',
  voice: 'Spricht die Skripte des TikTok-Projekts ein',
  video: 'Baut die Videos des TikTok-Projekts im Code'
}
export const roleName = (r: Role): string => ROLE_NAME[r]

function briefing(role: Role, project: TikTokProject, folder: AgentFolder): string {
  if (role === 'story') {
    return `Du bist der Autor des TikTok-Projekts „${project.name}“. Du schreibst die Skripte der Serie: jedes Video als Szenen, ` +
      'mit allem, was im Bild passiert, und dem Sprechertext für Pikos KI-Stimme. Regie gibt dir die Aufträge.\n\n' + projectSummary(project)
  }
  if (role === 'voice') {
    return `Du bist der Sprecher des TikTok-Projekts „${project.name}“. Du nimmst die Sprechertexte der Skripte mit make_voiceover ` +
      `und Pikos Stimme ${voiceText(project)} auf, eine Datei pro Szene. Den Text übernimmst du Wort für Wort, mit den ` +
      'Regieanweisungen in eckigen Klammern; du änderst nichts daran.'
  }
  return `Du bist der Animator des TikTok-Projekts „${project.name}“. ${helperSetup(project, folder, 'video').note}\n\n` + projectSummary(project)
}

/** The helper for a role: the one made before (brought up to date with the settings), else a new one. */
function helper(role: Role, project: TikTokProject, folder: AgentFolder): Agent {
  const model = role === 'video' ? videoModelFor(project) : storyModelFor(project)
  const known = project.helpers[role] ? agents.get(project.helpers[role]) : null
  const base = known ?? newAgent({ name: ROLE_NAME[role], role: ROLE_TEXT[role], colorHex: freeColor(), modelID: model, sortIndex: nextSort(), face: randomFace(), folderId: folder.id })
  const patch: Partial<Agent> = { modelID: model, systemPrompt: briefing(role, project, folder) }
  if (role === 'story') patch.webSearch = providerOf(model) === 'claudeCode'
  if (role === 'voice') { patch.allowVoiceovers = true; if (project.voice) patch.voiceID = `local:${project.voice}` }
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
const targetSeconds = (p: TikTokProject): number => maxSeconds(p)
const ceilingSeconds = (p: TikTokProject): number => Math.round(targetSeconds(p) * 1.3)
const characterLimit = (p: TikTokProject): number => Math.floor(ceilingSeconds(p) * CHARS_PER_SECOND)
const characterFloor = (p: TikTokProject): number => Math.floor(targetSeconds(p) * CHARS_PER_SECOND * 0.95)

function wordBudget(p: TikTokProject): string {
  const wps = wordsPerSecond(languageOf(p).code)
  const low = Math.round(targetSeconds(p) * wps), high = Math.round(ceilingSeconds(p) * wps)
  return `Ziel: ${low} bis ${high} gesprochene Wörter insgesamt (ohne Klammern) – weniger ist zu kurz, dann bleibt das Video stumm. Höchstens zwei Pausen-Anweisungen pro 30 Sekunden; füll die Zeit mit Inhalt, nicht mit Pausen.`
}

const KNOWLEDGE_RULES = '- Wissen zuerst: Der Sprechtext ist das Rückgrat. Hook mit einer konkreten, überraschenden Behauptung, dann zwei bis drei ' +
  'aufeinander aufbauende Fakten (eine Zahl, das Warum oder Wie, ein Beispiel) und am Ende ein Twist oder Aha. Jeder Satz ' +
  'bringt neue Information, keine Füll- oder Mitmach-Sätze. Prüf die Fakten (Websuche, wenn du sie hast) und schreib die ' +
  'Quellen ganz unten als „Quellen:“-Zeile, sie wird nicht vorgelesen. Bei Comedy oder Storytime gilt das sinngemäß für die Handlung.\n' +
  '- Bild: höchstens zwei, drei Sätze pro Szene; es zeigt, was gerade gesagt wird, Zahlen und Schlüsselwörter als Texteinblendung.'

function beginningsTask(p: TikTokProject): string {
  return `Schlag drei verschiedene Anfänge für Part 1 der Serie „${p.name}“ vor.

- Thema des Accounts: ${p.topic}
- Sprache der Videos: ${languageOf(p).language}; deine Vorschläge schreibst du auf Deutsch.
- Stil: ${styleText(p)}; Länge ${lengthTextOf(p)}.
- Jeder Anfang ist eine eigene Idee für das erste Video, mit einem Hook, bei dem niemand weiterwischt. Die drei sollen sich deutlich unterscheiden.
- Jede Idee hat einen Kern aus zwei bis drei konkreten Fakten oder Handlungsschritten (eine Zahl, eine Ursache, ein Beispiel), die zusammen ${formatSeconds(targetSeconds(p))} Sprechtext füllen – nicht bloß einen Bildgag oder einen Mitmach-Trick. Nenn die Fakten in der Beschreibung.

Antworte nur mit drei Zeilen in genau diesem Format, ohne Einleitung:
1. <kurzer Titel> – <ein bis drei Sätze: Hook, die zwei bis drei Fakten, die Pointe>
2. …
3. …`
}


function storyTask(part: TikTokPart, p: TikTokProject, brief: string): string {
  const lang = languageOf(p)
  const length = `mindestens ${formatSeconds(targetSeconds(p))} gesprochen, höchstens etwa ${formatSeconds(ceilingSeconds(p))} (lieber etwas länger als zu kurz, aber höchstens ca. 30 % über der Zielzeit)`
  return `Schreib das komplette Skript für Part ${part.number} der Serie „${p.name}“.

${brief}

Rahmen:
- Thema des Accounts: ${p.topic}
- Sprache: ${lang.language} (${lang.country}) – Sprechertext komplett in dieser Sprache.
- Länge: ${length}. Pikos Stimme spricht etwa ${CHARS_PER_SECOND} Zeichen pro Sekunde, Pausen kommen dazu. Der Sprechtext aller Szenen zusammen (ohne die eckigen Klammern) hat deshalb mindestens ${characterFloor(p)} und höchstens ${characterLimit(p)} Zeichen. ${wordBudget(p)} Teil das in etwa eine Szene pro fünf bis sieben Sekunden.
${KNOWLEDGE_RULES}
- Stil: ${styleText(p)}; Format ${formatLabel(p.format)}.
- Die ersten zwei Sekunden sind der Hook: ein Satz, bei dem niemand weiterwischt.

Sprechertext für Pikos KI-Stimme:
- So schreiben, wie es gesprochen wird: Zahlen und Abkürzungen ausgeschrieben, keine Markdown-Zeichen, keine Emojis.
- Gefühle und Pausen als Regieanweisungen in eckigen Klammern direkt vor den Satz, für den sie gelten: [lacht], [kichert], [flüstert], [seufzt], [aufgeregt], [traurig], [ironisch], [nachdenklich], [ernst], [staunend]; Pausen als [kurze Pause], [Pause], [lange Pause] oder [Pause 2s]. Die Stimme spielt sie, liest sie aber nicht vor.
- Ton und Anweisungen passen zum Thema und zum Stil: Bei Wissen und Fakten ruhig, klar und neugierig wie ein guter Lehrer, kaum Lachen, Pausen vor überraschenden Fakten; bei Comedy oder Storytime lebendig, mit Lachen und Timing; bei Mystery und Grusel leise, mit Flüstern und langen Pausen. Sparsam: etwa eine Anweisung alle zwei, drei Sätze, dort, wo sie wirkt.

Bild: Beschreib knapp, was zu sehen ist – Figuren, Ort, Bewegung, Texteinblendungen –, so dass ein Animator es ohne Rückfrage bauen kann; das Bild dient dem gesagten Fakt. Der Untertitel ist später genau der Sprechertext ohne die Klammern.

Antworte nur mit dem Skript in genau diesem Format, ohne Einleitung und ohne Codeblock:

# Part ${part.number}: <Titel>

Sprechstil: <ein Satz, wie die Stimme klingen soll, z. B. „ruhig und klar wie ein Lehrer, neugierig“>
Gesamtlänge: ca. <Sekunden> s

## Szene 1: <kurzer Name> (ca. <Sekunden> s)
Bild: <was im Bild passiert>
Sprecher: <gesprochener Text mit Regieanweisungen>

## Szene 2: …`
}

function lengthenTask(script: string, have: string, p: TikTokProject): string {
  return `Das Skript ist zu kurz: ${have}. Das Video soll mindestens ${formatSeconds(targetSeconds(p))} dauern, darf bis etwa ${formatSeconds(ceilingSeconds(p))} gehen. ${wordBudget(p)} ` +
    'Verlängere mit echtem Inhalt – einem weiteren Fakt, einer Zahl, dem Warum oder einem Beispiel –, nicht mit Pausen, ' +
    'Wiederholungen oder Füllsätzen. Hook und Pointe bleiben. Antworte wieder nur mit dem kompletten Skript im selben Format.\n\n' + script
}

function shortenTask(script: string, characters: number, limit: number, p: TikTokProject): string {
  return `Das Skript ist zu lang: ${characters} Zeichen Sprechtext, erlaubt sind höchstens ${limit} ` +
    `(das Video darf höchstens etwa ${formatSeconds(ceilingSeconds(p))} dauern). Kürz den Sprechtext, ` +
    'ohne Hook und Pointe zu verlieren; passe die Bilder und Szenenlängen an. Antworte wieder nur mit dem kompletten Skript im selben Format.\n\n' + script
}

const revisionTask = (previous: string, feedback: string): string =>
  `Überarbeite das Skript nach diesem Wunsch des Nutzers: ${feedback}\n\nHalte dich an dieselben Regeln wie beim ersten Mal und antworte wieder nur mit dem kompletten Skript im selben Format.\n\nBisheriges Skript:\n\n${previous}`

function voiceTask(part: TikTokPart, p: TikTokProject, script: Script): string {
  const voice = findLocalVoice(p.voice)
  const folderText = `gemeinsam/Parts/${partFolderName(part)}/Stimme`
  let text = `Nimm den Sprechertext von Part ${part.number} auf. Ruf make_voiceover einmal auf, mit:
- engine: local
- voice: ${voice?.voice.name ?? ''}
- language: ${languageOf(p).code}
- style: ${script.voiceStyle || `passend zum Thema ${p.topic}, natürlich erzählt`}
- emotional: true
- folder: ${folderText}
- segments: genau diese Abschnitte, Text Wort für Wort samt Regieanweisungen:`
  for (const scene of script.scenes) text += `\n  • name „Szene ${scene.number}“: ${scene.narration}`
  if (part.feedback) text += `\n\nDer Nutzer wünscht sich diesmal: ${part.feedback}. Pass dafür style an; den Text änderst du nicht.`
  return text + '\n\nAntworte danach kurz mit den Dateien und ihren Längen.'
}

function videoTask(part: TikTokPart, p: TikTokProject, recs: { name: string; seconds: number }[], skillFolder: string | null): string {
  const size = p.format === '9:16' ? '1080×1920' : '1920×1080'
  const dir = `Parts/${partFolderName(part)}`
  let text = `Bau Part ${part.number} als fertiges Video.

- Skript: ${dir}/Skript.md – jede Szene mit Bild und Sprechertext. Setz das Bild genau so um, wie es dort steht.
- Sprecheraufnahmen, eine pro Szene, in ${dir}/Stimme/:`
  for (const r of recs) text += `\n  • ${r.name} – ${r.seconds.toFixed(2)} s`
  text += '\n\nStil:\n'
  const style = p.styleKind === 'preset' ? findStyle(p.stylePreset) : undefined
  if (style && skillFolder) {
    text += `- Pflicht: Der Skill für den Stil „${style.name}“ liegt schon in ${skillFolder}/ (aus ${STYLE_SOURCES[style.source].url}). ` +
      `Such dort den passenden Skill (${style.skill}), lies zuerst seine SKILL.md samt den Dateien, auf die sie verweist, ` +
      'und bau das Video mit seinen Werkzeugen und Vorgaben. Nicht ohne den Skill bauen.\n' +
      '- Wo der Skill etwas anderes sagt als die Regeln unten (Untertitel, Länge, Stimme, Format), gelten die Regeln unten.\n\n'
  } else if (p.styleKind === 'custom') {
    text += `- Eigener Stil „${p.customStyleName}“: ${p.customStyleNotes}. Die Referenzbilder liegen in ${TIKTOK_REFERENCES}/ – triff ihren Look so genau wie möglich.\n\n`
  }
  text += `Regeln:
- Jede Szene dauert genau so lange wie ihre Aufnahme; die Aufnahmen hintereinander ergeben die Tonspur.
- Wenn dein Stil Untertitel hat: genau der gesprochene Text ohne die Regieanweisungen in eckigen Klammern, Wort für Wort im Takt der Aufnahme (Zeitpunkte aus der Aufnahme bestimmen, z. B. mit whisper; wenn das nicht geht, nach Silben verteilen).
- Format ${formatLabel(p.format)}, ${size}, 30 fps, H.264 mit AAC-Ton.
- Fertige Datei: ${dir}/Video/${partFolderName(part)}.mp4. In Video/ liegt nur dieses MP4; alle Arbeitsdateien (Code, Zwischenbilder, Ton-Spuren, Python- oder Node-Umgebungen) gehören nach ${dir}/${WORK_FOLDER}/.
- Arbeite selbstständig, bis das MP4 fertig ist. Fehlt ein Werkzeug (z. B. Node oder ffmpeg), sag kurz, was du installierst.
- Piko läuft auf ${process.platform === 'win32' ? 'Windows (PowerShell, Pfade mit \\)' : process.platform === 'darwin' ? 'macOS' : 'Linux'}.

Antworte am Ende kurz mit dem Pfad des Videos und was du gebaut hast.`
  return text
}

/** What the author is to write about: the user's idea, or the earlier parts to continue or to differ from. */
function brief(part: TikTokPart, p: TikTokProject, folder: AgentFolder): string {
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
const ANTI_BEGINNINGS = '\n\nWeg vom Durchschnitt: Lade zuerst mit use_skill den Skill „antialgorithm“. Nenn dir die drei Anfänge, die fast ' +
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

/** „Piko macht den Anfang“: the author suggests three beginnings for part 1; the user picks one. */
export function suggestBeginnings(leadId: string): void {
  const { lead, folder } = leadFolder(leadId)
  if (runs.has(folder.id)) return
  beginningsProblems.delete(folder.id)
  launch(folder, async (signal) => {
    const project = updateProject(folder, (p) => { p.beginnings = [] })
    const author = helper('story', project, folder)
    let task = beginningsTask(project)
    if (await withAntialgorithm(author, project.antialgorithm, folder.id, signal)) task += ANTI_BEGINNINGS
    const answer = await assign(task, author, lead, signal, true)
    const found = parseBeginnings(answer)
    if (!found.length) throw new Error('Der Autor hat keine Anfänge geliefert. Versuch es noch einmal.')
    updateProject(folder, (p) => { p.beginnings = found.slice(0, 3) })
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
  updateProject(folder, (p) => { p.parts = [{ number: 1, idea, kind: 'own', stage: 'writing' }]; p.beginnings = [] })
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
  p.parts.push({ number, idea: kind === 'own' ? idea : '', kind, stage: 'writing' })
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

export function retry(leadId: string): void { runStep(leadId) }

function runStep(leadId: string): void {
  const { lead, folder } = leadFolder(leadId)
  if (runs.has(folder.id)) return
  updateLast(folder, (part) => { part.problem = null })
  launch(folder, (signal) => step(lead, folder, signal), (message) => updateLast(folder, (part) => { part.problem = message }))
}

async function step(lead: Agent, folder: AgentFolder, signal: AbortSignal): Promise<void> {
  const project = projectFor(folder)
  const part = project.parts[project.parts.length - 1]
  if (!part || !isWork(part)) return
  mkdirSync(partDir(part, folder), { recursive: true })

  if (part.stage === 'writing') {
    const author = helper('story', project, folder)
    const anti = await withAntialgorithm(author, project.antialgorithm, folder.id, signal)
    const previous = readScript(part, folder)
    let task = part.feedback ? revisionTask(previous, part.feedback) : storyTask(part, project, brief(part, project, folder))
    if (anti) task += ANTI_STORY
    let script = cleaned(await assign(task, author, lead, signal, true))
    if (!parseScript(script).scenes.length) throw new Error('Der Autor hat kein Skript mit Szenen geliefert. Versuch es noch einmal.')
    // Too long for the chosen length: one round of shortening before the user sees it; too short: one round of adding.
    const limit = characterLimit(project), chars = spokenCharacters(parseScript(script))
    if (chars > limit) {
      setStep(folder.id, 'Kürzt das Skript auf die gewählte Länge')
      const shorter = cleaned(await assign(shortenTask(script, chars, limit, project), author, lead, signal, true))
      if (parseScript(shorter).scenes.length) script = shorter
    } else if (chars < characterFloor(project)) {
      setStep(folder.id, 'Verlängert das Skript auf die gewählte Länge')
      const longer = cleaned(await assign(lengthenTask(script, `${chars} Zeichen Sprechtext, nötig sind mindestens ${characterFloor(project)}`, project), author, lead, signal, true))
      if (parseScript(longer).scenes.length) script = longer
    }
    setStep(folder.id, null)
    writeFileSync(scriptPath(part, folder), script)
    updateLast(folder, (x) => { x.stage = 'script'; x.feedback = null })
    return
  }

  if (part.stage === 'recording') {
    const speaker = helper('voice', project, folder)
    const dir = voiceDir(part, folder)
    rmSync(dir, { recursive: true, force: true })
    const answer = await assign(voiceTask(part, project, parseScript(readScript(part, folder))), speaker, lead, signal, true)
    if (!recordings(part, folder).length) throw new Error(`Es ist keine Aufnahme entstanden. Antwort des Sprechers: ${answer.slice(0, 300)}`)
    // The voice must fill the chosen length; clearly short → more content and one new take.
    const target = targetSeconds(project)
    const recorded = await recordedSeconds(part, folder)
    if (!part.feedback && recorded > 0 && recorded < target * 0.9) {
      const author = helper('story', projectFor(folder), folder)
      setStep(folder.id, 'Verlängert das Skript, die Stimme ist zu kurz')
      const current = readScript(part, folder)
      const longer = cleaned(await assign(lengthenTask(current, `die Aufnahme dauert nur ${recorded.toFixed(1)} s`, project), author, lead, signal, true))
      setStep(folder.id, null)
      if (parseScript(longer).scenes.length && spokenCharacters(parseScript(longer)) > spokenCharacters(parseScript(current))) {
        writeFileSync(scriptPath(part, folder), longer)
        rmSync(dir, { recursive: true, force: true })
        const retake = await assign(voiceTask(part, project, parseScript(longer)), speaker, lead, signal, true)
        if (!recordings(part, folder).length) throw new Error(`Es ist keine Aufnahme entstanden. Antwort des Sprechers: ${retake.slice(0, 300)}`)
      }
    }
    updateLast(folder, (x) => { x.stage = 'voice'; x.feedback = null })
    return
  }

  if (part.stage === 'building') {
    const animator = helper('video', project, folder)
    const before = video(part, folder)
    const beforeDate = before ? mtime(before) : 0
    const recs: { name: string; seconds: number }[] = []
    for (const f of recordings(part, folder)) recs.push({ name: f.split(/[/\\]/).pop() ?? f, seconds: (await duration(f)) ?? 0 })
    // The style's skill, fetched by Piko so the animator always builds with it.
    let skillFolder: string | null = null
    if (project.styleKind === 'preset' && findStyle(project.stylePreset)) {
      setStep(folder.id, 'Lädt den Stil-Skill von GitHub')
      skillFolder = await fetchStyleSkill(project.stylePreset, folder, signal)
      setStep(folder.id, null)
    }
    // Commands of the coding agent are asked in its chat (not unattended), like on the Mac.
    const answer = await assign(videoTask(part, project, recs, skillFolder), animator, lead, signal, false)
    tidyVideoFolder(part, folder)
    const made = video(part, folder)
    if (!made || mtime(made) <= beforeDate) throw new Error(`Es liegt noch kein fertiges Video im Ordner. Antwort des Animators: ${answer.slice(0, 300)}`)
    updateLast(folder, (x) => { x.stage = 'done' })
  }
}

/** Saves the first-part choice and Regie's briefing. */
export function saveFirstPart(leadId: string, first: NonNullable<TikTokProject['firstPart']>): void {
  const { lead, folder } = leadFolder(leadId)
  const p = updateProject(folder, (x) => { x.firstPart = first })
  agents.patch(lead.id, { systemPrompt: leadPrompt(p) })
}

export const pipelineHelpers = { helper, roleName }
