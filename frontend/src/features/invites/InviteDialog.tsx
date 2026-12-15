import { useState, type FormEvent } from 'react'
import { api, ApiError } from '@/api/client'
import {
  GlassButton,
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
  GlassDialogTrigger,
  GlassInput,
  toastError,
  toastSuccess,
} from '@/ui'

// Диалог создания инвайта (S3): POST /api/servers/{id}/invites → ссылка с fragment.
// Fragment-ссылка: https://$DOMAIN/#/invite/<token> — сервер fragment не видит (§4.12).

export function InviteDialog({ serverId, serverName }: { serverId: string; serverName: string }) {
  const [link, setLink] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const create = async (e?: FormEvent) => {
    e?.preventDefault()
    setBusy(true)
    setError(null)
    setLink(null)
    try {
      const data = await api.post<{ token: string }>(`/api/servers/${serverId}/invites`, {})
      const url = `${window.location.origin}/#/invite/${encodeURIComponent(data.token)}`
      setLink(url)
      toastSuccess('Ссылка-приглашение создана')
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Не удалось создать ссылку.'
      setError(msg)
      toastError('Ошибка', msg)
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      toastSuccess('Ссылка скопирована')
    } catch {
      toastError('Не удалось скопировать. Выделите текст и скопируйте вручную.')
    }
  }

  return (
    <GlassDialog>
      <GlassDialogTrigger size="sm">Пригласить</GlassDialogTrigger>
      <GlassDialogContent>
        <GlassDialogTitle>Приглашение на «{serverName}»</GlassDialogTitle>
        <GlassDialogDescription>
          Один активный инвайт на сервер. Новая ссылка отзывает предыдущую.
        </GlassDialogDescription>
        {error ? (
          <p role="alert" style={{ color: 'var(--lc-danger)', fontSize: 13 }}>
            {error}
          </p>
        ) : null}
        {link ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <GlassInput value={link} readOnly aria-label="Ссылка-приглашение" className="w-full" />
            <GlassButton size="sm" onClick={copy}>
              Копировать ссылку
            </GlassButton>
          </div>
        ) : (
          <form onSubmit={create}>
            <GlassButton material="tinted" className="bg-sky-500 text-white" type="submit" disabled={busy}>
              {busy ? 'Создаём…' : 'Создать ссылку'}
            </GlassButton>
          </form>
        )}
        <GlassDialogFooter>
          <GlassDialogClose variant="quiet">Закрыть</GlassDialogClose>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  )
}
