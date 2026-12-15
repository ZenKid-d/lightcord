import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/api/client'
import type { MessageSummary } from '@/api/types'
import { GlassButton, GlassSearch } from '@/ui'
import { useLocale } from '@/i18n'

// Поиск сообщений (AC-17): GET /api/search?q=&scope=.
// Scope: по умолчанию все доступные каналы+DM; scope=server:{id} / scope=dm:{id}.
// Клик по результату → переход в канал/DM с подсветкой сообщения (highlightMessageId в ShellPage).
// NOTE: DTO ответа поиска заморожен как массив MessageSummary с channel/dm полями;
// если бэкенд отдаст {results:[]} — нормализуем толерантно.

export interface SearchHit extends MessageSummary {
  channel_name?: string
}

interface SearchResponse {
  results?: SearchHit[]
}

export function SearchDialog({
  scope,
  onJump,
  onClose,
}: {
  scope?: string | null
  onJump: (hit: SearchHit) => void
  onClose: () => void
}) {
  const { t, locale } = useLocale()
  const [query, setQuery] = useState('')
  const trimmed = query.trim()

  const searchQuery = useQuery<SearchHit[]>({
    queryKey: ['search', trimmed, scope ?? ''],
    enabled: trimmed.length >= 2,
    queryFn: async () => {
      const params = new URLSearchParams({ q: trimmed, limit: '30' })
      if (scope) params.set('scope', scope)
      const raw = await api.get<SearchHit[] | SearchResponse>(`/api/search?${params.toString()}`)
      return Array.isArray(raw) ? raw : (raw.results ?? [])
    },
  })

  const items = useMemo(
    () =>
      (searchQuery.data ?? []).map((m) => ({
        value: m.id,
        label: m.content.slice(0, 80),
        description: `${m.author_nickname} · ${new Date(m.created_at).toLocaleString(locale)}`,
        keywords: [m.author_nickname],
      })),
    [searchQuery.data],
  )

  const byId = useMemo(() => new Map((searchQuery.data ?? []).map((m) => [m.id, m])), [searchQuery.data])

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <GlassButton size="sm" onClick={onClose} aria-label={t('search.closeLabel')}>
          {t('search.close')}
        </GlassButton>
      </div>
      <GlassSearch
        label={t('search.label')}
        placeholder={t('search.placeholder')}
        layers={[
          {
            value: 'all',
            label: t('search.layerMessages'),
            icon: <span aria-hidden>⌕</span>,
            items,
          },
        ]}
        onQueryChange={setQuery}
        onAction={(item) => {
          const hit = byId.get(item.value)
          if (hit) onJump(hit)
        }}
        empty={trimmed.length >= 2 && !searchQuery.isLoading ? t('search.emptyNone') : t('search.emptySearching')}
      />
      {searchQuery.isError ? (
        <p role="alert" style={{ margin: 0, color: 'var(--lc-danger)', fontSize: 13 }}>
          {t('search.failed')}
        </p>
      ) : null}
      <div style={{ display: 'grid', gap: 2 }}>
        {(searchQuery.data ?? []).slice(0, 20).map((m) => (
          <button data-allow-raw
            key={m.id}
            type="button"
            onClick={() => onJump(m)}
            style={{
              textAlign: 'left',
              padding: '8px 10px',
              borderRadius: 10,
              background: 'transparent',
              border: '1px solid transparent',
              color: 'var(--lc-text)',
              cursor: 'pointer',
              fontSize: 13,
            }}
          >
            <strong>{m.author_nickname}</strong>{' '}
            <span style={{ color: 'var(--lc-text-dim)' }}>{new Date(m.created_at).toLocaleString(locale)}</span>
            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.content}</div>
          </button>
        ))}
      </div>
    </div>
  )
}
