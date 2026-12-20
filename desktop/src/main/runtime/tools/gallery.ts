import { existsSync, statSync } from 'node:fs'
import { extname, isAbsolute, join, resolve } from 'node:path'
import type { ToolContext, ToolSpec } from '../../tools/registry'
import { home } from '../../platform'
import { workspaceOf } from '../../library/workspace'
import { ToolError } from '../types'

// show_images (GalleryTools.swift) and show_cards (CardTools.swift): results shown in the chat.

/** Extra row access the runtime gives every tool (beyond ToolContext): pictures/audio under the row, its cost. */
export interface RowContext extends ToolContext {
  attach(paths: string[]): void
  setDetail(detail: string): void
  addCost(usd: number): void
  /** Text of the tool row (append " – abgelehnt" etc.). */
  setRowText(text: string): void
  setIcon(icon: string): void
}
export const rowOf = (ctx: ToolContext): RowContext | null => ('attach' in ctx ? (ctx as RowContext) : null)

const imageExt = new Set(['png', 'jpg', 'jpeg', 'gif', 'heic', 'heif', 'webp', 'svg', 'tif', 'tiff', 'bmp', 'pdf'])
const videoExt = new Set(['mp4', 'mov', 'm4v', 'webm'])
const audioExt = new Set(['mp3', 'm4a', 'wav', 'aac', 'ogg', 'flac', 'caf'])
const ext = (p: string): string => extname(p).slice(1).toLowerCase()
export const isVideo = (p: string): boolean => videoExt.has(ext(p))
export const isAudio = (p: string): boolean => audioExt.has(ext(p))
export const isImage = (p: string): boolean => imageExt.has(ext(p))

/** A file the model named: absolute or ~, else in a coding agent's project, else in the agent's folder. */
export function locate(path: string, agent: import('@shared/models').Agent): string | null {
  const p = path.trim()
  if (!p) return null
  const candidates: string[] = []
  if (isAbsolute(p) || p.startsWith('~')) candidates.push(p.startsWith('~') ? join(home, p.slice(1)) : p)
  else {
    if (agent.projectPath) candidates.push(resolve(agent.projectPath, p))
    try { candidates.push(workspaceOf(agent).resolve(p)) } catch { /* outside */ }
  }
  return candidates.find((c) => { try { return existsSync(c) && statSync(c).isFile() } catch { return false } }) ?? null
}

export const galleryHint = 'Hast du Bilder oder Videos erstellt oder gefunden (Entwürfe, Logo-Konzepte, Diagramme, Screenshots, Clips), zeig sie dem Nutzer mit show_images direkt im Chat – mit kurzer Bildunterschrift je Bild –, statt nur die Dateinamen zu nennen.'

export const galleryTools: ToolSpec[] = [{
  name: 'show_images', group: 'gallery',
  description: 'Zeigt dem Nutzer Bilder und Videos direkt im Chat als Galerie (anklickbar und groß ansehbar, Videos zum Abspielen, bei mehreren zum Durchblättern; Audiodateien als Sprachnachricht zum Abspielen). Nutze das immer, wenn du Bilder oder Videos erstellt oder gefunden hast – z. B. Entwürfe, Logo-Konzepte, Diagramme, Screenshots, generierte Clips –, statt nur die Dateinamen zu nennen. Erlaubt: PNG, JPG, GIF, HEIC, WebP, SVG, TIFF, PDF, MP4, MOV, M4V, MP3, M4A, WAV; höchstens 12.',
  properties: {
    paths: { type: 'array', items: { type: 'string' }, description: 'Pfade der Bilder oder Videos: relativ zu deinem Ordner (z. B. "Logo/konzept-a.svg", "Ergebnisse/clip.mp4") oder absolut' },
    captions: { type: 'array', items: { type: 'string' }, description: 'Kurze Bildunterschrift je Bild, in derselben Reihenfolge (z. B. "A – Der Punkt"); leere Liste, wenn keine' }
  },
  summary(a) {
    const paths = (Array.isArray(a.paths) ? a.paths : []).filter((x): x is string => typeof x === 'string')
    const n = paths.length
    if (n > 0 && paths.every(isVideo)) return { icon: 'square-play', text: n === 1 ? 'Zeigt ein Video' : `Zeigt ${n} Videos` }
    return { icon: 'images', text: n === 1 ? 'Zeigt ein Bild' : `Zeigt ${n} Bilder` }
  },
  async run(a, ctx) {
    const paths = (Array.isArray(a.paths) ? a.paths : []).filter((x): x is string => typeof x === 'string').map((s) => s.trim()).filter(Boolean)
    if (!paths.length) throw new ToolError('Gib mindestens einen Bildpfad an.')
    if (paths.length > 12) throw new ToolError('Höchstens 12 Bilder auf einmal.')
    const files: string[] = []
    for (const p of paths) {
      const f = locate(p, ctx.agent)
      if (!f) throw new ToolError(`Das Bild „${p}“ gibt es nicht. Speichere es zuerst oder prüfe den Pfad.`)
      if (!isImage(f) && !isVideo(f) && !isAudio(f)) throw new ToolError(`„${p}“ ist kein Bild oder Video (erlaubt: PNG, JPG, GIF, HEIC, WebP, SVG, TIFF, PDF, MP4, MOV, M4V).`)
      files.push(f)
    }
    const captions = (Array.isArray(a.captions) ? a.captions : []).map((c) => String(c ?? '').replace(/\n/g, ' ')).slice(0, files.length)
    const row = rowOf(ctx)
    row?.attach(files)
    row?.setDetail(captions.join('\n'))
    return `Der Nutzer sieht jetzt ${files.length} Bild(er)/Video(s) als Galerie im Chat und kann sie anklicken. Nenne die Dateinamen nicht noch einmal einzeln.`
  }
}]

/** Tool rows keep the cards in `detail`, behind this marker. Same format as the Swift app. */
export const cardsMarker = 'piko-cards:'

export const cardTools: ToolSpec[] = [{
  name: 'show_cards', group: 'cards',
  description: 'Zeigt dem Nutzer Suchergebnisse eines Dienstes (z. B. Craftwork-Icons, Komponenten, Vorlagen, Schriften, Mockups) als Karten im Chat: Vorschaubild oben, darunter Titel, kurzer Text, ob es kostenlos ist, und ein Link. Nutze das immer, wenn du mehrere Ergebnisse zum Aussuchen zeigst, statt einer Textliste. Übernimm Vorschau-Adressen und Links genau so, wie der Dienst sie liefert; erfinde keine Adressen und verbrauche kein Kontingent nur für eine Vorschau. Höchstens 24 Karten.',
  properties: {
    style: { type: 'string', enum: ['icons', 'wide'], description: '"icons" für Icons und kleine Symbole (quadratische Kacheln), "wide" für Komponenten, Vorlagen, Mockups, Schriften und alles mit breiter Vorschau' },
    monochrome: { type: 'boolean', description: 'true bei einfarbigen Icons (outline, solid, line …), damit sie im dunklen Chat in Textfarbe erscheinen; false bei farbigen Bildern' },
    items: {
      type: 'array', description: 'Die Ergebnisse in der Reihenfolge, in der du sie empfiehlst',
      items: {
        type: 'object', additionalProperties: false, required: ['title', 'subtitle', 'image_url', 'svg', 'price', 'link'],
        properties: {
          title: { type: 'string', description: 'Kurzer Name des Ergebnisses, ohne Kategorie oder Stil (z. B. "Rocket")' },
          subtitle: { type: 'string', description: 'Eine kurze Zeile: Stil, Kategorie, Paket oder wofür es passt (z. B. "Interface · Solid"), ohne Preis – der steht in price; sonst ""' },
          image_url: { type: 'string', description: 'https-Adresse des Vorschaubilds (Poster, Cover, Preview; PNG, JPG, WebP, GIF, SVG, MP4); sonst ""' },
          svg: { type: 'string', description: 'SVG-Code, falls der Dienst das Bild direkt liefert (z. B. bei Icons); sonst ""' },
          price: { type: 'string', enum: ['free', 'premium', ''], description: '"free" wenn kostenlos, "premium" wenn es Kontingent oder Geld kostet, "" wenn unbekannt' },
          link: { type: 'string', description: 'https-Link zur Seite des Ergebnisses beim Dienst; sonst ""' }
        }
      }
    }
  },
  summary(a) { const n = Array.isArray(a.items) ? a.items.length : 0; return { icon: 'layout-grid', text: n === 1 ? 'Zeigt ein Ergebnis' : `Zeigt ${n} Ergebnisse` } },
  async run(a, ctx) {
    const web = (s: string): string => (/^https?:\/\//.test(s) ? s : '')
    const items = (Array.isArray(a.items) ? a.items : []).map((raw) => {
      const it = (raw ?? {}) as Record<string, unknown>
      const t = (k: string): string => String(it[k] ?? '').trim()
      const svg = t('svg')
      return { title: t('title'), subtitle: t('subtitle'), image: web(t('image_url')), svg: svg.length <= 60_000 && svg.includes('<svg') ? svg : '',
        price: ['free', 'premium'].includes(t('price')) ? t('price') : '', link: web(t('link')) }
    }).filter((c) => c.title)
    if (!items.length) throw new ToolError('Gib mindestens eine Karte mit Titel an.')
    if (items.length > 24) throw new ToolError('Höchstens 24 Karten auf einmal.')
    const style = a.style === 'icons' ? 'icons' : 'wide'
    const monochrome = typeof a.monochrome === 'boolean' ? a.monochrome : style === 'icons'
    rowOf(ctx)?.setDetail(cardsMarker + JSON.stringify({ style, monochrome, items }))
    return `Der Nutzer sieht jetzt ${items.length} Karte(n) mit Vorschau, Preis und Link im Chat. Zähl sie nicht noch einmal als Liste auf; schreib höchstens ein, zwei Sätze dazu, z. B. deine Empfehlung.`
  }
}]
