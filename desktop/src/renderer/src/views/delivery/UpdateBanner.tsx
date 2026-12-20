import { useEffect, useState } from 'react'
import { Button } from '@/components/ui'
import { invoke, isWin, useEvent } from '@/lib/api'
import type { UpdateStatus } from '@shared/api/delivery'

export function useUpdateStatus(): UpdateStatus | null {
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  useEvent('delivery.update', setStatus)
  useEffect(() => {
    void invoke('delivery.updateStatus').then((initial) => setStatus((current) => current ?? initial))
  }, [])
  return status
}

export function UpdateAction({ status }: { status: UpdateStatus }): React.JSX.Element {
  return (
    <Button kind="accent" icon={status.action === 'release' ? 'external-link' : 'refresh-cw'}
      onClick={() => void invoke('delivery.installUpdate')}>
      {status.action === 'release' ? 'GitHub-Release öffnen' : 'Aktualisieren & neu starten'}
    </Button>
  )
}

export function UpdateBanner({ status }: { status: UpdateStatus | null }): React.JSX.Element | null {
  if (!status?.newVersion) return null
  let message: string
  switch (status.state) {
    case 'available':
      message = status.action === 'release' ? `Piko ${status.newVersion} ist zum Download verfügbar.` : `Update auf Piko ${status.newVersion} verfügbar.`
      break
    case 'downloading':
      message = `Piko ${status.newVersion} wird geladen (${status.percent ?? 0} %)`
      break
    case 'installing':
      message = 'Piko installiert das Update und startet neu …'
      break
    case 'error':
      message = status.message ?? 'Das Update ist fehlgeschlagen.'
      break
    default:
      return null
  }

  return (
    <div className="row raised" style={{ flex: 'none', minHeight: 40, margin: `4px ${isWin() ? 150 : 8}px 0 80px`, padding: '4px 10px', gap: 12, borderRadius: 'var(--r-control)' }}>
      <div className="grow" role="status" aria-live={status.state === 'downloading' ? 'off' : 'polite'}>
        {message}
        {status.state === 'available' && status.action === 'install' && <span className="secondary"> Laufende Arbeiten enden beim Neustart.</span>}
      </div>
      {status.state === 'available' && <UpdateAction status={status} />}
      {status.state === 'error' && <Button onClick={() => void invoke('delivery.checkUpdates')}>Erneut prüfen</Button>}
    </div>
  )
}
