#!/bin/bash
# start.sh — اجرای ton-sniper با نگه‌داری PID و جلوگیری از دو نمونه در «همین پوشه»
# (دو نمونه dev+prod در دو پوشهٔ مختلف مجاز است — سقف کلیدها شبکه‌به‌شبکه جداست)
cd "$(dirname "$0")"

for pid in $(pgrep -f "node src/watchtower.js" 2>/dev/null); do
  d=$(readlink "/proc/$pid/cwd" 2>/dev/null)
  if [ "$d" = "$(pwd)" ]; then
    echo "✗ یک نمونه از قبل اجراست در همین پوشه (pid=$pid). اول ./stop.sh"
    exit 1
  fi
done

mkdir -p logs
nohup node src/watchtower.js >> logs/stdout.log 2>&1 &
PID=$!
echo $PID > logs/sniper.pid
echo "✓ ton-sniper اجرا شد (pid=$PID، پوشه=$(pwd)) — لاگ: logs/stdout.log"
echo "  وضعیت زنده: node tools/status.js   |   پنل: npm run panel   |   توقف: ./stop.sh"
