import type { ServerSummary } from '@/api/types'
import { useT } from '@/i18n'

// Левая рельса серверов (S3 наполнит данными; здесь — типизированный скелет).
// Панели — обычные элементы, стекло — только у контролов (правила layout.md).

export interface ServerRailProps {
  servers: ServerSummary[]
  activeServerId: string | null
  onSelect: (serverId: string) => void
  onCreate: () => void
}

export function ServerRail({ servers, activeServerId, onSelect, onCreate }: ServerRailProps) {
  const t = useT()
  return (
    <nav aria-label={t('servers.railLabel')} data-testid="server-rail" style={{ display: 'grid', gap: 8, justifyItems: 'center', padding: 8 }}>
      {servers.map((s) => {
        const active = s.id === activeServerId
        return (
          <span key={s.id} style={{ position: 'relative', display: 'inline-block' }}>
          <button data-allow-raw
            type="button"
            onClick={() => onSelect(s.id)}
            aria-label={s.name}
            aria-current={active ? 'true' : undefined}
            style={{
              width: 48,
              height: 48,
              borderRadius: 16,
              border: active ? '2px solid var(--lc-accent)' : '1px solid var(--lc-border)',
              background: 'var(--lc-panel)',
              color: 'var(--lc-text)',
              cursor: 'pointer',
              display: 'grid',
              placeItems: 'center',
              fontWeight: 600,
            }}
          >
            {s.icon_url ? (
              <img src={s.icon_url} alt="" width={48} height={48} style={{ borderRadius: 16, objectFit: 'cover' }} />
            ) : (
              s.name.slice(0, 1).toUpperCase()
            )}
          </button>
          {s.unread_mentions > 0 ? (
            <span
              aria-label={t('servers.mentionsBadge', { count: s.unread_mentions })}
              style={{
                position: 'absolute',
                right: -4,
                bottom: -4,
                minWidth: 18,
                height: 18,
                padding: '0 5px',
                borderRadius: 999,
                background: 'var(--lc-danger)',
                color: '#fff',
                fontSize: 11,
                fontWeight: 700,
                display: 'grid',
                placeItems: 'center',
              }}
            >
              {s.unread_mentions > 99 ? '99+' : s.unread_mentions}
            </span>
          ) : null}
          </span>
        )
      })}
      <button data-allow-raw
        type="button"
        onClick={onCreate}
        aria-label={t('servers.create')}
        style={{
          width: 48,
          height: 48,
          borderRadius: 16,
          border: '1px dashed var(--lc-border)',
          background: 'transparent',
          color: 'var(--lc-text-dim)',
          cursor: 'pointer',
          fontSize: 22,
          lineHeight: 1,
        }}
      >
        +
      </button>
    </nav>
  )
}
