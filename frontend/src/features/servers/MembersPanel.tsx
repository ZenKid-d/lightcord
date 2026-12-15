import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'
import type { MemberSummary } from '@/api/types'
import { GlassBadge, GlassButton, GlassMenu, GlassMenuContent, GlassMenuItem, GlassMenuSeparator, GlassMenuTrigger, toastError, toastSuccess } from '@/ui'

// Панель участников (S3/AC-11): аватар, ник, роль, presence; админ-действия через GlassMenu.
// Роуты: PATCH /api/servers/{id}/members/{userId} {role}, DELETE .../members/{userId} (кик),
// POST /api/servers/{id}/bans {userId} (бан). Владелец сервера неуязвим: кик/понижение недоступны в UI и на сервере (403).

export function MembersPanel({
  members,
  serverId,
  meId,
  isOwner,
  isAdmin,
  onOpenDm,
}: {
  members: MemberSummary[]
  serverId: string | null
  meId: string | null
  isOwner: boolean
  isAdmin: boolean
  onOpenDm?: (userId: string) => void
}) {
  const queryClient = useQueryClient()
  const invalidate = () => {
    if (serverId) void queryClient.invalidateQueries({ queryKey: ['members', serverId] })
    void queryClient.invalidateQueries({ queryKey: ['bans', serverId] })
  }

  const changeRole = useMutation({
    mutationFn: (v: { userId: string; role: MemberSummary['role'] }) =>
      api.patch(`/api/servers/${serverId}/members/${v.userId}`, { role: v.role }),
    onSuccess: () => {
      toastSuccess('Роль обновлена')
      invalidate()
    },
    onError: (err) => toastError('Не удалось сменить роль', err instanceof ApiError ? err.message : undefined),
  })

  const kick = useMutation({
    mutationFn: (userId: string) => api.del(`/api/servers/${serverId}/members/${userId}`),
    onSuccess: () => {
      toastSuccess('Участник исключён')
      invalidate()
    },
    onError: (err) => toastError('Не удалось исключить участника', err instanceof ApiError ? err.message : undefined),
  })

  const ban = useMutation({
    mutationFn: (userId: string) => api.post(`/api/servers/${serverId}/bans`, { userId }),
    onSuccess: () => {
      toastSuccess('Участник заблокирован')
      invalidate()
    },
    onError: (err) => toastError('Не удалось заблокировать участника', err instanceof ApiError ? err.message : undefined),
  })

  const canModerate = isOwner || isAdmin

  return (
    <section aria-label="Участники" style={{ display: 'grid', gap: 8 }}>
      <h3 style={{ margin: 0, fontSize: 12, color: 'var(--lc-text-dim)', textTransform: 'uppercase', letterSpacing: 0.4 }}>
        Участники — {members.length}
      </h3>
      {members.length === 0 ? (
        <p style={{ fontSize: 13, color: 'var(--lc-text-dim)' }}>Пока пусто</p>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }}>
          {members.map((m) => {
            const isSelf = m.user_id === meId
            const isOwnerRow = isOwner && isSelf
            return (
              <li
                key={m.user_id}
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 10, background: 'var(--lc-panel)' }}
              >
                {m.avatar_url ? (
                  <img src={m.avatar_url} alt="" width={28} height={28} style={{ borderRadius: '50%', objectFit: 'cover' }} />
                ) : (
                  <span
                    aria-hidden
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: '50%',
                      display: 'grid',
                      placeItems: 'center',
                      background: 'var(--lc-panel-strong)',
                      fontSize: 12,
                      fontWeight: 600,
                      flexShrink: 0,
                    }}
                  >
                    {m.nickname.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 14 }}>
                  {m.nickname}
                  {isSelf ? <span style={{ color: 'var(--lc-text-dim)' }}> (вы)</span> : null}
                </span>
                <span
                  aria-label={m.presence === 'online' ? 'в сети' : m.presence === 'idle' ? 'нет активности' : 'не в сети'}
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: '50%',
                    background: m.presence === 'online' ? '#3fce8b' : m.presence === 'idle' ? '#e8b64c' : '#6b7280',
                    flexShrink: 0,
                  }}
                />
                {m.role === 'admin' ? <GlassBadge>админ</GlassBadge> : null}
                {!isSelf && onOpenDm ? (
                  <GlassButton size="sm" onClick={() => onOpenDm(m.user_id)} aria-label={`Написать ${m.nickname}`}>
                    ✉
                  </GlassButton>
                ) : null}
                {canModerate && serverId && !isSelf ? (
                  <GlassMenu>
                    <GlassMenuTrigger aria-label={`Действия для участника ${m.nickname}`} className="h-8 px-3 text-[13px]">
                      ⋯
                    </GlassMenuTrigger>
                    <GlassMenuContent align="end">
                      <GlassMenuItem
                        onSelect={() =>
                          changeRole.mutate({ userId: m.user_id, role: m.role === 'admin' ? 'member' : 'admin' })
                        }
                      >
                        {m.role === 'admin' ? 'Сделать участником' : 'Сделать админом'}
                      </GlassMenuItem>
                      <GlassMenuSeparator />
                      <GlassMenuItem
                        destructive
                        onSelect={() => {
                          if (window.confirm(`Исключить ${m.nickname} из сервера?`)) kick.mutate(m.user_id)
                        }}
                      >
                        Исключить
                      </GlassMenuItem>
                      <GlassMenuItem
                        destructive
                        onSelect={() => {
                          if (window.confirm(`Заблокировать ${m.nickname} на этом сервере?`)) ban.mutate(m.user_id)
                        }}
                      >
                        Заблокировать
                      </GlassMenuItem>
                    </GlassMenuContent>
                  </GlassMenu>
                ) : null}
                {isOwnerRow ? <span style={{ fontSize: 11, color: 'var(--lc-text-dim)' }}>владелец</span> : null}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
