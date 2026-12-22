import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { BuildPreview } from '@shared/api/shortsVideo'
import { WORK_FOLDER } from '@shared/api/video'
import { duration } from '../video/ffmpeg'
import { frameProgress, recordings, workDir, type Work } from '../video/production'

// The live view of a video being built. It only reads what the renderer leaves behind: Three.js films write small pictures
// and their place in the film (three-kit/render.mjs), the other ways leave pictures and a log. All of it comes from a
// folder a coding agent works in, so names and numbers are checked and nothing in there is followed as a link.

const FPS = 30
/** A run that says nothing for this long has stopped. The renderer restarts a hanging browser after 45 seconds. */
const SILENT = 100_000
const lengths = new Map<string, number>()

async function secondsOf(path: string): Promise<number> {
  const key = `${path}|${lstatSync(path).mtimeMs}`
  if (!lengths.has(key)) lengths.set(key, (await duration(path)) ?? 0)
  return lengths.get(key)!
}

interface Shot { path: string; made: number; /** null = nobody knows where in the video. */ at: number | null }
const files = (dir: string): { name: string; path: string; folder: boolean; made: number; size: number }[] => {
  try {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      try { const s = lstatSync(path); return s.isFile() || s.isDirectory() ? [{ name, path, folder: s.isDirectory(), made: s.mtimeMs, size: s.size }] : [] } catch { return [] }
    })
  } catch { return [] }
}

/** Pictures of a build without Three.js: checks and single frames the animator made since the run began. */
function looseShots(dir: string, since: number, starts: number[], depth = 0): Shot[] {
  const out: Shot[] = []
  for (const f of files(dir)) {
    if (f.folder) {
      if (depth < 5 && !/^(node_modules|assets|ElevenLabs|Stock.*|Texturen|textures|\..*)$/i.test(f.name)) out.push(...looseShots(f.path, since, starts, depth + 1))
    } else if (/\.(png|jpe?g)$/i.test(f.name) && f.made > since && f.size > 2000 && Date.now() - f.made > 1500) {
      // Blender's frames say where they belong: szene_03/0042.png
      const m = /szene_(\d+)[/\\](\d+)\.\w+$/i.exec(f.path), start = m ? starts[Number(m[1]) - 1] : undefined
      out.push({ path: f.path, made: f.made, at: m && start !== undefined ? start + Number(m[2]) / FPS : null })
    }
  }
  return out
}

interface Stand { art: 'bilder' | 'probe' | 'film'; fertig: boolean; bild: number; von: number; zeit: number; ms: number; made: number }
function standOf(dir: string): Stand | null {
  try {
    const path = join(dir, 'stand.json'), s = lstatSync(path)
    if (!s.isFile() || s.size > 4000) return null
    const r = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    const n = (k: string): number => (typeof r[k] === 'number' && Number.isFinite(r[k]) && (r[k] as number) >= 0 ? (r[k] as number) : 0)
    return { art: r.art === 'film' || r.art === 'probe' ? r.art : 'bilder', fertig: r.fertig === true, bild: n('bild'), von: n('von'), zeit: n('zeit'), ms: n('ms'), made: s.mtimeMs }
  } catch { return null }
}

/** `since`: when this run began. */
export async function previewOf(work: Work, since: number): Promise<BuildPreview | null> {
  const seconds = await Promise.all(recordings(work).map(secondsOf))
  if (!seconds.length) return null
  const starts = seconds.map((_, i) => seconds.slice(0, i).reduce((a, b) => a + b, 0)), whole = seconds.reduce((a, b) => a + b, 0)
  const base = join(workDir(work), WORK_FOLDER), dir = join(base, 'ThreeJS', 'Vorschau')

  let shots: Shot[] = files(dir).flatMap((f) => { const m = /^(\d{7})-\d+\.jpg$/.exec(f.name); return m && !f.folder ? [{ path: f.path, made: f.made, at: Number(m[1]) / 1000 }] : [] })
  let stand = standOf(dir)
  if (stand && stand.made < since) stand = null
  if (!shots.length) shots = looseShots(base, since, starts)
  shots.sort((a, b) => b.made - a.made)

  const scenes = seconds.map((length, i) => {
    // The newest picture from inside the scene; its first instants may still show the scene before.
    const mine = shots.filter((s) => s.at !== null && s.at >= starts[i] - 0.01 && s.at < starts[i] + length)
    const best = mine.find((s) => s.at! >= starts[i] + Math.min(0.5, length / 3)) ?? mine[0]
    return { n: i + 1, start: starts[i], seconds: length, image: best?.path ?? null, fresh: !!best && best.made > since }
  })
  const newest = shots.find((s) => s.made > since)
  const out: BuildPreview = { mode: 'scenes', scenes, seconds: whole, image: newest?.path ?? null, at: newest?.at ?? null, done: 0, total: 0, left: null }

  if (stand && stand.art !== 'bilder' && (stand.fertig || Date.now() - stand.made < SILENT)) {
    const film = stand.art === 'film' && stand.von >= whole * FPS * 0.9
    if (!stand.fertig || film) Object.assign(out, {
      mode: !film ? 'draft' : stand.fertig ? 'done' : 'render', done: Math.min(stand.bild, stand.von), total: stand.von, at: Math.min(stand.zeit, whole),
      left: film && !stand.fertig && stand.bild > 60 ? Math.round(((stand.von - stand.bild) * stand.ms) / 1000) : null
    })
    return out
  }
  if (!stand) for (const log of ['Untertitel-Render.log', 'Bild-Render.log']) {
    const p = frameProgress(join(base, log), since)
    if (!p) continue
    const end = p.done >= p.total
    if (!end && Date.now() - p.made > SILENT) continue
    return Object.assign(out, { mode: end ? 'done' : 'render', done: p.done, total: p.total, at: (p.done / p.total) * whole })
  }
  return out
}
