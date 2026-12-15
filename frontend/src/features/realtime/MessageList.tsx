import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/api/client'
import type { MessageSummary } from '@/api/types'
import { useRealtimeStore } from '@/state/realtimeStore'
import { GlassButton } from '@/ui'

// Скелет ленты сообщений (S4): история постранично (before=cursor), реплики по WS.
// Текст рендерится как plain text (React экранирует) — markdown/XSS-риска нет.

interface MessagesPage {
  messages: MessageSummary[]
  next_cursor: string | null
}

function renderContent(content: string, mentions: string[]) {
  // Подсветка @ник: разбиваем по словам, упоминания — <mark>.
  const mentionSet = new Set(mentions)
  const parts = content.split(/(\s+)/)
  return parts.map((part, i) => {
    const name = part.replace(/^@/, '').replace(/[.,!?;:]+$/, '')
    if (part.startsWith('@') && mentionSet.has(name)) {
      return (
        <mark
          key={i}
          style={{
            background: 'rgba(94,162,255,0.28)',
            color: 'inherit',
            borderRadius: 4,
            padding: '0 3px',
          }}
        >
          {part}
        </mark>
      )
    }
    return <span key={i}>{part}</span>
  })
}

export function MessageList({ channelId, scope }: { channelId: string; scope: string }) {
  const byScope = useRealtimeStore((s) => s.byScope)
  const hydrate = useRealtimeStore((s) => s.hydrate)
  const messages = (byScope[scope] ?? []) as MessageSummary[]
  const bottomRef = useRef<HTMLDivElement>(null)

  const query = useQuery<MessagesPage>({
    queryKey: ['messages', channelId],
    queryFn: () => api.get<MessagesPage>(`/api/channels/${channelId}/messages?limit=50`),
  })

  useEffect(() => {
    if (query.data) hydrate(scope, query.data.messages)
  }, [query.data, scope, hydrate])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length])

  if (query.isLoading) return <p style={{ color: 'var(--lc-text-dim)', fontSize: 14 }}>Загружаем сообщения…</p>
  if (query.isError) {
    return (
      <div style={{ display: 'grid', gap: 8 }}>
        <p style={{ color: 'var(--lc-danger)', fontSize: 14 }}>Не удалось загрузить сообщения.</p>
        <GlassButton size="sm" onClick={() => void query.refetch()}>
          Повторить
        </GlassButton>
      </div>
    )
  }
  if (messages.length === 0) {
    return <p style={{ color: 'var(--lc-text-dim)', fontSize: 14 }}>Сообщений пока нет. Напишите первое.</p>
  }

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {messages.map((m) => (
        <article key={m.id} style={{ display: 'grid', gap: 2 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
            <strong style={{ fontSize: 14 }}>{m.author_nickname}</strong>
            <time style={{ fontSize: 11, color: 'var(--lc-text-dim)' }} dateTime={m.created_at}>
              {new Date(m.created_at).toLocaleString('ru-RU')}
            </time>
            {m.edited_at ? <span style={{ fontSize: 11, color: 'var(--lc-text-dim)' }}>(изменено)</span> : null}
          </div>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {renderContent(m.content, m.mentions)}
          </p>
          {m.attachments?.length ? (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
              {m.attachments.map((a) =>
                a.inline_kind ? (
                  <img
                    key={a.id}
                    src={a.url}
                    alt={a.file_name}
                    style={{ maxWidth: 320, maxHeight: 240, borderRadius: 12, objectFit: 'cover' }}
                  />
                ) : (
                  <a key={a.id} href={a.url} style={{ color: 'var(--lc-accent)', fontSize: 13 }}>
                    {a.file_name} ({Math.max(1, Math.round(a.size_bytes / 1024))} КБ)
                  </a>
                ),
              )}
            </div>
          ) : null}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {Object.entries(m.reactions).map(([emoji, count]) => (
              <span
                key={emoji}
                style={{
                  fontSize: 12,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'var(--lc-panel-strong)',
                  border: m.mine_reactions.includes(emoji) ? '1px solid var(--lc-accent)' : '1px solid var(--lc-border)',
                }}
              >
                {emoji} {count}
              </span>
            ))}
          </div>
        </article>
      ))}
      <div ref={bottomRef} />
    </div>
  )
}
