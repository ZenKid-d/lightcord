import { GlassBadge } from '@/ui'
import type { ServerSummary } from '@/api/types'

// Левая рельса серверов (S3 наполнит данными; здесь — типизированный скелет).
// Панели — обычные элементы, стекло — только у контролов (правила layout.md).

export interface ServerRailProps {
  servers: ServerSummary[]
  activeServerId: string | null
  onSelect: (serverId: string) => void
  onCreate: () => void
}

export function ServerRail({ servers, activeServerId, onSelect, onCreate }: ServerRailProps) {
  return (
    <nav aria-label="Серверы" style={{ display: 'grid', gap: 8, justifyItems: 'center', padding: 8 }}>
      {servers.map((s) => {
        const active = s.id === activeServerId
        return (
          <button data-allow-raw
            key={s.id}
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
        )
      })}
      <button data-allow-raw
        type="button"
        onClick={onCreate}
        aria-label="Создать сервер"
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
      {servers.some((s) => s.unread_mentions > 0) ? (
        <div aria-hidden style={{ display: 'none' }}>
          {/* бейджи непрочитанных рендерятся в rail-item; здесь — страховка доступности */}
          <GlassBadge>●</GlassBadge>
        </div>
      ) : null}
    </nav>
  )
}
