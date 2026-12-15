import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/api/client'
import type { Me } from '@/api/types'
import { useWsStore, WS_REVOKED_CLOSE_CODE } from '@/api/ws'
import { useSessionStore } from '@/state/sessionStore'
import { ensureRealtimeWired } from '@/state/realtimeStore'
import { takeInviteHashToken, stashInviteToken, cleanInviteFragment } from './inviteEntry'

// Ранняя инициализация при старте приложения:
// 1) invite-фрагмент уже стёрт ранним скриптом в index.html; здесь — fallback,
//    если скрипт не отработал: читаем hash, сохраняем токен, стираем URL.
// 2) Регистрация realtime-обработчиков WS один раз за сессию.
export function useInviteEntry() {
  useEffect(() => {
    const token = takeInviteHashToken()
    if (token) {
      stashInviteToken(token)
    } else {
      cleanInviteFragment()
    }
    ensureRealtimeWired()
  }, [])
}

// Загрузка текущего пользователя: /api/auth/me. 401 → me=null (экран входа).
export function useMe() {
  const setMe = useSessionStore((s) => s.setMe)
  return useQuery<Me | null>({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        const me = await api.get<Me>('/api/auth/me')
        setMe(me)
        return me
      } catch {
        setMe(null)
        return null
      }
    },
    staleTime: 30_000,
    retry: false,
  })
}

// WS: подключить при наличии сессии; при отзыве (4401) — на экран входа.
export function useWsLifecycle(loggedIn: boolean) {
  const status = useWsStore((s) => s.status)
  const connect = useWsStore((s) => s.connect)
  const disconnect = useWsStore((s) => s.disconnect)
  const setMe = useSessionStore((s) => s.setMe)

  useEffect(() => {
    if (loggedIn) connect()
    else disconnect()
  }, [loggedIn, connect, disconnect])

  useEffect(() => {
    if (status === 'revoked') {
      setMe(null)
      disconnect()
    }
  }, [status, setMe, disconnect])

  return status
}

export { WS_REVOKED_CLOSE_CODE }
