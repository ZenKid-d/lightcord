import { useState } from 'react'
import { api, ApiError } from '@/api/client'
import type { NotificationLevel, NotificationSettings } from '@/api/types'
import { GlassButton, GlassCard, GlassTabs, toastError, toastSuccess } from '@/ui'

// Настройки push (§4.10): уровень dm_mentions|all, push_enabled, admin_application_push.
// Разрешение браузера запрашивается ТОЛЬКО по жесту пользователя (кнопка ниже).
const cardStyle: React.CSSProperties = { maxWidth: 480, width: '100%', padding: 28 }

async function urlBase64ToUint8Array(base64: string): Promise<Uint8Array> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(b64)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export function NotificationSettingsPanel({ initial }: { initial: NotificationSettings }) {
  const [level, setLevel] = useState<NotificationLevel>(initial.level)
  const [pushEnabled, setPushEnabled] = useState(initial.push_enabled)
  const [adminPush, setAdminPush] = useState(initial.admin_application_push)
  const [busy, setBusy] = useState(false)

  const enableBrowserPush = async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      toastError('Браузер не поддерживает push-уведомления')
      return
    }
    try {
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') {
        toastError('Разрешение на уведомления не получено')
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
      toastSuccess('Push-уведомления включены в браузере')
    } catch (err) {
      toastError('Не удалось включить push', err instanceof ApiError ? err.message : undefined)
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
      toastSuccess('Настройки уведомлений сохранены')
    } catch (err) {
      toastError('Не удалось сохранить', err instanceof ApiError ? err.message : undefined)
    } finally {
      setBusy(false)
    }
  }

  return (
    <GlassCard className="w-full" >
      <div style={cardStyle}>
        <h2 style={{ margin: '0 0 12px', fontSize: 17 }}>Уведомления</h2>
        <div style={{ display: 'grid', gap: 14 }}>
          <div>
            <div style={{ fontSize: 13, marginBottom: 6 }}>Какие события будят при закрытой вкладке</div>
            <GlassTabs
              aria-label="Уровень уведомлений"
              value={level}
              onValueChange={setLevel}
              options={[
                { value: 'dm_mentions', label: 'Только DM и упоминания' },
                { value: 'all', label: 'Все сообщения' },
              ]}
            />
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
            <input data-allow-raw
              type="checkbox"
              checked={pushEnabled}
              onChange={(e) => setPushEnabled(e.target.checked)}
            />
            Push-уведомления включены
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
            <input data-allow-raw
              type="checkbox"
              checked={adminPush}
              onChange={(e) => setAdminPush(e.target.checked)}
            />
            Уведомлять о новых заявках (только для владельца инстанса)
          </label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <GlassButton size="sm" onClick={enableBrowserPush}>
              Разрешить уведомления в браузере
            </GlassButton>
            <GlassButton material="tinted" className="bg-sky-500 text-white" size="sm" onClick={save} disabled={busy}>
              {busy ? 'Сохраняем…' : 'Сохранить'}
            </GlassButton>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--lc-text-dim)' }}>
            На iPhone: «Поделиться» → «На экран Домой» — иначе iOS не пришлёт push.
          </p>
        </div>
      </div>
    </GlassCard>
  )
}
