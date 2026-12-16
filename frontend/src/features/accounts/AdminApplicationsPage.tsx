import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api, ApiError } from '@/api/client'
import type { RegistrationApplication } from '@/api/types'
import { GlassButton, GlassCard, toastError, toastSuccess } from '@/ui'
import { useLocale } from '@/i18n'

// Админка владельца инстанса: заявки на регистрацию (pending), approve/reject.
// Доступна только владельцу (RequireOwner на маршруте + проверка на бэкенде).
const cardStyle: React.CSSProperties = { maxWidth: 640, width: '100%', padding: 28, textAlign: 'center' }

export function AdminApplicationsPage() {
  const { t, locale } = useLocale()
  const queryClient = useQueryClient()
  const query = useQuery<RegistrationApplication[]>({
    queryKey: ['admin-applications'],
    queryFn: () => api.get<RegistrationApplication[]>('/api/admin/applications?status=pending'),
  })

  const decide = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'approve' | 'reject' }) =>
      api.post(`/api/admin/applications/${id}/${action}`),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['admin-applications'] })
      toastSuccess(vars.action === 'approve' ? t('adminApplications.approved') : t('adminApplications.rejected'))
    },
    onError: (err) => {
      toastError(t('adminApplications.processFailed'), err instanceof ApiError ? err.message : undefined)
    },
  })

  return (
    <main style={{ minHeight: '100dvh', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', placeItems: 'center', padding: 16 }}>
      <GlassCard style={{ maxWidth: 640, width: "100%", justifySelf: "center" }} className="w-full">
        <div style={cardStyle}>
          <h1 style={{ margin: '0 0 8px', fontSize: 20 }}>{t('adminApplications.title')}</h1>
          <p style={{ margin: '0 0 16px', color: 'var(--lc-text-dim)', fontSize: 13 }}>
            {t('adminApplications.subtitle')}
          </p>

          {query.isLoading ? (
            <p style={{ color: 'var(--lc-text-dim)', fontSize: 14 }}>{t('common.loading')}</p>
          ) : query.isError ? (
            <p role="alert" style={{ color: 'var(--lc-danger)', fontSize: 14 }}>
              {t('adminApplications.loadFailed')}
            </p>
          ) : (query.data?.length ?? 0) === 0 ? (
            <p style={{ color: 'var(--lc-text-dim)', fontSize: 14 }}>{t('adminApplications.empty')}</p>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>
              {query.data!.map((app) => (
                <li
                  key={app.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '10px 14px',
                    borderRadius: 14,
                    background: 'var(--lc-panel)',
                    border: '1px solid var(--lc-border)',
                  }}
                >
                  <div style={{ display: 'grid', gap: 2, minWidth: 0 }}>
                    <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis' }}>{app.nickname}</span>
                    <span style={{ fontSize: 13, color: 'var(--lc-text-dim)' }}>
                      {app.email} · {new Date(app.created_at).toLocaleString(locale)}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                    <GlassButton
                      size="sm"
                      material="tinted"
                      className="bg-emerald-500 text-white"
                      disabled={decide.isPending}
                      onClick={() => decide.mutate({ id: app.id, action: 'approve' })}
                    >
                      {t('adminApplications.approve')}
                    </GlassButton>
                    <GlassButton
                      size="sm"
                      material="tinted"
                      className="bg-rose-500 text-white"
                      disabled={decide.isPending}
                      onClick={() => decide.mutate({ id: app.id, action: 'reject' })}
                    >
                      {t('adminApplications.reject')}
                    </GlassButton>
                  </div>
                </li>
              ))}
            </ul>
          )}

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
