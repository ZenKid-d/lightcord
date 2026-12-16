# LightCord — закрытый web-инстанс чата для владельца и друзей

Аналог Discord в браузере: серверы и каналы, текстовый чат в реальном времени,
личные сообщения, голос (WebRTC mesh до 6 человек), вложения до 50 МиБ,
реакции, поиск, push-уведомления. Интерфейс на русском, дизайн — Liquid Glass.
Бэкенд только на Rust; Node используется лишь на стадии сборки фронтенда и
не попадает в продакшен-образы.

Подробная спецификация: `.omc/specs/deep-interview-lightcord-discord-clone.md`.
План реализации (этапы S1–S6, критерии AC): `.omc/plans/ralplan-lightcord.md`.
Предусловия развёртывания: `docs/s1-prerequisites.md`.

## Установка Liquid Glass

Фронтенд: React 19 + Vite + TypeScript + Tailwind CSS v4, алиас `@/` на `src/`.

- Установка (пин версии, никогда `@latest`):

  ```bash
  npx shadcn@4.24.1 add https://liquidglass.onemorethink.dev/r/liquid-glass.json
  ```

  Команда ставит все компоненты в `components/liquid-glass/` (MIT, glass рисуется
  движком на чистом TypeScript + WebGL2, поведение — из UI SDK).
- Альтернатива вручную: скопировать `src/components/liquid-glass/` из
  [github.com/bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass)
  дословно в `frontend/src/components/liquid-glass/`. Никакого npm-пакета и
  отдельного CSS-файла не нужно: компоненты сами инжектят нужные правила.
- Зависимости UI SDK: `@ui-sdk/core`, `@ui-sdk/react` (для GlassButton, GlassTabs,
  GlassSelect, GlassDropdownMenu, GlassPopover, GlassMenu, GlassSearch, GlassInput,
  GlassDialog, GlassToaster, Switch, Checkbox) и `three` (RangeSlider, Switch, Checkbox).
- **Движок и шейдер не переизобретать и не «упрощать»:** вид зависит от точных
  констант. Кастомизация — только документированными props и классами
  (`className`, `bg-*`, `text-*`, `--glass-tint`). Компоненты не редактируются вручную.
- Исключение — правки мобильного переполнения (одобрены владельцем): в
  `glass-tabs.tsx` корень с `max-w-full min-w-0`, подпись сегмента переносится
  (`min-h-*` вместо `h-*`, без `whitespace-nowrap`); в `controls/Switch.tsx`
  строка и `<label>` получили `max-w-full/min-w-0`. При переустановке кита их
  нужно перенести заново (см. `git log -- frontend/src/components/liquid-glass`).
- Тёмная/светлая тема: стекло читает цвета из CSS, поэтому следует теме приложения.
  При недоступном WebGL2 библиотека деградирует в CSS-fallback без поломки лейаута.

## Сборка

Локально (без Docker):

```bash
# бэкенд
cd backend && cargo check && cargo test --lib
# фронтенд
cd frontend && npm ci && npm run build
```

Docker-сборка:

- `backend/Dockerfile` — multi-stage: builder собирает Rust с `SQLX_OFFLINE=true`
  (оффлайн-метаданные sqlx лежат в `backend/.sqlx/` и коммитятся), runtime —
  `debian:trixie-slim` + `postgresql-client-17`, без Node.
- `deploy/caddy/Dockerfile` — node-стадия `npm ci && npm run build`, затем `caddy:2`
  только с готовым `dist/`. Node-рантайма в проде нет.
- Секреты (`TURN_SECRET` и прочие) генерируются на dev-машине:
  `openssl rand -base64 32`; VAPID-ключи: `npx web-push generate-vapid-keys`.
  `.env` не коммитится (проверка: `git check-ignore .env`).

## Деплой на Yandex VM

Предусловия чеклистом — `docs/s1-prerequisites.md` (аккаунт и биллинг Yandex Cloud,
бакет Object Storage с versioning и lifecycle, сервисный аккаунт и ключи S3, домен,
установка `yc` CLI).

1. Создать VM по пресету: платформа `standard-v3`, **2 vCPU, 4 ГБ RAM,
   `core_fraction=100%`, диск `network-ssd` 30 ГБ, публичный статический IPv4**.
2. Создать DNS A-запись `$DOMAIN -> PUBLIC_IP` **до первого старта Caddy**
   (Let's Encrypt HTTP-01 требует доступности портов 80 и 443).
3. Применить security group: `deploy/yc/security-group.sh` открывает 80/443 tcp,
   3478 tcp+udp, диапазон релея TURN (`TURN_MIN_PORT..TURN_MAX_PORT`/udp) и
   22/tcp только с `$SSH_CIDR`.
4. Заполнить `.env` из `.env.example`. Порт PostgreSQL наружу **не публикуется**.
5. Поднять стек: `docker compose up -d --wait`. Сервисы: `postgres` (17), `app`
   (Rust, порт наружу не публикуется), `caddy` (80/443, Let's Encrypt автоматически),
   `coturn` (`network_mode: host` — Docker NAT ломает UDP-релей).
6. **TRUNCATE запрещён:** statement-level триггер `BEFORE TRUNCATE ... RAISE EXCEPTION`
   в миграциях защищает outbox от тихой потери ключей (row-триггеры TRUNCATE не запускает).
   Не обходить.

Caddy: `request_body /api/* { max_size 55MB }`, `encode` исключает вложения,
аватары и иконки, SPA fallback `try_files {path} /index.html`, HSTS и CSP.
Backend принимает `X-Forwarded-For`/`X-Real-IP` только от `TRUSTED_PROXY_CIDR`.

## Создание владельца инстанса

Владелец создаётся только через CLI, обычным запросом на регистрацию — никогда
(partial unique index гарантирует единственность, второй вызов падает):

```bash
docker compose exec -it app lightcord create-owner --nickname <ник> --email <почта>
```

Флаг `-it` обязателен: пароль читается с TTY без эха. Дальнейшие заявки
подтверждает только владелец (экран админки или CLI `lightcord list-applications` /
`lightcord approve --id ...` / `lightcord reject --id ...`).

## Бэкапы

- Ежедневно в 03:00 systemd-таймер (`deploy/backup/systemd/lightcord-backup.timer`)
  вызывает:

  ```bash
  docker compose exec -T app lightcord backup
  ```

  Команда реализована на Rust (`aws-sdk-s3`): транзакция `REPEATABLE READ`
  остаётся открытой до конца `pg_dump` и multipart-загрузки; вывод шифруется
  `age` публичным ключом `BACKUP_AGE_RECIPIENT` и пишется в префикс `pg/`
  бакета Object Storage. При сбое — `AbortMultipartUpload`, exit ≠ 0, маркер
  не обновляется. Маркер `/var/lib/lightcord/backup-ok.json` пишется на
  именованный volume `lightcord_state` только после успешной проверки.
  **Принятая цена:** длинная транзакция задерживает VACUUM (для малой БД приемлемо).
- Расписание снапшотов диска VM: ежедневно, retention 7 дней
  (`yc compute snapshot-schedule`), привязка к диску VM.
- Lifecycle бакета: `pg/` — `Expiration` 30 дней + `NoncurrentVersionExpiration`
  1 день (физический срок ≈31 день); вложения/аватары/иконки —
  `NoncurrentVersionExpiration` 30 дней. **App-удаление стирает все версии
  объекта** (приватность приоритетнее окна восстановления; цена принята осознанно).
- Ежечасный `check.sh`: проверяет свежесть маркера (<26 ч) и свободное место
  диска (предупреждение при <20%). Канал уведомления выбирает владелец.

## Восстановление

Восстановление всегда на машине владельца, приватный ключ `age` не покидает её
(оффлайн-копия identity минимум в двух местах вне VM — единственная точка отказа
всех бэкапов; `restore_drill` первым шагом проверяет расшифровку тестового дампа):

1. Скачать последний `pg/*.dump.age`, расшифровать локально приватным ключом `age`,
   восстановить в стендовый PostgreSQL 17 (`lightcord_restore`), сверить
   `SELECT count(*) FROM messages` с `messages-count` из метаданных объекта.
2. Полная сверка вложений: список ключей `ListObjectsV2` по префиксам `attachments/`
   и `thumbs/` сверяется со строками дампа. Пропавшие допустимы только из
   `s3_deletions` с `done_at` после момента бэкапа (журнал хранится 30 дней).
3. После restore в боевую БД **обязательно** (дамп откатывает также отозванные
   сессии и пароли):
   - `DELETE FROM sessions;`
   - `DELETE FROM push_subscriptions;`
   - повторить отзывы из `audit_log` после даты дампа (reset-password, kick, ban, reject);
   - строки `attachments` с отсутствующими объектами пометить: сообщения остаются,
     вложения отдают 404.
4. Пока шаги 3 не выполнены, инстанс пользователям не открывается.

RPO = 24 часа: сообщения за последние сутки до сбоя при восстановлении теряются.

## Тестирование

```bash
# unit (без БД)
cd backend && cargo test --lib
# integration: нужен docker-compose.test.yml (postgres + minio + caddy)
cargo test --test '*'
# фронтенд unit
cd frontend && npm run test
# e2e Playwright, 4 проекта: desktop-chromium 1440x900, mobile-chrome 390x844,
# mobile-webkit 390x844, no-webgl (--disable-3d-apis), см. frontend/e2e/
npx playwright test
# запрет сырых <button>/<input>/<dialog>/<textarea> вне liquid-glass
bash scripts/check-ui-primitives.sh
```

Ручные проверки: голос с iPhone Safari и Android Chrome в разных сетях
(включая мобильную точку доступа/CGNAT), push на Android/desktop и на iPhone
после установки PWA на экран «Домой», trickle-ice извне VM (relay-кандидаты),
русский UI по чек-листу экранов.

## Спайки

Результаты фиксируются в README и в ADR; до выполнения спайка соответствующее
решение не считается подтверждённым.

| Спайк | Что проверяется | Когда | Статус |
|---|---|---|---|
| Y | Yandex S3: `put_object`, multipart (части ≥5 МиБ), `request_checksum_calculation=WhenRequired`; versioning, `ListObjectVersions`, `DeleteObject(versionId)`; клиентский `Range` в presigned GET; enforcement `Content-Length` в presigned PUT; поддержка `response-content-type`/`response-content-disposition`; lifecycle-правила срабатывают | S1 | PENDING (нужны бакет и ключи) |
| L | Liquid Glass: registry URL, установка через shadcn | S1 | DONE (`npx shadcn@4.24.1 add https://liquidglass.onemorethink.dev/r/liquid-glass.json`; зеркально — копирование из github.com/bilalgursen/liquid-glass) |
| C | coturn: `total-quota` при username `<expiry>:<uid>`, 30 аллокаций на звонок; поведение Refresh после истечения timestamp | S1 (на VM) | PENDING (нужна VM) |
| I | IPv6 на VM: наличие глобального префикса, нужен ли в `denied-peer-ip` | S1 (на VM) | PENDING (нужна VM) |
| E | Caddy: `caddy validate`; `encode` не применяется к вложениям/аватарам/иконкам; `Range` → 206; `request_body` на `/api/*` | S1 | PENDING (нужен тестовый стенд) |
| H | Джиттер TURN под нагрузкой файлов: деплой app+Caddy на VM **до** спайка; раздельно загрузки/скачивания; прогон 60 с, база 30 с, `getStats` каждые 5 с (≥12 выборок) | конец S4 | PENDING (пороги ниже) |

Пороги спайка H: p95 джиттера ≤30 мс, прирост ≤10 мс от базы, потери ≤1%,
RSS процесса `app` ≤300 МБ, p95 TTFB ≤1 с, 0 ответов 5xx. Fallback B1+302
включается **только при провале по скачиваниям**; провал по загрузкам — отдельная
ветка follow-up ADR. Повтор H на финальном пресете — в S6.

## Нагрузка

- Ёмкость релея coturn: каждая пара участников mesh = 2 аллокации. Звонок из
  6 человек полностью через релей: 15 пар × 2 = **30 аллокаций**.
  - Диапазон 201 порт (49152–49352): `floor(201/30) = 6` параллельных звонков по 6 человек.
  - Диапазон 501 порт (49152–49652): `floor(501/30) = 16` звонков.
  - 1:1 звонки: ~100 параллельных на дефолтном диапазоне.
  - `TOTAL_QUOTA` по умолчанию равен числу портов релея (`TURN_MAX_PORT − TURN_MIN_PORT + 1`).
- Трафик вложений ≤50 МиБ идёт через прокси бэкенда на той же VM, что и coturn:
  нагрузка измеряется спайком H (см. «Спайки»), результат записывается сюда после S4.

**Спайк H — результат:** _ожидается (S4, после деплоя app+Caddy на VM)._
