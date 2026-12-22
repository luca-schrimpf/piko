import { existsSync, writeFileSync } from 'node:fs'
import { shell } from 'electron'
import {
  MIN_FACTS, VIDEO_TYPES, isPublished, isWorkStage, openBlockers, openWarnings, planScript, plannedPauses, researchMarkdown, settingsProblem, siteOf, speakerKey, speakersOf, usedFacts, voiceOf, voicesOf,
  type BuildPreview, type NewVideo, type ScenePlan, type ShortVideo, type UploadText, type VideoDetail, type VideoEntry, type VideoRun, type VideoStage
} from '@shared/api/shortsVideo'
import { profileText, type Platform, type ShortsProfile } from '@shared/api/shorts'
import { projectOf } from '@shared/api/shortsVideo'
import { spoken, spokenCharacters, type TikTokProject } from '@shared/api/video'
import { elevenVoiceOf } from '@shared/api/voice'
import { newAgent, type Agent, type AgentFolder } from '@shared/models'
import { agents } from '../db'
import { duration } from '../video/ffmpeg'
import { folderRoot } from '../video/paths'
import { Cancelled, buildVideo, finishedVideo, recordScenes, recordedSeconds, recordings, workDir } from '../video/production'
import { writeSubtitles } from '../video/subtitles'
import { freeColor, nextSort, randomFace } from '../video/tiktok'
import { ELEVEN_MISSING, elevenAccess } from '../voice/service'
import { modelById, supportsVoiceReference, voiceByStored } from '../voice/library'
import { projectVoiceReference } from '../voice/reference'
import { captionVideo, timeEvents, timingOf } from './captions'
import { checkIdea, checkLength, checkOwn, checkResearch, checkRights, checkScript, mentionsKyutai, mergeFindings, needsElevenCredit, reviewVideo, writeReport } from './check'
import { research } from './research'
import { fixText, lengthChange, revisePlan, writeHooks, writePlan, writeUpload, type Brief } from './script'
import { planDeviations } from './scriptImport'
import { taskModel } from './models'
import { previewOf } from './preview'
import { placeStyle } from './styles'
import { changed, leadOf, profileOf, shortsFolder } from './store'
import { createVideo, knownCast, learn, learned, listVideos, loadPlan, loadVideo, needPlan, patchVideo, planKey, recent, rememberCast, savePlan, summaryLine, takeKey, videoPath, workOf, writeHistory } from './videos'

// The way of one video from the idea to the upload package. Video.json says where it stands, so a restart loses nothing:
// a work stage without a run waits for "Weitermachen". Each step leaves the next stage behind; the loop goes on until it
// is the user's turn. Several videos of a channel may be on their way, but only one is built at a time.

interface Run extends VideoRun { controller: AbortController }
const runs = new Map<string, Run>()
const keyOf = (folderId: string, id: string): string => `${folderId}/${id}`

function setRun(folderId: string, id: string, change: Partial<VideoRun>): void {
  const r = runs.get(keyOf(folderId, id))
  if (r) { Object.assign(r, change); changed(folderId) }
}

/** One at a time per name; the others wait in order. */
const tails = new Map<string, Promise<void>>()
async function inLine<T>(name: string, signal: AbortSignal, onWait: (waiting: boolean) => void, work: () => Promise<T>): Promise<T> {
  const before = tails.get(name)
  let release = (): void => {}
  const mine = new Promise<void>((done) => { release = done })
  const tail = (before ?? Promise.resolve()).then(() => mine)
  tails.set(name, tail)
  try {
    if (before) {
      onWait(true)
      await Promise.race([before, new Promise<void>((_, stop) => signal.addEventListener('abort', () => stop(new Cancelled()), { once: true }))])
      onWait(false)
    }
    if (signal.aborted) throw new Cancelled()
    return await work()
  } finally {
    release()
    void tail.then(() => { if (tails.get(name) === tail) tails.delete(name) })
  }
}

// MARK: Steps

interface Step { folder: AgentFolder; profile: ShortsProfile; v: ShortVideo; signal: AbortSignal; resume: boolean; report: (step: string | null) => void }

/** The video a story goes on from; gone or without a script: this one stands alone. */
function before(folder: AgentFolder, v: ShortVideo): Brief['before'] {
  if (!v.follows) return null
  try {
    const old = loadVideo(folder, v.follows), plan = loadPlan(folder, v.follows)
    return plan && { title: old.title, sentence: plan.summary.sentence, ending: plan.summary.ending, text: plan.scenes.map((x) => spoken(x.text)).join(' ') }
  } catch { return null }
}
/** What this video must not repeat. The one it continues may be close. */
const others = (folder: AgentFolder, v: ShortVideo): ShortVideo[] => recent(folder, v.id).filter((x) => x.id !== v.follows)
const briefOf = (s: Step, v = s.v): Brief =>
  ({ profile: s.profile, video: v, history: others(s.folder, v).map(summaryLine).join('\n'), learned: learned(s.folder), before: before(s.folder, v), signal: s.signal })
/** "Nur fertiges Video": goes on by itself as long as nothing is open. Warnings always wait for the user. */
const passes = (v: ShortVideo): boolean => v.settings.approvals === 'final' && !openBlockers(v).length && !openWarnings(v).length

async function researching(s: Step): Promise<void> {
  const found = await research(briefOf(s), s.report)
  const v = patchVideo(s.folder, s.v.id, (x) => {
    x.research = found
    // Without facts there is nothing to open with; the user changes the idea. Their own script is theirs to judge later.
    x.findings = mergeFindings(x.findings, ['idea'], x.idea.manuscript ? [] : checkResearch(x))
    x.stage = x.idea.manuscript ? 'writing' : openBlockers(x).length ? 'hook' : 'hooks'
  })
  writeFileSync(videoPath(s.folder, v.id, 'Quellen.md'), researchMarkdown(v.title, found))
}

async function hooks(s: Step): Promise<void> {
  const { hooks: list, best, raw } = await writeHooks(briefOf(s))
  const found = checkIdea(raw, s.profile)
  patchVideo(s.folder, s.v.id, (v) => {
    Object.assign(v, { hooks: list, hookBest: best, hook: null, findings: mergeFindings(v.findings, ['idea'], found), stage: 'hook' })
    if (passes(v)) { v.hook = best; v.stage = 'writing' }
  })
}

/** Script check with what can be measured and what a model judges. */
async function inspect(s: Step, v: ShortVideo, plan: ScenePlan): Promise<Pick<ShortVideo, 'findings' | 'arc' | 'checked' | 'summary'>> {
  s.report('Prüft das Skript gegen die Regeln')
  const r = await checkScript(s.profile, v, plan, others(s.folder, v), s.signal)
  return {
    findings: mergeFindings(v.findings, ['script'], [...checkOwn(s.profile, v), ...checkLength(s.profile, v, plan), ...r.findings]),
    arc: r.arc, checked: planKey(plan), summary: plan.summary
  }
}

async function writing(s: Step): Promise<void> {
  const own = !!s.v.idea.manuscript, before = loadPlan(s.folder, s.v.id)
  let plan = s.v.feedback && before ? await revisePlan(briefOf(s), before, s.v.feedback, own) : await writePlan(briefOf(s))
  const tooLong = own ? '' : lengthChange(briefOf(s), plan)
  if (tooLong) { s.report('Passt die Länge an'); plan = await revisePlan(briefOf(s), plan, tooLong) }
  // After a wish the plan is meant to differ from the script.
  const compare = own && !s.v.feedback ? planDeviations(s.v.idea.manuscript, plan, s.signal) : Promise.resolve([])
  let [first, off] = await Promise.all([inspect(s, s.v, plan), compare])
  if (off?.length) {
    // The user's directions win over the writer's taste: one more round, then what is left is said openly.
    s.report('Stellt deine Vorgaben wieder her')
    try {
      const next = await revisePlan(briefOf(s), plan, `Der Plan weicht vom Skript des Nutzers ab. Setz an diesen Stellen genau seine Vorgabe um:\n${off.join('\n')}`, true)
      const [again, rest] = await Promise.all([inspect(s, s.v, next), planDeviations(s.v.idea.manuscript, next, s.signal)])
      if (rest && rest.length < off.length) { plan = next; first = again; off = rest }
    } catch (e) { if (s.signal.aborted) throw e /* the first plan stays, with its note */ }
  }
  let result = first, corrected = s.v.corrected.script
  const fixes = result.findings.filter((f) => f.at === 'script' && f.level !== 'hint' && f.fix && !['V2', 'T1', 'F2'].includes(f.rule))
  // One round of its own; after a wish of the user their word stands.
  if (fixes.length && !corrected && !own && !s.v.feedback) {
    s.report('Behebt, was der Prüfer gefunden hat')
    corrected = true
    plan = await revisePlan(briefOf(s), plan, fixText(fixes))
    result = await inspect(s, s.v, plan)
  }
  savePlan(s.folder, s.v.id, plan)
  patchVideo(s.folder, s.v.id, (v) => {
    Object.assign(v, result, { stage: 'script', feedback: null, note: off === null ? 'Piko konnte den Plan nicht mit deinem Skript vergleichen. Bitte lies Bild und Ton selbst gegen.' : off.length ? `Hier weicht der Plan von deinem Skript ab. ${off.join(' ')}` : null, title: v.idea.title || plan.title, corrected: { ...v.corrected, script: corrected } })
    if (passes(v) && !v.note) v.stage = 'recording'
  })
}

async function recording(s: Step): Promise<void> {
  const { folder } = s, id = s.v.id
  const plan = needPlan(folder, id)
  let v = s.v
  // The user changed the text or the voice since the last check: look again before anything is recorded.
  const result = planKey(plan) === v.checked ? null : await inspect(s, v, plan)
  v = patchVideo(folder, id, (x) => { if (result) Object.assign(x, result); x.findings = mergeFindings(x.findings, ['rights'], checkRights(s.profile, x)) })
  if (openBlockers(v).length || openWarnings(v).length) { patchVideo(folder, id, { stage: 'script', note: 'Der Prüfer hat noch etwas gefunden.' }); return }

  const work = workOf(folder, v), project = projectOf(s.profile, v.settings), script = planScript(plan)
  const takes = plan.scenes.map((x) => takeKey(x, v)), files = recordings(work)
  const keep = takes.map((t) => files[v.takes.indexOf(t)] ?? null)
  if (keep.some((k) => !k) || files.length !== takes.length) {
    await inLine('voice', s.signal, (waiting) => setRun(folder.id, id, { waiting }), () => recordScenes(work, project, script, s.signal, s.report, keep, plan.scenes.map((x) => voiceOf(v.settings, x.speaker))))
  }
  patchVideo(folder, id, { takes })
  s.report('Misst die Wörter')
  await writeSubtitles(script, recordings(work), workDir(work), s.signal)
  timeEvents(plan, timingOf(work))
  savePlan(folder, id, plan)
  const seconds = await recordedSeconds(work)
  const speaking = seconds - plan.scenes.reduce((n, x) => n + plannedPauses(x.text), 0)
  v = patchVideo(folder, id, { seconds, pace: speaking > 3 ? spokenCharacters(script) / speaking : v.pace })

  const off = v.idea.manuscript || v.corrected.length ? '' : lengthChange(briefOf(s, v), plan, seconds)
  if (off) {
    s.report('Die Aufnahme passt nicht zur Länge, das Skript wird angepasst')
    const next = await revisePlan(briefOf(s, v), plan, off)
    const checked = await inspect(s, v, next)
    savePlan(folder, id, next)
    patchVideo(folder, id, (x) => {
      Object.assign(x, checked, { stage: 'script', corrected: { ...x.corrected, length: true }, note: `Die Aufnahme dauerte ${seconds.toFixed(0)} Sekunden. Piko hat das Skript an die Länge angepasst, bitte sieh es noch einmal durch.` })
      if (passes(x)) Object.assign(x, { stage: 'recording', note: null })
    })
    return
  }
  patchVideo(folder, id, (x) => {
    const rest = x.findings.filter((f) => f.at === 'script' && f.rule !== 'T1' && !/Sekunden, geplant waren/.test(f.text))
    x.findings = mergeFindings(x.findings, ['script'], [...rest, ...checkLength(s.profile, x, plan, seconds)])
    x.stage = 'voice'
    if (passes(x)) x.stage = 'building'
  })
}

/** The channel's animator: a coding agent that works in the channel's folder. */
function animatorOf(folder: AgentFolder, p: ShortsProfile, project: TikTokProject): Agent {
  const model = taskModel('build', project)
  const known = agents.list().find((a) => a.folderId === folder.id && a.name === 'Animator')
  const base = known ?? newAgent({ name: 'Animator', role: 'Baut die Videos dieses Kanals im Code', colorHex: freeColor(), modelID: model, sortIndex: nextSort(), face: randomFace(), folderId: folder.id })
  return agents.put({ ...base, modelID: model, projectPath: folderRoot(folder), browserTesting: false, allowWrites: true, systemPrompt: `Du bist der Animator des Kanals „${p.name}“. Du baust kurze Hochkant-Videos vollständig im Code.

${profileText(p)}

- Du arbeitest selbstständig, bis das fertige MP4 im genannten Ordner liegt.
- Alles zeichnest du selbst im Code. Keine fremden Figuren, Marken, Bilder, Musik oder Geräusche aus dem Netz.
${p.figures.some((f) => f.images.length) ? '- Sieh dir vor dem Bauen und vor jeder Änderung die Referenzbilder der Figuren an. Übernimm Gesicht, Körperform, Farben und Kleidung, zeichne die Figur neu im Bildstil des Kanals und setz die Bilder nicht selbst ins Video. Einzige Ausnahme: Steht beim Aussehen einer Figur, dass ihr Bild die Gesichtstextur ist, legst du genau dieses Bild auf ihren Kopf.\n' : ''}- Du änderst nur Dateien im Ordner des Videos, an dem du gerade arbeitest.` })
}

const ANIMATION = `Zusätzlich für diesen Kanal:
- Untertitel legt Piko selbst über das fertige Bild. Halte dafür den Streifen von 56 bis 66 % der Höhe frei von Gesichtern, Händen, Text und wichtigen Gegenständen.
- Die Zeiten der Ereignisse im Bildplan sind gemessen und zählen ab Videostart. Bewegung, Einblendung und Geräusch setzen genau dort ein.
- Jede Szene bewegt sich beim Einstieg, beim Schlüsselwort und am Ende. Spiel Blick, Brauen, Hände und Haltung aus. Wechsle zwischen Raum, Gesicht, Gegenstand und Gedankenbild.
- Die ersten vier Sekunden erzählen den Auslöser auch ohne Ton.
- Zahlen und Gegenstände, von denen gesprochen wird, sind genau so oft und so groß im Bild, dass man sie am Handy abzählen und lesen kann.
- Geräusche haben eine sichtbare Ursache. Kein Rauschen als Atem oder Lachen.`
const ANIMATION_FACTS = '\n- Zahlen, Beschriftungen, Karten und Größenverhältnisse nur so, wie sie im Bildplan stehen. Erfinde keine dazu.'

async function building(s: Step): Promise<void> {
  const { folder, v } = s, work = workOf(folder, v)
  const lead = agents.get(leadOf(folder.id) ?? '')
  if (!lead) throw new Error('Die Regie dieses Kanals fehlt.')
  await inLine(`build:${folder.id}`, s.signal, (waiting) => setRun(folder.id, v.id, { waiting }), async () => {
    const plan = needPlan(folder, v.id), project = projectOf(s.profile, v.settings), known = learned(folder)
    placeStyle(folder, v.settings.styleId)
    await buildVideo({
      work, project, script: planScript(plan), animator: animatorOf(folder, s.profile, project), lead, signal: s.signal, report: s.report,
      resume: s.resume && v.asked, chat: `${v.title} · ${v.id.slice(-4)}`,
      feedback: v.feedback && v.built ? `${v.feedback}\n(Untertitel legt Piko danach selbst über das Bild. Zeichne keine und halte den Streifen von 56 bis 66 % der Höhe frei.)` : null,
      notes: `\n\n${ANIMATION}${s.profile.type === 'facts' ? ANIMATION_FACTS : ''}${v.built ? '\n- In Arbeitsdateien/ liegt schon eine frühere Fassung. Nutz sie weiter und pass an, was sich an Bildplan und Zeiten geändert hat.' : ''}${known ? `\n\n${known}` : ''}`,
      onAsk: () => patchVideo(folder, v.id, { asked: true })
    })
    // From here on a stop doesn't send the animator back to work.
    patchVideo(folder, v.id, { built: true, captioned: false, asked: false, feedback: null, stage: 'checking' })
  })
}

async function checking(s: Step): Promise<void> {
  const { folder, v } = s, work = workOf(folder, v), plan = needPlan(folder, v.id)
  if (v.settings.captions && !v.captioned) {
    s.report('Setzt die Untertitel')
    await captionVideo(work, plan, s.profile, s.signal)
    patchVideo(folder, v.id, { captioned: true })
  }
  s.report('Vergleicht Bild und Ton mit dem Plan')
  try {
    const r = await reviewVideo(work, s.profile, v, plan, s.signal)
    patchVideo(folder, v.id, (x) => {
      Object.assign(x, { findings: mergeFindings(x.findings, ['video'], r.findings), seconds: r.seconds, stage: 'review' })
      if (r.repair && !x.corrected.video) Object.assign(x, { corrected: { ...x.corrected, video: true }, feedback: r.repair, stage: 'building', note: null })
    })
  } catch (e) {
    if (s.signal.aborted) throw e
    // Without the checker the user looks alone, and knows it.
    const text = `Der Prüfer konnte das Video nicht ansehen: ${e instanceof Error ? e.message : String(e)}`
    patchVideo(folder, v.id, (x) => {
      x.findings = mergeFindings(x.findings, ['video'], [{ id: 'video-pruefer', at: 'video', rule: '', level: 'warning', text, fix: 'Sieh dir das Video besonders genau an', confirmed: false }])
      x.stage = 'review'
    })
  }
}

async function packing(s: Step): Promise<void> {
  const { folder, v } = s, plan = needPlan(folder, v.id)
  const { texts, kids, kidsReason, mismatch } = await writeUpload(briefOf(s), plan)
  const credits = ['Animiert mit KI-Unterstützung', mentionsKyutai(v) ? 'Stimme: Kyutai' : '', needsElevenCredit(v) ? 'Stimme: elevenlabs.io' : ''].filter(Boolean).join(' · ')
  const sources = [...new Map(usedFacts(v.research, plan).map((f) => f.sources.find((x) => x.read) ?? f.sources[0]).map((x) => [x.url, x])).values()]
  for (const [platform, t] of Object.entries(texts)) {
    const proof = sources.length ? (platform === 'youtube' ? `Quellen:\n${sources.map((x) => `${x.title || siteOf(x)}: ${x.url}`).join('\n')}` : `Quellen: ${[...new Set(sources.map(siteOf))].join(', ')}`) : ''
    t.description = [t.description, proof, credits].filter(Boolean).join('\n\n')
  }
  const next = patchVideo(folder, v.id, (x) => {
    x.upload = { texts, kids, kidsReason, aiLabel: true }
    x.findings = mergeFindings(x.findings, ['upload'], mismatch ? [{ id: 'upload-V7', at: 'upload', rule: 'V7', level: 'warning', text: mismatch, fix: 'Ändere den Titel', confirmed: false }] : [])
    x.stage = 'ready'
  })
  writeHistory(folder)
  writeReport(folder, s.profile, next, plan)
}

const STEP: Partial<Record<VideoStage, (s: Step) => Promise<void>>> = { researching, hooks, writing, recording, building, checking, packing }

/** Works on a video until it is the user's turn. */
function drive(folder: AgentFolder, id: string, resume = false): void {
  const key = keyOf(folder.id, id)
  if (runs.has(key)) throw new Error('Piko arbeitet schon an diesem Video.')
  const run: Run = { controller: new AbortController(), startedAt: new Date().toISOString(), step: null, waiting: false }
  runs.set(key, run)
  const { signal } = run.controller
  void (async () => {
    try {
      patchVideo(folder, id, { problem: null })
      for (let first = true; ; first = false) {
        const v = loadVideo(folder, id), step = STEP[v.stage]
        if (!step) break
        setRun(folder.id, id, { startedAt: new Date().toISOString(), step: null, waiting: false })
        await step({ folder, profile: profileOf(folder), v, signal, resume: resume && first, report: (text) => setRun(folder.id, id, { step: text }) })
        if (signal.aborted) throw new Cancelled()
      }
    } catch (e) {
      const message = signal.aborted || e instanceof Cancelled ? null : e instanceof Error ? e.message : String(e)
      if (message) console.error('[shorts]', e)
      try { patchVideo(folder, id, { problem: message }) } catch { /* deleted meanwhile */ }
    } finally {
      runs.delete(key)
      changed(folder.id)
    }
  })()
}

// MARK: What the user does

/** The video, with a guard: nothing changes under a running step. */
function idle(folderId: string, id: string, ...stages: VideoStage[]): { folder: AgentFolder; v: ShortVideo } {
  const folder = shortsFolder(folderId)
  if (runs.has(keyOf(folderId, id))) throw new Error('Piko arbeitet gerade an diesem Video.')
  const v = loadVideo(folder, id)
  if (stages.length && !stages.includes(v.stage)) throw new Error('Das geht in diesem Schritt nicht mehr.')
  return { folder, v }
}
const did = (v: ShortVideo, what: string): void => { if (!v.own.includes(what)) v.own.push(what) }

/** The voice is there and, for a model that copies a sample, confirmed by the user. */
function requireVoice(folder: AgentFolder, { voice, voiceDescription, language }: Pick<NewVideo['settings'], 'voice' | 'voiceDescription' | 'language'>): void {
  if (elevenVoiceOf(voice)) {
    if (!elevenAccess()) throw new Error(ELEVEN_MISSING)
    return
  }
  const choice = voiceByStored(voice), model = choice && modelById(choice.model)
  if (!model) throw new Error('Die Stimme dieses Kanals fehlt. Wähl sie unter „Profil“ neu.')
  if (supportsVoiceReference(model) && !projectVoiceReference(folderRoot(folder), voice, language.split('-')[0], voiceDescription)) {
    throw new Error('Hör dir die Stimme einmal an und bestätige sie. Danach klingt sie in jedem Video gleich.')
  }
}

const usable = (folder: AgentFolder, voice: Parameters<typeof requireVoice>[1]): boolean => { try { requireVoice(folder, voice); return true } catch { return false } }

/** Facts come before words; an own script needs no openings. */
const firstStage = (p: ShortsProfile, idea: ShortVideo['idea']): VideoStage => (p.type === 'facts' ? 'researching' : idea.manuscript ? 'writing' : 'hooks')

export function start(folderId: string, n: NewVideo): string {
  const folder = shortsFolder(folderId), profile = profileOf(folder)
  if (!VIDEO_TYPES.includes(profile.type)) throw new Error('Videos für diese Art von Kanal folgen in einem späteren Schritt.')
  if (!n.idea.title.trim()) throw new Error('Die Idee braucht einen Titel.')
  const problem = settingsProblem(n.settings, profile.goal)
  if (problem) throw new Error(problem)
  const { language } = n.settings
  requireVoice(folder, n.settings)
  for (const c of n.settings.cast) requireVoice(folder, { ...c, language })
  // Figures the channel knows keep their voices.
  const chosen = new Set(n.settings.cast.map((c) => speakerKey(c.speaker)))
  const cast = [...n.settings.cast, ...knownCast(folder, language).filter((c) => !chosen.has(speakerKey(c.speaker)) && usable(folder, { ...c, language }))]
  rememberCast(folder, language, n.settings.cast)
  const v = createVideo(folder, { ...n, settings: { ...n.settings, cast } })
  const first = firstStage(profile, v.idea)
  if (first !== v.stage) patchVideo(folder, v.id, { stage: first })
  drive(folder, v.id)
  return v.id
}

export function setIdea(folderId: string, id: string, idea: ShortVideo['idea']): void {
  const { folder } = idle(folderId, id, 'researching', 'hooks', 'hook', 'writing', 'script')
  if (!idea.title.trim()) throw new Error('Die Idee braucht einen Titel.')
  patchVideo(folder, id, (v) => {
    Object.assign(v, { idea, title: idea.title.trim(), hooks: [], hook: null, research: null, stage: firstStage(profileOf(folder), idea), findings: [], feedback: null, corrected: { ...v.corrected, script: false } })
    did(v, 'Idee überarbeitet')
  })
  drive(folder, id)
}
export function moreHooks(folderId: string, id: string): void {
  const { folder, v } = idle(folderId, id, 'hook')
  patchVideo(folder, id, { stage: profileOf(folder).type === 'facts' && (v.research?.facts.length ?? 0) < MIN_FACTS ? 'researching' : 'hooks' })
  drive(folder, id)
}
export function chooseHook(folderId: string, id: string, index: number): void {
  const { folder, v } = idle(folderId, id, 'hook')
  if (!v.hooks[index]) throw new Error('Diesen Einstieg gibt es nicht mehr.')
  const open = openBlockers(v)[0]
  if (open) throw new Error(open.text)
  patchVideo(folder, id, (x) => { x.hook = index; x.stage = 'writing'; did(x, 'Einstieg ausgewählt') })
  drive(folder, id)
}

const AFTER: Partial<Record<VideoStage, VideoStage>> = { script: 'recording', voice: 'building', review: 'packing' }
export function approve(folderId: string, id: string): void {
  const { folder, v } = idle(folderId, id, 'script', 'voice', 'review')
  const changedSince = v.stage === 'script' && planKey(needPlan(folder, id)) !== v.checked
  if (!changedSince) {
    const blocker = openBlockers(v)[0]
    if (blocker) throw new Error(`Das hält das Video noch auf: ${blocker.text}`)
    if (openWarnings(v).length) throw new Error('Bestätige zuerst die offenen Warnungen.')
  }
  patchVideo(folder, id, (x) => { x.stage = AFTER[x.stage] ?? x.stage; x.note = null; x.feedback = null })
  drive(folder, id)
}

export function revise(folderId: string, id: string, feedback: string, points: string[] = []): void {
  const { folder, v } = idle(folderId, id, 'script', 'voice', 'review')
  if (!feedback.trim()) throw new Error('Schreib kurz, was anders werden soll.')
  learn(folder, points)
  patchVideo(folder, id, (x) => {
    Object.assign(x, { feedback: feedback.trim(), note: null, stage: v.stage === 'review' ? 'building' : 'writing' })
    did(x, `Regie: ${feedback.trim().replace(/\s+/g, ' ').slice(0, 120)}`)
  })
  drive(folder, id)
}

/** New words for one scene. In the script they wait for the OK, after the recording the scene is spoken again. */
export function setText(folderId: string, id: string, sceneId: string, text: string): void {
  const { folder, v } = idle(folderId, id, 'script', 'voice')
  const plan = needPlan(folder, id), scene = plan.scenes.find((s) => s.id === sceneId)
  if (!scene) throw new Error('Diese Szene gibt es nicht mehr.')
  if (!text.trim()) throw new Error('Die Szene braucht einen Text.')
  if (scene.text === text.trim()) return
  scene.text = text.trim()
  savePlan(folder, id, plan)
  patchVideo(folder, id, (x) => {
    did(x, `Text von Szene ${plan.scenes.indexOf(scene) + 1} geschrieben`)
    // The user's own words are not stretched or cut afterwards.
    x.corrected.length = true
    if (v.stage === 'voice') x.stage = 'recording'
  })
  if (v.stage === 'voice') drive(folder, id)
}
/** Another voice for this video, or for one speaker. In the script it waits for the OK, after the recording every scene is spoken again. */
export function setVoice(folderId: string, id: string, voice: string, voiceDescription: string, speaker = ''): void {
  const { folder, v } = idle(folderId, id, 'script', 'voice')
  const old = speaker ? voiceOf(v.settings, speaker) : v.settings
  if (voice === old.voice && voiceDescription === old.voiceDescription) return
  requireVoice(folder, { voice, voiceDescription, language: v.settings.language })
  const settings = speaker ? { ...v.settings, cast: [...v.settings.cast.filter((c) => speakerKey(c.speaker) !== speakerKey(speaker)), { speaker, voice, voiceDescription }] }
    : { ...v.settings, voice, voiceDescription }
  if (speaker) rememberCast(folder, v.settings.language, [{ speaker, voice, voiceDescription }])
  patchVideo(folder, id, (x) => {
    did(x, 'Stimme gewählt')
    // The measured pace belongs to the old voice.
    Object.assign(x, { settings, pace: null })
    x.findings = mergeFindings(x.findings, ['rights'], checkRights(profileOf(folder), x))
    if (v.stage === 'voice') x.stage = 'recording'
  })
  if (v.stage === 'voice') drive(folder, id)
}
export function retake(folderId: string, id: string, sceneId: string): void {
  const { folder } = idle(folderId, id, 'voice')
  const at = needPlan(folder, id).scenes.findIndex((s) => s.id === sceneId)
  if (at < 0) throw new Error('Diese Szene gibt es nicht mehr.')
  patchVideo(folder, id, (x) => { x.takes[at] = ''; x.corrected.length = true; x.stage = 'recording' })
  drive(folder, id)
}
export function back(folderId: string, id: string, to: 'script' | 'voice'): void {
  const { folder, v } = idle(folderId, id, 'voice', 'building', 'checking', 'review')
  if (v.stage === to) return
  patchVideo(folder, id, { stage: to, note: null, problem: null, feedback: null, asked: false })
}
export function confirmFinding(folderId: string, id: string, findingId: string, on: boolean): void {
  const folder = shortsFolder(folderId)
  patchVideo(folder, id, (v) => { v.findings = v.findings.map((f) => (f.id === findingId && f.level === 'warning' ? { ...f, confirmed: on } : f)) })
  const v = loadVideo(folder, id)
  if (v.stage === 'ready') writeReport(folder, profileOf(folder), v, loadPlan(folder, id))
}
export function recheck(folderId: string, id: string): void {
  const { folder } = idle(folderId, id, 'script')
  const run: Run = { controller: new AbortController(), startedAt: new Date().toISOString(), step: null, waiting: false }
  const key = keyOf(folderId, id), v = loadVideo(folder, id)
  runs.set(key, run)
  changed(folderId)
  inspect({ folder, profile: profileOf(folder), v, signal: run.controller.signal, resume: false, report: (step) => setRun(folderId, id, { step }) }, v, needPlan(folder, id))
    .then((r) => patchVideo(folder, id, { ...r, problem: null }))
    .catch((e: Error) => { if (!run.controller.signal.aborted) patchVideo(folder, id, { problem: e.message }) })
    .finally(() => { runs.delete(key); changed(folderId) })
}
export function resume(folderId: string, id: string, fresh: boolean): void {
  const { folder, v } = idle(folderId, id)
  if (!isWorkStage(v.stage)) return
  if (fresh) patchVideo(folder, id, { asked: false })
  drive(folder, id, !fresh)
}
export const cancel = (folderId: string, id: string): void => { runs.get(keyOf(folderId, id))?.controller.abort() }

export function setUpload(folderId: string, id: string, platform: Platform, text: UploadText): void {
  const { folder } = idle(folderId, id, 'ready')
  if (!text.title.trim()) throw new Error('Der Titel fehlt.')
  patchVideo(folder, id, (v) => { if (v.upload) v.upload.texts[platform] = text })
}
export function setPost(folderId: string, id: string, platform: Platform, url: string | null): void {
  const { folder } = idle(folderId, id, 'ready')
  const link = url?.trim() ?? ''
  if (link && !/^https:\/\/\S+$/.test(link)) throw new Error('Der Link beginnt mit https://')
  patchVideo(folder, id, (v) => {
    if (url === null) delete v.posts[platform]
    else v.posts[platform] = { url: link, at: v.posts[platform]?.at ?? new Date().toISOString() }
  })
}
export async function remove(folderId: string, id: string): Promise<void> {
  const folder = shortsFolder(folderId), v = loadVideo(folder, id)
  if (isPublished(v)) throw new Error('Veröffentlichte Videos bleiben als Nachweis erhalten. Du kannst sie ausblenden.')
  const run = runs.get(keyOf(folderId, id))
  if (run) { run.controller.abort(); throw new Error('Piko hält das Video gerade an. Lösch es danach noch einmal.') }
  const dir = videoPath(folder, id)
  if (existsSync(dir)) await shell.trashItem(dir)
  writeHistory(folder)
  changed(folderId)
}

// MARK: For the window

const runOf = (folderId: string, id: string): VideoRun | null => {
  const r = runs.get(keyOf(folderId, id))
  return r ? { startedAt: r.startedAt, step: r.step, waiting: r.waiting } : null
}
const entry = (folder: AgentFolder, video: ShortVideo): VideoEntry => ({ video, run: runOf(folder.id, video.id), file: finishedVideo(workOf(folder, video)) })
/** The user's turn first, then what runs, then the rest by age. */
const rank = (e: VideoEntry): number => (e.run ? 1 : e.video.stage === 'ready' ? 2 : 0)

export function entries(folderId: string): VideoEntry[] {
  const folder = shortsFolder(folderId)
  return listVideos(folder).map((v) => entry(folder, v)).sort((a, b) => rank(a) - rank(b))
}
/** The live view of the build that is running, or null. */
export async function preview(folderId: string, id: string): Promise<BuildPreview | null> {
  const run = runs.get(keyOf(folderId, id))
  if (!run || run.waiting) return null
  const folder = shortsFolder(folderId), v = loadVideo(folder, id)
  return v.stage === 'building' ? previewOf(workOf(folder, v), Date.parse(run.startedAt)) : null
}
export async function detail(folderId: string, id: string): Promise<VideoDetail> {
  const folder = shortsFolder(folderId), v = loadVideo(folder, id), work = workOf(folder, v)
  const files = await Promise.all(recordings(work).map(async (path) => ({ path, seconds: (await duration(path)) ?? 0 })))
  const plan = loadPlan(folder, id), speakers = plan ? speakersOf(plan) : []
  // Only voices that read without acting, and only those somebody uses.
  const used = speakers.length ? [...new Set(speakers.map((x) => voiceOf(v.settings, x).voice))] : voicesOf({ ...v.settings, cast: [] })
  const flat = used.map(voiceByStored).filter((x) => { const kind = x && modelById(x.model)?.kind; return kind && !['qwen', 'qwenDesign', 'custom'].includes(kind) }).map((x) => x!.name)
  return {
    ...entry(folder, v), plan, files: { recordings: files }, dir: workDir(work),
    crew: agents.list().filter((a) => a.folderId === folderId && a.id !== leadOf(folderId)).map((a) => ({ id: a.id, face: a.face })),
    voiceNote: !flat.length ? ''
      : `${flat.join(' und ')} ${flat.length > 1 ? 'lesen' : 'liest'} ohne Schauspiel. Pausen wirken, Haltungen in Klammern sieht man nur im Bild.`
  }
}
