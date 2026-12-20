import { useEffect, useState, type ReactNode } from 'react'
import { allModels, autoID, defaultModelID, modelDisplayName, modelName, providerInfo, type Provider } from '@shared/catalog'
import { quickShortcutDefault, quickShortcutKey, quickShortcutLabel, quickShortcuts, type QuickShortcut } from '@shared/api/shell'
import { Button, Field, PanelHeader, Select, ToggleRow } from '@/components/ui'
import { invoke, isMac, modKey, useSetting } from '@/lib/api'
import { ProviderSettings } from '../runtime/ProviderSettings'
import { DictationSection, SmartDictationSection, VoiceSettings } from '../voice/VoiceSettings'
import { LoginItemSection, PhoneInboxSection } from '../library/LibrarySettings'
import { UpdateSettings } from '../delivery/UpdateSettings'
import './settings.css'

type Tab = 'providers' | 'general' | 'shortcuts' | 'voice' | 'updates'
const tabs: { id: Tab; label: string }[] = [
  { id: 'providers', label: 'KI-Anbieter' },
  { id: 'general', label: 'Allgemein' },
  { id: 'shortcuts', label: 'Kurzbefehle' },
  { id: 'voice', label: 'Stimme & Diktat' },
  { id: 'updates', label: 'Updates' }
]

const amount = new Intl.NumberFormat('de-DE', { useGrouping: false, maximumFractionDigits: 2 })
const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error)

export function SettingsView(): React.JSX.Element {
  const [tab, setTab] = useState<Tab>('providers')
  return (
    <section className="panel grow col settings-pane" aria-label="Einstellungen">
      <PanelHeader title="Einstellungen" />
      <nav className="row settings-nav" aria-label="Einstellungsbereiche">
        {tabs.map(({ id, label }) => <Button small key={id} kind={tab === id ? 'default' : 'ghost'}
          aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{label}</Button>)}
      </nav>
      <div key={tab} className="grow settings-scroll">
        <div className="settings-content">
          {tab === 'providers' && <ProviderSettings />}
          {tab === 'general' && <GeneralSettings />}
          {tab === 'shortcuts' && <ShortcutSettings />}
          {tab === 'voice' && <VoiceSettings openShortcuts={() => setTab('shortcuts')} />}
          {tab === 'updates' && <UpdateSettings />}
        </div>
      </div>
    </section>
  )
}

function Section({ title, footer, children }: { title: string; footer?: string; children: ReactNode }): React.JSX.Element {
  return <section className="settings-section col">
    <h2 className="display secondary">{title}</h2>
    <div className="card col settings-card">{children}</div>
    {footer && <p className="muted">{footer}</p>}
  </section>
}

function GeneralSettings(): React.JSX.Element {
  const [notifications, setNotifications] = useSetting('notificationsEnabled', true)
  const [menuBar] = useSetting('showMenuBar', true)
  const [changing, setChanging] = useState(false)
  const [problem, setProblem] = useState('')

  async function showMenuBar(value: boolean): Promise<void> {
    setChanging(true)
    setProblem('')
    try {
      await invoke('settings.set', 'showMenuBar', value)
      await invoke('shell.tray.apply')
    } catch (error) {
      setProblem(errorText(error))
      try { await invoke('settings.set', 'showMenuBar', menuBar) }
      catch (restoreError) { setProblem(errorText(restoreError)) }
    } finally { setChanging(false) }
  }

  return <>
    <Section title="Im Hintergrund" footer="Piko bleibt nach dem Schließen des Fensters für Kurzbefehle und Automationen im Hintergrund geöffnet.">
      <ToggleRow title={isMac() ? 'Piko in der Menüleiste zeigen' : 'Piko im Infobereich zeigen'} on={menuBar}
        disabled={changing} onChange={(value) => void showMenuBar(value)} />
      <ToggleRow title="Mitteilungen für Automationen und Freigaben" on={notifications} onChange={setNotifications} />
      <LoginItemSection />
      {problem && <p role="alert" className="settings-error">{problem}</p>}
    </Section>
    <Section title="Vom iPhone"><PhoneInboxSection /></Section>
    <BudgetSettings />
    <DefaultModelSettings />
    <Prices />
  </>
}

function BudgetSettings(): React.JSX.Element {
  const [stored] = useSetting('totalBudgetUSD', 0)
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState('')
  const value = draft ?? amount.format(stored)
  const trimmed = value.trim()
  const valid = /^\d+(?:[.,]\d{1,2})?$/.test(trimmed) && Number.isFinite(Number(trimmed.replace(',', '.')))

  async function save(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!valid || saving) return
    setSaving(true)
    setProblem('')
    try {
      await invoke('settings.set', 'totalBudgetUSD', Number(trimmed.replace(',', '.')))
      setDraft(null)
    } catch (error) { setProblem(errorText(error)) }
    finally { setSaving(false) }
  }

  return <Section title="Budget" footer="Das Limit gilt für alle Agenten zusammen. 0 bedeutet kein Limit. Piko warnt ab 80 Prozent und stoppt neue Anfragen bei 100 Prozent.">
    <form className="row settings-budget" onSubmit={(event) => void save(event)}>
      <Field label="Gesamtlimit pro Monat ($)" inputMode="decimal" value={value} disabled={saving}
        aria-invalid={draft !== null && !valid} onChange={(event) => setDraft(event.target.value)} />
      <Button type="submit" disabled={draft === null || !valid || saving}>Sichern</Button>
    </form>
    {draft !== null && !valid && <p className="settings-error" role="status">Gib einen Betrag ab 0 mit höchstens zwei Nachkommastellen ein.</p>}
    {problem && <p className="settings-error" role="alert">{problem}</p>}
  </Section>
}

function DefaultModelSettings(): React.JSX.Element {
  const [modelID, setModelID] = useSetting('defaultModelID', defaultModelID)
  const groups: Provider[] = ['claudeCode', 'anthropic', 'openai']
  return <Section title="Neue Agenten" footer="Neue Agenten übernehmen dieses Modell. Du kannst es für jeden Agenten einzeln ändern.">
    <label className="settings-label">
      <span className="label">Standardmodell</span>
      <select className="field" value={modelID} onChange={(event) => setModelID(event.target.value)}>
        <option value={autoID}>Auto</option>
        {modelID !== autoID && !allModels.some((model) => model.id === modelID) && <option value={modelID}>{modelID}</option>}
        {groups.map((provider) => <optgroup key={provider} label={provider === 'anthropic' ? 'Claude (API)' : providerInfo[provider].displayName}>
          {allModels.filter((model) => model.provider === provider).map((model) => <option value={model.id} key={model.id}>{model.provider === 'anthropic' ? `${modelName(model)} · API` : modelDisplayName(model.id)}</option>)}
        </optgroup>)}
      </select>
    </label>
  </Section>
}

function Prices(): React.JSX.Element {
  const models = allModels.filter((model) => model.provider === 'anthropic')
  return <Section title="Preise" footer="Die Übersicht zeigt die regulären Claude-API-Preise aus Pikos Modellkatalog. Claude (Abo) zählt stattdessen zum Abo-Limit.">
    <table className="settings-prices">
      <caption>Claude API pro 1 Mio. Tokens</caption>
      <thead><tr><th scope="col">Modell</th><th scope="col">Eingabe</th><th scope="col">Ausgabe</th></tr></thead>
      <tbody>{models.map((model) => <tr key={model.id}>
        <th scope="row">{modelName(model)}</th><td>{amount.format(model.inputPerMTok)} $</td><td>{amount.format(model.outputPerMTok)} $</td>
      </tr>)}</tbody>
    </table>
  </Section>
}

function ShortcutSettings(): React.JSX.Element {
  const platform = window.piko.platform
  const [shortcut] = useSetting<QuickShortcut>(quickShortcutKey, quickShortcutDefault)
  const [conflicts, setConflicts] = useState<string[]>([])
  const [changing, setChanging] = useState(false)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    void invoke('shell.shortcuts.conflicts').then(setConflicts).catch((error: unknown) => setProblem(errorText(error)))
  }, [])

  async function apply(value: QuickShortcut): Promise<void> {
    setChanging(true)
    setProblem('')
    try {
      await invoke('settings.set', quickShortcutKey, value)
      setConflicts(await invoke('shell.shortcuts.apply'))
    } catch (error) { setProblem(errorText(error)) }
    finally { setChanging(false) }
  }

  return <>
    <Section title="Schnellfenster" footer={`Von überall eine Frage an Piko stellen. Esc schließt das Schnellfenster. ${modKey()}↩ öffnet den Chat im Hauptfenster.`}>
      <fieldset disabled={changing} className="settings-fieldset">
        <Select label="Schnellfenster öffnen" value={shortcut} onChange={(value) => void apply(value)}
          options={quickShortcuts.map((value) => ({ value, label: quickShortcutLabel(value, platform) }))} />
      </fieldset>
      {conflicts.length > 0 && <p role="alert" className="settings-error">{conflicts.join(', ')} ist bereits belegt. Wähl ein anderes Kürzel.</p>}
      {problem && <p role="alert" className="settings-error">{problem}</p>}
    </Section>
    <DictationSection mac={isMac()} />
    <SmartDictationSection />
  </>
}
