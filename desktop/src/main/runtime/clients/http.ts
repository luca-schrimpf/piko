import { readFileSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import { APIError, Cancelled } from '../types'

/** Media type and base64 data of an attached picture (ImageAttachments.encoded). Over 5 MB: skipped. */
export function encodedImage(path: string): { mediaType: string; base64: string } | null {
  try {
    if (statSync(path).size > 5_000_000) return null
    const ext = extname(path).slice(1).toLowerCase()
    const mediaType = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : 'image/png'
    return { mediaType, base64: readFileSync(path).toString('base64') }
  } catch { return null }
}

const sleep = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new Cancelled()) }, { once: true })
})

/**
 * POSTs JSON and returns the streaming response; retries overload and rate-limit answers twice with backoff.
 * `errorOf` turns a failed answer (status, parsed body) into the message for the user; `retryable` may veto retries.
 */
export async function openStream(url: string, headers: Record<string, string>, body: unknown, opts: {
  signal?: AbortSignal; retryOn: number[]; company: string
  errorOf: (status: number, json: Record<string, unknown> | null) => string
  retryable?: (status: number, json: Record<string, unknown> | null) => boolean
}): Promise<Response> {
  let attempt = 0
  for (;;) {
    let res: Response
    try {
      res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: opts.signal })
    } catch (e) {
      if (opts.signal?.aborted) throw new Cancelled()
      throw new APIError(`Keine Verbindung zu ${opts.company}: ${(e as Error).message}`)
    }
    if (res.status === 200) return res
    const text = await res.text().catch(() => '')
    let json: Record<string, unknown> | null = null
    try { json = JSON.parse(text) as Record<string, unknown> } catch { /* not JSON */ }
    if (opts.retryOn.includes(res.status) && attempt < 2 && (opts.retryable?.(res.status, json) ?? true)) {
      attempt++
      const after = Number(res.headers.get('retry-after'))
      await sleep(Math.min(Number.isFinite(after) && after > 0 ? after : 2 ** attempt, 20) * 1000, opts.signal)
      continue
    }
    throw new APIError(opts.errorOf(res.status, json), res.status)
  }
}

/** Yields the `data:` payloads of a server-sent-events body. */
export async function* sseData(res: Response, signal?: AbortSignal): AsyncGenerator<string> {
  if (!res.body) return
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for (;;) {
      if (signal?.aborted) throw new Cancelled()
      let chunk: Awaited<ReturnType<typeof reader.read>>
      try { chunk = await reader.read() } catch (e) {
        if (signal?.aborted) throw new Cancelled()
        throw e
      }
      if (chunk.done) break
      buffer += decoder.decode(chunk.value, { stream: true })
      let nl: number
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, '')
        buffer = buffer.slice(nl + 1)
        if (line.startsWith('data:')) yield line.slice(5).trim()
      }
    }
    if (buffer.startsWith('data:')) yield buffer.slice(5).trim()
  } finally {
    try { reader.releaseLock() } catch { /* done */ }
  }
}
