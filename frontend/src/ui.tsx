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
// GlassInput рендерит WebGL-слой, который на слабом железе/видеокарте при
// печати каждый символ перерисовывает стекло — ввод отстаёт от пальцев.
// Поэтому в приложении GlassInput заменён на FastInput (тот же API,
// обычный быстрый input в стеклянной обёртке на CSS): визуально близко,
// а печатает мгновенно. Сам GlassInput кита не трогаем (verbatim).
import { forwardRef, type ComponentPropsWithoutRef } from 'react'

type FastInputProps = Omit<ComponentPropsWithoutRef<'input'>, 'size'> & {
  size?: 'sm' | 'md' | 'lg'
  start?: React.ReactNode
  end?: React.ReactNode
  clearable?: boolean
  clearLabel?: string
  shake?: boolean
  material?: 'clear' | 'tinted'
  tint?: number
  blur?: number
  optics?: unknown
  inputClassName?: string
  onValueChange?: (value: string, details?: unknown) => void
  controller?: unknown
}

const fastInputHeights = { sm: 32, md: 40, lg: 48 } as const

export const GlassInput = forwardRef<HTMLInputElement, FastInputProps>(function GlassInput(
  { size = 'md', start, end, clearable = true, clearLabel, shake, material, tint, blur, optics, className = '', inputClassName = '', onValueChange, controller, onChange, value, defaultValue, ...rest },
  ref,
) {
  const showClear = clearable && value !== undefined && value !== '' && !rest.disabled && !rest.readOnly
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onChange?.(e)
    onValueChange?.(e.currentTarget.value, e)
  }
  return (
    <div
      className={`group/glass relative inline-flex shrink-0 items-center gap-2 rounded-full border border-black/10 bg-white/70 shadow-sm backdrop-blur-md dark:border-white/15 dark:bg-neutral-900/70 ${className}`}
      style={{ height: fastInputHeights[size], paddingLeft: 16, paddingRight: 16 }}
    >
      {start ? <span className="flex shrink-0 items-center opacity-60 select-none">{start}</span> : null}
      <input
        ref={ref}
        value={value}
        defaultValue={defaultValue}
        onChange={handleChange}
        className={`h-full min-w-0 flex-1 bg-transparent font-medium text-[16px] outline-none placeholder:font-normal placeholder:text-current/50 disabled:cursor-not-allowed sm:text-sm ${inputClassName}`}
        {...rest}
      />
      {end ? <span className="flex shrink-0 items-center opacity-60 select-none">{end}</span> : null}
      {showClear ? (
        <button
          type="button"
          aria-label={clearLabel ?? 'Clear'}
          onClick={() => {
            const el = (document.activeElement as HTMLInputElement | null)
            // Очистка через нативный setter, чтобы React-состояние обновилось штатно.
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
            if (setter && el) { setter.call(el, ''); el.dispatchEvent(new Event('input', { bubbles: true })) }
            el?.focus()
          }}
          className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full outline-none"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" aria-hidden className="size-4">
            <path d="M7 7l10 10M17 7 7 17" />
          </svg>
        </button>
      ) : null}
    </div>
  )
})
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
