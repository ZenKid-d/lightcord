import { useRef, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api, ApiError } from '@/api/client'
import type { Me } from '@/api/types'
import { useSessionStore } from '@/state/sessionStore'
import { GlassButton, GlassCard, GlassInput, toastError, toastSuccess } from '@/ui'
import { useLocale } from '@/i18n'
import { LangSwitcher } from '@/i18n/LangSwitcher'
import { NotificationSettingsPanel } from '@/features/notifications/NotificationSettings'

const cardStyle: React.CSSProperties = { maxWidth: 480, width: '100%', padding: 28, textAlign: 'center' }

// Профиль: ник (PATCH /api/me), аватарка (PUT /api/me/avatar, только png/jpeg/gif/webp ≤2 МиБ).
// Аватар отдаётся GET /api/users/{id}/avatar — любому аутентифицированному (P2: членство инстанса).
export function ProfilePage() {
  const { t } = useLocale()
  const me = useSessionStore((s) => s.me)
  const setMe = useSessionStore((s) => s.setMe)
  const queryClient = useQueryClient()
  const [nickname, setNickname] = useState(me?.nickname ?? '')
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const patchMutation = useMutation({
    mutationFn: () => api.patch<Me>('/api/me', { nickname: nickname.trim() }),
    onSuccess: (updated) => {
      setMe(updated)
      void queryClient.invalidateQueries({ queryKey: ['me'] })
      toastSuccess(t('profile.nicknameUpdated'))
    },
    onError: (err) => {
      setError(err instanceof ApiError ? err.message : t('common.networkError'))
    },
  })

  const avatarMutation = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData()
      fd.append('avatar', file)
      return api.putForm<Me>('/api/me/avatar', fd)
    },
    onSuccess: (updated) => {
      setMe(updated)
      void queryClient.invalidateQueries({ queryKey: ['me'] })
      toastSuccess(t('profile.avatarUpdated'))
    },
    onError: (err) => {
      toastError(t('profile.avatarUploadFailed'), err instanceof ApiError ? err.message : undefined)
    },
  })

  if (!me) return null

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!nickname.trim()) {
      setError(t('profile.nicknameEmpty'))
      return
    }
    patchMutation.mutate()
  }

  const onFile = (file: File | undefined) => {
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type)) {
      toastError(t('profile.needImage'))
      return
    }
    if (file.size > 2 * 1024 * 1024) {
      toastError(t('profile.avatarTooLarge'))
      return
    }
    avatarMutation.mutate(file)
  }

  return (
    <main style={{ minHeight: '100dvh', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', placeItems: 'center', padding: 16 }}>
      <GlassCard style={{ maxWidth: 480, width: "100%", justifySelf: "center" }} className="w-full">
        <div style={cardStyle}>
          <h1 style={{ margin: '0 0 16px', fontSize: 20 }}>{t('profile.title')}</h1>
          <div style={{ marginBottom: 16 }}><LangSwitcher /></div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 20 }}>
            {me.avatar_url ? (
              <img
                src={me.avatar_url}
                alt={t('profile.avatar')}
                width={64}
                height={64}
                style={{ borderRadius: '50%', objectFit: 'cover' }}
              />
            ) : (
              <div
                aria-hidden
                style={{
                  width: 64,
                  height: 64,
                  borderRadius: '50%',
                  display: 'grid',
                  placeItems: 'center',
                  background: 'var(--lc-panel-strong)',
                  fontSize: 22,
                  fontWeight: 600,
                }}
              >
                {me.nickname.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div style={{ display: 'grid', gap: 4 }}>
              <div style={{ fontWeight: 600 }}>{me.nickname}</div>
              <div style={{ fontSize: 13, color: 'var(--lc-text-dim)' }}>{me.email}</div>
              <div style={{ fontSize: 13, color: 'var(--lc-text-dim)' }}>
                {t('profile.status')}: {me.presence === 'online' ? t('presence.online') : me.presence === 'idle' ? t('presence.idle') : t('presence.offline')}
                {me.is_instance_owner ? ` · ${t('profile.instanceOwner')}` : ''}
              </div>
            </div>
          </div>

          <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              {t('auth.nickname')}
              <GlassInput className="w-full" value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={32} aria-label={t('auth.nickname')} />
            </label>
            {error ? (
              <div role="alert" style={{ color: 'var(--lc-danger)', fontSize: 13 }}>
                {error}
              </div>
            ) : null}
            <GlassButton material="tinted" className="bg-sky-500 text-white" type="submit" disabled={patchMutation.isPending}>
              {t('profile.saveNickname')}
            </GlassButton>
          </form>

          <div style={{ marginTop: 16, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <GlassButton size="sm" onClick={() => fileRef.current?.click()} disabled={avatarMutation.isPending}>
              {avatarMutation.isPending ? t('common.uploading') : t('profile.changeAvatar')}
            </GlassButton>
            <input data-allow-raw
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              hidden
              aria-label={t('profile.avatarFile')}
              onChange={(e) => {
                onFile(e.target.files?.[0])
                e.target.value = ''
              }}
            />
          </div>

          <div style={{ marginTop: 20 }}>
            <NotificationSettingsPanel />
          </div>

          <p style={{ marginTop: 20, fontSize: 13 }}>
            <Link to="/" style={{ color: 'var(--lc-accent)', display: 'inline-block', minHeight: 24, padding: '3px 0' }}>
              {t('common.toChat')}
            </Link>
          </p>
        </div>
      </GlassCard>
    </main>
  )
}
