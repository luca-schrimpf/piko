import { BrowserWindow, screen } from 'electron'
import { pathToFileURL } from 'node:url'
import { isMac } from '../platform'
import { generated, hostPreload } from './host'

// The small voice-memo capsule at the bottom of the screen while dictating anywhere (VoiceMemoWidget in
// VoiceMemo.swift). It never takes the focus, so the text goes into the app the user was in. Plain HTML: it only
// draws what the main process sends (phase, caption, levels).

export interface WidgetState {
  phase: 'listening' | 'finishing' | 'cleaning' | 'notice'
  caption: string
  color: string
  levels: number[]
}

const size = { width: 440, height: 130 }

const page = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:12px -apple-system,BlinkMacSystemFont,"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;color:#EDEDED;-webkit-user-select:none}
.wrap{position:absolute;left:0;right:0;bottom:12px;display:flex;justify-content:center}
.cap{width:380px;height:60px;border-radius:30px;background:rgba(14,14,15,.92);border:1px solid rgba(255,255,255,.14);display:flex;align-items:center;gap:12px;padding:0 20px 0 16px;box-sizing:border-box}
.note{width:380px;border-radius:18px;background:rgba(14,14,15,.92);border:1px solid rgba(255,255,255,.14);padding:12px 16px;box-sizing:border-box;font-size:12.5px;line-height:1.4}
.orb{width:30px;height:30px;border-radius:50%;flex:none;transition:transform 90ms ease-out}
.col{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.waves{height:18px;display:flex;align-items:center;gap:2px}
.waves i{display:block;flex:1;border-radius:2px;min-height:2px}
.text{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;direction:rtl;text-align:left;color:#A1A1A6}
.think .orb{animation:pulse 1.1s ease-in-out infinite}
@keyframes pulse{50%{transform:scale(.82);opacity:.7}}
</style></head><body><div class="wrap" id="root"></div><script>
const root = document.getElementById('root')
const bars = 56
host.on('state', (s) => {
  if (s.phase === 'notice') { root.innerHTML = '<div class="note"></div>'; root.firstChild.textContent = s.caption; return }
  if (!root.querySelector('.cap')) {
    root.innerHTML = '<div class="cap"><div class="orb"></div><div class="col"><div class="waves">' + '<i></i>'.repeat(bars) + '</div><div class="text"></div></div></div>'
  }
  const cap = root.querySelector('.cap')
  cap.className = 'cap' + (s.phase === 'listening' ? '' : ' think')
  const orb = cap.querySelector('.orb')
  orb.style.background = 'radial-gradient(circle at 35% 30%, #fff8, ' + s.color + ' 45%, ' + s.color + ')'
  const last = s.levels[s.levels.length - 1] || 0
  orb.style.transform = s.phase === 'listening' ? 'scale(' + (0.85 + last * 0.3) + ')' : ''
  const is = cap.querySelectorAll('.waves i')
  const lv = s.levels.slice(-bars)
  is.forEach((el, i) => { const v = lv[i - (bars - lv.length)] || 0; el.style.height = Math.max(2, v * 18) + 'px'; el.style.background = s.color; el.style.opacity = 0.35 + v * 0.65 })
  const t = cap.querySelector('.text')
  t.textContent = '\\u200E' + s.caption
  t.style.color = s.phase === 'cleaning' ? s.color : '#A1A1A6'
})
host.send('ready', true)
</script></body></html>`

let win: BrowserWindow | null = null
let ready: Promise<void> | null = null

function ensure(): Promise<void> {
  if (win && !win.isDestroyed() && ready) return ready
  const w = new BrowserWindow({
    ...size, show: false, frame: false, transparent: true, resizable: false, movable: false, focusable: false,
    skipTaskbar: true, alwaysOnTop: true, hasShadow: false, backgroundColor: '#00000000',
    ...(isMac ? { type: 'panel' } : {}),
    webPreferences: { preload: generated('preload.cjs', hostPreload), sandbox: true, contextIsolation: true, backgroundThrottling: false }
  })
  w.setIgnoreMouseEvents(true)
  w.setAlwaysOnTop(true, 'screen-saver')
  if (isMac) w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win = w
  ready = new Promise<void>((resolve) => { w.webContents.ipc.once('piko-voice:ready', () => resolve()); setTimeout(resolve, 5000) })
  w.on('closed', () => { win = null; ready = null })
  void w.loadURL(pathToFileURL(generated('widget.html', page)).href)
  return ready
}

export async function showWidget(s: WidgetState): Promise<void> {
  await ensure()
  if (!win) return
  win.webContents.send('piko-voice:state', s)
  if (!win.isVisible()) {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    win.setBounds({ x: Math.round(area.x + area.width / 2 - size.width / 2), y: Math.round(area.y + area.height - size.height - 2), ...size })
    win.showInactive()
  }
}

export function updateWidget(s: WidgetState): void {
  if (win && !win.isDestroyed() && win.isVisible()) win.webContents.send('piko-voice:state', s)
}

export function hideWidget(): void { if (win && !win.isDestroyed()) win.hide() }
