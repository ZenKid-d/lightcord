// Единая точка UI-примитивов приложения: все контролы — из Liquid Glass
// (проверяется scripts/check-ui-primitives.sh). Своё — только re-export и тосты.
import { GlassToaster, toast } from '@/components/liquid-glass/glass-toast'
import { useT } from '@/i18n'

export { GlassToaster, toast }
export { GlassButton, GlassTabs, GlassCard, GlassBadge, GlassSlideToConfirm, GlassActionButton } from '@/components/liquid-glass'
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
    const { clearable, blur, onChange, onValueChange, ...rest } = props as OptimizedGlassInputProps & {
      clearable?: boolean
      blur?: number
      onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void
      onValueChange?: (value: string, details?: unknown) => void
    }
    void clearable
    void blur
    // Один канал обновления: SDK вызывает onValueChange на каждый символ;
    // отсюда синхронно дёргаем пользовательский onChange с актуальным
    // значением из DOM. Раньше onChange шёл отдельным React-каналом и при
    // быстрой печати каналы расходились — терялись символы.
    const handleValueChange = (next: string, details?: unknown) => {
      onValueChange?.(next, details)
      if (!onChange) return
      const el = typeof document !== 'undefined' ? (document.activeElement as HTMLInputElement | null) : null
      const evt = {
        target: el && 'value' in el ? el : { value: next },
        currentTarget: el && 'value' in el ? el : { value: next },
      } as unknown as React.ChangeEvent<HTMLInputElement>
      onChange(evt)
    }
    // Светлее: tinted-стекло берёт фон из нашего класса вместо почти чёрного
    // дефолта clear-материала в тёмной теме. className мержится с пользовательским.
    const lightClass = ['bg-white/12 dark:bg-white/14 border border-white/15', rest.className ?? '']
      .filter(Boolean)
      .join(' ')
    return (
      <KitGlassInput
        ref={ref}
        clearable={false}
        blur={2}
        material="tinted"
        onValueChange={handleValueChange}
        {...rest}
        className={lightClass}
      />
    )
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
