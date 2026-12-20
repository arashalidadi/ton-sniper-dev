#!/usr/bin/env bash
# deploy/install.sh — نصب «یک‌دستوری» روی هر سروری (VPS ارزان، Railway، Render، Fly، …)
#
# یک دستور، و بعد از آن همه‌چیز از طریق بات تلگرام کنترل می‌شود:
#   curl -fsSL https://raw.githubusercontent.com/<user>/ton-sniper-dev/arena/89d8054c-ton-sniper-dev/deploy/install.sh | bash -s -- --token TOKEN --chat ID
# یا داخل ریپو:
#   bash deploy/install.sh --token 123:AAH --chat 123456789 --instance srv-1
#
# چه می‌کند (همه idempotent — اجرای دوباره چیزی را خراب نمی‌کند):
#   ۱) بررسی node/git (اگر نبود، راه نصب را می‌گوید)
#   ۲) clone یا به‌روزرسانی ریپو روی برنچ توسعه
#   ۳) npm ci --omit=dev
#   ۴) نوشتن .env (توکن بات، چت، نام نمونه، پورت پنل، حالت مقصد)
#   ۵) ساخت سرویس systemd اگر root بود؛ وگرنه اجرای پس‌زمینه با nohup + ری‌استارت‌کننده
#   ۶) چاپ آدرس پنل (با IP عمومی) و دستورهای بات
#
# گزینه‌ها:
#   --dir PATH        محل نصب (پیش‌فرض ~/sniper)
#   --repo URL        پیش‌فرض https://github.com/arashalidadi/ton-sniper-dev.git
#   --branch NAME     پیش‌فرض arena/89d8054c-ton-sniper-dev
#   --token TG_TOKEN  توکن بات تلگرام (برای کنترل از راه دور)
#   --chat ID         چت‌آیدی مجاز (از tools/tg-setup.js)
#   --instance NAME   نام این سرور در پیام‌ها (پیش‌فرض نام هاست)
#   --port N          پورت پنل (پیش‌فرض 8899)
#   --dest single|pool   حالت مقصد برداشت (پیش‌فرض single = امن برای تست)
#   --wallets W39,W40   فقط این ولت‌ها (خالی = همه)
#   --ctl-token X       توکن کنترل برای «بات ناوگان» (پیش‌فرض: تصادفی، در .env ذخیره می‌شود)
#   --panel-token X     توکن لینک پنل (پیش‌فرض: مقدار داخل config.js)
#   --mode production|dev   شبکه (پیش‌فرض production=مین‌نت)
#   --reset-env         .env قبلی را نادیده بگیر و از صفر بساز (برای شروع تمیز)
#   --no-service      بدون systemd (فقط nohup)
#   --dry             فقط نشان بده چه می‌کند (بدون تغییر)
set -euo pipefail
#  محافظ: هرگز نباید از داخل npm اجرا شود (اسکریپت npm به نام install باعث بازگشت بی‌پایان می‌شود)
if [ -n "${npm_lifecycle_event:-}" ]; then
  echo "✗ install.sh را مستقیم اجرا کن (bash deploy/install.sh ...)، نه با npm run" >&2
  exit 2
fi

REPO_DEFAULT="https://github.com/arashalidadi/ton-sniper-dev.git"
BRANCH_DEFAULT="arena/89d8054c-ton-sniper-dev"
DIR="$HOME/sniper"
REPO="$REPO_DEFAULT"
BRANCH="$BRANCH_DEFAULT"
TOKEN=""; CHAT=""; INSTANCE=""; PORT="8899"; DEST="single"; WALLETS=""; CTL=""; PANEL_TOKEN_ARG=""; SNIPER_MODE_ARG=""; RESET_ENV=0
SERVICE=1; DRY=0

while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="$2"; shift 2 ;;
    --repo) REPO="$2"; shift 2 ;;
    --branch) BRANCH="$2"; shift 2 ;;
    --token) TOKEN="$2"; shift 2 ;;
    --chat) CHAT="$2"; shift 2 ;;
    --instance) INSTANCE="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --dest) DEST="$2"; shift 2 ;;
    --wallets) WALLETS="$2"; shift 2 ;;
    --ctl-token) CTL="$2"; shift 2 ;;
    --panel-token) PANEL_TOKEN_ARG="$2"; shift 2 ;;
    --mode) SNIPER_MODE_ARG="$2"; shift 2 ;;
    --reset-env) RESET_ENV=1; shift ;;
    --no-service) SERVICE=0; shift ;;
    --dry) DRY=1; shift ;;
    -h|--help) sed -n '2,40p' "$0"; exit 0 ;;
    *) echo "گزینهٔ ناشناخته: $1" >&2; exit 2 ;;
  esac
done

say()  { printf '%s\n' "$*"; }
step() { printf '\n▸ %s\n' "$*"; }
run()  { if [ "$DRY" = "1" ]; then echo "   [dry] $*"; else eval "$@"; fi; }
die()  { echo "✗ $*" >&2; exit 1; }

[ -n "$INSTANCE" ] || INSTANCE="$(hostname 2>/dev/null || echo srv)-$(date +%m%d)"
#  توکن کنترل (برای «بات ناوگان») — اجرای دوباره آن را عوض نمی‌کند
ENV_FILE_PRE="$DIR/.env"
if [ -z "$CTL" ] && [ -f "$ENV_FILE_PRE" ]; then
  CTL="$(grep -E '^CTL_TOKEN=' "$ENV_FILE_PRE" 2>/dev/null | head -1 | cut -d= -f2- || true)"
fi
if [ -z "$CTL" ]; then
  CTL="$(node -e "process.stdout.write(require('crypto').randomBytes(12).toString('hex'))" 2>/dev/null || echo "ctl-$(date +%s)")"
fi

say "═"$(printf '═%.0s' $(seq 1 62))
say " نصب ton-sniper روی این سرور"
say " پوشه: $DIR | برنچ: $BRANCH | نمونه: $INSTANCE"
say "═"$(printf '═%.0s' $(seq 1 62))

# ── ۱) پیش‌نیازها ──
step "بررسی پیش‌نیازها"
command -v git >/dev/null 2>&1 || die "git نصب نیست: sudo apt-get update && sudo apt-get install -y git curl"
NODE_MAJOR=0
if command -v node >/dev/null 2>&1; then NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0); fi
if [ "$NODE_MAJOR" -lt 18 ]; then
  say "  ✗ Node.js نسخهٔ ۱۸+ لازم است (الان: $(node -v 2>/dev/null || echo 'نصب نیست'))"
  say "    نصب سریع:"
  say "      curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs"
  say "      # یا بدون root:  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash && nvm install 20"
  exit 1
fi
say "  ✓ node $(node -v) | git $(git --version | awk '{print $3}')"

# ── ۲) کد ──
step "گرفتن کد"
if [ -d "$DIR/.git" ]; then
  run "cd '$DIR' && git fetch origin --prune -q"
  run "cd '$DIR' && git checkout -q '$BRANCH' 2>/dev/null || git checkout -q -B '$BRANCH' 'origin/$BRANCH'"
  run "cd '$DIR' && git merge --ff-only 'origin/$BRANCH' >/dev/null 2>&1 || true"
  say "  ✓ به‌روزرسانی شد: $(cd "$DIR" && git rev-parse --short HEAD 2>/dev/null || echo '?')"
else
  run "git clone -q --branch '$BRANCH' --single-branch '$REPO' '$DIR'"
  [ "$DRY" = "1" ] || say "  ✓ کلون شد: $(cd "$DIR" && git rev-parse --short HEAD)"
fi

# ── ۳) وابستگی‌ها ──
step "نصب وابستگی‌ها (npm ci --omit=dev)"
run "cd '$DIR' && npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1"
[ "$DRY" = "1" ] || say "  ✓ نصب شد"

# ── ۳٫۵) config.js (سکرت — در گیت نیست) ──
step "کانفیگ (ولت‌ها، کلیدها، خزانه)"
if [ -f "$DIR/config.js" ]; then
  say "  ✓ config.js هست ($(grep -c "mnemonic:" "$DIR/config.js" | tr -d ' ') سید)"
  #  کانفیگ قدیمی؟ باید .env را بخواند و PANEL/LISTEN داشته باشد
  if ! grep -q "loadDotEnv" "$DIR/config.js"; then
    say "  ! این config قدیمی است (.env را نمی‌خواند) — ارتقا:"
    say "      cd $DIR && node tools/upgrade-config.js        # بکاپ می‌سازد، ولت/کلید/خزانه دست‌نخورده"
  fi
else
  B64="$(grep -E '^SNIPER_CONFIG_B64=' "$DIR/.env" 2>/dev/null | head -1 | cut -d= -f2- || true)"
  if [ -z "$B64" ] && [ -f "$ENV_FILE_PRE" ]; then
    B64="$(grep -E '^SNIPER_CONFIG_B64=' "$ENV_FILE_PRE" | head -1 | cut -d= -f2- || true)"
  fi
  if [ -n "$B64" ]; then
    run "cd '$DIR' && SNIPER_CONFIG_B64='$B64' node tools/prepare-config.js"
    say "  ✓ config.js از SNIPER_CONFIG_B64 ساخته شد"
  else
    run "cd '$DIR' && node tools/prepare-config.js"
    say "  ! ⚠ هیچ ولتی تنظیم نشد — پنل بالا می‌آید ولی شلیکی انجام نمی‌شود."
    say "    یکی از این دو کار را بکن:"
    say "      ۱) فایل config.js را در $DIR بگذار (از سرور قبلی: scp config.js user@this:$DIR/)"
    say "      ۲) یا:  node tools/prepare-config.js --print-b64  روی سرور قبلی → SNIPER_CONFIG_B64 در .env"
    say "    بعد:  bash deploy/ctl.sh restart"
  fi
fi

# ── ۴) .env ──
step "نوشتن فایل تنظیمات (.env)"
ENV_FILE="$DIR/.env"
if [ "$DRY" = "1" ]; then
  say "   [dry] نوشتن $ENV_FILE"
else
  if [ -f "$ENV_FILE" ]; then
    cp "$ENV_FILE" "$ENV_FILE.bak-$(date +%s)" && say "  بکاپ .env قبلی گرفته شد"
    if [ "$RESET_ENV" = "1" ]; then
      rm -f "$ENV_FILE".bak-*; say "  --reset-env: .env از صفر ساخته می‌شود (بکاپ نگه داشته نشد)"
    fi
  fi
  {
    echo "# ton-sniper — تنظیمات همین سرور (این فایل در گیت نیست)"
    echo "SNIPER_INSTANCE=$INSTANCE"
    echo "SNIPER_MODE=${SNIPER_MODE_ARG:-production}"
    [ -n "$TOKEN" ] && echo "TG_BOT_TOKEN=$TOKEN"
    [ -n "$CHAT" ] && echo "TG_CHAT_ID=$CHAT"
    echo "TG_POLL=1"
    echo "PANEL_PORT=$PORT"
    echo "CTL_TOKEN=$CTL"
    echo "PANEL_TOKEN=${PANEL_TOKEN_ARG:-$(node -e "try{process.stdout.write(require('$DIR/config').PANEL.token)}catch(e){process.stdout.write('change-me')}")}"
    echo "SNIPER_DEST_MODE=$DEST"
    [ -n "$WALLETS" ] && echo "SNIPER_WALLETS=$WALLETS"
    echo "NODE_OPTIONS=--max-old-space-size=768"
  } > "$ENV_FILE.new"
  #  کلیدهایی که در .env قبلی بود ولی این‌جا ست نشده‌اند (SNIPER_WALLETS، SNIPER_TA_KEYS، SNIPER_MODE، …) حفظ می‌شوند
  OLD_ENV="$(ls -t "$ENV_FILE".bak-* 2>/dev/null | head -1 || true)"
  [ "$RESET_ENV" = "1" ] && OLD_ENV=""
  if [ -n "$OLD_ENV" ] && [ -f "$OLD_ENV" ]; then
    KEPT=""
    while IFS= read -r line; do
      case "$line" in ''|'#'*) continue ;; esac
      k="${line%%=*}"
      if ! grep -q "^$k=" "$ENV_FILE.new"; then
        printf '%s\n' "$line" >> "$ENV_FILE.new"
        KEPT="$KEPT $k"
      fi
    done < "$OLD_ENV"
    [ -n "$KEPT" ] && say "  ✓ از .env قبلی حفظ شد:$KEPT"
    case " $KEPT " in
      *" SNIPER_WALLETS "*) say "  ! توجه: SNIPER_WALLETS از .env قبلی آمده ⇒ فقط همان ولت‌ها اجرا می‌شوند."
                            say "    برای همهٔ ولت‌ها: خط SNIPER_WALLETS را از .env پاک کن و ری‌استارت." ;;
    esac
    case " $KEPT " in
      *" SNIPER_DEST_MODE "*) say "  ! SNIPER_DEST_MODE از .env قبلی حفظ شد (اگر --dest داده بودی، همان اولویت دارد)." ;;
    esac
  fi
  mv "$ENV_FILE.new" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  say "  ✓ $ENV_FILE (۶۰۰)"
  [ -z "$TOKEN" ] && say "  ! توکن بات خالی است — بعداً: echo 'TG_BOT_TOKEN=...' >> $ENV_FILE"
fi

# ── ۵) سرویس ──
step "اجرای دائمی"
#  اگر از قبل در حال اجرا بود، بعد از آپدیت باید ری‌استارت شود وگرنه کد قبلی می‌ماند
WAS_RUNNING=0
RUNPID="$(tr -dc '0-9' < "$DIR/runtime/pid" 2>/dev/null || true)"
if [ -n "$RUNPID" ] && kill -0 "$RUNPID" 2>/dev/null; then WAS_RUNNING=1; fi
if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet ton-sniper 2>/dev/null; then WAS_RUNNING=1; fi
START_SCRIPT="$DIR/deploy/run-nohup.sh"
if [ "$DRY" = "1" ]; then
  say "   [dry] نصب systemd/nohup + اجرا"
elif [ "$SERVICE" = "1" ] && command -v systemctl >/dev/null 2>&1 && [ "$(id -u)" = "0" ]; then
  UNIT=/etc/systemd/system/ton-sniper.service
  sed -e "s#WorkingDirectory=.*#WorkingDirectory=$DIR#" \
      -e "s#EnvironmentFile=.*##" \
      -e "s#^ExecStart=.*#ExecStart=/bin/bash $DIR/deploy/serve.sh#" \
      "$DIR/deploy/sniper.service" > "$UNIT"
  grep -q '^EnvironmentFile' "$UNIT" || sed -i "/^\[Service\]/a EnvironmentFile=$ENV_FILE" "$UNIT"
  systemctl daemon-reload
  systemctl enable --now ton-sniper >/dev/null 2>&1 || systemctl restart ton-sniper
  say "  ✓ systemd: ton-sniper (اجرای خودکار بعد از ری‌استارت سرور)"
  say "    وضعیت: systemctl status ton-sniper | لاگ: journalctl -u ton-sniper -f"
else
  cat > "$START_SCRIPT" <<EOS
#!/usr/bin/env bash
# run-nohup.sh — اجرای پس‌زمینه بدون systemd (با ری‌استارت خودکار)
cd "\$(dirname "\$0")/.." || exit 1
set -a; [ -f .env ] && . ./.env; set +a
if [ -f runtime/pid ] && kill -0 "\$(cat runtime/pid)" 2>/dev/null; then
  echo "already running: \$(cat runtime/pid)"; exit 0
fi
mkdir -p runtime logs
# setsid ⇒ PID همان PGID می‌شود؛ ctl.sh با `kill -- -PID` هم پنل و هم واتچ‌تاور را می‌بندد
setsid nohup bash deploy/serve.sh >> logs/stdout.log 2>&1 < /dev/null &
echo \$! > runtime/pid
sleep 1
echo "started: \$(cat runtime/pid) (panel+watchtower)"
EOS
  chmod +x "$START_SCRIPT"
  if [ "$WAS_RUNNING" = "1" ]; then
    bash "$DIR/deploy/ctl.sh" restart >/dev/null 2>&1 || "$START_SCRIPT" || true
    say "  ✓ ری‌استارت شد با کد جدید (nohup, PID $(cat "$DIR/runtime/pid" 2>/dev/null || echo '?'))"
  else
    "$START_SCRIPT" || true
    say "  ✓ اجرا شد با nohup (بدون systemd)"
  fi
  say "    ری‌استارت: bash deploy/ctl.sh restart"
fi

# ── ۵٫۵) تأیید واقعی: آیا پنل/سلامت جواب می‌دهد؟ ──
if [ "$DRY" != "1" ]; then
  step "تأیید اجرا"
  okh=0
  for _ in $(seq 1 20); do
    if curl -fsS --max-time 2 "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then okh=1; break; fi
    sleep 0.7
  done
  if [ "$okh" = "1" ]; then
    say "  ✓ پنل روی پورت $PORT جواب می‌دهد: $(curl -fsS --max-time 2 "http://127.0.0.1:$PORT/healthz" | head -c 120)"
  else
    say "  ✗ پنل روی پورت $PORT جواب نداد — لاگ: tail -20 $DIR/logs/panel.log"
    tail -5 "$DIR/logs/panel.log" 2>/dev/null | sed 's/^/    /' || true
  fi
  RUNPID2="$(tr -dc '0-9' < "$DIR/runtime/pid" 2>/dev/null || true)"
  if [ -n "$RUNPID2" ] && kill -0 "$RUNPID2" 2>/dev/null; then
    say "  ✓ واتچ‌تاور در حال اجراست (PID $(cat "$DIR/runtime/pid"))"
  else
    say "  ✗ واتچ‌تاور بالا نیامد — لاگ: tail -20 $DIR/logs/stdout.log"
    tail -5 "$DIR/logs/stdout.log" 2>/dev/null | sed 's/^/    /' || true
  fi
fi

# ── ۶) آدرس پنل و راهنمای بات ──
step "آدرس‌ها"
IP="$(curl -fsS --max-time 4 https://api.ipify.org 2>/dev/null || true)"
[ -n "$IP" ] || IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
[ -n "$IP" ] || IP="IP-سرور"
PTOKEN="$(cd "$DIR" 2>/dev/null && node -e "try{process.stdout.write(require('./config').PANEL.token)}catch(e){process.stdout.write('TOKEN')}" 2>/dev/null || echo TOKEN)"
say "  پنل:   http://$IP:$PORT/?token=$PTOKEN"
say "  سلامت: http://$IP:$PORT/healthz"
say "  لاگ:   tail -f $DIR/logs/stdout.log"
say "  کنترل ناوگان (نیاز به بازکردن پورت از بیرون): CTL_TOKEN=$CTL"

step "کنترل از تلگرام"
if [ -n "$TOKEN" ] && [ -n "$CHAT" ]; then
  say "  بات وصل شد. در تلگرام بزن:"
else
  say "  برای وصل‌کردن بات:  node tools/tg-setup.js <TOKEN>   (چت‌آیدی را می‌دهد)"
  say "  بعد:  echo 'TG_BOT_TOKEN=...' >> $ENV_FILE ; echo 'TG_CHAT_ID=...' >> $ENV_FILE ; bash deploy/ctl.sh restart"
fi
say "   /status   وضعیت کامل این سرور"
say "   /panel    لینک پنل (بازکردن در مرورگر)"
say "   /ws       سلامت وب‌سوکت و کلیدها (اگر «۲ از ۳» قرمز بود، دلیلش این‌جاست)"
say "   /events 10  آخرین واریز/برداشت‌ها"
say "   /update   آپدیت از گیت‌هاب + ری‌استارت"
say "   /restart  ری‌استارت سرویس"
say "   /logs 50  ۵۰ خط آخر لاگ"
say ""
say "✓ نصب تمام شد."
