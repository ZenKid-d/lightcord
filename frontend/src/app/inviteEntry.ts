// Invite-фрагмент (§4.12): ссылка вида https://$DOMAIN/#/invite/<token>.
// Fragment не отправляется на сервер; SPA читает его ДО роутера (ранний скрипт
// в index.html), сохраняет в sessionStorage ('lc_invite_token') и сразу стирает
// адресную строку через history.replaceState (чистый /#/join). Без сессии:
// пользователь логинится, затем возвращается на /join.

export const INVITE_TOKEN_KEY = 'lc_invite_token'

/** Разобрать location.hash вида '#/invite/<token>'. Возвращает токен или null. */
export function parseInviteFragment(hash: string): string | null {
  const m = hash.match(/^#\/invite\/([^/]+)\/?$/)
  return m ? decodeURIComponent(m[1]) : null
}

/** Прочитать токен из hash (если ещё не стёрт ранним скриптом) ИЛИ из sessionStorage. */
export function takeInviteHashToken(): string | null {
  const fromHash = parseInviteFragment(window.location.hash || '')
  if (fromHash) return fromHash
  try {
    return window.sessionStorage.getItem(INVITE_TOKEN_KEY)
  } catch {
    return null
  }
}

/** Сохранить токен в sessionStorage и сразу стереть fragment из URL и истории. */
export function stashInviteToken(token: string): void {
  try {
    window.sessionStorage.setItem(INVITE_TOKEN_KEY, token)
  } catch {
    /* storage недоступен (приватный режим) — токен потерян, пользователь вставит вручную */
  }
  cleanInviteFragment()
}

/** Убрать fragment из адресной строки без перезагрузки (replaceState, не pushState). */
export function cleanInviteFragment(): void {
  if (!window.location.hash.startsWith('#/invite/')) return
  try {
    window.history.replaceState(null, '', window.location.pathname + window.location.search + '#/join')
  } catch {
    /* noop */
  }
}

export function peekInviteToken(): string | null {
  try {
    return window.sessionStorage.getItem(INVITE_TOKEN_KEY)
  } catch {
    return null
  }
}

export function clearInviteToken(): void {
  try {
    window.sessionStorage.removeItem(INVITE_TOKEN_KEY)
  } catch {
    /* noop */
  }
}
