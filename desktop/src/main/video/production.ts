import { app } from 'electron'
import { closeSync, cpSync, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import extract from 'extract-zip'
import type { Agent, AgentFolder } from '@shared/models'
import {
  type Script, type TikTokProject, ANTIALGORITHM_ID, ANTIALGORITHM_REPO, CAPTION_STYLES, CAPTION_WORDS_FILE, STOCK_FOLDER, STYLE_SOURCES,
  TIKTOK_REFERENCES, WORK_FOLDER, characterRules, findStyle, formatLabel, isOwnVoice
} from '@shared/api/video'
import { runPrompt } from '../runtime/service'
import { elevenVoiceOf } from '@shared/api/voice'
import { convert, elevenTakes, projectVoiceReference, requireLocalVoice, supportsVoiceReference, synthesize } from '../voice/service'
import { folderRoot, mtime } from './paths'
import { detectExportIssues, duration, mixMusic, muxNarration, probe } from './ffmpeg'
import { writeSubtitles } from './subtitles'
import { fetchHyperframesSkills } from './hyperframes'
import { BLENDER_MISSING, blenderImproveRule, blenderPath, blenderRules } from './blender'
import { THREE_MISSING, browserPath, placeKit, threeImproveRule, threeRules } from './three'
import { fetchStock, hasStockKey, type StockItem } from './stock'
import { languageOf } from './tiktok'

// Making one video from a script: record the voice, have the animator build the picture, put sound and picture
// together, check the result. Shared by the TikTok projects (pipeline.ts) and the channels under "Video-Shorts"
// (../shorts). What is being made is a `Work`; how it should look comes from a TikTokProject, which the channels fill
// from their profile. Who keeps track of stages and approvals is not decided here.

export interface Work {
  folder: AgentFolder
  /** The video's own folder relative to the project, with "/": "Parts/Part 03", "Videos/<id>". */
  dir: string
  /** What agents call it: "Part 3". */
  label: string
  /** File name of the finished MP4 without extension. */
  file: string
}
export type Report = (step: string | null) => void

export class Cancelled extends Error { constructor() { super('Abgebrochen.') } }

export const workDir = (w: Work): string => join(folderRoot(w.folder), ...w.dir.split('/'))
const voiceDir = (w: Work): string => join(workDir(w), 'Stimme')
const videoDir = (w: Work): string => join(workDir(w), 'Video')

/** Like runtime.assign in Swift: the task as a message from Regie in the helper's "Regie" chat, run to its answer. */
export async function assign(task: string, to: Agent, lead: Agent, signal: AbortSignal, unattended: boolean, chat = `Aufträge von ${lead.name}`): Promise<string> {
  if (signal.aborted) throw new Cancelled()
  const r = await runPrompt({ agentId: to.id, prompt: task, chatTitle: chat, unattended, signal })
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
export async function antialgorithm(signal: AbortSignal): Promise<string> {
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

export function recordings(w: Work): string[] {
  const dir = voiceDir(w)
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((f) => /\.(m4a|mp3|wav)$/i.test(f)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((f) => join(dir, f))
}

export function finishedVideo(w: Work): string | null {
  const dir = videoDir(w)
  if (!existsSync(dir)) return null
  const files = readdirSync(dir).filter((f) => /\.mp4$/i.test(f)).map((f) => join(dir, f))
  return files.sort((a, b) => mtime(b) - mtime(a))[0] ?? null
}

export async function recordedSeconds(w: Work): Promise<number> {
  let total = 0
  for (const f of recordings(w)) total += (await duration(f)) ?? 0
  return total
}

/** Keeps only finished videos in Video/; everything else the animator left there moves to Arbeitsdateien/. */
function tidyVideoFolder(w: Work): void {
  const dir = videoDir(w)
  if (!existsSync(dir)) return
  const work = join(workDir(w), WORK_FOLDER)
  for (const item of readdirSync(dir)) {
    if (/\.mp4$/i.test(item) || item === '.DS_Store') continue
    mkdirSync(work, { recursive: true })
    const dest = join(work, item)
    rmSync(dest, { recursive: true, force: true })
    try { renameSync(join(dir, item), dest) } catch { /* in use */ }
  }
}

/** Reads the finished file and compares it with format and recordings. */
export async function checkVideo(w: Work, project: TikTokProject): Promise<{ summary: string; warnings: string[]; seconds: number }> {
  const file = finishedVideo(w)
  if (!file) throw new Error('Das fertige Video fehlt.')
  const info = await probe(file)
  if (!info?.hasVideo) throw new Error('Keine lesbare Videospur gefunden.')
  const warnings: string[] = []
  const vertical = project.format === '9:16'
  if (info.width !== (vertical ? 1080 : 1920) || info.height !== (vertical ? 1920 : 1080)) warnings.push('Auflösung weicht vom aktuellen Projektformat ab.')
  const spoken = await recordedSeconds(w)
  if (spoken > info.duration + 0.1) warnings.push('Das Bild endet vor den Aufnahmen.')
  if (spoken && info.duration - spoken > 2) warnings.push('Mehr als zwei Sekunden Nachlauf. Prüfe das Schlussbild.')
  if (!info.hasAudio) warnings.push('Tonspur fehlt.')
  if (info.duration <= 90) {
    try { warnings.push(...await detectExportIssues(file, info.hasAudio)) }
    catch { warnings.push('Bild- und Pegelprüfung nicht verfügbar.') }
  }
  return { summary: `${info.width} × ${info.height} · ${info.duration.toFixed(1).replace('.', ',')} s · ${info.hasAudio ? 'mit Tonspur' : 'ohne Tonspur'}`, warnings, seconds: info.duration }
}

// MARK: Voice

/** One file per scene. `keep` names earlier recordings (by scene index) that stay as they are. */
export async function recordScenes(w: Work, p: TikTokProject, script: Script, signal: AbortSignal, report: Report, keep: (string | null)[] = [],
  /** One voice per scene, when several people speak. Without it the project's voice reads everything. */
  voices: Pick<TikTokProject, 'voice' | 'voiceDescription'>[] = []): Promise<void> {
  const code = languageOf(p).code
  const cast = script.scenes.map((_, i) => {
    const { voice, voiceDescription } = voices[i] ?? p
    if (elevenVoiceOf(voice)) return { voice, voiceDescription, eleven: true, language: code, reference: null }
    const { model } = requireLocalVoice(voice)
    const reference = projectVoiceReference(folderRoot(w.folder), voice, code, voiceDescription)
    if (supportsVoiceReference(model) && !reference) throw new Error('Bestätige die Qwen-Hörprobe in den Einstellungen des Projekts oder Kanals unter „Stimme“.')
    return { voice, voiceDescription, eleven: false, language: model.languages.includes(code) ? code : model.languages[0], reference }
  })
  if (!script.scenes.length || script.scenes.some((scene) => !scene.narration.trim())) {
    throw new Error('Das Skript braucht für jede Szene einen Sprechertext.')
  }
  const dir = voiceDir(w)
  const take = mkdtempSync(join(workDir(w), '.Stimme-'))
  const previous = join(take, 'vorher')
  const next = join(take, 'neu')
  try {
    mkdirSync(next)
    // ElevenLabs takes cost credits, so they stay in Arbeitsdateien/ and only new sentences are bought. A scene without
    // a kept recording whose sentence hasn't changed is one the user wants to hear anew.
    const bought = cast.some((c) => c.eleven) && await elevenTakes(join(workDir(w), WORK_FOLDER, 'ElevenLabs'), script.scenes.map((s) => s.narration), script.scenes.map((_, i) => !keep[i]),
      cast.map((c) => c.voice), keep.some(Boolean), signal, (n, of) => report(`ElevenLabs spricht ${of === 1 ? 'eine Szene' : `${of} Szenen`} ein, ${n} fertig`))
    for (const [i, scene] of script.scenes.entries()) {
      if (signal.aborted) throw new Cancelled()
      const outPath = join(next, `${String(i + 1).padStart(2, '0')} Szene ${scene.number}.wav`)
      if (keep[i]) { cpSync(keep[i], outPath); continue }
      const paid = bought && bought.files[i]
      if (paid) { await convert(paid, outPath); continue }
      report(`Spricht Szene ${i + 1} von ${script.scenes.length} ein`)
      const c = cast[i]
      await synthesize(scene.narration, `local:${c.voice}`, { language: c.language, signal, outPath, exactVoice: true,
        style: isOwnVoice(c.voice) ? c.voiceDescription.trim() : undefined, reference: c.reference ?? undefined })
    }
    if (signal.aborted) throw new Cancelled()
    // Keep the previous take available until every new scene has succeeded.
    if (existsSync(dir)) renameSync(dir, previous)
    try { renameSync(next, dir) }
    catch (e) {
      if (existsSync(previous)) renameSync(previous, dir)
      throw e
    }
    if (bought) bought.keep()
  } finally { rmSync(take, { recursive: true, force: true }); report(null) }
}

// MARK: What the animator is asked

/** `blender`: the Blender program when the project renders in 3D with Blender, else null. `three`: the browser for Three.js, else null. */
interface Extras { subtitles: boolean; stock: StockItem[]; hyperframes: string | null; blender: string | null; three: string | null }

/** The finished video once more, with the user's points; the animator works from its own project files. */
function improveTask(w: Work, p: TikTokProject, feedback: string, extras: Extras): string {
  const dir = w.dir
  return `Der Nutzer hat sich ${w.label} angesehen (${dir}/Video/${w.file}.mp4) und möchte diese Punkte verbessert haben:
${feedback}

- Setz genau diese Punkte um und lass alles andere, wie es ist. Stimme, Skript und Szenenlängen bleiben gleich.
- Lies den freigegebenen Bildplan in ${dir}/Skript.md. Motive, Bewegungen und Einblendungen daraus gelten weiter, soweit das Feedback sie nicht ändert.
- Piko fügt die Sprecheraufnahmen selbst zum gerenderten Bild hinzu. Geräusche exportierst du separat als ${dir}/${WORK_FOLDER}/Geräusche.wav (ab Videostart, ohne Stimme und Musik).
- Arbeite mit deinen Projektdateien in ${dir}/${WORK_FOLDER}/ weiter, nicht mit dem fertigen MP4: Darin steckt schon die Hintergrundmusik, die Piko danach wieder selbst untermischt.${p.captionStyle && p.captionStyle !== 'none' ? ` Betrifft ein Punkt nur die Untertitel, reicht der Untertitel-Durchgang (${dir}/${WORK_FOLDER}/Untertitel-Projekt/).` : ''}
- ${p.format === '9:16' ? 'Die Sicherheitszone für TikTok gilt weiter. ' : ''}${extras.hyperframes ? 'Bei HyperFrames vor dem Rendern wieder check --json und jeden Fehler beheben.' : ''}
${extras.blender ? blenderImproveRule(`${dir}/${WORK_FOLDER}`, extras.blender) + '\n' : ''}${extras.three ? threeImproveRule(`${dir}/${WORK_FOLDER}`, extras.three) + '\n' : ''}- Am Ende ersetzt du ${dir}/Video/${w.file}.mp4 durch die neue Fassung (in Video/ liegt nur dieses MP4).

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

function videoTask(w: Work, project: TikTokProject, script: Script, recs: { name: string; seconds: number }[], skillFolder: string | null, extras: Extras): string {
  const in3D = extras.blender ? 'Blender' : extras.three ? 'Three.js' : null
  // Neither 3D way draws captions: "as the style does it" becomes the first caption style, laid over in the HyperFrames pass.
  const p = in3D && !project.captionStyle ? { ...project, captionStyle: CAPTION_STYLES[0].id } : project
  const size = p.format === '9:16' ? '1080×1920' : '1920×1080'
  const dir = w.dir
  let text = `Bau ${w.label} als fertiges Video.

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
  if (style && skillFolder && in3D) {
    text += `- Stil „${style.name}“ (${style.blurb}): Der Skill dazu liegt in ${skillFolder}/ (${style.skill}). Lies seine SKILL.md nur als Vorlage für Farben, ` +
      `Figuren, Schrift und Tempo und übertrag diesen Look in 3D. Gebaut wird mit ${in3D}, nicht mit den Werkzeugen des Skills.\n\n`
  } else if (style && skillFolder) {
    text += `- Pflicht: Der Skill für den Stil „${style.name}“ liegt schon in ${skillFolder}/ (aus ${STYLE_SOURCES[style.source].url}). ` +
      `Such dort den passenden Skill (${style.skill}), lies zuerst seine SKILL.md samt den Dateien, auf die sie verweist, ` +
      'und bau das Video mit seinen Werkzeugen und Vorgaben. Nicht ohne den Skill bauen.\n' +
      '- Wo der Skill etwas anderes sagt als die Regeln unten (Untertitel, Länge, Stimme, Format), gelten die Regeln unten.\n\n'
  } else if (p.styleKind === 'custom') {
    text += `- Eigener Stil „${p.customStyleName}“: ${p.customStyleNotes}. ${p.referenceImages.length ? `Die Referenzen liegen in ${p.referenceImages[0].split('/').slice(0, -1).join('/') || TIKTOK_REFERENCES}/ – triff ihren Look so genau wie möglich.` : 'Referenzbilder gibt es nicht, die Beschreibung gilt.'}\n`
    if (in3D) {
      text += '- Schau dir jede Referenz an, schreib ihren Look (Farben als Hex, Formen, Licht, Kamera, Tempo) als SPEC.md in den Arbeitsordner und bau ihn in ' + in3D + ' in 3D nach.\n'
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
- Fertige Datei: ${dir}/Video/${w.file}.mp4. In Video/ liegt nur dieses MP4; alle Arbeitsdateien (Code, Zwischenbilder, Ton-Spuren, Python- oder Node-Umgebungen) gehören nach ${dir}/${WORK_FOLDER}/.
- Arbeite selbstständig, bis das MP4 fertig ist. Fehlt ein Werkzeug (z. B. Node oder ffmpeg), sag kurz, was du installierst.
- Piko läuft auf ${process.platform === 'win32' ? 'Windows (PowerShell, Pfade mit \\)' : process.platform === 'darwin' ? 'macOS' : 'Linux'}.

Antworte am Ende kurz mit dem Pfad des Videos und was du gebaut hast.`
  if (extras.blender) text += '\n\n' + blenderRules(p, dir, `${dir}/${WORK_FOLDER}`, extras.blender)
  if (extras.three) text += '\n\n' + threeRules(p, `${dir}/${WORK_FOLDER}`, extras.three)
  if (extras.hyperframes) text += '\n\n' + hyperframesRules(extras.hyperframes, p)
  if (extras.stock.length) {
    text += `\n\nZusätzliches Material: Piko hat zu den Szenen passende Stock-Clips und -Fotos (Pexels, Pixabay) geladen, nach Szenen sortiert in ${dir}/${STOCK_FOLDER}/ (Quellen in ${STOCK_FOLDER}/Quellen.md):`
    for (const item of extras.stock) text += `\n  • Szene ${item.scene}: ${dir}/${item.file}`
    text += '\nDer Stil bleibt das Wichtigste: Nutze das Material nur, wo es dem Stil dient – z. B. als Hintergrund, im Bildschirm oder Bilderrahmen einer Szene, ' +
      'als kurze Einblendung zu einem Fakt oder im Look des Stils nachbearbeitet. Was den Look bricht, lässt du weg; ein Video ganz ohne Stock-Material ist in Ordnung.'
  }
  return text
}

/** Read only the tail of a local render log. Omit untrusted free-form text from the UI. */
export function frameProgress(path: string, since = 0): { done: number; total: number; made: number } | null {
  let fd: number | undefined
  try {
    if (!lstatSync(path).isFile()) return null
    fd = openSync(path, 'r')
    const { size: length, mtimeMs: made } = fstatSync(fd)
    if (made <= since) return null
    const tail = Buffer.alloc(Math.min(length, 4096))
    readSync(fd, tail, 0, tail.length, length - tail.length)
    const line = tail.toString().split(/\r?\n/).reverse().find(s => /^@(hf-progress|piko3d) /.test(s) && s.endsWith('}'))
    if (!line) return null
    const { code, done, total } = JSON.parse(line.slice(line.indexOf(' ') + 1))
    if ((line.startsWith('@hf') && code !== 'capture') || !Number.isSafeInteger(done) || !Number.isSafeInteger(total) || total < 1 || done < 0 || done > total) return null
    return { done, total, made }
  } catch { return null }
  finally { if (fd !== undefined) closeSync(fd) }
}

// MARK: Build

export interface Build {
  work: Work
  project: TikTokProject
  script: Script
  animator: Agent
  lead: Agent
  signal: AbortSignal
  report: Report
  /** Continue where the animator stopped. */
  resume?: boolean
  /** Points for the video that is already there; without them it is built from the script. */
  feedback?: string | null
  /** Added to a new video's task: earlier feedback, the channel's own rules. */
  notes?: string
  /** Which of the project's music tracks (round robin). */
  track?: number
  /** The animator's chat for this task; the shared one by default. */
  chat?: string
  /** Called when the animator gets the task: from here on it can be resumed. */
  onAsk?: () => void
}

/** Recordings + script → the finished MP4 in Video/, with the approved voice under the picture. */
export async function buildVideo({ work: w, project, script, animator, lead, signal, report, resume = false, feedback, notes = '', track = 0, chat, onAsk }: Build): Promise<void> {
  const dir = workDir(w)
  const before = finishedVideo(w)
  const beforeDate = before ? mtime(before) : 0
  const recs: { path: string; name: string; seconds: number }[] = []
  for (const f of recordings(w)) recs.push({ path: f, name: f.split(/[/\\]/).pop() ?? f, seconds: (await duration(f)) ?? 0 })
  if (recs.length !== script.scenes.length || !recs.length || recs.some((r) => !r.seconds)) {
    throw new Error('Für jede Skriptszene wird eine lesbare Sprecheraufnahme benötigt.')
  }
  // 3D with Blender: the program must be there before the animator starts.
  let blender: string | null = null
  if (project.renderer === 'blender') {
    blender = blenderPath()
    if (!blender) throw new Error(BLENDER_MISSING)
  }
  let three: string | null = null
  if (project.renderer === 'three') {
    three = browserPath()
    if (!three) throw new Error(THREE_MISSING)
    placeKit(folderRoot(w.folder))
  }
  // The style's skill, fetched by Piko so the animator always builds with it.
  let skillFolder: string | null = null
  if (project.styleKind === 'preset' && findStyle(project.stylePreset)) {
    report('Lädt den Stil-Skill von GitHub')
    skillFolder = await fetchStyleSkill(project.stylePreset, w.folder, signal)
  }
  // HyperFrames' free skills: caption styles, the TikTok safe zone and the check before rendering; the tool kit for own styles.
  report('Lädt die HyperFrames-Werkzeuge')
  const hyperframes = await fetchHyperframesSkills(w.folder, signal)
  report(null)
  const extras: Extras = { subtitles: existsSync(join(dir, 'Untertitel.json')), stock: [], hyperframes, blender, three }
  if (!resume) {
    // The timing of every word, measured on the recordings, so the subtitles sit exactly on the voice.
    report('Misst den Takt für die Untertitel')
    try { extras.subtitles = !!await writeSubtitles(script, recs.map((r) => r.path), dir, signal) }
    catch { if (signal.aborted) throw new Cancelled(); extras.subtitles = false }
    // Extra material from the stock libraries, only when the user wants it and a key is there.
    if (project.stockMedia && hasStockKey() && !feedback) {
      report('Sucht passende Stock-Clips und -Fotos')
      try { extras.stock = await fetchStock(script, project, dir, signal) }
      catch { if (signal.aborted) throw new Cancelled() }
    }
    report(null)
  }
  const files = join(dir, WORK_FOLDER)
  const since = Date.now()
  const milestones = [
    ['Bild-Projekt', 'Zeichnet die Szenen'],
    ['ThreeJS', 'Baut die 3D-Szenen'],
    ['Bild-Check.log', 'Prüft die Bildkomposition'],
    ['Bild-Render.log', 'Rendert die Animation'],
    ['Ohne Untertitel.mp4', 'Erstellt die Bildspur'],
    ['Untertitel-Projekt', 'Gestaltet die Untertitel'],
    ['Untertitel-Check.log', 'Prüft die Untertitel'],
    ['Untertitel-Render.log', 'Rendert Bild und Untertitel']
  ]
  report('Animator verarbeitet Bildplan und Aufnahmen')
  let shown = ''
  const timer = setInterval(() => {
    let newest = since
    let label = ''
    for (const [file, description] of milestones) {
      const timestamp = mtime(join(files, file))
      if (timestamp > newest) {
        newest = timestamp
        const p = file.endsWith('-Render.log') ? frameProgress(join(files, file)) : null
        label = description + (p ? ` · Bild ${p.done} von ${p.total}` : '')
      }
    }
    if (label && label !== shown) { shown = label; report(label) }
  }, 3000)
  let answer: string
  try {
    // Commands of the coding agent are asked in its chat (not unattended), like on the Mac.
    const task = resume ? 'weiter' : feedback ? improveTask(w, project, feedback, extras) : videoTask(w, project, script, recs, skillFolder, extras) + notes
    onAsk?.()
    answer = await assign(task, animator, lead, signal, false, chat)
  } finally { clearInterval(timer) }
  tidyVideoFolder(w)
  const made = finishedVideo(w)
  if (!made || mtime(made) <= beforeDate) throw new Error(`Es liegt noch kein fertiges Video im Ordner. Antwort des Animators: ${answer.slice(0, 300)}`)
  mkdirSync(files, { recursive: true })
  const effects = join(files, 'Geräusche.wav')
  const withVoice = join(files, 'Video mit Stimme.tmp.mp4')
  report('Setzt die freigegebenen Sprecheraufnahmen ins Video')
  try {
    await muxNarration(made, recs, existsSync(effects) ? effects : null, withVoice, signal)
    if (signal.aborted) throw new Cancelled()
    renameSync(withVoice, made)
  } finally { rmSync(withVoice, { force: true }) }
  await addMusic(w, made, project, track, signal, report)
}

/** Background music under the finished video (video N takes track N); the version without stays in Arbeitsdateien/. */
async function addMusic(w: Work, made: string, project: TikTokProject, trackIndex: number, signal: AbortSignal, report: Report): Promise<void> {
  const tracks = project.musicTracks.map((t) => join(folderRoot(w.folder), ...t.split('/'))).filter((t) => existsSync(t))
  if (!tracks.length) return
  const track = tracks[trackIndex % tracks.length]
  const work = join(workDir(w), WORK_FOLDER)
  mkdirSync(work, { recursive: true })
  const plain = join(work, 'Video ohne Musik.mp4')
  report('Mischt die Hintergrundmusik unter')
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
  } finally { report(null) }
}
