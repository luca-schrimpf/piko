import { useCallback, useEffect, useRef, useState } from 'react'
import type { ArgsOf, Channel, EventName, Events, ResultOf } from '@shared/ipc'
import type { Table } from '@shared/api/db'

/** Calls the main process. Typed by src/shared/api/*. */
export const invoke = <K extends Channel>(channel: K, ...args: ArgsOf<K>): Promise<ResultOf<K>> => window.piko.invoke(channel, ...args)

/** Listens to a main-process event while the component is mounted. */
export function useEvent<E extends EventName>(event: E, listener: (payload: Events[E]) => void): void {
  const ref = useRef(listener)
  ref.current = listener
  useEffect(() => window.piko.on(event, (p) => ref.current(p)), [event])
}

/**
 * Loads data and reloads it whenever one of `tables` changes (the @Query of the Swift app).
 * `deps` work like useEffect's. Returns undefined until the first load.
 */
export function useQuery<T>(load: () => Promise<T>, tables: Table[], deps: unknown[] = []): T | undefined {
  const [value, setValue] = useState<T>()
  const loadRef = useRef(load)
  loadRef.current = load
  const reload = useCallback(() => { void loadRef.current().then(setValue) }, [])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(reload, deps)
  useEvent('db.changed', (c) => { if (tables.includes(c.table)) reload() })
  return value
}

/** A setting (UserDefaults / @AppStorage). Writes go to the database and every window updates. */
export function useSetting<T>(key: string, fallback: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(fallback)
  useEffect(() => { void invoke('settings.get', key).then((v) => setValue(v === undefined || v === null ? fallback : (v as T))) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key])
  useEvent('db.changed', (c) => {
    if (c.table === 'settings' && c.id === key) void invoke('settings.get', key).then((v) => setValue(v === undefined || v === null ? fallback : (v as T)))
  })
  const set = useCallback((v: T) => { setValue(v); void invoke('settings.set', key, v) }, [key])
  return [value, set]
}

export const isMac = (): boolean => window.piko.platform === 'darwin'
export const isWin = (): boolean => window.piko.platform === 'win32'
/** "⌘" on the Mac, "Strg" on Windows, for shortcut labels. */
export const modKey = (): string => (isMac() ? '⌘' : 'Strg+')
