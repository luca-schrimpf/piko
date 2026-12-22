// Piko 3D-Baukasten: rendert einen Three.js-Film Bild für Bild zu MP4. Braucht nur Node 18+, ffmpeg und Chrome, Edge oder Chromium.
// Jedes Bild wird aus der Filmzeit berechnet, das Ergebnis hängt nicht von der Rechnergeschwindigkeit ab.
//
//   node render.mjs --film pfad/film.js --out bild.mp4 [--von 0] [--bis 5] [--groesse 0.5] [--proben 20]
//   node render.mjs --film pfad/film.js --bilder 0.5,2,7.25 --out ordner [--groesse 0.5]
// Liegt der Film in einem Ordner „ThreeJS“ (oder mit --vorschau ordner), legt er nebenbei kleine Bilder und den Stand für Pikos Live-Vorschau ab.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir, tmpdir } from 'node:os'

const kit = dirname(fileURLToPath(import.meta.url))
const arg = {}
for (let i = 2; i < process.argv.length; i += 2) arg[process.argv[i].replace(/^--/, '')] = process.argv[i + 1]
if (!arg.film || !arg.out) { console.error('Aufruf: node render.mjs --film film.js --out bild.mp4 [--von s] [--bis s] [--groesse 0.5] [--proben 20] [--bilder 1,2,3]'); process.exit(2) }
const film = resolve(arg.film), root = resolve(arg.wurzel ?? dirname(film)), out = resolve(arg.out)
if (!film.startsWith(root + sep)) { console.error('Der Film muss im Ordner von --wurzel liegen.'); process.exit(2) }

function browser() {
  const env = process.env, list = [arg.browser, env.PIKO_BROWSER, env.HYPERFRAMES_BROWSER_PATH]
  if (process.platform === 'darwin') for (const base of ['/Applications', join(homedir(), 'Applications')]) {
    for (const n of ['Google Chrome', 'Microsoft Edge', 'Chromium', 'Brave Browser']) list.push(`${base}/${n}.app/Contents/MacOS/${n}`)
  } else if (process.platform === 'win32') for (const base of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean)) {
    list.push(join(base, 'Google/Chrome/Application/chrome.exe'), join(base, 'Microsoft/Edge/Application/msedge.exe'))
  } else list.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser')
  const hit = list.find((p) => p && existsSync(p))
  if (!hit) throw new Error('Kein Browser gefunden. Installier Google Chrome oder gib ihn mit --browser an.')
  return hit
}
const ffmpeg = arg.ffmpeg ?? process.env.PIKO_FFMPEG ?? 'ffmpeg'
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.html': 'text/html', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf' }
const page = `<!doctype html><meta charset="utf-8"><script type="importmap">{"imports":{"three":"/kit/vendor/three.module.js","three/addons/":"/kit/vendor/addons/","piko3d":"/kit/piko3d.js","piko3d/":"/kit/"}}</script>
<body style="margin:0;background:#222"><script type="module" src="/kit/seite.js"></script>`

let ff = null, info = null, started = 0, last = 0, problem = '', next = 0, seen = Date.now(), tries = 0, over = false
const finish = (code) => { if (over) return; over = true; clearInterval(watch); chrome?.kill(); server.close(); setTimeout(() => { try { rmSync(profile, { recursive: true, force: true, maxRetries: 5 }) } catch {} ; process.exit(code) }, 300) }
const body = async (req) => { const parts = []; for await (const c of req) parts.push(c); return Buffer.concat(parts) }

function encoder(file, still) {
  const input = ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${info.w}x${info.h}`, '-r', String(info.fps), '-i', '-', '-vf', still ? 'vflip' : 'vflip,scale=out_color_matrix=bt709:out_range=tv']
  const args = still ? [...input, '-frames:v', '1', file] : [...input, '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', arg.crf ?? '15', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-movflags', '+faststart', file]
  const p = spawn(ffmpeg, args, { stdio: ['pipe', 'inherit', 'inherit'] })
  p.on('error', (e) => { console.error('ffmpeg ließ sich nicht starten:', e.message); finish(1) })
  p.stdin.on('error', () => {})
  p.ended = new Promise((r) => p.on('close', r))
  return p
}

// Die Vorschau ist nur zum Zusehen: Was hier schiefgeht, hält den Film nie auf.
const show = arg.vorschau ? resolve(arg.vorschau) : basename(dirname(film)) === 'ThreeJS' ? join(dirname(film), 'Vorschau') : null
let shown = 0, showing = false
function stand(done, t, over = false) {
  if (!show) return
  try {
    mkdirSync(show, { recursive: true })
    const file = join(show, 'stand.json'), whole = !arg.bilder && !+(arg.von ?? 0) && !arg.bis
    writeFileSync(file + '.tmp', JSON.stringify({ art: arg.bilder ? 'bilder' : whole && +(arg.groesse ?? 1) >= 1 ? 'film' : 'probe', fertig: over, bild: done, von: info.n, zeit: t, dauer: info.dauer, ms: done ? Math.round((Date.now() - started) / done) : 0 }))
    renameSync(file + '.tmp', file)
  } catch {}
}
function picture(data, t) {
  if (!show || showing) return
  showing = true
  try {
    mkdirSync(show, { recursive: true })
    const ms = Math.round(t * 1000), slot = Math.floor(ms / 500), name = `${String(ms).padStart(7, '0')}-${Date.now()}.jpg`, temp = join(show, `${process.pid}.tmp.jpg`)
    const p = spawn(ffmpeg, ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${info.w}x${info.h}`, '-i', '-', '-vf', 'vflip,scale=432:-2', '-frames:v', '1', '-q:v', '4', temp], { stdio: ['pipe', 'ignore', 'ignore'] })
    p.on('error', () => { showing = false }); p.stdin.on('error', () => {})
    p.on('close', (code) => {
      showing = false
      if (code) return
      try { renameSync(temp, join(show, name)); for (const f of readdirSync(show)) if (/^\d{7}-\d+\.jpg$/.test(f) && Math.floor(parseInt(f, 10) / 500) === slot && f !== name) rmSync(join(show, f), { force: true }) } catch {}
    })
    p.stdin.end(data)
  } catch { showing = false }
}
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), path = decodeURIComponent(url.pathname)
  const answer = (text = 'ok', type = 'text/plain', code = 200) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(text) }
  try {
    if (path === '/') return answer(page, 'text/html; charset=utf-8')
    if (path === '/auftrag') return answer(JSON.stringify({ film: '/film/' + film.slice(root.length + 1).split(sep).map(encodeURIComponent).join('/'), von: +(arg.von ?? 0), bis: arg.bis ? +arg.bis : null, groesse: +(arg.groesse ?? 1), proben: +(arg.proben ?? 20), ab: next, bilder: arg.bilder ? arg.bilder.split(',').map(Number) : null }), 'application/json')
    if (path === '/start') {
      const news = JSON.parse(await body(req)); seen = Date.now()
      if (info) return answer()
      info = news; started = Date.now(); console.log(`${info.w}×${info.h}, ${info.fps} fps, ${info.n} Bilder · ${info.gpu}`)
      if (arg.bilder) mkdirSync(out, { recursive: true }); else { mkdirSync(dirname(out), { recursive: true }); ff = encoder(out) }
      return answer()
    }
    if (path === '/bild') {
      const data = await body(req), i = +url.searchParams.get('i'), t = +url.searchParams.get('t')
      // Nach einem Neustart kann ein altes Bild noch einmal ankommen: jedes zählt genau einmal und in Reihenfolge.
      if (i !== next) return answer()
      next = i + 1; seen = Date.now(); tries = 0
      if (arg.bilder) { const p = encoder(join(out, `${t.toFixed(2).padStart(6, '0')}s.png`), true); p.stdin.end(data); await p.ended }
      else if (!ff.stdin.write(data)) await new Promise((r) => ff.stdin.once('drain', r))
      if (arg.bilder || Date.now() - shown > 1500) { shown = Date.now(); picture(data, t); stand(i + 1, t) }
      if (Date.now() - last > 5000) { last = Date.now(); console.log('@piko3d ' + JSON.stringify({ done: i + 1, total: info.n, ms: Math.round((Date.now() - started) / (i + 1)) })) }
      answer()
      if (next % CHUNK === 0 && next < info.n) open()
      return
    }
    if (path === '/ende') {
      if (ff) { ff.stdin.end(); const code = await ff.ended; if (code) { answer(); console.error('ffmpeg brach ab.'); return finish(1) } }
      stand(info.n, info.dauer, true); answer(); console.log(`Fertig: ${out} (${((Date.now() - started) / 1000).toFixed(0)} s)`); return finish(0)
    }
    if (path === '/fehler') { problem = (await body(req)).toString(); answer(); console.error('Fehler im Film:\n' + problem); ff?.stdin.destroy(); return finish(1) }
    if (path === '/log') { console.log('· ' + (await body(req)).toString()); return answer() }
    const base = path.startsWith('/kit/') ? kit : path.startsWith('/film/') ? root : null
    const file = base && resolve(base, path.replace(/^\/(kit|film)\//, ''))
    if (!file || !file.startsWith(base + sep) || !existsSync(file) || !statSync(file).isFile()) return answer('fehlt', 'text/plain', 404)
    answer(readFileSync(file), TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream')
  } catch (e) { console.error(e); answer('Fehler', 'text/plain', 500) }
})
const profile = mkdtempSync(join(tmpdir(), 'piko3d-'))
let runs = 0
let chrome = null
/** Frischer Browser alle CHUNK Bilder: Lange Filme füllen sonst den Speicher, und der Browser bricht still ab. */
const CHUNK = 400
function open() {
  if (over) return
  chrome?.removeAllListeners('exit'); chrome?.kill(); seen = Date.now()
  const gl = process.platform === 'darwin' ? ['--use-angle=metal'] : []
  chrome = spawn(browser(), ['--headless=new', `--user-data-dir=${join(profile, String(++runs))}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--disable-sync', '--mute-audio', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', ...gl, `http://127.0.0.1:${server.address().port}/`], { stdio: 'ignore' })
  chrome.on('error', (e) => { console.error('Browser ließ sich nicht starten:', e.message); finish(1) })
}
// Kommt lange kein Bild, ist der Browser hängen geblieben oder abgestürzt: neu starten und beim nächsten Bild weitermachen.
const watch = setInterval(() => {
  if (Date.now() - seen < (started ? 45_000 : 90_000)) return
  if (++tries > 3) { console.error(`Der Film bleibt bei Bild ${next + 1} stehen.`); ff?.stdin.destroy(); return finish(1) }
  console.log(`· Browser reagiert nicht, neuer Start ab Bild ${next + 1}`); open()
}, 3000)
server.listen(0, '127.0.0.1', open)
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => finish(130))
