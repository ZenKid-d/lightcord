# S1 prerequisites — что нужно ДО старта этапа S1 (фундамент и спайки)

> Владелец обеспечивает пункты со статусом **BLOCKING** до начала S1.
> План: `.omc/plans/ralplan-lightcord.md` §4.13 (этапы S1–S6), §4.0 (env), §4.3/4.7/4.8.

## BLOCKING — без этого S1 не стартует

- [ ] **Аккаунт Yandex Cloud + биллинг активирован** (owner).
  - Без биллинга VM/бакет не создать. Проверка: `yc config list`, папка выбрана.
- [ ] **`yc` CLI установлен и авторизован** (owner workstation / cloud shell).
  - Проверка: `yc version`; `yc config get folder-id` возвращает значение.
- [ ] **VM по пресету создан или готов к созданию:** Yandex Compute,
      платформа `standard-v3`, 2 vCPU, 4 ГБ RAM, `core_fraction=100%`,
      диск `network-ssd` 30 ГБ, **публичный статический IPv4**.
  - Порядок создания — S1 задача 6 (после подтверждения владельцем).
  - Сразу зафиксировать: `PUBLIC_IP` (публичный), внутренний `PRIVATE_IP`,
    имя диска для snapshot-schedule (`YC_SNAPSHOT_SCHEDULE`).
- [ ] **Домен + DNS:** A-запись `$DOMAIN` → `PUBLIC_IP` создана **до**
      первого старта Caddy (Let's Encrypt HTTP-01 требует 80/443 доступности).
  - Проверка: `dig +short $DOMAIN` == PUBLIC_IP.
- [ ] **Security group применена:** `deploy/yc/security-group.sh` выполнен
      оператором, правила проверены `yc vpc security-group list-rules --name $YC_SG_NAME`:
      80/443 tcp, 3478 tcp+udp, `TURN_MIN_PORT..TURN_MAX_PORT` udp, 22 только с `SSH_CIDR`.
  - `SSH_CIDR` задаётся владельцем (его белый IP/32). Никогда `0.0.0.0/0` для SSH.
- [ ] **Object Storage бакет создан, versioning ВКЛЮЧЁН:**
  - Префиксы и lifecycle (план §4.7 N-A4):
    - `attachments/`, `thumbs/`, `avatars/`, `icons/`:
      `NoncurrentVersionExpiration` = 30 дней; текущие версии удаляет только приложение (outbox/sweep).
    - `pg/`: `Expiration` текущих версий = 30 дней (создаёт delete marker) +
      `NoncurrentVersionExpiration` = 1 день → физический срок дампа ≈31 день.
  - Бакет **непубличный** (private). Проверка спайка Y: анонимный `curl` к ключу → 403.
- [ ] **Сервисный аккаунт + ключи S3 созданы** (права на бакет: put/get/list/delete versions):
  - `S3_ACCESS_KEY`, `S3_SECRET_KEY` → в `.env` VM (не в git).
  - `S3_BUCKET`, `BACKUP_BUCKET`, `S3_ENDPOINT=https://storage.yandexcloud.net`,
    `S3_REGION=ru-central1` зафиксированы.
- [ ] **Секреты сгенерированы** (owner workstation, значения только в `.env` VM):
  - `TURN_SECRET`: `openssl rand -base64 32`
  - `VAPID_PUBLIC` / `VAPID_PRIVATE`: `npx web-push generate-vapid-keys`
    (Node только на dev-машине; в прод-образ ключи — env, не файлы в репозитории)
  - Пароли Postgres (`PG_*`) — `openssl rand -base64 32`.
- [ ] **Age-ключ бэкапов сгенерирован владельцем** на его рабочей машине:
  - `age-keygen -o ~/.config/lightcord/age-key.txt` (identity-файл).
  - Публичный ключ (`# public key: age1...`) → `BACKUP_AGE_RECIPIENT` в `.env` VM.
  - **Приватный ключ НЕ покидает машину владельца.** Две оффлайн-копии
    (менеджер паролей + зашифрованный носитель) — единая точка отказа всех
    бэкапов (план §4.8 M3). Проверка доступности — первый шаг `restore_drill.sh`,
    который выполняется на машине владельца.

## НЕ блокирует старт S1, но нужно к своим спайкам

- [ ] **Спайк C (coturn quota/Refresh)** — нужна VM с coturn (S1, после SG/VM).
- [ ] **Спайк I (IPv6 на VM)** — узнать, есть ли глобальный IPv6; если есть —
      добавить его префикс в `denied-peer-ip` финального конфига (S6).
- [ ] **Спайк Y (Yandex S3)** — нужен бакет (выше) и ключи; проверяет
      versioning, `ListObjectVersions`/`DeleteObject(versionId)`, lifecycle,
      `Range` в presigned GET, enforcement `Content-Length`, `response-*` параметры.
- [ ] **Спайк E (Caddy)** — `caddy validate`, encode-исключения для
      `/api/attachments/*`, `/api/users/*/avatar`, `/api/servers/*/icon`,
      `Range` → 206, `request_body` блок. В S1 эндпоинта вложений ещё нет —
      проверка encode-исключений идёт на тестовом responder-маршруте
      (Caddy в test-compose), остальное — с ростом S4.
- [ ] **Деплой app + Caddy на VM ДО спайка H** (конец S4, план M1):
      спайк H измеряет jitter через прокси — без app/Caddy на VM измерение невозможно.
      S1 деплоит только coturn; app/Caddy на VM добавляются задачей S4 перед спайком H.
- [ ] **Snapshot-schedule VM:** `yc compute snapshot-schedule create
      --name $YC_SNAPSHOT_SCHEDULE` (retention 7 дней, привязка к диску) —
      создать можно на любом этапе до приёмки S6; точные флаги проверить `yc --help`.

## Что НЕ нужно для S1 (явно)

- Docker / psql / yc на этой dev-машине **не требуются** для написания кода
  (принято в handoff: compose-ран проверяется на VM/машине владельца).
- Публичный доступ к бакету не нужен и запрещён (private bucket, ответы только через бэкенд).
