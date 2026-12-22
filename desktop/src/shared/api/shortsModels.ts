// Which AI does what in "Video-Shorts": automatic, or the user's own choice for every channel.

export const SHORTS_TASKS = [
  { id: 'write', title: 'Skript und Szenenplan', detail: 'Einstiege, Text, Bildideen und Beschreibung zum Hochladen' },
  { id: 'build', title: 'Video bauen', detail: 'Der Animator schreibt das Video als Code und rendert es' },
  { id: 'check', title: 'Skript und Video prüfen', detail: 'Sieht sich auch Standbilder an' },
  { id: 'import', title: 'Eigenes Skript einlesen', detail: 'Sortiert Sprecher, Bild und Ton und vergleicht den Szenenplan mit deinem Skript' },
  { id: 'facts', title: 'Fakten suchen', detail: 'Sucht und liest Quellen im Web' },
  { id: 'ideas', title: 'Ideen und Kanalvorschläge', detail: 'Neue Profile und Ideen für den Vorrat' },
  { id: 'style', title: 'Stil aus einem Video', detail: 'Sieht sich Standbilder an und beschreibt den Look' },
  { id: 'lead', title: 'Regie', detail: 'Der Chat zum Kanal' }
] as const
export type ShortsTask = (typeof SHORTS_TASKS)[number]['id']

export interface TaskModel {
  id: ShortsTask
  /** The user's choice; '' = automatic. */
  chosen: string
  /** What automatic means, in words. */
  automatic: string
  options: { id: string; name: string }[]
  /** How much the choice draws from the subscription or costs; '' for automatic. */
  usage: string
  /** Why the choice can't be used right now; Piko then takes the automatic one. */
  problem: string | null
}

declare module '../ipc' {
  interface Api {
    'shorts.models': () => Promise<TaskModel[]>
    /** '' = automatic; without a task everything goes back to automatic. */
    'shorts.models.set': (task: ShortsTask | null, modelID: string) => Promise<TaskModel[]>
  }
}
