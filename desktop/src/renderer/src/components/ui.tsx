import { useEffect, useId, type ReactNode } from 'react'
import { Icon } from './Icon'

// Shared building blocks (lead). Modules build their own components in their folders and may use these.

type BtnKind = 'default' | 'primary' | 'accent' | 'ghost' | 'danger'
export function Button({ kind = 'default', small, icon, children, className = '', ...rest }:
  { kind?: BtnKind; small?: boolean; icon?: string; children?: ReactNode } & React.ComponentPropsWithRef<'button'>): React.JSX.Element {
  const cls = ['btn', kind !== 'default' ? kind : '', small ? 'small' : '', icon && !children ? 'icon' : '', className].filter(Boolean).join(' ')
  return <button className={cls} {...rest}>{icon && <Icon name={icon} size={small ? 13 : 15} className={icon.startsWith('loader') ? 'spin' : undefined} />}{children}</button>
}

/** A turning ring: something is being worked on. */
export const Spinner = ({ size = 16 }: { size?: number }): React.JSX.Element => <span className="spinner" style={{ width: size, height: size }} aria-hidden="true" />

/** The ring with a line that says what Piko is doing; screen readers hear the line once. */
export function Working({ children, detail, card }: { children: ReactNode; detail?: ReactNode; card?: boolean }): React.JSX.Element {
  return <div className={`working ${card ? 'card' : ''}`}><Spinner size={card ? 22 : 16} />
    <div className="col grow" style={{ gap: 2 }}><span role="status">{children}</span>{detail && <span className="muted figure">{detail}</span>}</div></div>
}

export function Toggle({ on, onChange, disabled, labelledBy, describedBy }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; labelledBy?: string; describedBy?: string }): React.JSX.Element {
  return <button role="switch" aria-checked={on} aria-labelledby={labelledBy} aria-describedby={describedBy} disabled={disabled} className={`toggle ${on ? 'on' : ''}`} onClick={() => onChange(!on)} style={{ padding: 0 }} />
}

/** A labelled toggle row with an optional explanation underneath. */
export function ToggleRow({ title, detail, on, onChange, disabled }: { title: string; detail?: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }): React.JSX.Element {
  const id = useId()
  return (
    <div className="row" style={{ alignItems: 'flex-start', padding: '6px 0' }}>
      <div className="grow"><div id={id}>{title}</div>{detail && <div id={id + "-detail"} className="muted" style={{ fontSize: 12 }}>{detail}</div>}</div>
      <Toggle on={on} onChange={onChange} disabled={disabled} labelledBy={id} describedBy={detail ? id + "-detail" : undefined} />
    </div>
  )
}

export function Field({ label, ...rest }: { label?: string } & React.InputHTMLAttributes<HTMLInputElement>): React.JSX.Element {
  return <label style={{ display: 'block' }}>{label && <span className="label">{label}</span>}<input className="field" {...rest} /></label>
}

export function TextArea({ label, ...rest }: { label?: string } & React.TextareaHTMLAttributes<HTMLTextAreaElement>): React.JSX.Element {
  return <label style={{ display: 'block' }}>{label && <span className="label">{label}</span>}<textarea className="field" {...rest} /></label>
}

export function Select<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label?: string }): React.JSX.Element {
  return (
    <label style={{ display: 'block' }}>{label && <span className="label">{label}</span>}
      <select className="field" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  )
}

/** A centered sheet over the window. Escape or a click outside closes it. */
export function Modal({ onClose, width = 520, children }: { onClose: () => void; width?: number; children: ReactNode }): React.JSX.Element {
  useEffect(() => {
    const k = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="backdrop no-drag" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="sheet" style={{ width, padding: 20 }}>{children}</div>
    </div>
  )
}

/** Title row at the top of a panel; also the window's drag area. */
export function PanelHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }): React.JSX.Element {
  return (
    <div className="row drag" style={{ height: 'var(--titlebar)', minHeight: 'var(--titlebar)', padding: '0 14px', borderBottom: '1px solid var(--hairline)' }}>
      <div className="grow ellipsis"><span className="display" style={{ fontSize: 15 }}>{title}</span>{subtitle && <span className="muted" style={{ marginLeft: 8 }}>{subtitle}</span>}</div>
      <div className="row no-drag">{children}</div>
    </div>
  )
}

export function Empty({ icon = 'inbox', title, detail, children }: { icon?: string; title: string; detail?: string; children?: ReactNode }): React.JSX.Element {
  return (
    <div className="col" style={{ alignItems: 'center', justifyContent: 'center', height: '100%', textAlign: 'center', padding: 24 }}>
      <Icon name={icon} size={28} color="var(--muted)" />
      <div className="display" style={{ fontSize: 15 }}>{title}</div>
      {detail && <div className="muted" style={{ maxWidth: 360 }}>{detail}</div>}
      {children}
    </div>
  )
}

/** Placeholder for a view a module hasn't built yet. */
export function NotYet({ what }: { what: string }): React.JSX.Element {
  return <div className="panel grow"><Empty icon="hammer" title={what} detail="Wird gerade gebaut." /></div>
}
