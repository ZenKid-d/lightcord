import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import type { ChannelSummary, DmThreadSummary, MemberSummary, PublicUser, ServerSummary } from '@/api/types'
import { onWsFrame, useWsStore } from '@/api/ws'
import { ServerRail } from './ServerRail'
import { ChannelList } from './ChannelList'
import { MembersPanel } from './MembersPanel'
import { ServerCreateDialog } from './ServerCreateDialog'
import { ServerSettingsDialog } from './ServerSettings'
import { ChannelCreateDialog, ChannelRenameDialog } from './ChannelAdmin'
import { InviteDialog } from '@/features/invites/InviteDialog'
import { MessageList } from '@/features/realtime/MessageList'
import { Composer } from '@/features/realtime/Composer'
import { DmPanel } from '@/features/realtime/DmPanel'
import { SearchDialog, type SearchHit } from '@/features/realtime/SearchDialog'
import { VoiceBarInner } from '@/features/voice/VoiceBar'
import { useVoiceRoom } from '@/features/voice/useVoiceRoom'
import { ensureVoiceWired, useVoiceStore } from '@/state/voiceStore'
import { AppShell } from '@/shell/AppShell'
import type { MobileTab } from '@/shell/MobileNav'
import { Link } from 'react-router-dom'
import { GlassButton, toastError, toastSuccess } from '@/ui'
import { useT } from '@/i18n'
import { LangSwitcher } from '@/i18n/LangSwitcher'
import { useSessionStore } from '@/state/sessionStore'
import { useUnreadStore, normalizeUnreadResponse } from '@/state/unreadStore'
import { scopeKey } from '@/state/realtimeStore'

// ShellPage (S3/S4 wired):
// - серверы/каналы/участники — реальные запросы (GET /api/servers, /channels, /members);
// - WS: sub на server топик активного сервера, unread.updated → unreadStore, member/channel.changed → инвалидация;
// - чат: текстовый канал ИЛИ DM-тред (DmPanel выбирает, серверный чат сбрасывается);
// - поиск: диалог с прыжком к сообщению (highlight);
// - настройки уведомлений — в профиле (NotificationSettingsPanel смонтирован в ProfilePage).

type View = { kind: 'channel'; channelId: string } | { kind: 'dm'; dmId: string; peer: PublicUser } | { kind: 'none' }

export function ShellPage() {
  const t = useT()
  const me = useSessionStore((s) => s.me)
  const meId = me?.id ?? null
  const queryClient = useQueryClient()
  const [activeServerId, setActiveServerId] = useState<string | null>(null)
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null)
  const [view, setView] = useState<View>({ kind: 'none' })
  const [mobileTab, setMobileTab] = useState<MobileTab>('channels')
  const [searchOpen, setSearchOpen] = useState(false)
  const [highlightMessageId, setHighlightMessageId] = useState<string | null>(null)
  const [renameTarget, setRenameTarget] = useState<ChannelSummary | null>(null)
  // Один голосовой сеанс на страницу: mesh, roster, speaking (S5).
  const voiceRoom = useVoiceRoom()
  useEffect(() => {
    ensureVoiceWired()
  }, [])

  const serversQuery = useQuery<ServerSummary[]>({
    queryKey: ['servers'],
    queryFn: () => api.get<ServerSummary[]>('/api/servers'),
  })
  const servers = serversQuery.data ?? []
  const effectiveServerId = activeServerId ?? servers[0]?.id ?? null
  const activeServer = servers.find((s) => s.id === effectiveServerId) ?? null
  const isServerOwner = Boolean(activeServer && meId && activeServer.owner_id === meId)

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
  const members = membersQuery.data ?? []
  const myMember = members.find((m) => m.user_id === meId) ?? null
  const isAdmin = Boolean(myMember?.role === 'admin' || isServerOwner)

  // Непрочитанные при загрузке (AC-23): GET /api/me/unread → unreadStore.
  const unreadQuery = useQuery({
    queryKey: ['unread'],
    queryFn: () => api.get<unknown>('/api/me/unread'),
    retry: false,
  })
  useEffect(() => {
    if (!unreadQuery.data) return
    const { channels: ch, dms } = normalizeUnreadResponse(unreadQuery.data)
    useUnreadStore.getState().hydrate(ch, dms)
  }, [unreadQuery.data])

  // WS-подписки и реакции на серверные кадры.
  useEffect(() => {
    const send = useWsStore.getState().send
    if (effectiveServerId) send({ type: 'sub', topic: { type: 'server', id: effectiveServerId } })
    const off = onWsFrame((frame) => {
      if (frame.type === 'unread.updated') {
        useUnreadStore.getState().applyFrame(frame)
      }
      if (frame.type === 'member.changed' && frame.server_id === effectiveServerId) {
        void queryClient.invalidateQueries({ queryKey: ['members', effectiveServerId] })
        void queryClient.invalidateQueries({ queryKey: ['servers'] })
      }
      if (frame.type === 'channel.changed' && frame.server_id === effectiveServerId) {
        void queryClient.invalidateQueries({ queryKey: ['channels', effectiveServerId] })
      }
      if (frame.type === 'membership.revoked') {
        toastSuccess(t('servers.accessChanged'))
        void queryClient.invalidateQueries({ queryKey: ['servers'] })
        void queryClient.invalidateQueries({ queryKey: ['members', effectiveServerId] })
        void queryClient.invalidateQueries({ queryKey: ['channels', effectiveServerId] })
        useUnreadStore.getState().reset()
      }
      if (frame.type === 'dm.created') {
        void queryClient.invalidateQueries({ queryKey: ['dms'] })
      }
    })
    return () => {
      if (effectiveServerId) send({ type: 'unsub', topic: { type: 'server', id: effectiveServerId } })
      off()
    }
  }, [effectiveServerId, queryClient])

  // Сброс read-state активного канала/DM при открытии (POST /api/read-states).
  useEffect(() => {
    if (view.kind === 'channel') {
      useUnreadStore.getState().clearChannel(view.channelId)
      void api.post('/api/read-states', { scope: 'channel', id: view.channelId }).catch(() => undefined)
    }
    if (view.kind === 'dm') {
      useUnreadStore.getState().clearDm(view.dmId)
      void api.post('/api/read-states', { scope: 'dm', id: view.dmId }).catch(() => undefined)
    }
  }, [view])

  useEffect(() => {
    if (view.kind === 'none' && effectiveChannelId) {
      setView({ kind: 'channel', channelId: effectiveChannelId })
    }
  }, [effectiveChannelId, view.kind])

  const openDm = (dmId: string, peer: PublicUser) => {
    setView({ kind: 'dm', dmId, peer })
    setMobileTab('channels')
  }

  const openDmByUser = (userId: string) => {
    void (async () => {
      try {
        const thread = await api.post<DmThreadSummary>('/api/dms', { userId })
        openDm(thread.id, thread.peer)
        void queryClient.invalidateQueries({ queryKey: ['dms'] })
      } catch {
        toastError(t('servers.dmOpenFailed'))
      }
    })()
  }

  const onSearchJump = (hit: SearchHit) => {
    setSearchOpen(false)
    setHighlightMessageId(hit.id)
    window.setTimeout(() => setHighlightMessageId(null), 4000)
    if (hit.dm_thread_id) {
      setView({ kind: 'dm', dmId: hit.dm_thread_id, peer: { id: hit.author_id, nickname: hit.author_nickname, avatar_url: null, presence: 'online' } })
    } else if (hit.channel_id) {
      const ch = channels.find((c) => c.id === hit.channel_id)
      if (ch) setActiveServerId(ch.server_id)
      setActiveChannelId(hit.channel_id)
      setView({ kind: 'channel', channelId: hit.channel_id })
    }
    setMobileTab('channels')
  }

  const profileLink = (
    <div style={{ display: 'grid', gap: 8 }}>
      <LangSwitcher />
      <Link to="/profile" style={{ textDecoration: 'none' }}>
        <GlassButton size="sm">{t('servers.profile')}{me ? ` · ${me.nickname}` : ''}</GlassButton>
      </Link>
      {me?.is_instance_owner ? (
        <Link to="/admin/applications" style={{ textDecoration: 'none' }}>
          <GlassButton size="sm">{t('servers.registrationApps')}</GlassButton>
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
          setView({ kind: 'none' })
        }}
      />
      <div style={{ padding: '0 8px 8px' }}>
        <ServerCreateDialog
          onCreated={(id) => {
            setActiveServerId(id)
            void queryClient.invalidateQueries({ queryKey: ['servers'] })
          }}
        />
      </div>
    </div>
  )

  const channelsPanel = (
    <div style={{ display: 'grid', gap: 10 }}>
      {activeServer ? (
        <>
          <ChannelList
            channels={channels}
            activeChannelId={view.kind === 'channel' ? view.channelId : effectiveChannelId}
            onSelect={(id) => {
              setActiveChannelId(id)
              setView({ kind: 'channel', channelId: id })
              setMobileTab('channels')
            }}
            meId={meId}
            isAdmin={isAdmin}
            onRename={(ch) => setRenameTarget(ch)}
            onJoinVoice={(ch) => {
              setActiveChannelId(ch.id)
              setView({ kind: 'channel', channelId: ch.id })
              setMobileTab('channels')
              void voiceRoom.join(ch.id)
            }}
            voiceRosters={useVoiceStore.getState().rosters}
            myVoiceChannelId={voiceRoom.myChannelId}
          />
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {isAdmin ? (
              <ChannelCreateDialog
                serverId={activeServer.id}
                onCreated={(ch) => {
                  setActiveChannelId(ch.id)
                  setView({ kind: 'channel', channelId: ch.id })
                }}
              />
            ) : null}
            <InviteDialog serverId={activeServer.id} serverName={activeServer.name} />
            <ServerSettingsDialog
              serverId={activeServer.id}
              serverName={activeServer.name}
              isOwner={isServerOwner}
              members={members}
              onDeleted={() => {
                setActiveServerId(null)
                setView({ kind: 'none' })
              }}
            />
          </div>
        </>
      ) : (
        <p style={{ color: 'var(--lc-text-dim)', fontSize: 13 }}>{t('servers.pickServerFirst')}</p>
      )}
      <div style={{ borderTop: '1px solid var(--lc-border)', paddingTop: 10 }}>
        <DmPanel activeDmId={view.kind === 'dm' ? view.dmId : null} onSelect={openDm} />
      </div>
    </div>
  )

  const chatHeader = (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '10px 14px', borderBottom: '1px solid var(--lc-border)', flexWrap: 'wrap' }}>
      <strong style={{ fontSize: 15, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {view.kind === 'channel'
          ? `# ${channels.find((c) => c.id === view.channelId)?.name ?? ''}`
          : view.kind === 'dm'
            ? view.peer.nickname
            : activeServer?.name ?? 'LightCord'}
      </strong>
      <GlassButton size="sm" onClick={() => setSearchOpen((v) => !v)} aria-label={t('servers.searchMessagesLabel')}>
        {t('servers.search')}
      </GlassButton>
      <div className="hidden md:block">
        <LangSwitcher />
      </div>
    </div>
  )

  const chat = (
    <>
      {chatHeader}
      {searchOpen ? (
        <div style={{ padding: 12, borderBottom: '1px solid var(--lc-border)' }}>
          <SearchDialog
            scope={view.kind === 'dm' ? `dm:${view.dmId}` : effectiveServerId ? `server:${effectiveServerId}` : null}
            onJump={onSearchJump}
            onClose={() => setSearchOpen(false)}
          />
        </div>
      ) : null}
      {view.kind === 'channel' ? (
        <>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 14 }}>
            <MessageList
              channelId={view.channelId}
              scope={scopeKey(view.channelId, null)}
              meId={meId}
              canDeleteOthers={isAdmin || Boolean(me?.is_instance_owner)}
              highlightMessageId={highlightMessageId}
            />
          </div>
          <div style={{ padding: 12, borderTop: '1px solid var(--lc-border)' }}>
            <Composer channelId={view.channelId} />
          </div>
        </>
      ) : view.kind === 'dm' ? (
        <>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 14 }}>
            <MessageList
              dmThreadId={view.dmId}
              scope={scopeKey(null, view.dmId)}
              meId={meId}
              canDeleteOthers={Boolean(me?.is_instance_owner)}
              highlightMessageId={highlightMessageId}
            />
          </div>
          <div style={{ padding: 12, borderTop: '1px solid var(--lc-border)' }}>
            <Composer dmThreadId={view.dmId} />
          </div>
        </>
      ) : (
        <div style={{ padding: 20, color: 'var(--lc-text-dim)' }}>{t('servers.chooseChannelOrDm')}</div>
      )}
    </>
  )

  const voiceChannelId =
    view.kind === 'channel' ? (channels.find((c) => c.id === view.channelId && c.kind === 'voice')?.id ?? null) : null
  const activeVoiceChannel = voiceChannelId ? channels.find((c) => c.id === voiceChannelId) ?? null : null
  const myVoiceChannelId = voiceRoom.myChannelId
  const myVoiceChannel = myVoiceChannelId ? channels.find((c) => c.id === myVoiceChannelId) ?? null : null

  return (
    <>
      <AppShell
        rail={rail}
        channels={channelsPanel}
        chat={chat}
        members={
          <MembersPanel
            members={members}
            serverId={effectiveServerId}
            meId={meId}
            isOwner={isServerOwner}
            isAdmin={isAdmin}
            onOpenDm={openDmByUser}
          />
        }
        voiceBar={
          <VoiceBarInner
            channelId={myVoiceChannelId ?? voiceChannelId}
            channelName={(myVoiceChannel ?? activeVoiceChannel)?.name}
            room={voiceRoom}
          />
        }
        mobileTab={mobileTab}
        onMobileTab={setMobileTab}
        profileLink={profileLink}
      />
      {renameTarget ? <ChannelRenameDialog channel={renameTarget} /> : null}
    </>
  )
}
