import { useState, type FormEvent } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'
import { GlassActionButton, GlassCard, GlassInput } from '@/ui'
import { useT } from '@/i18n'
import { LangSwitcher } from '@/i18n/LangSwitcher'

// Открытая регистрация по нику + почте + паролю. Создаётся ЗАЯВКА (pending),
// доступ — только после подтверждения владельцем инстанса (AC-1). 409 раскрывает
// занятость ника/почты — осознанно для закрытого инстанса (R8).
export function RegisterPage() {
  const t = useT()
  const navigate = useNavigate()
  const [nickname, setNickname] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: () =>
      api.post<{ submitted_at: string }>('/api/auth/register', {
        nickname: nickname.trim(),
        email: email.trim(),
        password,
      }),
    onSuccess: (data) => {
      navigate(`/pending?submitted_at=${encodeURIComponent(data.submitted_at)}`, { replace: true })
    },
    onError: (err) => {
      if (err instanceof ApiError) setError(err.message)
      else setError(t('common.networkError'))
    },
  })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!nickname.trim() || !email.trim() || !password) {
      setError(t('auth.fillAllFields'))
      return
    }
    if (password.length < 8) {
      setError(t('auth.passwordTooShortClient'))
      return
    }
    if (password.length > 72) {
      setError(t('auth.passwordTooLongClient'))
      return
    }
    mutation.mutate()
  }

  return (
    <main style={{ minHeight: '100dvh', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', placeItems: 'center', padding: 16 }}>
      <GlassCard style={{ maxWidth: 400, width: "100%", justifySelf: "center" }} className="w-full">
        <div style={{ maxWidth: 400, width: '100%', padding: 28, textAlign: 'center' }}>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
            <LangSwitcher />
          </div>
          <h1 style={{ margin: '0 0 4px', fontSize: 22 }}>{t('auth.registerTitle')}</h1>
          <p style={{ margin: '0 0 20px', color: 'var(--lc-text-dim)', fontSize: 14 }}>
            {t('auth.registerSubtitle')}
          </p>
          <form onSubmit={submit} style={{ display: 'grid', gap: 12, textAlign: 'left' }}>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              {t('auth.nickname')}
              <GlassInput className="w-full"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                autoComplete="nickname"
                maxLength={32}
                required
                aria-label={t('auth.nickname')}
              />
            </label>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              {t('auth.email')}
              <GlassInput className="w-full"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
                aria-label={t('auth.email')}
              />
            </label>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              {t('auth.passwordLength')}
              <GlassInput className="w-full"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                required
                aria-label={t('auth.password')}
              />
            </label>
            {error ? (
              <div role="alert" style={{ color: 'var(--lc-danger)', fontSize: 13 }}>
                {error}
              </div>
            ) : null}
            {/* type="button": the form's onSubmit is the single submit path (see LoginPage). */}
            <GlassActionButton
              material="tinted"
              className="bg-sky-500 text-white"
              type="button"
              pendingLabel={t('auth.submitting')}
              successLabel={t('auth.requestSubmitted')}
              errorLabel={t('auth.requestFailed')}
              onAction={() => mutation.mutateAsync()}
              onActionError={(err) => setError(err instanceof ApiError ? err.message : t('common.networkError'))}
            >
              {t('auth.submitRequest')}
            </GlassActionButton>
          </form>
          <p style={{ marginTop: 16, fontSize: 13, color: 'var(--lc-text-dim)' }}>
            {t('auth.hasAccount')}{' '}
            <Link to="/login" style={{ color: 'var(--lc-accent)' }}>
              {t('auth.signIn')}
            </Link>
          </p>
        </div>
      </GlassCard>
    </main>
  )
}
