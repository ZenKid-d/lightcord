// Русские сообщения ошибок API. Коды — с бэкенда (AppError {code,message}),
// здесь только человеческий перевод; сырой code остаётся доступен в ApiError.code.

export const API_ERROR_RU: Record<string, string> = {
  account_pending: 'Заявка ещё на рассмотрении. Владелец подтвердит её вручную.',
  account_rejected: 'Заявка отклонена владельцем инстанса.',
  application_expired: 'Срок рассмотрения заявки истёк. Подайте заявку заново.',
  invalid_credentials: 'Неверный логин или пароль.',
  nickname_taken: 'Этот ник уже занят.',
  email_taken: 'Эта почта уже используется.',
  nickname_invalid: 'Ник должен быть от 2 до 32 символов: буквы, цифры, точки, дефисы и подчёркивания.',
  password_too_short: 'Пароль должен быть не короче 8 символов.',
  password_too_long: 'Пароль должен быть не длиннее 72 символов.',
  unauthorized: 'Сессия истекла. Войдите снова.',
  forbidden: 'Недостаточно прав для этого действия.',
  not_found: 'Не найдено.',
  conflict: 'Конфликт состояния. Обновите страницу.',
  invite_invalid: 'Ссылка-приглашение недействительна или уже отозвана.',
  invite_expired: 'Ссылка-приглашение больше не действует.',
  banned: 'Вы заблокированы на этом сервере.',
  owner_must_transfer: 'Владелец не может выйти из сервера. Сначала передайте владение.',
  cannot_kick_owner: 'Владельца сервера нельзя исключить.',
  cannot_demote_owner: 'Владельца сервера нельзя понизить.',
  rate_limited: 'Слишком много попыток. Подождите немного и попробуйте снова.',
  voice_full: 'В голосовом канале уже 6 человек.',
  payload_too_large: 'Файл больше 50 МиБ.',
  unsupported_media: 'Недопустимый тип файла (нужна картинка png/jpeg/gif/webp).',
  internal_error: 'Внутренняя ошибка сервера. Попробуйте позже.',
  network_error: 'Нет связи с сервером. Проверьте интернет.',
}

export function apiErrorMessage(code: string | undefined, fallback?: string): string {
  if (code && API_ERROR_RU[code]) return API_ERROR_RU[code]
  return fallback ?? 'Что-то пошло не так. Попробуйте ещё раз.'
}
