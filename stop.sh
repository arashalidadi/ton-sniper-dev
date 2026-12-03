#!/bin/bash
# stop.sh — توقف تمیز نمونهٔ «همین پوشه» (SIGINT؛ فرایند خودش استخرها و لاگ‌ها را می‌بندد)
cd "$(dirname "$0")"

stop_one() { # $1=pattern  $2=pidfile  $3=نام
  local PID=""
  if [ -f "$2" ]; then
    local P=$(cat "$2" 2>/dev/null)
    local d=$(readlink "/proc/$P/cwd" 2>/dev/null)
    if [ "$d" = "$(pwd)" ]; then PID=$P; fi
  fi
  if [ -z "$PID" ]; then
    for p in $(pgrep -f "$1" 2>/dev/null); do
      local d=$(readlink "/proc/$p/cwd" 2>/dev/null)
      if [ "$d" = "$(pwd)" ]; then PID=$p; break; fi
    done
  fi
  if [ -z "$PID" ]; then
    rm -f "$2"; echo "○ $3 در این پوشه اجرا نیست"; return 0
  fi
  kill -INT "$PID" 2>/dev/null
  for i in $(seq 1 20); do
    kill -0 "$PID" 2>/dev/null || { echo "✓ $3 متوقف شد (pid=$PID)"; rm -f "$2"; return 0; }
    sleep 0.3
  done
  kill -9 "$PID" 2>/dev/null
  rm -f "$2"
  echo "✓ $3 متوقف شد (اجبار)"
}

stop_one "node tools/panel.js" logs/panel.pid "پنل کنترل"
stop_one "node src/watchtower.js" logs/sniper.pid "ton-sniper"
