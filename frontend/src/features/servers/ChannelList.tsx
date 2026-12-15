import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'
import type { ChannelSummary, MemberRole, MemberSummary } from '@/api/types'
import { GlassBadge, GlassMenu, GlassMenuContent, GlassMenuItem, GlassMenuSeparator, GlassMenuTrigger, toastError, toastSuccess } from '@/ui'
import { deleteChannel } from './ChannelAdmin'

// Список каналов сервера (S3): текстовые/голосовые секциями, бейджи unread/mentions из unreadStore,
// меню канала (переименовать/удалить) только для админов — вызывает callback'и ShellPage.
// PATCH /api/channels/{id} обрабатывается в ChannelAdmin (диалог переименования).

export function ChannelList({
  channels,
  activeChannelId,
  onSelect,
  meId,
  isAdmin,
  onRename,
  onJoinVoice,
  voiceRosters,
  myVoiceChannelId,
}: {
  channels: ChannelSummary[]
  activeChannelId: string | null
  onSelect: (channelId: string) => void
  meId: string | null
  isAdmin: boolean
  onRename: (channel: ChannelSummary) => void
  onJoinVoice?: (channel: ChannelSummary) => void
  voiceRosters?: Record<string, { user_id: string }[]>
  myVoiceChannelId?: string | null
}) {
  void meId
  const queryClient = useQueryClient()
  const text = channels.filter((c) => c.kind === 'text')
  const voice = channels.filter((c) => c.kind === 'voice')

  const remove = useMutation({
    mutationFn: (ch: ChannelSummary) => api.del(`/api/channels/${ch.id}`),
    onSuccess: (_d, ch) => {
      toastSuccess('Канал удалён')
      void queryClient.invalidateQueries({ queryKey: ['channels', ch.server_id] })
    },
    onError: (err) => toastError('Не удалось удалить канал', err instanceof ApiError ? err.message : undefined),
  })

  const row = (c: ChannelSummary) => {
    const active = c.id === activeChannelId
    const inVoice = c.kind === 'voice' && myVoiceChannelId === c.id
    const occupants = c.kind === 'voice' ? (voiceRosters?.[c.id]?.length ?? 0) : 0
    return (
      <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <button data-allow-raw
          type="button"
          onClick={() => (c.kind === 'voice' && onJoinVoice ? onJoinVoice(c) : onSelect(c.id))}
          aria-current={active ? 'true' : undefined}
          style={{
            flex: 1,
            minWidth: 0,
            textAlign: 'left',
            padding: '7px 10px',
            borderRadius: 10,
            border: active ? '1px solid var(--lc-accent)' : '1px solid transparent',
            background: active ? 'var(--lc-panel-strong)' : 'transparent',
            color: 'var(--lc-text)',
            cursor: 'pointer',
            fontSize: 14,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          <span aria-hidden style={{ marginRight: 6, color: 'var(--lc-text-dim)' }}>
            {c.kind === 'voice' ? '♪' : '#'}
          </span>
          {c.name}
          {inVoice ? <span style={{ marginLeft: 6, color: 'var(--lc-accent)', fontSize: 11 }}>в канале</span> : null}
          {c.kind === 'voice' && occupants > 0 ? (
            <span style={{ marginLeft: 6, fontSize: 11, color: 'var(--lc-text-dim)' }}>{occupants}/6</span>
          ) : null}
        </button>
        {c.mentions > 0 ? <GlassBadge>{c.mentions > 99 ? '99+' : String(c.mentions)}</GlassBadge> : null}
        {c.unread > 0 && c.mentions === 0 ? (
          <span style={{ fontSize: 11, color: 'var(--lc-text-dim)' }}>{c.unread > 99 ? '99+' : c.unread}</span>
        ) : null}
        {isAdmin ? (
          <GlassMenu>
            <GlassMenuTrigger aria-label={`Действия для канала ${c.name}`} className="h-8 px-3 text-[13px]">
              ⋯
            </GlassMenuTrigger>
            <GlassMenuContent align="end">
              <GlassMenuItem onSelect={() => onRename(c)}>Переименовать</GlassMenuItem>
              <GlassMenuSeparator />
              <GlassMenuItem
                destructive
                onSelect={() => {
                  if (window.confirm(`Удалить канал «${c.name}»? Сообщения в нём будут потеряны.`)) {
                    remove.mutate(c)
                  }
                }}
              >
                Удалить канал
              </GlassMenuItem>
            </GlassMenuContent>
          </GlassMenu>
        ) : null}
      </div>
    )
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <section aria-label="Текстовые каналы">
        <h3 style={{ margin: '0 0 6px', fontSize: 12, color: 'var(--lc-text-dim)', textTransform: 'uppercase', letterSpacing: 0.4 }}>
          Текстовые
        </h3>
        <div style={{ display: 'grid', gap: 2 }}>{text.map(row)}</div>
        {text.length === 0 ? <p style={{ fontSize: 13, color: 'var(--lc-text-dim)' }}>Нет текстовых каналов</p> : null}
      </section>
      <section aria-label="Голосовые каналы">
        <h3 style={{ margin: '0 0 6px', fontSize: 12, color: 'var(--lc-text-dim)', textTransform: 'uppercase', letterSpacing: 0.4 }}>
          Голосовые
        </h3>
        <div style={{ display: 'grid', gap: 2 }}>{voice.map(row)}</div>
        {voice.length === 0 ? <p style={{ fontSize: 13, color: 'var(--lc-text-dim)' }}>Нет голосовых каналов</p> : null}
      </section>
    </div>
  )
}

export { deleteChannel }
export type { MemberRole, MemberSummary }
