import { useEffect, useState } from 'react'
import { Button, Field, Select } from '@/components/ui'
import { invoke } from '@/lib/api'
import type { UpdateConfig, UpdateStatus } from '@shared/api/delivery'
import { UpdateAction, useUpdateStatus } from './UpdateBanner'

const stateText = (s: UpdateStatus): string => {
  switch (s.state) {
    case 'checking': return 'Suche nach Updates …'
    case 'downloading': return `Version ${s.newVersion ?? ''} wird geladen${s.percent !== undefined ? ` (${s.percent} %)` : ''} …`
    case 'available': return s.action === 'release'
      ? `Version ${s.newVersion} ist verfügbar. Lade das Mac-Paket über GitHub und installiere es per Finder.`
      : `Version ${s.newVersion} ist verfügbar. Laufende Arbeiten enden beim Neustart.`
    case 'installing': return 'Piko installiert das Update und startet neu …'
    case 'none': return 'Piko ist auf dem neuesten Stand.'
    case 'error': return s.message ?? 'Die Suche hat nicht geklappt.'
    case 'disabled': return s.message ?? 'Updates sind hier nicht aktiv.'
    default: return 'Piko sucht beim Start und danach alle paar Stunden nach Updates.'
  }
}

/** Settings → Updates (embedded by the shell's SettingsView). */
export function UpdateSettings(): React.JSX.Element {
  const status = useUpdateStatus()
  const [cfg, setCfg] = useState<UpdateConfig | null>(null)
  const [repo, setRepo] = useState('')
  const [token, setToken] = useState('')
  const [advanced, setAdvanced] = useState(false)

  useEffect(() => {
    void invoke('delivery.updateConfig').then((c) => { setCfg(c); setRepo(c.repo) })
  }, [])

  const busy = status?.state === 'checking' || status?.state === 'downloading' || status?.state === 'installing'
  const patch = (p: Parameters<typeof invoke<'delivery.setUpdateConfig'>>[1]): void => { void invoke('delivery.setUpdateConfig', p).then(setCfg) }

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row">
        <div className="grow">
          <div className="display" style={{ fontSize: 15 }}>Updates</div>
          <div className="muted">Version {status?.version ?? '…'}{status?.checkedAt && ` · zuletzt geprüft ${new Date(status.checkedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`}</div>
        </div>
        {status?.state === 'available' && <UpdateAction status={status} />}
        <Button icon="refresh-cw" disabled={busy || status?.state === 'disabled'} onClick={() => void invoke('delivery.checkUpdates')}>Nach Updates suchen</Button>
      </div>
      <div className={status?.state === 'error' ? '' : 'secondary'} style={status?.state === 'error' ? { color: 'var(--error)' } : undefined}>{status ? stateText(status) : ''}</div>
      {status?.state === 'downloading' && (
        <div style={{ height: 4, borderRadius: 2, background: 'var(--raised)' }}>
          <div style={{ height: 4, borderRadius: 2, background: 'var(--accent)', width: `${status.percent ?? 0}%`, transition: 'width 0.3s var(--ease)' }} />
        </div>
      )}

      {cfg && (
        <Select label="Kanal" value={cfg.channel} onChange={(v) => patch({ channel: v })}
          options={[{ value: 'stable', label: 'Stabil (empfohlen)' }, { value: 'beta', label: 'Vorabversionen (Beta)' }]} />
      )}

      <div>
        <Button kind="ghost" small icon={advanced ? 'chevron-down' : 'chevron-right'} onClick={() => setAdvanced(!advanced)}>Privates Repository / eigenes Releases-Repo</Button>
        {advanced && cfg && (
          <div className="col" style={{ marginTop: 8 }}>
            <Field label={`Repository (Standard: ${cfg.defaultRepo})`} value={repo} placeholder="besitzer/repo" onChange={(e) => setRepo(e.target.value)}
              onBlur={() => { if (repo !== cfg.repo) patch({ repo }) }} />
            <Field label={cfg.hasToken ? 'GitHub-Token (gespeichert – neues einfügen zum Ersetzen)' : 'GitHub-Token (nur für private Repositories)'} type="password"
              value={token} placeholder="ghp_… oder github_pat_…" onChange={(e) => setToken(e.target.value)} />
            <div className="row">
              <Button small disabled={!token.trim()} onClick={() => { patch({ token }); setToken('') }}>Token speichern</Button>
              {cfg.hasToken && <Button small kind="danger" onClick={() => patch({ token: null })}>Token entfernen</Button>}
            </div>
            <div className="muted" style={{ fontSize: 12 }}>
              Ist das Repository öffentlich, braucht es nichts davon. Bei einem privaten Repository braucht jeder Kollege ein Token mit Lesezugriff
              auf die Releases („Contents: Read“). Einfacher: die Installer in ein öffentliches Releases-Repository legen und hier eintragen.
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
