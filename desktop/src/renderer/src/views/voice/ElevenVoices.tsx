import { useEffect, useRef, useState } from 'react'
import { elevenStored, elevenVoiceOf, type ElevenStatus, type ElevenVoice } from '@shared/api/voice'
import { invoke } from '@/lib/api'
import { Button, Working } from '@/components/ui'
import { Hint, SelectCard, SelectionDot } from '../video/bits'
import { useLibrary } from './hooks'

/** The tab "ElevenLabs" of the voice step: search, listen, choose. Samples are ElevenLabs' own and free. */
export function ElevenVoices({ language, value, onChange }: { language: string; value: string; onChange: (voice: string) => void }): React.JSX.Element {
  const library = useLibrary()
  const chosen = elevenVoiceOf(value)
  const [status, setStatus] = useState<ElevenStatus | null>(null)
  const [problem, setProblem] = useState('')
  const [query, setQuery] = useState('')
  const [voices, setVoices] = useState<ElevenVoice[] | null>(null)
  const [searching, setSearching] = useState(false)
  const turn = useRef(0)
  const [design, setDesign] = useState(false)
  const [about, setAbout] = useState('')
  const [sample, setSample] = useState('')
  const [made, setMade] = useState<ElevenVoice[]>([])
  const [busy, setBusy] = useState('')

  async function run(what: string, work: () => Promise<void>): Promise<void> {
    setBusy(what)
    setProblem('')
    try { await work() } catch (e) { setProblem((e as Error).message) }
    finally { setBusy('') }
  }
  const create = (): Promise<void> => run('ElevenLabs entwirft drei Stimmen', async () => setMade(await invoke('voice.eleven.design', about, sample, language)))
  const keep = (v: ElevenVoice): Promise<void> => run('Speichert die Stimme bei ElevenLabs', async () => {
    const saved = await invoke('voice.eleven.save', v.id, about.split(/[,.]/)[0], about)
    setVoices((list) => [saved, ...(list ?? [])])
    setMade([])
    setDesign(false)
    onChange(elevenStored(saved))
  })

  async function search(): Promise<void> {
    const my = ++turn.current
    setSearching(true)
    setProblem('')
    try {
      const found = await invoke('voice.eleven.search', query, language)
      if (my === turn.current) setVoices(found)
    } catch (e) { if (my === turn.current) setProblem((e as Error).message) }
    finally { if (my === turn.current) setSearching(false) }
  }
  const check = (): void => {
    setProblem('')
    setStatus(null)
    void invoke('voice.eleven.status').then((s) => { setStatus(s) })
      .catch((e: Error) => { setProblem(e.message); setStatus({ access: 'key', tier: '', left: null }) })
  }
  useEffect(() => { check(); return () => { turn.current++ } }, [])

  if (status && !status.access) return <div className="col" style={{ gap: 10 }}>
    <p className="muted">Verbinde ElevenLabs unter „Verbindungen“ und melde dich einmal an. Du kannst auch in den Einstellungen einen ElevenLabs-Key eintragen.</p>
    <div className="row"><Button onClick={check}>Nochmal prüfen</Button></div>
    {chosen && <span className="muted">Gewählt ist {chosen.name}. Ohne Verbindung kann Piko damit nicht aufnehmen.</span>}
  </div>

  const list = [...(chosen && !voices?.some((v) => v.id === chosen.id) ? [{ ...chosen, detail: '', traits: '', preview: true }] : []), ...(voices ?? [])]
  return <div className="col" style={{ gap: 10 }}>
    {!status ? <Working>Fragt ElevenLabs nach deinen Credits</Working> : <span className="muted">{<>{status.left === null ? '' : `Noch ${status.left.toLocaleString('de-DE')} Credits. `}Ein gesprochenes Zeichen kostet etwa einen Credit, ein Video von einer Minute rund 900.</>}</span>}
    {status?.tier === 'free' && <Hint>Dein kostenloser Tarif erlaubt keine Einnahmen und verlangt „elevenlabs.io“ im Titel des Videos.</Hint>}
    <form className="row" onSubmit={(e) => { e.preventDefault(); if (!searching) void search() }}>
      <input className="field grow" aria-label="Stimme suchen" placeholder="Auf Englisch suchen, z. B. cartoon boy oder calm narrator" value={query} onChange={(e) => setQuery(e.target.value)} />
      <Button type="submit" icon={searching ? 'loader-circle' : undefined} disabled={searching}>Suchen</Button>
    </form>
    <div className="row"><Button small kind="ghost" aria-expanded={design} onClick={() => setDesign(!design)}>{design ? 'Entwerfen schließen' : 'Neue Stimme nach Beschreibung'}</Button></div>
    {design && <div className="col" style={{ gap: 8 }}>
      <textarea className="field" rows={3} aria-label="Stimme beschreiben" placeholder="Wie soll die Stimme klingen? Alter, Dialekt, Ton, Tempo" value={about} maxLength={1000} onChange={(e) => setAbout(e.target.value)} />
      <textarea className="field" rows={3} aria-label="Probetext" placeholder="Probetext, den die Vorschläge sprechen (mindestens 100 Zeichen)" value={sample} maxLength={1000} onChange={(e) => setSample(e.target.value)} />
      <div className="row"><Button onClick={() => void create()} disabled={!!busy || about.trim().length < 20 || sample.trim().length < 100}>Drei Vorschläge erzeugen</Button><span className="muted">Kostet Credits.</span></div>
      {made.map((v) => <div key={v.id} className="row">
        <span className="grow">{v.name}</span>
        <Button small icon={library.previewing === elevenStored(v) ? 'square' : 'play'} onClick={() => void invoke('voice.preview', elevenStored(v), language, '')}>Probe hören</Button>
        <Button small disabled={!!busy} onClick={() => void keep(v)}>Diese behalten</Button>
      </div>)}
    </div>}
    {busy && <Working card>{busy}</Working>}
    {searching && <Working card>Sucht passende Stimmen bei ElevenLabs</Working>}
    {list.map((v) => {
      const id = elevenStored(v), selected = chosen?.id === v.id
      return <SelectCard key={v.id} selected={selected} onClick={() => { if (!selected) onChange(id) }} className="row">
        <SelectionDot selected={selected} />
        <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
          <span style={{ fontSize: 14, fontWeight: 500 }}>{v.name}</span>
          <span className="muted tiktok-twolines" style={{ fontSize: 12 }}>{[v.traits, v.detail].filter(Boolean).join(' · ')}</span>
        </span>
        {v.preview && <span onClick={(e) => e.stopPropagation()}><Button small icon={library.previewing === id ? (library.previewLoading ? 'loader-circle' : 'square') : 'play'}
          onClick={() => void invoke('voice.preview', id, language, '')}>{library.previewing !== id ? 'Probe hören' : library.previewLoading ? 'Lädt …' : 'Stoppen'}</Button></span>}
      </SelectCard>
    })}
    {voices && !voices.length && !searching && <span className="muted">Dazu gibt es keine Stimme. Versuch andere englische Wörter.</span>}
    {(problem || library.problem) && <p className="tiktok-problem" role="alert">{problem || library.problem}</p>}
  </div>
}
