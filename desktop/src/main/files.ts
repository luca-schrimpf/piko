import { protocol } from 'electron'
import { createReadStream, statSync } from 'node:fs'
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

/** Before the app is ready. */
export function registerFileScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: FILE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])
}

/** The address the window loads a local file by. */
export function fileURL(path: string): string {
  const normal = path.replace(/\\/g, '/')
  return `${FILE_SCHEME}://local/${encodeURIComponent(normal.startsWith('/') ? normal.slice(1) : normal)}`
}

function pathOf(url: string): string {
  const raw = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''))
  // Windows: "C:/…"; Mac: the leading slash was dropped by fileURL.
  return /^[a-zA-Z]:\//.test(raw) ? raw : '/' + raw
}

/** After the app is ready. */
export function handleFileScheme(): void {
  protocol.handle(FILE_SCHEME, (request) => {
    let path: string
    let size: number
    try {
      path = pathOf(request.url)
      const s = statSync(path)
      if (!s.isFile()) return new Response(null, { status: 404 })
      size = s.size
    } catch { return new Response(null, { status: 404 }) }
    const type = TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream'
    const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') ?? '')
    if (range && size > 0) {
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
      if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
      const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream
      return new Response(body, { status: 206, headers: {
        'Content-Type': type, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes'
      } })
    }
    const body = Readable.toWeb(createReadStream(path)) as ReadableStream
    return new Response(body, { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' } })
  })
}
