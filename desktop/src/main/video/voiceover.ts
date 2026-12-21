import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Agent } from '@shared/models'
import { CHARACTERS_PER_MINUTE, SUPERTONIC_LANGUAGES, type LocalVoice } from '@shared/api/video'
import { localVoiceModels, synthesize } from '../voice/service'
import { getSecret } from '../secrets'
import { qwenSupported } from '../voice/qwen'
import type { Approval, ToolContext, ToolSpec } from '../tools/registry'
import { displayForAgent, fileSafe, resolveAgentPath } from './paths'
import { duration } from './ffmpeg'

// VoiceoverTools.swift, `make_voiceover`: narration → audio files with an OpenAI, ElevenLabs or Piko voice, one file per
// segment (e.g. per scene), with each file's length so videos can be timed to the voice. The synthesis itself belongs to
// the voice module (synthesize); this tool plans, names the files and reports the lengths.

export const VOICEOVER_TOOL = 'make_voiceover'
const MAX_SEGMENTS = 60
const MAX_CHARACTERS = 60_000
const OPENAI_PER_MINUTE = 0.015
const DEFAULT_STYLE = 'Erzähle wie ein erfahrener Doku-Sprecher: ruhig, klar, warm und mit natürlichen Pausen. Nicht hektisch, nicht wie Werbung.'
const OPENAI_VOICES = ['alloy', 'ash', 'ballad', 'cedar', 'coral', 'echo', 'fable', 'marin', 'nova', 'onyx', 'sage', 'shimmer', 'verse']

type Engine = 'openai' | 'elevenlabs' | 'local'
interface Segment { name: string; text: string }
interface Plan { segments: Segment[]; folder: string; engine: Engine; voice: string; voiceName: string; style: string | null; characters: number; language: string; expressive: boolean }

const hasOpenAI = (): boolean => ['openai', 'openAIAPIKey'].some((a) => !!getSecret(a))
const hasEleven = (): boolean => ['elevenlabs', 'elevenLabsAPIKey', 'elevenLabs'].some((a) => !!getSecret(a))

/** "<engine>:<voice>" of the agent (Agent.voiceID). */
const own = (agent: Agent): { engine: string; voice: string } => {
  const [engine, ...rest] = agent.voiceID.split(':')
  return { engine: agent.voiceID ? engine : 'system', voice: rest.join(':') }
}

function segmentsOf(args: Record<string, unknown>): Segment[] {
  const raw = Array.isArray(args.segments) ? (args.segments as Record<string, unknown>[]) : []
  return raw.map((e) => ({ name: String(e?.name ?? '').trim() || 'Teil', text: String(e?.text ?? '').trim() })).filter((s) => s.text)
}

/** Which engine the call will use (without network): the asked one, else the agent's voice, else what has a key. */
function engineFor(args: Record<string, unknown>, agent: Agent): Engine {
  const wanted = String(args.engine ?? '')
  if (wanted === 'local' || wanted === 'voicestudio') return 'local'
  if (wanted === 'openai' || wanted === 'elevenlabs') return wanted
  const o = own(agent)
  if (o.engine === 'local' || agent.voiceStudio) return 'local'
  if (o.engine === 'openai' && hasOpenAI()) return 'openai'
  if (o.engine === 'elevenlabs' && hasEleven()) return 'elevenlabs'
  if (hasOpenAI()) return 'openai'
  if (hasEleven()) return 'elevenlabs'
  return 'local'
}

/** A Piko voice by name ("Alba", "Weiblich 3", "F3", "pocket-de/alba"), else the agent's own, else the first fitting one. */
function localVoice(text: string, agent: Agent, language: string): LocalVoice {
  // The voice module knows what runs here (Qwen3-TTS only on a Mac with Apple chip) and the user's own models.
  const models = localVoiceModels()
  const ordered = [...models.filter((m) => m.languages.length === 1 && m.languages[0] === language), ...models.filter((m) => m.languages.includes(language)), ...models]
  const all = ordered.flatMap((m) => m.voices)
  const wanted = text.trim()
  if (!wanted) {
    const o = own(agent)
    const mine = o.engine === 'local' ? all.find((v) => v.id === o.voice) : undefined
    return mine ?? ordered[0].voices[0]
  }
  if (wanted.includes('/')) { const full = all.find((v) => v.id === wanted); if (full) return full }
  const last = wanted.split('/').pop()!.toLowerCase()
  const match = all.find((v) => v.voiceID.toLowerCase() === last || v.name.toLowerCase() === last)
  if (!match) throw new Error(`Die Piko-Stimme „${text}“ gibt es nicht. Vorhanden: ` + [...new Set(all.map((v) => v.name))].sort().join(', '))
  return match
}

/** Language of the text, roughly (LocalVoices.language): German when unsure. */
function guessLanguage(text: string): string {
  const t = ` ${text.toLowerCase()} `
  const score = (words: string[]): number => words.reduce((n, w) => n + (t.split(` ${w} `).length - 1), 0)
  const scores: [string, number][] = [
    ['de', score(['der', 'die', 'das', 'und', 'ist', 'nicht', 'ich', 'du', 'ein', 'mit'])],
    ['en', score(['the', 'and', 'is', 'you', 'of', 'to', 'it', 'not', 'with', 'this'])],
    ['fr', score(['le', 'la', 'et', 'est', 'les', 'des', 'pas', 'vous', 'une', 'avec'])],
    ['es', score(['el', 'la', 'y', 'es', 'los', 'que', 'no', 'una', 'con', 'por'])],
    ['it', score(['il', 'e', 'che', 'non', 'una', 'per', 'sono', 'con', 'gli', 'della'])]
  ]
  scores.sort((a, b) => b[1] - a[1])
  return scores[0][1] > 0 ? scores[0][0] : 'de'
}

function plan(args: Record<string, unknown>, agent: Agent, workspace?: string): Plan {
  const segments = segmentsOf(args)
  if (!segments.length) throw new Error('Gib mindestens einen Abschnitt mit Text an.')
  if (segments.length > MAX_SEGMENTS) throw new Error(`Höchstens ${MAX_SEGMENTS} Abschnitte auf einmal.`)
  const characters = segments.reduce((n, s) => n + s.text.length, 0)
  if (characters > MAX_CHARACTERS) throw new Error(`Höchstens ${MAX_CHARACTERS} Zeichen auf einmal (etwa ${Math.floor(MAX_CHARACTERS / CHARACTERS_PER_MINUTE)} Minuten) – teil die Aufnahme auf mehrere Aufrufe auf.`)
  const folderText = String(args.folder ?? '').trim()
  const folder = resolveAgentPath(folderText || 'Sprecher', agent, workspace)
  const engine = engineFor(args, agent)
  if (engine === 'openai' && !hasOpenAI()) throw new Error('Für OpenAI-Stimmen fehlt der OpenAI-Key (Einstellungen).')
  if (engine === 'elevenlabs' && !hasEleven()) throw new Error('Für ElevenLabs-Stimmen fehlt der ElevenLabs-Key (Einstellungen).')
  const languageText = String(args.language ?? '').trim().toLowerCase()
  const language = SUPERTONIC_LANGUAGES.includes(languageText) ? languageText : guessLanguage(segments.map((s) => s.text).join(' '))
  const voiceText = String(args.voice ?? '').trim()
  const o = own(agent)
  let voice: string, voiceName: string
  if (engine === 'local') {
    const v = localVoice(voiceText, agent, language)
    voice = v.id; voiceName = v.name
  } else if (engine === 'elevenlabs') {
    // Names are resolved by the voice module; an id or name is passed through.
    voice = voiceText || (o.engine === 'elevenlabs' ? o.voice : '')
    voiceName = voiceText || voice || 'Standard'
  } else {
    const chosen = voiceText.toLowerCase()
    if (chosen && !OPENAI_VOICES.includes(chosen)) throw new Error(`Die OpenAI-Stimme „${voiceText}“ gibt es nicht. Möglich: ${OPENAI_VOICES.join(', ')}`)
    voice = chosen || (o.engine === 'openai' && o.voice ? o.voice : 'cedar')
    voiceName = voice
  }
  const expressive = args.emotional === true
  const style = String(args.style ?? '').trim()
  return { segments, folder, engine, voice, voiceName, style: style || (engine === 'openai' ? DEFAULT_STYLE : null), characters, language, expressive }
}

const engineName = (e: Engine): string => (e === 'elevenlabs' ? 'ElevenLabs' : e === 'local' ? 'Piko-Stimme' : 'OpenAI')
function priceText(p: Plan): string {
  if (p.engine === 'elevenlabs') return `etwa ${p.characters} ElevenLabs-Credits`
  if (p.engine === 'local') return 'gratis (Piko-Stimme auf diesem Computer)'
  return `etwa ${Math.max(0.01, (p.characters / CHARACTERS_PER_MINUTE) * OPENAI_PER_MINUTE).toFixed(2)} $ bei OpenAI`
}

function approvalFor(args: Record<string, unknown>, agent: Agent): Approval | null {
  if (agent.allowVoiceovers) return null
  // Piko's own voices cost nothing: no approval card.
  if (engineFor(args, agent) === 'local') return null
  let p: Plan
  try { p = plan(args, agent) } catch { return null } // run() reports the problem
  const minutes = Math.max(1, Math.ceil(p.characters / CHARACTERS_PER_MINUTE))
  let detail = `${p.segments.length} Abschnitt(e), ${p.characters} Zeichen (ca. ${minutes} Min.) · ${engineName(p.engine)}, Stimme ${p.voiceName} · ${priceText(p)}`
  if (p.expressive) detail += ' · mit Emotionen'
  return {
    title: `${agent.name} möchte eine Sprecheraufnahme machen`, detail,
    preview: p.segments.slice(0, 3).map((s) => `${s.name}: ${s.text.slice(0, 220)}`).join('\n\n')
  }
}

async function record(p: Plan, agent: Agent, ctx: ToolContext): Promise<string> {
  mkdirSync(p.folder, { recursive: true })
  const lines: string[] = []
  let total = 0
  for (const [i, s] of p.segments.entries()) {
    if (ctx.signal.aborted) throw new Error('Abgebrochen.')
    ctx.progress(`Abschnitt ${i + 1} von ${p.segments.length}: ${s.name}`)
    const ext = p.engine === 'local' ? '.m4a' : '.mp3'
    const outPath = join(p.folder, `${String(i + 1).padStart(2, '0')} ${fileSafe(s.name)}${ext}`)
    // The voice module reads the extra fields (style, language, expressive) when it supports them.
    const opts: Parameters<typeof synthesize>[2] & { style?: string; language?: string; expressive?: boolean } = {
      outPath, signal: ctx.signal, style: p.style ?? undefined, language: p.language, expressive: p.expressive
    }
    const file = await synthesize(s.text, `${p.engine}:${p.voice}`, opts)
    const seconds = (await duration(file)) ?? (s.text.length / CHARACTERS_PER_MINUTE) * 60
    total += seconds
    lines.push(`- ${displayForAgent(file, agent, ctx.workspace)} – ${seconds.toFixed(1)} s`)
  }
  let report = `Aufgenommen mit ${engineName(p.engine)}, Stimme ${p.voiceName}: ${p.segments.length} Datei(en), zusammen ${total.toFixed(1)} s.\n${lines.join('\n')}`
  if (p.engine === 'elevenlabs') report += `\nVerbraucht: etwa ${p.characters} ElevenLabs-Credits.`
  if (p.engine === 'openai') report += `\nKosten: etwa ${((total / 60) * OPENAI_PER_MINUTE).toFixed(3)} $.`
  report += '\nDer Nutzer sieht die Aufnahmen im Chat als Sprachnachrichten zum Abspielen.'
  return report
}

export const voiceoverTool: ToolSpec = {
  name: VOICEOVER_TOOL,
  group: 'voiceover',
  alwaysFlag: 'allowVoiceovers',
  description: 'Spricht Text als Sprecheraufnahme ein – mit einer OpenAI-, ElevenLabs- oder Piko-Stimme (läuft auf diesem Computer, gratis), z. B. für den Sprecher einer Doku, ' +
    'eines Erklärvideos oder Podcasts. Ein Abschnitt pro Szene ergibt je eine Datei; zurück kommen die Pfade und die Länge jeder Datei ' +
    'in Sekunden, damit du Szenen genau auf die Stimme schneiden kannst. Kostet Geld (OpenAI etwa 1–2 Cent pro Minute, ' +
    'ElevenLabs ein Credit pro Zeichen; Piko-Stimmen sind gratis); der Nutzer gibt es vorher frei. Schreib den Text so, wie er gesprochen werden soll ' +
    '(Zahlen und Abkürzungen ausgeschrieben, keine Markdown-Zeichen). Regieanweisungen gehören in eckige Klammern direkt in den Text ' +
    'und gelten für den folgenden Satz: [lacht], [kichert], [flüstert], [seufzt], [aufgeregt], [traurig], [ironisch], [nachdenklich] usw.; ' +
    'Pausen als [Pause], [kurze Pause], [lange Pause] oder [Pause 2s]. Piko liest sie nicht vor, sondern setzt sie um (Qwen3-TTS und ' +
    'ElevenLabs spielen sie, OpenAI nimmt sie als Anweisung, Pocket TTS und Supertonic machen nur die Pausen). Sparsam einsetzen, ' +
    'etwa eine Anweisung alle paar Sätze, an den Stellen, wo sie wirklich wirkt.',
  properties: {
    segments: {
      type: 'array', description: `Abschnitte in Reihenfolge, 1 bis ${MAX_SEGMENTS}; jeder wird eine eigene Datei`,
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'text'],
        properties: {
          name: { type: 'string', description: 'Kurzer Name, wird Teil des Dateinamens, z. B. „Intro“ oder „Szene 3“' },
          text: { type: 'string', description: 'Der gesprochene Text dieses Abschnitts' }
        }
      }
    },
    folder: { type: 'string', description: 'Zielordner, relativ zu deinem Ordner (bei Coding-Agenten zum Projekt), z. B. „Doku/Sprecher“' },
    engine: {
      type: 'string', enum: ['', 'openai', 'elevenlabs', 'local'],
      description: 'Anbieter; leer = deine eingestellte Stimme, sonst OpenAI (günstig), sonst ElevenLabs; local = Piko-Stimmen auf diesem Computer (gratis: Pocket TTS Deutsch/English mit 19 sehr natürlichen Stimmen, Kokoro English mit 28 Stimmen, Supertonic-3 mit 31 Sprachen' + (qwenSupported ? ', auf dem Mac auch Qwen3-TTS mit Emotionen nach Anweisung' : '') + ')'
    },
    voice: { type: 'string', description: 'OpenAI: Stimmenname (cedar, marin, onyx, ash, ballad …); ElevenLabs: Name oder ID einer Stimme aus dem Konto; Piko: ' + (qwenSupported ? 'Qwen3-TTS Stimmdesign „Lena“, „Sophie“, „Clara“, „Jonas“, „Felix“, „Thomas“ oder „Eigene Stimme“, Qwen3-TTS „Ryan“, „Aiden“ …, ' : '') + 'Pocket TTS „Alba“, „Anna“, „Marius“, „Javert“, „George“ …, Kokoro English „Heart“, „Bella“, „Emma“, „Michael“, „Fable“ …, Supertonic „Weiblich 1“ bis „Männlich 5“; leer = Standard' },
    language: { type: 'string', description: 'Nur Piko-Stimmen: Sprache als Code (de, en, fr …); leer = erkennt Piko am Text' },
    style: { type: 'string', description: 'OpenAI und Qwen3-TTS (Piko): wie gesprochen wird, auch Emotionen, z. B. „Ruhiger, tiefer Doku-Erzähler, langsam, mit Pausen an Spannungsstellen“; leer = natürlich erzählend' },
    emotional: { type: 'boolean', description: 'Mit Emotionen sprechen: OpenAI spielt die Gefühle des Textes, ElevenLabs nimmt Eleven v4, Qwen3-TTS spielt die Gefühle, Pocket TTS spricht lebendiger; Supertonic kann das nicht.' }
  },
  summary(args) {
    const n = Array.isArray(args.segments) ? args.segments.length : 0
    return { icon: 'audio-waveform', text: n === 1 ? 'Nimmt den Sprecher auf' : `Nimmt den Sprecher auf (${n} Abschnitte)` }
  },
  approval: approvalFor,
  async run(args, ctx) {
    return record(plan(args, ctx.agent, ctx.workspace), ctx.agent, ctx)
  }
}

/** For the system prompt of agents with voiceovers (VoiceoverTools.promptHint). */
export function voiceoverHint(viaClaudeCode: boolean): string {
  const tool = viaClaudeCode ? 'mcp__piko__' + VOICEOVER_TOOL : VOICEOVER_TOOL
  return `Sprecher: Mit ${tool} sprichst du Text mit einer echten KI-Stimme ein (OpenAI günstig, ElevenLabs am natürlichsten, Piko-Stimmen gratis auf diesem Computer). ` +
    'Teil den Text nach Szenen in Abschnitte; die zurückgegebenen Längen nimmst du als Szenenlängen. ' +
    'Nimm zuerst einen kurzen Abschnitt als Probe auf, wenn die Stimme noch nicht feststeht, und erst nach dem OK des Nutzers alles. ' +
    'Sprecherskripte schreibst du mit Regieanweisungen in eckigen Klammern im Fließtext, z. B. „[aufgeregt] Das glaubt ihr nicht! ' +
    '[Pause] [flüstert] Aber es stimmt.“ – auch wenn du ein Skript nur im Chat zeigst, damit der Nutzer es direkt einsprechen kann.'
}
