import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PLATFORMS, figureLook, styleProblem, type ChannelType, type ShortsProfile } from '@shared/api/shorts'
import {
  MIN_FACTS, belowRewards, contributions, estimateSeconds, isRead, siteOf, usedFacts, openBlockers, openWarnings, type Arc, type CheckAt, type Finding, type Level, type ScenePlan, type ShortVideo, voicesOf
} from '@shared/api/shortsVideo'
import { elevenVoiceOf } from '@shared/api/voice'
import { spoken } from '@shared/api/video'
import { frameAt, extractAudio, keyFrames, type KeyFrame } from '../video/ffmpeg'
import { checkVideo, finishedVideo, type Work } from '../video/production'
import { modelById, voiceByStored } from '../voice/library'
import { knownTier, transcribe } from '../voice/service'
import { projectOf } from '@shared/api/shortsVideo'
import { folderRoot } from '../video/paths'
import { figurePictures } from './figure'
import { taskModel } from './models'
import { askJSON } from './script'
import { videoPath } from './videos'

// The checks of docs/Monetarisierungsregeln.md, each at the moment it can still be fixed. What can be measured is
// measured here, the rest a model judges. Unsure counts as a warning, never as passed.

const finding = (at: CheckAt, rule: string, level: Level, text: string, fix = ''): Finding => ({ id: `${at}-${rule || 'q'}-${Math.random().toString(36).slice(2, 8)}`, at, rule, level, text, fix, confirmed: false })
/** Pure payout rules don't count for a channel that is only for fun. */
const earning = (p: ShortsProfile, level: Level): Level => (p.goal === 'earn' ? level : 'hint')
/** The new findings of a check replace its old ones; what the user already confirmed stays confirmed. */
export function mergeFindings(old: Finding[], at: CheckAt[], fresh: Finding[]): Finding[] {
  const confirmed = new Set(old.filter((f) => f.confirmed).map((f) => f.rule + f.text))
  return [...old.filter((f) => !at.includes(f.at)), ...fresh.map((f) => ({ ...f, confirmed: confirmed.has(f.rule + f.text) }))]
}

const say = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

export function checkIdea(raw: Record<string, unknown>, p: ShortsProfile): Finding[] {
  const out: Finding[] = []
  if (say(raw.same)) out.push(finding('idea', 'K1', earning(p, 'blocker'), `Klingt wie „${say(raw.same)}“`, 'Ändere Situation, Ablauf oder Ende'))
  if (say(raw.foreign)) out.push(finding('idea', 'R2', 'blocker', `Fremder Inhalt: ${say(raw.foreign)}`, 'Ersetz ihn durch etwas Eigenes'))
  if (raw.arc === false) out.push(finding('idea', 'V1', earning(p, 'warning'), p.type === 'facts' ? 'Die Idee stellt keine klare Frage' : 'Der Idee fehlt eine Auflösung', p.type === 'facts' ? 'Ergänze, was am Ende geklärt sein soll' : 'Ergänze, wie die Geschichte endet'))
  return out
}

// MARK: Facts

/** Rule F1 before anything is written: there have to be facts at all. */
export const checkResearch = (v: ShortVideo): Finding[] => ((v.research?.facts.length ?? 0) >= MIN_FACTS ? []
  : [finding('idea', 'F1', 'blocker', 'Dafür hat Piko nicht genug belegte Fakten gefunden', 'Ändere die Idee oder such noch einmal')])

/** F1: the script rests on proven facts. F2: a source Piko couldn't open is the user's to read. */
function checkFacts(v: ShortVideo, plan: ScenePlan): Finding[] {
  const used = usedFacts(v.research, plan), out: Finding[] = []
  // What the search contradicts in the user's own words must not depend on how the reviewing model takes it.
  if (v.idea.manuscript && v.research?.correction) out.push(finding('script', 'F1', 'warning', `Eine Aussage in deinem Skript stimmt wohl nicht: ${v.research.correction}`, 'Ändere den Satz, oder lass ihn, wenn er erkennbar ein Witz ist'))
  if (used.length < MIN_FACTS) out.push(finding('script', 'F1', v.idea.manuscript ? 'warning' : 'blocker', used.length ? 'Im Skript steckt nur ein belegter Fakt' : 'Im Skript steckt kein belegter Fakt',
    v.idea.manuscript ? 'Prüf die Aussagen selbst oder ändere sie' : `Bau mindestens ${MIN_FACTS} der belegten Fakten ein`))
  if (used.length >= MIN_FACTS && new Set(used.flatMap((f) => f.sources.map(siteOf))).size < 2) {
    out.push(finding('script', 'F3', 'hint', `Alle Belege stammen von ${siteOf(used[0].sources[0])}. Eine zweite Quelle wäre sicherer`))
  }
  for (const f of used.filter((x) => !isRead(x))) {
    out.push(finding('script', 'F2', 'warning', `Piko konnte die Quelle nicht selbst lesen: ${f.claim}`, `Öffne ${f.sources.map(siteOf).join(' oder ')} unter „Belege“ und sieh nach, ob es dort steht`))
  }
  return out
}

// MARK: Script

/** Length: measured when `seconds` is given, else estimated. */
export const checkLength = (p: ShortsProfile, v: ShortVideo, plan: ScenePlan, seconds?: number): Finding[] => lengthFindings(p, v, plan, seconds).map((f) => advise(v, f))
function lengthFindings(p: ShortsProfile, v: ShortVideo, plan: ScenePlan, seconds?: number): Finding[] {
  const s = v.settings, have = seconds ?? estimateSeconds(plan, v.pace), about = `${seconds ? '' : 'Etwa '}${have.toFixed(seconds ? 1 : 0).replace('.', ',')} Sekunden`
  if (p.goal === 'earn' && s.platforms.includes('tiktok') && have < 61) {
    if (belowRewards(s, p.goal)) return [finding('script', 'T1', 'hint', `${about}: TikTok zahlt dafür nichts, erst ab einer Minute`)]
    return [finding('script', 'T1', have < 60 ? 'blocker' : 'warning', `${about}: TikTok zahlt erst ab einer Minute`, p.type === 'facts' ? 'Lass das Skript um einen weiteren Fakt verlängern' : 'Lass das Skript um eine weitere Handlung verlängern')]
  }
  if (have < s.lengthMin - 1 || have > s.lengthMax + 1) return [finding('script', '', 'warning', `${about}, geplant waren ${s.lengthMin} bis ${s.lengthMax}`)]
  return []
}

const RULE_LEVEL: Record<string, Level> = { K1: 'blocker', V1: 'blocker', V3: 'blocker', V5: 'blocker', R2: 'blocker', T9: 'blocker', T10: 'blocker', T11: 'blocker', Y2: 'blocker', F1: 'blocker' }
/** In the user's own script the checker only advises. Real people and minors are the exception: that is about others. */
const ALWAYS = new Set(['T9', 'T10'])
const advise = (v: ShortVideo, f: Finding): Finding => (v.idea.manuscript && !ALWAYS.has(f.rule) ? { ...f, level: 'hint' } : f)
/** Rules that only decide about money; the others protect people and other people's work and always count. */
const PAYOUT = new Set(['K1', 'V1'])
const CRAFT: Record<ChannelType, string> = {
  comedy: `- Ist ohne Ton bis Sekunde 4 klar, was los ist? Läuft im ersten Bild schon eine ungewöhnliche Handlung?
- Ändert jede Szene die Lage oder liefert sie eine Pointe? Erklärt die Figur ihren eigenen Witz?
- Löst ein früh gezeigter Gegenstand die Wendung aus? Endet das Video direkt nach der Reaktion?`,
  facts: `- Steht die Überraschung in den ersten zwei Sekunden im Bild? Bauen die Fakten aufeinander auf?
- Zeigt jede Szene ihren Fakt als Handlung oder Vergleich, statt ihn nur zu sagen?
- Beantwortet der Schluss die Frage vom Anfang?`,
  story: `- Ist das Rätsel in den ersten zwei Sekunden zu sehen?
- Folgt die Wendung aus Hinweisen, die vorher im Bild waren?
- Ist die Hauptfrage am Ende beantwortet? Erklärt jemand mehr als nötig?`,
  lyrics: ''
}

export async function checkScript(p: ShortsProfile, v: ShortVideo, plan: ScenePlan, history: ShortVideo[], signal: AbortSignal): Promise<{ findings: Finding[]; arc: Arc }> {
  const raw = await askJSON({ modelID: taskModel('check'), signal, maxTokens: 4000,
    system: 'Du prüfst Skripte für kurze Videos, streng und sachlich. Du lobst nicht. Du antwortest nur mit JSON, ohne Codeblock und ohne Text davor oder danach.',
    prompt: `Prüf dieses Skript.

Titel: ${plan.title}
${plan.scenes.map((s, i) => `Szene ${i + 1}: ${s.purpose}\nGesprochen${s.speaker && ` von ${s.speaker}`}: ${s.text}\nBild: ${s.picture}\nBewegung: ${s.motion}\nEinblendung: ${s.overlay}`).join('\n\n')}

Letzte Videos des Kanals, das neueste zuerst:
${history.map((h, i) => `${i + 1}. ${h.title}: ${h.summary?.sentence} Ort: ${h.summary?.place}. Konflikt: ${h.summary?.conflict}. Ende: ${h.summary?.ending}. Figuren: ${h.summary?.figures}.`).join('\n') || 'keine'}

Regeln. Nenn nur echte Verstöße, mit "sure": false, wenn du unsicher bist:
- K1: gleiche Situation, gleicher Ablauf und gleiches Ende wie eines der letzten Videos. Gleiche Figur oder gleicher Stil ist erlaubt.
- V1: ${p.type === 'facts' ? 'Frage, Belege oder Antwort fehlt' : 'Ausgangslage, Problem oder Auflösung fehlt'}.
- V3: nacherzählter fremder Beitrag, fremder Witz oder Dialog.
- R2: fremde Figur, Marke, Spielwelt, Musik oder etwas, das ihr nachgebaut ist.
- V5: Rat zu Gesundheit, Geld, Recht oder Politik.
- T9: Abbildung echter Minderjähriger. T10: echte Personen${p.type === 'facts' ? ', die nicht zu einem belegten Fakt gehören, privat sind oder denen etwas in den Mund gelegt wird' : ''}. T11: irreführend zu Nachrichten, Krisen oder Wahlen.
- Y2: Gewalt, Angst, Sexuelles, Drogen oder gefährliche Mutproben mit kinderfreundlichen Figuren.
${p.type === 'facts' ? `- F1: Sachaussage oder Zahl (gesprochen, im Bild oder als Einblendung), die kein belegter Fakt deckt oder die stärker klingt als er. Nimm nur diese Liste, nicht dein eigenes Wissen. Der übliche Fachname für etwas, das ein Fakt beschreibt, zählt nicht. Vergleiche und Bilder, die erkennbar ausgedacht sind, zählen auch nicht.
${v.research?.facts.map((f) => `  ${f.id}: ${f.claim} Quelle sagt: ${f.sources.map((s) => `„${s.quote}“`).join(' ')}`).join('\n') || '  (keine belegten Fakten)'}
` : p.type === 'story' ? '- T11 auch, wenn eine erfundene Geschichte als wahre Begebenheit ausgegeben wird.\n' : ''}Handwerk (rule ""), nur wenn es wirklich schadet, höchstens drei Punkte:
${CRAFT[p.type]}

"same": welche der vier Angaben mit dem neuesten Video übereinstimmen: "place", "conflict", "ending", "figures". Ohne frühere Videos leer.
"nearest": das ähnlichste frühere Video und worin sich dieses unterscheidet, sonst "".

Antworte mit:
{"findings": [{"rule": "", "sure": true, "text": "<was, mit Szene, ein kurzer Satz>", "fix": "<konkrete Änderung>"}], "same": [], "arc": {"setup": "", "problem": "", "resolution": ""}, "nearest": ""}` })
  const out: Finding[] = p.type === 'facts' ? checkFacts(v, plan) : []
  for (const f of (Array.isArray(raw.findings) ? raw.findings : []) as Record<string, unknown>[]) {
    if (!say(f.text)) continue
    const rule = say(f.rule), base = RULE_LEVEL[rule]
    // Craft is the user's own business in their own script.
    const level: Level = !base ? (v.idea.manuscript ? 'hint' : 'warning') : f.sure === false || (rule === 'F1' && v.idea.manuscript) ? 'warning' : base
    out.push(finding('script', base ? rule : '', PAYOUT.has(rule) ? earning(p, level) : level, say(f.text), say(f.fix)))
  }
  const same = Array.isArray(raw.same) ? raw.same.filter((x) => ['place', 'conflict', 'ending', 'figures'].includes(String(x))) : []
  // A facts channel has no place or conflict to vary; there only a full match says something.
  if (history.length && new Set(same).size > (p.type === 'facts' ? 3 : 2)) out.push(finding('script', 'V8', earning(p, 'warning'), `Zu nah am letzten Video „${history[0].title}“`, 'Wechsle mindestens zwei von Schauplatz, Konflikt, Ende und Figuren'))
  const a = (raw.arc ?? {}) as Record<string, unknown>
  return { findings: out.map((f) => advise(v, f)), arc: { setup: say(a.setup), problem: say(a.problem), resolution: say(a.resolution), nearest: say(raw.nearest) } }
}

/** Rule V2: something in the video comes from the user. */
export const checkOwn = (p: ShortsProfile, v: ShortVideo): Finding[] => (p.goal !== 'earn' || contributions(v).length ? []
  : [finding('script', 'V2', 'blocker', 'In diesem Video steckt noch nichts von dir', 'Ändere eine Zeile, gib Regie oder trag bei der Idee deinen eigenen Dreh ein')])

// MARK: Rights

/** On the free plan ElevenLabs wants to be named and allows no earning. An unknown plan counts as free. */
export const needsElevenCredit = (v: ShortVideo): boolean => voicesOf(v.settings).some(elevenVoiceOf) && ['', 'free'].includes(knownTier())

const licenseOf = (v: ShortVideo, stored: string): string => {
  if (elevenVoiceOf(stored)) return needsElevenCredit(v) ? 'ElevenLabs, kostenloser Tarif: nicht kommerziell, mit Nennung' : `ElevenLabs, Tarif ${knownTier()}`
  const voice = voiceByStored(stored)
  return (voice && modelById(voice.model)?.license) || ''
}
export const voiceLicense = (v: ShortVideo): string => [...new Set(voicesOf(v.settings).map((x) => licenseOf(v, x)).filter(Boolean))].join('; ')
export const mentionsKyutai = (v: ShortVideo): boolean => /Kyutai/.test(voiceLicense(v))

export function checkRights(p: ShortsProfile, v: ShortVideo): Finding[] {
  const out: Finding[] = [], local = voicesOf(v.settings).filter((x) => !elevenVoiceOf(x)).map(voiceByStored)
  if (needsElevenCredit(v)) out.push(finding('rights', 'R4', earning(p, 'warning'), 'Der kostenlose ElevenLabs-Tarif erlaubt keine Einnahmen und verlangt „elevenlabs.io“ im Titel', 'Nimm für Einnahmen einen bezahlten Tarif oder eine lokale Stimme'))
  if (local.some((x) => !x)) out.push(finding('rights', 'R4', 'blocker', 'Eine Stimme dieses Videos gibt es nicht mehr', 'Wähl unter „Stimme“ eine andere'))
  if (local.some((x) => x && modelById(x.model)?.kind === 'custom')) out.push(finding('rights', 'R4', earning(p, 'warning'), 'Eigenes Stimmmodell: Piko kennt die Lizenz nicht', 'Prüf, ob du die Stimme für Einnahmen nutzen darfst'))
  if (mentionsKyutai(v)) out.push(finding('rights', 'R4', 'hint', 'Die Stimme verlangt eine Nennung. Piko schreibt „Stimme: Kyutai“ in die Beschreibung'))
  if (styleProblem(v.settings.styleId, p.goal)) out.push(finding('rights', 'R1', 'blocker', styleProblem(v.settings.styleId, p.goal), 'Wähl einen anderen Stil'))
  return out
}

// MARK: Finished video

export interface Review { findings: Finding[]; seconds: number; /** Serious defects as a task for the animator, or ''. */ repair: string }

export async function reviewVideo(w: Work, p: ShortsProfile, v: ShortVideo, plan: ScenePlan, signal: AbortSignal): Promise<Review> {
  const file = finishedVideo(w)
  if (!file) throw new Error('Das fertige Video fehlt.')
  const tech = await checkVideo(w, projectOf(p, v.settings))
  const out = tech.warnings.map((t) => finding('video', '', 'warning', t))
  const temp = mkdtempSync(join(tmpdir(), 'piko-pruefer-'))
  try {
    // The opening second by second, the rest where the picture changes.
    const first: KeyFrame[] = []
    for (const at of [0, 1, 2, 3, 4]) {
      const path = join(temp, `anfang-${at}.jpg`)
      await frameAt(file, at, path, 640).then(() => first.push({ time: at, path })).catch(() => { /* a very short video */ })
    }
    mkdirSync(join(temp, 'bilder'))
    const later = (await keyFrames(file, tech.seconds, join(temp, 'bilder'), { maxFrames: 26, side: 640, signal })).filter((f) => f.time > 4)
    const frames = [...first, ...later]
    if (!frames.length) throw new Error('Aus dem Video kamen keine Bilder.')
    const wav = join(temp, 'ton.wav')
    const heard = await Promise.race([
      extractAudio(file, wav, signal).then(() => transcribe(wav, { language: v.settings.language.split('-')[0], signal })).catch(() => ''),
      new Promise<string>((done) => setTimeout(() => done(''), 120_000))
    ])
    const references = p.figures.slice(0, 4).flatMap((f) => figurePictures(folderRoot(w.folder), f, p.figures.length > 1 ? 1 : 3))
    const raw = await askJSON({ modelID: taskModel('check'), signal, images: [...frames.map((f) => f.path), ...references], maxTokens: 4000,
      system: 'Du prüfst fertige Kurzvideos anhand von Standbildern. Du beschreibst nur, was du auf den Bildern siehst, und rätst nicht. Du antwortest nur mit JSON, ohne Codeblock und ohne Text davor oder danach.',
      prompt: `Prüf dieses fertige Video. ${references.length ? `Die ersten ${frames.length}` : `Die ${frames.length}`} Bilder sind Standbilder in dieser Reihenfolge:
${frames.map((f, i) => `Bild ${i + 1}: ${f.time.toFixed(1)} s`).join('\n')}
${references.length ? `Danach ${references.length === 1 ? 'folgt ein Referenzbild' : `folgen ${references.length} Referenzbilder`} der Figuren vom Nutzer, kein Teil des Videos. Kommt eine davon im Video vor, muss sie daran klar zu erkennen sein; der Zeichenstil darf anders sein.\n` : ''}
Bildplan:
${plan.scenes.map((s, i) => `Szene ${i + 1}: ${s.picture} Bewegung: ${s.motion} Einblendung: ${s.overlay} Ereignisse: ${s.events.map((e) => `${e.at?.toFixed(1) ?? '?'} s ${e.what}`).join('; ') || 'keine'}`).join('\n')}

Gesprochen werden soll: ${plan.scenes.map((s) => spoken(s.text)).join(' ')}
Automatisch gehört (mit Hörfehlern): ${heard || '(nicht erkannt)'}
${p.figures.map((f) => `Figur ${f.name}. Aussehen: ${figureLook(f)}`).join('\n')}

Schwere Fehler ("serious": true), nur wenn auf einem Bild klar zu sehen:
- Wichtiger Gegenstand, Text oder Zahl aus dem Bildplan fehlt, ist falsch oder am Handy nicht lesbar.
- Text oder Figur ist abgeschnitten, überlappt oder von Untertiteln verdeckt.
- Leeres, schwarzes oder kaputtes Bild. Die Figur sieht deutlich anders aus als beschrieben oder auf den Referenzbildern oder wechselt ihr Aussehen.
- Bis Sekunde 4 ist ohne Ton nicht zu erkennen, was los ist.
Kleinigkeiten ("serious": false): höchstens drei, nur wenn sie Zuschauer stören.
Gesprochenes nur nennen, wenn ganze Sätze fehlen.

Antworte mit: {"findings": [{"serious": true, "second": 0, "text": "<was zu sehen ist, ein kurzer Satz>", "fix": "<was der Animator ändern soll>"}]}` })
    const repair: string[] = []
    for (const f of (Array.isArray(raw.findings) ? raw.findings : []) as Record<string, unknown>[]) {
      if (!say(f.text)) continue
      const at = typeof f.second === 'number' ? `Bei ${f.second.toFixed(0)} s: ` : ''
      out.push(finding('video', '', f.serious === true ? 'warning' : 'hint', at + say(f.text), say(f.fix)))
      if (f.serious === true) repair.push(`- ${at}${say(f.text)} → ${say(f.fix)}`)
    }
    return { findings: out, seconds: tech.seconds, repair: repair.join('\n') }
  } finally { rmSync(temp, { recursive: true, force: true }) }
}

// MARK: Report

/** The report beside the video, in the form of section 7 of the rules. Strings are JSON, which is valid YAML. */
export function writeReport(folder: Work['folder'], p: ShortsProfile, v: ShortVideo, plan: ScenePlan | null): void {
  const q = (s: string): string => JSON.stringify(s)
  const lines = (level: Level): string => {
    const list = v.findings.filter((f) => f.level === level)
    return list.length ? '\n' + list.map((f) => `      - ${q(`${f.rule || 'Qualität'}: ${f.text}${f.fix ? ` → ${f.fix}` : ''}${f.confirmed ? ' (vom Nutzer bestätigt)' : ''}`)}`).join('\n') : ' []'
  }
  const state = openBlockers(v).length ? 'STOPP' : openWarnings(v).length ? 'WARTET_AUF_MENSCH' : 'OK'
  writeFileSync(videoPath(folder, v.id, 'Prüfbericht.yaml'), `pruefbericht:
  video_id: ${q(v.id)}
  plattform: [${PLATFORMS.filter((x) => v.settings.platforms.includes(x.id)).map((x) => x.id).join(', ')}]
  ziel: ${p.goal === 'earn' ? 'einnahmen' : 'spass'}
  ein_satz_zusammenfassung: ${q(v.summary?.sentence ?? '')}
  aehnlichstes_fruehereres_video: ${q(v.arc?.nearest || 'keins')}
  handlungsbogen: {setup: ${q(v.arc?.setup ?? '')}, problem: ${q(v.arc?.problem ?? '')}, aufloesung: ${q(v.arc?.resolution ?? '')}}
  menschlicher_beitrag: ${q(contributions(v).join('; '))}
  laenge_s: ${v.seconds?.toFixed(1) ?? 0}
  ki_label: {youtube_altered_content: nein, tiktok_ai_label: ja, beschreibung_hinweis: ja}
  made_for_kids: ${v.upload ? (v.upload.kids ? 'ja' : 'nein') : 'offen'}${v.upload?.kidsReason ? `  # ${v.upload.kidsReason.replace(/\s+/g, ' ')}` : ''}
  rechte: {musik: "keine von Piko, wählt der Nutzer beim Hochladen", sfx: "im Code erzeugt", stimme: ${q(voiceLicense(v))}, assets: "im Code gezeichnet", fremdmarken: keine}
${p.type === 'facts' && plan ? `  quellen:${usedFacts(v.research, plan).map((f) => `\n    - {fakt: ${q(f.claim)}, belege: [${f.sources.map((s) => q(s.url)).join(', ')}], nachgelesen: ${isRead(f) ? 'ja' : 'nein'}}`).join('') || ' []'}\n` : ''}  nachweis_archiv: ${q(videoPath(folder, v.id))}
  ergebnis:
    blocker:${lines('blocker')}
    warnungen:${lines('warning')}
    hinweise:${lines('hint')}
  freigabe: ${state}
`)
}
