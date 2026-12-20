import { app, BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// An invisible window that does what only a web page can: play audio files, speak with the system voices
// (speechSynthesis replaces AVSpeechSynthesizer) and record the microphone (MediaRecorder) for the global dictation.
// Its page and preload are written to userData at start (no extra build entry); it talks to us over its own
// webContents.ipc, so no shared channel names are needed. Also used for the small dictation widget (see widget.ts).

export const hostPreload = `const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('host', {
  send: (channel, payload) => ipcRenderer.send('piko-voice:' + channel, payload),
  on: (channel, fn) => ipcRenderer.on('piko-voice:' + channel, (_e, payload) => fn(payload))
})`

const hostPage = `<!doctype html><html><head><meta charset="utf-8"><title>Piko Stimme</title></head><body><script>
const reply = (id, result, error) => host.send('reply', { id, result, error })
let audio = null, audioDone = null
let utterDone = null
let rec = null
function stopAudio() { if (audio) { audio.pause(); audio.src = ''; audio = null } if (audioDone) { const d = audioDone; audioDone = null; d() } }
function stopSpeech() { speechSynthesis.cancel(); if (utterDone) { const d = utterDone; utterDone = null; d() } }
async function voices() {
  let list = speechSynthesis.getVoices()
  if (!list.length) await new Promise((r) => { speechSynthesis.onvoiceschanged = r; setTimeout(r, 1500) })
  list = speechSynthesis.getVoices()
  return list.map((v) => ({ uri: v.voiceURI, name: v.name, lang: v.lang, local: v.localService, def: v.default }))
}
function pickVoice(uri, lang) {
  const list = speechSynthesis.getVoices()
  return list.find((v) => v.voiceURI === uri) || list.find((v) => v.name === uri)
    || list.find((v) => v.lang.replace('_', '-').startsWith(lang) && v.localService) || list.find((v) => v.lang.startsWith(lang.slice(0, 2))) || null
}
const ops = {
  play: ({ url, rate }) => new Promise((resolve, reject) => {
    stopAudio()
    const a = new Audio(url)
    a.preservesPitch = true
    a.playbackRate = rate || 1
    audio = a
    audioDone = () => resolve(false)
    a.onended = () => { if (audio === a) { audio = null; audioDone = null; resolve(true) } }
    a.onerror = () => { if (audio === a) { audio = null; audioDone = null; reject(new Error('Audio ließ sich nicht abspielen.')) } }
    a.play().catch((e) => { if (audio === a) { audio = null; audioDone = null; reject(e) } })
  }),
  stopPlay: () => { stopAudio(); return true },
  voices,
  speak: async ({ text, voice, lang, rate }) => {
    stopSpeech()
    await voices()
    const pieces = text.match(/[^.!?\\n]+[.!?]*\\s*/g) || [text]
    const chunks = []
    let cur = ''
    for (const p of pieces) { if (cur && cur.length + p.length > 1200) { chunks.push(cur); cur = '' } cur += p }
    if (cur.trim()) chunks.push(cur)
    const v = pickVoice(voice, lang)
    for (const c of chunks) {
      const done = await new Promise((resolve) => {
        const u = new SpeechSynthesisUtterance(c)
        if (v) { u.voice = v; u.lang = v.lang } else u.lang = lang
        u.rate = rate || 1
        utterDone = () => resolve(false)
        u.onend = () => { utterDone = null; resolve(true) }
        u.onerror = () => { utterDone = null; resolve(true) }
        speechSynthesis.speak(u)
      })
      if (!done) return false
    }
    return true
  },
  stopSpeak: () => { stopSpeech(); return true },
  recStart: async () => {
    if (rec) return true
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } })
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : ''
    const r = new MediaRecorder(stream, mime ? { mimeType: mime } : {})
    const chunks = []
    r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
    const ctx = new AudioContext()
    const an = ctx.createAnalyser()
    an.fftSize = 1024
    ctx.createMediaStreamSource(stream).connect(an)
    const buf = new Float32Array(an.fftSize)
    const timer = setInterval(() => {
      an.getFloatTimeDomainData(buf)
      let s = 0; for (const x of buf) s += x * x
      host.send('level', Math.min(1, Math.sqrt(s / buf.length) * 12))
    }, 50)
    rec = { r, chunks, stream, ctx, timer, mime: r.mimeType || 'audio/webm' }
    r.start(250)
    return true
  },
  recStop: () => new Promise((resolve) => {
    const cur = rec
    if (!cur) return resolve(null)
    rec = null
    clearInterval(cur.timer)
    cur.r.onstop = async () => {
      cur.stream.getTracks().forEach((t) => t.stop())
      cur.ctx.close()
      const blob = new Blob(cur.chunks, { type: cur.mime })
      resolve({ data: new Uint8Array(await blob.arrayBuffer()), mime: cur.mime })
    }
    cur.r.stop()
  })
}
host.on('cmd', async ({ id, op, args }) => {
  try { reply(id, await ops[op](args || {})) } catch (e) { reply(id, null, String((e && e.message) || e)) }
})
host.send('ready', true)
</script></body></html>`

let win: BrowserWindow | null = null
let ready: Promise<void> | null = null
let seq = 0
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
const levelListeners = new Set<(level: number) => void>()

/** Writes a generated file into userData/voice-host and returns its path. */
export function generated(name: string, content: string): string {
  const dir = join(app.getPath('userData'), 'voice-host')
  mkdirSync(dir, { recursive: true })
  const p = join(dir, name)
  writeFileSync(p, content)
  return p
}

function ensure(): Promise<void> {
  if (win && !win.isDestroyed() && ready) return ready
  const preload = generated('preload.cjs', hostPreload)
  const page = generated('host.html', hostPage)
  const w = new BrowserWindow({
    show: false, width: 200, height: 100, skipTaskbar: true, focusable: false,
    webPreferences: { preload, sandbox: true, contextIsolation: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' }
  })
  win = w
  ready = new Promise<void>((resolve) => {
    w.webContents.ipc.once('piko-voice:ready', () => resolve())
    setTimeout(resolve, 8000)
  })
  w.webContents.ipc.on('piko-voice:reply', (_e, msg: { id: number; result: unknown; error?: string | null }) => {
    const p = pending.get(msg.id)
    if (!p) return
    pending.delete(msg.id)
    if (msg.error) p.reject(new Error(msg.error)); else p.resolve(msg.result)
  })
  w.webContents.ipc.on('piko-voice:level', (_e, level: number) => { for (const l of levelListeners) l(level) })
  w.on('closed', () => {
    win = null; ready = null
    for (const p of pending.values()) p.reject(new Error('Audio-Fenster geschlossen'))
    pending.clear()
  })
  void w.loadURL(pathToFileURL(page).href)
  return ready
}

/** Runs one operation in the host page. */
export async function hostCall<T>(op: string, args?: Record<string, unknown>): Promise<T> {
  await ensure()
  const id = ++seq
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
    win?.webContents.send('piko-voice:cmd', { id, op, args })
  })
}

export function onLevel(fn: (level: number) => void): () => void { levelListeners.add(fn); return () => levelListeners.delete(fn) }

/** Warm up the page early so the first ▶︎ or dictation starts at once. */
export function warmHost(): void { void ensure() }
