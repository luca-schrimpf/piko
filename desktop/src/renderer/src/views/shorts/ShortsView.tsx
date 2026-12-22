import { platformText, type ProfileEntry } from '@shared/api/shorts'
import { Icon } from '@/components/Icon'
import { Button } from '@/components/ui'
import { Avatar, Picture } from './bits'
import { Channel } from './Channel'
import { ModelsButton } from './Models'
import { NewProfile } from './NewProfile'
import { goTo, inRoot, openChannel, useOwnStyles, useProfiles, useShorts } from './state'
import './shorts.css'

/** "Video-Shorts": every channel profile, a new one, or one channel's page. */
export function ShortsView(): React.JSX.Element {
  const { place } = useShorts()
  const profiles = useProfiles()
  // Names and checks own styles everywhere below.
  useOwnStyles()
  if (!profiles) return <section className="panel grow" />
  if (place.at === 'new') return <NewProfile />
  const entry = place.at === 'channel' ? profiles.find((p) => p.folderId === place.folderId) : undefined
  if (entry && place.at === 'channel') return <Channel key={entry.folderId} entry={entry} tab={place.tab} video={place.video} />
  return <Overview profiles={profiles} />
}

function Overview({ profiles }: { profiles: ProfileEntry[] }): React.JSX.Element {
  return <section className="panel grow col shorts-panel">
    <div className="drag" style={{ height: 'var(--titlebar)', flex: 'none' }} />
    <div className="shorts-scroll"><div className="shorts-wide">
      <div className="row"><h1 className="grow">Video-Shorts</h1>{profiles.length > 0 && <Button icon="plus" onClick={() => goTo({ at: 'new' })}>Neues Profil</Button>}<ModelsButton /></div>
      {!profiles.length ? <div className="col shorts-first">
        <h2>Ein Kanal beginnt mit einem Satz</h2>
        <p className="secondary">Piko macht daraus Name, Thema, Figur, Avatar und erste Ideen für TikTok, YouTube oder beides.</p>
        <Button kind="accent" onClick={() => goTo({ at: 'new' })}>Erstes Profil anlegen</Button>
      </div> : <div className="shorts-channels">
        {profiles.map((p) => <button key={p.folderId} className="card shorts-channel" onClick={() => openChannel(p.folderId)}>
          {p.profile.banner && <Picture className="shorts-banner" path={inRoot(p.root, p.profile.banner)} />}
          <span className="row" style={{ gap: 12, padding: 16, width: '100%' }}>
            <Avatar entry={p} size={56} />
            <span className="col grow" style={{ gap: 2 }}><span className="display ellipsis" style={{ fontSize: 16 }}>{p.profile.name}</span>
              <span className="muted ellipsis">{platformText(p.profile)}{p.profile.setup !== 'done' && ' · Einrichtung offen'}</span></span>
            <Icon name="chevron-right" size={16} color="var(--muted)" />
          </span>
        </button>)}
      </div>}
    </div></div>
  </section>
}
