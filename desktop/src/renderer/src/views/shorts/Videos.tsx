import { useState } from 'react'
import { channelInfo, type ProfileEntry } from '@shared/api/shorts'
import { ACTION_LABEL, VIDEO_TYPES, WORK_LABEL, isDone, isWorkStage, type VideoEntry } from '@shared/api/shortsVideo'
import { Orb } from '@/components/Orb'
import { Button, Empty, Spinner } from '@/components/ui'
import { elapsed, useThumbnail, useTick } from '../video/bits'
import { newVideo, openChannel, openVideo, useVideos } from './state'

/** The channel's videos as a grid, the ones that wait for the user first. */
export function Videos({ entry }: { entry: ProfileEntry }): React.JSX.Element {
  const { folderId, profile } = entry
  const videos = useVideos(folderId)
  const [hidden, setHidden] = useState(false)
  if (!VIDEO_TYPES.includes(profile.type)) return <div style={{ height: 240 }}><Empty icon="clapperboard" title={`Videos für „${channelInfo(profile.type).label}“ folgen`}
    detail="Ideen kannst du hier schon sammeln."><Button onClick={() => openChannel(folderId, 'ideas')}>Zu den Ideen</Button></Empty></div>
  if (!videos) return <></>
  const away = videos.filter((v) => v.video.hidden).length
  const shown = videos.filter((v) => v.video.hidden === (hidden && away > 0))
  return <div className="col" style={{ gap: 16 }}>
    {videos.length > 0 && <div className="row"><Button kind="accent" icon="plus" onClick={() => newVideo(entry)}>Neues Video</Button><span className="grow" />
      {away > 0 && <Button kind="ghost" onClick={() => setHidden(!hidden)}>{hidden ? 'Zurück zu allen Videos' : `Ausgeblendet (${away})`}</Button>}</div>}
    {!videos.length && <div style={{ height: 260 }}><Empty icon="clapperboard" title="Noch keine Videos" detail="Nimm eine Idee aus dem Vorrat oder schreib eine eigene">
      <div className="row"><Button kind="accent" onClick={() => newVideo(entry)}>Neues Video</Button><Button onClick={() => openChannel(folderId, 'ideas')}>Zu den Ideen</Button></div></Empty></div>}
    <div className="shorts-videos">{shown.map((v) => <Tile key={v.video.id} folderId={folderId} entry={v} />)}</div>
  </div>
}

function stateText({ video: v, run }: VideoEntry): string {
  if (run?.waiting) return 'Wartet, bis das andere Video fertig ist'
  if (run) return `${WORK_LABEL[v.stage] ?? 'Piko arbeitet'} · ${elapsed(run.startedAt)}`
  if (isWorkStage(v.stage)) return v.problem ? 'Angehalten wegen eines Fehlers' : 'Angehalten'
  if (isDone(v)) return 'Hochgeladen'
  return v.stage === 'ready' ? 'Bereit zum Hochladen' : ''
}

function Tile({ folderId, entry }: { folderId: string; entry: VideoEntry }): React.JSX.Element {
  const { video: v, run, file } = entry
  useTick(!!run)
  const thumb = useThumbnail(file)
  const state = stateText(entry)
  const action = run ? '' : isWorkStage(v.stage) ? 'Weitermachen' : isDone(v) ? '' : ACTION_LABEL[v.stage] ?? ''
  return <button className="card shorts-video" onClick={() => openVideo(folderId, v.id)}>
    <span className="shorts-video-picture">
      {thumb ? <img src={thumb} alt="" draggable={false} /> : run ? <Orb color="#E8A549" size={48} mood="working" /> : <span className="secondary">{v.hooks[v.hook ?? v.hookBest]?.line || v.summary?.sentence || v.idea.hook || v.idea.plot}</span>}
    </span>
    <span className="col shorts-video-text">
      <span className="display">{v.title}</span>
      {state && <span className="row muted figure">{run && !run.waiting && <Spinner size={12} />}{state}</span>}
      {action && <span className="shorts-next">{action}</span>}
    </span>
  </button>
}
