import { useState } from 'react'
import { allModels, autoID, codexChatID, codexModels, isCodexModel, defaultModelID, modelFor, modelName, providerFor, providerInfo, resolveModel,
  typicalAnswerCost, type AIModel, type Provider } from '@shared/catalog'
import { effortLabel, type Agent, type Effort } from '@shared/models'
import { useSetting } from '@/lib/api'
import { Icon } from './Icon'
import { Orb } from './Orb'
import { Button } from './ui'
import './model-picker.css'

type ModelSettings = Pick<Agent, 'modelID' | 'effort'>
const efforts: Effort[] = ['standard', 'low', 'medium', 'high']
const effortSizes = [11, 13, 17, 21]
const price = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 })
const estimate = new Intl.NumberFormat('de-DE', { maximumSignificantDigits: 2 })

function familiesFor(provider: Provider): AIModel[][] {
  const families = new Map<string, AIModel[]>()
  for (const model of allModels) {
    if (model.provider !== provider || isCodexModel(model.id)) continue
    const family = families.get(model.family)
    if (family) family.push(model)
    else families.set(model.family, [model])
  }
  return [...families.values()]
}

export function ModelPicker({ name, modelID, effort, onChange, onClose, saving = false, problem }: ModelSettings & {
  name: string
  onChange: (patch: Partial<ModelSettings>) => void
  onClose: () => void
  saving?: boolean
  problem?: string | null
}): React.JSX.Element {
  const [preferred] = useSetting<string>('defaultModelID', defaultModelID)
  const initialProvider = providerFor(modelID)
  const [company, setCompany] = useState<'anthropic' | 'openai'>(initialProvider === 'openai' ? 'openai' : 'anthropic')
  const [subscription, setSubscription] = useState(initialProvider === 'claudeCode')
  const [useCodex, setUseCodex] = useState(isCodexModel(modelID))
  const showCodex = company === 'openai' && useCodex
  const provider = company === 'anthropic' && subscription ? 'claudeCode' : company
  const autoProvider = providerFor(resolveModel(autoID, preferred))
  const auto = modelID === autoID
  const committedModel = modelFor(modelID)

  return <section className="model-picker col" role="dialog" aria-modal="true" aria-labelledby="model-picker-title" aria-busy={saving}
    onKeyDown={(event) => {
      if (event.key !== 'Tab') return
      const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, select:enabled')]
      const first = controls[0], last = controls.at(-1)
      if (event.shiftKey && first === document.activeElement) { event.preventDefault(); last?.focus() }
      if (!event.shiftKey && last === document.activeElement) { event.preventDefault(); first?.focus() }
    }}>
    <header className="row model-picker-wrap">
      <h2 className="display grow" id="model-picker-title">{name.trim() ? `Modell für ${name.trim()}` : 'Modell für neuen Agenten'}</h2>
      <div className="row model-picker-tabs" role="group" aria-label="Anbieter">
        <Button small kind={company === 'anthropic' ? 'default' : 'ghost'} icon="asterisk"
          aria-pressed={company === 'anthropic'} onClick={() => setCompany('anthropic')}>Claude</Button>
        <Button small kind={company === 'openai' ? 'default' : 'ghost'} icon="circle"
          aria-pressed={company === 'openai'} onClick={() => setCompany('openai')}>OpenAI</Button>
      </div>
      <Button small kind="ghost" icon="x" aria-label="Modellauswahl schließen" onClick={onClose} autoFocus />
    </header>

    {company === 'anthropic' && <div className="row model-picker-tabs" role="group" aria-label="Claude-Zugang">
      <Button small kind={!subscription ? 'default' : 'ghost'} aria-pressed={!subscription}
        onClick={() => setSubscription(false)}>Mit API-Key</Button>
      <Button small kind={subscription ? 'default' : 'ghost'} aria-pressed={subscription}
        onClick={() => setSubscription(true)}>Mit Claude-Abo</Button>
    </div>}

    {company === 'openai' && <div className="row model-picker-tabs" role="group" aria-label="OpenAI-Zugang">
      <Button small kind={!useCodex ? 'default' : 'ghost'} aria-pressed={!useCodex}
        onClick={() => setUseCodex(false)}>Mit API-Key</Button>
      <Button small kind={useCodex ? 'default' : 'ghost'} aria-pressed={useCodex}
        onClick={() => setUseCodex(true)}>Mit ChatGPT-Abo</Button>
    </div>}

    <button type="button" className="model-choice model-auto row" aria-pressed={auto} disabled={saving}
      onClick={() => onChange({ modelID: autoID })}>
      <span className="model-auto-icon"><Icon name="git-branch" size={17} /></span>
      <span className="col grow">
        <span className="display">Auto</span>
        <span className="secondary">Piko wählt pro Nachricht ein passendes Modell. Bevorzugter Anbieter aus den Einstellungen: {providerInfo[autoProvider].displayName}.</span>
      </span>
      {auto && <Icon name="check" size={16} color="var(--accent)" />}
    </button>

    {problem && <p role="alert" className="model-problem">{problem}</p>}
    {!auto && modelID !== codexChatID && !committedModel && <p className="muted model-current" role="status">Gespeichertes Modell · {modelID}</p>}
    {showCodex ? <button type="button" className="model-choice model-auto row" aria-pressed={modelID === codexChatID}
      disabled={saving} onClick={() => onChange({ modelID: codexChatID })}>
      <span className="model-auto-icon"><Icon name="terminal" size={17} /></span>
      <span className="col grow">
        <span className="display">Codex · ChatGPT-Abo</span>
        <span className="secondary">Chat über dein Codex-Login. Codex verwendet sein Standardmodell.</span>
      </span>
      {modelID === codexChatID && <Icon name="check" size={16} color="var(--accent)" />}
    </button> : null}
    <div className="model-grid" aria-label={`Modelle von ${providerInfo[provider].displayName}`}>
      {(showCodex ? [...new Set(codexModels.map((m) => m.family))].map((family) => codexModels.filter((m) => m.family === family)) : familiesFor(provider)).map((family) => <ModelCard key={family[0].id} versions={family} current={modelID}
        disabled={saving} onPick={(value) => onChange({ modelID: value })} />)}
    </div>

    <section className="model-effort col" aria-labelledby="model-effort-title">
      <h3 className="display" id="model-effort-title">Gründlichkeit</h3>
      <div className="model-effort-grid" role="group" aria-label="Gründlichkeit">
        {efforts.map((value, index) => <button type="button" className="model-choice col" aria-pressed={effort === value}
          key={value} disabled={saving} onClick={() => onChange({ effort: value })}>
          <span className="model-drop"><Icon name="droplet" size={effortSizes[index]} fill="currentColor" /></span>{effortLabel[value]}
        </button>)}
      </div>
      <p className="muted">Mehr Gründlichkeit kann länger dauern und mehr kosten. Gilt ab der nächsten Nachricht.</p>
    </section>
  </section>
}

function ModelCard({ versions, current, disabled, onPick }: {
  versions: AIModel[]; current: string; disabled: boolean; onPick: (modelID: string) => void
}): React.JSX.Element {
  const [shownID, setShownID] = useState<string>()
  const selected = versions.find((item) => item.id === current)
  const model = selected ?? versions.find((item) => item.id === shownID) ?? versions[0]

  return <article className={`model-choice model-card${selected ? ' model-card-selected' : ''}`}>
    <button type="button" className="model-card-button col" disabled={disabled}
      aria-label={`${modelName(model)} wählen`} aria-pressed={!!selected} onClick={() => onPick(model.id)}>
      <span className="row model-card-title">
        <Orb color={model.colorHex} size={22} animated={false} />
        <span className="display grow">{model.family}</span>
        {selected && <Icon name="check" size={15} color="var(--accent)" />}
        {versions.length === 1 && <span className="muted">{model.version}</span>}
      </span>
      <span className="secondary model-card-blurb">{model.blurb}</span>
      <span className="row model-picker-wrap model-ratings">
        <Rating label="Stärke" icon="zap" value={model.power} />
        <Rating label="Tempo" icon="gauge" value={model.speed} />
        <Rating label="Günstig" icon="dollar-sign" value={model.thrift} />
      </span>
      {isCodexModel(model.id) ? <span className="muted model-price">Über ChatGPT-Abo · Verfügbarkeit abhängig vom Zugang</span> : model.provider === 'claudeCode' ? <span className="muted model-price">Im Claude-Abo enthalten<br />Zählt fürs 5-Stunden- und Wochenlimit</span>
        : <span className="muted model-price">
          <span title="Eingabe / Ausgabe">{price.format(model.inputPerMTok)} $ / {price.format(model.outputPerMTok)} $ je 1 Mio. Tokens</span>
          <br />≈ {estimate.format(typicalAnswerCost(model))} $ pro typische Antwort
        </span>}
    </button>
    {versions.length > 1 && <select className="field model-version" aria-label={`Version von ${model.family}`}
      title={`Version von ${model.family} wählen`} value={model.id} disabled={disabled} onChange={(event) => { setShownID(event.target.value); onPick(event.target.value) }}>
      {versions.map((version) => <option key={version.id} value={version.id}>{version.version}</option>)}
    </select>}
  </article>
}

function Rating({ label, icon, value }: { label: string; icon: string; value: number }): React.JSX.Element {
  const title = `${label} · ${value} von 5`
  return <span className="model-rating" role="img" aria-label={title} title={title}>
    <Icon name={icon} size={12} />
    {[1, 2, 3, 4, 5].map((dot) => <span key={dot} className={dot <= value ? 'model-dot filled' : 'model-dot'} />)}
  </span>
}
