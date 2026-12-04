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
  # نشانی کامل با توکن — کاربر مستقیم باز کند و صفحه خالی/۴۰۱ نبیند
  node -e "
    try {
      const c = require('./config'); const os = require('os');
      let ip = '127.0.0.1';
      for (const [, list] of Object.entries(os.networkInterfaces()))
        for (const ni of list || []) if (ni.family === 'IPv4' && !ni.internal) { ip = ni.address; break; }
      console.log('\u2713 \u067e\u0646\u0644 \u06a9\u0646\u062a\u0631\u0644 \u0627\u062c\u0631\u0627 \u0634\u062f (pid=$PANEL_PID) \u2014 \u0627\u06cc\u0646 \u0646\u0634\u0627\u0646\u06cc \u0631\u0627 \u062f\u0631 \u0645\u0631\u0648\u0631\u06af\u0631 \u0628\u0627\u0632 \u06a9\u0646\u06cc\u062f:');
      console.log('    http://' + ip + ':' + c.PANEL.port + '/?token=' + c.PANEL.token);
    } catch (e) { console.log('\u2713 \u067e\u0646\u0644 \u0627\u062c\u0631\u0627 \u0634\u062f \u2014 \u062a\u0648\u06a9\u0646 \u062f\u0631 config \u0628\u062e\u0634 PANEL'); }
  " 2>/dev/null
elif [ -n "$PANEL_EXISTS" ]; then
  echo "✓ پنل از قبل اجراست (pid=$PANEL_EXISTS)"
fi
echo "  وضعیت زنده: node tools/status.js   |   توقف: ./stop.sh"
