import { useEffect, useState } from 'react'
import type { ConnectionEntry, ConnectionInfo, ConnectionPreset, ConnectionsState, ConnectionState, ImportReview } from '@shared/api/library'
import { providerFor } from '@shared/catalog'
import type { Agent } from '@shared/models'
import { Button, Modal, Toggle } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { Orb } from '@/components/Orb'
import { invoke, useEvent, useQuery } from '@/lib/api'
import { Confirm, DetailPanel, errorText, ListItem, PlusMenu, Problem, relative, Section, SidePanel, thisComputer, usersText } from './common'
import { ImportReviewSheet } from './ImportReviewSheet'

// "Verbindungen" (Views/ConnectionsView.swift): outside MCP servers (Higgsfield, Craftwork, Roblox Studio, Blender,
// ElevenLabs, your own). Add them from the catalog or by address, sign in once, see their tools, choose the agents.

const hasConnection = (a: Agent, name: string): boolean => a.connectionsRaw.split('\n').some((l) => l.split(' ')[0] === name)

export function ConnectionsView(): React.JSX.Element {
  const [state, setState] = useState<ConnectionsState | null>(null)
  const agents = useQuery(() => invoke('db.agents.list'), ['agents']) ?? []
  const [selectedName, setSelectedName] = useState<string | null>(null)
  const [addingOwn, setAddingOwn] = useState(false)

  const reload = (): void => { void invoke('library.connections.state').then(setState) }
  useEffect(() => { void invoke('library.connections.refresh').then(reload) }, [])
  useEvent('library.connections.changed', reload)
  useEvent('library.skills.changed', reload)

  const servers = state?.servers ?? []
  const missing = state?.missingPresets ?? []
  const selected = servers.find((s) => s.name === selectedName) ?? servers[0] ?? null
  const addPreset = (p: ConnectionPreset): void => { setSelectedName(p.name); void invoke('library.connections.addPreset', p.name) }

  return (
    <div className="row grow" style={{ gap: 8, alignItems: 'stretch', minWidth: 0 }}>
      <SidePanel title="Verbindungen" actions={
        <PlusMenu label="Verbindung hinzufügen" items={[
          ...missing.map((p) => ({ label: p.label, icon: p.icon, onClick: () => addPreset(p) })),
          ...(missing.length ? ['divider' as const] : []),
          { label: 'Eigener Server …', icon: 'link', onClick: () => setAddingOwn(true) }
        ]} />
      }>
        {servers.map((e) => {
          const users = agents.filter((a) => hasConnection(a, e.name)).length
          return (
            <ListItem key={e.name} active={e.name === selected?.name} onClick={() => setSelectedName(e.name)}>
              <Icon name={e.icon} size={16} color={users > 0 && !e.paused ? 'var(--secondary)' : 'var(--muted)'} />
              <div className="grow">
                <div className="ellipsis" style={{ fontSize: 14, fontWeight: 500 }}>{e.label}</div>
                <div className="muted" style={{ fontSize: 12 }}>{e.paused ? 'pausiert' : usersText(users)}</div>
              </div>
              <StatusDot state={state?.info[e.name]?.state ?? 'unknown'} checking={!!state?.checking.includes(e.name)} />
            </ListItem>
          )
        })}
        {missing.length > 0 && <>
          <div className="muted" style={{ fontSize: 12, fontWeight: 500, padding: '0 10px', marginTop: servers.length ? 14 : 0 }}>Katalog</div>
          {missing.map((p) => (
            <div key={p.name} className="row" style={{ padding: '8px 10px', gap: 10 }}>
              <Icon name={p.icon} size={16} color="var(--muted)" />
              <div className="grow">
                <div style={{ fontSize: 14, fontWeight: 500 }}>{p.label}</div>
                <div className="muted" style={{ fontSize: 12, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{p.blurb}</div>
              </div>
              <Button small onClick={() => addPreset(p)}>Hinzufügen</Button>
            </div>
          ))}
        </>}
      </SidePanel>

      {selected && state
        ? <ConnectionDetail key={selected.name} entry={selected} info={state.info[selected.name]} checking={state.checking.includes(selected.name)}
            claudeInstalled={state.claudeInstalled} agents={agents} />
        : <div className="panel grow col" style={{ alignItems: 'center', justifyContent: 'center', gap: 10 }}>
            <Orb color="#EDEDED" size={44} />
            <div className="muted" style={{ textAlign: 'center', whiteSpace: 'pre-line' }}>{'Noch keine Verbindungen.\nNimm eine aus dem Katalog oder trag über + einen eigenen MCP-Server ein.'}</div>
          </div>}

      {addingOwn && <AddConnectionSheet onCancel={() => setAddingOwn(false)} onAdded={(name) => { setAddingOwn(false); setSelectedName(name) }} />}
    </div>
  )
}

const stateColor: Record<ConnectionState, string> = { connected: 'var(--ready)', needsAuth: 'var(--waiting)', failed: 'var(--error)', unknown: 'rgba(133,133,139,0.5)' }
const stateText: Record<ConnectionState, string> = { connected: 'Verbunden', needsAuth: 'Anmeldung nötig', failed: 'Nicht erreichbar', unknown: 'Noch nicht geprüft' }

/** Green when signed in and working, orange when it needs a sign-in, red when it can't be reached. */
function StatusDot({ state, checking }: { state: ConnectionState; checking: boolean }): React.JSX.Element {
  if (checking) return <><style>{'@keyframes piko-lib-spin { to { transform: rotate(360deg) } }'}</style>
    <Icon name="loader" size={12} color="var(--muted)" style={{ animation: 'piko-lib-spin 1s linear infinite', flex: 'none' }} /></>
  return <span title={stateText[state]} style={{ width: 8, height: 8, borderRadius: 4, background: stateColor[state], flex: 'none' }} />
}

function ConnectionDetail({ entry, info: rawInfo, checking, claudeInstalled, agents }:
  { entry: ConnectionEntry; info?: ConnectionInfo; checking: boolean; claudeInstalled: boolean; agents: Agent[] }): React.JSX.Element {
  const info: ConnectionInfo = rawInfo ?? { state: 'unknown', tools: [], checked: null, uses: {} }
  const [confirm, setConfirm] = useState(false)
  const [skillReview, setSkillReview] = useState<ImportReview | null>(null)
  const [loadingSkill, setLoadingSkill] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [allTools, setAllTools] = useState(false)
  const preset = entry.preset

  const statusHint = (s: ConnectionState): string => {
    if (entry.isLocal) {
      return s === 'connected' ? `Das Programm läuft auf ${thisComputer()}. Agenten, bei denen die Verbindung an ist, können die Werkzeuge nutzen – solange die App dazu offen ist.`
        : s === 'unknown' ? 'Piko hat das Programm noch nicht gestartet.'
        : 'Das Programm ist nicht gestartet oder hat nicht geantwortet. Prüf die Einrichtung unten und versuch es dann noch einmal.'
    }
    return s === 'connected' ? 'Claude Code ist angemeldet. Agenten, bei denen die Verbindung an ist, können die Werkzeuge nutzen.'
      : s === 'needsAuth' ? `Einmal anmelden: „Anmelden“ öffnet das Terminal. Dort /mcp eintippen, „${entry.name}“ wählen, „Authenticate“ – dann im Browser bestätigen und mit /exit zurück. Piko prüft danach von selbst.`
      : s === 'failed' ? 'Der Server hat nicht geantwortet. Prüf die Adresse, oder melde dich an, falls er eine Anmeldung braucht.'
      : 'Piko hat den Server noch nicht gefragt.'
  }

  const loadSkill = async (): Promise<void> => {
    setLoadingSkill(true)
    try { setSkillReview(await invoke('library.connections.loadSkill', entry.name)) } catch (e) { setProblem(errorText(e)) } finally { setLoadingSkill(false) }
  }
  const skillUsers = entry.skillID ? agents.filter((a) => a.skills.includes(entry.skillID!)).length : 0
  const tools = info.tools
  const shortName = (t: string): string => (t.startsWith(entry.name + '_') ? t.slice(entry.name.length + 1) : t).replace(/_/g, ' ')

  return (
    <DetailPanel>
      <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
        <div className="raised" style={{ width: 48, height: 48, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
          <Icon name={entry.icon} size={22} color="var(--secondary)" />
        </div>
        <div className="grow">
          <div className="display" style={{ fontSize: 22 }}>{entry.label}</div>
          <div className="muted ellipsis selectable" style={{ fontSize: 12, fontFamily: 'var(--font-mono)' }} title={entry.url}>{entry.url}</div>
        </div>
        {preset?.website && <Button onClick={() => void invoke('app.openExternal', preset.website)}>Website</Button>}
        <Button kind="danger" onClick={() => setConfirm(true)}>Entfernen …</Button>
      </div>
      {preset?.blurb && <div className="secondary" style={{ fontSize: 14 }}>{preset.blurb}</div>}

      <div className="card col" style={{ padding: 14, gap: 10, alignItems: 'stretch' }}>
        <div className="row">
          <StatusDot state={info.state} checking={checking} />
          <span style={{ fontSize: 14, fontWeight: 500 }}>{checking ? 'Wird geprüft …' : stateText[info.state]}</span>
          {info.checked && !checking && <span className="muted" style={{ fontSize: 12 }}>{relative(info.checked)}</span>}
          <div className="grow" />
          <span className="secondary" title="Pausiert bekommt kein Agent diese Verbindung, bis du sie wieder anschaltest.">Pausieren</span>
          <Toggle on={entry.paused} onChange={(p) => void invoke('library.connections.setPaused', entry.name, p)} />
        </div>
        {!claudeInstalled
          ? <div className="row" style={{ color: 'var(--waiting)', alignItems: 'flex-start' }}><Icon name="triangle-alert" size={14} style={{ marginTop: 2 }} />
              <span>Verbindungen laufen über Claude Code. Installier Claude Code und melde dich mit deinem Claude-Abo an (Einstellungen → Anbieter).</span></div>
          : entry.missingProgram
            ? <div className="row" style={{ color: 'var(--waiting)', alignItems: 'flex-start' }}><Icon name="triangle-alert" size={14} style={{ marginTop: 2 }} />
                <span>{preset?.install ?? `Das Programm „${entry.missingProgram}“ ist auf ${thisComputer()} nicht zu finden.`}</span></div>
            : <div className="muted">{statusHint(info.state)}</div>}
        <div className="row">
          {!checking && !entry.isLocal && (info.state === 'needsAuth' || info.state === 'failed') && claudeInstalled &&
            <Button kind="primary" title="Öffnet das Terminal: dort /mcp eintippen, den Server wählen und im Browser bestätigen."
              onClick={() => void invoke('library.connections.signIn', entry.name)}>Anmelden</Button>}
          <Button disabled={checking} onClick={() => void invoke('library.connections.check', entry.name)}>Erneut prüfen</Button>
        </div>
      </div>

      {preset?.setup && <Section title="Einrichtung"><div className="secondary selectable">{preset.setup}</div></Section>}

      <Section title="Agenten" hint="Nur Agenten, bei denen die Verbindung an ist, bekommen ihre Werkzeuge. Verbindungen laufen über dein Claude-Abo: Ein Agent mit anderem Modell wechselt dabei auf die Abo-Variante.">
        <div className="col" style={{ gap: 2, alignItems: 'stretch' }}>
          {agents.map((a) => (
            <div key={a.id} className="row" style={{ padding: '4px 0', gap: 10 }}>
              <Orb color={a.colorHex} face={a.face} size={24} />
              <div className="grow">
                <div style={{ fontSize: 14, fontWeight: 500 }}>{a.name}</div>
                {providerFor(a.modelID) !== 'claudeCode' && <div className="muted" style={{ fontSize: 12 }}>nutzt kein Abo-Modell</div>}
              </div>
              <Toggle on={hasConnection(a, entry.name)} onChange={(on) => void invoke('library.connections.setForAgent', entry.name, a.id, on)} />
            </div>
          ))}
        </div>
      </Section>

      {preset?.skillURL && (
        <Section title="Skill" hint={`${entry.label} bietet eine Anleitung dazu an, wie ein Agent die Ressourcen gut aussucht und einbaut. Sie wird bei den Agenten mit dieser Verbindung angeschaltet.`}>
          <div className="row" style={{ gap: 10 }}>
            <Icon name="puzzle" size={15} color="var(--secondary)" />
            {entry.skillID
              ? <><span className="grow">Der Skill ist installiert – bei {skillUsers} Agenten an</span><Button disabled={loadingSkill} onClick={() => void loadSkill()}>Aktualisieren</Button></>
              : <><span className="grow muted">Noch nicht installiert</span><Button disabled={loadingSkill} onClick={() => void loadSkill()}>Skill ansehen …</Button></>}
          </div>
        </Section>
      )}

      <Section title={tools.length ? `Werkzeuge (${tools.length})` : 'Werkzeuge'} hint={tools.length ? undefined : 'Sobald Piko angemeldet ist, steht hier, was der Server kann.'}>
        {tools.length > 0 && <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 6 }}>
            {(allTools ? tools : tools.slice(0, 30)).map((t) => (
              <div key={t} className="row raised" style={{ padding: '5px 8px', borderRadius: 6, gap: 6 }}>
                <span className="grow ellipsis" style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{shortName(t)}</span>
                {(info.uses[t] ?? 0) > 0 && <span className="muted" style={{ fontSize: 11 }} title="So oft in Chats benutzt">{info.uses[t]}×</span>}
              </div>
            ))}
          </div>
          {tools.length > 30 && <div><Button small onClick={() => setAllTools(!allTools)}>{allTools ? 'Weniger anzeigen' : `Alle ${tools.length} anzeigen`}</Button></div>}
        </>}
      </Section>

      {confirm && <Confirm title={`„${entry.label}“ entfernen?`} action="Entfernen"
        detail="Die Verbindung wird bei allen Agenten ausgeschaltet. Deine Anmeldung beim Dienst bleibt bestehen; du kannst sie jederzeit wieder hinzufügen."
        onClose={() => setConfirm(false)} onConfirm={() => void invoke('library.connections.remove', entry.name)} />}
      {skillReview && <ImportReviewSheet review={skillReview}
        onCancel={() => { void invoke('library.skills.cancelImport', skillReview); setSkillReview(null) }}
        onInstall={(folders) => {
          const r = skillReview
          setSkillReview(null)
          invoke('library.connections.installSkill', entry.name, r, folders).catch((e: unknown) => setProblem(errorText(e)))
        }} />}
      <Problem text={problem} onClose={() => setProblem(null)} />
    </DetailPanel>
  )
}

/** Your own server: a name and its address (or command). Piko checks it before adding it. */
function AddConnectionSheet({ onAdded, onCancel }: { onAdded: (name: string) => void; onCancel: () => void }): React.JSX.Element {
  const [name, setName] = useState('')
  const [local, setLocal] = useState(false)
  const [address, setAddress] = useState('')
  const [checking, setChecking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const cleaned = name.toLowerCase().replace(/ /g, '-').replace(/[^a-z0-9_-]/g, '').slice(0, 40)

  const submit = async (): Promise<void> => {
    if (checking || !cleaned || !address) return
    setChecking(true)
    setProblem(null)
    try {
      const err = await invoke('library.connections.add', name, address, local)
      if (err) setProblem(err)
      else onAdded(cleaned)
    } finally { setChecking(false) }
  }

  return (
    <Modal onClose={onCancel} width={480}>
      <div className="col" style={{ gap: 16, alignItems: 'stretch' }}>
        <div className="col" style={{ gap: 6, alignItems: 'stretch' }}>
          <div className="display" style={{ fontSize: 20 }}>Eigener MCP-Server</div>
          <div className="secondary">{local
            ? `Für Programme auf ${thisComputer()}, die per „stdio“ laufen (z. B. für Apps wie Blender oder Unity). Den Befehl findest du in der Anleitung unter „command“ und „args“ – hier beides in eine Zeile.`
            : 'Für Server im Internet mit Anmeldung im Browser, wie Higgsfield oder Craftwork. Die Adresse steht meist in der Anleitung des Dienstes und endet oft auf /mcp.'}</div>
        </div>
        <div className="row raised" style={{ borderRadius: 8, padding: 2, gap: 2 }}>
          {[false, true].map((v) => (
            <button key={String(v)} className="grow" onClick={() => { setLocal(v); setProblem(null) }}
              style={{ height: 26, border: 0, borderRadius: 6, background: local === v ? 'var(--raised-hover)' : 'transparent' }}>
              {v ? `Auf ${thisComputer()}` : 'Im Internet'}
            </button>
          ))}
        </div>
        <label>
          <span className="label">Name</span>
          <input className="field" placeholder="z. B. notion" value={name} onChange={(e) => setName(e.target.value)} />
          {name && cleaned !== name && <span className="muted" style={{ fontSize: 12 }}>Wird zu „{cleaned}“ (kleine Buchstaben, Ziffern, - und _).</span>}
        </label>
        <label>
          <span className="label">{local ? 'Befehl' : 'Adresse'}</span>
          <input className="field" placeholder={local ? 'z. B. npx -y @scope/mcp-server' : 'https://…/mcp'} value={address}
            onChange={(e) => setAddress(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void submit() }} />
        </label>
        {problem && <div className="row" style={{ color: 'var(--waiting)', alignItems: 'flex-start' }}><Icon name="triangle-alert" size={14} style={{ marginTop: 2 }} /><span>{problem}</span></div>}
        <div className="row">
          {checking && <span className="muted">prüft …</span>}
          <div className="grow" />
          <Button onClick={onCancel}>Abbrechen</Button>
          <Button kind="primary" disabled={checking || !cleaned || !address} onClick={() => void submit()}>Prüfen und hinzufügen</Button>
        </div>
      </div>
    </Modal>
  )
}
