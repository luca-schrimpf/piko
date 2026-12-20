import { useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/Icon'
import { invoke, isMac } from '@/lib/api'

// The microphone in the chat composer (micButton / toggleDictation / tidyDictation in ChatView.swift).
// Tap to talk, tap again (or pause 2.5 s) to stop; ⇧⌘D / Strg+Umschalt+D does the same. Pulses with the voice level.
// Difference to the Mac app: Apple's live recognition isn't available here, so Piko records first and then writes it
// down with Whisper on this computer (or OpenAI, if chosen); the text arrives at once (tidied) instead of word by word.

type Phase = 'idle' | 'listening' | 'transcribing' | 'tidying'

const SILENCE_MS = 2500
const MAX_MS = 5 * 60_000

export function ComposerMic({ onText, disabled }: { onText: (text: string) => void; disabled?: boolean }): React.JSX.Element {
  const [phase, setPhase] = useState<Phase>('idle')
  const [level, setLevel] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  const [tidied, setTidied] = useState(false)
  const rec = useRef<{ recorder: MediaRecorder; stream: MediaStream; ctx: AudioContext; raf: number; timer: number } | null>(null)
  const onTextRef = useRef(onText)
  onTextRef.current = onText

  const stop = (): void => { if (rec.current?.recorder.state === 'recording') rec.current.recorder.stop() }

  const start = async (): Promise<void> => {
    setProblem(null); setTidied(false)
    void invoke('voice.stop') // don't record Piko's own voice
    void invoke('voice.warmListen')
    if (!(await invoke('voice.micAccess'))) {
      setProblem(isMac() ? 'Kein Zugriff aufs Mikrofon – erlaube es in Systemeinstellungen → Datenschutz & Sicherheit → Mikrofon.'
        : 'Kein Zugriff aufs Mikrofon – erlaube es in den Windows-Einstellungen → Datenschutz → Mikrofon.')
      return
    }
    let stream: MediaStream
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }) } catch {
      setProblem('Kein Mikrofon gefunden.')
      return
    }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined)
    const chunks: Blob[] = []
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }

    // Level meter and "stopped talking" detection.
    const ctx = new AudioContext()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 512
    ctx.createMediaStreamSource(stream).connect(analyser)
    const buf = new Uint8Array(analyser.fftSize)
    let lastVoice = performance.now()
    let spoke = false
    const tick = (): void => {
      analyser.getByteTimeDomainData(buf)
      let sum = 0
      for (const v of buf) { const d = (v - 128) / 128; sum += d * d }
      const rms = Math.sqrt(sum / buf.length)
      const l = Math.min(1, rms * 6)
      setLevel(l)
      if (l > 0.08) { lastVoice = performance.now(); spoke = true }
      if (spoke && performance.now() - lastVoice > SILENCE_MS) { stop(); return }
      if (rec.current) rec.current.raf = requestAnimationFrame(tick)
    }

    recorder.onstop = async () => {
      const r = rec.current
      rec.current = null
      if (r) { cancelAnimationFrame(r.raf); clearTimeout(r.timer); r.stream.getTracks().forEach((t) => t.stop()); void r.ctx.close() }
      setLevel(0)
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
      if (!spoke || blob.size < 2000) { setPhase('idle'); return }
      setPhase('transcribing')
      try {
        const heard = (await invoke('voice.transcribeAudio', new Uint8Array(await blob.arrayBuffer()), blob.type)).trim()
        if (!heard) { setPhase('idle'); return }
        setPhase('tidying')
        const { text, cleaned } = await invoke('voice.cleanup', heard)
        onTextRef.current(text)
        setTidied(cleaned)
      } catch (e) {
        setProblem(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))
      } finally { setPhase('idle') }
    }

    recorder.start(250)
    rec.current = { recorder, stream, ctx, raf: requestAnimationFrame(tick), timer: window.setTimeout(stop, MAX_MS) }
    setPhase('listening')
  }

  const toggle = (): void => {
    if (phase === 'listening') stop()
    else if (phase === 'idle' && !disabled) void start()
  }
  const toggleRef = useRef(toggle)
  toggleRef.current = toggle

  // ⇧⌘D (Mac) / Strg+Umschalt+D (Windows), like the Mac app.
  useEffect(() => {
    const k = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'd') { e.preventDefault(); toggleRef.current() }
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [])
  // Leaving the chat stops the recording without sending anything.
  useEffect(() => () => {
    const r = rec.current
    if (!r) return
    r.recorder.onstop = null
    if (r.recorder.state === 'recording') r.recorder.stop()
    cancelAnimationFrame(r.raf); clearTimeout(r.timer); r.stream.getTracks().forEach((t) => t.stop()); void r.ctx.close()
  }, [])
  useEffect(() => { if (!tidied) return; const t = setTimeout(() => setTidied(false), 4000); return () => clearTimeout(t) }, [tidied])
  useEffect(() => { if (!problem) return; const t = setTimeout(() => setProblem(null), 8000); return () => clearTimeout(t) }, [problem])

  const on = phase === 'listening'
  const working = phase === 'transcribing' || phase === 'tidying'
  const shortcut = isMac() ? '⇧⌘D' : 'Strg+Umschalt+D'
  const status = phase === 'listening' ? 'Hört zu … tippen oder kurz still sein zum Beenden'
    : phase === 'transcribing' ? 'Schreibt ab …'
      : phase === 'tidying' ? 'Piko räumt dein Diktat auf …'
        : tidied ? 'Diktat aufgeräumt' : null

  return (
    <span style={{ position: 'relative', display: 'inline-flex' }}>
      {(status || problem) && (
        <span role="status" className="chip" style={{
          position: 'absolute', bottom: 'calc(100% + 10px)', right: 0, whiteSpace: 'nowrap', zIndex: 5,
          color: problem ? 'var(--error)' : 'var(--secondary)', background: 'var(--card)', maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis'
        }}>
          <Icon name={problem ? 'circle-alert' : phase === 'listening' ? 'audio-lines' : 'wand-sparkles'} size={12} />
          {problem ?? status}
        </span>
      )}
      <button className="icon-btn" onClick={toggle} disabled={(disabled && !on) || working}
        title={on ? 'Diktat beenden' : `Diktieren (${shortcut})`} aria-label={on ? 'Diktat beenden' : 'Diktieren'}
        style={{ position: 'relative', color: on ? 'var(--accent)' : undefined }}>
        {on && (
          <span aria-hidden style={{
            position: 'absolute', inset: 2, borderRadius: '50%', background: 'rgba(232, 165, 73, 0.22)',
            transform: `scale(${0.75 + level * 0.45})`, transition: 'transform 120ms ease-out'
          }} />
        )}
        <Icon name={working ? 'loader' : on ? 'mic' : 'mic'} size={16} style={{ position: 'relative', ...(working ? { animation: 'spin 1s linear infinite' } : {}) }} fill={on ? 'currentColor' : 'none'} />
      </button>
    </span>
  )
}
