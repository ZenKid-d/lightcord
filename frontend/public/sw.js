// Service worker push-уведомлений (§4.10).
// Payload строго {type, channelId|dmId, messageId} — без текста и ника:
// сервер шифрует тело aes128gcm, текст сообщения сюда НЕ попадает.
// SW показывает общее уведомление и ведёт в приложение при клике.

self.addEventListener('push', (event) => {
  let payload = { type: 'message' }
  try {
    payload = event.data ? event.data.json() : payload
  } catch {
    /* кривой payload — покажем общее уведомление */
  }
  const isDm = payload.type === 'dm.message'
  const title = isDm ? 'Новое личное сообщение' : payload.type === 'admin.application' ? 'Новая заявка на регистрацию' : 'Новое сообщение'
  const options = {
    body: 'Откройте LightCord, чтобы прочитать.',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: payload,
  }
  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = event.notification.data || {}
  const target = data.dmId ? '/' : data.channelId ? '/' : '/'
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) {
          client.navigate(target)
          return client.focus()
        }
      }
      return clients.openWindow(target)
    }),
  )
})
