// Läuft im unsichtbaren Browser: lädt den Film, rechnet jedes Bild und schickt es an render.mjs.
import { Stage } from 'piko3d'
const post = (path, data) => fetch(path, { method: 'POST', body: data })
window.log = (...a) => post('/log', a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '))
try {
  const job = await (await fetch('/auftrag')).json()
  const film = (await import(job.film)).default
  const width = film.width ?? 1080, height = film.height ?? 1920, fps = film.fps ?? 30
  const w = Math.round((width * job.groesse) / 2) * 2, h = Math.round((height * job.groesse) / 2) * 2
  const stage = new Stage({ w, h, samples: job.proben })
  await film.setup(stage)
  const first = Math.round(job.von * fps), end = Math.round((job.bis ?? film.duration) * fps)
  const times = job.bilder ?? Array.from({ length: Math.max(0, Math.min(end, Math.round(film.duration * fps)) - first) }, (_, i) => (first + i) / fps)
  await post('/start', JSON.stringify({ w, h, fps, n: times.length, dauer: film.duration, gpu: stage.gpu }))
  for (const [i, t] of times.entries()) {
    if (i < job.ab) continue
    film.frame(t, stage)
    const r = await post(`/bild?i=${i}&t=${t}`, stage.render())
    if (!r.ok) throw new Error('Bild ' + i + ' kam nicht an')
  }
  await post('/ende')
} catch (e) { await post('/fehler', String(e?.stack ?? e)) }
