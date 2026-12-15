import { GlassButton } from '@/ui'

// Нижняя мобильная навигация (<768px): Серверы / Каналы / Голос / Профиль.
// Активный раздел — обычный plain-элемент (панели не стекло, только контролы).
export type MobileTab = 'servers' | 'channels' | 'voice' | 'profile'

export function MobileNav({
  tab,
  onChange,
}: {
  tab: MobileTab
  onChange: (tab: MobileTab) => void
}) {
  const items: { id: MobileTab; label: string; icon: string }[] = [
    { id: 'servers', label: 'Серверы', icon: '▦' },
    { id: 'channels', label: 'Каналы', icon: '☰' },
    { id: 'voice', label: 'Голос', icon: '🎙' },
    { id: 'profile', label: 'Профиль', icon: '👤' },
  ]
  return (
    <nav
      aria-label="Навигация"
      style={{
        display: 'flex',
        gap: 6,
        padding: '8px 10px calc(8px + env(safe-area-inset-bottom))',
        background: 'var(--lc-panel)',
        borderTop: '1px solid var(--lc-border)',
      }}
    >
      {items.map((item) => (
        <div key={item.id} style={{ flex: 1, minWidth: 0 }}>
          <GlassButton
            size="sm"
            material={tab === item.id ? 'tinted' : 'clear'}
            className={tab === item.id ? 'bg-sky-500 text-white w-full' : 'w-full'}
            aria-label={item.label}
            aria-current={tab === item.id ? 'page' : undefined}
            onClick={() => onChange(item.id)}
          >
            <span aria-hidden>{item.icon}</span>
            <span style={{ fontSize: 11 }}>{item.label}</span>
          </GlassButton>
        </div>
      ))}
    </nav>
  )
}
