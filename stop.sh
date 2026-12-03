#!/bin/bash
# stop.sh — توقف تمیز نمونهٔ «همین پوشه» (SIGINT؛ فرایند خودش استخرها و لاگ‌ها را می‌بندد)
cd "$(dirname "$0")"

PID=""
if [ -f logs/sniper.pid ]; then
  P=$(cat logs/sniper.pid 2>/dev/null)
  d=$(readlink "/proc/$P/cwd" 2>/dev/null)
  if [ "$d" = "$(pwd)" ]; then PID=$P; fi
fi
if [ -z "$PID" ]; then
  for p in $(pgrep -f "node src/watchtower.js" 2>/dev/null); do
    d=$(readlink "/proc/$p/cwd" 2>/dev/null)
    if [ "$d" = "$(pwd)" ]; then PID=$p; break; fi
  done
fi
if [ -z "$PID" ]; then
  echo "✗ در این پوشه چیزی در حال اجرا نیست"; rm -f logs/sniper.pid; exit 0
fi

kill -INT "$PID" 2>/dev/null
for i in $(seq 1 20); do
  kill -0 "$PID" 2>/dev/null || { echo "✓ متوقف شد (pid=$PID)"; rm -f logs/sniper.pid; exit 0; }
  sleep 0.3
done
kill -9 "$PID" 2>/dev/null
rm -f logs/sniper.pid
echo "✓ متوقف شد (اجبار)"
