import { useState } from 'react'
import type { ImportReview } from '@shared/api/library'
import { Button, Modal } from '@/components/ui'
import { Badge } from './common'

/** Shows what would be added (with each SKILL.md to read) before anything is copied (SkillsView.swift ImportReviewSheet). */
export function ImportReviewSheet({ review, onInstall, onCancel }: { review: ImportReview; onInstall: (folders: string[]) => void; onCancel: () => void }): React.JSX.Element {
  // A single skill is meant to be added; from a big list the user picks.
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(review.candidates.length === 1 ? [review.candidates[0].folder] : []))
  const [expanded, setExpanded] = useState<string | null>(null)
  const all = chosen.size === review.candidates.length
  const toggle = (f: string, on: boolean): void => setChosen((s) => { const n = new Set(s); if (on) n.add(f); else n.delete(f); return n })

  return (
    <Modal onClose={onCancel} width={600}>
      <div className="col" style={{ gap: 16, alignItems: 'stretch', maxHeight: '78vh' }}>
        <div className="col" style={{ gap: 6, alignItems: 'stretch' }}>
          <div className="display" style={{ fontSize: 20 }}>Skills hinzufügen</div>
          <div className="muted ellipsis" style={{ direction: 'rtl', textAlign: 'left' }} title={review.title}>{review.title}</div>
          <div className="secondary" style={{ marginTop: 4 }}>
            Skills sind Anleitungen für deine Agenten und können Skripte enthalten. Füge nur Skills aus Quellen hinzu, denen du vertraust – sieh dir die Anleitung ruhig vorher an.
          </div>
        </div>
        <div className="col" style={{ gap: 8, overflowY: 'auto', alignItems: 'stretch', minHeight: 0 }}>
          {review.candidates.map((c) => {
            const on = chosen.has(c.folder), open = expanded === c.folder
            return (
              <div key={c.folder} className="card" style={{ padding: 12, background: on ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.035)' }}>
                <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
                  <input type="checkbox" checked={on} onChange={(e) => toggle(c.folder, e.target.checked)} style={{ marginTop: 3, accentColor: 'var(--accent)' }} aria-label={c.name} />
                  <div className="grow col" style={{ gap: 4, alignItems: 'stretch' }}>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 14, fontWeight: 500 }}>{c.name}</span>
                      {c.isUpdate && <Badge>ersetzt vorhandenen</Badge>}
                      {c.hasScripts && <Badge>enthält Skripte</Badge>}
                    </div>
                    {c.description && <div className="secondary" style={open ? undefined : { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{c.description}</div>}
                    <div className="muted" style={{ fontSize: 12 }}>{c.files.length ? `SKILL.md + ${c.files.length} Dateien` : 'Nur SKILL.md'}</div>
                  </div>
                  <Button small onClick={() => setExpanded(open ? null : c.folder)}>{open ? 'Ausblenden' : 'Ansehen'}</Button>
                </div>
                {open && <>
                  <pre className="selectable" style={{ maxHeight: 260, overflow: 'auto', background: 'rgba(0,0,0,0.35)', borderRadius: 10, padding: 10, fontSize: 12, whiteSpace: 'pre-wrap', margin: '8px 0 0' }}>{c.instructions}</pre>
                  {c.files.length > 0 && <pre className="muted selectable" style={{ fontSize: 11, margin: '8px 0 0', whiteSpace: 'pre-wrap' }}>{c.files.slice(0, 30).join('\n') + (c.files.length > 30 ? '\n…' : '')}</pre>}
                </>}
              </div>
            )
          })}
        </div>
        <div className="row">
          {review.candidates.length > 1 && <Button onClick={() => setChosen(all ? new Set() : new Set(review.candidates.map((c) => c.folder)))}>{all ? 'Keine' : 'Alle'}</Button>}
          <div className="grow" />
          <Button onClick={onCancel}>Abbrechen</Button>
          <Button kind="primary" disabled={chosen.size === 0} onClick={() => onInstall([...chosen])}>{chosen.size <= 1 ? 'Hinzufügen' : `${chosen.size} hinzufügen`}</Button>
        </div>
      </div>
    </Modal>
  )
}
