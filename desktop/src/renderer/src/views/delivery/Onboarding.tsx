import { useCallback, useEffect, useState } from 'react'
import { Orb } from '@/components/Orb'
import { Button, Field } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { invoke } from '@/lib/api'
import type { SetupStatus, TerminalCommand } from '@shared/api/delivery'

type Step = 'welcome' | 'claude' | 'keys' | 'codex' | 'done'
const STEPS: Step[] = ['welcome', 'claude', 'keys', 'codex', 'done']

function Check({ ok, label, detail }: { ok: boolean; label: string; detail?: string }): React.JSX.Element {
  return (
    <div className="row" style={{ alignItems: 'flex-start' }}>
      <Icon name={ok ? 'circle-check' : 'circle'} size={16} color={ok ? 'var(--ready)' : 'var(--muted)'} style={{ marginTop: 2, flex: 'none' }} />
      <div className="grow"><div>{label}</div>{detail && <div className="muted" style={{ fontSize: 12 }}>{detail}</div>}</div>
    </div>
  )
}

/** A command the user can copy or run in a terminal window. */
function CommandBox({ id, status }: { id: TerminalCommand; status: SetupStatus }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const cmd = status.commands[id]
  return (
    <div className="row card" style={{ padding: '8px 10px' }}>
      <code className="grow ellipsis" style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }} title={cmd}>{cmd}</code>
      <Button small icon={copied ? 'check' : 'copy'} onClick={() => { void navigator.clipboard.writeText(cmd); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>{copied ? 'Kopiert' : 'Kopieren'}</Button>
      <Button small icon="terminal" onClick={() => void invoke('delivery.openTerminal', id)}>{status.platform === 'win32' ? 'In PowerShell öffnen' : 'Im Terminal öffnen'}</Button>
    </div>
  )
}

/** First-start setup assistant: welcome → Claude (subscription) → API keys → Codex → done. Everything can be skipped. */
export function Onboarding({ onDone }: { onDone: () => void }): React.JSX.Element {
  const [step, setStep] = useState<Step>('welcome')
  const [status, setStatus] = useState<SetupStatus | null>(null)
  const [checking, setChecking] = useState(false)
  const [token, setToken] = useState('')
  const [tokenError, setTokenError] = useState<string | null>(null)
  const [keys, setKeys] = useState({ anthropic: '', openai: '', elevenlabs: '' })

  const refresh = useCallback(async () => {
    setChecking(true)
    try { setStatus(await invoke('delivery.setupStatus')) } finally { setChecking(false) }
  }, [])
  useEffect(() => { void refresh() }, [refresh])

  const index = STEPS.indexOf(step)
  const next = (): void => setStep(STEPS[Math.min(index + 1, STEPS.length - 1)])
  const back = (): void => setStep(STEPS[Math.max(index - 1, 0)])
  const win = (status?.platform ?? window.piko.platform) === 'win32'

  const saveToken = async (): Promise<void> => {
    const err = await invoke('delivery.saveClaudeToken', token)
    setTokenError(err)
    if (!err) { setToken(''); await refresh() }
  }
  const saveKeys = async (): Promise<void> => {
    for (const [account, value] of Object.entries(keys)) if (value.trim()) await invoke('secrets.set', account, value.trim())
    setKeys({ anthropic: '', openai: '', elevenlabs: '' })
    await refresh()
  }
  const anyKey = Object.values(keys).some((v) => v.trim())
  const claudeOk = !!status?.claude.installed && (status.claude.loggedIn || status.hasToken)

  return (
    <div className="col drag" style={{ height: '100%', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <div className="panel no-drag col" style={{ width: 'min(620px, 100%)', maxHeight: '100%', padding: 28, gap: 16, overflow: 'auto' }}>
        {step === 'welcome' && <>
          <div className="row" style={{ justifyContent: 'center', padding: '8px 0' }}><Orb color="var(--accent)" size={96} mood="happy" /></div>
          <div className="display" style={{ fontSize: 24, textAlign: 'center' }}>Willkommen bei Piko</div>
          <div className="secondary" style={{ textAlign: 'center' }}>
            Dein Team aus KI-Agenten. In wenigen Schritten verbindest du Piko mit deinen eigenen Zugängen –
            deinem Claude-Abo, auf Wunsch mit API-Keys und Codex. Du kannst jeden Schritt überspringen und später in den Einstellungen nachholen.
          </div>
        </>}

        {step === 'claude' && status && <>
          <div className="display" style={{ fontSize: 20 }}>Claude (Abo)</div>
          <div className="secondary">Piko nutzt dein Claude-Abo über „Claude Code“. Es braucht dafür keinen API-Key.</div>
          <Check ok={status.claude.installed} label={status.claude.installed ? `Claude Code ist installiert${status.claude.version ? ` (${status.claude.version})` : ''}` : 'Claude Code ist nicht installiert'} />
          {!status.claude.installed && <>
            <div className="secondary">Führe diesen Befehl {win ? 'in PowerShell' : 'im Terminal'} aus. Danach klickst du auf „Erneut prüfen“.</div>
            <CommandBox id="installClaude" status={status} />
          </>}
          {status.claude.installed && <>
            <Check ok={status.claude.loggedIn} label={status.claude.loggedIn ? 'Bei Claude angemeldet' : 'Noch nicht angemeldet'}
              detail={status.claude.loggedIn && !status.claude.usesSubscription ? 'Angemeldet mit einem API-Konto, nicht mit dem Abo – Antworten werden pro Token abgerechnet.' : undefined} />
            {!status.claude.loggedIn && <CommandBox id="claudeLogin" status={status} />}
            <Check ok={status.hasToken} label={status.hasToken ? 'Langzeit-Token gespeichert' : 'Langzeit-Token (empfohlen)'}
              detail={status.hasToken ? undefined : 'Die normale Anmeldung läuft gelegentlich ab. Mit einem Token (gilt etwa ein Jahr) passiert das nicht.'} />
            {!status.hasToken && <>
              <div className="secondary" style={{ fontSize: 12 }}>1. Befehl ausführen und im Browser bestätigen. 2. Den Token (beginnt mit sk-ant-oat) hier einfügen.</div>
              <CommandBox id="claudeSetupToken" status={status} />
              <div className="row">
                <div className="grow"><Field type="password" value={token} placeholder="sk-ant-oat…" onChange={(e) => { setToken(e.target.value); setTokenError(null) }} /></div>
                <Button kind="accent" disabled={!token.trim()} onClick={() => void saveToken()}>Speichern</Button>
              </div>
              {tokenError && <div style={{ color: 'var(--error)', fontSize: 12 }}>{tokenError}</div>}
            </>}
          </>}
          <div><Button small icon="refresh-cw" disabled={checking} onClick={() => void refresh()}>Erneut prüfen</Button></div>
        </>}

        {step === 'keys' && status && <>
          <div className="display" style={{ fontSize: 20 }}>API-Keys (optional)</div>
          <div className="secondary">
            Nur nötig, wenn du Modelle per API nutzen willst (Abrechnung pro Token) oder Stimmen von ElevenLabs. Die Keys werden verschlüsselt
            ({win ? 'Windows-Anmeldedaten (DPAPI)' : 'Schlüsselbund'}) gespeichert.
          </div>
          {([['anthropic', 'Anthropic (Claude API)', 'sk-ant-…'], ['openai', 'OpenAI', 'sk-…'], ['elevenlabs', 'ElevenLabs', 'Key aus elevenlabs.io']] as const).map(([k, label, ph]) => (
            <Field key={k} type="password" label={`${label}${status.keys[k] ? ' – gespeichert' : ''}`} value={keys[k]}
              placeholder={status.keys[k] ? 'Neuen Key einfügen, um ihn zu ersetzen' : ph} onChange={(e) => setKeys({ ...keys, [k]: e.target.value })} />
          ))}
          <div><Button kind="accent" disabled={!anyKey} onClick={() => void saveKeys()}>Keys speichern</Button></div>
        </>}

        {step === 'codex' && status && <>
          <div className="display" style={{ fontSize: 20 }}>Codex (optional)</div>
          <div className="secondary">Mit Codex arbeiten Coding-Agenten auf Wunsch mit OpenAI-Modellen, über dein ChatGPT-Abo.</div>
          {!status.node && !status.codex.installed && <Check ok={false} label="Node.js fehlt" detail="Codex braucht Node.js (nodejs.org). Danach hier erneut prüfen." />}
          <Check ok={status.codex.installed} label={status.codex.installed ? 'Codex ist installiert' : 'Codex ist nicht installiert'} />
          {!status.codex.installed && <CommandBox id="installCodex" status={status} />}
          {status.codex.installed && <>
            <Check ok={status.codex.loggedIn} label={status.codex.loggedIn ? 'Bei Codex angemeldet' : 'Noch nicht angemeldet'} />
            {!status.codex.loggedIn && <CommandBox id="codexLogin" status={status} />}
          </>}
          <div><Button small icon="refresh-cw" disabled={checking} onClick={() => void refresh()}>Erneut prüfen</Button></div>
        </>}

        {step === 'done' && status && <>
          <div className="row" style={{ justifyContent: 'center', padding: '8px 0' }}><Orb color="var(--accent)" size={80} mood="happy" /></div>
          <div className="display" style={{ fontSize: 22, textAlign: 'center' }}>Fertig – Piko ist bereit</div>
          <Check ok={claudeOk} label="Claude (Abo)" detail={claudeOk ? undefined : 'Nicht eingerichtet – Einstellungen → Claude (Abo)'} />
          <Check ok={Object.values(status.keys).some(Boolean)} label="API-Keys" detail={Object.values(status.keys).some(Boolean) ? undefined : 'Keine gespeichert (optional)'} />
          <Check ok={status.codex.installed && status.codex.loggedIn} label="Codex" detail={status.codex.installed && status.codex.loggedIn ? undefined : 'Nicht eingerichtet (optional)'} />
          <div className="muted" style={{ textAlign: 'center', fontSize: 12 }}>Alles lässt sich später in den Einstellungen ändern.</div>
        </>}

        <div className="row" style={{ marginTop: 8 }}>
          <div className="row" style={{ gap: 6 }}>
            {STEPS.map((s, i) => <div key={s} style={{ width: 6, height: 6, borderRadius: 3, background: i <= index ? 'var(--accent)' : 'var(--raised-hover)' }} />)}
          </div>
          <div className="grow" />
          {index > 0 && step !== 'done' && <Button kind="ghost" onClick={back}>Zurück</Button>}
          {step === 'welcome' && <Button kind="ghost" onClick={onDone}>Überspringen</Button>}
          {step !== 'welcome' && step !== 'done' && <Button kind="ghost" onClick={next}>Überspringen</Button>}
          {step === 'done'
            ? <Button kind="accent" onClick={onDone}>Piko starten</Button>
            : <Button kind="accent" onClick={next}>{step === 'welcome' ? "Los geht's" : 'Weiter'}</Button>}
        </div>
      </div>
    </div>
  )
}
