import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'
import type { DmThreadSummary, PublicUser } from '@/api/types'
import { useUnreadStore } from '@/state/unreadStore'
import { GlassButton, GlassInput, toastError, toastSuccess } from '@/ui'

// Личные сообщения (AC-19): список DM, создание по поиску пользователя, тред = MessageList+Composer.
// GET /api/dms → DmThreadSummary[]; POST /api/dms {userId} идемпотентно возвращает тред;
// поиск людей: GET /api/users/search?q= (seссия обязательна, лимит 20).

export function DmPanel({
  activeDmId,
  onSelect,
}: {
  activeDmId: string | null
  onSelect: (dmId: string, peer: PublicUser) => void
}) {
  const queryClient = useQueryClient()
  const dmUnread = useUnreadStore((s) => s.dms)
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(search.trim()), 300)
    return () => window.clearTimeout(t)
  }, [search])

  const dmsQuery = useQuery<DmThreadSummary[]>({
    queryKey: ['dms'],
    queryFn: () => api.get<DmThreadSummary[]>('/api/dms'),
  })

  const userSearch = useQuery<PublicUser[]>({
    queryKey: ['user-search', debounced],
    enabled: debounced.length >= 2,
    queryFn: () => api.get<PublicUser[]>(`/api/users/search?q=${encodeURIComponent(debounced)}`),
  })

  const createDm = useMutation({
    mutationFn: (userId: string) => api.post<DmThreadSummary>('/api/dms', { userId }),
    onSuccess: (thread) => {
      toastSuccess('Диалог открыт')
      void queryClient.invalidateQueries({ queryKey: ['dms'] })
      onSelect(thread.id, thread.peer)
    },
    onError: (err) => toastError('Не удалось открыть диалог', err instanceof ApiError ? err.message : undefined),
  })

  const threads = useMemo(() => dmsQuery.data ?? [], [dmsQuery.data])
  const people = useMemo(() => userSearch.data ?? [], [userSearch.data])

  return (
    <section aria-label="Личные сообщения" style={{ display: 'grid', gap: 10 }}>
      <h3 style={{ margin: 0, fontSize: 12, color: 'var(--lc-text-dim)', textTransform: 'uppercase', letterSpacing: 0.4 }}>
        Личные сообщения
      </h3>

      <GlassInput
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Найти человека по нику…"
        aria-label="Поиск пользователя для DM"
        className="w-full"
      />

      {debounced.length >= 2 ? (
        <div style={{ display: 'grid', gap: 4 }}>
          {userSearch.isLoading ? <p style={{ margin: 0, fontSize: 13, color: 'var(--lc-text-dim)' }}>Ищем…</p> : null}
          {people.map((u) => (
            <div key={u.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ flex: 1, fontSize: 14 }}>{u.nickname}</span>
              <GlassButton size="sm" disabled={createDm.isPending} onClick={() => createDm.mutate(u.id)}>
                Написать
              </GlassButton>
            </div>
          ))}
          {!userSearch.isLoading && people.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13, color: 'var(--lc-text-dim)' }}>Никого не нашлось</p>
          ) : null}
        </div>
      ) : null}

      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }}>
        {threads.map((t) => {
          const active = t.id === activeDmId
          const unread = t.unread || dmUnread[t.id]?.unread || 0
          return (
            <li key={t.id}>
              <button data-allow-raw
                type="button"
                onClick={() => onSelect(t.id, t.peer)}
                aria-current={active ? 'true' : undefined}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  padding: '8px 10px',
                  borderRadius: 10,
                  border: active ? '1px solid var(--lc-accent)' : '1px solid transparent',
                  background: active ? 'var(--lc-panel-strong)' : 'transparent',
                  color: 'var(--lc-text)',
                  cursor: 'pointer',
                  display: 'flex',
                  gap: 8,
                  alignItems: 'center',
                  fontSize: 14,
                }}
              >
                <span
                  aria-label={t.peer.presence === 'online' ? 'в сети' : t.peer.presence === 'idle' ? 'нет активности' : 'не в сети'}
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: '50%',
                    background: t.peer.presence === 'online' ? '#3fce8b' : t.peer.presence === 'idle' ? '#e8b64c' : '#6b7280',
                    flexShrink: 0,
                  }}
                />
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.peer.nickname}</span>
                {unread > 0 ? (
                  <span style={{ fontSize: 11, padding: '1px 7px', borderRadius: 999, background: 'var(--lc-accent)', color: '#fff' }}>
                    {unread > 99 ? '99+' : unread}
                  </span>
                ) : null}
              </button>
            </li>
          )
        })}
      </ul>
      {threads.length === 0 && !dmsQuery.isLoading ? (
        <p style={{ margin: 0, fontSize: 13, color: 'var(--lc-text-dim)' }}>Диалогов пока нет. Найдите человека выше.</p>
      ) : null}
      {dmsQuery.isError ? <p role="alert" style={{ margin: 0, color: 'var(--lc-danger)', fontSize: 13 }}>Не удалось загрузить диалоги.</p> : null}
    </section>
  )
}
