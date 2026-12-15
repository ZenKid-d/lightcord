import { useQuery } from '@tanstack/react-query'
import { api } from '@/api/client'
import type { ChannelSummary, MemberSummary, ServerSummary } from '@/api/types'
import { ServerRail } from './ServerRail'
import { ChannelList } from './ChannelList'
import { MembersPanel } from './MembersPanel'
import { ServerCreateDialog } from './ServerCreateDialog'
import { InviteDialog } from '@/features/invites/InviteDialog'
import { MessageList } from '@/features/realtime/MessageList'
import { Composer } from '@/features/realtime/Composer'
import { VoiceBar } from '@/features/voice/VoiceBar'
import { AppShell } from '@/shell/AppShell'
import type { MobileTab } from '@/shell/MobileNav'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { GlassButton } from '@/ui'
import { useSessionStore } from '@/state/sessionStore'

// ShellPage: страница приложения после входа.
// S3/S4/S5 наполняют: серверы, каналы, сообщения, голос (здесь — скелет с реальными запросами S3-части).

export function ShellPage() {
  const me = useSessionStore((s) => s.me)
  const [activeServerId, setActiveServerId] = useState<string | null>(null)
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null)
  const [mobileTab, setMobileTab] = useState<MobileTab>('channels')

  const serversQuery = useQuery<ServerSummary[]>({
    queryKey: ['servers'],
    queryFn: () => api.get<ServerSummary[]>('/api/servers'),
  })
  const servers = serversQuery.data ?? []
  const effectiveServerId = activeServerId ?? servers[0]?.id ?? null
  const activeServer = servers.find((s) => s.id === effectiveServerId) ?? null

  const channelsQuery = useQuery<ChannelSummary[]>({
    queryKey: ['channels', effectiveServerId],
    queryFn: () => api.get<ChannelSummary[]>(`/api/servers/${effectiveServerId}/channels`),
    enabled: Boolean(effectiveServerId),
  })
  const channels = channelsQuery.data ?? []
  const effectiveChannelId = activeChannelId ?? channels.find((c) => c.kind === 'text')?.id ?? null

  const membersQuery = useQuery<MemberSummary[]>({
    queryKey: ['members', effectiveServerId],
    queryFn: () => api.get<MemberSummary[]>(`/api/servers/${effectiveServerId}/members`),
    enabled: Boolean(effectiveServerId),
  })

  const profileLink = (
    <div style={{ display: 'grid', gap: 8 }}>
      <Link to="/profile" style={{ textDecoration: 'none' }}>
        <GlassButton size="sm">Профиль{me ? ` · ${me.nickname}` : ''}</GlassButton>
      </Link>
      {me?.is_instance_owner ? (
        <Link to="/admin/applications" style={{ textDecoration: 'none' }}>
          <GlassButton size="sm">Заявки на регистрацию</GlassButton>
        </Link>
      ) : null}
    </div>
  )

  const rail = (
    <div style={{ display: 'grid', gap: 6 }}>
      <ServerRail
        servers={servers}
        activeServerId={effectiveServerId}
        onSelect={(id) => {
          setActiveServerId(id)
          setActiveChannelId(null)
        }}
        onCreate={() => undefined}
      />
      <div style={{ padding: '0 8px 8px' }}>
        <ServerCreateDialog />
      </div>
    </div>
  )

  const channelsPanel = effectiveServerId ? (
    <div style={{ display: 'grid', gap: 10 }}>
      <ChannelList
        channels={channels}
        activeChannelId={effectiveChannelId}
        onSelect={(id) => {
          setActiveChannelId(id)
          setMobileTab('channels')
        }}
      />
      {activeServer ? <InviteDialog serverId={activeServer.id} serverName={activeServer.name} /> : null}
    </div>
  ) : (
    <p style={{ color: 'var(--lc-text-dim)', fontSize: 13 }}>Сначала создайте сервер или примите приглашение.</p>
  )

  const chat = effectiveChannelId ? (
    <>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 14 }}>
        <MessageList channelId={effectiveChannelId} scope={`ch:${effectiveChannelId}`} />
      </div>
      <div style={{ padding: 12, borderTop: '1px solid var(--lc-border)' }}>
        <Composer channelId={effectiveChannelId} />
      </div>
    </>
  ) : (
    <div style={{ padding: 20, color: 'var(--lc-text-dim)' }}>Выберите текстовый канал слева.</div>
  )

  return (
    <AppShell
      rail={rail}
      channels={channelsPanel}
      chat={chat}
      members={<MembersPanel members={membersQuery.data ?? []} />}
      voiceBar={<VoiceBar channelId={effectiveChannelId} />}
      mobileTab={mobileTab}
      onMobileTab={setMobileTab}
      profileLink={profileLink}
    />
  )
}
