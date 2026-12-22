import type { ShortsActivity } from '@shared/api/shorts'
import { changed } from './store'

// What runs for a profile right now (pictures, ideas). Only in memory: after a restart nothing runs.

const running = new Map<string, ShortsActivity>()
const idle: ShortsActivity = { images: null, imageProblem: null, ideas: false, ideasProblem: null }

export const activity = (folderId: string): ShortsActivity => running.get(folderId) ?? idle
export function setActivity(folderId: string, change: Partial<ShortsActivity>): void {
  running.set(folderId, { ...activity(folderId), ...change })
  changed(folderId)
}
