import { create } from 'zustand'
import { onWsFrame } from '@/api/ws'
import type { VoiceParticipant } from '@/features/voice/voiceLogic'
import { normalizeRosterParticipants, rosterDiff } from '@/features/voice/voiceLogic'

export type { VoiceParticipant }

interface VoiceStore {
  /** Активный голосовой канал (мой сеанс), null — не в голосе. */
  myChannelId: string | null
  /** Roster по каналам (для бейджей в списке каналов и панели). */
  rosters: Record<string, VoiceParticipant[]>
  /** Говорящие (локальные срабатывания + серверные voice.state). */
  speaking: Set<string>
  muted: boolean
  deafened: boolean
  setMyChannel: (channelId: string | null) => void
  setMuted: (v: boolean) => void
  setDeafened: (v: boolean) => void
  setSpeaking: (userId: string, speaking: boolean) => void
  clearSpeaking: () => void
  reset: () => void
}

let wired = false

export function ensureVoiceWired(): void {
  if (wired) return
  wired = true
  onWsFrame((frame) => {
    if (frame.type === 'voice.roster') {
      const prev = useVoiceStore.getState().rosters[frame.channel_id] ?? []
      const participants = normalizeRosterParticipants(
        frame.participants?.length ? frame.participants : frame.user_ids,
      )
      const nextIds = participants.map((p) => p.user_id)
      const { toClose } = rosterDiff(prev.map((p) => p.user_id), nextIds)
      useVoiceStore.setState((s) => {
        const speaking = new Set(s.speaking)
        for (const id of toClose) speaking.delete(id)
        return {
          rosters: { ...s.rosters, [frame.channel_id]: participants },
          speaking,
        }
      })
    }
    if (frame.type === 'voice.state') {
      useVoiceStore.setState((s) => {
        const list = s.rosters[frame.channel_id]
        if (!list) return s
        const next = list.map((p) =>
          p.user_id === frame.user_id
            ? { ...p, muted: frame.muted, deafened: frame.deafened, speaking: frame.speaking }
            : p,
        )
        const speaking = new Set(s.speaking)
        if (frame.speaking) speaking.add(frame.user_id)
        else speaking.delete(frame.user_id)
        return { rosters: { ...s.rosters, [frame.channel_id]: next }, speaking }
      })
    }
    if (frame.type === 'membership.revoked') {
      // Сервер выкинул из голосового канала/сервера — сброс локального сеанса.
      const st = useVoiceStore.getState()
      if (st.myChannelId) st.setMyChannel(null)
    }
  })
}

export const useVoiceStore = create<VoiceStore>((set, get) => ({
  myChannelId: null,
  rosters: {},
  speaking: new Set<string>(),
  muted: false,
  deafened: false,
  setMyChannel(channelId) {
    set({
      myChannelId: channelId,
      muted: false,
      deafened: false,
      speaking: channelId ? get().speaking : new Set<string>(),
    })
  },
  setMuted: (v) => set({ muted: v }),
  setDeafened: (v) => set({ deafened: v }),
  setSpeaking(userId, speaking) {
    set((s) => {
      if (s.speaking.has(userId) === speaking) return s
      const next = new Set(s.speaking)
      if (speaking) next.add(userId)
      else next.delete(userId)
      return { speaking: next }
    })
  },
  clearSpeaking: () => set({ speaking: new Set<string>() }),
  reset: () =>
    set({ myChannelId: null, rosters: {}, speaking: new Set<string>(), muted: false, deafened: false }),
}))
