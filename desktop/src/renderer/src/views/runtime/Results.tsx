import { VoiceNoteCard } from '../voice/VoiceNoteCard'
import { useEffect, useState } from 'react'
import { invoke } from '@/lib/api'
import { Icon } from '@/components/Icon'
import type { StudioPrefill } from '../video/VideoStudioPanel'
import { Button, Modal } from '@/components/ui'

// What tool rows show under them: result cards (show_cards), pictures and videos (show_images), voice notes (ResultCardGrid / ImageGallery / VoiceNoteCard).

export const cardsMarker = 'piko-cards:'

interface ResultItem { title: string; subtitle: string; image: string; svg: string; price: string; link: string }
interface ResultCards { style: 'icons' | 'wide'; monochrome: boolean; items: ResultItem[] }

export function resultCardsFrom(detail: string): ResultCards | null {
  if (!detail.startsWith(cardsMarker)) return null
  try { return JSON.parse(detail.slice(cardsMarker.length)) as ResultCards } catch { return null }
}

const ext = (p: string): string => p.split('.').pop()?.toLowerCase() ?? ''
export const isVideo = (p: string): boolean => ['mp4', 'mov', 'm4v', 'webm'].includes(ext(p))
export const isAudio = (p: string): boolean => ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'aiff', 'aif', 'opus'].includes(ext(p))
const fileName = (p: string): string => p.split(/[\\/]/).pop() ?? p

export function useFileURL(path: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => { setUrl(null); if (path) void invoke('app.fileURL', path).then(setUrl) }, [path])
  return url
}

export function ResultCardGrid({ cards }: { cards: ResultCards }): React.JSX.Element {
  const icons = cards.style === 'icons'
  return (
    <div className="result-grid" style={{ gridTemplateColumns: icons ? 'repeat(auto-fill, minmax(112px, 1fr))' : 'repeat(auto-fill, minmax(220px, 1fr))' }}>
      {cards.items.map((it, i) => {
        const badge = it.price === 'free' ? 'Kostenlos' : it.price === 'premium' ? 'Premium' : null
        return (
          <button key={i} className="result-card" style={{ padding: 0, cursor: it.link ? 'pointer' : 'default', font: 'inherit', color: 'inherit' }}
            onClick={() => { if (it.link) void invoke('app.openExternal', it.link) }} title={it.link || it.title}>
            <div style={{ aspectRatio: icons ? '1.25' : '16 / 10', background: 'var(--raised)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
              {it.svg
                ? <img alt="" src={`data:image/svg+xml;utf8,${encodeURIComponent(it.svg)}`} style={{ width: icons ? '45%' : '60%', height: icons ? '45%' : '60%', objectFit: 'contain', filter: cards.monochrome ? 'invert(0.93)' : undefined }} />
                : it.image
                  ? (isVideo(it.image) ? <video src={it.image} muted autoPlay loop playsInline style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    : <img alt="" src={it.image} style={{ width: icons ? '50%' : '100%', height: icons ? '50%' : '100%', objectFit: icons ? 'contain' : 'cover', filter: cards.monochrome ? 'invert(0.93)' : undefined }} />)
                  : <Icon name="image" size={20} color="var(--muted)" />}
            </div>
            <div style={{ padding: icons ? '6px 8px' : '8px 10px', display: 'flex', flexDirection: 'column', gap: 2 }}>
              <div className="ellipsis" style={{ fontSize: 13, fontWeight: 500 }}>{it.title}</div>
              {!icons && it.subtitle && <div className="muted ellipsis" style={{ fontSize: 12 }}>{it.subtitle}</div>}
              {badge && <div style={{ fontSize: 11, color: it.price === 'free' ? 'var(--ready)' : 'var(--accent)' }}>{badge}</div>}
            </div>
          </button>
        )
      })}
    </div>
  )
}

function GalleryItem({ path, caption, single, onOpen, onVideo }: { path: string; caption: string; single: boolean; onOpen: () => void; onVideo?: (value: StudioPrefill) => void }): React.JSX.Element {
  const url = useFileURL(path)
  return (
    <figure>
      {url && (isVideo(path)
        ? <video src={url} controls playsInline style={{ maxHeight: single ? 420 : 220, objectFit: 'contain' }} />
        : <img src={url} alt={caption} onClick={onOpen} style={{ maxHeight: single ? 420 : 220, objectFit: single ? 'contain' : 'cover', cursor: 'zoom-in', aspectRatio: single ? undefined : '1' }} />)}
      {caption && <figcaption>{caption}</figcaption>}
      {onVideo && /\.(mp4|mov|m4v)$/i.test(path) && <div className="row studio-wrap" style={{ padding: 6 }}>
        <Button small kind="ghost" onClick={() => onVideo({ path, mode: 'reference' })}>Als Referenz</Button>
        <Button small kind="ghost" onClick={() => onVideo({ path, mode: 'extend' })}>Verlängern</Button>
      </div>}
    </figure>
  )
}

function Lightbox({ path, onClose }: { path: string; onClose: () => void }): React.JSX.Element {
  const url = useFileURL(path)
  return (
    <Modal onClose={onClose} width={Math.min(innerWidth - 80, 1100)}>
      <div className="col" style={{ gap: 10 }}>
        {url && <img src={url} alt="" style={{ maxWidth: '100%', maxHeight: '75vh', objectFit: 'contain', borderRadius: 8 }} />}
        <div className="row" style={{ gap: 8 }}>
          <span className="muted ellipsis grow" style={{ fontSize: 12 }}>{fileName(path)}</span>
          <button className="btn small" onClick={() => void invoke('app.openPath', path)}>Öffnen</button>
          <button className="btn small" onClick={() => void invoke('app.revealPath', path)}>Im Ordner zeigen</button>
        </div>
      </div>
    </Modal>
  )
}

export function ImageGallery({ paths, captions, onVideo }: { paths: string[]; captions: string[]; onVideo?: (value: StudioPrefill) => void }): React.JSX.Element {
  const [opened, setOpened] = useState<string | null>(null)
  const single = paths.length === 1
  return (
    <>
      <div className="gallery" style={{ gridTemplateColumns: single ? 'minmax(0, 520px)' : 'repeat(auto-fill, minmax(160px, 1fr))' }}>
        {paths.map((p, i) => <GalleryItem key={p + i} path={p} caption={captions[i] ?? ''} single={single} onOpen={() => setOpened(p)} onVideo={onVideo} />)}
      </div>
      {opened && <Lightbox path={opened} onClose={() => setOpened(null)} />}
    </>
  )
}

export function VoiceNoteList({ paths }: { paths: string[] }): React.JSX.Element {
  return <div className="col" style={{ gap: 6 }}>{paths.map((p) => <VoiceNoteCard key={p} path={p} />)}</div>
}

export function ImageThumb({ path, width, height, fit = false, onClick, title }: { path: string; width: number; height: number; fit?: boolean; onClick?: () => void; title?: string }): React.JSX.Element {
  const url = useFileURL(path)
  return (
    <div onClick={onClick} title={title} style={{ width, height, borderRadius: 10, overflow: 'hidden', background: 'var(--card)', border: '1px solid var(--hairline)', flex: 'none', cursor: onClick ? 'pointer' : undefined }}>
      {url && <img src={url} alt="" style={{ width: '100%', height: '100%', objectFit: fit ? 'contain' : 'cover', display: 'block' }} />}
    </div>
  )
}
