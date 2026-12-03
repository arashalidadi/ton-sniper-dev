#!/bin/bash
# start.sh — اجرای ton-sniper + پنل کنترل با نگه‌داری PID و جلوگیری از دو نمونه در «همین پوشه»
# (دو نمونه dev+prod در دو پوشهٔ مختلف مجاز است — سقف کلیدها شبکه‌به‌شبکه جداست)
cd "$(dirname "$0")"

for pid in $(pgrep -f "node src/watchtower.js" 2>/dev/null); do
  d=$(readlink "/proc/$pid/cwd" 2>/dev/null)
  if [ "$d" = "$(pwd)" ]; then
    echo "✗ یک نمونه از قبل اجراست در همین پوشه (pid=$pid). اول ./stop.sh"
    exit 1
  fi
done

mkdir -p logs runtime/cmd
nohup node src/watchtower.js >> logs/stdout.log 2>&1 &
PID=$!
echo $PID > logs/sniper.pid

# پنل کنترل (پروسهٔ جدا؛ خرابی‌اش هیچ اثری روی برنامهٔ اصلی ندارد)
PANEL_PID=""
if node -e "const c=require('./config');process.exit(c.PANEL&&c.PANEL.enabled===false?1:0)" 2>/dev/null; then
  for pid in $(pgrep -f "node tools/panel.js" 2>/dev/null); do
    d=$(readlink "/proc/$pid/cwd" 2>/dev/null)
    if [ "$d" = "$(pwd)" ]; then PANEL_EXISTS=$pid; fi
  done
  if [ -z "$PANEL_EXISTS" ]; then
    nohup node tools/panel.js >> logs/panel.log 2>&1 &
    PANEL_PID=$!
    echo $PANEL_PID > logs/panel.pid
  else
    echo $PANEL_EXISTS > logs/panel.pid
  fi
fi

echo "✓ ton-sniper اجرا شد (pid=$PID، پوشه=$(pwd)) — لاگ: logs/stdout.log"
if [ -n "$PANEL_PID" ]; then
  PORT=$(node -e "try{console.log(require('./config').PANEL.port)}catch(e){console.log('?')}" 2>/dev/null)
  echo "✓ پنل کنترل اجرا شد (pid=$PANEL_PID) — آدرس: http://$(hostname -I 2>/dev/null | awk '{print $1}'):${PORT:-?}/  (توکن در config بخش PANEL)"
elif [ -n "$PANEL_EXISTS" ]; then
  echo "✓ پنل از قبل اجراست (pid=$PANEL_EXISTS)"
fi
echo "  وضعیت زنده: node tools/status.js   |   توقف: ./stop.sh"
