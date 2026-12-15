import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { api, ApiError } from '@/api/client'
import { useSessionStore } from '@/state/sessionStore'
import { peekInviteToken, clearInviteToken } from '@/app/inviteEntry'
import { GlassButton, GlassCard, GlassInput, toastError, toastSuccess } from '@/ui'

// Вход по инвайту (§4.12): страница /join.
// - Без сессии: просим войти (токен уже в sessionStorage, после логина вернёмся сюда).
// - С сессией: POST /api/invites/preview {token} → название сервера → «Войти».
// - Успешный join: токен очищаем из sessionStorage и адресной строки (replaceState).
export function JoinPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const me = useSessionStore((s) => s.me)
  const [manualToken, setManualToken] = useState('')
  const [serverName, setServerName] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const storedToken = peekInviteToken()
  const token = storedToken ?? manualToken.trim() ?? ''

  const preview = useMutation({
    mutationFn: (tok: string) => api.post<{ server_name: string; server_id: string }>('/api/invites/preview', { token: tok }),
    onSuccess: (data) => {
      setServerName(data.server_name)
      setError(null)
    },
    onError: (err) => {
      setError(err instanceof ApiError ? err.message : 'Ссылка недействительна.')
    },
  })

  const join = useMutation({
    mutationFn: (tok: string) => api.post('/api/invites/join', { token: tok }),
    onSuccess: () => {
      clearInviteToken()
      if (mintedFromHash()) {
        window.history.replaceState(null, '', '/join')
      }
      void queryClient.invalidateQueries({ queryKey: ['servers'] })
      toastSuccess('Вы на сервере')
      navigate('/', { replace: true })
    },
    onError: (err) => {
      toastError('Не удалось войти на сервер', err instanceof ApiError ? err.message : undefined)
    },
  })

  function mintedFromHash(): boolean {
    return typeof window !== 'undefined' && window.location.hash.includes('/invite/')
  }

  useEffect(() => {
    if (me && storedToken && !serverName) {
      preview.mutate(storedToken)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, storedToken])

  return (
    <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 16 }}>
      <GlassCard className="w-full" >
        <div style={{ maxWidth: 440, width: '100%', padding: 28, display: 'grid', gap: 14 }}>
          <h1 style={{ margin: 0, fontSize: 20 }}>Приглашение на сервер</h1>

          {!me ? (
            <>
              <p style={{ margin: 0, color: 'var(--lc-text-dim)', fontSize: 14, lineHeight: 1.6 }}>
                Сначала войдите в LightCord — после входа мы вернём вас к этому приглашению.
              </p>
              <Link to="/login?invite=1&next=/join" style={{ textDecoration: 'none' }}>
                <GlassButton material="tinted" className="bg-sky-500 text-white">
                  Войти
                </GlassButton>
              </Link>
            </>
          ) : (
            <>
              {!storedToken ? (
                <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
                  Вставьте токен приглашения из ссылки
                  <GlassInput
                    value={manualToken}
                    onChange={(e) => setManualToken(e.target.value)}
                    aria-label="Токен приглашения"
                    placeholder="токен из ссылки"
                  />
                </label>
              ) : null}

              {serverName ? (
                <p style={{ margin: 0, fontSize: 14 }}>
                  Сервер: <strong>{serverName}</strong>
                </p>
              ) : null}
              {error ? (
                <p role="alert" style={{ margin: 0, color: 'var(--lc-danger)', fontSize: 13 }}>
                  {error}
                </p>
              ) : null}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {!serverName ? (
                  <GlassButton
                    size="md"
                    disabled={!token || preview.isPending}
                    onClick={() => token && preview.mutate(token)}
                  >
                    Показать сервер
                  </GlassButton>
                ) : (
                  <GlassButton
                    material="tinted"
                    className="bg-sky-500 text-white"
                    disabled={!token || join.isPending}
                    onClick={() => token && join.mutate(token)}
                  >
                    Войти на сервер
                  </GlassButton>
                )}
                <Link to="/" style={{ textDecoration: 'none' }}>
                  <GlassButton size="md">К чату</GlassButton>
                </Link>
              </div>
            </>
          )}
        </div>
      </GlassCard>
    </main>
  )
}
