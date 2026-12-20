import { useEffect, useState } from 'react'
import type { PhoneInboxStatus } from '@shared/api/library'
import { Button, ToggleRow } from '@/components/ui'
import { invoke, isWin, useEvent, useSetting } from '@/lib/api'
import { fileManager } from './common'

/** “Bei Anmeldung starten” in the general settings. */
export function LoginItemSection(): React.JSX.Element {
  const [on, setOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const problem = (e: unknown): string => e instanceof Error ? e.message : String(e)
  useEffect(() => { void invoke('library.loginItem.get').then(setOn).catch((e: unknown) => setError(problem(e))) }, [])
  const set = async (value: boolean): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setError(await invoke('library.loginItem.set', value))
      setOn(await invoke('library.loginItem.get'))
    } catch (e) { setError(problem(e)) }
    finally { setBusy(false) }
  }
  return (
    <div className="col" style={{ gap: 4 }}>
      <ToggleRow title="Bei Anmeldung starten" on={on ?? false} disabled={on === null || busy} onChange={(v) => void set(v)} />
      {error && <div role="alert" style={{ color: 'var(--error)', fontSize: 13 }}>{error}</div>}
    </div>
  )
}

/** "Vom iPhone": the iCloud inbox the share-sheet Kurzbefehl writes to. */
export function PhoneInboxSection(): React.JSX.Element {
  const [enabled, setEnabled] = useSetting<boolean>('phoneInboxEnabled', false)
  const [status, setStatus] = useState<PhoneInboxStatus | null>(null)
  const reload = (): void => { void invoke('library.phone.status').then(setStatus) }
  useEffect(reload, [enabled])
  useEvent('library.phone.changed', reload)
  const win = isWin()
  return (
    <div className="col" style={{ gap: 8, alignItems: 'stretch' }}>
      <ToggleRow title="Aufträge vom iPhone annehmen" on={enabled} onChange={setEnabled} />
      {status && !status.available
        ? <div style={{ color: 'var(--waiting)', fontSize: 13 }}>{win
            ? 'iCloud Drive ist auf diesem PC nicht eingerichtet. Installier „iCloud für Windows“ aus dem Microsoft Store, melde dich mit deinem Apple-Account an und schalte iCloud Drive ein.'
            : 'iCloud Drive ist auf diesem Mac aus. Einschalten in Systemeinstellungen → Apple-Account → iCloud → iCloud Drive.'}</div>
        : enabled && <div className="row">
            <span className="grow" style={{ fontFamily: 'var(--font-mono)' }}>iCloud Drive → Piko</span>
            {status?.current && <span className="muted" style={{ fontSize: 12 }}>Schaut gerade {status.current} …</span>}
            <Button onClick={() => void invoke('library.phone.reveal')}>Im {fileManager()} zeigen</Button>
          </div>}
      <div className="muted" style={{ fontSize: 12 }}>
        Teile auf dem iPhone ein Video (TikTok, YouTube, Instagram …) an den Kurzbefehl „Piko“: Piko schaut es hier auf {win ? 'dem PC' : 'dem Mac'} an
        und legt die Notizen im Wissen des gewählten Ordners ab. Die Antwort liegt danach in iCloud Drive → Piko → Antworten. Aufträge vom iPhone
        dürfen nur Videos ansehen und Notizen speichern. {win ? 'Der PC' : 'Der Mac'} muss dafür an sein; was kommt, während er schläft, erledigt Piko beim Aufwachen.
      </div>
    </div>
  )
}
