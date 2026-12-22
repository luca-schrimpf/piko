import { useRef, useState } from 'react'
import { FIGURE_IMAGE_LIMIT } from '@shared/api/shorts'
import { invoke } from '@/lib/api'
import { Icon } from '@/components/Icon'
import { errorText } from '../library/common'
import { ReferenceTile } from '../video/TikTokSetup'
import { Labelled, Problem } from './bits'
import { inRoot } from './state'

export const absolute = (path: string): boolean => /^([a-z]:)?[\\/]/i.test(path)

/** Reference pictures of a figure or a style: pick or drop. New ones stay where they are until the profile is saved. */
export function References({ label, hint, images, root = '', title = 'Bilder der Figur wählen', limit = FIGURE_IMAGE_LIMIT, onChange }: { label: string; hint: string; images: string[]; root?: string; title?: string; limit?: number; onChange: (images: string[]) => void }): React.JSX.Element {
  const [dropping, setDropping] = useState(false)
  const [problem, setProblem] = useState('')
  // Reading a picture can take a moment; what was typed meanwhile must stay.
  const latest = useRef({ images, onChange })
  latest.current = { images, onChange }
  const add = async (paths: string[]): Promise<void> => {
    setProblem('')
    for (const path of paths) {
      try {
        const file = await invoke('shorts.figure.picture', path)
        const now = latest.current
        if (now.images.includes(file)) continue
        if (now.images.length >= limit) { setProblem(`Höchstens ${limit} Bilder`); return }
        now.images = [...now.images, file]
        now.onChange(now.images)
      } catch (e) { setProblem(errorText(e)) }
    }
  }
  const pick = async (): Promise<void> =>
    add(await invoke('app.pickFiles', { title, multiple: true, extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'heic'] }))

  return <Labelled label={images.length ? `${label} · ${images.length} von ${limit}` : label} hint={hint}>
    <div className="tiktok-references shorts-references">
      {images.map((i) => <ReferenceTile key={i} path={absolute(i) ? i : inRoot(root, i)} remove={() => onChange(images.filter((x) => x !== i))} />)}
      {images.length < limit && <button type="button" className={`tiktok-addtile ${dropping ? 'on' : ''}`} onClick={() => void pick()}
        onDragOver={(e) => { e.preventDefault(); setDropping(true) }} onDragLeave={() => setDropping(false)}
        onDrop={(e) => { e.preventDefault(); setDropping(false); void add([...e.dataTransfer.files].map((f) => window.piko.pathForFile(f)).filter(Boolean)) }}>
        <Icon name="image-plus" size={20} />
        <span style={{ fontSize: 12, fontWeight: 500 }}>Bilder hinzufügen</span>
        <span className="muted" style={{ fontSize: 11 }}>oder hierher ziehen</span>
      </button>}
    </div>
    <Problem>{problem}</Problem>
  </Labelled>
}
