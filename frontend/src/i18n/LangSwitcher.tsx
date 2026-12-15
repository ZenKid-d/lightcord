import { GlassTabs } from '@/ui'
import { useLocale, type Lang } from './index'

/** Переключатель языка RU/EN (GlassTabs — стекло-контрол, НЕ сырой select/button). */
export function LangSwitcher({ size = 'sm' }: { size?: 'sm' | 'md' }) {
  const { lang, setLang, t } = useLocale()
  return (
    <GlassTabs
      size={size}
      aria-label={t('common.language')}
      value={lang}
      onValueChange={(v) => {
        if (v === 'ru' || v === 'en') setLang(v as Lang)
      }}
      options={[
        { value: 'ru', label: t('common.langRu') },
        { value: 'en', label: t('common.langEn') },
      ]}
    />
  )
}
