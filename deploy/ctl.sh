#!/usr/bin/env bash
# deploy/ctl.sh — کنترل این نصب از خط فرمان یا از بات تلگرام
#
#   bash deploy/ctl.sh status        وضعیت کوتاه و خوانا (بات همین را می‌فرستد)
#   bash deploy/ctl.sh panel         آدرس پنل با توکن + IP عمومی
#   bash deploy/ctl.sh restart       ری‌استارت (systemd یا nohup)
#   bash deploy/ctl.sh update        git pull + npm ci + restart
#   bash deploy/ctl.sh logs [N]      N خط آخر لاگ (پیش‌فرض ۴۰)
#   bash deploy/ctl.sh bundle [N]    فایل عیب‌یابی (ماسک‌شده) در runtime/diag-*.txt
#   bash deploy/ctl.sh stop          توقف کامل (پنل + واتچ‌تاور)
#   bash deploy/ctl.sh health        خروجی /healthz روی پورت پنل
#
# همه دستورها خروجی متنی می‌دهند تا بات تلگرام مستقیم بفرستد. کد خروج: ۰ موفق، ۱ خطا.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
ROOT="$(pwd)"
ACTION="${1:-status}"
ARG="${2:-}"

# .env را بخوان (اگر هست) — توکن/پورت/نام نمونه از آن می‌آید
if [ -f .env ]; then set -a; . ./.env; set +a; fi

SHA="$(git rev-parse --short HEAD 2>/dev/null || echo '?')"
BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')"
UNIT_EXISTS=0
command -v systemctl >/dev/null 2>&1 && [ -f /etc/systemd/system/ton-sniper.service ] && UNIT_EXISTS=1

svc_state() {
  if [ "$UNIT_EXISTS" = "1" ]; then
    systemctl is-active ton-sniper 2>/dev/null || true
  else
    if [ -f runtime/pid ] && kill -0 "$(cat runtime/pid)" 2>/dev/null; then echo active; else echo inactive; fi
  fi
}

do_status() {
  local st; st="$(svc_state)"
  local pid="—"
  if [ "$UNIT_EXISTS" = "1" ]; then
    pid="$(systemctl show -p MainPID --value ton-sniper 2>/dev/null || echo '—')"
  elif [ -f runtime/pid ]; then pid="$(cat runtime/pid 2>/dev/null || echo '—')"; fi
  local heap="—" ws="—" pools="—" commit="$SHA" up=""
  if [ -f logs/status.json ]; then
    read -r ws pools heap < <(node -e "
      try{const s=require('./logs/status.json');
        process.stdout.write([s.wsAlive+'/'+s.wsTarget, s.pools||'—', (s.heapMB||'—')+'MB'].join(' '))}catch(e){process.stdout.write('— — —')}
    " 2>/dev/null || echo "— — —")
  fi
  if [ -f runtime/pid ]; then up="$(ps -o etimes= -p "$(cat runtime/pid)" 2>/dev/null | tr -d ' ' || true)"; fi
  local bshort="${BRANCH##*/}"
  echo "📟 $ROOT"
  echo "نمونه: ${SNIPER_INSTANCE:-—} | وضعیت سرویس: $st"
  echo "کد: $commit (${bshort:0:28})"
  echo "PID: $pid | روش: $([ "$UNIT_EXISTS" = 1 ] && echo systemd || echo nohup)${up:+ | uptime: ${up}s}"
  echo "WS: $ws | استخرها: $pools | heap: $heap"
  local ppid_="—" pst="خاموش"
  if [ -f runtime/panel.pid ]; then
    ppid_="$(cat runtime/panel.pid 2>/dev/null || echo '—')"
    kill -0 "$ppid_" 2>/dev/null && pst="روشن"
  fi
  echo "پنل: PID $ppid_ | $pst | پورت ${PANEL_PORT:-8899}"
  [ -f runtime/last-error.txt ] && echo "آخرین خطا: $(tail -1 runtime/last-error.txt)"
  echo "پنل: $(do_panel 2>/dev/null | head -1)"
}

do_panel() {
  local port="${PANEL_PORT:-8899}"
  local token="${PANEL_TOKEN:-}"
  [ -n "$token" ] || token="$(node -e "try{process.stdout.write(require('./config').PANEL.token)}catch(e){}" 2>/dev/null || true)"
  local ip="${PUBLIC_IP:-}"
  if [ -z "$ip" ]; then ip="$(curl -fsS --max-time 3 https://api.ipify.org 2>/dev/null || true)"; fi
  if [ -z "$ip" ]; then ip="$(hostname -I 2>/dev/null | awk '{print $1}')"; fi
  echo "http://${ip:-IP-سرور}:$port/?token=$token"
}

do_stop() {
  if [ "$UNIT_EXISTS" = "1" ]; then
    systemctl stop ton-sniper 2>/dev/null || sudo -n systemctl stop ton-sniper 2>/dev/null || { echo "✗ نشد"; exit 1; }
    echo "■ متوقف شد (systemd)"; return
  fi
  if [ -f runtime/pid ]; then
    local old; old="$(cat runtime/pid)"
    kill -TERM -"$old" 2>/dev/null || kill -TERM "$old" 2>/dev/null || true
    sleep 1
    kill -KILL -"$old" 2>/dev/null || kill -KILL "$old" 2>/dev/null || true
    rm -f runtime/pid
    [ -f runtime/panel.pid ] && kill "$(cat runtime/panel.pid)" 2>/dev/null && rm -f runtime/panel.pid
    echo "■ متوقف شد (nohup)"
  else
    echo ".چیزی در حال اجرا نبود"
  fi
}

do_bundle() {
  #  یک فایل متنی «همه‌چیز» برای عیب‌یابی از راه دور (سکرت‌ها ماسک می‌شوند)
  if [ -f tools/diag-bundle.js ]; then
    local f; f="$(node tools/diag-bundle.js --lines "${1:-400}" 2>/dev/null | tail -1)"
    if [ -n "$f" ] && [ -f "$f" ]; then echo "$f"; else echo "✗ ساخت بستهٔ عیب‌یابی نشد"; return 1; fi
  else
    echo "✗ tools/diag-bundle.js نیست — این نسخه قدیمی است (bash deploy/ctl.sh update)"; return 1
  fi
}

do_restart() {
  if [ "$UNIT_EXISTS" = "1" ]; then
    if systemctl restart ton-sniper 2>/dev/null || sudo -n systemctl restart ton-sniper 2>/dev/null; then
      sleep 1; echo "✓ ری‌استارت شد (systemd) | وضعیت: $(svc_state)"
    else echo "✗ نشد؛ دستی بزن: sudo systemctl restart ton-sniper"; exit 1; fi
  else
    if [ -f runtime/pid ]; then
      local old; old="$(cat runtime/pid)"
      #  منفی = کل گروه پروسه (setsid) ⇒ پنل هم بسته می‌شود، وگرنه پورت آزاد نمی‌شود
      kill -TERM -"$old" 2>/dev/null || kill -TERM "$old" 2>/dev/null || true
      for _ in $(seq 1 25); do kill -0 "$old" 2>/dev/null || break; sleep 0.3; done
      kill -KILL -"$old" 2>/dev/null || kill -KILL "$old" 2>/dev/null || true
    fi
    #  باقی‌ماندهٔ پنل (اگر pid جدا مانده بود)
    if [ -f runtime/panel.pid ]; then
      local pp; pp="$(cat runtime/panel.pid 2>/dev/null || true)"
      [ -n "$pp" ] && kill "$pp" 2>/dev/null || true
      rm -f runtime/panel.pid
    fi
    bash deploy/run-nohup.sh 2>/dev/null || { echo "✗ run-nohup.sh نیست — نصب را دوباره اجرا کن"; exit 1; }
    sleep 1; echo "✓ ری‌استارت شد (nohup, PID $(cat runtime/pid 2>/dev/null || echo '?'))"
  fi
}

do_update() {
  local before; before="$(git rev-parse --short HEAD 2>/dev/null || echo '?')"
  local branch; branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo main)"
  if ! git fetch origin --prune -q 2>/dev/null; then echo "✗ git fetch نشد (شبکه/توکن گیت‌هاب)"; exit 1; fi
  if ! git merge --ff-only "origin/$branch" >/dev/null 2>&1; then
    echo "⚠ برنچ محلی با origin واگراست — هیچ‌چیز عوض نشد."
    echo "  برای بررسی: git status | git log --oneline -3"
    exit 1
  fi
  local after; after="$(git rev-parse --short HEAD)"
  if [ "$before" = "$after" ]; then
    echo "ℹ️ کد از قبل به‌روز بود ($after) — فقط ری‌استارت می‌کنم."
  else
    echo "⬆️ آپدیت: $before → $after"
    if ! npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1; then
      echo "⚠ npm ci شکست خورد — وابستگی‌ها را دستی نصب کن: npm ci --omit=dev"
    fi
    #  ولت‌های تست جدید config را هم اضافه کن (اگر نبود؛ idempotent + بکاپ)
    [ -f tools/config-add-test-wallets.js ] && node tools/config-add-test-wallets.js 2>/dev/null | tail -1 || true
  fi
  do_restart
}

do_logs() {
  local n="${1:-40}"
  case "$n" in ''|*[!0-9]*) n=40 ;; esac
  if [ -f logs/stdout.log ]; then tail -n "$n" logs/stdout.log; else echo "لاگی نیست (logs/stdout.log)"; fi
}

do_health() {
  local port="${PANEL_PORT:-8899}"
  local out
  out="$(curl -fsS --max-time 4 "http://127.0.0.1:$port/healthz" 2>/dev/null || true)"
  if [ -n "$out" ]; then echo "$out"; else echo "{\"ok\":false,\"error\":\"پنل روی پورت $port جواب نداد\"}"; fi
}

case "$ACTION" in
  status) do_status ;;
  panel) do_panel ;;
  restart) do_restart ;;
  stop) do_stop ;;
  bundle|diag) do_bundle "$ARG" ;;
  update) do_update ;;
  logs) do_logs "$ARG" ;;
  health) do_health ;;
  *) echo "دستور ناشناخته: $ACTION (status|panel|restart|stop|update|logs|health|bundle)"; exit 2 ;;
esac
