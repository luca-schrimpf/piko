import { useRef } from 'react'
import { DEFAULT_PACE, renameIn, speakerKey, type ScriptDraft } from '@shared/api/shortsVideo'
import { Button, Field, Working } from '@/components/ui'
import { Hint, Segmented, elapsed, useTick } from '../video/bits'
import { Labelled, Problem } from './bits'
import { patchImport, readImport, useShorts, type ScriptImport } from './state'

const list = (x: string[]): string => (x.length > 1 ? `${x.slice(0, -1).join(', ')} und ${x.at(-1)}` : x[0] ?? '')
/** The names as they will stand in the video. */
export const newNames = (i: ScriptImport): Record<string, string> => (i.rename ? i.names : {})
export const draftSeconds = (d: ScriptDraft): number => d.lines.reduce((n, l) => n + l.text.length, 0) / DEFAULT_PACE

/** Below the script field: open a file, have it sorted. */
export function ImportButtons({ folderId, text, onText }: { folderId: string; text: string; onText: (text: string) => void }): React.JSX.Element {
  const file = useRef<HTMLInputElement>(null)
  const now = useShorts().imports[folderId]
  useTick(!!now?.loading)
  const open = async (f: File | undefined): Promise<void> => {
    if (!f) return
    if (f.size > 500_000) { patchImport(folderId, { problem: 'Diese Datei ist zu groß für ein Skript.' }); return }
    const content = await f.text()
    onText(content)
    void readImport(folderId, content)
  }
  return <div className="col" style={{ gap: 8 }}>
    <input ref={file} type="file" hidden accept=".md,.markdown,.txt,.fountain,text/plain,text/markdown" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = '' }} />
    <div className="row">
      <Button icon="folder-open" disabled={now?.loading} onClick={() => file.current?.click()}>Skript-Datei öffnen</Button>
      <Button disabled={now?.loading || !text.trim()} onClick={() => void readImport(folderId, text)}>Text einordnen lassen</Button>
    </div>
    {now?.loading && <Working card detail={`Dauert etwa eine Minute · ${elapsed(now.since)}`}>Piko liest dein Skript und sortiert Sprecher, Bild und Ton</Working>}
    <Problem>{now?.problem}</Problem>
  </div>
}

/** What Piko understood, and what only the user can decide. */
export function ImportReview({ folderId, channel, value: i, draft: d, onTake }: { folderId: string; channel: string; value: ScriptImport; draft: ScriptDraft; onTake: () => void }): React.JSX.Element {
  const patch = (change: Partial<ScriptImport>): void => patchImport(folderId, change)
  const names = newNames(i)
  const speakers = [...new Set(d.lines.map((l) => speakerKey(l.speaker)))]
  const renamed = d.names.filter((n) => n.suggest), others = d.names.filter((n) => !n.suggest && speakers.includes(speakerKey(n.name)))
  const open = d.questions.filter((_, n) => !i.answers[n]).length
  return <section className="card shorts-brand" aria-label="Skript einordnen">
    <div className="col" style={{ gap: 4 }}><h3>So hat Piko dein Skript verstanden</h3>
      <span className="muted">{d.lines.length} gesprochene Zeilen, {speakers.length === 1 ? 'ein Sprecher' : `${speakers.length} Sprecher`}, etwa {Math.round(draftSeconds(d))} Sekunden Text</span></div>
    <Labelled label={renamed.length ? `Dein Kanal heißt „${channel}“, im Skript ${renamed.length > 1 ? 'stehen' : 'steht'} ${list(renamed.map((n) => n.name))}. Umbenennen?` : 'Figuren umbenennen?'}>
      <div className="col" style={{ gap: 12 }}>
        <div><Segmented value={i.rename} options={[[true, 'Ja, umbenennen'], [false, 'Nein, so lassen']]} onChange={(rename) => patch({ rename })} /></div>
        {i.rename && <div className="shorts-two">{[...renamed, ...others].map((n) => <Field key={n.name} label={`${n.name}${n.who && ` (${n.who})`}`} placeholder={`Bleibt ${n.name}`} value={i.names[n.name] ?? ''} maxLength={60} onChange={(e) => patch({ names: { ...i.names, [n.name]: e.target.value } })} />)}</div>}
      </div>
    </Labelled>
    {d.questions.map((q, n) => <Labelled key={n} label={renameIn(q.question, names)}>
      <div className="row" style={{ flexWrap: 'wrap' }}>{q.options.map((o) => <Button key={o} small kind={i.answers[n] === o ? 'primary' : 'default'} aria-pressed={i.answers[n] === o}
        onClick={() => patch({ answers: { ...i.answers, [n]: o } })}>{renameIn(o, names)}</Button>)}</div>
      {q.line !== null && <span className="muted">„{renameIn(d.lines[q.line].text, names)}“</span>}
    </Labelled>)}
    {d.missed.length > 0 && <Hint>Diese Zeilen fanden keinen Platz. Trag sie nach dem Übernehmen selbst ein: {d.missed.map((m) => `„${m}“`).join(', ')}</Hint>}
    {d.notes.length > 0 && <span className="muted">Für das ganze Video: {renameIn(d.notes.join(' '), names)}</span>}
    <ol className="shorts-lines">{d.lines.map((l, n) => {
      const by = d.questions.findIndex((q) => q.line === n)
      return <li key={n}><span className="shorts-speaker ellipsis">{renameIn((by >= 0 && i.answers[by]) || l.speaker, names)}</span>
        <span className="col grow" style={{ gap: 2, minWidth: 0 }}><span>{renameIn(l.text, names)}</span>
          <span className="muted">{renameIn([l.direction, l.picture, l.motion, l.overlay && `Im Bild steht: ${l.overlay}`, l.sound && `Ton: ${l.sound}`].filter(Boolean).join(' · '), names)}</span></span></li>
    })}</ol>
    <div className="row"><Button kind="accent" disabled={open > 0} onClick={onTake}>Übernehmen</Button>
      <Button onClick={() => patchImport(folderId, null)}>Verwerfen</Button>{open > 0 && <span className="muted">{open === 1 ? 'Eine Frage ist noch offen' : `${open} Fragen sind noch offen`}</span>}</div>
  </section>
}
