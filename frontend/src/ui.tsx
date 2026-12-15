// Единая точка UI-примитивов приложения: все контролы — из Liquid Glass
// (проверяется scripts/check-ui-primitives.sh). Своё — только re-export и тосты.
import { GlassToaster, toast } from '@/components/liquid-glass/glass-toast'
import { useT } from '@/i18n'

export { GlassToaster, toast }
export { GlassButton, GlassTabs, GlassCard, GlassBadge, GlassSlideToConfirm } from '@/components/liquid-glass'
export {
  GlassDialog,
  GlassDialogTrigger,
  GlassDialogContent,
  GlassDialogTitle,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogClose,
} from '@/components/liquid-glass/glass-dialog'
export { GlassInput } from '@/components/liquid-glass/glass-input'
export { GlassSearch } from '@/components/liquid-glass/glass-search'
export { GlassSelect } from '@/components/liquid-glass/glass-select'
export { Switch } from '@/components/liquid-glass/controls/Switch'
export { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
export {
  GlassMenu,
  GlassMenuTrigger,
  GlassMenuContent,
  GlassMenuItem,
  GlassMenuSeparator,
} from '@/components/liquid-glass/glass-menu'

/** Тостер: один экземпляр на приложение, монтируется в App. */
export function AppToaster() {
  const t = useT()
  return <GlassToaster aria-label={t('common.notifications')} />
}

export function toastError(title: string, description?: string) {
  toast(title, description ? { description } : undefined)
}

export function toastSuccess(title: string) {
  toast.success(title)
}
