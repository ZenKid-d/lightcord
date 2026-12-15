// Локализованные сообщения ошибок API. Коды — с бэкенда (AppError {code,message});
// здесь только человеческий перевод под текущий язык; сырой code остаётся в ApiError.code.
// Ключи словаря apiErrors.* обязаны существовать в ru/en (проверяется тестом покрытия).
import { getCurrentLang } from './currentLang'
import { translate } from './index'

export function apiErrorMessage(code: string | undefined, fallback?: string): string {
  const lang = getCurrentLang()
  if (code) {
    const hit = translate(lang, `apiErrors.${code}`)
    // translate возвращает сам path при промахе — тогда это не перевод.
    if (hit !== `apiErrors.${code}`) return hit
  }
  return fallback ?? translate(lang, 'common.somethingWrong')
}
