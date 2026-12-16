import React, { useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import type { MessageSummary } from '@/api/types'
import { useRealtimeStore } from '@/state/realtimeStore'
import { useWsStore } from '@/api/ws'
import { GlassButton, toastError } from '@/ui'
import { useLocale } from '@/i18n'

const EMOJI_PICKER = ['👍', '👍🏽', '❤️', '🔥', '😂', '👀', '🇷🇺', '👨‍👩‍👧']

// Лента сообщений (S4, AC-13/14/15/16/24):
// - история постранично: ?limit=50&before=<cursor=(created_at,id)>, догрузка вверх по скроллу;
// - WS-подписка на топик канала/DM (sub при монтировании, unsub при размонтировании);
// - сообщения приходят кадрами message.created|updated|deleted в realtimeStore;
// - resync → перезагрузка первой страницы;
// - plain-text рендер (React экранирует), @упоминания подсвечиваются <mark>;
// - реакции: клик по бейджу тугллит свою реакцию (PUT/DELETE), пикер — по кнопке «Добавить реакцию»;
// - редактирование своего: inline-форма; удаление: автор/админ сервера/владелец delete-only (403 от сервера — честность тоста).

export interface MessageListProps {
  channelId?: string | null
  dmThreadId?: string | null
  scope: string
  meId: string | null
  canDeleteOthers?: boolean
  highlightMessageId?: string | null
}

interface MessagesPage {
  messages: MessageSummary[]
  next_cursor: string | null
}

export function renderContent(content: string, mentions: string[]) {
  const mentionSet = new Set(mentions)
  const parts = content.split(/(\s+)/)
  return parts.map((part, i) => {
    const name = part.replace(/^@/, '').replace(/[.,!?;:]+$/, '')
    if (part.startsWith('@') && mentionSet.has(name)) {
      return (
        <mark
          key={i}
          style={{ background: 'rgba(94,162,255,0.28)', color: 'inherit', borderRadius: 4, padding: '0 3px' }}
        >
          {part}
        </mark>
      )
    }
    return <span key={i}>{part}</span>
  })
}

function formatTime(iso: string, locale: string): string {
  const d = new Date(iso)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  return sameDay
    ? d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString(locale, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export function MessageList({ channelId, dmThreadId, scope, meId, canDeleteOthers = false, highlightMessageId }: MessageListProps) {
  const { t, locale } = useLocale()
  const byScope = useRealtimeStore((s) => s.byScope)
  const hydrate = useRealtimeStore((s) => s.hydrate)
  const needsResync = useRealtimeStore((s) => s.needsResync)
  const clearResync = useRealtimeStore((s) => s.clearResync)
  const messages = (byScope[scope] ?? []) as MessageSummary[]
  const bottomRef = useRef<HTMLDivElement>(null)
  const topSentinelRef = useRef<HTMLDivElement>(null)
  const queryClient = useQueryClient()

  const basePath = dmThreadId ? `/api/dms/${dmThreadId}/messages` : `/api/channels/${channelId}/messages`
  const queryKey = dmThreadId ? ['dm-messages', dmThreadId] : ['messages', channelId]

  const query = useQuery<MessagesPage>({
    queryKey,
    queryFn: () => api.get<MessagesPage>(`${basePath}?limit=50`),
    enabled: Boolean(channelId || dmThreadId),
  })

  const loadOlder = async () => {
    const first = messages[0]
    if (!first || query.isFetching) return
    const cursor = `${first.created_at}|${first.id}`
    try {
      const page = await api.get<MessagesPage>(`${basePath}?limit=50&before=${encodeURIComponent(cursor)}`)
      if (page.messages.length === 0) return
      const all = [...page.messages, ...messages]
      hydrate(scope, all)
    } catch {
      toastError(t('messages.loadOlderFailed'))
    }
  }

  // WS-подписка на топик канала/DM + resync-обработка.
  useEffect(() => {
    const send = useWsStore.getState().send
    if (channelId) send({ type: 'sub', topic: { type: 'channel', id: channelId } })
    if (dmThreadId) send({ type: 'sub', topic: { type: 'dm', id: dmThreadId } })
    return () => {
      if (channelId) send({ type: 'unsub', topic: { type: 'channel', id: channelId } })
      if (dmThreadId) send({ type: 'unsub', topic: { type: 'dm', id: dmThreadId } })
    }
  }, [channelId, dmThreadId])

  useEffect(() => {
    if (query.data) hydrate(scope, query.data.messages)
  }, [query.data, scope, hydrate])

  useEffect(() => {
    if (needsResync) {
      clearResync()
      void queryClient.invalidateQueries({ queryKey })
    }
  }, [needsResync, clearResync, queryClient, queryKey])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, channelId, dmThreadId])

  // Догрузка вверх: IntersectionObserver на верхнем сентинеле.
  useEffect(() => {
    const el = topSentinelRef.current
    if (!el) return
    const ob = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void loadOlder()
      },
      { rootMargin: '240px' },
    )
    ob.observe(el)
    return () => ob.disconnect()
    // loadOlder замыкается на messages — пересоздаём observer при смене длины.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length])

  useEffect(() => {
    if (!highlightMessageId) return
    const el = document.getElementById(`msg-${highlightMessageId}`)
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [highlightMessageId, messages.length])

  if (query.isLoading) return <p style={{ color: 'var(--lc-text-dim)', fontSize: 14 }}>{t('messages.loading')}</p>
  if (query.isError) {
    return (
      <div style={{ display: 'grid', gap: 8 }}>
        <p style={{ color: 'var(--lc-danger)', fontSize: 14 }}>{t('messages.loadFailed')}</p>
        <GlassButton size="sm" onClick={() => void query.refetch()}>
          {t('common.retry')}
        </GlassButton>
      </div>
    )
  }

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div ref={topSentinelRef} aria-hidden style={{ height: 1 }} />
      {messages.length === 0 ? (
        <p style={{ color: 'var(--lc-text-dim)', fontSize: 14 }}>{t('messages.empty')}</p>
      ) : null}
      {messages.map((m) => (
        <MessageRow
          key={m.id}
          message={m}
          meId={meId}
          canDeleteOthers={canDeleteOthers}
          channelId={channelId ?? null}
          dmThreadId={dmThreadId ?? null}
          highlighted={highlightMessageId === m.id}
          queryKey={queryKey}
          t={t}
          locale={locale}
        />
      ))}
      <div ref={bottomRef} />
    </div>
  )
}

function MessageRow({
  message: m,
  meId,
  canDeleteOthers,
  channelId,
  dmThreadId,
  highlighted,
  queryKey,
  t,
  locale,
}: {
  message: MessageSummary
  meId: string | null
  canDeleteOthers: boolean
  channelId: string | null
  dmThreadId: string | null
  highlighted: boolean
  queryKey: unknown[]
  t: (path: string, params?: Record<string, string | number>) => string
  locale: string
}) {
  const queryClient = useQueryClient()
  const mine = Boolean(meId && m.author_id === meId)

  const toggleReaction = async (emoji: string) => {
    try {
      if (m.mine_reactions.includes(emoji)) {
        await api.del(`/api/messages/${m.id}/reactions/${encodeURIComponent(emoji)}`)
      } else {
        await api.put(`/api/messages/${m.id}/reactions/${encodeURIComponent(emoji)}`)
      }
    } catch {
      toastError(t('messages.reactionFailed'))
    }
    void queryClient.invalidateQueries({ queryKey })
  }

  const remove = async () => {
    if (!window.confirm(t('messages.deleteConfirm'))) return
    try {
      await api.del(`/api/messages/${m.id}`)
    } catch {
      toastError(t('messages.deleteFailed'))
    }
    void queryClient.invalidateQueries({ queryKey })
  }

  return (
    <article
      id={`msg-${m.id}`}
      style={{
        display: 'grid',
        gap: 2,
        padding: highlighted ? '6px 8px' : undefined,
        borderRadius: highlighted ? 10 : undefined,
        background: highlighted ? 'rgba(94,162,255,0.16)' : undefined,
      }}
    >
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 14 }}>{m.author_nickname}</strong>
        <time style={{ fontSize: 11, color: 'var(--lc-text-dim)' }} dateTime={m.created_at}>
          {formatTime(m.created_at, locale)}
        </time>
        {m.edited_at ? <span style={{ fontSize: 11, color: 'var(--lc-text-dim)' }}>{t('messages.edited')}</span> : null}
        {mine ? (
          <InlineEditor message={m} queryKey={queryKey} t={t} />
        ) : null}
        {mine || canDeleteOthers ? (
          <GlassButton size="sm" onClick={() => void remove()} aria-label={t('messages.deleteConfirm')}>
            {t('messages.delete')}
          </GlassButton>
        ) : null}
      </div>
      <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {renderContent(m.content, m.mentions)}
      </p>
      {m.attachments?.length ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
          {m.attachments.map((a) =>
            a.inline_kind ? (
              <a key={a.id} href={a.url} target="_blank" rel="noreferrer">
                <img
                  src={a.thumb_url ?? a.url}
                  alt={a.file_name}
                  loading="lazy"
                  style={{ maxWidth: 320, maxHeight: 240, borderRadius: 12, objectFit: 'cover' }}
                />
              </a>
            ) : (
              <a key={a.id} href={a.url} style={{ color: 'var(--lc-accent)', fontSize: 13 }}>
                {a.file_name} ({new Intl.NumberFormat(locale).format(Math.max(1, Math.round(a.size_bytes / 1024)))} {t('messages.kb')})
              </a>
            ),
          )}
        </div>
      ) : null}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {Object.entries(m.reactions).map(([emoji, count]) => (
          <button data-allow-raw
            key={emoji}
            type="button"
            onClick={() => void toggleReaction(emoji)}
            aria-pressed={m.mine_reactions.includes(emoji)}
            style={{
              fontSize: 12,
              padding: '2px 8px',
              borderRadius: 999,
              cursor: 'pointer',
              color: 'var(--lc-text)',
              background: 'var(--lc-panel-strong)',
              border: m.mine_reactions.includes(emoji) ? '1px solid var(--lc-accent)' : '1px solid var(--lc-border)',
            }}
          >
            {emoji} {count}
          </button>
        ))}
        <ReactionPicker onPick={(emoji) => void toggleReaction(emoji)} messageId={m.id} t={t} />
        <span style={{ fontSize: 11, color: 'var(--lc-text-dim)' }}>
          {t('messages.channelDebug', { channelId: channelId ?? '', dmThreadId: dmThreadId ?? '' })}
        </span>
      </div>
    </article>
  )
}

function InlineEditor({ message, queryKey, t }: { message: MessageSummary; queryKey: unknown[]; t: (path: string, params?: Record<string, string | number>) => string }) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = React.useState(false)
  const [value, setValue] = React.useState(message.content)

  if (!editing) {
    return (
      <GlassButton size="sm" onClick={() => { setValue(message.content); setEditing(true) }} aria-label={t('messages.editLabel')}>
        {t('messages.edit')}
      </GlassButton>
    )
  }
  return (
    <form
      style={{ display: 'flex', gap: 6, flexWrap: 'wrap', width: '100%' }}
      onSubmit={async (e) => {
        e.preventDefault()
        try {
          await api.patch(`/api/messages/${message.id}`, { content: value.trim() || message.content })
          setEditing(false)
          void queryClient.invalidateQueries({ queryKey })
        } catch {
          toastError(t('messages.editFailed'))
        }
      }}
    >
      <input data-allow-raw
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label={t('messages.messageTextLabel')}
        style={{ flex: 1, minWidth: 160, padding: '6px 10px', borderRadius: 10, background: 'var(--lc-panel-strong)', color: 'var(--lc-text)', border: '1px solid var(--lc-border)' }}
      />
      <GlassButton size="sm" type="submit">{t('messages.save')}</GlassButton>
      <GlassButton size="sm" type="button" onClick={() => setEditing(false)}>{t('common.cancel')}</GlassButton>
    </form>
  )
}

function ReactionPicker({ onPick, messageId, t }: { onPick: (emoji: string) => void; messageId: string; t: (path: string, params?: Record<string, string | number>) => string }) {
  const [open, setOpen] = React.useState(false)
  if (!open) {
    return (
      <GlassButton size="sm" onClick={() => setOpen(true)} aria-label={t('messages.addReactionLabel', { id: messageId.slice(0, 6) })}>
        {t('messages.addReaction')}
      </GlassButton>
    )
  }
  return (
    <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }} role="group" aria-label={t('messages.pickReaction')}>
      {EMOJI_PICKER.map((emoji) => (
        <button data-allow-raw
          key={emoji}
          type="button"
          onClick={() => { onPick(emoji); setOpen(false) }}
          style={{ fontSize: 16, padding: '2px 6px', borderRadius: 8, background: 'var(--lc-panel-strong)', border: '1px solid var(--lc-border)', cursor: 'pointer' }}
        >
          {emoji}
        </button>
      ))}
    </span>
  )
}

