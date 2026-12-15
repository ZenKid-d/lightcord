import { create } from 'zustand'
import type { DmThreadSummary, ServerSummary } from '@/api/types'

// Непрочитанные (AC-23): серверные счётчики с GET /api/me/unread +
// WS unread.updated перекрывают локальные значения по серверу/каналу/DM.
// Формат ответа GET /api/me/unread заморожен планом как счётчики по каналам и DM;
// здесь толерантны к двум формам: массив записей {channel_id|dm_thread_id, unread, mentions}
// или объект {servers, channels, dms}. Реальная форма уточняется бэкендом S4 —
// форма массива принята за основную (см. план §4.13 задача 8).

export interface UnreadChannel {
  channel_id: string
  unread: number
  mentions: number
}

export interface UnreadDm {
  dm_thread_id: string
  unread: number
  mentions: number
}

interface UnreadState {
  /** unread по channel_id */
  channels: Record<string, { unread: number; mentions: number }>
  /** unread по dm_thread_id */
  dms: Record<string, { unread: number; mentions: number }>
  setFromServerList: (servers: ServerSummary[]) => void
  hydrate: (channels: UnreadChannel[], dms: UnreadDm[]) => void
  applyFrame: (frame: { channel_id?: string; dm_thread_id?: string; unread: number; mentions: number }) => void
  clearChannel: (channelId: string | null) => void
  clearDm: (dmId: string | null) => void
  reset: () => void
}

function normalize(raw: unknown): { channels: UnreadChannel[]; dms: UnreadDm[] } {
  if (Array.isArray(raw)) {
    const channels: UnreadChannel[] = []
    const dms: UnreadDm[] = []
    for (const row of raw as Array<Record<string, unknown>>) {
      const unread = Number(row.unread ?? 0)
      const mentions = Number(row.mentions ?? 0)
      if (typeof row.channel_id === 'string') channels.push({ channel_id: row.channel_id, unread, mentions })
      else if (typeof row.dm_thread_id === 'string') dms.push({ dm_thread_id: row.dm_thread_id, unread, mentions })
    }
    return { channels, dms }
  }
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>
    return {
      channels: Array.isArray(o.channels) ? (o.channels as UnreadChannel[]) : [],
      dms: Array.isArray(o.dms) ? (o.dms as UnreadDm[]) : [],
    }
  }
  return { channels: [], dms: [] }
}

export const useUnreadStore = create<UnreadState>((set, get) => ({
  channels: {},
  dms: {},

  setFromServerList(servers) {
    void servers
    void get
  },

  hydrate(channels, dms) {
    const nextCh: UnreadState['channels'] = {}
    for (const c of channels) nextCh[c.channel_id] = { unread: c.unread, mentions: c.mentions }
    const nextDm: UnreadState['dms'] = {}
    for (const d of dms) nextDm[d.dm_thread_id] = { unread: d.unread, mentions: d.mentions }
    set({ channels: nextCh, dms: nextDm })
  },

  applyFrame(frame) {
    if (frame.channel_id) {
      set((s) => ({
        channels: { ...s.channels, [frame.channel_id as string]: { unread: frame.unread, mentions: frame.mentions } },
      }))
    }
    if (frame.dm_thread_id) {
      set((s) => ({
        dms: { ...s.dms, [frame.dm_thread_id as string]: { unread: frame.unread, mentions: frame.mentions } },
      }))
    }
  },

  clearChannel(channelId) {
    if (!channelId) return
    set((s) => {
      if (!s.channels[channelId]) return s
      const next = { ...s.channels }
      delete next[channelId]
      return { channels: next }
    })
  },

  clearDm(dmId) {
    if (!dmId) return
    set((s) => {
      if (!s.dms[dmId]) return s
      const next = { ...s.dms }
      delete next[dmId]
      return { dms: next }
    })
  },

  reset() {
    set({ channels: {}, dms: {} })
  },
}))

export function mentionsForServer(
  servers: ServerSummary[],
  channels: Record<string, { unread: number; mentions: number }>,
  serverId: string,
): number {
  const fromList = servers.find((s) => s.id === serverId)?.unread_mentions ?? 0
  void channels
  return fromList
}

export type { DmThreadSummary }
export { normalize as normalizeUnreadResponse }
