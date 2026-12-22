// Module "shorts": channel profiles for TikTok and YouTube Shorts (docs/Video-Shorts Bauplan.md).
import { SHORTS_KIND, ideaText } from '@shared/api/shorts'
import { folders } from '../db'
import { handle } from '../ipc'
import { registerTools, type ToolSpec } from '../tools/registry'
import { activity } from './activity'
import { usablePicture } from './figure'
import { cancelImages, chooseDraft, drafts, generate, imageAccess, importImage } from './images'
import { propose, suggestIdeas } from './propose'
import { readScript } from './scriptImport'
import { deleteStyle, exportStyle, importStyle, learnStyle, listStyles, saveStyle, stopLearning } from './styles'
import { setTaskModel, taskModels } from './models'
import * as flow from './flow'
import { patchVideo } from './videos'
import { addIdeas, createProfile, ideasOf, listProfiles, patchIdea, refreshLeads, shortsFolder, updateProfile } from './store'

const field = (description: string): Record<string, string> => ({ type: 'string', description })

/** Regie puts ideas into the stock. The user can dismiss them there, so it runs without asking. */
const addIdeasTool: ToolSpec = {
  name: 'add_video_ideas', group: 'shorts',
  description: 'Legt Video-Ideen in den Ideen-Vorrat dieses Kanals. Nur Ideen, denen der Nutzer zugestimmt hat oder um die er gebeten hat.',
  properties: {
    ideas: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['ending', 'hook', 'plot', 'title'], properties: {
      title: field('Kurzer Titel'), hook: field('Erstes Bild und erster Satz'), plot: field('Was passiert, zwei bis drei Sätze'), ending: field('Schluss mit Pointe oder Aha')
    } } }
  },
  summary(a) { const n = Array.isArray(a.ideas) ? a.ideas.length : 0; return { icon: 'lightbulb', text: n === 1 ? 'Legt eine Idee in den Vorrat' : `Legt ${n} Ideen in den Vorrat` } },
  async run(a, ctx) {
    const folder = ctx.agent.folderId ? folders.get(ctx.agent.folderId) : null
    if (folder?.kind !== SHORTS_KIND) throw new Error('Du gehörst zu keinem Video-Kanal.')
    const list = (Array.isArray(a.ideas) ? a.ideas : []).filter((x) => x && typeof x === 'object').map((x) => ideaText(x))
    const n = addIdeas(folder, list, 'regie')
    return n === list.length ? `${n} Ideen gespeichert.` : `${n} von ${list.length} Ideen gespeichert, die übrigen gab es schon.`
  }
}

export function startShorts(): void {
  // Known before anything asks for a style's name.
  listStyles()
  handle('shorts.styles', () => listStyles())
  handle('shorts.styles.save', (style) => saveStyle(style))
  handle('shorts.styles.delete', (id) => deleteStyle(id))
  handle('shorts.styles.learn', (source, name) => learnStyle(source, name))
  handle('shorts.styles.stop', () => stopLearning())
  handle('shorts.styles.export', (id, path) => exportStyle(id, path))
  handle('shorts.styles.import', (path) => importStyle(path))
  handle('shorts.models', () => taskModels())
  handle('shorts.models.set', (task, modelID) => setTaskModel(task, modelID))
  handle('shorts.video.preview', (folderId, id) => flow.preview(folderId, id))
  handle('shorts.list', () => listProfiles())
  handle('shorts.propose', (request) => propose(request))
  handle('shorts.create', (fields, ideas) => createProfile(fields, ideas))
  handle('shorts.update', (folderId, change) => updateProfile(folderId, change))
  handle('shorts.ideas', (folderId) => ideasOf(shortsFolder(folderId)))
  handle('shorts.ideas.add', (folderId, title) => {
    if (!addIdeas(shortsFolder(folderId), [{ title, hook: '', plot: '', ending: '' }], 'user')) throw new Error('Diese Idee gibt es schon.')
  })
  handle('shorts.ideas.patch', (folderId, id, change) => patchIdea(folderId, id, change))
  handle('shorts.ideas.suggest', (folderId) => suggestIdeas(folderId))
  handle('shorts.figure.picture', (path) => usablePicture(path))
  handle('shorts.activity', (folderId) => activity(folderId))
  handle('shorts.images.access', () => imageAccess())
  handle('shorts.images.generate', (folderId, kind, wish) => generate(folderId, kind, wish))
  handle('shorts.images.cancel', (folderId) => cancelImages(folderId))
  handle('shorts.images.drafts', (folderId, kind) => drafts(folderId, kind))
  handle('shorts.images.choose', (folderId, kind, draft) => chooseDraft(folderId, kind, draft))
  handle('shorts.images.import', (folderId, kind, path) => importImage(folderId, kind, path))
  handle('shorts.videos', (folderId) => flow.entries(folderId))
  handle('shorts.video', (folderId, id) => flow.detail(folderId, id))
  handle('shorts.video.create', (folderId, video) => flow.start(folderId, video))
  handle('shorts.video.idea', (folderId, id, idea) => flow.setIdea(folderId, id, idea))
  handle('shorts.video.hook', (folderId, id, index) => flow.chooseHook(folderId, id, index))
  handle('shorts.video.hooks', (folderId, id) => flow.moreHooks(folderId, id))
  handle('shorts.video.approve', (folderId, id) => flow.approve(folderId, id))
  handle('shorts.video.revise', (folderId, id, feedback, learn) => flow.revise(folderId, id, feedback, learn))
  handle('shorts.video.text', (folderId, id, sceneId, text) => flow.setText(folderId, id, sceneId, text))
  handle('shorts.video.voice', (folderId, id, voice, voiceDescription, speaker) => flow.setVoice(folderId, id, voice, voiceDescription, speaker))
  handle('shorts.script.read', (folderId, text) => readScript(shortsFolder(folderId), text, AbortSignal.timeout(300_000)))
  handle('shorts.video.retake', (folderId, id, sceneId) => flow.retake(folderId, id, sceneId))
  handle('shorts.video.back', (folderId, id, to) => flow.back(folderId, id, to))
  handle('shorts.video.confirm', (folderId, id, findingId, on) => flow.confirmFinding(folderId, id, findingId, on))
  handle('shorts.video.recheck', (folderId, id) => flow.recheck(folderId, id))
  handle('shorts.video.resume', (folderId, id, fresh) => flow.resume(folderId, id, fresh))
  handle('shorts.video.cancel', (folderId, id) => flow.cancel(folderId, id))
  handle('shorts.video.upload', (folderId, id, platform, text) => flow.setUpload(folderId, id, platform, text))
  handle('shorts.video.post', (folderId, id, platform, url) => flow.setPost(folderId, id, platform, url))
  handle('shorts.video.hide', (folderId, id, hidden) => { patchVideo(shortsFolder(folderId), id, { hidden }) })
  handle('shorts.video.delete', (folderId, id) => flow.remove(folderId, id))
  registerTools([addIdeasTool])
  refreshLeads()
}
