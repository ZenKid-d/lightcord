#!/usr/bin/env bash
# AC-25: в features/ и shell/ запрещены «сырые» примитивы — только Liquid Glass.
# Исключения (осознанные, помечены data-allow-raw в коде):
#   - <input type="file"> / type="checkbox"> (GlassInput их не умеет);
#   - рельса серверов и строки каналов (круглые аватар-кнопки и полноширинные строки:
#     GlassButton — pill на всю ширину, для лейаута не подходит; панели по layout.md — plain).
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIRS=("$ROOT/frontend/src/features" "$ROOT/frontend/src/shell")

fail=0
for dir in "${DIRS[@]}"; do
  [ -d "$dir" ] || continue
  rocky="$(grep -rnE '<(button|input|dialog|textarea)([[:space:]>]|$)' "$dir" --include='*.tsx' --include='*.ts' 2>/dev/null | grep -v 'data-allow-raw' || true)"
  if [ -n "$rocky" ]; then
    echo "check-ui-primitives: сырые примитивы (используйте Liquid Glass или data-allow-raw):" >&2
    echo "$rocky" | head -50 >&2
    fail=1
  fi
done

if [ "$fail" -eq 0 ]; then
  echo "check-ui-primitives: OK"
fi
exit "$fail"
