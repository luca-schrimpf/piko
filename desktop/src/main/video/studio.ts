import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { basename, extname, join, relative, isAbsolute, sep } from 'node:path'
import { type JobStage, type StudioMode, type StudioOrder, type VideoJob, studioDetail, JOB_STAGES, STUDIO_MODELS, jobStageForTool, studioPrompt } from '@shared/api/video'
import { agents, chats, messages } from '../db'
import { newChat, newMessage } from '@shared/models'
import { broadcast } from '../ipc'
import { respond } from '../runtime/engine'
import { isBusy } from '../runtime/state'
import { agentRoot, displayForAgent, mtime, resolveAgentPath, uniquePath } from './paths'
import { trimStart } from './ffmpeg'

// VideoStudio.swift: files for the studio, trimming, the order as a message, and the job that drives the progress bar.

const jobs = new Map<string, VideoJob>()
const emit = (agentId: string): void => broadcast('video.studio.job', { agentId, job: jobs.get(agentId) ?? null })

function needAgent(agentId: string): ReturnType<typeof agents.get> & object {
  const a = agents.get(agentId)
  if (!a) throw new Error('Den Agenten gibt es nicht mehr.')
  return a
}

/** Copies a picked or dropped file into "Wissen/Video-Studio/" and returns it. */
export function store(agentId: string, source: string): string {
  const agent = needAgent(agentId)
  const folder = join(agent.projectPath || agentRoot(agent), 'Wissen', 'Video-Studio')
  mkdirSync(folder, { recursive: true })
  const within = relative(folder, source)
  if (within && within !== '..' && !within.startsWith('..' + sep) && !isAbsolute(within)) return source
  const target = uniquePath(folder, basename(source))
  copyFileSync(source, target)
  return target
}

/** The first `seconds` of a video as a new file next to it ("… (erste 10 s).mp4"). */
export async function trim(path: string, seconds: number): Promise<string> {
  const dir = join(path, '..')
  const base = basename(path, extname(path))
  const target = uniquePath(dir, `${base} (erste ${seconds} s).mp4`)
  try { await trimStart(path, seconds, target) } catch (e) { throw new Error(`Das Video lässt sich nicht kürzen: ${(e as Error).message}`) }
  return target
}

export const relativeFor = (agentId: string, path: string): string => displayForAgent(path, needAgent(agentId))
export function resolveFor(agentId: string, relative: string): string | null {
  try { const p = resolveAgentPath(relative, needAgent(agentId)); return existsSync(p) ? p : null } catch { return null }
}

/** Videos in the agent's folder, newest first. */
export function recentVideos(agentId: string): string[] {
  const agent = needAgent(agentId)
  const root = agent.projectPath || agentRoot(agent)
  const found: string[] = []
  const walk = (dir: string, depth: number): void => {
    let entries: import('node:fs').Dirent[]
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue
      const p = join(dir, e.name)
      if (e.isDirectory() && depth > 0) walk(p, depth - 1)
      else if (/\.(mp4|mov|m4v)$/i.test(e.name)) found.push(p)
    }
  }
  walk(root, 4)
  return found.sort((a, b) => mtime(b) - mtime(a)).slice(0, 40)
}

export function beginJob(agentId: string, modelId: string, mode: StudioMode): void {
  const model = STUDIO_MODELS[mode].find((m) => m.id === modelId) ?? STUDIO_MODELS[mode][0]
  jobs.set(agentId, { modelName: model.name, typicalSeconds: model.typicalSeconds, started: new Date().toISOString(), stage: 'preparing', generationStarted: null })
  emit(agentId)
}

export function cancelJob(agentId: string): void { if (jobs.delete(agentId)) emit(agentId) }
export const jobFor = (agentId: string): VideoJob | null => jobs.get(agentId) ?? null

/** Moves the job on when a tool call shows the next step (never backwards). */
export function noteVideoStep(agentId: string, tool: string): void {
  const job = jobs.get(agentId)
  const stage = jobStageForTool(tool)
  if (!job || !stage || JOB_STAGES.indexOf(stage) < JOB_STAGES.indexOf(job.stage)) return
  if (stage === 'generating' && !job.generationStarted) job.generationStarted = new Date().toISOString()
  job.stage = stage as JobStage
  emit(agentId)
}

/** The agent finished its answer: the bar goes away. */
export function finishJob(agentId: string): void { cancelJob(agentId) }

/** Saves the order and starts the same response path as a chat message. */
export function send(agentId: string, order: StudioOrder, chatId?: string): { chatId: string } {
  const agent = needAgent(agentId)
  if (isBusy(agentId) || jobs.has(agentId)) throw new Error('Der Agent arbeitet gerade.')
  const model = STUDIO_MODELS[order.mode]?.find((item) => item.id === order.modelID)
  if (!model) throw new Error('Dieses Modell steht für den gewählten Modus nicht zur Verfügung.')
  const existing = chatId ? chats.get(chatId) : null
  if (existing && existing.agentId !== agentId) throw new Error('Der Chat gehört zu einem anderen Agenten.')
  const chat = existing ?? chats.put(newChat({ agentId }))
  const savedOrder = { ...order, modelName: model.name }
  messages.put(newMessage({ chatId: chat.id, role: 'user', text: studioPrompt(savedOrder, model), detail: studioDetail(savedOrder) }))
  if (chat.title === 'Neuer Chat') chats.patch(chat.id, { title: order.note.slice(0, 40) || 'Video-Studio-Auftrag' })
  beginJob(agentId, model.id, order.mode)
  const task = respond(agent, chat.id)
  if (task) void task.then(() => finishJob(agentId), () => finishJob(agentId))
  else finishJob(agentId)
  return { chatId: chat.id }
}
