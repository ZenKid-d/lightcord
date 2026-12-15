#!/usr/bin/env bash
# LightCord backup health check (hourly systemd timer, plan §4.8).
# 1) Runs `lightcord backup-status` inside the app container (exit != 0 if the
#    marker / node-volume state is missing or the last backup is >26h old).
# 2) Checks free disk space (<20% free -> alert, R5).
# Alerts go to journald and, when configured, to the owner channel:
#   NOTIFY_WEBHOOK_URL — generic HTTPS webhook (owner picks Telegram bot API,
#                        email relay, etc. and sets the URL in .env)
# Without a channel the script still logs clearly and exits non-zero.
# This script runs ON THE VM (host), via systemd timer (see systemd/).
set -uo pipefail
# NOTE: no `set -e` — we aggregate failures and always report both checks.

COMPOSE_FILE="${COMPOSE_FILE:-/opt/lightcord/docker-compose.yml}"
APP_SERVICE="${APP_SERVICE:-app}"
DISK_THRESHOLD_PCT="${DISK_THRESHOLD_PCT:-20}"
MARKER_MAX_AGE_HOURS="${MARKER_MAX_AGE_HOURS:-26}"

failures=0

notify() {
  local level="$1" msg="$2"
  echo "[$level] lightcord-check: $msg"
  if [ -n "${NOTIFY_WEBHOOK_URL:-}" ]; then
    # Generic JSON webhook; owner maps payload to Telegram/email/etc.
    curl -fsS -m 10 -X POST "$NOTIFY_WEBHOOK_URL" \
      -H 'Content-Type: application/json' \
      -d "{\"text\":\"LightCord check [$level]: $msg\",\"host\":\"$(hostname)\"}" \
      >/dev/null 2>&1 || echo "[WARN] lightcord-check: webhook delivery failed"
  else
    echo "[WARN] lightcord-check: no notification channel configured (set NOTIFY_WEBHOOK_URL)"
  fi
}

logger_line() { echo "lightcord-check: $*"; }

# --- 1) backup freshness -----------------------------------------------------
if ! command -v docker >/dev/null 2>&1; then
  failures=$((failures+1))
  notify "ALERT" "docker CLI not found on this host; cannot run backup-status."
else
  if ! status_out="$(docker compose -f "$COMPOSE_FILE" exec -T "$APP_SERVICE" lightcord backup-status 2>&1)"; then
    failures=$((failures+1))
    notify "ALERT" "backup-status FAILED (marker missing or older than ${MARKER_MAX_AGE_HOURS}h): $status_out"
  else
    logger_line "backup-status OK: $status_out"
  fi
fi

# --- 2) free disk ------------------------------------------------------------
free_pct="$(df --output=pcent "$COMPOSE_FILE" 2>/dev/null | tail -n1 | tr -dc '0-9' || true)"
if [ -n "$free_pct" ]; then
  used_pct=$((100 - free_pct))
  if [ "$used_pct" -gt "$DISK_THRESHOLD_PCT" ] && [ "$free_pct" -lt "$DISK_THRESHOLD_PCT" ]; then
    failures=$((failures+1))
    notify "ALERT" "disk almost full: only ${free_pct}% free (threshold ${DISK_THRESHOLD_PCT}%)."
  else
    logger_line "disk OK: ${free_pct}% free."
  fi
else
  logger_line "disk check skipped (df unavailable)."
fi

if [ "$failures" -gt 0 ]; then
  notify "ALERT" "health checks failed (${failures} problem(s)). See journal for details."
  exit 1
fi

logger_line "all checks passed."
exit 0
