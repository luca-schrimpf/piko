import { useEffect, useState } from 'react'
import { SHORTS_TASKS, type ShortsTask, type TaskModel } from '@shared/api/shortsModels'
import { invoke } from '@/lib/api'
import { Button, Modal, Select, Working } from '@/components/ui'
import { errorText } from '../library/common'
import { Problem } from './bits'

/** The button at the top right of "Video-Shorts": which AI does what, for every channel. */
export function ModelsButton({ iconOnly }: { iconOnly?: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return <>
    <Button className="no-drag" kind={iconOnly ? 'ghost' : 'default'} icon="sliders-horizontal" aria-label="Einstellungen" title={iconOnly ? 'Einstellungen: KI-Modelle' : undefined} onClick={() => setOpen(true)}>{iconOnly ? undefined : 'Einstellungen'}</Button>
    {open && <Models onClose={() => setOpen(false)} />}
  </>
}

function Models({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [list, setList] = useState<TaskModel[] | null>(null)
  const [problem, setProblem] = useState('')
  useEffect(() => { void invoke('shorts.models').then(setList, (e) => setProblem(errorText(e))) }, [])
  const set = (task: ShortsTask | null, id: string): void => { setProblem(''); void invoke('shorts.models.set', task, id).then(setList, (e) => setProblem(errorText(e))) }
  const own = list?.filter((m) => m.chosen).length ?? 0
  return <Modal width={720} onClose={onClose}>
    <div className="col shorts-panel" style={{ gap: 16 }}>
      <div className="row"><h2 className="grow" style={{ fontSize: 16 }}>Welche KI macht was?</h2><Button onClick={onClose}>Fertig</Button></div>
      <p className="secondary">Gilt für alle Kanäle. „Automatisch“ nimmt für jede Aufgabe das passende Modell und schont dein Abo-Limit. Ein schwächeres Modell beim Bauen spart Verbrauch, muss aber öfter nachbessern.</p>
      <Problem>{problem}</Problem>
      {!list ? !problem && <Working>Sieht nach, welche Anbieter verbunden sind</Working> : <div className="shorts-models">{SHORTS_TASKS.map((t) => {
        const m = list.find((x) => x.id === t.id)
        if (!m) return null
        return <div key={t.id} className="shorts-model">
          <div className="col" style={{ gap: 2 }}><strong>{t.title}</strong><span className="muted">{t.detail}</span></div>
          <div className="col" style={{ gap: 4 }} role="group" aria-label={t.title}>
            <Select value={m.chosen} options={[{ value: '', label: 'Automatisch (empfohlen)' }, ...m.options.map((o) => ({ value: o.id, label: o.name }))]} onChange={(id) => set(t.id, id)} />
            {m.problem ? <span className="shorts-problem">{m.problem}. Piko nimmt solange das automatische Modell.</span>
              : <span className="muted">{m.chosen ? m.usage : m.automatic}</span>}
          </div>
        </div>
      })}</div>}
      <div className="row"><span className="muted grow">Ein Wechsel gilt ab dem nächsten Schritt. Was gerade läuft, bleibt beim alten Modell. Bilder macht dein ChatGPT-Abo, Stimmen wählst du im Profil.</span>
        {own > 0 && <Button onClick={() => set(null, '')}>Alles auf Automatisch</Button>}</div>
    </div>
  </Modal>
}
