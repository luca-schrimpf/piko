import { useEffect, useState } from 'react'
import { Icon } from '@/components/Icon'
import { invoke } from '@/lib/api'
import { fmtNumber, STUDIO_MODES, STUDIO_MODELS, type StudioOrder } from '@shared/api/video'
import { StudioMedia } from './VideoStudioPanel'

export function StudioOrderCard({ agentId, order }: { agentId: string; order: StudioOrder }): React.JSX.Element {
  const model = STUDIO_MODELS[order.mode]?.find((item) => item.id === order.modelID)
  const facts = [
    order.seconds === null ? '' : `${order.mode === 'extend' ? '+ ' : ''}${order.seconds} s`,
    order.format,
    order.credits === null ? '' : `≈ ${fmtNumber(order.credits)} Credits`
  ].filter(Boolean)
  const pictureType = model?.usesPeople ? 'Person' : 'Bild'
  return <article className="card col studio-order" aria-label="Video-Studio-Auftrag">
    <div className="row studio-wrap"><Icon name={model?.icon ?? 'film'} color="var(--accent)" /><strong>{order.modelName}</strong>
      <span className="muted">{STUDIO_MODES.find(({ id }) => id === order.mode)?.label}</span></div>
    {(order.video || order.people.length > 0) && <div className="row studio-wrap">
      {order.video && <OrderFile agentId={agentId} relative={order.video} name="@Video" video />}
      {order.people.map((item, index) => <OrderFile key={index} agentId={agentId} relative={item.path} name={`@${pictureType} ${index + 1}`} />)}
    </div>}
    {facts.length > 0 && <span className="muted">{facts.join(' · ')}</span>}
    {order.note && <p>{order.note}</p>}
    {order.people.map((item, index) => item.label && <p key={index} className="muted">{pictureType} {index + 1} · {item.label}</p>)}
  </article>
}

function OrderFile({ agentId, relative, name, video }: { agentId: string; relative: string; name: string; video?: boolean }): React.JSX.Element {
  const [path, setPath] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    void invoke('video.studio.resolve', agentId, relative).then((value) => { if (current) setPath(value) }).catch(() => undefined)
    return () => { current = false }
  }, [agentId, relative])
  return <StudioMedia path={path} name={name} video={video} />
}
