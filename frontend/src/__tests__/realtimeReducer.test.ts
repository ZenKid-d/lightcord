import { describe, expect, it } from 'vitest'
import {
  applyWsFrame,
  countUnread,
  realtimeInitialState,
  scopeKey,
  upsertMessage,
  type MessageLike,
} from '@/state/realtimeReducer'
import type { WsServerFrame } from '@/api/types'

function msg(id: string, createdAt: string, overrides: Record<string, unknown> = {}): MessageLike & Record<string, unknown> {
  return {
    id,
    channel_id: 'ch1',
    dm_thread_id: null,
    created_at: createdAt,
    content: `текст ${id}`,
    ...overrides,
  }
}

function created(m: MessageLike): WsServerFrame {
  return { type: 'message.created', message: m as never }
}

describe('realtimeReducer', () => {
  it('вставляет по порядку (created_at, id) и дедуплицирует повторные created', () => {
    let s = { ...realtimeInitialState, seen: new Set<string>() }
    s = applyWsFrame(s, created(msg('b', '2026-01-01T00:00:02Z')))
    s = applyWsFrame(s, created(msg('a', '2026-01-01T00:00:01Z')))
    s = applyWsFrame(s, created(msg('b', '2026-01-01T00:00:02Z'))) // дубль
    const list = s.byScope[scopeKey('ch1', null)]
    expect(list.map((m) => m.id)).toEqual(['a', 'b'])
    expect(s.seen.has('b')).toBe(true)
  })

  it('message.updated правит на месте, message.deleted удаляет', () => {
    let s = { ...realtimeInitialState, seen: new Set<string>() }
    s = applyWsFrame(s, created(msg('a', '2026-01-01T00:00:01Z')))
    const updated = msg('a', '2026-01-01T00:00:01Z', { content: 'новое' })
    s = applyWsFrame(s, { type: 'message.updated', message: updated as never })
    expect((s.byScope[scopeKey('ch1', null)][0] as unknown as Record<string, unknown>).content).toBe('новое')
    s = applyWsFrame(s, { type: 'message.deleted', message_id: 'a' })
    expect(s.byScope[scopeKey('ch1', null)]).toHaveLength(0)
  })

  it('resync выставляет needsResync и не теряет данные', () => {
    let s = { ...realtimeInitialState, seen: new Set<string>() }
    s = applyWsFrame(s, created(msg('a', '2026-01-01T00:00:01Z')))
    s = applyWsFrame(s, { type: 'resync' })
    expect(s.needsResync).toBe(true)
    expect(s.byScope[scopeKey('ch1', null)]).toHaveLength(1)
  })

  it('upsertMessage идемпотентен при том же объекте', () => {
    const m = msg('a', '2026-01-01T00:00:01Z')
    const list = [m]
    expect(upsertMessage(list, m)).toBe(list)
  })

  it('countUnread считает новее lastRead (по id и по времени)', () => {
    const list = [msg('a', '2026-01-01T00:00:01Z'), msg('b', '2026-01-01T00:00:02Z'), msg('c', '2026-01-01T00:00:03Z')]
    expect(countUnread(list, 'a', null)).toBe(2)
    expect(countUnread(list, null, '2026-01-01T00:00:02Z')).toBe(1)
    expect(countUnread(list, 'nope', null)).toBe(3)
    expect(countUnread([], null, null)).toBe(0)
  })
})
