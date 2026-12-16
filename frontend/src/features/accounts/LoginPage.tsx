import { useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams, Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'
import type { Me } from '@/api/types'
import { useSessionStore } from '@/state/sessionStore'
import { GlassActionButton, GlassCard, GlassInput, toastError } from '@/ui'
import { useT } from '@/i18n'
import { LangSwitcher } from '@/i18n/LangSwitcher'

const cardStyle: React.CSSProperties = {
  maxWidth: 400,
  width: '100%',
  padding: 28,
  textAlign: 'center',
}

// Вход: ник или почта + пароль. Неверный пароль — всегда 401 одинаково;
// pending/rejected/expired показываем честно (порядок §4.11, без перечисления аккаунтов).
export function LoginPage() {
  const t = useT()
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
        toastError(t('auth.loginFailed'), err.message)
        return
      }
      setError(t('common.networkError'))
    },
  })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!login.trim() || !password) {
      setError(t('auth.enterLoginPassword'))
      return
    }
    mutation.mutate()
  }

  return (
    <main style={{ minHeight: '100dvh', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', placeItems: 'center', padding: 16 }}>
      <GlassCard style={{ maxWidth: 400, width: "100%", justifySelf: "center" }} className="w-full">
        <div style={cardStyle}>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
            <LangSwitcher />
          </div>
          <h1 style={{ margin: '0 0 4px', fontSize: 22 }}>LightCord</h1>
          <p style={{ margin: '0 0 20px', color: 'var(--lc-text-dim)', fontSize: 14 }}>
            {t('auth.loginSubtitle')}
          </p>
          <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              {t('auth.loginOrEmail')}
              <GlassInput className="w-full"
                value={login}
                onChange={(e) => setLogin(e.target.value)}
                autoComplete="username"
                required
                aria-label={t('auth.loginOrEmail')}
              />
            </label>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              {t('auth.password')}
              <GlassInput className="w-full"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
                aria-label={t('auth.password')}
              />
            </label>
            {error ? (
              <div role="alert" style={{ color: 'var(--lc-danger)', fontSize: 13 }}>
                {error}
              </div>
            ) : null}
            {/* type="button": the form's onSubmit is the single submit path; a submit-type
                Action Button would also run onAction from its onClick, sending the login twice. */}
            <GlassActionButton
              material="tinted"
              className="bg-sky-500 text-white"
              type="button"
              pendingLabel={t('auth.signingIn')}
              successLabel={t('auth.signedIn')}
              errorLabel={t('auth.loginFailed')}
              onAction={() => mutation.mutateAsync()}
              onActionError={() => setError(t('auth.loginFailed'))}
            >
              {t('auth.signIn')}
            </GlassActionButton>
          </form>
          <p style={{ marginTop: 16, fontSize: 13, color: 'var(--lc-text-dim)' }}>
            {t('auth.noAccount')}{' '}
            <Link to="/register" style={{ color: 'var(--lc-accent)' }}>
              {t('auth.requestAccess')}
            </Link>
          </p>
        </div>
      </GlassCard>
    </main>
  )
}
