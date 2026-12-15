#!/bin/sh
# Render turnserver.conf from template + env, then exec coturn.
set -eu
SRC="${TURN_CONF_TEMPLATE:-/etc/turnserver.conf.tmpl}"
DST="${TURN_CONF_OUT:-/etc/turnserver.conf}"

: "${DOMAIN:?DOMAIN required}"
: "${PRIVATE_IP:?PRIVATE_IP required}"
: "${PUBLIC_IP:?PUBLIC_IP required}"
: "${TURN_SECRET:?TURN_SECRET required}"
MIN_PORT="${TURN_MIN_PORT:-49152}"
MAX_PORT="${TURN_MAX_PORT:-49352}"
TOTAL_QUOTA="${TOTAL_QUOTA:-$((MAX_PORT - MIN_PORT + 1))}"

sed -e "s|@@DOMAIN@@|${DOMAIN}|g" \
    -e "s|@@LISTENING_IP@@|${PRIVATE_IP}|g" \
    -e "s|@@EXTERNAL_IP@@|${PUBLIC_IP}|g" \
    -e "s|@@MIN_PORT@@|${MIN_PORT}|g" \
    -e "s|@@MAX_PORT@@|${MAX_PORT}|g" \
    -e "s|@@TOTAL_QUOTA@@|${TOTAL_QUOTA}|g" \
    -e "s|@@TURN_SECRET@@|${TURN_SECRET}|g" \
    "$SRC" > "$DST"

exec turnserver -c "$DST" "$@"
