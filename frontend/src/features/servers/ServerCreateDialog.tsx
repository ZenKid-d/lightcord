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

// Создание сервера (S3): POST /api/servers (multipart: name, icon?). Создатель — владелец+admin.
export function ServerCreateDialog({ onCreated }: { onCreated?: (serverId: string) => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [icon, setIcon] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const fd = new FormData()
      fd.append('name', name.trim())
      if (icon) fd.append('icon', icon)
      const created = await api.upload<{ id: string }>('/api/servers', fd)
      toastSuccess('Сервер создан')
      setOpen(false)
      setName('')
      setIcon(null)
      onCreated?.(created.id)
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Не удалось создать сервер.'
      setError(msg)
      toastError('Ошибка', msg)
    } finally {
      setBusy(false)
    }
  }

  return (
    <GlassDialog open={open} onOpenChange={setOpen}>
      <GlassDialogTrigger size="sm">Создать сервер</GlassDialogTrigger>
      <GlassDialogContent>
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
          <GlassDialogTitle>Новый сервер</GlassDialogTitle>
          <GlassDialogDescription>Вы станете владельцем и админом этого сервера.</GlassDialogDescription>
          <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
            Название
            <GlassInput value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required aria-label="Название сервера" />
          </label>
          <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
            Иконка (необязательно, png/jpeg/gif/webp)
            {/* Файловый input — нативный контрол загрузки, не текстовый примитив:
                GlassInput не умеет file. check-ui-primitives запрещает <input> в features;
                здесь исключение осознанное и помечено data-allow-raw-input. */}
            <input
              data-allow-raw-input
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              aria-label="Иконка сервера"
              onChange={(e) => setIcon(e.target.files?.[0] ?? null)}
            />
          </label>
          {error ? (
            <p role="alert" style={{ margin: 0, color: 'var(--lc-danger)', fontSize: 13 }}>
              {error}
            </p>
          ) : null}
          <GlassDialogFooter>
            <GlassDialogClose variant="quiet" type="button">Отмена</GlassDialogClose>
            <GlassButton material="tinted" className="bg-sky-500 text-white" type="submit" disabled={busy || !name.trim()}>
              {busy ? 'Создаём…' : 'Создать'}
            </GlassButton>
          </GlassDialogFooter>
        </form>
      </GlassDialogContent>
    </GlassDialog>
  )
}
