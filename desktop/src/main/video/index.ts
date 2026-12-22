// Module "video" (see desktop/SWARM.md): TikTok projects and their pipeline, the video studio, "Video schauen",
// voiceovers and the Higgsfield balance. Called once at start, after the database is open.
import { handle } from '../ipc'
import { quietHyperframes } from './hyperframes'
import { blenderPath } from './blender'
import { browserPath } from './three'
import { registerTools } from '../tools/registry'
import { folders } from '../db'
import { duration, thumbnail } from './ffmpeg'
import { folderRoot } from './paths'
import * as tiktok from './tiktok'
import * as pipeline from './pipeline'
import * as studio from './studio'
import { balanceState, refresh } from './higgsfield'
import { watchVideoTool } from './watch'
import { voiceoverTool } from './voiceover'
import { refine } from './refine'
import { confirmVoiceReference, previewVoice, projectVoiceReference } from '../voice/service'

function folderOf(id: string): NonNullable<ReturnType<typeof folders.get>> {
  const f = folders.get(id)
  if (!f) throw new Error('Den Ordner gibt es nicht mehr.')
  return f
}

export function startVideo(): void {
  quietHyperframes()
  // TikTok projects
  handle('video.tiktok.get', (folderId) => tiktok.projectFor(folderOf(folderId)))
  handle('video.tiktok.save', (folderId, project) => tiktok.saveProject(project, folderOf(folderId)))
  handle('video.tiktok.create', (name) => tiktok.createProject(name.trim()).id)
  handle('video.tiktok.complete', (leadId, project, removed) => tiktok.completeSetup(leadId, project, removed))
  handle('video.tiktok.saveFirstPart', (leadId, first) => pipeline.saveFirstPart(leadId, first))
  handle('video.tiktok.addReference', (folderId, source) => tiktok.addReference(folderOf(folderId), source))
  handle('video.tiktok.addCharacterImage', (folderId, source) => tiktok.addCharacterImage(folderOf(folderId), source))
  handle('video.tiktok.addMusic', (folderId, source) => tiktok.addMusic(folderOf(folderId), source))
  handle('video.tiktok.root', (folderId) => folderRoot(folderOf(folderId)))
  handle('video.tiktok.access', () => tiktok.access())
  handle('video.tiktok.stylePreview', (name) => tiktok.stylePreview(name))
  handle('video.tiktok.blender', () => blenderPath())
  handle('video.tiktok.three', () => browserPath())
  handle('video.tiktok.installedVoices', () => tiktok.installedVoiceModels())
  handle('video.tiktok.voiceReference', (folderId, selection) =>
    !!projectVoiceReference(folderRoot(folderOf(folderId)), selection.voice, tiktok.languageOf(selection).code, selection.voiceDescription))
  handle('video.tiktok.previewVoiceReference', (folderId, selection, excerpt) => {
    const { voice, voiceDescription } = selection
    const code = tiktok.languageOf(selection).code
    const approved = projectVoiceReference(folderRoot(folderOf(folderId)), voice, code, voiceDescription)
    if (excerpt?.trim()) {
      if (!approved) throw new Error('Bestätige zuerst die Hörprobe.')
      return previewVoice(voice, code, excerpt.trim().slice(0, 140), '', false, approved)
    }
    return previewVoice(voice, code, '', voiceDescription, true, approved)
  })
  handle('video.tiktok.confirmVoiceReference', (folderId, selection) =>
    confirmVoiceReference(folderRoot(folderOf(folderId)), selection.voice, tiktok.languageOf(selection).code, selection.voiceDescription))
  handle('video.tiktok.state', (folderId) => pipeline.pipelineState(folderId))
  handle('video.tiktok.readableCopy', (folderId, number) => pipeline.exportCopy(folderOf(folderId), number))
  handle('video.tiktok.checkExport', (folderId, number) => pipeline.checkExport(folderOf(folderId), number))
  handle('video.tiktok.partFiles', (folderId, number) => pipeline.partFiles(folderOf(folderId), number))
  handle('video.tiktok.suggestBeginnings', (leadId) => pipeline.suggestBeginnings(leadId))
  handle('video.tiktok.startFirstPart', (leadId, idea) => pipeline.startFirstPart(leadId, idea))
  handle('video.tiktok.startNextPart', (leadId, kind, idea) => pipeline.startNextPart(leadId, kind, idea))
  handle('video.tiktok.approve', (leadId) => pipeline.approve(leadId))
  handle('video.tiktok.revise', (leadId, feedback) => pipeline.revise(leadId, feedback))
  handle('video.tiktok.retry', (leadId) => pipeline.retry(leadId))
  handle('video.tiktok.continue', (leadId) => pipeline.continueStep(leadId))
  handle('video.tiktok.cancel', (folderId) => pipeline.cancel(folderId))
  handle('video.tiktok.finishPart', (leadId, number, points) => pipeline.finishPart(leadId, number, points))
  handle('video.tiktok.improveVideo', (leadId, points) => pipeline.improveVideo(leadId, points))
  handle('video.tiktok.deletePart', (folderId, number) => pipeline.deletePart(folderOf(folderId), number))
  handle('video.tiktok.feedbackInfo', (folderId) => pipeline.feedbackInfo(folderOf(folderId)))
  handle('video.tiktok.refine', (kind, project, text, partNumber) => refine(kind, project, text, partNumber))

  // Files
  handle('video.thumbnail', (path, side) => thumbnail(path, side ?? 480))
  handle('video.duration', (path) => duration(path))

  // Studio
  handle('video.studio.store', (agentId, path) => studio.store(agentId, path))
  handle('video.studio.trim', (path, seconds) => studio.trim(path, seconds))
  handle('video.studio.relative', (agentId, path) => studio.relativeFor(agentId, path))
  handle('video.studio.resolve', (agentId, relative) => studio.resolveFor(agentId, relative))
  handle('video.studio.recentVideos', (agentId) => studio.recentVideos(agentId))
  handle('video.studio.beginJob', (agentId, modelId, mode) => studio.beginJob(agentId, modelId, mode))
  handle('video.studio.cancelJob', (agentId) => studio.cancelJob(agentId))
  handle('video.studio.job', (agentId) => studio.jobFor(agentId))
  handle('video.studio.send', (agentId, order, chatId) => studio.send(agentId, order, chatId))

  // Higgsfield
  handle('video.higgsfield.state', () => balanceState())
  handle('video.higgsfield.refresh', (maxAge) => refresh(maxAge ?? 0))

  registerTools([watchVideoTool, voiceoverTool])
}
