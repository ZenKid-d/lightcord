import type { WsServerFrame } from '@/api/types'

// Чистый редьюсер WS-событий для realtime-фич (S4/S5): порядок, дедупликация по id.
// Вынесен отдельно от транспорта (ws.ts) — тестируется vitest без сети.

export interface MessageLike {
  id: string
  channel_id: string | null
  dm_thread_id: string | null
  created_at: string
  [key: string]: unknown
}

export interface RealtimeState<M extends MessageLike = MessageLike> {
  /** Сообщения по каналу/DM, отсортированы по (created_at, id): старые сверху. */
  byScope: Record<string, M[]>
  /** Множество уже виденных id — для дедупликации resync/повторов. */
  seen: Set<string>
  needsResync: boolean
}

export function scopeKey(channelId: string | null, dmThreadId: string | null): string {
  return channelId ? `ch:${channelId}` : `dm:${dmThreadId ?? ''}`
}

function compareMessages(a: MessageLike, b: MessageLike): number {
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** Вставка с дедупликацией и сохранением порядка. Возвращает новый массив только при изменении. */
export function upsertMessage<M extends MessageLike>(list: readonly M[], next: M): M[] {
  const idx = list.findIndex((m) => m.id === next.id)
  if (idx >= 0) {
    if (list[idx] === next) return list as M[]
    const copy = list.slice()
    copy[idx] = next
    return copy
  }
  const copy = list.slice()
  let lo = 0
  let hi = copy.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (compareMessages(copy[mid], next) < 0) lo = mid + 1
    else hi = mid
  }
  copy.splice(lo, 0, next)
  return copy
}

export function removeMessage<M extends MessageLike>(list: readonly M[], id: string): M[] {
  if (!list.some((m) => m.id === id)) return list as M[]
  return list.filter((m) => m.id !== id)
}

export const realtimeInitialState: RealtimeState = {
  byScope: {},
  seen: new Set(),
  needsResync: false,
}

/** Применить один серверный кадр. Чистая функция: входной state не мутирует. */
export function applyWsFrame<M extends MessageLike>(
  state: RealtimeState<M>,
  frame: WsServerFrame,
): RealtimeState<M> {
  if (frame.type === 'resync') {
    // Пропущен кусок истории (лаги broadcast): клиент обязан пере-подгрузить.
    return state.needsResync ? state : { ...state, needsResync: true }
  }
  if (frame.type === 'error') return state

  const message =
    frame.type === 'message.created' || frame.type === 'message.updated' || frame.type === 'mention'
      ? (frame.message as unknown as M)
      : null
  if (message) {
    const key = scopeKey(message.channel_id, message.dm_thread_id)
    const isDuplicate = frame.type === 'message.created' && state.seen.has(message.id)
    const seen = new Set(state.seen)
    seen.add(message.id)
    const list = state.byScope[key] ?? []
    const nextList = isDuplicate ? list : upsertMessage(list, message)
    if (nextList === list && seen.size === state.seen.size && !state.needsResync) return state
    return { byScope: { ...state.byScope, [key]: nextList }, seen, needsResync: state.needsResync }
  }
  if (frame.type === 'message.deleted') {
    let changed = false
    const byScope: Record<string, M[]> = { ...state.byScope }
    for (const key of Object.keys(byScope)) {
      const next = removeMessage(byScope[key], frame.message_id)
      if (next !== byScope[key]) {
        byScope[key] = next
        changed = true
      }
    }
    if (!changed) return state
    return { ...state, byScope }
  }
  return state
}

/** Подсчёт непрочитанных: сколько сообщений новее lastReadAt в scope. */
export function countUnread<M extends MessageLike>(
  list: readonly M[],
  lastReadMessageId: string | null,
  lastReadAt: string | null,
): number {
  if (list.length === 0) return 0
  if (lastReadMessageId) {
    const idx = list.findIndex((m) => m.id === lastReadMessageId)
    if (idx >= 0) return list.length - idx - 1
  }
  if (lastReadAt) {
    return list.filter((m) => m.created_at > lastReadAt).length
  }
  return list.length
}
