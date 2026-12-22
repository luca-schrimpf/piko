// The contract between the main process and the window. Every module declares its own channels in
// src/shared/api/<module>.ts by augmenting these two interfaces (see api/db.ts for the pattern):
//
//   declare module '../ipc' {
//     interface Api { 'voice.speak': (text: string) => Promise<void> }
//     interface Events { 'voice.level': { level: number } }
//   }
//
// Api: request/response (renderer → main, `piko.invoke`). Events: main → every window (`piko.on`).
// Channel names are "<module>.<action>". All values must be structured-cloneable (plain data).

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface Api {}
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface Events {}

export type Channel = keyof Api
export type EventName = keyof Events
type Fn = (...args: never[]) => unknown
export type ArgsOf<K extends Channel> = Api[K] extends Fn ? Parameters<Api[K]> : never
export type ResultOf<K extends Channel> = Api[K] extends Fn ? Awaited<ReturnType<Api[K]>> : never

/** What preload exposes as `window.piko`. */
export interface PikoBridge {
  invoke<K extends Channel>(channel: K, ...args: ArgsOf<K>): Promise<ResultOf<K>>
  on<E extends EventName>(event: E, listener: (payload: Events[E]) => void): () => void
  platform: 'darwin' | 'win32' | 'linux'
  /** Absolute path of a dropped/picked File (Electron webUtils). */
  pathForFile(file: File): string
}

import './api/db'
import './api/app'
import './api/runtime'
import './api/shell'
import './api/voice'
import './api/video'
import './api/shorts'
import './api/shortsVideo'
import './api/library'
import './api/delivery'
