#!/usr/bin/env bash
# deploy/up.sh — «دو فایل بگذار، یک دستور بزن»
#
#   bash deploy/up.sh            # بررسی + نصب وابستگی‌ها + اجرا/ری‌استارت + چاپ لینک پنل
#   bash deploy/up.sh status     # وضعیت (پنل، واتچ‌تاور، ولت‌ها، /healthz)
#   bash deploy/up.sh stop       # توقف کامل (پنل + واتچ‌تاور)
#   bash deploy/up.sh logs 50    # ۵۰ خط آخر
#   bash deploy/up.sh fix-shard  # حذف SNIPER_WALLETS از .env (اجرای همهٔ ولت‌ها)
#   bash deploy/up.sh reset-env  # .env را از نو بساز (بکاپ می‌گیرد)
#
# پیش‌نیاز: فقط دو فایل در ریشهٔ ریپو
#   ۱) config.js   — سکرت: ولت‌ها/خزانه/کلیدها (در گیت نیست)
#   ۲) .env        — تنظیمات همین سرور (اگر نباشد، از deploy/env.template ساخته می‌شود)
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
ROOT="$(pwd)"
CMD="${1:-up}"
ARG="${2:-}"

say()  { printf '%s\n' "$*"; }
step() { printf '\n▸ %s\n' "$*"; }
die()  { echo "✗ $*" >&2; exit 1; }

# ── status/stop/logs: همه به ctl.sh سپرده می‌شوند ──
case "$CMD" in
  status|stop|restart|logs|panel|health|bundle) exec bash "$ROOT/deploy/ctl.sh" "$CMD" ${ARG:+"$ARG"} ;;
  up) ;;
  reset-env)
    [ -f "$ROOT/.env" ] && cp "$ROOT/.env" "$ROOT/.env.bak-$(date +%s)" && say "بکاپ .env گرفته شد: $ROOT/.env.bak-*"
    rm -f "$ROOT/.env"; say "✓ .env پاک شد؛ با همین دستور از نو ساخته می‌شود: bash deploy/up.sh"
    exit 0 ;;
  fix-shard)
    #  حذف SNIPER_WALLETS از .env (اجرای همهٔ ولت‌ها روی این سرور)
    if [ -f "$ROOT/.env" ]; then
      sed -i '/^SNIPER_WALLETS=/d' "$ROOT/.env"
      say "✓ SNIPER_WALLETS از .env حذف شد ⇒ همهٔ ولت‌ها اجرا می‌شوند؛ حالا: bash deploy/up.sh"
    else say "env. نیست"; fi
    exit 0 ;;
  *) die "دستور ناشناخته: $CMD (up | status | stop | restart | logs N | panel | health)" ;;
esac

say "════════════════════════════════════════════════"
say " up: $ROOT"
say "════════════════════════════════════════════════"

# ── ۱) node ──
step "پیش‌نیاز"
command -v node >/dev/null 2>&1 || die "node نیست. نصب: curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 18 ] || die "Node باید ۱۸+ باشد (الان $(node -v))"
say "  ✓ node $(node -v)"

# ── ۲) config.js ──
step "فایل ۱/۲: config.js"
if [ ! -f "$ROOT/config.js" ]; then
  die "config.js نیست.
   این فایل سکرت است و در گیت نیست. یکی از این‌ها:
     • scp config.js user@این‌سرور:$ROOT/config.js
     • یا SNIPER_CONFIG_B64 در .env بگذار (از سرور دیگر: node tools/prepare-config.js --print-b64)
   بدون آن برنامه با «۰ ولت» بالا می‌آید و چیزی نمی‌شکند ولی کاری هم نمی‌کند."
fi
chmod 600 "$ROOT/config.js" 2>/dev/null || true
say "  ✓ هست — $(grep -c 'mnemonic:' "$ROOT/config.js" | tr -d ' ') سید"

# ── ۳) .env ──
step "فایل ۲/۲: .env"
if [ ! -f "$ROOT/.env" ]; then
  [ -f "$ROOT/deploy/env.template" ] || die "deploy/env.template نیست (نسخهٔ قدیمی ریپو؟ git pull)"
  TOK="$(node -e "process.stdout.write(require('crypto').randomBytes(16).toString('hex'))")"
  CTL="$(node -e "process.stdout.write(require('crypto').randomBytes(12).toString('hex'))")"
  sed -e "s/^SNIPER_INSTANCE=.*/SNIPER_INSTANCE=$(hostname 2>/dev/null || echo srv)/" \
      -e "s/^PANEL_TOKEN=.*/PANEL_TOKEN=$TOK/" \
      -e "s/^CTL_TOKEN=.*/CTL_TOKEN=$CTL/" \
      "$ROOT/deploy/env.template" > "$ROOT/.env"
  chmod 600 "$ROOT/.env"
  say "  ✓ ساخته شد از روی template (PANEL_TOKEN و CTL_TOKEN تصادفی)"
  say "    اگر بات تلگرام می‌خواهی: TG_BOT_TOKEN و TG_CHAT_ID را در .env بگذار و همین دستور را دوباره بزن."
else
  chmod 600 "$ROOT/.env" 2>/dev/null || true
  say "  ✓ از قبل هست"
fi
CLI_PORT="${PANEL_PORT:-}"; CLI_INSTANCE="${SNIPER_INSTANCE:-}"; CLI_DEST="${SNIPER_DEST_MODE:-}"; CLI_MODE="${SNIPER_MODE:-}"
set -a; . "$ROOT/.env"; set +a
#  مقدارِ صریحِ خط فرمان بر .env اولویت دارد (مثلاً: PANEL_PORT=9000 bash deploy/up.sh)
[ -n "$CLI_PORT" ] && PANEL_PORT="$CLI_PORT"
[ -n "$CLI_INSTANCE" ] && SNIPER_INSTANCE="$CLI_INSTANCE"
[ -n "$CLI_DEST" ] && SNIPER_DEST_MODE="$CLI_DEST"
[ -n "$CLI_MODE" ] && SNIPER_MODE="$CLI_MODE"

# ── ۴) وابستگی‌ها ──
step "وابستگی‌ها"
if [ ! -d "$ROOT/node_modules" ] || [ "$ROOT/package-lock.json" -nt "$ROOT/node_modules/.package-lock.json" ]; then
  npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1 || npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1 || die "نصب وابستگی‌ها شکست خورد (npm ci)"
  say "  ✓ نصب شد"
else
  say "  ✓ از قبل نصب است"
fi

# ── ۵) preflight (مانع‌ها را می‌گیرد) ──
step "بررسی کانفیگ"
node "$ROOT/tools/preflight.js" || die "preflight مانع جدی دید (بالا را بخوان) — برنامه اجرا نشد"

# ── ۶) اجرا ──
step "اجرا"
PORT_="${PANEL_PORT:-${PORT:-8899}}"
if command -v systemctl >/dev/null 2>&1 && [ -f /etc/systemd/system/ton-sniper.service ]; then
  if systemctl restart ton-sniper 2>/dev/null || sudo -n systemctl restart ton-sniper 2>/dev/null; then
    say "  ✓ ری‌استارت شد (systemd)"
  else
    say "  ! systemd اجازه نداد؛ با nohup اجرا می‌شود"
    SYSTEMD=0
  fi
else
  SYSTEMD=0
fi

if [ "${SYSTEMD:-1}" != "1" ]; then
  mkdir -p "$ROOT/runtime" "$ROOT/logs"
  bash "$ROOT/deploy/ctl.sh" stop >/dev/null 2>&1 || true
  setsid nohup bash "$ROOT/deploy/serve.sh" >> "$ROOT/logs/stdout.log" 2>&1 < /dev/null &
  echo $! > "$ROOT/runtime/pid"
  say "  ✓ اجرا شد (nohup, PID $(cat "$ROOT/runtime/pid"))"
fi

# ── ۷) تأیید ──
step "تأیید"
okh=0
for _ in $(seq 1 40); do
  if curl -fsS --max-time 2 "http://127.0.0.1:$PORT_/healthz" >/dev/null 2>&1; then okh=1; break; fi
  sleep 1
done
IP="$(curl -fsS --max-time 4 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')"
[ -n "$IP" ] || IP="IP-سرور"
if [ "$okh" = "1" ]; then
  say "  ✓ /healthz: $(curl -fsS --max-time 3 "http://127.0.0.1:$PORT_/healthz" | head -c 120)"
else
  say "  ✗ /healthz جواب نداد — ۲۰ خط آخر لاگ:"
  tail -20 "$ROOT/logs/stdout.log" 2>/dev/null | sed 's/^/    /'
  tail -10 "$ROOT/logs/panel.log" 2>/dev/null | sed 's/^/    /'
  exit 1
fi
say ""
say "  پنل:   http://$IP:$PORT_/?token=${PANEL_TOKEN:-$(node -e "try{process.stdout.write(require('./config').PANEL.token)}catch(e){}" 2>/dev/null)}"
say "  سلامت: http://$IP:$PORT_/healthz"
say "  وضعیت: bash deploy/up.sh status     |     توقف: bash deploy/up.sh stop"
say "  لاگ:   tail -f $ROOT/logs/stdout.log"
say ""
say "✓ آماده است. در تلگرام: /status  /ws  /events 5"
