import type { MemberSummary } from '@/api/types'
import { GlassBadge } from '@/ui'

// Панель участников сервера: аватар, ник, роль, presence.
export function MembersPanel({ members }: { members: MemberSummary[] }) {
  return (
    <section aria-label="Участники">
      <h3 style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--lc-text-dim)', textTransform: 'uppercase', letterSpacing: 0.4 }}>
        Участники — {members.length}
      </h3>
      {members.length === 0 ? (
        <p style={{ fontSize: 13, color: 'var(--lc-text-dim)' }}>Пока пусто</p>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }}>
          {members.map((m) => (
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
                  }}
                >
                  {m.nickname.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 14 }}>
                {m.nickname}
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
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
