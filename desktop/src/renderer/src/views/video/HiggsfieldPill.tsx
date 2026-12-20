import { useEffect, useState } from 'react'
import { Button, Modal } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { invoke, useEvent } from '@/lib/api'
import { fmtNumber, isLowCredits, type HiggsfieldState } from '@shared/api/video'

const initial: HiggsfieldState = { credits: null, updatedAt: null, summary: null, refreshing: false, problem: null }

export function HiggsfieldPill({ compact = false }: { compact?: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [balance, setBalance] = useState(initial)
  useEvent('video.higgsfield.changed', setBalance)
  useEffect(() => {
    let current = true
    void invoke('video.higgsfield.refresh', 300).then((value) => { if (current) setBalance(value) })
      .catch((error: unknown) => { if (current) setBalance({ ...initial, problem: String(error) }) })
    return () => { current = false }
  }, [])

  async function refresh(): Promise<void> {
    setBalance((value) => ({ ...value, refreshing: true, problem: null }))
    try { setBalance(await invoke('video.higgsfield.refresh')) }
    catch (error) { setBalance((value) => ({ ...value, refreshing: false, problem: String(error) })) }
  }

  const empty = balance.credits !== null && balance.credits <= 0
  const color = balance.credits === null ? 'var(--muted)' : empty ? 'var(--error)' : isLowCredits(balance) ? 'var(--waiting)' : 'var(--accent)'
  const figure = balance.credits === null ? (balance.refreshing ? '…' : '–') : fmtNumber(balance.credits)
  const updated = balance.updatedAt ? new Date(balance.updatedAt) : null
  const label = `Higgsfield-Credits: ${figure}`
  return <>
    <button className="pill" aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Icon name="sparkles" size={14} color={color} /><span className="figure" style={{ color }}>{figure}</span>
      {!compact && <span className="muted">Credits</span>}
    </button>
    {open && <Modal width={360} onClose={() => setOpen(false)}>
      <section role="dialog" aria-label="Higgsfield" className="col" style={{ gap: 12 }}>
        <div className="row"><strong className="display grow">Higgsfield</strong>
          <Button kind="ghost" small icon="x" aria-label="Schließen" onClick={() => setOpen(false)} /></div>
        <div className="row" role="status"><span className="figure" style={{ fontSize: 28, color }}>{figure}</span><span className="muted">Credits übrig</span></div>
        {empty ? <span style={{ color }}>Keine Credits mehr verfügbar.</span>
          : isLowCredits(balance) && balance.credits !== null ? <span style={{ color }}>Fast leer. Prüfe den Preis vor der nächsten Generierung.</span> : null}
        {balance.summary && <pre className="higgsfield-summary">{balance.summary}</pre>}
        {updated && Number.isFinite(updated.getTime()) ? <span className="muted">Stand {updated.toLocaleString('de-DE')}</span>
          : !balance.refreshing && <span className="muted">Noch kein Kontostand abgerufen.</span>}
        {balance.problem && <span role="alert" style={{ color: 'var(--error)' }}>{balance.problem}</span>}
        <div className="row studio-wrap">
          <Button disabled={balance.refreshing} onClick={() => void refresh()}>{balance.refreshing ? 'Aktualisiere …' : 'Aktualisieren'}</Button>
          <Button kind="ghost" onClick={() => void invoke('app.openExternal', 'https://higgsfield.ai/pricing')}>Auf Higgsfield ansehen</Button>
        </div>
      </section>
    </Modal>}
  </>
}
