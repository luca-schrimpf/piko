import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { invoke, useEvent } from '@/lib/api'
import { setOwnStyles, type Idea, type OwnStyle, type ProfileEntry, type ProfileFields, type Proposal, type ProposalRequest, type ShortsActivity } from '@shared/api/shorts'
import { blankVideo, type NewVideo, type ScriptDraft, type ShortVideo, type VideoDetail, type VideoEntry, type VideoIdea, type VideoSettings } from '@shared/api/shortsVideo'
import { errorText } from '../library/common'

// Where the user is in "Video-Shorts" and what they are drafting. Kept outside the components, so a look into another
// section (or the minute the proposals take) loses nothing.

export type ChannelTab = 'videos' | 'ideas' | 'profile' | 'chat'
export type Place = { at: 'overview' } | { at: 'new' } | { at: 'channel'; folderId: string; tab: ChannelTab; /** Open on the videos tab: a video's id, or 'new'. */ video?: string }

export interface Draft {
  request: ProposalRequest
  loading: boolean
  problem: string
  proposals: Proposal[]
  /** The proposal being edited, or the blank form ("Selbst ausfüllen"). */
  editing: { fields: ProfileFields; proposal: Proposal | null } | null
}
const emptyDraft: Draft = { request: { wish: '', platforms: ['tiktok'], goal: 'earn', language: 'de-DE', previous: [], images: [] }, loading: false, problem: '', proposals: [], editing: null }

/** `settings` holds only what differs from the profile, so a later change there still counts. */
export type VideoDraft = Omit<NewVideo, 'settings'> & { settings: Partial<VideoSettings> }
/** A script being sorted: what Piko found and what the user answered so far. */
export interface ScriptImport { loading: boolean; /** When reading began. */ since: string; problem: string; draft: ScriptDraft | null; rename: boolean; names: Record<string, string>; answers: Record<number, string> }
const emptyImport: ScriptImport = { loading: false, since: '', problem: '', draft: null, rename: true, names: {}, answers: {} }
/** A look being taken from a video; `id` once it is stored. */
export interface Learning { since: string; problem: string; id: string }
interface State { learning: Learning | null; place: Place; draft: Draft; edits: Record<string, ProfileFields>; newVideos: Record<string, VideoDraft>; imports: Record<string, ScriptImport> }
let state: State = { learning: null, place: { at: 'overview' }, draft: emptyDraft, edits: {}, newVideos: {}, imports: {} }
const listeners = new Set<() => void>()
const set = (change: Partial<State>): void => { state = { ...state, ...change }; for (const l of listeners) l() }
export const useShorts = (): State => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => state)

export const goTo = (place: Place): void => set({ place })
export const openChannel = (folderId: string, tab: ChannelTab = 'videos'): void => goTo({ at: 'channel', folderId, tab })
export const openVideo = (folderId: string, video: string): void => goTo({ at: 'channel', folderId, tab: 'videos', video })
export const patchDraft = (change: Partial<Draft>): void => set({ draft: { ...state.draft, ...change } })
export const clearDraft = (): void => { run++; set({ draft: emptyDraft }) }
/** Unsaved changes in "Profil"; null = none. */
export function editProfile(folderId: string, fields: ProfileFields | null): void {
  const { [folderId]: _, ...rest } = state.edits
  set({ edits: fields ? { ...rest, [folderId]: fields } : rest })
}

/** The form "Neues Video", kept while the user looks elsewhere; null = gone. */
export function draftVideo(folderId: string, video: VideoDraft | null): void {
  const { [folderId]: _, ...rest } = state.newVideos
  set({ newVideos: video ? { ...rest, [folderId]: video } : rest })
  if (!video) patchImport(folderId, null)
}

const reading: Record<string, number> = {}
/** null = away with it, also with an answer still on its way. */
export function patchImport(folderId: string, change: Partial<ScriptImport> | null): void {
  const { [folderId]: old, ...rest } = state.imports
  if (!change) reading[folderId] = (reading[folderId] ?? 0) + 1
  set({ imports: change ? { ...rest, [folderId]: { ...(old ?? emptyImport), ...change } } : rest })
}
export async function readImport(folderId: string, text: string): Promise<void> {
  patchImport(folderId, null)
  const mine = reading[folderId]
  patchImport(folderId, { loading: true, since: new Date().toISOString() })
  try {
    const draft = await invoke('shorts.script.read', folderId, text)
    if (mine === reading[folderId]) patchImport(folderId, { loading: false, draft, rename: draft.names.some((n) => n.suggest), names: Object.fromEntries(draft.names.filter((n) => n.suggest).map((n) => [n.name, n.suggest])) })
  } catch (e) { if (mine === reading[folderId]) patchImport(folderId, { loading: false, problem: errorText(e) }) }
}
/** Opens the form, with an idea from the stock or empty. */
export function newVideo({ folderId }: ProfileEntry, idea?: Idea): void {
  if (idea || !state.newVideos[folderId]) {
    const text: VideoIdea = idea ? { title: idea.title, hook: idea.hook, plot: idea.plot, ending: idea.ending, twist: idea.twist, manuscript: '' } : blankVideo
    draftVideo(folderId, { idea: text, ideaId: idea?.id ?? null, follows: null, settings: {} })
  }
  openVideo(folderId, 'new')
}
/** The form for the next part of a story, with the look and voice of the first. */
export function continueVideo(folderId: string, v: ShortVideo): void {
  draftVideo(folderId, { idea: blankVideo, ideaId: null, follows: v.id, settings: v.settings })
  openVideo(folderId, 'new')
}

export const clearLearning = (): void => set({ learning: null })
export function learnStyle(source: string, name: string): void {
  const since = new Date().toISOString()
  set({ learning: { since, problem: '', id: '' } })
  invoke('shorts.styles.learn', source, name).then((id) => set({ learning: { since, problem: '', id } }), (e) => set({ learning: { since, problem: errorText(e), id: '' } }))
}

let run = 0
export async function loadProposals(): Promise<void> {
  const mine = ++run
  const { request, proposals } = state.draft
  const previous = [...request.previous, ...proposals.map((p) => p.fields.name)]
  patchDraft({ loading: true, problem: '', proposals: [], request: { ...request, previous } })
  try {
    const found = await invoke('shorts.propose', { ...request, previous })
    if (mine === run) patchDraft({ loading: false, proposals: found })
  } catch (e) { if (mine === run) patchDraft({ loading: false, problem: errorText(e) }) }
}
export const cancelProposals = (): void => { run++; patchDraft({ loading: false }) }

// MARK: Data

/** Loads and reloads whenever this profile (null: any) changes. */
function useShortsQuery<T>(load: () => Promise<T>, folderId: string | null): T | undefined {
  const [value, setValue] = useState<T>()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(() => { void load().then(setValue).catch((e) => console.error(e)) }, [folderId])
  useEffect(reload, [reload])
  useEvent('shorts.changed', (e) => { if (!folderId || !e.folderId || e.folderId === folderId) reload() })
  return value
}
export function useProfiles(): ProfileEntry[] | undefined {
  const [value, setValue] = useState<ProfileEntry[]>()
  const reload = useCallback(() => { void invoke('shorts.list').then(setValue) }, [])
  useEffect(reload, [reload])
  useEvent('shorts.changed', reload)
  useEvent('db.changed', (c) => { if (c.table === 'folders') reload() })
  return value
}
/** The user's own styles. Also fills the shared list that names and checks a style by its id. */
export function useOwnStyles(): OwnStyle[] | undefined {
  const [value, setValue] = useState<OwnStyle[]>()
  const reload = useCallback(() => { void invoke('shorts.styles').then((list) => { setOwnStyles(list); setValue(list) }) }, [])
  useEffect(reload, [reload])
  useEvent('shorts.styles.changed', reload)
  return value
}
export const useIdeas = (folderId: string): Idea[] | undefined => useShortsQuery(() => invoke('shorts.ideas', folderId), folderId)
export const useVideos = (folderId: string): VideoEntry[] | undefined => useShortsQuery(() => invoke('shorts.videos', folderId), folderId)
/** null = the video is gone. */
export const useVideo = (folderId: string, id: string): VideoDetail | null | undefined => useShortsQuery(() => invoke('shorts.video', folderId, id).catch(() => null), folderId)
export const useActivity = (folderId: string): ShortsActivity | undefined => useShortsQuery(() => invoke('shorts.activity', folderId), folderId)
export const useDrafts = (folderId: string, kind: 'avatar' | 'banner'): string[] | undefined => useShortsQuery(() => invoke('shorts.images.drafts', folderId, kind), folderId)

/** "/Users/…/Kanal" + "Marke/Avatar.png", with the separators of the system. */
export const inRoot = (root: string, relative: string): string => (relative ? root + (root.includes('\\') ? '\\' + relative.replaceAll('/', '\\') : '/' + relative) : '')
