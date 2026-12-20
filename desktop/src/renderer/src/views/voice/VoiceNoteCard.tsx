import { useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/Icon'
import { invoke, isMac } from '@/lib/api'

// A recording in the chat (VoiceNoteCard.swift): play/pause, the waveform that fills while it plays (click to jump),
// time, playback speed. Right click: show in folder / open with another app. Only one note plays at a time.

const BARS = 48
const rates = [1, 1.5, 2]
let current: HTMLAudioElement | null = null

const clock = (s: number): string => {
  if (!isFinite(s) || s < 0) s = 0
  const m = Math.floor(s / 60)
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`
}
const nameOf = (path: string): string => (path.split(/[\\/]/).pop() ?? path).replace(/\.[^.]+$/, '')

export function VoiceNoteCard({ path, title }: { path: string; title?: string }): React.JSX.Element {
  const [url, setUrl] = useState<string | null>(null)
  const [bars, setBars] = useState<number[]>([])
  const [duration, setDuration] = useState(0)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState(1)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    let alive = true
    void invoke('app.fileURL', path).then((u) => { if (alive) setUrl(u) })
    void invoke('voice.audioInfo', path, BARS).then((i) => { if (alive) { setBars(i.bars); setDuration(i.duration) } }).catch(() => {})
    return () => { alive = false }
  }, [path])
  useEffect(() => () => { audio.current?.pause(); if (current === audio.current) current = null }, [])
  useEffect(() => {
    if (!menu) return
    const close = (): void => setMenu(null)
    addEventListener('mousedown', close); addEventListener('blur', close)
    return () => { removeEventListener('mousedown', close); removeEventListener('blur', close) }
  }, [menu])

  const toggle = (): void => {
    const a = audio.current
    if (!a) return
    if (a.paused) {
      if (current && current !== a) current.pause()
      current = a
      void invoke('voice.stop') // not on top of something being read aloud
      a.playbackRate = rate
      void a.play()
    } else a.pause()
  }
  const seek = (e: React.MouseEvent<HTMLDivElement>): void => {
    const a = audio.current
    const total = duration || a?.duration || 0
    if (!a || !total) return
    const r = e.currentTarget.getBoundingClientRect()
    a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * total
    setTime(a.currentTime)
    if (a.paused) toggle()
  }
  const nextRate = (): void => {
    const r = rates[(rates.indexOf(rate) + 1) % rates.length]
    setRate(r)
    if (audio.current) audio.current.playbackRate = r
  }

  const total = duration || audio.current?.duration || 0
  const progress = total ? time / total : 0
  const shown = bars.length ? bars : Array.from({ length: BARS }, () => 0.15)
  const name = title ?? nameOf(path)

  return (
    <div className="card row" style={{ padding: '8px 12px 8px 8px', gap: 10, maxWidth: 460, position: 'relative' }}
      onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY }) }}
      aria-label={`Sprachaufnahme ${name}, ${clock(total)}`}>
      {url && (
        <audio ref={audio} src={url} preload="metadata"
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
          onEnded={() => { setPlaying(false); setTime(0) }}
          onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => { if (!duration && isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration) }} />
      )}
      <button onClick={toggle} disabled={!url} aria-label={playing ? 'Pause' : 'Abspielen'}
        style={{ width: 34, height: 34, borderRadius: '50%', border: 'none', background: 'var(--primary-fill)', color: 'var(--ink)', display: 'grid', placeItems: 'center', flex: 'none' }}>
        <Icon name={playing ? 'pause' : 'play'} size={15} fill="currentColor" style={playing ? undefined : { marginLeft: 2 }} />
      </button>
      <div className="grow col" style={{ gap: 4 }}>
        <div className="row" style={{ gap: 8 }}>
          <span className="ellipsis grow" style={{ fontSize: 12.5, fontWeight: 500 }}>{name}</span>
          <span className="figure muted" style={{ fontSize: 12 }}>{playing || time > 0 ? `${clock(time)} / ${clock(total)}` : clock(total)}</span>
        </div>
        <div onClick={seek} style={{ display: 'flex', alignItems: 'center', gap: 2, height: 22, cursor: 'pointer' }} title="Klicken, um zu springen">
          {shown.map((b, i) => (
            <span key={i} style={{
              flex: 1, minWidth: 2, borderRadius: 1, height: `${Math.max(12, b * 100)}%`,
              background: i / shown.length < progress ? 'var(--accent)' : 'var(--raised-hover)', transition: 'background 120ms linear'
            }} />
          ))}
        </div>
      </div>
      <button className="chip figure" onClick={nextRate} title="Abspieltempo" style={{ flex: 'none', cursor: 'default' }}>
        {rate === 1 ? '1×' : `${rate}×`}
      </button>
      {menu && (
        <div className="card" onMouseDown={(e) => e.stopPropagation()}
          style={{ position: 'absolute', left: menu.x, top: menu.y, zIndex: 20, padding: 4, minWidth: 200, background: 'var(--raised)' }}>
          <button className="btn ghost small" style={{ width: '100%', justifyContent: 'flex-start' }}
            onClick={() => { void invoke('app.revealPath', path); setMenu(null) }}>{isMac() ? 'Im Finder zeigen' : 'Im Explorer zeigen'}</button>
          <button className="btn ghost small" style={{ width: '100%', justifyContent: 'flex-start' }}
            onClick={() => { void invoke('app.openPath', path); setMenu(null) }}>Mit anderer App öffnen</button>
        </div>
      )}
    </div>
  )
}
