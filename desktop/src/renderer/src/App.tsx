import { useEffect, useState } from 'react'
import { invoke, useEvent, useQuery, useSetting } from './lib/api'
import { ChatView } from './views/runtime/ChatView'
import { Rail } from './views/shell/Rail'
import { AgentList } from './views/shell/AgentList'
import { StatsView } from './views/shell/StatsView'
import { HistoryView } from './views/shell/HistoryView'
import { SettingsView } from './views/shell/SettingsView'
import { QuickPanel } from './views/shell/QuickPanel'
import { TrayView } from './views/shell/TrayView'
import { TikTokProjectPane } from './views/video/TikTokProjectPane'
import { ShortsView } from './views/shorts/ShortsView'
import { openChannel, goTo } from './views/shorts/state'
import { KnowledgeView } from './views/library/KnowledgeView'
import { SkillsView } from './views/library/SkillsView'
import { ConnectionsView } from './views/library/ConnectionsView'
import { AutomationsView } from './views/library/AutomationsView'
import { Onboarding } from './views/delivery/Onboarding'
import { UpdateBanner, useUpdateStatus } from './views/delivery/UpdateBanner'

// Root layout (RootView.swift): rail | agent list | chat, or one of the other sections. Lead owns this file.
export type Section = 'chats' | 'shorts' | 'knowledge' | 'skills' | 'connections' | 'automations' | 'stats' | 'history' | 'settings'

/** Which root view this window shows: "#/" main window, "#/quick" quick panel, "#/tray" tray popover. */
export function Root(): React.JSX.Element {
  const [route, setRoute] = useState(location.hash.replace(/^#/, '') || '/')
  useEffect(() => { const f = (): void => setRoute(location.hash.replace(/^#/, '') || '/'); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, [])
  if (route.startsWith('/quick')) return <QuickPanel />
  if (route.startsWith('/tray')) return <TrayView />
  return <App />
}

function App(): React.JSX.Element {
  const [section, setSection] = useState<Section>('chats')
  const [selected, setSelected] = useState<string | null>(null)
  const [onboarded, setOnboarded] = useSetting<boolean | null>('onboardingDone', null)
  const update = useUpdateStatus()
  const agents = useQuery(() => invoke('db.agents.list'), ['agents'])
  const [width, setWidth] = useState(innerWidth)
  useEffect(() => { const f = (): void => setWidth(innerWidth); addEventListener('resize', f); return () => removeEventListener('resize', f) }, [])

  useEvent('app.navigate', (n) => {
    if (n.section) setSection(n.section as Section)
    const id = n.agentId
    if (!id) return
    // The lead of a channel profile has its chat under "Video-Shorts", not in the chat list.
    void invoke('shorts.list').then((channels) => {
      const channel = channels.find((c) => c.leadId === id)
      if (channel) { openChannel(channel.folderId, 'chat'); setSection('shorts') }
      else { setSelected(id); if (!n.section) setSection('chats') }
    })
  })
  useEffect(() => {
    const k = (e: KeyboardEvent): void => { if ((e.metaKey || e.ctrlKey) && e.key === ',') { e.preventDefault(); setSection('settings') } }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [])

  const agent = agents?.find((a) => a.id === selected) ?? agents?.find((a) => a.isMain) ?? null
  const listWidth = width >= 1250 ? 330 : width >= 1050 ? 290 : 250
  const open = (id: string): void => { setSelected(id); setSection('chats') }

  if (onboarded === false) return <Onboarding onDone={() => setOnboarded(true)} />

  return (
    <div className="col" style={{ height: '100%', gap: 0 }}>
      <UpdateBanner status={update} />
      <div className="row grow" style={{ minHeight: 0, gap: 8, padding: 8, alignItems: 'stretch' }}>
        <Rail section={section} onSection={(s) => setSection(s as Section)} />
        {section === 'chats' && <>
          <div style={{ width: listWidth, flex: 'none', display: 'flex' }}><AgentList selectedAgentId={agent?.id ?? null} onSelect={setSelected} onNewChannel={() => { goTo({ at: 'new' }); setSection('shorts') }} /></div>
          {agent ? (agent.tiktokLead && agent.folderId
            ? <TikTokProjectPane key={agent.id} agentId={agent.id} />
            : <ChatView key={agent.id} agentId={agent.id} />)
            : <div className="panel grow" />}
        </>}
        {section === 'shorts' && <ShortsView />}
        {section === 'knowledge' && <KnowledgeView selectedAgentId={agent?.id ?? null} onSelect={setSelected} />}
        {section === 'skills' && <SkillsView />}
        {section === 'connections' && <ConnectionsView />}
        {section === 'automations' && <AutomationsView onOpenAgent={open} />}
        {section === 'stats' && <StatsView />}
        {section === 'history' && <HistoryView onOpen={(agentId) => open(agentId)} />}
        {section === 'settings' && <SettingsView />}
      </div>
    </div>
  )
}
