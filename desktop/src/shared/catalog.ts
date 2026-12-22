// Models, providers and character traits (Piko/Models/ModelCatalog.swift + AgentTrait.swift).
// Pure data and functions: usable in the main process and in the window alike (no Electron imports).

export type Provider = 'anthropic' | 'openai' | 'claudeCode'

export const providers: Provider[] = ['anthropic', 'openai', 'claudeCode']
/** Providers billed per token through an API key; "Claude (Abo)" uses the Claude Code login instead. */
export const keyedProviders: Provider[] = ['anthropic', 'openai']

export const providerInfo: Record<Provider, { displayName: string; companyName: string; keyPlaceholder: string; consoleURL: string; usesAPIKey: boolean; secretAccount: string }> = {
  anthropic: { displayName: 'Claude', companyName: 'Anthropic', keyPlaceholder: 'sk-ant-…', consoleURL: 'https://console.anthropic.com/settings/keys', usesAPIKey: true, secretAccount: 'anthropic' },
  openai: { displayName: 'OpenAI', companyName: 'OpenAI', keyPlaceholder: 'sk-…', consoleURL: 'https://platform.openai.com/api-keys', usesAPIKey: true, secretAccount: 'openai' },
  claudeCode: { displayName: 'Claude (Abo)', companyName: 'Claude Code', keyPlaceholder: '', consoleURL: 'https://claude.ai/settings/usage', usesAPIKey: false, secretAccount: '' }
}

export interface LongPrompt { threshold: number; input: number; output: number; cacheRead: number }

/** One selectable model card. Ratings are 1–5 dots (power, speed, thrift). Prices in USD per 1M tokens. */
export interface AIModel {
  id: string
  provider: Provider
  /** Model line shown on the card ("Opus"); `version` is picked in the card's menu ("5.5"). */
  family: string
  version: string
  blurb: string
  colorHex: string
  power: number
  speed: number
  thrift: number
  inputPerMTok: number
  outputPerMTok: number
  /** Reads from the prompt cache. Writes cost 1.25× input (5-minute cache). */
  cacheReadPerMTok: number
  contextWindow: number
  /** Above this prompt size the long-context price applies. */
  longPrompt?: LongPrompt
}

export const modelName = (m: AIModel): string => (m.version ? `${m.family} ${m.version}` : m.family)

export function modelCost(m: AIModel, t: { inputTokens: number; outputTokens: number; cacheWriteTokens?: number; cacheReadTokens?: number }): number {
  const cw = t.cacheWriteTokens ?? 0, cr = t.cacheReadTokens ?? 0
  let inP = m.inputPerMTok, outP = m.outputPerMTok, readP = m.cacheReadPerMTok
  if (m.longPrompt && t.inputTokens + cw + cr > m.longPrompt.threshold) { inP = m.longPrompt.input; outP = m.longPrompt.output; readP = m.longPrompt.cacheRead }
  const per = 1 / 1_000_000
  return t.inputTokens * inP * per + cw * inP * 1.25 * per + cr * readP * per + t.outputTokens * outP * per
}

/** Typical answer: ~2,000 tokens in, ~800 out. */
export const typicalAnswerCost = (m: AIModel): number => modelCost(m, { inputTokens: 2000, outputTokens: 800 })

type Row = [id: string, family: string, version: string, blurb: string, color: string, power: number, speed: number, thrift: number,
  input: number, output: number, cacheRead: number, context: number, long?: [number, number, number, number]]

const mk = (provider: Provider) => (r: Row): AIModel => ({
  id: r[0], provider, family: r[1], version: r[2], blurb: r[3], colorHex: r[4], power: r[5], speed: r[6], thrift: r[7],
  inputPerMTok: r[8], outputPerMTok: r[9], cacheReadPerMTok: r[10], contextWindow: r[11],
  longPrompt: r[12] ? { threshold: r[12][0], input: r[12][1], output: r[12][2], cacheRead: r[12][3] } : undefined
})

// Claude prices as of Dec 2026 (Anthropic first-party API). Newest version of each line comes first.
export const claudeAPI: AIModel[] = ([
  ['claude-fable-5-2', 'Fable', '5.2', 'Am stärksten. Für schwere, lange Aufgaben.', '#B48CFF', 5, 2, 1, 8, 40, 0.2, 1_000_000],
  ['claude-fable-5-1', 'Fable', '5.1', 'Vorgänger von Fable 5.2, teurer.', '#B48CFF', 5, 2, 1, 10, 50, 1.0, 1_000_000],
  ['claude-fable-5', 'Fable', '5', 'Erstes Fable-Modell.', '#B48CFF', 5, 2, 1, 10, 50, 1.0, 1_000_000],
  ['claude-opus-5-6', 'Opus', '5.6', 'Stark und gründlich.', '#6FA8FF', 4, 3, 2, 4, 20, 0.2, 1_000_000],
  ['claude-opus-5-5', 'Opus', '5.5', 'Vorgänger von Opus 5.6, gleicher Preis.', '#6FA8FF', 4, 3, 2, 4, 20, 0.2, 1_000_000],
  ['claude-opus-5', 'Opus', '5', 'Ältere Generation, teurer.', '#6FA8FF', 4, 3, 2, 5, 25, 0.5, 1_000_000],
  ['claude-opus-4-8', 'Opus', '4.8', 'Ältere Generation.', '#6FA8FF', 4, 3, 2, 5, 25, 0.5, 1_000_000],
  ['claude-opus-4-7', 'Opus', '4.7', 'Ältere Generation.', '#6FA8FF', 4, 3, 2, 5, 25, 0.5, 1_000_000],
  ['claude-opus-4-6', 'Opus', '4.6', 'Ältere Generation.', '#6FA8FF', 3, 3, 2, 5, 25, 0.5, 1_000_000],
  ['claude-sonnet-5-6', 'Sonnet', '5.6', 'Schnell. Für den Alltag.', '#4FD1C5', 3, 4, 3, 2, 10, 0.1, 1_000_000],
  ['claude-sonnet-5-5', 'Sonnet', '5.5', 'Vorgänger von Sonnet 5.6, gleicher Preis.', '#4FD1C5', 3, 4, 3, 2, 10, 0.1, 1_000_000],
  ['claude-sonnet-5', 'Sonnet', '5', 'Ältere Generation.', '#4FD1C5', 3, 4, 3, 2, 10, 0.2, 1_000_000],
  ['claude-sonnet-4-6', 'Sonnet', '4.6', 'Ältere Generation.', '#4FD1C5', 3, 4, 2, 3, 15, 0.3, 1_000_000],
  ['claude-haiku-5-5', 'Haiku', '5.5', 'Am schnellsten, verbraucht am wenigsten.', '#7CE38B', 2, 5, 5, 0.1, 0.5, 0.01, 1_000_000, [100_000, 0.5, 2.5, 0.05]],
  ['claude-haiku-4-5', 'Haiku', '4.5', 'Ältere Generation.', '#7CE38B', 2, 5, 4, 1, 5, 0.1, 200_000]
] as Row[]).map(mk('anthropic'))

// OpenAI prices as of Dec 2026 (Standard tier). Prompts above 272K tokens: the "Long" rates.
export const openAI: AIModel[] = ([
  ['gpt-6.3-astra', 'Astra', '6.3', 'OpenAIs stärkstes Modell. Für schwere Aufgaben.', '#FFB86B', 5, 2, 1, 8, 40, 0.40, 1_050_000, [272_000, 16, 60, 0.80]],
  ['gpt-6.2-astra', 'Astra', '6.2', 'Vorgänger von Astra 6.3, gleicher Preis.', '#FFB86B', 5, 2, 1, 8, 40, 0.40, 400_000, [272_000, 16, 60, 0.80]],
  ['gpt-6-astra', 'Astra', '6', 'Erstes Astra-Modell, teurer.', '#FFB86B', 4, 2, 1, 10, 50, 1.00, 400_000, [272_000, 20, 75, 2.00]],
  ['gpt-6.2-sol', 'Sol', '6.2', 'Ausgewogen zwischen Können und Preis.', '#FFD84D', 4, 3, 3, 2, 10, 0.10, 1_050_000, [272_000, 4, 15, 0.20]],
  ['gpt-6.1-sol', 'Sol', '6.1', 'Vorgänger von Sol 6.2, gleicher Preis.', '#FFD84D', 4, 3, 3, 2, 10, 0.10, 400_000, [272_000, 4, 15, 0.20]],
  ['gpt-6-sol', 'Sol', '6', 'Erstes Sol-Modell.', '#FFD84D', 3, 3, 3, 2, 10, 0.20, 400_000, [272_000, 4, 15, 0.40]],
  ['gpt-5.6-sol', 'Sol', '5.6', 'Ältere Generation, teurer.', '#FFD84D', 3, 3, 2, 5, 30, 0.50, 400_000, [272_000, 10, 45, 1.00]],
  ['gpt-6.1-terra', 'Terra', '6.1', 'Schnell und günstig. Für den Alltag.', '#6FD6A8', 3, 4, 4, 1, 5, 0.05, 1_050_000, [272_000, 2, 7.50, 0.10]],
  ['gpt-5.6-terra', 'Terra', '5.6', 'Ältere Generation, teurer.', '#6FD6A8', 3, 4, 3, 2, 12, 0.20, 400_000, [272_000, 4, 18, 0.40]],
  ['gpt-6-luna', 'Luna', '6', 'Am günstigsten. Für viele kleine Fragen.', '#B9C6FF', 2, 5, 5, 0.10, 0.50, 0.01, 1_050_000, [272_000, 0.20, 0.75, 0.02]],
  ['gpt-5.6-luna', 'Luna', '5.6', 'Ältere Generation, doppelt so teuer.', '#B9C6FF', 2, 5, 4, 0.20, 1.20, 0.02, 400_000, [272_000, 0.40, 1.80, 0.04]],
  ['gpt-5.5', 'GPT', '5.5', 'Ältere Generation ohne Beinamen.', '#C9CED6', 3, 3, 2, 5, 30, 0.50, 400_000, [272_000, 10, 45, 1.00]],
  ['gpt-5.4', 'GPT', '5.4', 'Ältere Generation ohne Beinamen.', '#C9CED6', 3, 3, 2, 2.50, 15, 0.25, 400_000, [272_000, 5, 22.50, 0.50]],
  ['gpt-5.2', 'GPT', '5.2', 'Ältere Generation ohne Beinamen.', '#C9CED6', 3, 3, 2, 1.75, 14, 0.175, 272_000]
] as Row[]).map(mk('openai'))

export const subscriptionPrefix = 'abo:'

/** Claude (Abo): the same Claude models through the local Claude Code login. No per-token price. */
export const claudeSubscription: AIModel[] = claudeAPI.map((m) => ({
  ...m, id: subscriptionPrefix + m.id, provider: 'claudeCode', inputPerMTok: 0, outputPerMTok: 0, cacheReadPerMTok: 0,
  contextWindow: Math.min(m.contextWindow, 200_000), longPrompt: undefined
}))

/** Models that need a newer Claude Code, and the one an older Claude Code runs instead. */
const claudeCodeNeeds: Record<string, { version: string; instead: string }> = {
  'claude-opus-5-6': { version: '2.1.354', instead: 'claude-opus-5-5' },
  'claude-sonnet-5-6': { version: '2.1.354', instead: 'claude-sonnet-5-5' }
}
/** The Claude Code version all models in the list work with. */
export const claudeCodeForAllModels = '2.1.354'

/** Is this `claude --version` output older than `wanted`? Unknown versions count as new enough. */
export function claudeCodeOlderThan(version: string | null, wanted: string): boolean {
  const have = version?.match(/(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number)
  if (!have) return false
  const want = wanted.split('.').map(Number)
  const i = have.findIndex((n, k) => n !== want[k])
  return i >= 0 && have[i] < want[i]
}

/** The model (without prefix) this Claude Code version can run for the chosen one. */
export function claudeCodeModel(id: string, version: string | null): string {
  const need = claudeCodeNeeds[id]
  return need && claudeCodeOlderThan(version, need.version) ? need.instead : id
}

export const codexModels: AIModel[] = openAI.map((m) => ({ ...m, id: 'codex:' + m.id, inputPerMTok: 0, outputPerMTok: 0, cacheReadPerMTok: 0, longPrompt: undefined }))
export const allModels: AIModel[] = [...claudeAPI, ...openAI, ...claudeSubscription, ...codexModels]
export const isCodexModel = (id: string): boolean => id === 'codex:default' || codexModels.some((m) => m.id === id)
export const autoID = 'auto'
export const codexChatID = 'codex:default'
export const defaultModelID = 'claude-sonnet-5-6'

export const modelFor = (id: string): AIModel | undefined => allModels.find((m) => m.id === id)

/** Ids from earlier versions of Piko → current ids. */
export function migratedModelID(id: string): string {
  const legacy: Record<string, string> = { 'cc-opus': 'abo:claude-opus-5-6', 'cc-sonnet': 'abo:claude-sonnet-5-6', 'cc-haiku': 'abo:claude-haiku-5-5' }
  return legacy[id] ?? id
}

/** The concrete model for a fixed choice; "Auto" falls back to `preferredDefault` (setting "defaultModelID"). */
export function resolveModel(id: string, preferredDefault?: string | null): string {
  if (id === codexChatID || modelFor(id)) return id
  const p = migratedModelID(preferredDefault || defaultModelID)
  return modelFor(p) ? p : defaultModelID
}

/** Auto: light, normal or strong model of the preferred provider for one message (free local heuristic). */
export function routeModel(text: string, preferred: Provider, needsTools: boolean): { id: string; reason: string } {
  const lower = text.toLowerCase()
  const heavy = ['analys', 'strategie', 'konzept', 'architektur', 'programmier', 'code', 'debug', 'fehler im', 'beweis', 'vergleich', 'recherch',
    'ausführlich', 'detailliert', 'schritt für schritt', 'bewerte', 'entwirf', 'entwickle', 'optimier', 'businessplan', 'gutachten', 'aufsatz', 'essay']
  const toolWords = ['speicher', 'datei', 'merk', 'such', 'lies', 'ordner', 'frag ', 'agent', 'leg ', 'erstell', 'lösch']
  let tier: number, reason: string
  if (text.length > 1500 || lower.includes('```') || heavy.some((w) => lower.includes(w))) { tier = 2; reason = 'anspruchsvoll' }
  else if (text.length < 140 && !needsTools && !toolWords.some((w) => lower.includes(w))) { tier = 0; reason = 'kurz & einfach' }
  else { tier = 1; reason = 'normal' }
  const ladder: Record<Provider, string[]> = {
    anthropic: ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6'],
    openai: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol'],
    claudeCode: ['abo:claude-haiku-5-5', 'abo:claude-sonnet-5-6', 'abo:claude-opus-5-6']
  }
  return { id: ladder[preferred][tier], reason }
}

export function modelDisplayName(id: string): string {
  if (id === autoID) return 'Auto'
  if (id === codexChatID) return 'Codex · ChatGPT-Abo'
  const m = modelFor(id)
  if (!m) return id
  return m.provider === 'claudeCode' || isCodexModel(id) ? `${modelName(m)} · Abo` : modelName(m)
}

export const providerFor = (id: string): Provider => id === codexChatID ? 'openai' : modelFor(id)?.provider ?? 'anthropic'
export const contextWindowFor = (id: string, preferredDefault?: string | null): number => modelFor(resolveModel(id, preferredDefault))?.contextWindow ?? 1_000_000
/** The API model id without the "abo:" prefix. */
export const apiModelID = (id: string): string => (id.startsWith(subscriptionPrefix) ? id.slice(subscriptionPrefix.length) : id)

// MARK: - Character traits (AgentTrait.swift)

export type AgentTrait = 'brief' | 'detailed' | 'offersHelp' | 'asksBack' | 'casual' | 'simple' | 'humor' | 'direct'

export const agentTraits: AgentTrait[] = ['brief', 'detailed', 'offersHelp', 'asksBack', 'casual', 'simple', 'humor', 'direct']

export const traitInfo: Record<AgentTrait, { label: string; icon: string; opposite?: AgentTrait; instruction: string }> = {
  brief: { label: 'Kurze Antworten', icon: 'text-select', opposite: 'detailed',
    instruction: 'Antworte kurz: meist ein bis drei Sätze, ohne Einleitung und ohne Wiederholungen. Nur wenn der Nutzer mehr möchte, wirst du ausführlicher.' },
  detailed: { label: 'Ausführlich', icon: 'text', opposite: 'brief',
    instruction: 'Antworte gründlich und ausführlich, mit Hintergründen, Beispielen und klarer Gliederung.' },
  offersHelp: { label: 'Bietet an, es selbst zu machen', icon: 'hand',
    instruction: 'Wenn der Nutzer etwas wissen oder erledigt haben möchte, das du mit deinen Werkzeugen selbst tun kannst (im Web suchen, eine Seite oder App öffnen, eine Erinnerung oder einen Termin anlegen, etwas am Computer einstellen), frag zuerst kurz: „Soll ich das für dich machen? Sonst erkläre ich dir, wie es geht.“ Sagt er ja, erledige es direkt mit deinen Werkzeugen und sag knapp, was du getan hast. Bei klaren Aufträgen („mach …“, „erstell …“, „such …“) fragst du nicht nach, sondern handelst sofort.' },
  asksBack: { label: 'Fragt bei Unklarem nach', icon: 'message-circle-question',
    instruction: 'Ist eine Bitte unklar oder fehlen wichtige Angaben, stell eine kurze Rückfrage, statt zu raten.' },
  casual: { label: 'Locker & per Du', icon: 'smile', instruction: 'Sprich locker und freundlich, duze den Nutzer, wie ein guter Bekannter.' },
  simple: { label: 'Einfach erklärt', icon: 'lightbulb', instruction: 'Erkläre einfach und ohne Fachbegriffe, so dass es jeder versteht.' },
  humor: { label: 'Mit Humor', icon: 'drama', instruction: 'Antworte mit einer Prise Humor, solange es zur Situation passt.' },
  direct: { label: 'Ehrlich & direkt', icon: 'message-circle-warning', instruction: 'Sei ehrlich und direkt: sag klar, wenn etwas keine gute Idee ist, statt drumherum zu reden.' }
}

/** Known traits of an agent (unknown raw values are dropped, like the Swift getter). */
export const traitsOf = (raw: string[]): AgentTrait[] => raw.filter((t): t is AgentTrait => t in traitInfo)

/** Toggles a trait; picking one drops its opposite. */
export function toggleTrait(raw: string[], t: AgentTrait): string[] {
  if (raw.includes(t)) return raw.filter((x) => x !== t)
  const opp = traitInfo[t].opposite
  return [...raw.filter((x) => x !== opp), t]
}
