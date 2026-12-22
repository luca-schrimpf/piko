import { useState } from 'react'
import { PLATFORMS, blankFields, blankFigure, channelInfo, defaultLength, fieldsProblem, styleOf, type Proposal } from '@shared/api/shorts'
import { invoke } from '@/lib/api'
import { Icon } from '@/components/Icon'
import { Button, Select, Working } from '@/components/ui'
import { errorText } from '../library/common'
import { Segmented, elapsed, useTick } from '../video/bits'
import { Checks, Labelled, Problem } from './bits'
import { FieldsForm, languageOptions } from './Fields'
import { References } from './References'
import { cancelProposals, clearDraft, goTo, loadProposals, openChannel, patchDraft, useShorts, type Draft } from './state'

/** From one sentence to a profile: wish → three proposals → check and create. Pictures and voice follow on the channel page. */
export function NewProfile(): React.JSX.Element {
  const { draft } = useShorts()
  const leave = (): void => { clearDraft(); goTo({ at: 'overview' }) }
  const showing = draft.loading || draft.proposals.length > 0
  const back = draft.editing ? () => patchDraft({ editing: null }) : showing ? () => { cancelProposals(); patchDraft({ proposals: [] }) } : leave
  return <section className="panel grow col shorts-panel">
    <header className="row drag shorts-bar">
      <Button className="no-drag" kind="ghost" icon="arrow-left" aria-label="Zurück" onClick={back} />
      <span className="display grow" style={{ fontSize: 15 }}>Neues Profil</span>
      <Button className="no-drag" kind="ghost" onClick={leave}>Abbrechen</Button>
    </header>
    {draft.editing ? <Check editing={draft.editing} /> : showing ? <Proposals draft={draft} /> : <Wish draft={draft} />}
  </section>
}

function Wish({ draft: { request, problem } }: { draft: Draft }): React.JSX.Element {
  const patch = (change: Partial<Draft['request']>): void => patchDraft({ request: { ...request, ...change } })
  return <div className="shorts-scroll"><div className="shorts-narrow">
    <h2>Worum soll es auf dem Kanal gehen?</h2>
    <textarea className="shorts-wish" autoFocus rows={3} aria-label="Worum geht es" value={request.wish} onChange={(e) => patch({ wish: e.target.value })}
      placeholder="Ein Satz reicht, zum Beispiel: Ein Junge, der aus jeder Kleinigkeit eine Katastrophe macht" />
    <span className="muted">Leer lassen, wenn Piko das Thema aussuchen soll</span>
    <div className="shorts-two">
      <Labelled label="Plattformen"><Checks label="Plattformen" value={request.platforms} options={PLATFORMS} onChange={(platforms) => patch({ platforms })} /></Labelled>
      <Labelled label="Ziel"><div><Segmented value={request.goal} options={[['earn', 'Einnahmen'], ['fun', 'Nur zum Spaß']]} onChange={(goal) => patch({ goal })} /></div></Labelled>
      <Select label="Sprache der Videos" value={request.language} options={languageOptions} onChange={(language) => patch({ language })} />
    </div>
    <References label="Deine Hauptfigur, falls du schon eine hast" images={request.images} onChange={(images) => patch({ images })}
      hint="Mit Bildern bauen alle drei Vorschläge auf deiner Figur auf" />
    <Problem>{problem}</Problem>
    <div className="row">
      <Button kind="accent" disabled={!request.platforms.length} onClick={() => void loadProposals()}>Profile vorschlagen</Button>
      <Button onClick={() => patchDraft({ editing: { proposal: null, fields: {
        ...blankFields(), topic: request.wish, figures: request.images.length ? [blankFigure(request.images)] : [], platforms: request.platforms, goal: request.goal, language: request.language, ...defaultLength(request.goal, request.platforms)
      } } })}>Selbst ausfüllen</Button>
    </div>
  </div></div>
}

function Proposals({ draft }: { draft: Draft }): React.JSX.Element {
  const [since] = useState(() => new Date().toISOString())
  useTick(draft.loading)
  return <div className="shorts-scroll"><div className="shorts-wide">
    <div className="row"><h2 className="grow">{draft.loading ? 'Drei Profile entstehen' : 'Welcher Kanal passt?'}</h2>
      {draft.loading ? <Button onClick={cancelProposals}>Stoppen</Button> : <Button icon="refresh-cw" onClick={() => void loadProposals()}>Drei andere</Button>}
    </div>
    {draft.loading && <Working detail={`Dauert etwa eine Minute · ${elapsed(since)}`}>Piko denkt sich drei Kanäle aus</Working>}
    <div className="shorts-proposals">
      {draft.loading ? [0, 1, 2].map((i) => <div key={i} className="card shorts-proposal waiting" />)
        : draft.proposals.map((p) => <ProposalCard key={p.fields.name} proposal={p} onPick={() => patchDraft({ editing: { fields: p.fields, proposal: p } })} />)}
    </div>
  </div></div>
}

function ProposalCard({ proposal: { fields: f, ideas }, onPick }: { proposal: Proposal; onPick: () => void }): React.JSX.Element {
  return <article className="card shorts-proposal">
    <div className="col" style={{ gap: 2 }}>
      <h3 style={{ fontSize: 18 }}>{f.name}</h3>
      <span className="muted">{channelInfo(f.type).label} · {styleOf(f.styleId)?.name}</span>
    </div>
    <p>{f.topic}</p>
    {f.figures.map((x) => <p key={x.name} className="secondary">{x.character.includes(x.name) ? '' : <><strong>{x.name}</strong> </>}{x.character}</p>)}
    <p className="secondary">{f.tone}</p>
    <div className="col shorts-samples">
      <span className="label" style={{ margin: 0 }}>Erste Ideen</span>
      {ideas.map((i) => <span key={i.title} className="row" style={{ alignItems: 'flex-start' }}><Icon name="lightbulb" size={14} color="var(--muted)" style={{ flex: 'none', marginTop: 2 }} />{i.title}</span>)}
    </div>
    <Button kind="primary" onClick={onPick}>Diesen nehmen</Button>
  </article>
}

function Check({ editing: { fields, proposal } }: { editing: NonNullable<Draft['editing']> }): React.JSX.Element {
  const [problem, setProblem] = useState('')
  const [saving, setSaving] = useState(false)
  const missing = fieldsProblem(fields)
  const create = async (): Promise<void> => {
    setSaving(true)
    try {
      const id = await invoke('shorts.create', fields, proposal?.ideas ?? [])
      openChannel(id)
      clearDraft()
    } catch (e) { setProblem(errorText(e)); setSaving(false) }
  }
  return <>
    <div className="shorts-scroll"><div className="shorts-narrow">
      <h2>{proposal ? 'Stimmt alles?' : 'Dein Kanal'}</h2>
      <FieldsForm fields={fields} onChange={(next) => patchDraft({ editing: { fields: next, proposal } })} />
    </div></div>
    <footer className="row shorts-footer">
      <span className="grow muted">{problem ? <Problem>{problem}</Problem> : missing || 'Danach kommen Bilder und Stimme. Alles lässt sich später ändern.'}</span>
      <Button kind="accent" disabled={!!missing || saving} onClick={() => void create()}>Profil anlegen</Button>
    </footer>
  </>
}
