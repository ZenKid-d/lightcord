import type { ChannelSummary } from '@/api/types'
import { GlassBadge } from '@/ui'

// Список каналов сервера (S3). Текстовые и голосовые — секциями; непрочитанные — бейджами.
export function ChannelList({
  channels,
  activeChannelId,
  onSelect,
}: {
  channels: ChannelSummary[]
  activeChannelId: string | null
  onSelect: (channelId: string) => void
}) {
  const text = channels.filter((c) => c.kind === 'text')
  const voice = channels.filter((c) => c.kind === 'voice')

  const row = (c: ChannelSummary) => {
    const active = c.id === activeChannelId
    return (
      <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <button data-allow-raw
          type="button"
          onClick={() => onSelect(c.id)}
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
        </button>
        {c.mentions > 0 ? <GlassBadge>{c.mentions > 99 ? '99+' : String(c.mentions)}</GlassBadge> : null}
        {c.unread > 0 && c.mentions === 0 ? (
          <span style={{ fontSize: 11, color: 'var(--lc-text-dim)' }}>{c.unread > 99 ? '99+' : c.unread}</span>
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
