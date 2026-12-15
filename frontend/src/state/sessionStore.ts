import { create } from 'zustand'
import type { Me } from '@/api/types'

interface SessionState {
  me: Me | null
  setMe: (me: Me | null) => void
}

export const useSessionStore = create<SessionState>((set) => ({
  me: null,
  setMe: (me) => set({ me }),
}))
