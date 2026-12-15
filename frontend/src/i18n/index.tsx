import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from '@/api/client'
import { ru, type Dictionary } from './ru'
import { en } from './en'
import type { Lang } from './types'
import { setCurrentLang } from './currentLang'

export type { Lang }
export type { Dictionary }

const DICTS: Record<Lang, Dictionary> = { ru, en }
const STORAGE_KEY = 'lc-lang'

export function intlLocale(lang: Lang): string {
  return lang === 'ru' ? 'ru-RU' : 'en-US'
}

function detectInitialLang(): Lang {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    if (saved === 'en' || saved === 'ru') return saved
  } catch {
    /* storage unavailable */
  }
  return 'ru'
}

/** Значения словаря: только строки на листьях. */
type DictLeaf<T> = T extends string ? string : { [K in keyof T]: DictLeaf<T[K]> }
export type DictValues = DictLeaf<Dictionary>

/** Подстановка {param} в шаблон; отсутствующий параметр остаётся как есть. */
export function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (m, key: string) =>
    Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : m,
  )
}

/** Разрешение точечного пути ("auth.signIn") в заданном словаре. */
export function lookupPath(dict: unknown, path: string): string | undefined {
  let cur: unknown = dict
  for (const part of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[part]
  }
  return typeof cur === 'string' ? cur : undefined
}

/**
 * Чистый перевод: ищет path в текущем языке, при промахе — в русском
 * (дефолтный словарь), при полном промахе — возвращает сам path.
 * Параметры {name} подставляются после выбора строки.
 */
export function translate(lang: Lang, path: string, params?: Record<string, string | number>): string {
  const found = lookupPath(DICTS[lang], path) ?? lookupPath(ru, path) ?? path
  return interpolate(found, params)
}

interface LocaleCtxValue {
  lang: Lang
  setLang: (lang: Lang) => void
  t: (path: string, params?: Record<string, string | number>) => string
  locale: string
}

const LocaleContext = createContext<LocaleCtxValue>({
  lang: 'ru',
  setLang: () => undefined,
  t: (path) => path,
  locale: 'ru-RU',
})

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(detectInitialLang)

  const setLang = useCallback((next: Lang) => {
    setLangState(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      /* storage unavailable */
    }
    // Профиль: best-effort PATCH /api/me {locale}; ошибка игнорируется (локальный выбор главнее).
    void api.patch('/api/me', { locale: next }).catch(() => undefined)
  }, [])

  useEffect(() => {
    document.documentElement.lang = lang
    setCurrentLang(lang)
  }, [lang])

  const value = useMemo<LocaleCtxValue>(
    () => ({
      lang,
      setLang,
      locale: intlLocale(lang),
      t: (path, params) => translate(lang, path, params),
    }),
    [lang, setLang],
  )

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
}

export function useLocale(): LocaleCtxValue {
  return useContext(LocaleContext)
}

/** Хук перевода: const { t } = useT() */
export function useT(): LocaleCtxValue['t'] {
  return useContext(LocaleContext).t
}

/** Сырой словарь текущего языка (для мест, где нужен объект целиком, напр. ошибки API). */
export function useDict(): Dictionary {
  const { lang } = useContext(LocaleContext)
  return DICTS[lang]
}
