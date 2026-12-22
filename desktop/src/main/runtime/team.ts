import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Agent } from '@shared/models'
import { newAgent, newChat, newMessage } from '@shared/models'
import type { TeamMember, TeamRun } from '@shared/api/runtime'
import { modelFor, providerFor, subscriptionPrefix } from '@shared/catalog'
import { getSecret } from '../secrets'
import { workspaceOf } from '../library/workspace'
import { resolveSkills } from '../library/skills'
import * as claudeCode from './clients/claudeCode'
import { blockReason } from './budget'
import { fileSafe, helperPrompt, leadPrompt, stepPrompt } from './internal'
import { scratchStore } from './store'
import { Cancelled, ToolError, argsOf, errorText, type ToolCall } from './types'
import { fiveHourUse, weeklyUse } from './usage'
import * as S from './state'
import { isRoute, prepare, run, save, type Row, type RunCtx } from './engine'

// Teams (start_team) and Arbeitsketten (start_chain) of short-lived helpers (Team.swift), and which model does which work.

// MARK: Model choice (ModelPick)

export type Level = 'leicht' | 'normal' | 'stark'
const claudeIDs: Record<Level, string> = { leicht: 'claude-haiku-5-5', normal: 'claude-sonnet-5-6', stark: 'claude-opus-5-6' }
const openAIIDs: Record<Level, string> = { leicht: 'gpt-6-luna', normal: 'gpt-6.1-terra', stark: 'gpt-6.2-sol' }
const levelOf = (raw: unknown, fallback: Level): Level => (raw === 'leicht' || raw === 'normal' || raw === 'stark' ? raw : fallback)

/** From this use of the 5-hour window on, teams run at most two helpers at once. */
const busyLimit = 0.7
/** From this use on, the subscription counts as used up and an API key takes over (if there is one). */
const fullLimit = 0.95

export const subscriptionUsable = (): boolean => claudeCode.isInstalled() && fiveHourUse() < fullLimit && weeklyUse() < 0.98

/** The model for a level: Claude (Abo) when it works, else Claude or OpenAI with an API key. */
export function modelForLevel(level: Level): string {
  if (subscriptionUsable()) return subscriptionPrefix + claudeIDs[level]
  if (getSecret('anthropic')) return claudeIDs[level]
  if (getSecret('openai')) return openAIIDs[level]
  // Nothing else is set up: the Abo variant fails with a clear hint in `prepare`.
  return subscriptionPrefix + claudeIDs[level]
}

/** A Claude API model → its Abo variant, as long as the subscription has room. */
export function preferSubscription(id: string): string {
  if (modelFor(id)?.provider !== 'anthropic' || !subscriptionUsable() || !modelFor(subscriptionPrefix + id)) return id
  return subscriptionPrefix + id
}

// MARK: Shared

const minHelpers = 2, maxHelpers = 5, minSteps = 2, maxSteps = 8
/** An earlier step's result is cut to this many characters in a later step's task (the full text is in its file). */
const carryLimit = 24_000

const today = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

interface Part { name: string; task: string; level: Level; skills: string[] }
function partsOf(raw: unknown): Part[] {
  return ((Array.isArray(raw) ? raw : []) as Record<string, unknown>[]).map((e) => ({
    name: String(e?.name ?? '').trim(), task: String(e?.task ?? '').trim(), level: levelOf(e?.level, 'normal'),
    skills: Array.isArray(e?.skills) ? (e.skills as unknown[]).map(String) : []
  })).filter((p) => p.name && p.task)
}

function member(p: { name: string; task: string; modelID: string; skills: string[] }): TeamMember {
  return { id: crypto.randomUUID(), name: p.name, task: p.task, modelID: p.modelID, skills: p.skills, state: { kind: 'queued' }, step: null }
}

function mark(owner: string, index: number | null, state: TeamMember['state']): void {
  const team = S.teams.get(owner)
  if (!team) return
  if (index === null) team.lead = { ...team.lead, state }
  else if (team.members[index]) team.members[index] = { ...team.members[index], state }
  S.emit(owner)
}
const stateOfMember = (owner: string, index: number | null): TeamMember['state'] | null => {
  const t = S.teams.get(owner)
  if (!t) return null
  return index === null ? t.lead.state : t.members[index]?.state ?? null
}

/** Runs one helper (or the lead, `index` null) in memory and returns its answer and what it cost. */
async function runMember(m: TeamMember, index: number | null, prompt: string, message: string, folder: string, colorHex: string, ctx: RunCtx): Promise<{ text: string; cost: number }> {
  const helper: Agent = newAgent({
    id: m.id, name: m.name, role: index === null ? 'Teamleitung' : 'Helfer im Team', systemPrompt: prompt, colorHex, modelID: m.modelID,
    monthlyBudgetUSD: 0, webSearch: true, allowWrites: true, skills: m.skills, workspaceFolder: folder
  })
  // Helpers never touch the real store: no sidebar entry, nothing left over after a crash.
  const store = scratchStore()
  const chat = newChat({ agentId: helper.id, title: 'Auftrag' })
  store.addChat(chat)
  store.put(newMessage({ chatId: chat.id, role: 'user', text: message }))
  S.helpers.set(helper.id, { owner: ctx.owner, index })
  try {
    if (ctx.signal.aborted) { mark(ctx.owner, index, { kind: 'failed', reason: 'abgebrochen' }); return { text: `${m.name}: abgebrochen.`, cost: 0 } }
    const route = prepare(helper, message)
    if (!isRoute(route)) { mark(ctx.owner, index, { kind: 'failed', reason: route.message }); return { text: `${m.name}: ${route.message}`, cost: 0 } }
    mark(ctx.owner, index, { kind: 'working' })
    S.setMood(helper.id, 'thinking')
    const { outcome } = await run(helper, chat, store, route, ctx)
    const cost = store.messages(chat.id).reduce((s, x) => s + x.costUSD, 0)
    if (outcome.cancelled) { mark(ctx.owner, index, { kind: 'failed', reason: 'abgebrochen' }); return { text: `${m.name}: abgebrochen.`, cost } }
    if (outcome.failure && !outcome.text) {
      const t = errorText(outcome.failure)
      mark(ctx.owner, index, { kind: 'failed', reason: t })
      return { text: `${m.name}: ${t}`, cost }
    }
    mark(ctx.owner, index, { kind: 'done' })
    return { text: outcome.text || `${m.name} hat nichts gefunden.`, cost }
  } finally {
    S.setStep(helper.id, null)
    S.helpers.delete(helper.id)
    S.forget(helper.id)
  }
}

async function plan(agent: Agent, row: Row, ctx: RunCtx, what: string, tool: string): Promise<string | null> {
  const d = ctx.unattended ? 'start' : await S.askPlan(agent, ctx.owner, ctx.signal)
  if (d === 'cancel') {
    row.m.text += ' – abgebrochen'; row.m.icon = 'circle-x'; save(row)
    return `Der Nutzer hat ${what} abgebrochen. Frag kurz nach, ob du es anders angehen sollst.`
  }
  if (d === 'adjust') {
    row.m.text += ' – Plan wird angepasst'; row.m.icon = 'pencil'; save(row)
    return `Der Nutzer möchte den Plan anpassen. Frag ihn knapp, was er ändern will, und rufe ${tool} danach mit dem geänderten Plan neu auf. Starte jetzt nichts.`
  }
  if (ctx.signal.aborted) throw new Cancelled()
  return null
}

function setPhase(owner: string, phase: TeamRun['phase']): void {
  const t = S.teams.get(owner)
  if (t) { t.phase = phase; S.emit(owner) }
}

// MARK: start_team

export async function runTeam(call: ToolCall, row: Row, agent: Agent, ctx: RunCtx): Promise<string> {
  const a = argsOf(call)
  if (!a) throw new ToolError('Die Argumente waren kein gültiges JSON.')
  const title = String(a.title ?? '').trim(), goal = String(a.goal ?? '').trim()
  if (!title || !goal) throw new ToolError('Titel und Ziel werden gebraucht.')
  const raw = partsOf(a.helpers)
  if (raw.length < minHelpers) throw new ToolError(`Ein Team braucht mindestens ${minHelpers} Helfer. Für eine einzelne Aufgabe arbeite selbst.`)
  if (raw.length > maxHelpers) throw new ToolError(`Höchstens ${maxHelpers} Helfer – fasse Teile zusammen.`)
  if (new Set(raw.map((p) => p.name.toLowerCase())).size !== raw.length) throw new ToolError('Jeder Helfer braucht einen eigenen Namen.')
  const reason = blockReason(agent)
  if (reason) throw new ToolError(reason)
  const owner = ctx.owner
  if (S.teams.has(owner)) throw new ToolError('In diesem Chat arbeitet schon ein Team. Warte, bis es fertig ist.')

  const unknown: string[] = []
  const members = raw.map((p) => {
    const { skills, missing } = resolveSkills(p.skills)
    unknown.push(...missing)
    return member({ name: p.name, task: p.task, modelID: modelForLevel(p.level), skills: skills.map((s) => s.id) })
  })
  const lead = member({ name: 'Teamleitung', task: goal, modelID: modelForLevel(levelOf(a.lead_level, 'stark')), skills: [] })
  const onSubscription = [...members, lead].some((m) => providerFor(m.modelID) === 'claudeCode')
  const busy = onSubscription && fiveHourUse() >= busyLimit
  S.teams.set(owner, {
    id: crypto.randomUUID(), title, goal, colorHex: agent.colorHex, members, lead, phase: 'planning', parallel: busy ? 2 : members.length,
    note: busy ? `Dein 5-Stunden-Limit ist zu ${Math.floor(fiveHourUse() * 100)} % verbraucht – die Helfer arbeiten deshalb höchstens zu zweit gleichzeitig.` : null,
    isChain: false, startedAt: new Date().toISOString()
  })
  S.emit(owner)
  try {
    const answer = await plan(agent, row, ctx, 'das Team', 'start_team')
    if (answer) return answer

    // Files: ~/Piko/<Agent>/Team/<date> <title>/<helper>/ for raw notes, the report in Wissen/Recherchen/.
    const ws = workspaceOf(agent)
    const runName = `${today()} ${fileSafe(title)}`
    const runRelative = `Team/${runName}`
    const runFolder = join(ws.root, 'Team', runName)
    mkdirSync(runFolder, { recursive: true })
    const runWorkspaceFolder = basename(ws.root) + '/' + runRelative

    setPhase(owner, 'working')
    const results: string[] = new Array(members.length).fill('')
    let costs = 0
    const parallel = S.teams.get(owner)?.parallel ?? members.length
    let next = 0
    const worker = async (): Promise<void> => {
      while (next < members.length) {
        const i = next++
        const m = members[i]
        const r = await runMember(m, i, helperPrompt(title, goal, m.name), m.task, runWorkspaceFolder + '/' + fileSafe(m.name), agent.colorHex, ctx)
        results[i] = r.text
        costs += r.cost
      }
    }
    await Promise.all(Array.from({ length: Math.min(parallel, members.length) }, worker))
    row.m.costUSD += costs
    save(row)
    if (ctx.signal.aborted) throw new Cancelled()

    // Every helper's full answer next to its notes, for the lead and for later.
    members.forEach((m, i) => { try { writeFileSync(join(runFolder, fileSafe(m.name) + '.md'), results[i], 'utf8') } catch { /* keep going */ } })
    const failedIdx = members.map((_, i) => i).filter((i) => stateOfMember(owner, i)?.kind === 'failed')
    if (failedIdx.length >= members.length) {
      row.m.text += ' – nicht geklappt'; row.m.icon = 'triangle-alert'; save(row)
      throw new ToolError('Kein Helfer konnte arbeiten:\n' + results.join('\n'))
    }

    setPhase(owner, 'leading')
    const briefing = members.map((m, i) => {
      const t = results[i]
      const capped = t.length > 14_000 ? t.slice(0, 14_000) + `\n[… gekürzt, vollständig in ${fileSafe(m.name)}.md]` : t
      return `# Helfer „${m.name}“\nAuftrag: ${m.task}\n\n${capped}`
    }).join('\n\n---\n\n')
    const report = await runMember(lead, null, leadPrompt(title, goal), `Ergebnisse deiner Helfer:\n\n${briefing}\n\nSchreib jetzt den Bericht.`, runWorkspaceFolder, agent.colorHex, ctx)
    row.m.costUSD += report.cost
    save(row)
    if (ctx.signal.aborted) throw new Cancelled()
    if (stateOfMember(owner, null)?.kind === 'failed') {
      // No report: hand the helpers' results back so the work isn't lost.
      return `Die Teamleitung konnte nicht abschließen (${report.text}). Hier die Ergebnisse der Helfer – führe sie selbst zusammen:\n\n${briefing}`
    }

    const reportFolder = join(ws.knowledge, 'Recherchen')
    mkdirSync(reportFolder, { recursive: true })
    const reportFile = join(reportFolder, `${runName}.md`)
    try { writeFileSync(reportFile, `# ${title}\n\n${report.text}\n`, 'utf8') } catch { /* answer anyway */ }
    const reportPath = ws.relative(reportFile)
    row.m.detail = reportPath
    save(row)
    let answer2 = `Bericht der Teamleitung (gespeichert unter ${reportPath}, Rohnotizen der Helfer unter ${runRelative}/):\n\n${report.text}`
    if (failedIdx.length) answer2 += '\n\nNicht geklappt: ' + failedIdx.map((i) => members[i].name).join(', ') + '.'
    if (unknown.length) answer2 += `\nDiese Skills gibt es nicht: ${unknown.join(', ')}.`
    return answer2
  } finally {
    S.teams.delete(owner)
    S.emit(owner)
  }
}

// MARK: start_chain

export async function runChain(call: ToolCall, row: Row, agent: Agent, ctx: RunCtx): Promise<string> {
  const a = argsOf(call)
  if (!a) throw new ToolError('Die Argumente waren kein gültiges JSON.')
  const title = String(a.title ?? '').trim(), goal = String(a.goal ?? '').trim()
  if (!title || !goal) throw new ToolError('Titel und Ziel werden gebraucht.')
  const raw = partsOf(a.steps)
  if (raw.length < minSteps) throw new ToolError(`Eine Arbeitskette braucht mindestens ${minSteps} Schritte. Für einen Schritt arbeite selbst.`)
  if (raw.length > maxSteps) throw new ToolError(`Höchstens ${maxSteps} Schritte – fasse Schritte zusammen.`)
  if (new Set(raw.map((p) => p.name.toLowerCase())).size !== raw.length) throw new ToolError('Jeder Schritt braucht einen eigenen Namen.')
  const reason = blockReason(agent)
  if (reason) throw new ToolError(reason)
  const owner = ctx.owner
  if (S.teams.has(owner)) throw new ToolError('In diesem Chat arbeitet schon ein Team oder eine Kette. Warte, bis es fertig ist.')

  const unknown: string[] = []
  const steps = raw.map((p) => {
    const { skills, missing } = resolveSkills(p.skills)
    unknown.push(...missing)
    return member({ name: p.name, task: p.task, modelID: modelForLevel(p.level), skills: skills.map((s) => s.id) })
  })
  // A chain has no lead; the field stays empty and the cards leave it out.
  const none = member({ name: '', task: '', modelID: steps[0].modelID, skills: [] })
  S.teams.set(owner, { id: crypto.randomUUID(), title, goal, colorHex: agent.colorHex, members: steps, lead: none, phase: 'planning', parallel: 1, note: null, isChain: true, startedAt: new Date().toISOString() })
  S.emit(owner)
  try {
    const answer = await plan(agent, row, ctx, 'die Arbeitskette', 'start_chain')
    if (answer) return answer

    // Files: ~/Piko/<Agent>/Kette/<date> <title>/<NN step>.md plus Ergebnis.md with everything in order.
    const ws = workspaceOf(agent)
    const runName = `${today()} ${fileSafe(title)}`
    const runRelative = `Kette/${runName}`
    const runFolder = join(ws.root, 'Kette', runName)
    mkdirSync(runFolder, { recursive: true })
    const runWorkspaceFolder = basename(ws.root) + '/' + runRelative

    setPhase(owner, 'working')
    const names = steps.map((s) => s.name)
    const results: string[] = []
    const files: string[] = []
    let stopped: string | null = null
    for (const [i, step] of steps.entries()) {
      if (ctx.signal.aborted) throw new Cancelled()
      const earlier = results.map((t, n) => `# Schritt ${n + 1}: ${steps[n].name}\n\n${t.length > carryLimit ? t.slice(0, carryLimit) + '\n[… gekürzt]' : t}`).join('\n\n---\n\n')
      const message = `Dein Auftrag: ${step.task}` + (earlier ? `\n\nErgebnisse der vorigen Schritte:\n\n${earlier}` : '')
      const fileName = `${String(i + 1).padStart(2, '0')} ${fileSafe(step.name)}`
      const r = await runMember(step, i, stepPrompt(title, goal, i, names), message, runWorkspaceFolder + '/' + fileName, agent.colorHex, ctx)
      row.m.costUSD += r.cost
      save(row)
      const st = stateOfMember(owner, i)
      if (st?.kind === 'failed') { stopped = `Schritt ${i + 1} „${step.name}“ hat nicht geklappt (${st.reason}).`; break }
      const file = join(runFolder, fileName + '.md')
      try { writeFileSync(file, `# ${step.name}\n\n${r.text}\n`, 'utf8') } catch { /* keep going */ }
      files.push(file)
      results.push(r.text)
    }
    if (ctx.signal.aborted) throw new Cancelled()
    if (!results.length) {
      row.m.text += ' – nicht geklappt'; row.m.icon = 'triangle-alert'; save(row)
      throw new ToolError(stopped ?? 'Die Arbeitskette hat nichts geliefert.')
    }

    const all = results.map((t, n) => `## ${n + 1}. ${steps[n].name}\n\n${t}`).join('\n\n---\n\n')
    const summaryFile = join(runFolder, 'Ergebnis.md')
    try { writeFileSync(summaryFile, `# ${title}\n\nZiel: ${goal}\n\n${all}\n`, 'utf8') } catch { /* answer anyway */ }
    row.m.detail = ws.relative(summaryFile)
    save(row)

    // The model needs the last result in full; earlier ones briefly (they are in their files).
    const last = results[results.length - 1]
    const briefs = results.slice(0, -1).map((t, n) => `### ${steps[n].name}\n${t.length > 3000 ? t.slice(0, 3000) + '\n[… vollständig in der Datei]' : t}`).join('\n\n')
    const earlierPart = briefs ? `Frühere Schritte (gekürzt):\n\n${briefs}\n\n` : ''
    const lastCapped = last.length > 40_000 ? last.slice(0, 40_000) + '\n[… vollständig in der Datei]' : last
    let answer2 = `Arbeitskette fertig. Alles zusammen: ${ws.relative(summaryFile)} (absolut: ${summaryFile}).\nEinzelne Schritte: ${files.map((f) => ws.relative(f)).join(', ')}.\n\n${earlierPart}Ergebnis des letzten Schritts „${steps[results.length - 1].name}“:\n\n${lastCapped}`
    if (stopped) answer2 += `\n\nAbgebrochen: ${stopped} Die folgenden Schritte liefen nicht: ${steps.slice(results.length + 1).map((s) => s.name).join(', ')}. Erledige sie selbst oder starte die Kette ab dort neu.`
    if (unknown.length) answer2 += `\nDiese Skills gibt es nicht: ${unknown.join(', ')}.`
    return answer2
  } finally {
    S.teams.delete(owner)
    S.emit(owner)
  }
}
