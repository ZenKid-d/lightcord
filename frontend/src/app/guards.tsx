import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useSessionStore } from '@/state/sessionStore'
import { peekInviteToken } from './inviteEntry'

// Доступы: RequireAuth — нужна сессия; неавторизованного ведём на вход
// (с сохранением invite-токена: после логина JoinPage подхватит его сам).
export function RequireAuth({ children }: { children: ReactNode }) {
  const me = useSessionStore((s) => s.me)
  const location = useLocation()
  if (!me) {
    const params = new URLSearchParams()
    if (peekInviteToken()) params.set('invite', '1')
    if (location.pathname !== '/') params.set('next', location.pathname)
    const qs = params.toString()
    return <Navigate to={qs ? `/login?${qs}` : '/login'} replace />
  }
  return <>{children}</>
}

export function RequireOwner({ children }: { children: ReactNode }) {
  const me = useSessionStore((s) => s.me)
  if (!me?.is_instance_owner) return <Navigate to="/" replace />
  return <>{children}</>
}
