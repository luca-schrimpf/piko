import { useEffect, useMemo, useState } from 'react'
import type { ImportReview, Skill } from '@shared/api/library'
import type { Agent } from '@shared/models'
import { Button, Modal, Toggle } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { Orb } from '@/components/Orb'
import { invoke, isWin, useEvent, useQuery } from '@/lib/api'
import { Confirm, DetailPanel, errorText, fileManager, ListItem, PlusMenu, Problem, Section, SidePanel, usersText } from './common'
import { ImportReviewSheet } from './ImportReviewSheet'

// "Skills" (Views/SkillsView.swift): Piko's skill library. Add skills from a folder, a ZIP, GitHub or Claude Code on
// this computer, look at what's inside, and switch them on per agent.

/** Skills per page: a long list all at once made the section lag. */
const PAGE = 30

export function SkillsView(): React.JSX.Element {
  const [skills, setSkills] = useState<Skill[]>([])
  const agents = useQuery(() => invoke('db.agents.list'), ['agents']) ?? []
  const [selectedID, setSelectedID] = useState<string | null>(null)
  const [review, setReview] = useState<ImportReview | null>(null)
  const [askingLink, setAskingLink] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)

  const reload = (): void => { void invoke('library.skills.list').then(setSkills) }
  useEffect(reload, [])
  useEvent('library.skills.changed', reload)

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? skills.filter((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)) : skills
  }, [skills, query])
  const pageCount = Math.max(1, Math.ceil(matches.length / PAGE))
  const current = Math.min(page, pageCount - 1)
  const slice = matches.slice(current * PAGE, current * PAGE + PAGE)
  const selected = skills.find((s) => s.id === selectedID) ?? skills[0] ?? null

  const load = async (work: () => Promise<ImportReview>): Promise<void> => {
    setBusy(true)
    try { setReview(await work()) } catch (e) { setProblem(errorText(e)) } finally { setBusy(false) }
  }
  const chooseFolder = async (): Promise<void> => {
    const p = await invoke('app.pickFolder', 'Ordner eines Skills (mit SKILL.md) oder ein Ordner mit mehreren Skills, z. B. ein Plugin')
    if (p) await load(() => invoke('library.skills.fromFolder', p))
  }
  const chooseZip = async (): Promise<void> => {
    const [p] = await invoke('app.pickFiles', { title: 'ZIP-Datei wählen', extensions: ['zip'] })
    if (p) await load(() => invoke('library.skills.fromZip', p))
  }
  const install = async (r: ImportReview, folders: string[]): Promise<void> => {
    setReview(null)
    try {
      const installed = await invoke('library.skills.install', r, folders)
      if (installed[0]) setSelectedID(installed[0].id)
    } catch (e) { setProblem(errorText(e)) }
    reload()
  }

  return (
    <div className="row grow" style={{ gap: 8, alignItems: 'stretch', minWidth: 0 }}>
      <SidePanel title="Skills" actions={<>
        {busy && <span className="muted" style={{ fontSize: 12 }}>lädt …</span>}
        <PlusMenu label="Skill hinzufügen" disabled={busy} items={[
          { label: 'Ordner wählen …', icon: 'folder', onClick: () => void chooseFolder() },
          { label: 'ZIP-Datei wählen …', icon: 'file-archive', onClick: () => void chooseZip() },
          { label: 'Von GitHub …', icon: 'link', onClick: () => setAskingLink(true) },
          'divider',
          { label: `Von Claude Code auf diesem ${isWin() ? 'PC' : 'Mac'} …`, icon: isWin() ? 'monitor' : 'laptop', onClick: () => void load(() => invoke('library.skills.fromThisComputer')) }
        ]} />
      </>}>
        {skills.length === 0
          ? <div className="col" style={{ alignItems: 'center', paddingTop: 40, gap: 10 }}>
              <Orb color="#EDEDED" size={44} />
              <div className="muted" style={{ textAlign: 'center', whiteSpace: 'pre-line' }}>{'Noch keine Skills.\nFüge welche über + hinzu, z. B. aus einem GitHub-Repository oder von Claude Code auf diesem Computer.'}</div>
            </div>
          : <>
              <div className="row raised" style={{ borderRadius: 10, padding: '0 10px', height: 32 }}>
                <Icon name="search" size={13} color="var(--muted)" />
                <input className="grow" style={{ border: 0, outline: 0, background: 'transparent' }} placeholder="Skills durchsuchen …" value={query}
                  onChange={(e) => { setQuery(e.target.value); setPage(0) }} />
                {query && <Button kind="ghost" small icon="x" aria-label="Suche leeren" onClick={() => setQuery('')} />}
              </div>
              {slice.map((s) => {
                const users = agents.filter((a) => a.skills.includes(s.id)).length
                return (
                  <ListItem key={s.id} active={s.id === selected?.id} onClick={() => setSelectedID(s.id)}>
                    <Icon name="puzzle" size={16} color={users > 0 ? 'var(--secondary)' : 'var(--muted)'} />
                    <div className="grow">
                      <div className="ellipsis" style={{ fontSize: 14, fontWeight: 500 }}>{s.name}</div>
                      <div className="muted" style={{ fontSize: 12 }}>{usersText(users)}</div>
                    </div>
                    {s.hasScripts && <span title="Enthält Skripte"><Icon name="terminal" size={12} color="var(--muted)" /></span>}
                  </ListItem>
                )
              })}
              {matches.length === 0 && <div className="muted" style={{ padding: '0 10px' }}>Kein Skill passt zu „{query}“.</div>}
              {pageCount > 1 && (
                <div className="row" style={{ padding: '0 6px' }}>
                  <Button kind="ghost" small icon="chevron-left" aria-label="Vorherige Seite" disabled={current === 0} onClick={() => setPage(current - 1)} />
                  <span className="grow muted figure" style={{ textAlign: 'center', fontSize: 12 }}>Seite {current + 1} von {pageCount} · {matches.length} Skills</span>
                  <Button kind="ghost" small icon="chevron-right" aria-label="Nächste Seite" disabled={current >= pageCount - 1} onClick={() => setPage(current + 1)} />
                </div>
              )}
            </>}
      </SidePanel>

      {selected ? <SkillDetail key={selected.id} skill={selected} agents={agents} onProblem={setProblem} /> : <div className="panel grow" />}

      {review && <ImportReviewSheet review={review} onInstall={(f) => void install(review, f)}
        onCancel={() => { void invoke('library.skills.cancelImport', review); setReview(null) }} />}
      {askingLink && <GitHubLink onCancel={() => setAskingLink(false)}
        onLoad={(link) => { setAskingLink(false); if (link.trim()) void load(() => invoke('library.skills.fromGitHub', link)) }} />}
      <Problem text={problem} onClose={() => setProblem(null)} />
    </div>
  )
}

function GitHubLink({ onLoad, onCancel }: { onLoad: (link: string) => void; onCancel: () => void }): React.JSX.Element {
  const [link, setLink] = useState('')
  return (
    <Modal onClose={onCancel} width={460}>
      <div className="col" style={{ gap: 12, alignItems: 'stretch' }}>
        <div className="display" style={{ fontSize: 16 }}>Skill von GitHub</div>
        <div className="secondary">Link zu einem Repository oder zu einem Ordner darin (…/tree/main/skills/name). Piko zeigt dir vor dem Hinzufügen, was drin ist.</div>
        <input className="field" autoFocus placeholder="https://github.com/…" value={link} onChange={(e) => setLink(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') onLoad(link) }} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button onClick={onCancel}>Abbrechen</Button>
          <Button kind="primary" onClick={() => onLoad(link)}>Laden</Button>
        </div>
      </div>
    </Modal>
  )
}

/** One skill: what it does, which agents use it, its instructions and files. */
function SkillDetail({ skill, agents, onProblem }: { skill: Skill; agents: Agent[]; onProblem: (t: string) => void }): React.JSX.Element {
  const [instructions, setInstructions] = useState('')
  const [confirm, setConfirm] = useState(false)
  useEffect(() => { void invoke('library.skills.instructions', skill.id).then(setInstructions) }, [skill.id])

  return (
    <DetailPanel>
      <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
        <div className="raised" style={{ width: 48, height: 48, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
          <Icon name="puzzle" size={22} color="var(--secondary)" />
        </div>
        <div className="grow">
          <div className="display" style={{ fontSize: 22 }}>{skill.name}</div>
          {skill.source && <div className="muted ellipsis selectable" style={{ fontSize: 12 }} title={skill.source}>Aus {skill.source}</div>}
        </div>
        <Button onClick={() => void invoke('app.revealPath', skill.folder + (isWin() ? '\\' : '/') + 'SKILL.md')}>Im {fileManager()} zeigen</Button>
        <Button kind="danger" onClick={() => setConfirm(true)}>Entfernen …</Button>
      </div>

      {skill.description && <div className="secondary selectable" style={{ fontSize: 14 }}>{skill.description}</div>}

      <Section title="Agenten" hint="Nur Agenten, bei denen der Skill an ist, sehen ihn. Sie laden ihn selbst, wenn eine Aufgabe dazu passt.">
        <div className="col" style={{ gap: 2, alignItems: 'stretch' }}>
          {agents.map((a) => (
            <div key={a.id} className="row" style={{ padding: '4px 0', gap: 10 }}>
              <Orb color={a.colorHex} face={a.face} size={24} />
              <span className="grow" style={{ fontSize: 14, fontWeight: 500 }}>{a.name}</span>
              <Toggle on={a.skills.includes(skill.id)} onChange={(on) => void invoke('library.skills.setForAgent', skill.id, a.id, on)} />
            </div>
          ))}
        </div>
      </Section>

      {skill.hasScripts && (
        <div className="row" style={{ color: 'var(--waiting)', alignItems: 'flex-start' }}>
          <Icon name="terminal" size={14} style={{ marginTop: 2 }} />
          <span>Dieser Skill enthält Skripte. Coding-Agenten können sie ausführen (mit deiner Freigabe); alle anderen nutzen nur die Anleitung.</span>
        </div>
      )}

      <Section title="Anleitung (SKILL.md)">
        <pre className="selectable" style={{ background: 'rgba(0,0,0,0.3)', borderRadius: 14, padding: 12, fontSize: 12, whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'var(--font-mono)' }}>{instructions}</pre>
      </Section>

      {skill.files.length > 0 && (
        <Section title={`Weitere Dateien (${skill.files.length})`}>
          <pre className="muted selectable" style={{ fontSize: 12, whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'var(--font-mono)' }}>{skill.files.slice(0, 100).join('\n') + (skill.files.length > 100 ? '\n…' : '')}</pre>
        </Section>
      )}

      {confirm && <Confirm title={`„${skill.name}“ entfernen?`} action="In den Papierkorb legen"
        detail="Der Skill wird bei allen Agenten ausgeschaltet. Der Ordner landet im Papierkorb."
        onClose={() => setConfirm(false)}
        onConfirm={() => { invoke('library.skills.remove', skill.id).catch((e: unknown) => onProblem(errorText(e))) }} />}
    </DetailPanel>
  )
}
