#!/usr/bin/env bash
# deploy/serve.sh — اجرای «هر دو» پروسهٔ یک نمونه: پنل (پس‌زمینه) + واتچ‌تاور (پیش‌زمینه)
#
# چرا: کنترل از راه دور (بات/ناوگان) بدون پنل کار نمی‌کند (`/api/ctl`)، ولی پنل یک پروسهٔ
# جدا از واتچ‌تاور است. این اسکریپت هر دو را یک‌جا بالا می‌آورد و با هم می‌خواباند:
#   systemd: ExecStart=/bin/bash <dir>/deploy/serve.sh   (KillMode پیش‌فرض = control-group)
#   nohup  : setsid nohup bash deploy/serve.sh  → PID = PGID (ctl.sh با kill -- -PID هر دو را می‌بندد)
#
# پنل قبل از واتچ‌تاور بالا می‌آید تا `/healthz` از لحظهٔ اول جواب بدهد.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
ROOT="$(pwd)"

if [ -f .env ]; then set -a; . ./.env; set +a; fi
mkdir -p runtime logs

# ── config.js (سکرت است و در گیت نیست) ──
#  اگر نبود: از SNIPER_CONFIG_B64 / SNIPER_CONFIG_JSON ساخته می‌شود، وگرنه از config.example.js
#  (با صفر ولت) تا پنل/سلامت بالا بیاید. بدون این خط، هر دیپلوی از گیت‌هاب می‌افتد.
node "$ROOT/tools/prepare-config.js" || { echo "[serve] ✗ config.js آماده نشد — متوقف"; exit 3; }

PANEL_PID_FILE="$ROOT/runtime/panel.pid"

cleanup() {
  if [ -f "$PANEL_PID_FILE" ]; then
    local p; p="$(cat "$PANEL_PID_FILE" 2>/dev/null || true)"
    [ -n "$p" ] && kill "$p" 2>/dev/null || true
    rm -f "$PANEL_PID_FILE"
  fi
}
trap cleanup EXIT INT TERM

# ── پنل ──
if [ -f "$PANEL_PID_FILE" ] && kill -0 "$(cat "$PANEL_PID_FILE")" 2>/dev/null; then
  echo "[serve] پنل از قبل در حال اجراست: $(cat "$PANEL_PID_FILE")"
else
  nohup node tools/panel.js >> "$ROOT/logs/panel.log" 2>&1 &
  echo $! > "$PANEL_PID_FILE"
  echo "[serve] پنل بالا آمد: $(cat "$PANEL_PID_FILE") روی پورت ${PANEL_PORT:-${PORT:-8899}}"
fi

# ── واتچ‌تاور (پیش‌زمینه تا systemd/سیگنال) ──
echo "[serve] واتچ‌تاور…"
node src/watchtower.js
CODE=$?
echo "[serve] واتچ‌تاور با کد $CODE خارج شد"
exit "$CODE"
