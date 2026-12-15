import { useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams, Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'
import type { Me } from '@/api/types'
import { useSessionStore } from '@/state/sessionStore'
import { GlassButton, GlassCard, GlassInput, toastError } from '@/ui'

const cardStyle: React.CSSProperties = {
  maxWidth: 400,
  width: '100%',
  padding: 28,
}

// Вход: ник или почта + пароль. Неверный пароль — всегда 401 одинаково;
// pending/rejected/expired показываем честно (порядок §4.11, без перечисления аккаунтов).
export function LoginPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const queryClient = useQueryClient()
  const setMe = useSessionStore((s) => s.setMe)
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: () => api.post<Me>('/api/auth/login', { login: login.trim(), password }),
    onSuccess: async (me) => {
      setMe(me)
      await queryClient.invalidateQueries({ queryKey: ['me'] })
      const next = params.get('next')
      navigate(next && next.startsWith('/') ? next : '/', { replace: true })
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        if (err.code === 'account_pending') {
          const body = err.body as { submitted_at?: string } | null
          const submitted = body?.submitted_at
          navigate('/pending' + (submitted ? `?submitted_at=${encodeURIComponent(submitted)}` : ''), { replace: true })
          return
        }
        setError(err.message)
        toastError('Не удалось войти', err.message)
        return
      }
      setError('Нет связи с сервером. Проверьте интернет.')
    },
  })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!login.trim() || !password) {
      setError('Введите логин и пароль.')
      return
    }
    mutation.mutate()
  }

  return (
    <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 16 }}>
      <GlassCard className="w-full" >
        <div style={cardStyle}>
          <h1 style={{ margin: '0 0 4px', fontSize: 22 }}>LightCord</h1>
          <p style={{ margin: '0 0 20px', color: 'var(--lc-text-dim)', fontSize: 14 }}>
            Вход для своих. Заявку на доступ подтверждает владелец инстанса.
          </p>
          <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              Ник или почта
              <GlassInput
                value={login}
                onChange={(e) => setLogin(e.target.value)}
                autoComplete="username"
                required
                aria-label="Ник или почта"
              />
            </label>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              Пароль
              <GlassInput
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
                aria-label="Пароль"
              />
            </label>
            {error ? (
              <div role="alert" style={{ color: 'var(--lc-danger)', fontSize: 13 }}>
                {error}
              </div>
            ) : null}
            <GlassButton material="tinted" className="bg-sky-500 text-white" type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? 'Входим…' : 'Войти'}
            </GlassButton>
          </form>
          <p style={{ marginTop: 16, fontSize: 13, color: 'var(--lc-text-dim)' }}>
            Нет аккаунта?{' '}
            <Link to="/register" style={{ color: 'var(--lc-accent)' }}>
              Подать заявку на регистрацию
            </Link>
          </p>
        </div>
      </GlassCard>
    </main>
  )
}
