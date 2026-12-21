import { createWriteStream, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline as pipe } from 'node:stream/promises'
import { STOCK_FOLDER, STOCK_KEYS, type Script, type TikTokProject } from '@shared/api/video'
import { complete } from '../runtime/service'
import { getSecret } from '../secrets'

// Stock clips and photos as extra material for the animator (an idea from MoneyPrinterTurbo): search terms per scene
// from the script (a small model call), then Pexels and Pixabay, the best fitting files into Parts/Part NN/Stock/.
// The style's skill stays the main way; the animator only uses what fits the look.

export interface StockItem { scene: number; kind: 'clip' | 'foto'; file: string; source: string; author: string; page: string }

const keyOf = (name: keyof typeof STOCK_KEYS): string | null => getSecret(STOCK_KEYS[name])?.trim() || null
export const hasStockKey = (): boolean => !!(keyOf('pexels') || keyOf('pixabay'))

const MAX_SCENES = 12
const CLIPS_PER_SCENE = 2
const PHOTOS_PER_SCENE = 1
const MAX_BYTES = 40 * 1024 * 1024

/** English search terms per scene (stock libraries find far more with them). */
async function searchTerms(script: Script, signal?: AbortSignal): Promise<string[][]> {
  const scenes = script.scenes.slice(0, MAX_SCENES).map((s) => `${s.number}. Bild: ${s.picture} | Text: ${s.narration.replace(/\[[^\]]*\]/g, '')}`).join('\n')
  const answer = await complete({
    system: 'Du findest Suchbegriffe für Stock-Videos. Antworte nur mit JSON.',
    prompt: 'Gib für jede Szene zwei kurze englische Suchbegriffe (je ein bis drei Wörter) für Stock-Videos auf Pexels und Pixabay: ' +
      'konkrete, filmbare Motive (Dinge, Orte, Handlungen), keine abstrakten Wörter, keine Namen. Antworte genau so: ' +
      '{"scenes": [["term 1", "term 2"], …]} in der Reihenfolge der Szenen.\n\n' + scenes,
    modelID: 'claude-haiku-5-5', prefer: 'abo', maxTokens: 1200, signal
  })
  const start = answer.indexOf('{'), end = answer.lastIndexOf('}')
  try {
    const raw = JSON.parse(answer.slice(start, end + 1)) as { scenes?: unknown }
    return Array.isArray(raw.scenes) ? raw.scenes.map((x) => (Array.isArray(x) ? x.filter((t): t is string => typeof t === 'string').slice(0, 2) : [])) : []
  } catch { return [] }
}

interface Found { url: string; kind: 'clip' | 'foto'; ext: string; source: string; author: string; page: string; id: string }

async function json<T>(url: string, headers: Record<string, string>, signal?: AbortSignal): Promise<T | null> {
  try {
    const res = await fetch(url, { headers, signal })
    return res.ok ? (await res.json()) as T : null
  } catch (e) { if (signal?.aborted) throw e; return null }
}

/** The file closest to the video's width, without going far over it. */
function pick<T extends { width: number; height: number }>(files: T[], portrait: boolean): T | undefined {
  const side = (f: T): number => (portrait ? f.width : f.height)
  const good = files.filter((f) => side(f) >= 600 && side(f) <= 1440 && (portrait ? f.height >= f.width : f.width >= f.height))
  return (good.length ? good : files).sort((a, b) => Math.abs(side(a) - 1080) - Math.abs(side(b) - 1080))[0]
}

async function pexels(term: string, portrait: boolean, signal?: AbortSignal): Promise<Found[]> {
  const key = keyOf('pexels')
  if (!key) return []
  const q = encodeURIComponent(term), o = portrait ? 'portrait' : 'landscape'
  const out: Found[] = []
  const videos = await json<{ videos?: { id: number; url: string; user?: { name?: string }; video_files?: { link: string; width: number; height: number; file_type?: string }[] }[] }>(
    `https://api.pexels.com/videos/search?query=${q}&orientation=${o}&per_page=4`, { Authorization: key }, signal)
  for (const v of videos?.videos ?? []) {
    const f = pick((v.video_files ?? []).filter((x) => x.file_type === 'video/mp4' && x.width && x.height), portrait)
    if (f) out.push({ url: f.link, kind: 'clip', ext: 'mp4', source: 'Pexels', author: v.user?.name ?? '', page: v.url, id: `pexels-${v.id}` })
  }
  const photos = await json<{ photos?: { id: number; url: string; photographer?: string; src?: { large2x?: string } }[] }>(
    `https://api.pexels.com/v1/search?query=${q}&orientation=${o}&per_page=2`, { Authorization: key }, signal)
  for (const p of photos?.photos ?? []) {
    if (p.src?.large2x) out.push({ url: p.src.large2x, kind: 'foto', ext: 'jpg', source: 'Pexels', author: p.photographer ?? '', page: p.url, id: `pexels-${p.id}` })
  }
  return out
}

async function pixabay(term: string, portrait: boolean, signal?: AbortSignal): Promise<Found[]> {
  const key = keyOf('pixabay')
  if (!key) return []
  const q = encodeURIComponent(term)
  const out: Found[] = []
  type Size = { url: string; width: number; height: number }
  const videos = await json<{ hits?: { id: number; pageURL: string; user?: string; videos?: Record<string, Size> }[] }>(
    `https://pixabay.com/api/videos/?key=${encodeURIComponent(key)}&q=${q}&per_page=4&safesearch=true`, {}, signal)
  for (const v of videos?.hits ?? []) {
    const f = pick(Object.values(v.videos ?? {}).filter((x) => x?.url && x.width && x.height), portrait)
    if (f) out.push({ url: f.url, kind: 'clip', ext: 'mp4', source: 'Pixabay', author: v.user ?? '', page: v.pageURL, id: `pixabay-${v.id}` })
  }
  const photos = await json<{ hits?: { id: number; pageURL: string; user?: string; largeImageURL?: string }[] }>(
    `https://pixabay.com/api/?key=${encodeURIComponent(key)}&q=${q}&image_type=photo&orientation=${portrait ? 'vertical' : 'horizontal'}&per_page=3&safesearch=true`, {}, signal)
  for (const p of photos?.hits ?? []) {
    if (p.largeImageURL) out.push({ url: p.largeImageURL, kind: 'foto', ext: 'jpg', source: 'Pixabay', author: p.user ?? '', page: p.pageURL, id: `pixabay-${p.id}` })
  }
  return out
}

async function download(url: string, file: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const res = await fetch(url, { signal })
    const size = Number(res.headers.get('content-length') ?? 0)
    if (!res.ok || !res.body || size > MAX_BYTES) return false
    await pipe(Readable.fromWeb(res.body as never), createWriteStream(file), { signal })
    return true
  } catch (e) {
    rmSync(file, { force: true })
    if (signal?.aborted) throw e
    return false
  }
}

/** Fetches the material for a part into <partDir>/Stock/ and writes Quellen.md. Returns what landed there. */
export async function fetchStock(script: Script, project: TikTokProject, partDir: string, signal?: AbortSignal): Promise<StockItem[]> {
  if (!hasStockKey() || !script.scenes.length) return []
  const portrait = project.format === '9:16'
  const terms = await searchTerms(script, signal)
  const root = join(partDir, STOCK_FOLDER)
  rmSync(root, { recursive: true, force: true })
  const items: StockItem[] = []
  const used = new Set<string>()
  for (let i = 0; i < Math.min(script.scenes.length, MAX_SCENES); i++) {
    const found: Found[] = []
    for (const term of terms[i] ?? []) found.push(...await pexels(term, portrait, signal), ...await pixabay(term, portrait, signal))
    const fresh = found.filter((f) => !used.has(f.id))
    const chosen = [...fresh.filter((f) => f.kind === 'clip').slice(0, CLIPS_PER_SCENE), ...fresh.filter((f) => f.kind === 'foto').slice(0, PHOTOS_PER_SCENE)]
    if (!chosen.length) continue
    const dir = join(root, `Szene ${String(i + 1).padStart(2, '0')}`)
    mkdirSync(dir, { recursive: true })
    let n = 1
    for (const f of chosen) {
      const name = `${f.kind === 'clip' ? 'Clip' : 'Foto'} ${n++}.${f.ext}`
      if (await download(f.url, join(dir, name), signal)) {
        used.add(f.id)
        items.push({ scene: i + 1, kind: f.kind, file: `${STOCK_FOLDER}/Szene ${String(i + 1).padStart(2, '0')}/${name}`, source: f.source, author: f.author, page: f.page })
      }
    }
  }
  if (items.length) {
    const lines = ['# Stock-Material', '', 'Kostenlos nutzbar nach den Lizenzen von Pexels und Pixabay. Nennung ist nicht Pflicht, aber nett.', '']
    for (const it of items) lines.push(`- ${it.file}: ${it.kind === 'clip' ? 'Clip' : 'Foto'} von ${it.author || 'unbekannt'} auf ${it.source} – ${it.page}`)
    writeFileSync(join(root, 'Quellen.md'), lines.join('\n') + '\n')
  } else if (existsSync(root)) rmSync(root, { recursive: true, force: true })
  return items
}
