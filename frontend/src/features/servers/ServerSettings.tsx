import { useEffect, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'
import type { ChannelSummary, MemberSummary } from '@/api/types'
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
  toastError,
  toastSuccess,
} from '@/ui'
import { useT } from '@/i18n'

// Настройки сервера (S3): переименование + иконка, передача владения, удаление (ввод названия),
// список банов с разбаном. Открывается из ChannelList/ShellPage кнопкой «Настройки сервера».
// Роуты: PATCH /api/servers/{id} (multipart), POST /api/servers/{id}/transfer-ownership {userId},
// DELETE /api/servers/{id}, GET /api/servers/{id}/bans, DELETE /api/servers/{id}/bans/{userId}.

interface BanRow {
  user_id: string
  nickname: string
}

export function ServerSettingsDialog({
  serverId,
  serverName,
  isOwner,
  members,
  onDeleted,
}: {
  serverId: string
  serverName: string
  isOwner: boolean
  members: MemberSummary[]
  onDeleted?: () => void
}) {
  const t = useT()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(serverName)
  const [icon, setIcon] = useState<File | null>(null)
  const [newOwnerId, setNewOwnerId] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setName(serverName)
      setConfirmDelete('')
      setNewOwnerId(null)
    }
  }, [open, serverName])

  const bansQuery = useQuery<BanRow[]>({
    queryKey: ['bans', serverId],
    queryFn: () => api.get<BanRow[]>(`/api/servers/${serverId}/bans`),
    enabled: open,
  })

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['servers'] })
    void queryClient.invalidateQueries({ queryKey: ['members', serverId] })
    void queryClient.invalidateQueries({ queryKey: ['bans', serverId] })
  }

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      const fd = new FormData()
      fd.append('name', name.trim())
      if (icon) fd.append('icon', icon)
      await api.putForm(`/api/servers/${serverId}`, fd)
      toastSuccess(t('servers.saved'))
      invalidate()
      setOpen(false)
    } catch (err) {
      toastError(t('servers.saveFailed'), err instanceof ApiError ? err.message : undefined)
    } finally {
      setBusy(false)
    }
  }

  const transfer = useMutation({
    mutationFn: () => api.post(`/api/servers/${serverId}/transfer-ownership`, { userId: newOwnerId }),
    onSuccess: () => {
      toastSuccess(t('servers.transferred'))
      invalidate()
    },
    onError: (err) => toastError(t('servers.transferFailed'), err instanceof ApiError ? err.message : undefined),
  })

  const remove = useMutation({
    mutationFn: () => api.del(`/api/servers/${serverId}`),
    onSuccess: () => {
      toastSuccess(t('servers.deleted'))
      setOpen(false)
      invalidate()
      onDeleted?.()
    },
    onError: (err) => toastError(t('servers.deleteFailed'), err instanceof ApiError ? err.message : undefined),
  })

  const unban = useMutation({
    mutationFn: (userId: string) => api.del(`/api/servers/${serverId}/bans/${userId}`),
    onSuccess: () => {
      toastSuccess(t('servers.unbanned'))
      void queryClient.invalidateQueries({ queryKey: ['bans', serverId] })
    },
    onError: (err) => toastError(t('servers.unbanFailed'), err instanceof ApiError ? err.message : undefined),
  })

  const leave = useMutation({
    mutationFn: () => api.post(`/api/servers/${serverId}/leave`, {}),
    onSuccess: () => {
      toastSuccess(t('servers.left'))
      setOpen(false)
      invalidate()
      onDeleted?.()
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : undefined
      toastError(t('servers.leaveFailed'), msg)
    },
  })

  const candidates = members.filter((m) => m.role !== undefined)
  const deleteMatches = confirmDelete.trim() === serverName.trim()

  return (
    <GlassDialog open={open} onOpenChange={setOpen}>
      <GlassButton size="sm" onClick={() => setOpen(true)} aria-label={t('servers.settingsTrigger')}>
        {t('servers.settingsTrigger')}
      </GlassButton>
      <GlassDialogContent>
        <div style={{ display: 'grid', gap: 16, maxHeight: '80dvh', overflowY: 'auto' }}>
          <div>
            <GlassDialogTitle>{serverName}</GlassDialogTitle>
            <GlassDialogDescription>{t('servers.settingsDescription')}</GlassDialogDescription>
          </div>

          <form onSubmit={save} style={{ display: 'grid', gap: 10 }}>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              {t('servers.serverNameLabel')}
              <GlassInput value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required aria-label={t('servers.serverNameLabel')} />
            </label>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              {t('servers.newIconOptional')}
              <input data-allow-raw
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                aria-label={t('servers.serverIconLabel')}
                onChange={(e) => setIcon(e.target.files?.[0] ?? null)}
              />
            </label>
            <GlassButton type="submit" material="tinted" className="bg-sky-500 text-white" size="sm" disabled={busy || !name.trim()}>
              {busy ? t('common.saving') : t('common.save')}
            </GlassButton>
          </form>

          <section aria-label={t('servers.bannedTitle')} style={{ display: 'grid', gap: 6 }}>
            <h3 style={{ margin: 0, fontSize: 13 }}>{t('servers.bannedTitle')}</h3>
            {(bansQuery.data ?? []).length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--lc-text-dim)' }}>
                {bansQuery.isLoading ? t('common.loadingShort') : t('servers.bannedEmpty')}
              </p>
            ) : (
              (bansQuery.data ?? []).map((b) => (
                <div key={b.user_id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
                  <span style={{ flex: 1 }}>{b.nickname}</span>
                  <GlassButton size="sm" disabled={unban.isPending} onClick={() => unban.mutate(b.user_id)}>
                    {t('servers.unban')}
                  </GlassButton>
                </div>
              ))
            )}
          </section>

          {isOwner ? (
            <section aria-label={t('servers.transferTitle')} style={{ display: 'grid', gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: 13 }}>{t('servers.transferTitle')}</h3>
              <GlassSelect
                label={t('servers.newOwnerLabel')}
                placeholder={t('servers.pickMember')}
                options={candidates.map((m) => ({ value: m.user_id, label: m.nickname }))}
                value={newOwnerId}
                onValueChange={setNewOwnerId}
              />
              <GlassButton size="sm" disabled={!newOwnerId || transfer.isPending} onClick={() => transfer.mutate()}>
                {t('servers.transfer')}
              </GlassButton>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--lc-text-dim)' }}>
                {t('servers.stayAdminHint')}
              </p>
            </section>
          ) : null}

          <section aria-label={t('servers.dangerZone')} style={{ display: 'grid', gap: 8, borderTop: '1px solid var(--lc-border)', paddingTop: 12 }}>
            <h3 style={{ margin: 0, fontSize: 13, color: 'var(--lc-danger)' }}>{t('servers.dangerZone')}</h3>
            <div>
              <GlassButton size="sm" disabled={leave.isPending} onClick={() => leave.mutate()}>
                {t('servers.leave')}
              </GlassButton>
              <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--lc-text-dim)' }}>
                {t('servers.leaveHint')}
              </p>
            </div>
            {isOwner ? (
              <div style={{ display: 'grid', gap: 6 }}>
                <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
                  {t('servers.deleteMinutesHint', { server: serverName })}
                  <GlassInput value={confirmDelete} onChange={(e) => setConfirmDelete(e.target.value)} aria-label={t('servers.deleteConfirmLabel')} />
                </label>
                <GlassButton size="sm" disabled={!deleteMatches || remove.isPending} onClick={() => remove.mutate()}>
                  {t('servers.deleteServer')}
                </GlassButton>
              </div>
            ) : null}
          </section>

          <GlassDialogFooter>
            <GlassDialogClose variant="quiet">{t('common.close')}</GlassDialogClose>
          </GlassDialogFooter>
        </div>
      </GlassDialogContent>
    </GlassDialog>
  )
}

export type { ChannelSummary }
