import type { ReactNode } from 'react'
import type { ProfileEntry } from '@shared/api/shorts'
import { Icon } from '@/components/Icon'
import { useFileURL } from '../video/bits'
import { inRoot } from './state'

export function Picture({ path, className, alt = '' }: { path: string; className: string; alt?: string }): React.JSX.Element {
  const url = useFileURL(path || null)
  return <span className={className}>{url && <img src={url} alt={alt} draggable={false} />}</span>
}

/** The channel's picture as a circle; until there is one, its first letter. */
export function Avatar({ entry, size }: { entry: ProfileEntry; size: number }): React.JSX.Element {
  const { profile, root } = entry
  return <span className="shorts-avatar" style={{ width: size, height: size, fontSize: size * 0.4 }}>
    {profile.avatar ? <Picture className="shorts-fill" path={inRoot(root, profile.avatar)} alt={`Avatar von ${profile.name}`} /> : <span className="display">{profile.name.charAt(0).toUpperCase()}</span>}
  </span>
}

export function Problem({ children }: { children: ReactNode }): React.JSX.Element | null {
  return children ? <p className="shorts-problem" role="alert">{children}</p> : null
}

/** Several of a few options on or off. */
export function Checks<T extends string>({ value, options, onChange, label }: { value: T[]; options: { id: T; label: string }[]; onChange: (v: T[]) => void; label: string }): React.JSX.Element {
  return <div className="row" role="group" aria-label={label}>
    {options.map((o) => {
      const on = value.includes(o.id)
      return <button key={o.id} type="button" className={`shorts-check ${on ? 'on' : ''}`} aria-pressed={on}
        onClick={() => onChange(options.map((x) => x.id).filter((id) => (id === o.id ? !on : value.includes(id))))}>
        <Icon name={on ? 'check' : 'plus'} size={14} />{o.label}
      </button>
    })}
  </div>
}

export function Labelled({ label, hint, children }: { label: string; hint?: string; children: ReactNode }): React.JSX.Element {
  return <div className="col" style={{ gap: 4 }}><span className="label" style={{ margin: 0 }}>{label}</span>{children}{hint && <span className="muted" style={{ fontSize: 12 }}>{hint}</span>}</div>
}
