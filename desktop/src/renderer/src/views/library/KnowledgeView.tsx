import { useCallback, useEffect, useState } from 'react'
import type { KnowledgeArea as Area } from '@shared/api/library'
import type { Agent } from '@shared/models'
import { Button, Modal } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { Orb } from '@/components/Orb'
import { invoke, useQuery } from '@/lib/api'
import { bytes, fileManager, ListItem, SidePanel } from './common'

// "Dateien & Wissen" (Views/KnowledgeView.swift): each agent's knowledge files and long-term memory.
export function KnowledgeView({ selectedAgentId, onSelect }: { selectedAgentId: string | null; onSelect: (id: string) => void }): React.JSX.Element {
  const agents = useQuery(() => invoke('db.agents.list'), ['agents']) ?? []
  const agent = agents.find((a) => a.id === selectedAgentId) ?? agents.find((a) => a.isMain) ?? agents[0] ?? null
  return (
    <div className="row grow" style={{ gap: 8, alignItems: 'stretch', minWidth: 0 }}>
      <SidePanel title="Agenten">
        {agents.map((a) => (
          <ListItem key={a.id} active={a.id === agent?.id} onClick={() => onSelect(a.id)}>
            <Orb color={a.colorHex} face={a.face} size={28} />
            <span style={{ fontSize: 14, fontWeight: 500 }} className="ellipsis">{a.name}</span>
          </ListItem>
        ))}
      </SidePanel>
      {agent ? <AgentKnowledgePanel key={agent.id} agent={agent} /> : <div className="panel grow" />}
    </div>
  )
}

function AgentKnowledgePanel({ agent }: { agent: Agent }): React.JSX.Element {
  const data = useQuery(() => invoke('library.knowledge.agent', agent.id), ['agents', 'folders'], [agent.id])
  return (
    <div className="panel grow" style={{ overflowY: 'auto', minWidth: 0 }}>
      <div className="col" style={{ padding: 28, gap: 24, maxWidth: 820, margin: '0 auto', alignItems: 'stretch' }}>
        <div className="row" style={{ gap: 16 }}>
          <Orb color={agent.colorHex} face={agent.face} size={48} />
          <div className="grow">
            <div className="display" style={{ fontSize: 22 }}>Wissen von {agent.name}</div>
            <div className="muted selectable" style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{data?.own.displayRoot ?? ''}</div>
          </div>
          <Button icon="folder" onClick={() => data && void invoke('library.knowledge.open', data.own.root)}>Im {fileManager()} zeigen</Button>
        </div>
        {data && <KnowledgeArea key={data.own.memoryFile} area={data.own} memoryHeader=""
          filesSubtitle={`${agent.name} kann diese Dateien lesen und durchsuchen. Text, Markdown und PDF funktionieren am besten.`}
          memorySubtitle={`Was ${agent.name} sich über dich und seine Aufgaben merkt – gilt für alle Chats. Du kannst es hier ändern oder löschen.`}
          emptyMemory={`Noch leer. ${agent.name} füllt es, wenn er sich etwas merkt.`} />}
        {data?.shared && <>
          <div style={{ height: 1, background: 'var(--hairline)' }} />
          <div className="row" style={{ gap: 12 }}>
            <div style={{ width: 54, display: 'flex', justifyContent: 'center' }}><Icon name="users" size={20} color={agent.colorHex} /></div>
            <div className="grow">
              <div className="display" style={{ fontSize: 20 }}>Gemeinsam im Ordner „{data.shared.name}“</div>
              {data.shared.members.length > 0 && <div className="muted">Geteilt von {data.shared.members.join(', ')}</div>}
            </div>
            <Button icon="folder" onClick={() => data.shared && void invoke('library.knowledge.open', data.shared.root)}>Im {fileManager()} zeigen</Button>
          </div>
          <KnowledgeArea key={data.shared.root} area={data.shared} memoryHeader={`# Gemeinsames Gedächtnis – ${data.shared.name}\n\n`}
            filesSubtitle="Alle Agenten im Ordner können diese Dateien lesen, durchsuchen und ergänzen."
            memorySubtitle="Was die Agenten im Ordner für alle festhalten, jeweils mit Namen. Du kannst es hier ändern oder löschen."
            emptyMemory="Noch leer. Die Agenten füllen es, wenn sie etwas für alle festhalten." />
        </>}
      </div>
    </div>
  )
}

/** A sidebar folder's shared knowledge and memory, opened from the folder's context menu (for the agent list, module B). */
export function FolderKnowledgeSheet({ folderId, onClose }: { folderId: string; onClose: () => void }): React.JSX.Element {
  const data = useQuery(() => invoke('library.knowledge.folder', folderId), ['agents', 'folders'], [folderId])
  return (
    <Modal onClose={onClose} width={640}>
      <div className="col" style={{ gap: 24, alignItems: 'stretch' }}>
        {data ? <>
          <div className="row" style={{ gap: 12 }}>
            <div style={{ width: 40, display: 'flex', justifyContent: 'center' }}><Icon name="users" size={18} color="var(--secondary)" /></div>
            <div className="grow">
              <div className="display" style={{ fontSize: 20 }}>Wissen im Ordner „{data.name}“</div>
              <div className="muted">{data.members.length ? `Geteilt von ${data.members.join(', ')}` : 'Noch keine Agenten im Ordner'}</div>
            </div>
            <Button icon="folder" onClick={() => void invoke('library.knowledge.open', data.root)}>Im {fileManager()} zeigen</Button>
          </div>
          <KnowledgeArea key={data.memoryFile} area={data} memoryHeader={`# Gemeinsames Gedächtnis – ${data.name}\n\n`}
            filesSubtitle="Alle Agenten im Ordner können diese Dateien lesen, durchsuchen und ergänzen."
            memorySubtitle="Was die Agenten im Ordner für alle festhalten, jeweils mit Namen. Du kannst es hier ändern oder löschen."
            emptyMemory="Noch leer. Die Agenten füllen es, wenn sie etwas für alle festhalten." />
        </> : <div className="muted">…</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}><Button kind="primary" onClick={onClose}>Fertig</Button></div>
      </div>
    </Modal>
  )
}

/** Knowledge files and a memory text: once for the agent, once for its folder's shared space. */
function KnowledgeArea({ area, memoryHeader, filesSubtitle, memorySubtitle, emptyMemory }:
  { area: Area; memoryHeader: string; filesSubtitle: string; memorySubtitle: string; emptyMemory: string }): React.JSX.Element {
  const [files, setFiles] = useState(area.files)
  const [draft, setDraft] = useState<string | null>(null)
  const [saved, setSaved] = useState(area.memory)
  const [saving, setSaving] = useState(false)
  const memory = draft ?? saved
  const [problem, setProblem] = useState<string | null>(null)
  const [dropping, setDropping] = useState(false)

  // Re-read the files (they may come from the agent, the iPhone inbox or Finder/Explorer); the memory being edited stays.
  const reload = useCallback(async () => { setFiles(await invoke('library.knowledge.list', area.knowledge)) }, [area.knowledge])
  useEffect(() => { setFiles(area.files) }, [area.files])
  useEffect(() => { setSaved(area.memory) }, [area.memory])
  useEffect(() => { const f = (): void => { void reload() }; addEventListener('focus', f); return () => removeEventListener('focus', f) }, [reload])

  const add = async (paths: string[]): Promise<void> => {
    if (!paths.length) return
    setProblem(await invoke('library.knowledge.addFiles', area.knowledge, paths))
    await reload()
  }
  const pick = async (): Promise<void> => add(await invoke('app.pickFiles', { multiple: true }))
  const trash = async (path: string): Promise<void> => { setProblem(await invoke('library.knowledge.trash', path)); await reload() }
  const save = async (): Promise<void> => {
    if (saving || draft === null || draft === saved) return
    const submitted = draft
    setSaving(true)
    try {
      const error = await invoke('library.knowledge.saveMemory', area.memoryFile, submitted, memoryHeader)
      setProblem(error)
      if (!error) {
        setSaved(submitted)
        setDraft((current) => current === submitted ? null : current)
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    } finally { setSaving(false) }
  }

  return (
    <div className="col" style={{ gap: 24, alignItems: 'stretch' }}>
      <div className="col" style={{ gap: 10, alignItems: 'stretch' }}>
        <div className="display" style={{ fontSize: 16 }}>Dateien</div>
        <div className="muted" style={{ fontSize: 13 }}>{filesSubtitle}</div>
        <div className="card"
          style={{ border: dropping ? '2px dashed rgba(237,237,237,0.4)' : undefined, overflow: 'hidden' }}
          onDragOver={(e) => { e.preventDefault(); setDropping(true) }}
          onDragLeave={() => setDropping(false)}
          onDrop={(e) => { e.preventDefault(); setDropping(false); void add([...e.dataTransfer.files].map((f) => window.piko.pathForFile(f)).filter(Boolean)) }}>
          {files.length === 0
            ? <div className="col" style={{ alignItems: 'center', padding: '28px 0', gap: 8 }}>
                <Icon name="inbox" size={26} color="var(--muted)" />
                <div className="secondary">Dateien hierher ziehen oder hinzufügen</div>
              </div>
            : files.map((f, i) => (
              <div key={f.path} className="row" style={{ padding: '8px 16px', gap: 12, borderTop: i ? '1px solid var(--hairline)' : undefined }}>
                <Icon name={iconFor(f.name)} size={22} color="var(--secondary)" />
                <div className="grow">
                  <div className="ellipsis" style={{ fontSize: 14, fontWeight: 500 }}>{f.name}</div>
                  <div className="muted" style={{ fontSize: 12 }}>{bytes(f.size)}</div>
                </div>
                <Button kind="ghost" small icon="search" title={`Im ${fileManager()} zeigen`} onClick={() => void invoke('app.revealPath', f.path)} />
                <Button kind="ghost" small icon="trash-2" title="In den Papierkorb legen" aria-label={`${f.name} in den Papierkorb legen`} onClick={() => void trash(f.path)} />
              </div>
            ))}
        </div>
        <div><Button icon="plus" onClick={() => void pick()}>Dateien hinzufügen …</Button></div>
      </div>

      <div className="col" style={{ gap: 10, alignItems: 'stretch' }}>
        <div className="display" style={{ fontSize: 16 }}>Gedächtnis</div>
        <div className="muted" style={{ fontSize: 13 }}>{memorySubtitle}</div>
        <textarea className="field" aria-label="Gedächtnis" value={memory} onChange={(e) => setDraft(e.target.value)}
          style={{ minHeight: 160, fontFamily: 'var(--font-mono)', fontSize: 13, background: 'var(--card)', padding: 10 }} />
        <div className="row">
          {memory === '' && <span className="muted" style={{ fontSize: 12 }}>{emptyMemory}</span>}
          <div className="grow" />
          <Button kind="primary" disabled={saving || memory === saved} onClick={() => void save()}>Gedächtnis sichern</Button>
        </div>
      </div>
      {problem && <div role="alert" style={{ color: 'var(--error)' }}>{problem}</div>}
    </div>
  )
}

function iconFor(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic'].includes(ext)) return 'image'
  if (['mp4', 'mov', 'm4v', 'webm', 'mkv'].includes(ext)) return 'film'
  if (['mp3', 'm4a', 'wav', 'aac', 'ogg'].includes(ext)) return 'audio-lines'
  if (ext === 'pdf') return 'file-text'
  if (['md', 'txt', 'rtf'].includes(ext)) return 'file-text'
  if (['csv', 'xlsx', 'xls', 'numbers'].includes(ext)) return 'file-spreadsheet'
  if (['zip'].includes(ext)) return 'file-archive'
  return 'file'
}
