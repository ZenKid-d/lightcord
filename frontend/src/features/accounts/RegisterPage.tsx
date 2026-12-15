import { useState, type FormEvent } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'
import { GlassButton, GlassCard, GlassInput } from '@/ui'

// Открытая регистрация по нику + почте + паролю. Создаётся ЗАЯВКА (pending),
// доступ — только после подтверждения владельцем инстанса (AC-1). 409 раскрывает
// занятость ника/почты — осознанно для закрытого инстанса (R8).
export function RegisterPage() {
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
      else setError('Нет связи с сервером. Проверьте интернет.')
    },
  })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!nickname.trim() || !email.trim() || !password) {
      setError('Заполните все поля.')
      return
    }
    if (password.length < 8) {
      setError('Пароль — не короче 8 символов.')
      return
    }
    if (password.length > 72) {
      setError('Пароль — не длиннее 72 символов.')
      return
    }
    mutation.mutate()
  }

  return (
    <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 16 }}>
      <GlassCard className="w-full" >
        <div style={{ maxWidth: 400, width: '100%', padding: 28 }}>
          <h1 style={{ margin: '0 0 4px', fontSize: 22 }}>Заявка на доступ</h1>
          <p style={{ margin: '0 0 20px', color: 'var(--lc-text-dim)', fontSize: 14 }}>
            Регистрация открытая, но заявку подтверждает владелец инстанса.
          </p>
          <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              Ник
              <GlassInput
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                autoComplete="nickname"
                maxLength={32}
                required
                aria-label="Ник"
              />
            </label>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              Почта
              <GlassInput
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
                aria-label="Почта"
              />
            </label>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              Пароль (8–72 символа)
              <GlassInput
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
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
              {mutation.isPending ? 'Отправляем…' : 'Подать заявку'}
            </GlassButton>
          </form>
          <p style={{ marginTop: 16, fontSize: 13, color: 'var(--lc-text-dim)' }}>
            Уже есть аккаунт?{' '}
            <Link to="/login" style={{ color: 'var(--lc-accent)' }}>
              Войти
            </Link>
          </p>
        </div>
      </GlassCard>
    </main>
  )
}
