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
#   bash deploy/ctl.sh kill-panel    فقط بستن پنل (اگر پنلِ سرگردان روی پورت مانده)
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


#  ── ابزار امن: فقط PID عددی؛ هم گروه پروسه، هم خودش، هم فرزندان
pid_ok() { case "${1:-}" in ''|*[!0-9]*) return 1 ;; *) return 0 ;; esac; }
kill_tree() {
  local pid="$1" sig="${2:-TERM}"
  pid_ok "$pid" || return 0
  kill -"$sig" -"$pid" 2>/dev/null || kill -"$sig" "$pid" 2>/dev/null || true
}
alive() { pid_ok "${1:-}" && kill -0 "$1" 2>/dev/null; }
#  آیا این PID واقعاً مالِ همین پوشه است؟ (محافظ در برابر pid کهنه/بازیافت‌شده)
owns_pid() {
  pid_ok "${1:-}" || return 1
  local p="$1" cwd
  cwd="$(readlink "/proc/$p/cwd" 2>/dev/null || true)"
  [ "$cwd" = "$ROOT" ] && return 0
  tr '\0' ' ' < "/proc/$p/cmdline" 2>/dev/null | grep -q -e "deploy/serve.sh" -e "src/watchtower.js" -e "tools/panel.js" && return 0
  return 1
}

svc_state() {
  if [ "$UNIT_EXISTS" = "1" ]; then
    systemctl is-active ton-sniper 2>/dev/null || true
  else
    if [ -f runtime/pid ] && alive "$(tr -dc '0-9' < runtime/pid 2>/dev/null)"; then echo active; else echo inactive; fi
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
    ppid_="$(tr -dc '0-9' < runtime/panel.pid 2>/dev/null || true)"
    alive "$ppid_" && pst="روشن"
  fi
  if [ "$pst" = "خاموش" ]; then
    #  پنلِ سرگردان (مثلاً از نصب قبلی) — با cwd پیدا می‌شود
    local op; op="$(panel_pids | head -1)"
    if [ -n "$op" ]; then ppid_="$op"; pst="روشن (سرگردان — bash deploy/ctl.sh kill-panel)"; fi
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

panel_pids() {
  local p
  for p in $(pgrep -f "node .*tools/panel.js" 2>/dev/null || true); do
    [ "$(readlink "/proc/$p/cwd" 2>/dev/null)" = "$ROOT" ] && echo "$p"
  done
}

do_kill_panel() {
  local n=0 p
  for p in $(panel_pids); do
    kill_tree "$p" TERM; n=$((n+1))
  done
  [ "$n" -gt 0 ] && sleep 1
  for p in $(panel_pids); do kill_tree "$p" KILL; done
  rm -f runtime/panel.pid
  if [ "$n" -gt 0 ]; then echo "■ پنل بسته شد ($n پروسه)"; else echo ".پنلی در این پوشه پیدا نشد"; fi
}

do_stop() {
  if [ "$UNIT_EXISTS" = "1" ]; then
    systemctl stop ton-sniper 2>/dev/null || sudo -n systemctl stop ton-sniper 2>/dev/null || { echo "✗ نشد (systemd)"; exit 1; }
    echo "■ متوقف شد (systemd)"; return
  fi
  local stopped=0 old=""
  if [ -f runtime/pid ]; then
    old="$(tr -dc '0-9' < runtime/pid 2>/dev/null)"
    if alive "$old" && ! owns_pid "$old"; then
      echo "  (pid کهنه/بیگانه در runtime/pid بود — نادیده گرفته شد: $old)"
      old=""
    fi
    if alive "$old"; then
      kill_tree "$old" TERM; sleep 1
      alive "$old" && { kill_tree "$old" KILL; sleep 1; }
      alive "$old" || stopped=1
    fi
    rm -f runtime/pid
  fi
  #  هر پروسهٔ باقی‌ماندهٔ این نصب (پنل/واتچ‌تاور/سرو) را هم ببند
  local pat pids
  for pat in "node .*src/watchtower.js" "node .*tools/panel.js" "bash .*deploy/serve.sh"; do
    pids="$(pgrep -f "$pat" 2>/dev/null | tr '\n' ' ' || true)"
    for p in $pids; do
      # فقط پروسه‌هایی که cwd یا cmdline‌شان به همین پوشه اشاره دارد
      if tr '\0' ' ' < "/proc/$p/cmdline" 2>/dev/null | grep -q "$ROOT" || \
         [ "$(readlink "/proc/$p/cwd" 2>/dev/null)" = "$ROOT" ]; then
        kill_tree "$p" TERM; stopped=1
      fi
    done
  done
  sleep 1
  #  تأیید نهایی
  local left=0
  for pat in "node.*src/watchtower.js" "node.*tools/panel.js"; do
    for p in $(pgrep -f "$pat" 2>/dev/null || true); do
      if [ "$(readlink "/proc/$p/cwd" 2>/dev/null)" = "$ROOT" ]; then left=$((left+1)); kill_tree "$p" KILL; fi
    done
  done
  rm -f runtime/panel.pid
  if [ "$left" -gt 0 ]; then
    echo "■ متوقف شد (nohup) — $left پروسهٔ سرسخت با KILL بسته شد"
  elif [ "$stopped" = "1" ]; then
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
      local old; old="$(tr -dc '0-9' < runtime/pid 2>/dev/null)"
      owns_pid "$old" || { rm -f runtime/pid; old=""; }
      #  منفی = کل گروه پروسه (setsid) ⇒ پنل هم بسته می‌شود، وگرنه پورت آزاد نمی‌شود
      kill_tree "$old" TERM
      for _ in $(seq 1 25); do alive "$old" || break; sleep 0.3; done
      alive "$old" && kill_tree "$old" KILL
      rm -f runtime/pid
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
  kill-panel|panel-stop) do_kill_panel ;;
  bundle|diag) do_bundle "$ARG" ;;
  update) do_update ;;
  logs) do_logs "$ARG" ;;
  health) do_health ;;
  *) echo "دستور ناشناخته: $ACTION (status|panel|restart|stop|kill-panel|update|logs|health|bundle)"; exit 2 ;;
esac
