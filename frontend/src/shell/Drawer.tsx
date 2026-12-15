import type { ReactNode } from 'react'
import { GlassButton } from '@/ui'
import { useT } from '@/i18n'

// Мобильный drawer: выезжающая панель слева/справа с затемнением фона.
// Панель — plain div (не стекло), внутри — обычные элементы и стеклянные контролы.
export function Drawer({
  open,
  side = 'left',
  title,
  onClose,
  children,
}: {
  open: boolean
  side?: 'left' | 'right'
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const t = useT()
  if (!open) return null
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50,
        background: 'rgba(4, 6, 12, 0.55)',
        display: 'flex',
        justifyContent: side === 'left' ? 'flex-start' : 'flex-end',
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: 'min(320px, 86vw)',
          height: '100%',
          background: 'var(--lc-bg-1)',
          borderRight: side === 'left' ? '1px solid var(--lc-border)' : undefined,
          borderLeft: side === 'right' ? '1px solid var(--lc-border)' : undefined,
          display: 'flex',
          flexDirection: 'column',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 12px',
            borderBottom: '1px solid var(--lc-border)',
          }}
        >
          <strong style={{ fontSize: 15 }}>{title}</strong>
          <GlassButton size="sm" aria-label={t('common.close')} onClick={onClose}>
            ✕
          </GlassButton>
        </div>
        <div style={{ overflowY: 'auto', flex: 1, padding: 10 }}>{children}</div>
      </div>
    </div>
  )
}
