import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'
import type { NotificationLevel, NotificationSettings } from '@/api/types'
import { useSessionStore } from '@/state/sessionStore'
import { GlassButton, GlassCard, GlassTabs, Switch, toastError, toastSuccess } from '@/ui'
import { useT } from '@/i18n'

// Настройки push (§4.10): уровень dm_mentions|all, push_enabled, admin_application_push.
// Разрешение браузера запрашивается ТОЛЬКО по жесту пользователя (кнопка ниже).
// Загрузка начальных значений: GET /api/me/notification-settings (нет маршрута на бэкенде S4-стаба —
// панель работает и с initial-пропсом; при ошибке загрузки остаётся дефолт dm_mentions).
// border-box: width 100% must include the padding, or the panel is 56px wider than its card on a phone.
const cardStyle: React.CSSProperties = { maxWidth: 480, width: '100%', padding: 28, boxSizing: 'border-box', minWidth: 0 }

async function urlBase64ToUint8Array(base64: string): Promise<Uint8Array> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(b64)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

const DEFAULT_SETTINGS: NotificationSettings = {
  level: 'dm_mentions',
  push_enabled: true,
  admin_application_push: false,
}

export function NotificationSettingsPanel({ initial }: { initial?: NotificationSettings }) {
  const t = useT()
  const me = useSessionStore((s) => s.me)
  const isOwner = Boolean(me?.is_instance_owner)
  const [level, setLevel] = useState<NotificationLevel>(initial?.level ?? DEFAULT_SETTINGS.level)
  const [pushEnabled, setPushEnabled] = useState(initial?.push_enabled ?? DEFAULT_SETTINGS.push_enabled)
  const [adminPush, setAdminPush] = useState(initial?.admin_application_push ?? false)
  const [busy, setBusy] = useState(false)

  const remote = useQuery<NotificationSettings>({
    queryKey: ['notification-settings'],
    queryFn: () => api.get<NotificationSettings>('/api/me/notification-settings'),
    enabled: !initial,
    retry: false,
  })

  useEffect(() => {
    if (remote.data) {
      setLevel(remote.data.level)
      setPushEnabled(remote.data.push_enabled)
      setAdminPush(remote.data.admin_application_push)
    }
  }, [remote.data])

  const enableBrowserPush = async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      toastError(t('notifications.browserUnsupported'))
      return
    }
    try {
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') {
        toastError(t('notifications.permissionDenied'))
        return
      }
      const { public_key } = await api.get<{ public_key: string }>('/api/push/vapid-public-key')
      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: (await urlBase64ToUint8Array(public_key)).buffer as ArrayBuffer,
      })
      const json = subscription.toJSON()
      await api.post('/api/push/subscriptions', {
        endpoint: subscription.endpoint,
        p256dh: json.keys?.p256dh ?? '',
        auth: json.keys?.auth ?? '',
      })
      toastSuccess(t('notifications.enabledInBrowser'))
    } catch (err) {
      toastError(t('notifications.enableFailed'), err instanceof ApiError ? err.message : undefined)
    }
  }

  const save = async () => {
    setBusy(true)
    try {
      await api.put('/api/me/notification-settings', {
        level,
        push_enabled: pushEnabled,
        admin_application_push: adminPush,
      })
      toastSuccess(t('notifications.saved'))
    } catch (err) {
      toastError(t('notifications.saveFailed'), err instanceof ApiError ? err.message : undefined)
    } finally {
      setBusy(false)
    }
  }

  return (
    <GlassCard className="w-full" >
      <div style={cardStyle}>
        <h2 style={{ margin: '0 0 12px', fontSize: 17 }}>{t('notifications.title')}</h2>
        {remote.isLoading && !initial ? (
          <p style={{ fontSize: 13, color: 'var(--lc-text-dim)' }}>{t('notifications.loadingSettings')}</p>
        ) : null}
        <div style={{ display: 'grid', gap: 14 }}>
          <div>
            <div style={{ fontSize: 13, marginBottom: 6 }}>{t('notifications.eventsLabel')}</div>
            <GlassTabs
              aria-label={t('notifications.levelLabel')}
              value={level}
              onValueChange={setLevel}
              options={[
                { value: 'dm_mentions', label: t('notifications.levelDmMentions') },
                { value: 'all', label: t('notifications.levelAll') },
              ]}
            />
          </div>
          <Switch checked={pushEnabled} onChange={setPushEnabled} label={t('notifications.pushEnabledLabel')} />
          {isOwner ? (
            <Switch
              checked={adminPush}
              onChange={setAdminPush}
              label={t('notifications.adminPushLabel')}
              description={t('notifications.adminPushDescription')}
            />
          ) : null}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <GlassButton size="sm" onClick={enableBrowserPush}>
              {t('notifications.allowInBrowser')}
            </GlassButton>
            <GlassButton material="tinted" className="bg-sky-500 text-white" size="sm" onClick={save} disabled={busy}>
              {busy ? t('notifications.saving') : t('notifications.save')}
            </GlassButton>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--lc-text-dim)' }}>
            {t('notifications.iosHint')}
          </p>
        </div>
      </div>
    </GlassCard>
  )
}
