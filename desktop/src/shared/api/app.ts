// Foundation channels (owned by the lead): secrets, paths, dialogs, shell helpers.
declare module '../ipc' {
  interface Api {
    /** Secrets (API keys, tokens) live encrypted (Keychain on Mac, DPAPI on Windows), never in plain settings. */
    'secrets.get': (account: string) => Promise<string | null>
    'secrets.set': (account: string, value: string | null) => Promise<void>
    'secrets.has': (account: string) => Promise<boolean>

    'app.info': () => Promise<{ version: string; platform: NodeJS.Platform; arch: string; home: string; pikoRoot: string; userData: string }>
    'app.openExternal': (url: string) => Promise<void>
    /** Opens a file or folder with the system's default app. */
    'app.openPath': (path: string) => Promise<string>
    'app.revealPath': (path: string) => Promise<void>
    'app.pickFolder': (title?: string) => Promise<string | null>
    'app.pickFiles': (opts?: { title?: string; extensions?: string[]; multiple?: boolean }) => Promise<string[]>
    'app.readTextFile': (path: string) => Promise<string | null>
    /** file:// URL that the window may load (images, audio, video from disk). */
    'app.fileURL': (path: string) => Promise<string>
    'app.quit': () => Promise<void>
    'app.showMainWindow': (opts?: { agentId?: string; section?: string }) => Promise<void>
  }
  interface Events {
    /** Main asks the window to navigate (tray, notifications, hotkeys). */
    'app.navigate': { section?: string; agentId?: string; chatId?: string }
  }
}
export {}
