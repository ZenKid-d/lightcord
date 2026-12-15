#!/usr/bin/env bash
# Yandex Cloud security-group rules for LightCord (plan 4.3, S1 task 6). Idempotent-ish: creates rules if SG exists.
# Requires: yc CLI authenticated, YC_SG_NAME, SSH_CIDR. TURN range from TURN_MIN_PORT/TURN_MAX_PORT (default 49152-49352).
set -euo pipefail

SG_NAME="${YC_SG_NAME:-lightcord-sg}"
SSH_CIDR="${SSH_CIDR:?SSH_CIDR required (your IP with /32), e.g. 203.0.113.7/32}"
TURN_MIN="${TURN_MIN_PORT:-49152}"
TURN_MAX="${TURN_MAX_PORT:-49352}"
FOLDER_ID="${YC_FOLDER_ID:-}"

sg() { yc vpc security-group "$@"; }

get_id() {
  local id
  id="$(yc vpc security-group list --folder-id "${FOLDER_ID:-}" --format json 2>/dev/null \
        | python3 -c "import json,sys; d=json.load(sys.stdin); print(next((x['id'] for x in d if x['name']=='${SG_NAME}'), ''))" 2>/dev/null || true)"
  echo "$id"
}

SG_ID="$(get_id)"
if [ -z "$SG_ID" ]; then
  echo "creating security group $SG_NAME ..."
  # NOTE: verify exact flag spelling with `yc vpc security-group create --help` on the operator machine (spike, S1).
  sg create --name "$SG_NAME" --folder-id "$FOLDER_ID" --description "LightCord" >/dev/null
  SG_ID="$(get_id)"
fi
echo "SG id: $SG_ID"

add_rule() {
  local dir="$1" proto="$2" ports="$3" cidr="$4" desc="$5"
  # Idempotency: list-rules then skip rough duplicates by description match.
  if yc vpc security-group list-rules --id "$SG_ID" --format json 2>/dev/null | grep -q "$desc"; then
    echo "skip (exists): $desc"; return 0
  fi
  echo "add: $desc"
  sg add-rule --security-group-id "$SG_ID" --direction "$dir" --port "$ports" --protocol "$proto" \
      --v4-cidrs-blocks "$cidr" --description "$desc" >/dev/null
}

add_rule ingress tcp "80"    "0.0.0.0/0" "lightcord-http"
add_rule ingress tcp "443"   "0.0.0.0/0" "lightcord-https"
add_rule ingress tcp "3478"  "0.0.0.0/0" "coturn-3478-tcp"
add_rule ingress udp "3478"  "0.0.0.0/0" "coturn-3478-udp"
add_rule ingress udp "${TURN_MIN}-${TURN_MAX}" "0.0.0.0/0" "coturn-relay-udp"
add_rule ingress tcp "22" "$SSH_CIDR" "ssh-from-operator"

echo "done. Verify: yc vpc security-group list-rules --id $SG_ID"
