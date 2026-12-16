import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'
import type { MemberSummary } from '@/api/types'
import { GlassBadge, GlassButton, GlassMenu, GlassMenuContent, GlassMenuItem, GlassMenuSeparator, GlassMenuTrigger, toastError, toastSuccess } from '@/ui'
import { useT } from '@/i18n'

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
  const t = useT()
  const queryClient = useQueryClient()
  const invalidate = () => {
    if (serverId) void queryClient.invalidateQueries({ queryKey: ['members', serverId] })
    void queryClient.invalidateQueries({ queryKey: ['bans', serverId] })
  }

  const changeRole = useMutation({
    mutationFn: (v: { userId: string; role: MemberSummary['role'] }) =>
      api.patch(`/api/servers/${serverId}/members/${v.userId}`, { role: v.role }),
    onSuccess: () => {
      toastSuccess(t('members.roleUpdated'))
      invalidate()
    },
    onError: (err) => toastError(t('members.roleFailed'), err instanceof ApiError ? err.message : undefined),
  })

  const kick = useMutation({
    mutationFn: (userId: string) => api.del(`/api/servers/${serverId}/members/${userId}`),
    onSuccess: () => {
      toastSuccess(t('members.kicked'))
      invalidate()
    },
    onError: (err) => toastError(t('members.kickFailed'), err instanceof ApiError ? err.message : undefined),
  })

  const ban = useMutation({
    mutationFn: (userId: string) => api.post(`/api/servers/${serverId}/bans`, { userId }),
    onSuccess: () => {
      toastSuccess(t('members.banned'))
      invalidate()
    },
    onError: (err) => toastError(t('members.banFailed'), err instanceof ApiError ? err.message : undefined),
  })

  const canModerate = isOwner || isAdmin

  return (
    <section aria-label={t('members.title')} data-testid="members-panel" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8, minWidth: 0 }}>
      <h3 style={{ margin: 0, minWidth: 0, overflowWrap: 'anywhere', fontSize: 12, color: 'var(--lc-text-dim)', textTransform: 'uppercase', letterSpacing: 0.4 }}>
        {t('members.title')} — {members.length}
      </h3>
      {members.length === 0 ? (
        <p style={{ fontSize: 13, color: 'var(--lc-text-dim)' }}>{t('members.empty')}</p>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }}>
          {members.map((m) => {
            const isSelf = m.user_id === meId
            const isOwnerRow = isOwner && isSelf
            return (
              <li
                key={m.user_id}
                // minWidth 0 + перенос: в узкой панели бейдж роли и метки уходят
                // на вторую строку, а ник не сжимается в точку (см. ник ниже).
                style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 10, background: 'var(--lc-panel)', minWidth: 0, overflow: 'hidden' }}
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
                <span style={{ flex: 1, minWidth: 72, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 14 }}>
                  {m.nickname}
                  {isSelf ? <span style={{ color: 'var(--lc-text-dim)' }}> {t('members.youMark')}</span> : null}
                </span>
                <span
                  aria-label={m.presence === 'online' ? t('presence.online') : m.presence === 'idle' ? t('presence.idle') : t('presence.offline')}
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: '50%',
                    background: m.presence === 'online' ? '#3fce8b' : m.presence === 'idle' ? '#e8b64c' : '#6b7280',
                    flexShrink: 0,
                  }}
                />
                {m.role === 'admin' ? (
                  // maxWidth + clip: бейдж стеклянный и не сжимается сам, в узкой панели он
                  // должен обрезаться, а не растягивать строку участника.
                  <span style={{ flexShrink: 1, minWidth: 0, display: 'inline-flex', maxWidth: '100%', overflow: 'hidden' }}>
                    <GlassBadge>{t('members.adminBadge')}</GlassBadge>
                  </span>
                ) : null}
                {!isSelf && onOpenDm ? (
                  <GlassButton size="sm" onClick={() => onOpenDm(m.user_id)} aria-label={t('members.writeTo', { nickname: m.nickname })}>
                    ✉
                  </GlassButton>
                ) : null}
                {canModerate && serverId && !isSelf ? (
                  <GlassMenu>
                    <GlassMenuTrigger aria-label={t('members.memberActions', { nickname: m.nickname })} className="h-8 px-3 text-[13px]">
                      ⋯
                    </GlassMenuTrigger>
                    <GlassMenuContent align="end">
                      <GlassMenuItem
                        onSelect={() =>
                          changeRole.mutate({ userId: m.user_id, role: m.role === 'admin' ? 'member' : 'admin' })
                        }
                      >
                        {m.role === 'admin' ? t('members.makeMember') : t('members.makeAdmin')}
                      </GlassMenuItem>
                      <GlassMenuSeparator />
                      <GlassMenuItem
                        destructive
                        onSelect={() => {
                          if (window.confirm(t('members.kickConfirm', { nickname: m.nickname }))) kick.mutate(m.user_id)
                        }}
                      >
                        {t('members.kick')}
                      </GlassMenuItem>
                      <GlassMenuItem
                        destructive
                        onSelect={() => {
                          if (window.confirm(t('members.banConfirm', { nickname: m.nickname }))) ban.mutate(m.user_id)
                        }}
                      >
                        {t('members.ban')}
                      </GlassMenuItem>
                    </GlassMenuContent>
                  </GlassMenu>
                ) : null}
                {isOwnerRow ? <span style={{ fontSize: 11, color: 'var(--lc-text-dim)', flexShrink: 0 }}>{t('members.ownerBadge')}</span> : null}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
