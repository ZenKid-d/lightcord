// Текущий язык вне React (для ApiError/тостов из не-компонентного кода).
// Источник правды — LocaleProvider; здесь только чтение localStorage + подписка на смену.
import type { Lang } from './types'

const STORAGE_KEY = 'lc-lang'
const listeners = new Set<(lang: Lang) => void>()
let current: Lang | null = null

function readStored(): Lang {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY)
    if (v === 'en' || v === 'ru') return v
  } catch {
    /* noop */
  }
  return 'ru'
}

/** Текущий язык: сначала кэш провайдера, иначе localStorage, иначе 'ru'. */
export function getCurrentLang(): Lang {
  if (current) return current
  return readStored()
}

/** Провайдер сообщает смену языка (вызывается из LocaleProvider). */
export function setCurrentLang(lang: Lang): void {
  current = lang
  for (const fn of listeners) fn(lang)
}

export function onLangChange(fn: (lang: Lang) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export type { Lang }
