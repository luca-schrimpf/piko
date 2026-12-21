import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { newAgent, type Agent, effortLabel } from '@shared/models'
import { agentTraits, autoID, defaultModelID, modelDisplayName, modelFor, providerFor, subscriptionPrefix, toggleTrait, traitInfo, type AgentTrait } from '@shared/catalog'
import type { ConnectionEntry, Skill } from '@shared/api/library'
import { Icon } from '@/components/Icon'
import { ModelPicker } from '@/components/ModelPicker'
import { Orb, orbFaces, orbMoods, presenceOf, type OrbMood } from '@/components/Orb'
import { Button, Modal, Toggle } from '@/components/ui'
import { invoke, isMac, useQuery } from '@/lib/api'
import { Confirm, Segmented } from './bits'
import { VoiceSelect } from './VoiceSelect'

// AgentEditorView.swift: create or edit an agent. Changes apply only on "Sichern"/"Anlegen".

export type EditorTarget = { kind: 'new' } | { kind: 'newVideo' } | { kind: 'newVoice' } | { kind: 'edit'; agent: Agent }

/** Theme.agentPalette */
export const agentPalette = ['#5AA9FF', '#9B7BFF', '#FF6FB5', '#4FD1A5', '#FFB547', '#FF7A6B', '#7CE38B', '#B48CFF']
const SKILL_PAGE = 20
const HIGGSFIELD = { name: 'higgsfield', url: 'https://mcp.higgsfield.ai/mcp' }

type Conn = { name: string; url: string }
const parseConnections = (raw: string): Conn[] => raw.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
  const i = l.indexOf(' ')
  return i < 0 ? { name: l, url: '' } : { name: l.slice(0, i), url: l.slice(i + 1).trim() }
}).filter((c) => c.url)

export function AgentEditor({ target, onClose, onCreate }: { target: EditorTarget; onClose: () => void; onCreate: (a: Agent) => void }): React.JSX.Element {
  const editing = target.kind === 'edit' ? target.agent : null
  const agents = useQuery(() => invoke('db.agents.list'), ['agents'])
  const folders = useQuery(() => invoke('db.folders.list'), ['folders']) ?? []
  const defaultModel = useQuery(async () => {
    const saved = await invoke('settings.get', 'defaultModelID')
    return typeof saved === 'string' && saved ? saved : defaultModelID
  }, ['settings'])
  const [skills, setSkills] = useState<Skill[]>([])
  const [servers, setServers] = useState<ConnectionEntry[]>([])
  useEffect(() => {
    invoke('library.skills.list').then(setSkills).catch(() => {})
    invoke('library.connections.state').then((s) => setServers(s.servers)).catch(() => {})
  }, [])

  const [d, setD] = useState<Agent>(() => editing ? { ...editing } : newAgent({ name: '', role: '', colorHex: agentPalette[1], modelID: defaultModelID }))
  const [loaded, setLoaded] = useState(!!editing)
  const [previewMood, setPreviewMood] = useState<OrbMood>('idle')
  const [skillQuery, setSkillQuery] = useState('')
  const [skillLimit, setSkillLimit] = useState(SKILL_PAGE)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [pickingModel, setPickingModel] = useState(false)
  const modelButton = useRef<HTMLButtonElement>(null)
  const closeModelPicker = (): void => {
    setPickingModel(false)
    requestAnimationFrame(() => modelButton.current?.focus())
  }
  const set = (p: Partial<Agent>): void => setD((x) => ({ ...x, ...p }))

  /** Connections and coding run through Claude Code: switch to the Abo variant of the chosen model. */
  const subscriptionModel = (id: string): string => {
    if (providerFor(id) === 'claudeCode' && modelFor(id)) return id
    return modelFor(subscriptionPrefix + id) ? subscriptionPrefix + id : 'abo:claude-opus-5-5'
  }

  // New agents: template, unused colour, random face (once the agent list is there).
  useEffect(() => {
    if (loaded || editing || !agents || defaultModel === undefined) return
    setLoaded(true)
    const used = new Set(agents.map((a) => a.colorHex))
    const colorHex = agentPalette.find((c) => !used.has(c)) ?? agentPalette[Math.floor(Math.random() * agentPalette.length)]
    const face = orbFaces[Math.floor(Math.random() * orbFaces.length)].id
    const base: Partial<Agent> = { colorHex, face, modelID: defaultModel }
    if (target.kind === 'newVideo') Object.assign(base, {
      name: 'Video', role: 'Erstellt Videos und Bilder mit Higgsfield',
      systemPrompt: 'Du erstellst für den Nutzer Videos und Bilder mit Higgsfield – aus Text, aus seinen Referenzvideos und Fotos, z. B. Personen in einem Video durch Gesichter von Fotos ersetzen. Frag kurz nach, was fehlt (Länge, Format 9:16 oder 16:9, Stil), schlag passende Modelle mit Preis vor und generiere erst nach seinem Ja. Zeig fertige Videos immer im Chat.',
      connectionsRaw: `${HIGGSFIELD.name} ${HIGGSFIELD.url}`, modelID: 'abo:claude-sonnet-5-5'
    })
    if (target.kind === 'newVoice') Object.assign(base, {
      name: 'Voice', role: 'Schreibt Sprechertexte und spricht sie ein',
      systemPrompt: `Du schreibst für den Nutzer Texte zum Einsprechen – Werbespots, Intros, Erklärvideos, Podcasts, Hörbücher – und sprichst sie ein (make_voiceover mit engine local: Piko-Stimmen, laufen gratis auf seinem ${isMac() ? 'Mac' : 'Computer'}, 31 Sprachen). Schreib so, wie gesprochen wird: Zahlen und Abkürzungen ausgeschrieben, kurze Sätze, keine Markdown-Zeichen. Regieanweisungen setzt du in eckigen Klammern in den Text, sie gelten für den folgenden Satz: [lacht], [flüstert], [seufzt], [aufgeregt], [traurig], [ironisch], Pausen als [Pause], [kurze Pause] oder [Pause 2s]. Piko spielt sie beim Einsprechen, statt sie vorzulesen. Setz sie sparsam ein, dort wo sie wirken. Über dem Chat hat der Nutzer das Voice-Studio, wo er Modell und Stimme wählt und selbst einspricht; nimmst du selbst auf, nimm seine dort gewählte Stimme, wenn er nichts anderes sagt. Zeig Aufnahmen immer im Chat.`,
      voiceStudio: true, allowVoiceovers: true, modelID: 'abo:claude-sonnet-5-5'
    })
    setD((x) => ({ ...x, ...base }))
  }, [agents, loaded, editing, target.kind, defaultModel])

  const connections = parseConnections(d.connectionsRaw)
  const allConnections: Conn[] = [...servers.map((s) => ({ name: s.name, url: s.url })), ...connections.filter((c) => !servers.some((s) => s.name === c.name))]
  const setConnection = (c: Conn, on: boolean): void => {
    const next = on ? [...connections.filter((x) => x.name !== c.name), c] : connections.filter((x) => x.name !== c.name)
    set({ connectionsRaw: next.map((x) => `${x.name} ${x.url}`).join('\n'), ...(on ? { modelID: subscriptionModel(d.modelID) } : {}) })
  }

  const visibleSkills = useMemo(() => {
    const qq = skillQuery.trim().toLowerCase()
    const all = skills.filter((s) => !qq || s.name.toLowerCase().includes(qq) || s.description.toLowerCase().includes(qq))
    const on = all.filter((s) => d.skills.includes(s.id)), rest = all.filter((s) => !d.skills.includes(s.id))
    return { items: [...on, ...rest.slice(0, skillLimit)], hidden: Math.max(0, rest.length - skillLimit) }
  }, [skills, skillQuery, skillLimit, d.skills])

  async function chooseProject(): Promise<void> {
    const p = await invoke('app.pickFolder', 'Ordner des Code-Projekts, in dem der Agent arbeiten soll')
    if (!p) return
    let modelID = d.modelID
    // Coding agents run through Claude Code (Codex for OpenAI models): otherwise switch to the Abo variant.
    if (providerFor(modelID) === 'anthropic' && modelFor(subscriptionPrefix + modelID)) modelID = subscriptionPrefix + modelID
    else if (modelID !== autoID && providerFor(modelID) !== 'claudeCode' && providerFor(modelID) !== 'openai') modelID = 'abo:claude-opus-5-5'
    set({ projectPath: p, modelID })
  }

  const canSave = loaded && d.name.trim().length > 0
  async function save(): Promise<void> {
    if (!canSave) return
    const skillIds = new Set(skills.map((s) => s.id))
    const fixed: Agent = {
      ...d,
      name: d.name.trim(),
      role: d.role.trim() || 'Agent',
      skills: skills.length ? d.skills.filter((s) => skillIds.has(s)) : d.skills,
      allowMacControl: d.macAssistant && d.allowMacControl,
      allowCommands: !!d.projectPath && d.allowCommands,
      canCreateAgents: !d.isMain && d.canCreateAgents,
      allowBrowser: d.browserTesting && d.allowBrowser,
      allowUploads: connections.length > 0 && d.allowUploads,
      monthlyBudgetUSD: Math.max(0, d.monthlyBudgetUSD || 0),
      folderId: d.isMain ? null : d.folderId
    }
    if (editing) {
      await invoke('db.agents.put', fixed)
    } else {
      const created = await invoke('db.agents.put', { ...fixed, sortIndex: Math.max(0, ...(agents ?? []).map((a) => a.sortIndex)) + 1, createdAt: new Date().toISOString() })
      onCreate(created)
    }
    onClose()
  }

  const home = (p: string): string => p.replace(/^(\/Users\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/, '~')
  const mac = isMac()

  return (
    <Modal onClose={pickingModel ? closeModelPicker : onClose} width={580}>
      {pickingModel && <ModelPicker name={d.name} modelID={d.modelID} effort={d.effort} onChange={set} onClose={closeModelPicker} />}
      <div className="col" style={{ display: pickingModel ? 'none' : undefined, gap: 0, margin: -20, maxHeight: '86vh' }}>
        <div className="row" style={{ gap: 20, padding: 24 }}>
          <button title="Klicken: Stimmungen ausprobieren" onClick={() => setPreviewMood(orbMoods[(orbMoods.indexOf(previewMood as never) + 1) % orbMoods.length])}
            style={{ width: 100, height: 100, border: 'none', background: 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
            <Orb color={d.colorHex} face={d.face} mood={previewMood} size={84} gaze />
          </button>
          <div className="col grow" style={{ gap: 8 }}>
            <input autoFocus value={d.name} placeholder="Name" onChange={(e) => set({ name: e.target.value })}
              className="display" style={{ fontSize: 26, background: 'transparent', border: 'none', outline: 'none' }} />
            <input value={d.role} placeholder="Rolle, z. B. Belegsammler" onChange={(e) => set({ role: e.target.value })}
              style={{ fontSize: 14, color: 'var(--secondary)', background: 'transparent', border: 'none', outline: 'none' }} />
            <div className="muted" style={{ fontSize: 11 }}>{presenceOf(previewMood).label}</div>
          </div>
        </div>

        <div className="col" style={{ gap: 16, padding: '0 24px 8px', overflowY: 'auto', flex: 1 }}>
          <Section title="Maskottchen">
            <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
              {agentPalette.map((c) => (
                <button key={c} aria-label={`Farbe ${c}`} onClick={() => set({ colorHex: c })} style={{
                  width: 26, height: 26, borderRadius: 13, background: c, border: d.colorHex === c ? '2.5px solid #fff' : 'none'
                }} />
              ))}
              <input type="color" title="Eigene Farbe wählen" value={/^#[0-9a-f]{6}$/i.test(d.colorHex) ? d.colorHex : '#5AA9FF'}
                onChange={(e) => set({ colorHex: e.target.value.toUpperCase() })} style={{ width: 30, height: 28, background: 'transparent', border: 'none', padding: 0 }} />
            </div>
            <Line label="Gesicht"><Segmented value={d.face} options={orbFaces.map((f) => ({ value: f.id, label: f.label }))} onChange={(face) => set({ face })} /></Line>
          </Section>

          <Section title="Persönlichkeit" footer="Wie der Agent antwortet. Für alles Weitere gibt es das Feld darunter.">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 }}>
              {agentTraits.map((t: AgentTrait) => {
                const on = d.traits.includes(t)
                return (
                  <button key={t} onClick={() => set({ traits: toggleTrait(d.traits, t) })} className="row" style={{
                    gap: 6, padding: '8px 10px', borderRadius: 8, fontSize: 12, fontWeight: 500, textAlign: 'left',
                    color: on ? 'var(--text)' : 'var(--secondary)', background: on ? 'var(--raised)' : 'var(--card)',
                    border: `1px solid ${on ? 'rgba(232,165,73,0.7)' : 'var(--hairline)'}`
                  }}><Icon name={traitInfo[t].icon} size={13} /><span className="ellipsis">{traitInfo[t].label}</span></button>
                )
              })}
            </div>
          </Section>

          <Section title="Rolle & Verhalten" footer="Was soll der Agent können, wie soll er antworten? Das ist sein Systemprompt.">
            <textarea className="field" rows={4} value={d.systemPrompt} onChange={(e) => set({ systemPrompt: e.target.value })} />
          </Section>

          <Section title="Modell">
            <Button ref={modelButton} disabled={!loaded} aria-haspopup="dialog" icon="sliders-horizontal" onClick={() => setPickingModel(true)}>
              {modelDisplayName(d.modelID)} · {effortLabel[d.effort]}
              <span className="muted">Ändern</span>
            </Button>
            <Line label="Monatsbudget ($)">
              <input className="field" type="number" min={0} step={0.5} style={{ width: 110 }} value={d.monthlyBudgetUSD}
                onChange={(e) => set({ monthlyBudgetUSD: Number(e.target.value) })} />
            </Line>
          </Section>

          {!d.isMain && (
            <Section title="Code-Projekt" footer={d.projectPath
              ? 'Läuft über Claude Code mit einem Abo-Modell (bei „Auto“: Opus 5.5). Jeder Chat ist eine eigene Sitzung, die sich an alles darin erinnert. Änderungen und Befehle zeigt Piko dir vorher als Diff zur Freigabe – außer du erlaubst sie hier immer. Im Browser testet der Agent in deinem Chrome (Erweiterung „Claude in Chrome“); beim ersten Browser-Schritt einer Aufgabe fragt Piko dich.'
              : 'Mit einem Projektordner wird der Agent zum Coding-Agenten: Er arbeitet wie Claude Code direkt in deinem Projekt – liest Code, ändert Dateien und führt Befehle aus. Läuft über dein Claude-Abo.'}>
              {!d.projectPath ? <div><Button icon="folder-plus" onClick={() => void chooseProject()}>Projektordner wählen …</Button></div> : <>
                <div className="row" style={{ gap: 8 }}>
                  <Icon name="code" size={14} color="var(--secondary)" />
                  <span className="grow ellipsis selectable" style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }} title={d.projectPath}>{home(d.projectPath)}</span>
                  <Button small onClick={() => void invoke('app.revealPath', d.projectPath)}>{mac ? 'Im Finder' : 'Im Explorer'}</Button>
                  <Button small onClick={() => void chooseProject()}>Ändern …</Button>
                  <Button small onClick={() => set({ projectPath: '' })}>Entfernen</Button>
                </div>
                <Check label="Befehle ohne Nachfrage ausführen (Terminal)" on={d.allowCommands} set={(v) => set({ allowCommands: v })} />
                <Check label="Im Browser testen (Chrome)" on={d.browserTesting} set={(v) => set({ browserTesting: v })} />
                {d.browserTesting && <Check label="Chrome ohne Nachfrage steuern" on={d.allowBrowser} set={(v) => set({ allowBrowser: v })} />}
              </>}
            </Section>
          )}

          <Section title="Verbindungen" footer="Über eine Verbindung nutzt der Agent einen anderen Dienst, z. B. Higgsfield für Videos und Bilder oder Craftwork für Design-Ressourcen. Hinzufügen, anmelden und die Werkzeuge ansehen kannst du links unter „Verbindungen“. Kostet etwas Credits, nennt dir der Agent vorher den Preis und fragt.">
            {allConnections.map((c) => {
              const s = servers.find((x) => x.name === c.name)
              return <Check key={c.name} label={s?.label ?? c.name} detail={s?.paused ? 'pausiert' : undefined} on={connections.some((x) => x.name === c.name)} set={(v) => setConnection(c, v)} />
            })}
            <div><Button small icon="waypoints" onClick={() => { void invoke('app.showMainWindow', { section: 'connections' }); onClose() }}>
              {allConnections.length === 0 ? 'Verbindung hinzufügen …' : 'Verbindungen verwalten …'}</Button></div>
            {connections.length > 0 && <>
              <Check label="Dateien ohne Nachfrage hochladen" on={d.allowUploads} set={(v) => set({ allowUploads: v })} />
              {providerFor(d.modelID) !== 'claudeCode' && (
                <div className="row" style={{ gap: 8, color: 'var(--waiting)', fontSize: 12 }}>
                  <Icon name="triangle-exclamation-point" size={14} />
                  <span className="grow">Verbindungen gehen nur mit einem Abo-Modell (Claude Abo).</span>
                  <Button small onClick={() => set({ modelID: subscriptionModel(d.modelID) })}>Abo-Modell nehmen</Button>
                </div>
              )}
            </>}
          </Section>

          <Section title="Fähigkeiten" footer={mac
            ? 'Lesen, Suchen und Merken klappt immer – aber nur im eigenen Ordner unter ~/Piko. Gelöschte Dateien landen im Papierkorb. Als persönlicher Assistent legt der Agent Erinnerungen und Termine an, öffnet Apps und Webseiten und steuert deinen Mac mit Kurzbefehlen und AppleScript – beim ersten Mal fragt macOS nach der Erlaubnis. Darf ein Agent Agenten anlegen, leitet er andere wie ein Dirigent: Er gibt ihnen Aufträge, legt neue Agenten an und schaltet Skills an – neue Agenten und Skills bestätigst du jedes Mal.'
            : 'Lesen, Suchen und Merken klappt immer – aber nur im eigenen Ordner unter ~\\Piko. Gelöschte Dateien landen im Papierkorb. Als persönlicher Assistent öffnet der Agent Apps und Webseiten und steuert deinen PC mit PowerShell – mit Nachfrage, außer du erlaubst es hier immer. Darf ein Agent Agenten anlegen, leitet er andere wie ein Dirigent: Er gibt ihnen Aufträge, legt neue Agenten an und schaltet Skills an – neue Agenten und Skills bestätigst du jedes Mal.'}>
            <Check label={d.projectPath ? 'Dateien ohne Nachfrage ändern' : 'Dateien ohne Nachfrage speichern und löschen'} on={d.allowWrites} set={(v) => set({ allowWrites: v })} />
            <Check label="Websuche (≈ 0,01 $ pro Suche, plus gelesener Text)" on={d.webSearch} set={(v) => set({ webSearch: v })} />
            <Check label="Persönlicher Assistent" on={d.macAssistant} set={(v) => set({ macAssistant: v })} />
            {d.macAssistant && <Check label={mac ? 'Mac ohne Nachfrage steuern (Kurzbefehle, AppleScript)' : 'PC ohne Nachfrage steuern (PowerShell)'} on={d.allowMacControl} set={(v) => set({ allowMacControl: v })} />}
            {!d.isMain && <Check label="Darf Agenten anlegen und Skills vergeben" on={d.canCreateAgents} set={(v) => set({ canCreateAgents: v })} />}
          </Section>

          <Section title="Skills" footer="Skills sind Anleitungen für bestimmte Aufgaben. Der Agent sieht nur Name und Beschreibung und lädt einen Skill erst, wenn eine Aufgabe dazu passt. Hinzufügen und ansehen kannst du Skills im Bereich „Skills“ links.">
            {skills.length === 0 ? <div className="muted">Noch keine Skills in deiner Bibliothek</div> : <>
              <input className="field" placeholder="Skills durchsuchen …" value={skillQuery} onChange={(e) => { setSkillQuery(e.target.value); setSkillLimit(SKILL_PAGE) }} />
              {visibleSkills.items.map((s) => (
                <Check key={s.id} label={s.name} detail={s.description} on={d.skills.includes(s.id)}
                  set={(v) => set({ skills: v ? [...d.skills.filter((x) => x !== s.id), s.id] : d.skills.filter((x) => x !== s.id) })} />
              ))}
              {visibleSkills.items.length === 0 && <div className="muted">Kein Skill passt zu „{skillQuery}“.</div>}
              {visibleSkills.hidden > 0 && <div><Button small kind="ghost" onClick={() => setSkillLimit((n) => n + SKILL_PAGE)}>{visibleSkills.hidden} weitere anzeigen</Button></div>}
            </>}
          </Section>

          <Section title="Sprachausgabe" footer="Vorlesen geht immer auch per Lautsprecher-Knopf unter jeder Antwort. Online-Stimmen klingen natürlicher, brauchen aber einen Key in den Einstellungen.">
            <Check label="Voice-Studio über dem Chat (Piko-Stimmen)" on={d.voiceStudio} set={(v) => set({ voiceStudio: v })} />
            <Check label="Antworten automatisch vorlesen" on={d.speakReplies} set={(v) => set({ speakReplies: v })} />
            <VoiceSelect value={d.voiceID} allowsDefault onChange={(voiceID) => set({ voiceID })} />
            <Line label="Tempo">
              <input type="range" min={0.6} max={1.6} step={0.05} value={d.speechRate > 0 ? d.speechRate : 1} onChange={(e) => set({ speechRate: Number(e.target.value) })} style={{ width: 160 }} />
              <span className="figure secondary" style={{ width: 70, textAlign: 'right' }}>{d.speechRate > 0 ? `${d.speechRate.toFixed(2).replace('.', ',')}×` : 'Standard'}</span>
              {d.speechRate > 0 && <Button small onClick={() => set({ speechRate: 0 })}>Zurücksetzen</Button>}
            </Line>
          </Section>

          {!d.isMain && (
            <Section title="Ordner">
              <select className="field" value={d.folderId ?? ''} onChange={(e) => set({ folderId: e.target.value || null })}>
                <option value="">Nicht zugeordnet</option>
                {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </Section>
          )}
        </div>

        <div className="row" style={{ padding: 20, borderTop: '1px solid var(--hairline)' }}>
          {editing && !editing.isMain && <Button kind="danger" onClick={() => setConfirmDelete(true)}>Löschen …</Button>}
          <div className="grow" />
          <Button onClick={onClose}>Abbrechen</Button>
          <Button kind="primary" disabled={!canSave} onClick={() => void save()}>{editing ? 'Sichern' : 'Anlegen'}</Button>
        </div>
      </div>
      {confirmDelete && editing && <Confirm title={`„${d.name}“ löschen?`} message="Alle Chats werden gelöscht. Der Ordner des Agenten kommt in den Papierkorb." action="Agent und alle Chats löschen"
        onClose={() => setConfirmDelete(false)} onConfirm={() => { void invoke('db.agents.delete', editing.id); onClose() }} />}
    </Modal>
  )
}

function Section({ title, footer, children }: { title: string; footer?: string; children: ReactNode }): React.JSX.Element {
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="secondary" style={{ fontSize: 12, fontWeight: 500 }}>{title}</div>
      <div className="card col" style={{ gap: 8, padding: 12 }}>{children}</div>
      {footer && <div className="muted" style={{ fontSize: 12 }}>{footer}</div>}
    </div>
  )
}

function Line({ label, children }: { label: string; children: ReactNode }): React.JSX.Element {
  return <div className="row" style={{ gap: 10 }}><span className="grow">{label}</span>{children}</div>
}

function Check({ label, detail, on, set }: { label: string; detail?: string; on: boolean; set: (v: boolean) => void }): React.JSX.Element {
  return (
    <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
      <div className="grow"><div>{label}</div>{detail && <div className="muted" style={{ fontSize: 12, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{detail}</div>}</div>
      <Toggle on={on} onChange={set} />
    </div>
  )
}

