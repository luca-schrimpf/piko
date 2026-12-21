import { REFINE_MODEL, findLanguage, formatLabel, lengthText, styleText, type RefineKind, type Refinement, type TikTokProject } from '@shared/api/video'
import { complete } from '../runtime/service'

// "Mit KI schärfen": one small model call that turns a rough topic or part idea into a sharper one, with a hook and an
// ending in mind. Runs on Sonnet through the Claude subscription first (a short text, so it barely touches the limit).
// Nothing is saved here; the window shows the proposal and the user takes it or not.

const SYSTEM = 'Du bist eine erfahrene TikTok-Redakteurin. Du schärfst Ideen für kurze Videos, damit am Ende gute Videos ' +
  'entstehen: ein Anfang, bei dem niemand weiterwischt, ein klarer Kern und ein Schluss, der sitzt. Du bleibst beim Kern ' +
  'des Nutzers und erfindest keine neue Richtung. Du schreibst Deutsch, kurz und ohne Fachjargon. ' +
  'Du antwortest nur mit JSON, ohne Codeblock und ohne Text davor oder danach.'

function context(p: TikTokProject): string {
  const l = findLanguage(p.language)
  const lines = [`- Projektname: ${p.name}`, `- Sprache der Videos: ${l.language} (${l.country})`]
  if (p.setupStep > 3 || p.setupComplete) lines.push(`- Stil: ${styleText(p)}; Format ${formatLabel(p.format)}`)
  if (p.setupStep > 4 || p.setupComplete) lines.push(`- Länge: ${lengthText(p)}`)
  return lines.join('\n')
}

function topicPrompt(p: TikTokProject, text: string): string {
  return `Schärfe das Thema dieses TikTok-Accounts.

${context(p)}
- Grobes Thema vom Nutzer: ${text.trim() || '(noch leer – leite es aus dem Projektnamen ab)'}

Schreib das Thema neu, in zwei bis vier Sätzen, so dass ein Autor sofort weiß:
- worum es genau geht und für wen (Zielgruppe),
- welcher Ton passt,
- was jedes Video wiedererkennbar macht (ein wiederkehrendes Muster der Serie),
- wie die Videos typischerweise anfangen (Art des Hooks) und enden (Pointe, Twist oder Rückbezug zum Anfang).

Dazu bis zu drei kurze Tipps oder Rückfragen, die das Projekt noch besser machen würden.

Antworte genau so:
{"text": "<das geschärfte Thema>", "tips": ["<Tipp 1>", "<Tipp 2>"]}`
}

function ideaPrompt(p: TikTokProject, text: string, partNumber: number): string {
  const own = p.scriptMode === 'own'
  return `Schärfe die Idee für Part ${partNumber} dieser TikTok-Serie.

${context(p)}
- Thema des Accounts: ${p.topic}
- ${own ? 'Skript oder Idee' : 'Idee'} vom Nutzer: ${text.trim()}

${own
    ? 'Der Nutzer schreibt seine Skripte selbst. Lass seinen Text so weit wie möglich stehen; verbessere nur den ersten Satz (Hook) und den Schluss, wenn sie schwach sind, und kürze, was die Länge sprengt.'
    : 'Schreib die Idee neu, in drei bis fünf Sätzen: zuerst der Hook (der erste gesprochene Satz, konkret und überraschend, kein „Heute zeige ich euch“), dann zwei bis drei konkrete Fakten oder Handlungsschritte, zum Schluss das Ende (Pointe, Twist oder ein Rückbezug zum Hook, damit das Video loopt).'}

Dazu bis zu drei kurze Tipps, was das Video noch stärker macht.

Antworte genau so:
{"text": "<die geschärfte Idee>", "tips": ["<Tipp 1>", "<Tipp 2>"]}`
}

function voicePrompt(p: TikTokProject, text: string): string {
  const l = findLanguage(p.language)
  return `Schärfe die Beschreibung einer Sprecherstimme. Ein Sprachmodell (Qwen3-TTS Stimmdesign) erzeugt die Stimme allein aus
dieser Beschreibung; sie gilt für alle Videos des Projekts, damit die Stimme immer gleich klingt.

- Projektname: ${p.name}
- Thema: ${p.topic || '(noch keins)'}
- Sprache der Videos: ${l.language} (${l.country})
- Wunsch vom Nutzer: ${text.trim() || '(noch leer – schlag eine Stimme vor, die zum Thema passt)'}

Schreib die Beschreibung neu: ein bis drei kurze Sätze, höchstens 300 Zeichen, konkret und hörbar statt blumig. Nenne:
- Geschlecht und ungefähres Alter,
- Stimmlage und Klang (z. B. tief, hell, warm, rau, klar, hauchig),
- Tempo und Art zu sprechen (z. B. ruhig erzählend, energiegeladen, verschwörerisch),
- Grundstimmung,
- Sprache und Akzent (bei Deutsch: Muttersprache, akzentfreies Hochdeutsch, außer der Nutzer will einen Akzent).
Bleib beim Wunsch des Nutzers, ergänze nur, was fehlt. Keine Namen echter Personen, keine Regieanweisungen für einzelne Sätze.

Dazu bis zu drei kurze Tipps, z. B. was zur Zielgruppe passt.

Antworte genau so:
{"text": "<die geschärfte Beschreibung>", "tips": ["<Tipp 1>", "<Tipp 2>"]}`
}

/** The JSON object in the answer, tolerant of a code fence or a sentence around it. */
export function parseRefinement(answer: string): Refinement | null {
  const start = answer.indexOf('{'), end = answer.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const raw = JSON.parse(answer.slice(start, end + 1)) as { text?: unknown; tips?: unknown }
    const text = typeof raw.text === 'string' ? raw.text.trim() : ''
    if (!text) return null
    const tips = Array.isArray(raw.tips) ? raw.tips.filter((t): t is string => typeof t === 'string' && !!t.trim()).map((t) => t.trim()).slice(0, 3) : []
    return { text, tips }
  } catch { return null }
}

export async function refine(kind: RefineKind, project: TikTokProject, text: string, partNumber = 1): Promise<Refinement> {
  if (kind === 'idea' && !text.trim()) throw new Error('Schreib zuerst kurz deine Idee auf.')
  const prompt = kind === 'topic' ? topicPrompt(project, text) : kind === 'voice' ? voicePrompt(project, text) : ideaPrompt(project, text, partNumber)
  const answer = await complete({ system: SYSTEM, prompt, modelID: REFINE_MODEL, prefer: 'abo', maxTokens: 1500 })
  const found = parseRefinement(answer)
  if (!found) throw new Error('Die KI hat keinen brauchbaren Vorschlag geliefert. Versuch es noch einmal.')
  return found
}
