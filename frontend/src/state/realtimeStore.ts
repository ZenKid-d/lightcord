import { create } from 'zustand'
import {
  applyWsFrame,
  countUnread,
  realtimeInitialState,
  scopeKey,
  type MessageLike,
  type RealtimeState,
} from './realtimeReducer'
import { onWsFrame, useWsStore } from '@/api/ws'
import type { MessageSummary } from '@/api/types'
import { useUnreadStore } from './unreadStore'

// Realtime-стор: подписки на скопы (каналы/DM), входящие WS-кадры → редьюсер.
// Среда для S4/S5: MessageList/Composer подключатся к byScope отсюда.

interface RealtimeStore extends RealtimeState<MessageSummary> {
  byScope: Record<string, MessageSummary[]>
  lastRead: Record<string, { messageId: string | null; at: string | null }>
  hydrate: (scope: string, messages: MessageSummary[]) => void
  markRead: (key: string, messageId: string | null) => void
  unreadFor: (key: string) => number
  clearResync: () => void
}

let wired = false

export function ensureRealtimeWired(): void {
  if (wired) return
  wired = true
  onWsFrame((frame) => {
    if (frame.type === 'message.created' || frame.type === 'message.updated' || frame.type === 'message.deleted' || frame.type === 'mention') {
      useRealtimeStore.setState((s) => {
        const partial = applyWsFrame(s as RealtimeState<MessageSummary>, frame)
        return { byScope: partial.byScope, seen: partial.seen, needsResync: partial.needsResync }
      })
    }
    if (frame.type === 'resync') {
      useRealtimeStore.setState({ needsResync: true })
    }
    if (frame.type === 'unread.updated') {
      useUnreadStore.getState().applyFrame(frame)
    }
    if (frame.type === 'reaction.updated') {
      // Реакции: оптимистично не меняем — придёт message.updated с новым состоянием.
      // Отдельный счётчик в кадре не несёт mine-флага, поэтому ждём полную сводку.
    }
  })
  // Активность пользователя для presence-idle на сервере.
  if (typeof window !== 'undefined') {
    let last = 0
    const ping = () => {
      const now = Date.now()
      if (now - last < 30_000) return
      last = now
      useWsStore.getState().send({ type: 'activity' })
    }
    window.addEventListener('pointerdown', ping, { passive: true })
    window.addEventListener('keydown', ping)
  }
}

export const useRealtimeStore = create<RealtimeStore>((set, get) => ({
  ...(realtimeInitialState as RealtimeState<MessageSummary>),
  lastRead: {},
  hydrate(scope, messages) {
    const seen = new Set(get().seen)
    for (const m of messages) seen.add(m.id)
    const sorted = [...messages].sort((a, b) =>
      a.created_at !== b.created_at ? (a.created_at < b.created_at ? -1 : 1) : a.id < b.id ? -1 : 1,
    )
    set((s) => ({ byScope: { ...s.byScope, [scope]: sorted as MessageSummary[] }, seen }))
  },
  markRead(key, messageId) {
    const list = get().byScope[key] ?? []
    const at = messageId ? (list.find((m) => m.id === messageId)?.created_at ?? null) : (list[list.length - 1]?.created_at ?? null)
    set((s) => ({ lastRead: { ...s.lastRead, [key]: { messageId, at } } }))
  },
  unreadFor(key) {
    const s = get()
    const list = (s.byScope[key] ?? []) as MessageLike[]
    const lr = s.lastRead[key]
    return countUnread(list, lr?.messageId ?? null, lr?.at ?? null)
  },
  clearResync() {
    set({ needsResync: false })
  },
}))

export { scopeKey }
