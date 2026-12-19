#!/bin/bash
# railway-entry.sh — نقطهٔ ورود کانتینر (Railway/هر PaaS): دو پروسه در یک کانتینر، بدون nohup
#
# چرا این فایل؟  در VPS با start.sh از nohup استفاده می‌شود و اسکریپت بلافاصله خارج می‌شود؛
# اما پلتفرم‌هایی مثل Railway فقط تا وقتی کانتینر را زنده نگه می‌دارند که پروسهٔ اصلی
# در فورگراند بماند. اینجا:
#   • watchtower  → پروسهٔ اصلی (فورگراند، لاگ‌هایش مستقیم در Logs پلتفرم)
#   • panel       → پس‌زمینه، روی $PORT (همان پورتی که پلتفرم route می‌کند)
#   • اگر هر کدام مرد، دیگری هم بسته می‌شود و کانتینر با کد همان خطا خارج می‌شود
#     تا policy «ALWAYS» پلتفرم دوباره بالا بیاورد.
#
# env های مهم:
#   RUN_MODE=watchtower|stream   (پیش‌فرض watchtower) — stream یعنی tools/stream.js
#   STREAM_ARGS="--wallet W01 --version v4R2 --rate 100"   (فقط در RUN_MODE=stream)
#   PANEL_OFF=1                  پنل اجرا نشود (اگر پورت نداری)
#   SNIPER_WALLETS=W01,W02       فقط این ولت‌ها در این نمونه (تقسیم بین چند سرور)
#   PORT                         پلتفرم می‌دهد؛ پنل همان‌جا گوش می‌دهد
set -u
cd "$(dirname "$0")/.." || exit 1
mkdir -p logs runtime/cmd

# config.js در گیت نیست (سکرت) — از env یا نمونه ساخته می‌شود
node tools/prepare-config.js || { echo "[entry] ✗ config.js آماده نشد"; exit 3; }

MODE="${RUN_MODE:-watchtower}"

if [ "$MODE" = "stream" ]; then
  echo "[entry] RUN_MODE=stream — اجرای tools/stream.js ${STREAM_ARGS:-}"
  # shellcheck disable=SC2086
  exec node tools/stream.js ${STREAM_ARGS:-}
fi

PANEL_PID=""
if [ "${PANEL_OFF:-0}" != "1" ]; then
  node tools/panel.js &
  PANEL_PID=$!
  echo "[entry] panel pid=$PANEL_PID (PORT=${PORT:-از config})"
fi

node src/watchtower.js &
W_PID=$!
echo "[entry] watchtower pid=$W_PID | RUN_MODE=$MODE | SNIPER_WALLETS=${SNIPER_WALLETS:-(همه)}"

term() {
  echo "[entry] دریافت سیگنال توقف — بستن هر دو پروسه"
  kill -TERM "$W_PID" 2>/dev/null
  [ -n "$PANEL_PID" ] && kill -TERM "$PANEL_PID" 2>/dev/null
}
trap term TERM INT

# هر کدام که اول مرد، دیگری را می‌بندیم و با کد آن خارج می‌شویم
wait -n
CODE=$?
term
wait
echo "[entry] خروج با کد $CODE — پلتفرم باید ری‌استارت کند"
exit "$CODE"
