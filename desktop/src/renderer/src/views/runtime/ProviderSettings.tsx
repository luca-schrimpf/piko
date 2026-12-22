import { useEffect, useState } from 'react'
import type { ClaudeCLIStatus, CodexCLIStatus } from '@shared/api/runtime'
import { claudeCodeForAllModels, claudeCodeOlderThan, providerInfo } from '@shared/catalog'
import { invoke, isWin } from '@/lib/api'
import { Icon } from '@/components/Icon'
import { Button } from '@/components/ui'
import { Card } from '../shell/bits'

// Settings → KI-Anbieter (APIKeysSettings in SettingsView.swift): API keys, Claude (Abo), Codex.
// ElevenLabs belongs to the voice module (VoiceSettings).

const ok = (text: string): React.JSX.Element => <span className="row" style={{ gap: 6, color: 'var(--ready)', fontSize: 13 }}><Icon name="circle-check" size={14} />{text}</span>
const warn = (text: string): React.JSX.Element => <span style={{ color: 'var(--waiting)', fontSize: 13 }}>{text}</span>
const footer = (text: string): React.JSX.Element => <div className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>{text}</div>
const openURL = (url: string): void => { void invoke('app.openExternal', url) }

function CommandRow({ label, command }: { label?: string; command: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <div className="row" style={{ gap: 10 }}>
      {label && <span>{label}</span>}
      <span className="grow" />
      <code className="selectable" style={{ fontFamily: 'var(--font-mono)', fontSize: 12, background: 'var(--raised)', padding: '3px 8px', borderRadius: 6 }}>{command}</code>
      <Button small onClick={() => { void navigator.clipboard.writeText(command); setCopied(true); setTimeout(() => setCopied(false), 1200) }}>{copied ? 'Kopiert' : 'Kopieren'}</Button>
    </div>
  )
}

function Header({ title, logo, children }: { title: string; logo: string; children?: React.ReactNode }): React.JSX.Element {
  return (
    <div className="row" style={{ gap: 10 }}>
      <Icon name={logo} size={17} color="var(--secondary)" />
      <span className="display" style={{ fontSize: 15 }}>{title}</span>
      <span className="grow" />
      {children}
    </div>
  )
}

function KeySection({ provider }: { provider: 'anthropic' | 'openai' }): React.JSX.Element {
  const info = providerInfo[provider]
  const [stored, setStored] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const load = (): void => { void invoke('secrets.get', info.secretAccount).then(setStored) }
  useEffect(load, [info.secretAccount])
  const save = async (): Promise<void> => {
    const key = input.trim()
    if (!key) return
    setChecking(true)
    const err = await invoke('runtime.testKey', provider, key).catch((e: unknown) => String(e))
    setChecking(false)
    if (err) { setProblem(err); return }
    await invoke('secrets.set', info.secretAccount, key)
    setInput(''); setProblem(null); load()
  }
  return (
    <Card style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Header title={info.displayName} logo={provider === 'openai' ? 'sparkle' : 'asterisk'}>
        {stored ? ok(`Hinterlegt · …${stored.slice(-4)}`) : <span className="muted" style={{ fontSize: 13 }}>Nicht hinterlegt</span>}
      </Header>
      <input className="field" type="password" value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save() }}
        placeholder={stored ? 'Neuen Key einfügen, um ihn zu ersetzen' : `API-Key einfügen (${info.keyPlaceholder})`} />
      <div className="row" style={{ gap: 8 }}>
        <a href="#" style={{ fontSize: 13 }} onClick={(e) => { e.preventDefault(); openURL(info.consoleURL) }}>Key bei {info.companyName} erstellen</a>
        <span className="grow" />
        {stored && <Button kind="danger" small onClick={() => void invoke('secrets.set', info.secretAccount, null).then(load)}>Entfernen</Button>}
        <Button kind="primary" small disabled={!input.trim() || checking} onClick={() => void save()}>{checking ? 'Prüfe …' : 'Sichern'}</Button>
      </div>
      {problem && <div style={{ color: 'var(--error)', fontSize: 13 }}>{problem}</div>}
    </Card>
  )
}

function ClaudeSection(): React.JSX.Element {
  const [status, setStatus] = useState<ClaudeCLIStatus | null>(null)
  const [checking, setChecking] = useState(false)
  const [token, setToken] = useState('')
  const [tokenError, setTokenError] = useState<string | null>(null)
  const check = async (): Promise<void> => { setChecking(true); setStatus(await invoke('runtime.claudeStatus')); setChecking(false) }
  useEffect(() => { void check() }, [])
  const saveToken = async (raw: string): Promise<void> => {
    const err = await invoke('runtime.saveClaudeToken', raw)
    setTokenError(err)
    if (!err) { setToken(''); void check() }
  }
  const installed = !!status?.installed
  const label = !status ? <span className="muted" style={{ fontSize: 13 }}>{checking ? '…' : 'Unbekannt'}</span>
    : !installed ? warn('Claude Code nicht gefunden')
      : status.usesSubscription ? ok('Mit Abo angemeldet')
        : status.loggedIn ? warn('Mit API-Key angemeldet, nicht mit Abo') : warn('Nicht angemeldet')
  const install = isWin() ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash'
  return (
    <Card style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Header title="Claude (Abo)" logo="asterisk">{label}</Header>
      {status && !installed && <CommandRow label="Installieren" command={install} />}
      {installed && <>
        <CommandRow label={status?.hasToken ? 'Langzeit-Token hinterlegt' : 'Langzeit-Token (empfohlen)'} command="claude setup-token" />
        <input className="field" type="password" value={token} onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && token.trim()) void saveToken(token) }}
          placeholder={status?.hasToken ? 'Neuen Token einfügen, um ihn zu ersetzen' : 'Token aus „claude setup-token“ einfügen (sk-ant-oat…)'} />
        <div className="row" style={{ gap: 8 }}>
          {tokenError && <span style={{ color: 'var(--error)', fontSize: 13 }}>{tokenError}</span>}
          <span className="grow" />
          {status?.hasToken && <Button kind="danger" small onClick={() => void saveToken('')}>Entfernen</Button>}
          <Button kind="primary" small disabled={!token.trim()} onClick={() => void saveToken(token)}>Sichern</Button>
        </div>
        {!status?.usesSubscription && !status?.hasToken && <CommandRow command="claude auth login --claudeai" />}
        {claudeCodeOlderThan(status?.version ?? null, claudeCodeForAllModels) && <>
          {warn('Opus 5.6 und Sonnet 5.6 brauchen ein neueres Claude Code. Bis dahin antwortet über das Abo die Version 5.5.')}
          <CommandRow label="Aktualisieren" command="claude install latest" />
        </>}
      </>}
      <div className="row" style={{ gap: 8 }}>
        <Button small disabled={checking} onClick={() => void check()}>{checking ? 'Prüfe …' : 'Status prüfen'}</Button>
        {status?.version && <span className="muted" style={{ fontSize: 12 }}>Version {status.version}</span>}
        <span className="grow" />
        <a href="#" style={{ fontSize: 13 }} onClick={(e) => { e.preventDefault(); openURL(providerInfo.claudeCode.consoleURL) }}>Abo-Limits ansehen</a>
      </div>
      {footer(installed
        ? 'Piko nutzt dafür das Claude Code auf diesem Computer – es braucht keinen API-Key. Am zuverlässigsten: Führe „claude setup-token“ im Terminal aus und füge den Token hier ein; er gilt etwa ein Jahr. Sonst nutzt Piko die normale Anmeldung von Claude Code, die gelegentlich abläuft. Antworten zählen dann auf dein 5-Stunden- und Wochenlimit.'
        : 'Dafür muss Claude Code installiert sein (claude.com/claude-code). Danach meldest du es einmal mit deinem Claude-Abo an und klickst auf „Status prüfen“.')}
    </Card>
  )
}

function CodexSection(): React.JSX.Element {
  const [status, setStatus] = useState<CodexCLIStatus | null>(null)
  const [checking, setChecking] = useState(false)
  const check = async (): Promise<void> => { setChecking(true); setStatus(await invoke('runtime.codexStatus')); setChecking(false) }
  useEffect(() => { void check() }, [])
  const installed = !!status?.installed
  const label = !status ? <span className="muted" style={{ fontSize: 13 }}>…</span>
    : !installed ? warn('Codex nicht gefunden')
      : status.usesChatGPT ? ok('Mit ChatGPT angemeldet') : status.loggedIn ? ok('Mit API-Key angemeldet') : warn('Nicht angemeldet')
  return (
    <Card style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Header title="Codex" logo="sparkle">{label}</Header>
      {status && !installed && <CommandRow label="Installieren" command="npm install -g @openai/codex" />}
      {status && installed && !status.loggedIn && <CommandRow label="Anmelden" command="codex login" />}
      <div className="row" style={{ gap: 8 }}>
        <Button small disabled={checking} onClick={() => void check()}>{checking ? 'Prüfe …' : 'Status prüfen'}</Button>
        {status?.version && <span className="muted" style={{ fontSize: 12 }}>Version {status.version}</span>}
        <span className="grow" />
        <a href="#" style={{ fontSize: 13 }} onClick={(e) => { e.preventDefault(); openURL('https://chatgpt.com/codex') }}>Codex im Web</a>
      </div>
      {footer(installed
        ? 'Wähl im Chat unter OpenAI „Mit ChatGPT-Abo“ und dann Codex. Coding-Agenten mit OpenAI-Modellen verwenden ebenfalls Codex auf diesem Computer. Codex behält seine Anmeldung selbst; Piko speichert dafür nichts. Mit ChatGPT-Anmeldung zählt die Arbeit auf dein ChatGPT-Abo.'
        : 'Codex ist nicht installiert. Führe den Befehl im Terminal aus (braucht Node.js), danach „codex login“ – dann klick auf „Status prüfen“.')}
    </Card>
  )
}

export function ProviderSettings(): React.JSX.Element {
  return (
    <div className="col" style={{ gap: 12 }}>
      <KeySection provider="anthropic" />
      <KeySection provider="openai" />
      <ClaudeSection />
      <CodexSection />
      {footer(`Keys liegen verschlüsselt auf diesem Computer (${isWin() ? 'Windows-Anmeldeschutz' : 'macOS-Schlüsselbund'}) und werden nur an den jeweiligen Anbieter geschickt.`)}
    </div>
  )
}
