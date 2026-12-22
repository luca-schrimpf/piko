import { profileText, styleOf, type ChannelType, type Platform, type ShortsProfile } from '@shared/api/shorts'
import {
  DEFAULT_PACE, assignSpeakers, estimateSeconds, isRead, manuscriptLines, manuscriptText, normalizePlan, planProblem, sameWording, type Finding, type Hook, type ScenePlan, type ShortVideo, type UploadText
} from '@shared/api/shortsVideo'
import { REFINE_MODEL, findLanguage, spoken } from '@shared/api/video'
import { complete } from '../runtime/service'
import { taskModel } from './models'
import { projectOf } from '@shared/api/shortsVideo'

// Everything a model writes for a video: three openings, the scene plan and its changes, the texts for the upload.
// The scene plan comes as JSON, so text, picture and sound of a scene never drift apart.

export interface Brief {
  profile: ShortsProfile
  video: ShortVideo
  /** One line per earlier video. */
  history: string
  learned: string
  /** The video whose story goes on here. */
  before: { title: string; sentence: string; ending: string; text: string } | null
  signal: AbortSignal
}

const SYSTEM = 'Du schreibst kurze Videos, die als Animation im Code entstehen. Du denkst in Handlungen, Gegenständen und Reaktionen, nicht in ' +
  'Erklärungen. Du antwortest nur mit JSON, ohne Codeblock und ohne Text davor oder danach.'

/** Asks for one JSON object; a broken answer gets one more try. */
export async function askJSON(o: { system?: string; prompt: string; modelID?: string; images?: string[]; maxTokens?: number; signal: AbortSignal; web?: boolean }): Promise<Record<string, unknown>> {
  for (let attempt = 0; ; attempt++) {
    const answer = await complete({ system: o.system ?? SYSTEM, prompt: o.prompt, modelID: o.modelID ?? REFINE_MODEL, images: o.images, maxTokens: o.maxTokens ?? 4000, signal: o.signal, prefer: 'abo', web: o.web })
    const end = answer.lastIndexOf('}')
    // A few words before the answer may contain a bracket of their own.
    for (let start = answer.indexOf('{'), n = 0; start >= 0 && start < end && n < 20; start = answer.indexOf('{', start + 1), n++) {
      try { return JSON.parse(answer.slice(start, end + 1)) as Record<string, unknown> } catch { /* the next one */ }
    }
    if (attempt) throw new Error('Die Antwort des Modells war nicht lesbar. Versuch es noch einmal.')
  }
}

// MARK: Rules

const COMEDY = `Comedy-Regeln (gelten beim Schreiben, Ändern, Verlängern und Kürzen):
- Bogen: harmloser Auslöser → falscher Schluss → Steigerung → scheinbare Rettung → eigene Konsequenz. Die Figur löst ihr Unglück selbst aus.
- In den ersten 2 Sekunden läuft schon eine ungewöhnliche Handlung. Bis Sekunde 4 ist der Auslöser klar, auch ohne Ton.
- Jede Szene ändert die Lage, steigert oder liefert eine Pointe. Sonst fällt sie weg.
- Ein Gegenstand, der früh zu sehen ist, löst später die Wendung aus.
- Schluss direkt nach der letzten lesbaren Reaktion. Kein Fazit, keine Moral, kein Aufruf zum Folgen.
- Gegenwart, Ich-Perspektive, konkrete Verben. Fragmente wechseln mit schnellen Gedankenketten. Das absurde Detail kommt als trockener Nachsatz.
- Die Figur meint alles ernst. Sie erklärt nie, warum etwas lustig ist, und beschreibt nicht, was man ohnehin sieht.
- Länger wird es durch eine weitere Handlung, nie durch Erklärungen. Kürzer wird es zuerst bei doppelten Erklärungen.`
const FACTS = `Regeln für Fakten-Videos (gelten beim Schreiben, Ändern, Verlängern und Kürzen):
- Bogen: überraschende Behauptung oder Frage → zwei bis drei belegte Fakten, die aufeinander aufbauen → Aha, das die Frage vom Anfang beantwortet.
- Jede Sachaussage und jede Zahl stammt aus den belegten Fakten, in "text", "overlay", "picture" und "events". Nichts dazudichten, nichts zuspitzen, kein „immer“ oder „nie“, das dort nicht steht. Ist etwas umstritten, sag es.
- In den ersten 2 Sekunden steht die Überraschung im Bild, nicht nur im Ton. Kein „Wusstest du“, keine Begrüßung.
- Ein Gedanke pro Szene. Jeder Fakt wird als Handlung, Vergleich oder Größenverhältnis gezeigt, nie als bloßer Text.
- Zahlen bekommen einen Vergleich, den man sofort sieht. Höchstens zwei Zahlen pro Szene.
- Gesprochene, einfache Sätze. Fachwörter nur, wenn sie erklärt werden.
- Mit Hauptfigur erlebt sie den Fakt am eigenen Leib. Sie tritt nicht als Fachmann, Arzt oder Berater auf.
- Der letzte Satz löst den Anfang ein. Kein Aufruf zum Folgen, keine Zusammenfassung.`
const STORY = `Regeln für Geschichten (gelten beim Schreiben, Ändern, Verlängern und Kürzen):
- Bogen: Rätsel → Hinweise → Wendung → Auflösung. Das Rätsel ist ein konkretes, sichtbares Ding, das nicht stimmen kann.
- In den ersten 2 Sekunden ist das Unstimmige im Bild. Keine Einleitung, kein „Es war einmal“, kein „Du wirst es nicht glauben“.
- Zwei bis drei Hinweise, die man sehen kann. Mindestens einer steht schon früh im Bild, ohne dass jemand darauf zeigt.
- Die Wendung folgt aus den Hinweisen und deutet sie um. Kein Traum, kein Zufall, keine Lösung aus dem Nichts.
- Die Auflösung beantwortet das Rätsel dieser Folge in einem Bild und einem Satz. Danach darf ein kleiner Rest offen bleiben, aber nie die Hauptfrage.
- Wer erzählt, weiß immer nur so viel wie die Zuschauer. Konkrete Dinge, Orte und Uhrzeiten statt Stimmungswörtern.
- Alles ist erfunden. Behaupte nie, es sei wirklich passiert.
- Spannung und Gänsehaut ja. Kein Blut, keine Verletzungen, keine Schockbilder.`
const NO_STRANGERS = '- Keine fremden Figuren, Marken, Spielwelten, Lieder oder nacherzählten Beiträge.'
const NO_ADVICE = '- Kein Rat zu Gesundheit, Geld, Recht oder Politik.'
const RULES: Record<ChannelType, string> = {
  comedy: `${COMEDY}\n- Eigene Geschichte mit Ausgangslage, Problem und Auflösung.\n${NO_STRANGERS} Keine echten Personen.\n${NO_ADVICE} Keine Gewalt, keine Angst, nichts Sexuelles.`,
  facts: `${FACTS}\n${NO_STRANGERS} Echte Personen nur, wenn ein belegter Fakt sie nennt, nie als sprechende Figur.\n${NO_ADVICE} Keine Gewalt, nichts Sexuelles.`,
  story: `${STORY}\n${NO_STRANGERS} Keine echten Personen, keine echten Verbrechen.\n${NO_ADVICE} Keine Gewalt, nichts Sexuelles.`,
  lyrics: `${NO_STRANGERS} Keine echten Personen.\n${NO_ADVICE} Keine Gewalt, keine Angst, nichts Sexuelles.`
}
const rulesFor = (p: ShortsProfile): string => RULES[p.type]
/** What makes a video longer without filling it up. */
const MORE: Record<ChannelType, string> = {
  comedy: 'Bau eine weitere Handlung ein, die die Lage steigert. Keine Erklärungen, keine Wiederholungen, keine längeren Pausen.',
  facts: 'Nimm einen weiteren der belegten Fakten auf oder zeig einen vorhandenen an einem anschaulichen Beispiel. Nichts erfinden, keine Wiederholungen, keine längeren Pausen.',
  story: 'Bau einen weiteren sichtbaren Hinweis ein, der die falsche Vermutung stärkt. Keine Erklärungen, keine Wiederholungen, keine längeren Pausen.',
  lyrics: 'Ergänze eine weitere Szene.'
}

/** How a scene is written down. */
const PLAN_RULES = `So schreibst du eine Szene:
- "text" ist genau das, was gesprochen wird. Regie steht in eckigen Klammern vor dem Satz, für den sie gilt, höchstens eine pro Satz: [panisch], [leise], [trocken].
- Pausen stehen im Text: [Pause 0,2 s] zwischen schnellen Gedanken, [Pause 0,3 s] vor einem wichtigen Detail, [Pause 0,6 s] für eine Reaktion. Sparsam.
- Lachen, Atmen und Seufzen gehören nicht in "text", sondern als Tonereignis oder sichtbare Reaktion in "events".
- "speaker" ist der Name der einen Figur, die diese Szene spricht, überall gleich geschrieben. Spricht jemand anderes, beginnt eine neue Szene. Erzählt eine Figur alles, steht überall ihr Name.
- "stress" ist das eine Wort aus "text", das die Zeile trägt.
- "direction" nennt Haltung und Tempo der Figur in wenigen Worten.
- "picture" beschreibt ein fertiges Bild: Raum, Licht, Gegenstände mit Größe und Platz, Figur mit Pose, Blick, Brauen und Händen. Die Kamera wechselt zwischen Raum, Gesicht, Gegenstand und Gedankenbild.
- "motion" beschreibt, was sich am Anfang, beim Schlüsselwort und am Ende bewegt. Ein Zoom allein reicht nicht.
- "overlay" ist Text, der im Bild steht (Schild, Handynachricht), im genauen Wortlaut, sonst "Keine". Untertitel kommen von Piko und gehören nicht hierher.
- "events" sind ein bis vier Ereignisse. "word" ist ein Wort, das in "text" vorkommt, "" heißt zu Beginn. "kind" ist "picture", "sound" oder "text". Jeder Ton hat eine sichtbare Ursache.
- Gesicht und wichtige Gegenstände liegen in den oberen zwei Dritteln, darunter stehen die Untertitel.`
const FACT_RULE = '\n- "facts" nennt die Kennungen aller belegten Fakten, auf denen "text", "picture" und "overlay" der Szene beruhen, zum Beispiel ["f2"]. Ohne Sachaussage bleibt es leer.'
const planRules = (b: Brief): string => PLAN_RULES + (b.profile.type === 'facts' ? FACT_RULE : '')
const shapeFor = (b: Brief): string => (b.profile.type === 'facts' ? SHAPE.replace('"events": [', '"facts": [], "events": [') : SHAPE)
const SHAPE = `{"title": "", "summary": {"sentence": "<die ganze Folge in einem Satz>", "place": "<Schauplatz>", "conflict": "<Konflikt>", "ending": "<Ende>", "figures": "<wer kommt vor>"},
 "scenes": [{"id": "s1", "purpose": "<Hook, Falscher Schluss, Steigerung …>", "speaker": "", "text": "", "stress": "", "direction": "", "picture": "", "motion": "", "overlay": "", "events": [{"word": "", "kind": "", "what": ""}]}]}`

const ideaLines = (v: ShortVideo): string => {
  const i = v.idea
  return [`Titel: ${i.title}`, i.hook && `Einstieg: ${i.hook}`, i.plot && `Handlung: ${i.plot}`, i.ending && `Ende: ${i.ending}`,
    i.twist && `Eigener Dreh des Nutzers (muss vorkommen): ${i.twist}`].filter(Boolean).join('\n')
}
const factLines = (v: ShortVideo): string => (v.research ? `
Belegte Fakten, die einzige Grundlage für Sachaussagen:
${v.research.facts.map((f) => `- ${f.id}: ${f.claim}${isRead(f) ? '' : ' (Quelle noch nicht nachgelesen, nur nehmen, wenn es ohne nicht geht)'}`).join('\n') || '- keine'}
${v.research.correction ? `Richtigstellung, geht der Idee vor. Sie ist selbst kein Beleg, also nur sagen, was ein Fakt oben deckt: ${v.research.correction}\n` : ''}` : '')
const beforeLines = (b: Brief): string => (b.before ? `
Dieses Video setzt „${b.before.title}“ fort. Ort, Figuren und Tatsachen von dort gelten weiter:
${b.before.sentence} Ende: ${b.before.ending}
Gesprochen wurde dort: ${b.before.text}
Die Fortsetzung hat ein eigenes neues Rätsel mit eigener Auflösung und ist auch ohne die erste Folge verständlich. Hol das Nötige in höchstens einem Satz nach.
` : '')
const context = (b: Brief): string => {
  const s = b.video.settings, l = findLanguage(s.language), style = styleOf(s.styleId)
  return `Kanal:
${profileText({ ...b.profile, language: s.language, styleId: s.styleId, renderer: s.renderer, lengthMin: s.lengthMin, lengthMax: s.lengthMax, platforms: s.platforms })}

Die Idee:
${ideaLines(b.video)}
${factLines(b.video)}${beforeLines(b)}
Letzte Videos des Kanals (Schauplatz, Konflikt, Ende und Figuren sollen sich deutlich unterscheiden):
${b.history || '- keine'}
${b.learned ? `\n${b.learned}\n` : ''}
Gesprochener Text und Einblendungen auf ${l.language} (${l.country}), alles andere auf Deutsch. Bildstil: ${style?.name ?? 'frei'}.`
}
const lengthRule = (b: Brief): string => {
  const s = b.video.settings, pace = b.video.pace ?? DEFAULT_PACE
  return `Länge: ${s.lengthMin} bis ${s.lengthMax} Sekunden. Das sind ${Math.round(s.lengthMin * pace)} bis ${Math.round(s.lengthMax * pace)} gesprochene Zeichen mit Leerzeichen; jede Sekunde Pause kostet ${Math.round(pace)} Zeichen. ` +
    `Etwa ${Math.max(5, Math.round(s.lengthMin / 4.5))} bis ${Math.max(6, Math.round(s.lengthMax / 3.5))} Szenen.`
}
const writer = (b: Brief): string => taskModel('write', projectOf(b.profile, b.video.settings))

// MARK: Openings

const strings = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

export async function writeHooks(b: Brief): Promise<{ hooks: Hook[]; best: number; raw: Record<string, unknown> }> {
  const old = b.video.hooks.map((h) => `- ${h.line} (${h.image})`).join('\n')
  const raw = await askJSON({ modelID: taskModel('write'), signal: b.signal, prompt: `Entwirf drei deutlich verschiedene Einstiege für dieses Video und prüfe die Idee.

${context(b)}
${old ? `\nSchon gezeigt, bitte andere:\n${old}\n` : ''}
Regeln:
${rulesFor(b.profile)}
- Ein Einstieg ist das erste Bild (eine laufende, ungewöhnliche Handlung), der erste gesprochene Satz (höchstens zwölf Wörter) und die Frage, die danach offen bleibt.
- Die drei unterscheiden sich im Bild und in der Handlung, nicht nur im Satz.

Prüfung der Idee gegen die letzten Videos:
- "same": Titel eines früheren Videos mit gleicher Situation, gleichem Ablauf und gleichem Ende, sonst "".
- "foreign": fremde Figur, Marke, Spielwelt oder nacherzählter Beitrag in der Idee, sonst "".
- "arc": true, wenn die Idee ${b.profile.type === 'facts' ? 'eine Frage und mit den belegten Fakten eine Antwort hat' : 'Ausgangslage, Problem und Auflösung hat oder sich daraus klar ergibt'}.

Antworte mit:
{"hooks": [{"image": "", "line": "", "question": ""}], "best": 0, "same": "", "foreign": "", "arc": true}` })
  const hooks = (Array.isArray(raw.hooks) ? raw.hooks : []).map((h: Record<string, unknown>) => ({ image: strings(h?.image), line: strings(h?.line), question: strings(h?.question) })).filter((h) => h.line && h.image).slice(0, 3)
  if (hooks.length < 2) throw new Error('Es kamen keine brauchbaren Einstiege. Versuch es noch einmal.')
  return { hooks, best: typeof raw.best === 'number' && hooks[raw.best] ? raw.best : 0, raw }
}

// MARK: Scene plan

async function askPlan(b: Brief, prompt: string): Promise<ScenePlan> {
  let problem = ''
  for (let i = 0; i < 2; i++) {
    const plan = normalizePlan(await askJSON({ prompt: prompt + (problem ? `\n\nDein letzter Versuch war unbrauchbar: ${problem}. Schreib alles vollständig.` : ''), modelID: writer(b), maxTokens: 14_000, signal: b.signal }))
    problem = planProblem(plan)
    if (!problem) return plan
  }
  throw new Error(problem)
}

export async function writePlan(b: Brief): Promise<ScenePlan> {
  const v = b.video, hook = v.hook !== null ? v.hooks[v.hook] : null
  if (v.idea.manuscript) return planFromManuscript(b)
  return askPlan(b, `Schreib den Szenenplan für dieses Video.

${context(b)}
${hook ? `\nGewählter Einstieg, bleibt wörtlich so:\nErstes Bild: ${hook.image}\nErster Satz: ${hook.line}\nOffene Frage: ${hook.question}\n` : ''}
${lengthRule(b)}

${rulesFor(b.profile)}

${planRules(b)}

Antworte mit: ${shapeFor(b)}`)
}

const holds = (all: string, line: string): boolean => {
  const key = (t: string): string => spoken(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
  return key(all).includes(key(line))
}
/** The user's own script: Piko plans pictures and sound around it and may not touch a word. */
async function planFromManuscript(b: Brief): Promise<ScenePlan> {
  const own = manuscriptText(b.video.idea.manuscript), lines = manuscriptLines(b.video.idea.manuscript), named = lines.some((l) => l.speaker)
  let hint = '', where = ''
  for (let i = 0; i < 2; i++) {
    const plan = await askPlan(b, `Der Nutzer hat das Skript selbst geschrieben. Mach daraus den Szenenplan.

${context(b)}

Skript des Nutzers:
${b.video.idea.manuscript}

- Gesprochen wird genau dieser Text, Wort für Wort, vollständig und in dieser Reihenfolge:
${named ? lines.map((l) => `${l.speaker}: ${l.text}`).join('\n') : own}
${named ? '- Der Name vor dem Doppelpunkt gehört in "speaker" und wird nicht gesprochen. Eine Szene hat genau einen Sprecher.\n' : ''}- Du teilst ihn auf Szenen auf und ergänzt nur Regie und Pausen in eckigen Klammern. Kein Wort dazu, keins weg, keins anders.
- Vorgaben des Nutzers zu Bild, Bewegung, Einblendung, Ton und Zeiten übernimmst du vollständig und inhaltlich unverändert. Du ersetzt, verharmlost oder streichst keine Handlung, keinen Gegenstand und kein Geräusch, auch nicht wegen möglicher Regeln einer Plattform. Der Nutzer kennt sie und entscheidet selbst; ein eigener Prüfer gibt ihm dazu Hinweise. Was fehlt, ergänzt du passend dazu.

${planRules(b)}

Antworte mit: ${shapeFor(b)}${hint}`)
    if (sameWording(plan.scenes.map((s) => s.text).join(' '), own) && (!named || assignSpeakers(plan, lines))) return plan
    const said = plan.scenes.map((s) => s.text).join(' '), lost = lines.find((l) => !holds(said, l.text))
    where = lost ? `Dieser Satz kam verändert zurück: „${lost.text}“.` : ''
    hint = `\n\n${where} Beim letzten Versuch hast du den Wortlaut verändert${named ? ' oder zwei Sprecher in eine Szene gelegt' : ''}. Übernimm ihn diesmal Zeichen für Zeichen.`
  }
  throw new Error(where ? `Die KI wollte dein Skript ändern, Piko hat das nicht übernommen. ${where} Versuch es noch einmal oder formuliere ihn selbst um.` : 'Piko hat deinen Wortlaut nicht sauber auf Szenen verteilt. Schreib vor jede gesprochene Zeile „Sprecher:“ und versuch es noch einmal.')
}

const planJSON = (p: ScenePlan): string =>
  JSON.stringify({ title: p.title, summary: p.summary, scenes: p.scenes.map((s) => ({ ...s, events: s.events.map(({ word, kind, what }) => ({ word, kind, what })) })) }, null, 1)

/** Changes a plan. With `keepWords` (own script, picture-only wishes) the spoken text stays as it is. */
export async function revisePlan(b: Brief, plan: ScenePlan, change: string, keepWords = false): Promise<ScenePlan> {
  const next = await askPlan(b, `Überarbeite diesen Szenenplan.

${context(b)}

Aktueller Plan:
${planJSON(plan)}

Das soll anders werden:
${change}

- Setz genau das um. Szenen, die davon nicht betroffen sind, bleiben Wort für Wort gleich und behalten ihre "id". Neue Szenen bekommen eine neue "id".
${keepWords ? '- Der gesprochene Text bleibt unverändert.\n' : ''}${b.video.idea.manuscript ? `- Das Skript stammt vom Nutzer. Was er zu Bild, Bewegung, Einblendung und Ton vorgibt, bleibt inhaltlich so, außer er will es oben anders. Nichts verharmlosen oder ersetzen.\n\nSkript des Nutzers:\n${b.video.idea.manuscript}` : `- ${lengthRule(b)}\n\n${rulesFor(b.profile)}`}

${planRules(b)}

Antworte mit dem ganzen Plan: ${shapeFor(b)}`)
  if (keepWords && !sameWording(next.scenes.map((s) => s.text).join(' '), plan.scenes.map((s) => s.text).join(' '))) {
    throw new Error('Dein Wortlaut wäre dabei verändert worden. Ändere den Text direkt in der Szene.')
  }
  if (keepWords && !assignSpeakers(next, plan.scenes)) throw new Error('Dabei wären zwei Sprecher in eine Szene geraten. Versuch es noch einmal.')
  return next
}

/** What to ask for when the plan is outside the wanted length, or ''. `seconds`: measured, else estimated. */
export function lengthChange(b: Brief, plan: ScenePlan, seconds?: number): string {
  const s = b.video.settings, have = seconds ?? estimateSeconds(plan, b.video.pace)
  const characters = plan.scenes.reduce((n, x) => n + spoken(x.text).length, 0)
  if (have < s.lengthMin) {
    return `Das Video ist mit etwa ${have.toFixed(0)} Sekunden zu kurz, Ziel sind mindestens ${s.lengthMin + 1}. Es fehlen rund ${Math.ceil(characters * ((s.lengthMin + 2) / have - 1))} gesprochene Zeichen. ` +
      MORE[b.profile.type]
  }
  if (have > s.lengthMax + 0.5) {
    return `Das Video ist mit etwa ${have.toFixed(0)} Sekunden zu lang, Ziel sind höchstens ${s.lengthMax}. Kürze rund ${Math.ceil(characters * (1 - (s.lengthMax - 1) / have))} gesprochene Zeichen. ` +
      'Streich zuerst doppelte Erklärungen, dann die schwächste Szene. Einstieg, Wendung und Schluss bleiben.'
  }
  return ''
}

export const fixText = (list: Finding[]): string => list.map((f) => `- ${f.text}${f.fix ? ` → ${f.fix}` : ''}`).join('\n')

// MARK: Upload

export async function writeUpload(b: Brief, plan: ScenePlan): Promise<{ texts: Partial<Record<Platform, UploadText>>; kids: boolean; kidsReason: string; mismatch: string }> {
  const l = findLanguage(b.video.settings.language), to = b.video.settings.platforms
  const raw = await askJSON({ modelID: taskModel('write'), signal: b.signal, prompt: `Schreib die Texte zum Hochladen dieses fertigen Videos.

${context(b)}

Gesprochen wird: ${plan.scenes.map((s) => spoken(s.text)).join(' ')}
Das Video in einem Satz: ${plan.summary.sentence}

Regeln:
- Sprache: ${l.language}. Ton wie der Kanal, keine Werbesprache, keine Emojis, höchstens ein Ausrufezeichen.
- Der Titel macht neugierig und verspricht nur, was das Video zeigt. Er verrät ${b.profile.type === 'facts' ? 'die Antwort' : b.profile.type === 'story' ? 'die Auflösung' : 'die Pointe'} nicht.${b.profile.type === 'facts' ? ' Quellen ergänzt Piko selbst in der Beschreibung.' : b.profile.type === 'story' ? ' Nichts klingt so, als wäre die Geschichte wirklich passiert.' : ''} Höchstens 70 Zeichen.
- TikTok: Beschreibung ein bis zwei Sätze. YouTube: zwei bis drei Sätze. Die Texte der Plattformen unterscheiden sich.
- Drei bis fünf passende Hashtags, keine Marken, kein #fyp, kein #viral.
- "kids": true, wenn sich das Video nach Thema, Sprache und Figuren hauptsächlich an Kinder unter 13 richtet. Eine gezeichnete Figur allein reicht nicht. Begründe in einem Satz auf Deutsch. Sei ehrlich, im Zweifel true.
- "mismatch": was an einem Titel nicht zum Video passt, sonst "".

Antworte mit: {${to.map((p) => `"${p}": {"title": "", "description": "", "hashtags": []}`).join(', ')}, "kids": false, "kidsReason": "", "mismatch": ""}` })
  const texts: Partial<Record<Platform, UploadText>> = {}
  for (const p of to) {
    const t = (raw[p] ?? {}) as Record<string, unknown>
    const title = strings(t.title).slice(0, 100)
    if (!title) throw new Error('Die Texte zum Hochladen sind unvollständig. Versuch es noch einmal.')
    texts[p] = { title, description: strings(t.description), hashtags: (Array.isArray(t.hashtags) ? t.hashtags : []).map((h) => '#' + strings(h).replace(/[#\s]+/g, '')).filter((h) => h.length > 1).slice(0, 5) }
  }
  return { texts, kids: raw.kids === true, kidsReason: strings(raw.kidsReason), mismatch: strings(raw.mismatch) }
}
