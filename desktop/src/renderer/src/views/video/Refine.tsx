import { useState } from 'react'
import { Button } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { invoke } from '@/lib/api'
import type { RefineKind, Refinement, TikTokProject } from '@shared/api/video'

/**
 * "Mit KI schärfen": sends the rough topic or idea to a small model call and shows the proposal with tips; the user
 * takes it, asks again or drops it. Nothing is saved until the user takes it.
 */
export function RefineBox({ kind, project, text, partNumber, onApply }: {
  kind: RefineKind; project: TikTokProject; text: string; partNumber?: number; onApply: (text: string) => void
}): React.JSX.Element {
  const [result, setResult] = useState<Refinement | null>(null)
  const [loading, setLoading] = useState(false)
  const [problem, setProblem] = useState('')
  const empty = kind === 'idea' && !text.trim()

  async function ask(): Promise<void> {
    setLoading(true)
    setProblem('')
    try { setResult(await invoke('video.tiktok.refine', kind, project, text, partNumber)) }
    catch (e) { setProblem(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e)) }
    finally { setLoading(false) }
  }

  return <div className="col tiktok-refine">
    <div className="row tiktok-wrap" style={{ gap: 10 }}>
      <Button icon={loading ? 'loader-circle' : 'sparkles'} disabled={loading || empty} onClick={() => void ask()}>
        {loading ? 'Piko denkt nach …' : result ? 'Neuer Vorschlag' : 'Mit KI schärfen'}
      </Button>
      <span className="muted" style={{ fontSize: 11 }}>
        {kind === 'topic' ? 'Macht aus deinem groben Thema eine klare Richtung mit Zielgruppe, Ton, Anfang und Schluss.'
          : kind === 'voice' ? 'Macht aus deinem Wunsch eine Beschreibung, mit der das Sprachmodell gut arbeiten kann: Alter, Klang, Tempo, Stimmung.'
          : 'Ergänzt einen starken ersten Satz und einen Schluss, der sitzt.'} Sonnet 5.5 über dein Claude-Abo – kleine Aufgabe, kaum Verbrauch.
      </span>
    </div>
    {problem && <p className="tiktok-problem" role="alert">{problem}</p>}
    {result && <div className="card col tiktok-proposal">
      <div className="row" style={{ gap: 6 }}>
        <Icon name="sparkles" size={13} color="var(--accent)" />
        <span style={{ fontSize: 12, fontWeight: 500 }}>Vorschlag von Piko</span>
      </div>
      <p style={{ fontSize: 14, whiteSpace: 'pre-wrap', userSelect: 'text' }}>{result.text}</p>
      {result.tips.length > 0 && <ul className="secondary">
        {result.tips.map((tip) => <li key={tip}>{tip}</li>)}
      </ul>}
      <div className="row" style={{ gap: 8 }}>
        <Button kind="primary" small onClick={() => { onApply(result.text); setResult(null) }}>Übernehmen</Button>
        <Button kind="ghost" small onClick={() => setResult(null)}>Verwerfen</Button>
      </div>
    </div>}
  </div>
}
