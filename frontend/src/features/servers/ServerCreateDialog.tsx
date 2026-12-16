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
import { useT } from '@/i18n'

// Создание сервера (S3): POST /api/servers (multipart: name, icon?). Создатель — владелец+admin.
export function ServerCreateDialog({ onCreated }: { onCreated?: (serverId: string) => void }) {
  const t = useT()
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
      toastSuccess(t('servers.created'))
      setOpen(false)
      setName('')
      setIcon(null)
      onCreated?.(created.id)
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('servers.createFailed')
      setError(msg)
      toastError(t('common.error'), msg)
    } finally {
      setBusy(false)
    }
  }

  return (
    <GlassDialog open={open} onOpenChange={setOpen}>
      <GlassDialogTrigger
        size="sm"
        material="tinted"
        aria-label={t('servers.create')}
        title={t('servers.create')}
        className="!size-12 !rounded-2xl !p-0 text-xl leading-none"
      >
        +
      </GlassDialogTrigger>
      <GlassDialogContent>
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
          <GlassDialogTitle>{t('servers.createTitle')}</GlassDialogTitle>
          <GlassDialogDescription>{t('servers.createDescription')}</GlassDialogDescription>
          <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
            {t('servers.nameLabel')}
            <GlassInput value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required aria-label={t('servers.serverNameLabel')} />
          </label>
          <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
            {t('servers.iconOptional')}
            {/* Файловый контрол загрузки: GlassInput не умеет file — исключение с data-allow-raw. */}
            <input data-allow-raw
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              aria-label={t('servers.serverIconLabel')}
              onChange={(e) => setIcon(e.target.files?.[0] ?? null)}
            />
          </label>
          {error ? (
            <p role="alert" style={{ margin: 0, color: 'var(--lc-danger)', fontSize: 13 }}>
              {error}
            </p>
          ) : null}
          <GlassDialogFooter>
            <GlassDialogClose variant="quiet" type="button">{t('common.cancel')}</GlassDialogClose>
            <GlassButton material="tinted" className="bg-sky-500 text-white" type="submit" disabled={busy || !name.trim()}>
              {busy ? t('common.creating') : t('servers.create')}
            </GlassButton>
          </GlassDialogFooter>
        </form>
      </GlassDialogContent>
    </GlassDialog>
  )
}
