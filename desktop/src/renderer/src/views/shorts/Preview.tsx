import { useEffect, useState } from 'react'
import type { BuildPreview } from '@shared/api/shortsVideo'
import { invoke } from '@/lib/api'
import { Button } from '@/components/ui'
import { Orb } from '@/components/Orb'
import { useFileURL } from '../video/bits'

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const remaining = (s: number): string => (s < 45 ? 'gleich fertig' : s < 90 ? 'noch etwa 1 Minute' : `noch etwa ${Math.round(s / 60)} Minuten`)

/** Keeps the last picture until the next one is loaded, so nothing flickers. */
function Frame({ path, className, alt }: { path: string | null; className: string; alt: string }): React.JSX.Element | null {
  const url = useFileURL(path)
  const [shown, setShown] = useState<string | null>(null)
  useEffect(() => {
    if (!url) return
    let current = true
    const next = new Image()
    next.onload = () => { if (current) setShown(url) }
    next.src = url
    return () => { current = false }
  }, [url])
  return shown ? <img className={className} src={shown} alt={alt} draggable={false} /> : null
}

/** What the video looks like while it is being built: the newest picture and every scene on a timeline. */
export function LivePreview({ folderId, id, again }: { folderId: string; id: string; /** A version was there before: this run corrects it. */ again: boolean }): React.JSX.Element {
  const [p, setP] = useState<BuildPreview | null>(null)
  const [picked, setPicked] = useState<number | null>(null)
  useEffect(() => {
    let current = true, busy = false
    const load = (): void => {
      if (busy) return
      busy = true
      void invoke('shorts.video.preview', folderId, id).then((next) => { if (current && next) setP(next) }).catch(() => undefined).finally(() => { busy = false })
    }
    load()
    const timer = setInterval(load, 2000)
    return () => { current = false; clearInterval(timer) }
  }, [folderId, id])
  if (!p) return <Orb color="#E8A549" size={72} mood="working" />

  const now = p.at === null ? null : (p.scenes.findLast((s) => s.start <= p.at! + 0.01)?.n ?? null)
  const chosen = p.scenes.find((s) => s.n === picked && s.image) ?? null
  const ready = p.scenes.filter((s) => s.image && (s.fresh || !again)).length
  const count = p.scenes.length, moving = p.mode === 'render' || p.mode === 'draft'
  const title = p.mode === 'render' ? (again ? 'Die Korrektur wird gerendert' : 'Das Video wird gerendert') : p.mode === 'draft' ? 'Probelauf in klein' : p.mode === 'done' ? 'Alle Bilder sind fertig' : again ? 'Piko bessert Szenen nach' : 'Die Szenen entstehen'
  const detail = p.mode === 'render' ? [now && `Szene ${now} von ${count}`, p.left !== null ? remaining(p.left) : `Bild ${p.done} von ${p.total}`].filter(Boolean).join(' · ')
    : p.mode === 'draft' ? 'Der Animator prüft damit den Ablauf, danach folgt das ganze Video'
      : p.mode === 'done' ? 'Der Animator sieht sie sich an, dann kommt der Ton dazu'
        : ready ? (again ? `${ready} von ${count} Szenen neu angesehen. Blass ist noch die alte Fassung.` : `${ready} von ${count} Szenen haben schon ein Bild. Sie können sich noch ändern.`) : 'Die ersten Bilder kommen, sobald der Animator eine Szene fertig hat'
  const percent = Math.min(100, Math.max(0, ((p.at ?? 0) / (p.seconds || 1)) * 100))

  return <section className="shorts-live" aria-label="Live-Vorschau">
    <div className="shorts-live-picture">
      <Frame path={chosen?.image ?? p.image} className="shorts-live-image" alt={chosen ? `Szene ${chosen.n}` : 'Neuestes Bild aus dem Video'} />
      {!chosen && !p.image && <Orb color="#E8A549" size={72} mood="working" />}
    </div>
    <div className="col" style={{ gap: 4, alignItems: 'center' }}>
      <h2>{title}</h2>
      <span className="secondary figure">{detail}</span>
    </div>
    <div className="shorts-line-wrap">
      <div className="shorts-timeline">
        {p.scenes.map((s) => <button key={s.n} type="button" style={{ flexGrow: s.seconds }} disabled={!s.image} aria-pressed={chosen?.n === s.n}
          className={[now === s.n && p.mode !== 'done' ? 'now' : '', chosen?.n === s.n ? 'on' : '', again && !s.fresh ? 'old' : ''].join(' ')}
          aria-label={`Szene ${s.n}${s.image ? '' : ', noch kein Bild'}`} title={`Szene ${s.n} · ab ${clock(s.start)}`} onClick={() => setPicked(chosen?.n === s.n ? null : s.n)}>
          <Frame path={s.image} className="" alt="" />
        </button>)}
        {moving && <span className="shorts-playhead" style={{ left: `${percent}%` }} />}
      </div>
      <div className="row muted figure"><span className="grow" style={{ textAlign: 'left' }}>0:00</span>
        {chosen && <Button small kind="ghost" onClick={() => setPicked(null)}>Szene {chosen.n} · zurück zu live</Button>}
        <span className="grow" style={{ textAlign: 'right' }}>{clock(p.seconds)}</span></div>
    </div>
  </section>
}
