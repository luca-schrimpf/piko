import { protocol } from 'electron'
import { closeSync, createReadStream, fstatSync, openSync, statSync, type Stats } from 'node:fs'
import { extname } from 'node:path'
import { Readable } from 'node:stream'

// Local files for the window (pictures, GIFs, videos, sounds): "piko-file://local/<path>". The window may come from the
// dev server (http://localhost), where Chromium refuses file:// addresses; this scheme works there and in the built app.
// Videos ask for byte ranges (seeking), so those are answered too.

export const FILE_SCHEME = 'piko-file'

const TYPES: Record<string, string> = {
  '.gif': 'image/gif', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.m4v': 'video/mp4',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.flac': 'audio/flac'
}
const fileType = (path: string): string => TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream'
const revision = (stat: Stats): string => [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('-')

/** Before the app is ready. */
export function registerFileScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: FILE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])
}

/** The address the window loads a local file by. */
export function fileURL(path: string): string {
  const normal = path.replace(/\\/g, '/')
  const url = `${FILE_SCHEME}://local/${encodeURIComponent(normal.startsWith('/') ? normal.slice(1) : normal)}`
  if (!/^(video|audio)\//.test(fileType(path))) return url
  // Feedback renders and new takes replace a file under the same name. Chromium must open the new byte ranges under a new URL.
  try { return `${url}?v=${revision(statSync(path))}` } catch { return url }
}

function pathOf(url: URL): string {
  const raw = decodeURIComponent(url.pathname.replace(/^\//, ''))
  // Windows: "C:/…"; Mac: the leading slash was dropped by fileURL.
  return /^[a-zA-Z]:\//.test(raw) ? raw : '/' + raw
}

/** After the app is ready. */
export function handleFileScheme(): void {
  protocol.handle(FILE_SCHEME, (request) => {
    let fd: number | undefined
    try {
      const url = new URL(request.url)
      const path = pathOf(url)
      fd = openSync(path, 'r')
      const stat = fstatSync(fd)
      if (!stat.isFile()) return new Response(null, { status: 404 })
      const type = fileType(path)
      const size = stat.size
      const headers = new Headers({ 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' })
      if (type.startsWith('video/')) headers.set('Cache-Control', 'no-store')
      const expected = url.searchParams.get('v')
      if (expected !== null && expected !== revision(stat)) {
        return new Response(null, { status: 410, headers: { 'Cache-Control': 'no-store' } })
      }

      const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '')
      let start: number | undefined
      let end: number | undefined
      if (range && (range[1] || range[2])) {
        start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
        end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
        if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
        headers.set('Content-Length', String(end - start + 1))
        headers.set('Content-Range', `bytes ${start}-${end}/${size}`)
      }
      const status = start === undefined ? 200 : 206
      if (request.method === 'HEAD') return new Response(null, { status, headers })
      // The stream reads the same open file we measured, even if the next render renames its output over this path.
      const body = Readable.toWeb(createReadStream(path, { fd, start, end })) as ReadableStream
      fd = undefined
      return new Response(body, { status, headers })
    } catch { return new Response(null, { status: 404 }) }
    finally { if (fd !== undefined) closeSync(fd) }
  })
}
