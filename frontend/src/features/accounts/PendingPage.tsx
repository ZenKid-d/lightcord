import { useSearchParams, Link } from 'react-router-dom'
import { GlassButton, GlassCard } from '@/ui'

function formatSubmitted(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' })
}

// Экран ожидания одобрения. submitted_at приходит из ответа логина (403
// account_pending) или регистрации (202) — отдельного анонимного эндпоинта нет.
export function PendingPage() {
  const [params] = useSearchParams()
  const submitted = formatSubmitted(params.get('submitted_at'))

  return (
    <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 16 }}>
      <GlassCard className="w-full" >
        <div style={{ maxWidth: 420, width: '100%', padding: 28, display: 'grid', gap: 12 }}>
          <h1 style={{ margin: 0, fontSize: 20 }}>Заявка на рассмотрении</h1>
          <p style={{ margin: 0, color: 'var(--lc-text-dim)', fontSize: 14, lineHeight: 1.6 }}>
            Владелец инстанса рассмотрит заявку вручную. Как только её одобрят, сможете войти с тем же логином и паролем.
          </p>
          {submitted ? (
            <p style={{ margin: 0, fontSize: 13, color: 'var(--lc-text-dim)' }}>Дата подачи: {submitted}</p>
          ) : null}
          <Link to="/login" style={{ textDecoration: 'none' }}>
            <GlassButton size="md">Ко входу</GlassButton>
          </Link>
        </div>
      </GlassCard>
    </main>
  )
}
