#!/usr/bin/env bash
# deploy/bootstrap.sh — از صفر تا برنامهٔ در حال اجرا، با یک دستور
#
#   پوشهٔ سکرت بساز (بیرونِ ریپو):
#     mkdir -p ~/sniper-secrets && chmod 700 ~/sniper-secrets
#     scp config.js user@SERVER:~/sniper-secrets/config.js
#     echo 'MY-PANEL-TOKEN' > ~/sniper-secrets/PANEL_TOKEN
#     # اختیاری: echo 'ghp_xxx' > ~/sniper-secrets/GITHUB_TOKEN   (اگر Deploy Key نداری)
#
#   بعد:
#     bash deploy/bootstrap.sh --secrets ~/sniper-secrets --dir ~/sniper \
#          --instance eu-1 --port 8899 --dest single
#
# اگر ریپو را از قبل کلون کرده‌ای، همین فایل را از داخل ریپو اجرا کن؛ کدِ موجود را
# به‌روز می‌کند و بقیه را انجام می‌دهد.
#
# چه می‌کند (idempotent):
#   ۱) چک node/git (اگر نبود راه نصب می‌گوید)
#   ۲) کلون/به‌روزرسانی ریپوی خصوصی روی برنچ (SSH، یا GITHUB_TOKEN اگر بود)
#   ۳) کپی config.js از پوشهٔ سکرت به ریپو + chmod 600 + ارتقای خودکار اگر قدیمی بود
#   ۴) PANEL_TOKEN از فایل سکرت + install.sh (که .env می‌سازد و سرویس را بالا می‌آورد)
#   ۵) تأیید /healthz و چاپ آدرس پنل + دستورهای بعدی
set -euo pipefail

REPO_DEFAULT="https://github.com/arashalidadi/ton-sniper-dev.git"
BRANCH_DEFAULT="arena/89d8054c-ton-sniper-dev"
MODE="production"

SECRETS="$HOME/sniper-secrets"
DIR="$HOME/sniper"
INSTANCE=""; PORT="8899"; DEST="single"; WALLETS=""; TOKEN=""; CHAT=""; BRANCH="$BRANCH_DEFAULT"
REPO="$REPO_DEFAULT"; DRY=0; NO_SERVICE=0

while [ $# -gt 0 ]; do
  case "$1" in
    --secrets) SECRETS="$2"; shift 2 ;;
    --dir) DIR="$2"; shift 2 ;;
    --repo) REPO="$2"; shift 2 ;;
    --branch) BRANCH="$2"; shift 2 ;;
    --instance) INSTANCE="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --dest) DEST="$2"; shift 2 ;;
    --mode) MODE="$2"; shift 2 ;;
    --wallets) WALLETS="$2"; shift 2 ;;
    --token) TOKEN="$2"; shift 2 ;;
    --chat) CHAT="$2"; shift 2 ;;
    --no-service) NO_SERVICE=1; shift ;;
    --dry) DRY=1; shift ;;
    -h|--help) sed -n '2,30p' "$0"; exit 0 ;;
    *) echo "گزینهٔ ناشناخته: $1" >&2; exit 2 ;;
  esac
done

say()  { printf '%s\n' "$*"; }
step() { printf '\n▸ %s\n' "$*"; }
die()  { echo "✗ $*" >&2; exit 1; }
run()  { if [ "$DRY" = 1 ]; then echo "   [dry] $*"; else eval "$@"; fi; }

SECRETS="${SECRETS/#\~/$HOME}"
DIR="${DIR/#\~/$HOME}"
[ -n "$INSTANCE" ] || INSTANCE="$(hostname 2>/dev/null || echo srv)"

say "════════════════════════════════════════════════════════"
say " bootstrap: ریپو → کانفیگ → .env → اجرا"
say " سکرت: $SECRETS"
say " پوشهٔ برنامه: $DIR"
say "════════════════════════════════════════════════════════"

# ── ۱) پیش‌نیازها ──
step "پیش‌نیازها"
command -v git >/dev/null 2>&1 || die "git نصب نیست: sudo apt-get update && sudo apt-get install -y git curl"
if ! command -v node >/dev/null 2>&1; then
  die "node نصب نیست. یکی از این دو:
   sudo:  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs
   بدون root:  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash && nvm install 20"
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 18 ] || die "Node باید 18+ باشد (الان $(node -v))"
say "  ✓ node $(node -v) · git $(git --version | awk '{print $3}')"

# ── ۲) سکرت‌ها ──
step "سکرت‌ها"
[ -f "$SECRETS/config.js" ] || die "کانفیگ پیدا نشد: $SECRETS/config.js
   scp config.js user@این‌سرور:$SECRETS/config.js"
chmod 700 "$SECRETS" 2>/dev/null || true
chmod 600 "$SECRETS/config.js" 2>/dev/null || true
say "  ✓ کانفیگ: $(grep -c 'mnemonic:' "$SECRETS/config.js" | tr -d ' ') سید"
PANEL_TOKEN_FILE="$SECRETS/PANEL_TOKEN"
if [ -f "$PANEL_TOKEN_FILE" ]; then
  PANEL_TOKEN="$(tr -d '\r\n' < "$PANEL_TOKEN_FILE")"
  [ -n "$PANEL_TOKEN" ] && say "  ✓ PANEL_TOKEN از فایل خوانده شد (${#PANEL_TOKEN} کاراکتر)"
fi

# ── ۳) کد ──
step "گرفتن کد (برنچ $BRANCH)"
if [ -d "$DIR/.git" ]; then
  run "cd '$DIR' && git fetch origin --prune -q"
  run "cd '$DIR' && git checkout -q '$BRANCH' 2>/dev/null || git checkout -q -B '$BRANCH' 'origin/$BRANCH'"
  run "cd '$DIR' && git merge --ff-only 'origin/$BRANCH' >/dev/null 2>&1 || true"
  say "  ✓ به‌روزرسانی شد: $(cd "$DIR" && git rev-parse --short HEAD 2>/dev/null || echo '?')"
else
  CLONE_URL="$REPO"
  if [ -f "$SECRETS/GITHUB_TOKEN" ]; then
    T="$(tr -d '\r\n' < "$SECRETS/GITHUB_TOKEN")"
    CLONE_URL="https://x-access-token:$T@github.com/arashalidadi/ton-sniper-dev.git"
    run "git clone -q --branch '$BRANCH' --single-branch '$CLONE_URL' '$DIR'"
    # توکن در remote نماند
    run "cd '$DIR' && git remote set-url origin '$REPO'"
  else
    run "git clone -q --branch '$BRANCH' --single-branch '$CLONE_URL' '$DIR'"
  fi
  [ "$DRY" = 1 ] || say "  ✓ کلون شد: $(cd "$DIR" && git rev-parse --short HEAD)"
fi

# ── ۴) کانفیگ داخل ریپو ──
step "کانفیگ برنامه"
if [ "$DRY" = 1 ]; then
  say "   [dry] cp $SECRETS/config.js $DIR/config.js"
else
  if [ -f "$DIR/config.js" ] && ! cmp -s "$SECRETS/config.js" "$DIR/config.js"; then
    cp "$DIR/config.js" "$DIR/config.js.bak-$(date +%s)"
    say "  بکاپ کانفیگ قبلی گرفته شد"
  fi
  cp "$SECRETS/config.js" "$DIR/config.js"
  chmod 600 "$DIR/config.js"
  say "  ✓ config.js کپی شد (۶۰۰)"
fi
if [ "$DRY" != 1 ] && ! grep -q loadDotEnv "$DIR/config.js"; then
  say "  ! کانفیگ قدیمی است — ارتقا (ولت/کلید/خزانه دست نمی‌خورد)"
  run "cd '$DIR' && node tools/upgrade-config.js"
fi

# ── ۵) نصب/اجرا ──
step "نصب و اجرا"
INSTALL_ARGS=(--dir "$DIR" --branch "$BRANCH" --instance "$INSTANCE" --port "$PORT" --dest "$DEST" --mode "${MODE:-production}")
[ -n "$WALLETS" ] && INSTALL_ARGS+=(--wallets "$WALLETS")
[ -n "$TOKEN" ] && INSTALL_ARGS+=(--token "$TOKEN")
[ -n "$CHAT" ] && INSTALL_ARGS+=(--chat "$CHAT")
[ -n "${PANEL_TOKEN:-}" ] && INSTALL_ARGS+=(--panel-token "$PANEL_TOKEN")
[ "$NO_SERVICE" = 1 ] && INSTALL_ARGS+=(--no-service)
[ "$DRY" = 1 ] && INSTALL_ARGS+=(--dry)

if [ "$DRY" = 1 ]; then
  say "   [dry] bash $DIR/deploy/install.sh ${INSTALL_ARGS[*]}"
else
  bash "$DIR/deploy/install.sh" "${INSTALL_ARGS[@]}"
fi

# ── ۶) تأیید ──
step "تأیید"
if [ "$DRY" = 1 ]; then
  say "   [dry] curl localhost:$PORT/healthz"
  exit 0
fi
ok=0
for i in $(seq 1 20); do
  if curl -fsS --max-time 3 "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then ok=1; break; fi
  sleep 2
done
IP="$(curl -fsS --max-time 4 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')"
[ -n "$IP" ] || IP="IP-سرور"
if [ "$ok" = 1 ]; then
  say "  ✓ /healthz جواب می‌دهد"
  say "  پنل:  http://$IP:$PORT/?token=${PANEL_TOKEN:-<از config>}"
  say "  بعدی: cd $DIR && node tools/selftest.js && bash deploy/ctl.sh status"
  say "        در تلگرام: /status  /ws  /events 5"
else
  say "  ✗ /healthz جواب نداد — لاگ:"
  tail -20 "$DIR/logs/stdout.log" 2>/dev/null | sed 's/^/    /' || true
  exit 1
fi
