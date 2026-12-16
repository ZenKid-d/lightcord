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
// GlassInput кита: стекло рисует WebGL-движок. На слабом железе при печати
// каждый символ дёргал droplet-переход (merged->apart), layout и полный
// repaint стекла — ввод отставал. Оптимизация на уровне приложения (кит
// не трогаем, verbatim):
// - clearable=false: нет droplet-кнопки — нет переключения режима стекла
//   и анимации ширины на каждый символ (главный источник перерисовок);
// - меньший blur стекла поля (2 вместо 3.5): дешевле frost-проход;
// - остальное API кита без изменений (value/onChange, shake, материал).
import { forwardRef, type ComponentPropsWithoutRef } from 'react'
import { GlassInput as KitGlassInput } from '@/components/liquid-glass/glass-input'

type OptimizedGlassInputProps = ComponentPropsWithoutRef<typeof KitGlassInput>

export const GlassInput = forwardRef<HTMLInputElement, OptimizedGlassInputProps>(
  function GlassInput(props, ref) {
    const { clearable, blur, ...rest } = props as OptimizedGlassInputProps & {
      clearable?: boolean
      blur?: number
    }
    void clearable
    void blur
    return <KitGlassInput ref={ref} clearable={false} blur={2} {...rest} />
  },
)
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
