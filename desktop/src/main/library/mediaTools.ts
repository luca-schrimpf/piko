import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeWebStream } from 'node:stream/web'
import { basename, extname, isAbsolute, join } from 'node:path'
import type { Agent } from '@shared/models'
import { home } from '../platform'
import type { ToolContext, ToolSpec } from '../tools/registry'
import { workspaceOf } from './workspace'

// Files to and from an outside connection (Piko/Services/MediaTools.swift). The connection's own tools only hand out
// addresses: upload_file sends one of the agent's files to an upload address it got (e.g. from media_upload),
// download_file saves a finished result into the agent's "Ergebnisse" folder.

const RESULTS = 'Ergebnisse'
const MAX_UPLOAD = 2_000_000_000
const MAX_DOWNLOAD = 4_000_000_000

const MIME: Record<string, string> = {
  mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm', mkv: 'video/x-matroska',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aac: 'audio/aac', ogg: 'audio/ogg',
  pdf: 'application/pdf', json: 'application/json', txt: 'text/plain', md: 'text/markdown', zip: 'application/zip',
  fbx: 'application/octet-stream', obj: 'text/plain', glb: 'model/gltf-binary'
}
const EXT_FOR = Object.fromEntries(Object.entries(MIME).reverse().map(([e, m]) => [m, e]))

const sizeText = (n: number): string =>
  n >= 1e9 ? `${(n / 1e9).toFixed(1).replace('.', ',')} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} MB`
    : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} Byte`

const hostOf = (u: unknown): string => { try { return new URL(String(u ?? '')).hostname } catch { return '' } }

/** A file the agent names: absolute or ~, else in its project (coding agents) or its workspace (GalleryTools.locate). */
function locate(path: string, agent: Agent, workspace?: string): string | null {
  const p = path.trim()
  if (!p) return null
  const candidates: string[] = []
  if (isAbsolute(p)) candidates.push(p)
  else if (p.startsWith('~')) candidates.push(join(home, p.slice(1)))
  else {
    if (agent.projectPath) candidates.push(join(agent.projectPath, p))
    try { candidates.push(workspaceOf(agent).resolve(p)) } catch { if (workspace) candidates.push(join(workspace, p)) }
  }
  return candidates.find((c) => { try { return statSync(c).isFile() } catch { return false } }) ?? null
}

export const mediaTools: ToolSpec[] = [
  {
    name: 'upload_file',
    group: 'connections',
    alwaysFlag: 'allowUploads',
    description: 'Lädt eine Datei des Nutzers (z. B. ein Referenzvideo oder Gesichtsbild aus „Wissen/“) an eine Upload-Adresse hoch, die dir ein Verbindungs-Werkzeug gegeben hat (z. B. die URL aus media_upload von Higgsfield) – per HTTP PUT mit den Datei-Bytes. Danach bestätigst du den Upload beim Dienst (z. B. media_confirm). Der Nutzer muss das meist erst erlauben.',
    properties: {
      path: { type: 'string', description: 'Pfad der Datei: relativ zu deinem Ordner (z. B. "Wissen/clip.mp4") oder absolut' },
      upload_url: { type: 'string', description: 'Die https-Upload-Adresse genau so, wie der Dienst sie geliefert hat' },
      content_type: { type: 'string', description: 'MIME-Typ, den der Dienst verlangt (z. B. "video/mp4"), oder "" – dann nach der Dateiendung' },
      headers: { type: 'object', description: 'Zusätzliche HTTP-Header, die der Dienst für den Upload verlangt, sonst {}', additionalProperties: { type: 'string' } }
    },
    summary(args) {
      const file = basename(String(args.path ?? ''))
      const host = hostOf(args.upload_url)
      return { icon: 'file-up', text: `Lädt „${file}“ hoch${host ? ` (${host})` : ''}` }
    },
    approval(args, agent) {
      if (agent.allowUploads) return null
      const path = String(args.path ?? '')
      const file = locate(path, agent)
      const size = file ? sizeText(statSync(file).size) : '?'
      return {
        title: `${agent.name} möchte eine Datei hochladen`,
        detail: `„${basename(path)}“ (${size}) geht an ${hostOf(args.upload_url) || '?'}.`,
        preview: file ?? path
      }
    },
    async run(args, ctx: ToolContext) {
      const path = String(args.path ?? '').trim()
      const file = locate(path, ctx.agent, ctx.workspace)
      if (!file) throw new Error(`Die Datei „${path}“ gibt es nicht. Prüfe den Pfad (z. B. mit list_files).`)
      let target: URL
      try { target = new URL(String(args.upload_url ?? '').trim()) } catch { throw new Error('upload_url muss eine https-Adresse sein.') }
      if (target.protocol !== 'https:' || !target.hostname) throw new Error('upload_url muss eine https-Adresse sein.')
      const size = statSync(file).size
      if (size <= 0) throw new Error('Die Datei ist leer.')
      if (size > MAX_UPLOAD) throw new Error('Die Datei ist größer als 2 GB.')
      const given = String(args.content_type ?? '').trim()
      const type = given || MIME[extname(file).slice(1).toLowerCase()] || 'application/octet-stream'
      const headers: Record<string, string> = { 'Content-Type': type, 'Content-Length': String(size) }
      const extra = args.headers && typeof args.headers === 'object' ? args.headers as Record<string, unknown> : {}
      for (const [k, v] of Object.entries(extra)) if (typeof v === 'string') headers[k] = v
      ctx.progress(`${basename(file)} · ${sizeText(size)} → ${target.hostname}`)
      const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(900_000)])
      const res = await fetch(target, {
        method: 'PUT', headers, signal, duplex: 'half',
        body: Readable.toWeb(createReadStream(file)) as unknown as ReadableStream
      } as RequestInit & { duplex: 'half' })
      if (res.status < 200 || res.status >= 300) {
        const text = (await res.text().catch(() => '')).slice(0, 600)
        throw new Error(`Der Upload wurde abgelehnt (HTTP ${res.status}). ${text}`)
      }
      return `Hochgeladen: ${basename(file)} (${sizeText(size)}, ${type}). Bestätige den Upload jetzt beim Dienst (z. B. media_confirm).`
    }
  },
  {
    name: 'download_file',
    group: 'connections',
    description: 'Lädt ein fertiges Ergebnis (Video, Bild, Audio) von einer https-Adresse in deinen Ordner unter „Ergebnisse/“, z. B. die Video-URL aus jobs_wait. Gibt den Pfad zurück; Videos und Bilder zeigst du danach mit show_images im Chat.',
    properties: {
      url: { type: 'string', description: 'https-Adresse der Datei' },
      file_name: { type: 'string', description: 'Dateiname mit Endung (z. B. "tanz-gesichtertausch.mp4"), oder "" für den Namen aus der Adresse' }
    },
    summary(args) {
      let name = String(args.file_name ?? '').trim()
      if (!name) { try { name = basename(new URL(String(args.url ?? '')).pathname) } catch { name = '' } }
      return { icon: 'file-down', text: `Lädt „${name}“ herunter` }
    },
    async run(args, ctx) {
      let source: URL
      try { source = new URL(String(args.url ?? '').trim()) } catch { throw new Error('url muss eine https-Adresse sein.') }
      if (source.protocol !== 'https:' || !source.hostname) throw new Error('url muss eine https-Adresse sein.')
      const res = await fetch(source, { signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(900_000)]) })
      if (res.status < 200 || res.status >= 300) throw new Error(`Herunterladen nicht geklappt (HTTP ${res.status}).`)
      const length = Number(res.headers.get('content-length') ?? 0)
      if (length > MAX_DOWNLOAD) throw new Error('Die Datei ist zu groß.')
      // A clean file name: given, from the address, or "Ergebnis"; the extension from the server's type if missing.
      let name = String(args.file_name ?? '').trim() || decodeURIComponent(basename(source.pathname))
      name = basename(name.replace(/\\/g, '/')).replace(/[:*?"<>|]/g, '-')
      if (!name || name === '/') name = 'Ergebnis'
      if (!extname(name)) {
        const ext = EXT_FOR[(res.headers.get('content-type') ?? '').split(';')[0].trim()]
        if (ext) name += '.' + ext
      }
      const folder = join(ctx.workspace, RESULTS)
      mkdirSync(folder, { recursive: true })
      const ext = extname(name), base = name.slice(0, name.length - ext.length)
      let target = join(folder, name), n = 2
      while (existsSync(target)) target = join(folder, `${base} ${n++}${ext}`)
      if (!res.body) throw new Error('Herunterladen nicht geklappt (leere Antwort).')
      await pipeline(Readable.fromWeb(res.body as unknown as NodeWebStream), createWriteStream(target))
      return `Gespeichert als „${RESULTS}/${basename(target)}“ (${sizeText(statSync(target).size)}). Zeig es dem Nutzer jetzt mit show_images.`
    }
  }
]
