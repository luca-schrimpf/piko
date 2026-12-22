import { shell } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { newAgent, type Agent, type AgentFolder } from '@shared/models'
import {
  type PartFiles, type PartKind, type PipelineState, type Script, type TikTokPart, type TikTokProject,
  ANTIALGORITHM_ID, WORK_FOLDER, formatLabel, FEEDBACK_FILE, isAbo, formatSeconds, isWork, lengthText as lengthTextOf, minSeconds, maxSeconds,
  typicalSeconds, parseBeginnings, parseScript, partFolderName, projectSummary, spokenCharacters, styleText, characterRules
} from '@shared/api/video'
import { agents, settings } from '../db'
import { broadcast } from '../ipc'
import { folderRoot } from './paths'
import { duration } from './ffmpeg'
import { readableCopy } from './readable'
import { Cancelled, antialgorithm, assign, buildVideo, checkVideo, finishedVideo, recordScenes, recordedSeconds, recordings, type Work } from './production'
import { freeColor, helperSetup, languageOf, leadFolder, leadPrompt, nextSort, projectFor, randomFace, saveProject, storyModelFor, updateProject, videoModelFor } from './tiktok'

// One part of a TikTok project: Autor (script) → local recording (one file per scene) → Animator (video in code).
// Everything lands in the project folder under Parts/Part NN/. How a video is made is in production.ts; here is which
// part is at which stage.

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

// MARK: Files

const workOf = (part: Pick<TikTokPart, 'number'>, folder: AgentFolder): Work =>
  ({ folder, dir: `Parts/${partFolderName(part)}`, label: `Part ${part.number}`, file: partFolderName(part) })
export const partDir = (part: Pick<TikTokPart, 'number'>, folder: AgentFolder): string => join(folderRoot(folder), 'Parts', partFolderName(part))
const scriptPath = (part: TikTokPart, folder: AgentFolder): string => join(partDir(part, folder), 'Skript.md')
const voiceDir = (part: TikTokPart, folder: AgentFolder): string => join(partDir(part, folder), 'Stimme')
const readScript = (part: TikTokPart, folder: AgentFolder): string => { try { return readFileSync(scriptPath(part, folder), 'utf8') } catch { return '' } }

export async function exportCopy(folder: AgentFolder, number: number): Promise<string> {
  const part = projectFor(folder).parts.find(x => x.number === number && x.stage === 'done')
  const original = part && finishedVideo(workOf(part, folder))
  if (!part || !original || isRunning(folder.id)) throw new Error('Warte, bis die Videoproduktion abgeschlossen ist.')
  const dir = partDir(part, folder)
  return readableCopy(dir, original, join(dir, WORK_FOLDER, 'Ohne Untertitel.mp4'), recordings(workOf(part, folder)),
    parseScript(readScript(part, folder)).scenes.map(scene => scene.narration))
}

/** Check on opening a finished detail, never while rendering or for every gallery thumbnail. */
export async function checkExport(folder: AgentFolder, number: number): Promise<{ summary: string; warnings: string[] }> {
  const project = projectFor(folder)
  const part = project.parts.find(item => item.number === number && item.stage === 'done')
  if (!part) throw new Error('Das fertige Video fehlt.')
  const { summary, warnings } = await checkVideo(workOf(part, folder), project)
  return { summary, warnings }
}

export async function partFiles(folder: AgentFolder, number: number): Promise<PartFiles> {
  const part: TikTokPart = { number, idea: '', stage: 'done' }
  const recs = recordings(workOf(part, folder))
  const withSeconds = await Promise.all(recs.map(async (path) => ({ path, seconds: (await duration(path)) ?? 0 })))
  return { script: readScript(part, folder), scriptPath: scriptPath(part, folder), voiceDir: voiceDir(part, folder), partDir: partDir(part, folder), recordings: withSeconds, video: finishedVideo(workOf(part, folder)) }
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
    await recordScenes(workOf(part, folder), project, parseScript(takeScript), signal, (text) => setStep(folder.id, text))
    if (takeScript !== currentScript) writeFileSync(scriptPath(part, folder), takeScript)
    // Only expand generated drafts below the lower bound.
    const target = targetSeconds(project)
    const recorded = await recordedSeconds(workOf(part, folder))
    if (!hasManuscript(part) && !part.feedback && recorded > 0 && recorded < target * 0.9) {
      const author = helper('story', projectFor(folder), folder)
      setStep(folder.id, 'Verlängert das Skript, die Stimme ist zu kurz')
      const current = readScript(part, folder)
      const longer = cleaned(await assign(lengthenTask(current, `die Aufnahme dauert nur ${recorded.toFixed(1)} s`, project), author, lead, signal, true))
      setStep(folder.id, null)
      const extended = parseScript(longer)
      if (extended.scenes.length && extended.scenes.every((scene) => scene.narration) && spokenCharacters(extended) > spokenCharacters(approved)) {
        if (sameScenePlan(approved, extended)) {
          await recordScenes(workOf(part, folder), project, extended, signal, (text) => setStep(folder.id, text))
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
    const actual = recorded < target * 0.9 ? await recordedSeconds(workOf(part, folder)) : recorded
    updateLast(folder, (x) => {
      x.stage = 'voice'
      x.feedback = null
      x.problem = actual > 0 && (actual > maxSeconds(project) + 0.5 || actual < minSeconds(project) - 0.5)
        ? `Aufnahme ${actual.toFixed(1)} s · Ziel ${lengthTextOf(project)}. Du kannst den Text vor dem Rendern über Feedback anpassen.` : null
    })
    return
  }

  if (part.stage === 'building') {
    await buildVideo({
      work: workOf(part, folder), project, script: parseScript(readScript(part, folder)), animator: helper('video', project, folder), lead, signal,
      report: (text) => setStep(folder.id, text), resume, feedback: part.feedback, notes: lessons(folder), track: part.number - 1
    })
    updateLast(folder, (x) => { x.stage = 'done'; x.feedback = null; x.finished = false })
  }
}

/** Saves the first-part choice and Regie's briefing. */
export function saveFirstPart(leadId: string, first: NonNullable<TikTokProject['firstPart']>): void {
  const { lead, folder } = leadFolder(leadId)
  const p = updateProject(folder, (x) => { x.firstPart = first })
  agents.patch(lead.id, { systemPrompt: leadPrompt(p) })
}

export const pipelineHelpers = { helper, roleName }