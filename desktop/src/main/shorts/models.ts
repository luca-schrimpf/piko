import { SHORTS_TASKS, type ShortsTask, type TaskModel } from '@shared/api/shortsModels'
import {
  CLAUDE_API_MODELS, CLAUDE_SUBSCRIPTION_MODELS, CODEX_MODELS, OPENAI_MODELS, REFINE_MODEL, SUBSCRIPTION_PREFIX, modelDisplayName, newestOnly, providerOf, readiness,
  tiktokModel, usageText, videoReadiness, type AIAccess, type TikTokModel, type TikTokProject
} from '@shared/api/video'
import { agents, settings } from '../db'
import { access, storyModelFor, videoModelFor } from '../video/tiktok'
import { listProfiles } from './store'

const KEY = 'shorts.models'
const IMPORT_MODEL = 'claude-haiku-5-5', LEAD_MODEL = 'claude-opus-5-6'

const saved = (): Partial<Record<ShortsTask, string>> => {
  const v = settings.get<unknown>(KEY)
  return v && typeof v === 'object' ? (v as Partial<Record<ShortsTask, string>>) : {}
}
const chosenFor = (task: ShortsTask): string => { const id = saved()[task]; return typeof id === 'string' && tiktokModel(id) ? id : '' }

/** Short questions go straight to Claude or OpenAI's API; only the coding agent and the chat can run in Codex. */
const throughCodex = (task: ShortsTask): boolean => task === 'build' || task === 'lead'
const missing = (task: ShortsTask, id: string, a: AIAccess): string | null =>
  !throughCodex(task) && providerOf(id) === 'codex' ? 'Dieses Modell geht hier nicht' : task === 'build' ? videoReadiness(id, a) : readiness(id, a)

function optionsFor(task: ShortsTask, a: AIAccess, keep: string): TikTokModel[] {
  const lists = [CLAUDE_SUBSCRIPTION_MODELS, ...(throughCodex(task) ? [CODEX_MODELS] : []), CLAUDE_API_MODELS, OPENAI_MODELS]
  const list = lists.flatMap((l) => newestOnly(l, keep)).filter((m) => m.id === keep || !missing(task, m.id, a))
  // With the subscription the same Claude models through a key would only be more expensive twins.
  return list.filter((m) => m.id === keep || !(m.provider === 'anthropic' && a.claudeCode))
}

function automaticFor(task: ShortsTask, project?: TikTokProject): string {
  const a = access()
  switch (task) {
    case 'write': return project ? storyModelFor(project) : REFINE_MODEL
    case 'build': return project ? videoModelFor(project) : LEAD_MODEL
    case 'import': return IMPORT_MODEL
    case 'lead': return a.claudeCode || !a.anthropicKey ? SUBSCRIPTION_PREFIX + LEAD_MODEL : LEAD_MODEL
    default: return REFINE_MODEL
  }
}

/** The model for a task: the user's choice when it is connected, else the automatic one. */
export function taskModel(task: ShortsTask, project?: TikTokProject): string {
  const id = chosenFor(task)
  return id && !missing(task, id, access()) ? id : automaticFor(task, project)
}

const name = (id: string): string => tiktokModel(id)?.name ?? id
const AUTOMATIC: Record<ShortsTask, string> = {
  write: `${name(LEAD_MODEL)} ab 60 Sekunden, sonst ${name(REFINE_MODEL)}`,
  build: `${name(LEAD_MODEL)} bei eigenem oder aufwendigem Stil und ab 60 Sekunden, sonst ${name(REFINE_MODEL)}`,
  check: name(REFINE_MODEL), import: name(IMPORT_MODEL), facts: name(REFINE_MODEL), ideas: name(REFINE_MODEL), style: name(REFINE_MODEL), lead: name(LEAD_MODEL)
}

export function taskModels(): TaskModel[] {
  const a = access()
  return SHORTS_TASKS.map(({ id }) => {
    const chosen = chosenFor(id)
    return {
      id, chosen, automatic: !a.claudeCode && !a.anthropicKey ? 'passend zu deinen verbundenen Anbietern' : AUTOMATIC[id],
      options: optionsFor(id, a, chosen).map((m) => ({ id: m.id, name: modelDisplayName(m.id) + (m.provider === 'codex' ? ' (ChatGPT)' : '') })),
      usage: chosen ? usageText(chosen) : '', problem: chosen ? missing(id, chosen, a) : null
    }
  })
}

export function setTaskModel(task: ShortsTask | null, modelID: string): TaskModel[] {
  if (task && !SHORTS_TASKS.some((t) => t.id === task)) throw new Error('Diese Aufgabe gibt es nicht.')
  const a = access()
  if (task && modelID && (!tiktokModel(modelID) || missing(task, modelID, a))) throw new Error(tiktokModel(modelID) ? missing(task, modelID, a)! : 'Dieses Modell gibt es nicht.')
  const before = taskModel('lead')
  const next = task ? { ...saved(), [task]: modelID || undefined } : {}
  settings.set(KEY, next)
  const lead = taskModel('lead')
  // Regie is an agent of its own: every channel's follows the choice.
  if (lead !== before) for (const { leadId } of listProfiles()) if (leadId && agents.get(leadId)) agents.patch(leadId, { modelID: lead, webSearch: providerOf(lead) === 'claudeCode' })
  return taskModels()
}
