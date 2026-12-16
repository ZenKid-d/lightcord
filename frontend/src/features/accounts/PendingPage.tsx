import { useSearchParams, Link } from 'react-router-dom'
import { GlassButton, GlassCard } from '@/ui'
import { useLocale } from '@/i18n'
import { LangSwitcher } from '@/i18n/LangSwitcher'

function formatSubmitted(iso: string | null, locale: string): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
}

// Экран ожидания одобрения. submitted_at приходит из ответа логина (403
// account_pending) или регистрации (202) — отдельного анонимного эндпоинта нет.
export function PendingPage() {
  const { t, locale } = useLocale()
  const [params] = useSearchParams()
  const submitted = formatSubmitted(params.get('submitted_at'), locale)

  return (
    <main style={{ minHeight: '100dvh', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', placeItems: 'center', padding: 16 }}>
      <GlassCard style={{ maxWidth: 420, width: "100%", justifySelf: "center" }} className="w-full">
        <div style={{ maxWidth: 420, width: '100%', padding: 28, display: 'grid', gap: 12, textAlign: 'center', justifyItems: 'center' }}>
          <div style={{ justifySelf: 'end' }}>
            <LangSwitcher />
          </div>
          <h1 style={{ margin: 0, fontSize: 20 }}>{t('auth.pendingTitle')}</h1>
          <p style={{ margin: 0, color: 'var(--lc-text-dim)', fontSize: 14, lineHeight: 1.6 }}>
            {t('auth.pendingBody')}
          </p>
          {submitted ? (
            <p style={{ margin: 0, fontSize: 13, color: 'var(--lc-text-dim)' }}>{t('auth.submittedAt')}: {submitted}</p>
          ) : null}
          <Link to="/login" style={{ textDecoration: 'none' }}>
            <GlassButton size="md">{t('auth.toLogin')}</GlassButton>
          </Link>
        </div>
      </GlassCard>
    </main>
  )
}
