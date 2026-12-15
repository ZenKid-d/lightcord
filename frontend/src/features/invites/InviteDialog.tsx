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

// Диалог создания инвайта (S3): POST /api/servers/{id}/invites → ссылка с fragment.
// Fragment-ссылка: https://$DOMAIN/#/invite/<token> — сервер fragment не видит (§4.12).

export function InviteDialog({ serverId, serverName }: { serverId: string; serverName: string }) {
  const t = useT()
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
      toastSuccess(t('invite.created'))
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('invite.createLinkFailed')
      setError(msg)
      toastError(t('common.error'), msg)
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      toastSuccess(t('invite.copied'))
    } catch {
      toastError(t('invite.copyFailed'))
    }
  }

  return (
    <GlassDialog>
      <GlassDialogTrigger size="sm">{t('invite.inviteTrigger')}</GlassDialogTrigger>
      <GlassDialogContent>
        <GlassDialogTitle>{t('invite.title', { server: serverName })}</GlassDialogTitle>
        <GlassDialogDescription>
          {t('invite.description')}
        </GlassDialogDescription>
        {error ? (
          <p role="alert" style={{ color: 'var(--lc-danger)', fontSize: 13 }}>
            {error}
          </p>
        ) : null}
        {link ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <GlassInput value={link} readOnly aria-label={t('invite.inviteLinkLabel')} data-testid="invite-link" className="w-full" />
            <GlassButton size="sm" onClick={copy}>
              {t('invite.copyLink')}
            </GlassButton>
          </div>
        ) : (
          <form onSubmit={create}>
            <GlassButton material="tinted" className="bg-sky-500 text-white" type="submit" disabled={busy}>
              {busy ? t('invite.creating') : t('invite.createLink')}
            </GlassButton>
          </form>
        )}
        <GlassDialogFooter>
          <GlassDialogClose variant="quiet">{t('common.close')}</GlassDialogClose>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  )
}
