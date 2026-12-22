import { useState } from 'react'
import { FIGURE_LIMIT, blankFigure, type Figure, type CaptionPlace } from '@shared/api/shorts'
import { Button, Field, TextArea } from '@/components/ui'
import { Hint } from '../video/bits'
import { Labelled, Picture } from './bits'
import { VoicePicker, voiceName } from './Fields'
import { References, absolute } from './References'
import { inRoot } from './state'

/** The channel's figures, each a row that opens: pictures, look, character and voice. The first one is the main figure. */
export function Figures({ figures, root, folderId, language, earn, onChange }: {
  figures: Figure[]; root?: string; /** Once the profile exists; voices need it. */ folderId?: string; language: string; earn: boolean; onChange: (f: Figure[]) => void
}): React.JSX.Element {
  const [open, setOpen] = useState<number | null>(null)
  const [voice, setVoice] = useState(false)
  const show = (i: number | null): void => { setOpen(i); setVoice(false) }
  const patch = (i: number, change: Partial<Figure>): void => onChange(figures.map((f, n) => (n === i ? { ...f, ...change } : f)))
  return <div className="col" style={{ gap: 12 }}>
    {!figures.length && <span className="muted">Dieser Kanal erzählt ohne feste Figur</span>}
    {figures.map((f, i) => {
      const face = f.images[0], name = f.name.trim() || 'Neue Figur'
      return <section key={i} className="card shorts-figure" aria-label={name}>
        <button type="button" className="shorts-figure-head" aria-expanded={open === i} onClick={() => show(open === i ? null : i)}>
          <span className="shorts-avatar" style={{ width: 48, height: 48, fontSize: 18 }}>{face ? <Picture className="shorts-fill" path={absolute(face) ? face : inRoot(root ?? '', face)} /> : <span className="display">{name.charAt(0).toUpperCase()}</span>}</span>
          <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
            <span className="row"><strong>{name}</strong>{i === 0 && figures.length > 1 && <span className="muted">Hauptfigur</span>}</span>
            <span className={`ellipsis ${f.voice ? 'secondary' : 'muted'}`}>{f.voice ? voiceName(f.voice) : 'Noch keine eigene Stimme'}</span>
          </span>
          <span className="secondary">{open === i ? 'Schließen' : 'Bearbeiten'}</span>
        </button>
        {open === i && <div className="shorts-figure-body">
          <Field label="Name" value={f.name} maxLength={60} autoFocus={!f.name} onChange={(e) => patch(i, { name: e.target.value })} />
          <Labelled label="Stimme" hint={folderId ? undefined : 'Die Stimme wählst du, sobald das Profil angelegt ist'}>
            {folderId && <div className="row"><span className={`grow ellipsis ${f.voice ? '' : 'muted'}`}>{f.voice ? voiceName(f.voice) : 'Spricht mit der Erzählstimme'}</span>
              {f.voice && <Button small kind="ghost" onClick={() => patch(i, { voice: '', voiceDescription: '' })}>Entfernen</Button>}
              <Button small aria-expanded={voice} onClick={() => setVoice(!voice)}>{voice ? 'Fertig' : f.voice ? 'Ändern' : 'Stimme wählen'}</Button></div>}
          </Labelled>
          {voice && folderId && <VoicePicker folderId={folderId} language={language} value={f} onChange={(v) => patch(i, v)} />}
          <label className="row"><span className="grow">Film-Untertitel dieser Figur</span>
            <select className="field" value={f.caption} onChange={(e) => patch(i, { caption: e.target.value as CaptionPlace })}>
              <option value="">Weiß</option><option value="yellow">Hellgelb</option><option value="top">Weiß, oben (Stimme von außerhalb)</option>
            </select></label>
          <References label="Referenzbilder" root={root} images={f.images} onChange={(images) => patch(i, { images })}
            hint="Am besten von vorn, von der Seite und mit verschiedenen Gesichtern. Piko zeichnet die Figur im Stil des Kanals." />
          {earn && f.images.length > 0 && <Hint>Nimm nur eigene Figuren, keine aus Filmen, Spielen oder anderen Kanälen</Hint>}
          <TextArea label="Aussehen (freiwillig)" rows={3} placeholder={f.images.length ? 'Nur, was man auf den Bildern nicht sieht' : 'Zum Beispiel: kleiner Junge, grüne Mütze, viel zu großer Pullover'} value={f.look} onChange={(e) => patch(i, { look: e.target.value })} />
          <TextArea label="Wesen und typische Fehlschlüsse" rows={2} value={f.character} onChange={(e) => patch(i, { character: e.target.value })} />
          <div className="row">
            {i > 0 && <Button small onClick={() => { onChange([f, ...figures.filter((_, n) => n !== i)]); show(0) }}>Zur Hauptfigur machen</Button>}
            <span className="grow" />
            <Button small kind="ghost" onClick={() => { onChange(figures.filter((_, n) => n !== i)); show(null) }}>Figur entfernen</Button>
          </div>
        </div>}
      </section>
    })}
    {figures.length < FIGURE_LIMIT && <div><Button icon="plus" onClick={() => { onChange([...figures, blankFigure()]); show(figures.length) }}>Figur hinzufügen</Button></div>}
  </div>
}
