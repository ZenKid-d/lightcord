import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'
import type { ChannelKind, ChannelSummary, MemberSummary } from '@/api/types'
import {
  GlassButton,
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
  GlassInput,
  GlassSelect,
} from '@/ui'
import { toastError, toastSuccess } from '@/ui'
import { useT, translate } from '@/i18n'
import { getCurrentLang } from '@/i18n/currentLang'

// Управление каналами (S3): создание (kind text|voice), переименование, удаление.
// Только админы сервера: POST /api/servers/{id}/channels, PATCH /api/channels/{id}, DELETE /api/channels/{id}.
// Не-админ получит 403 от бэкенда — UI тост покажет русскую причину.

export function ChannelCreateDialog({
  serverId,
  onCreated,
}: {
  serverId: string
  onCreated?: (channel: ChannelSummary) => void
}) {
  const t = useT()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<ChannelKind>('text')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const created = await api.post<ChannelSummary>(`/api/servers/${serverId}/channels`, {
        name: name.trim(),
        kind,
      })
      toastSuccess(t('channels.created'))
      setOpen(false)
      setName('')
      void queryClient.invalidateQueries({ queryKey: ['channels', serverId] })
      onCreated?.(created)
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('channels.createFailed')
      setError(msg)
      toastError(t('common.error'), msg)
    } finally {
      setBusy(false)
    }
  }

  return (
    <GlassDialog open={open} onOpenChange={setOpen}>
      <GlassButton size="sm" onClick={() => setOpen(true)} aria-label={t('channels.createChannelLabel')}>
        {t('channels.createChannel')}
      </GlassButton>
      <GlassDialogContent>
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
          <GlassDialogTitle>{t('channels.newChannel')}</GlassDialogTitle>
          <GlassDialogDescription>{t('channels.newChannelDescription')}</GlassDialogDescription>
          <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
            {t('channels.channelNameLabel')}
            <GlassInput value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required aria-label={t('channels.channelNameLabel')} />
          </label>
          <GlassSelect
            label={t('channels.channelType')}
            options={[
              { value: 'text', label: t('channels.typeText') },
              { value: 'voice', label: t('channels.typeVoice') },
            ]}
            value={kind}
            onValueChange={(v) => setKind((v as ChannelKind | null) ?? 'text')}
          />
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

export function ChannelRenameDialog({
  channel,
  triggerLabel,
}: {
  channel: ChannelSummary
  triggerLabel?: string
}) {
  const t = useT()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(channel.name)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await api.patch(`/api/channels/${channel.id}`, { name: name.trim() })
      toastSuccess(t('channels.renamed'))
      setOpen(false)
      void queryClient.invalidateQueries({ queryKey: ['channels', channel.server_id] })
    } catch (err) {
      toastError(t('channels.renameFailed'), err instanceof ApiError ? err.message : undefined)
    } finally {
      setBusy(false)
    }
  }

  return (
    <GlassDialog open={open} onOpenChange={(v) => { setOpen(v); if (v) setName(channel.name) }}>
      <GlassButton size="sm" onClick={() => { setName(channel.name); setOpen(true) }} aria-label={t('channels.renameChannelLabel', { name: channel.name })}>
        {triggerLabel ?? '✎'}
      </GlassButton>
      <GlassDialogContent>
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
          <GlassDialogTitle>{t('channels.renameChannel')}</GlassDialogTitle>
          <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
            {t('channels.channelNameLabel')}
            <GlassInput value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required aria-label={t('channels.channelNameLabel')} />
          </label>
          <GlassDialogFooter>
            <GlassDialogClose variant="quiet" type="button">{t('common.cancel')}</GlassDialogClose>
            <GlassButton material="tinted" className="bg-sky-500 text-white" type="submit" disabled={busy || !name.trim()}>
              {t('common.save')}
            </GlassButton>
          </GlassDialogFooter>
        </form>
      </GlassDialogContent>
    </GlassDialog>
  )
}

export async function deleteChannel(channel: ChannelSummary, invalidate: () => void): Promise<void> {
  const tr = (path: string, params?: Record<string, string | number>) => translate(getCurrentLang(), path, params)
  if (!window.confirm(tr('channels.deleteConfirm', { name: channel.name }))) return
  try {
    await api.del(`/api/channels/${channel.id}`)
    toastSuccess(tr('channels.channelDeleted'))
    invalidate()
  } catch (err) {
    toastError(tr('channels.channelDeleteFailed'), err instanceof ApiError ? err.message : undefined)
  }
}

export function useChannels(serverId: string | null) {
  return useQuery<ChannelSummary[]>({
    queryKey: ['channels', serverId],
    queryFn: () => api.get<ChannelSummary[]>(`/api/servers/${serverId}/channels`),
    enabled: Boolean(serverId),
  })
}

export type { MemberSummary }
