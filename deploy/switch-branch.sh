#!/usr/bin/env bash
# switch-branch.sh — انتقال امن سرور به برنچ توسعه (بدون گم‌شدن کارِ قبلی و بدون پاک‌شدن config سرور)
#
#   ./deploy/switch-branch.sh                        # → arena/89d8054c-ton-sniper-dev
#   ./deploy/switch-branch.sh other-model-wip        # → هر برنچ دیگر
#   SKIP_INSTALL=1 ./deploy/switch-branch.sh         # بدون npm ci (سریع)
#
# چه می‌کند:
#   ۱) از config.js فعلی بکاپ می‌گیرد (بیرون از ریپو: ~/ton-config.<تاریخ>.bak)
#   ۲) هر تغییر ذخیره‌نشده را روی شاخهٔ wip-… کامیت می‌کند (هیچ‌چیز از دست نمی‌رود)
#   ۳) برنچ هدف را از origin می‌گیرد و رویش می‌رود
#   ۴) config سرور را برمی‌گرداند و از دید git پنهانش می‌کند (تا اشتباهی کامیت نشود)
#   ۵) npm ci + توقف سرویس + selftest
set -euo pipefail

#  اگر این فایل داخل ریپو و untracked باشد، سوییچ برنچ حین اجرا پاکش می‌کند ⇒ از /tmp اجرا می‌شویم
if [ -z "${SWITCH_BRANCH_SELF:-}" ]; then
  TMP="$(mktemp /tmp/switch-branch.XXXXXX.sh)"
  cp "$0" "$TMP" && chmod +x "$TMP"
  SWITCH_BRANCH_SELF=1 SWITCH_ROOT="$(cd "$(dirname "$0")/.." && pwd)" exec bash "$TMP" "$@"
fi
cd "${SWITCH_ROOT:?}"

BRANCH="${1:-arena/89d8054c-ton-sniper-dev}"
STAMP="$(date +%Y%m%d-%H%M%S)"
BAK="$HOME/ton-config.$STAMP.bak"

echo "▸ برنچ هدف: $BRANCH  (شاخهٔ فعلی: $(git rev-parse --abbrev-ref HEAD))"

# ۱) بکاپ کانفیگ سرور
[ -f config.js ] && cp -f config.js "$BAK" && echo "  ✓ بکاپ کانفیگ: $BAK"

# ۲) ذخیرهٔ تغییرات ذخیره‌نشده (staged یا unstaged) روی یک شاخهٔ wip
if [ -n "$(git status --porcelain)" ]; then
  CUR="$(git rev-parse --abbrev-ref HEAD)"
  WIP="wip-$CUR-$STAMP"
  echo "  ▸ تغییر ذخیره‌نشده پیدا شد → شاخهٔ $WIP"
  git switch -c "$WIP" 2>/dev/null || git switch -c "$WIP-$RANDOM"
  git add -A
  git -c user.name="${GIT_AUTHOR_NAME:-server}" -c user.email="${GIT_AUTHOR_EMAIL:-server@localhost}" \
      commit -m "wip: ذخیرهٔ خودکار قبل از سوییچ به $BRANCH ($STAMP)" >/dev/null
  echo "  ✓ کامیت شد: $(git log --oneline -1)"
fi

# ۳) رفتن روی برنچ هدف
git fetch origin --prune
if git show-ref --verify --quiet "refs/heads/$BRANCH"; then
  git switch "$BRANCH"
  if ! git merge --ff-only "origin/$BRANCH" >/dev/null 2>&1; then
    NEW="$BRANCH-$STAMP"
    echo "  ! برنچ محلی با origin واگرا بود → شاخهٔ تازهٔ $NEW از origin"
    git switch -c "$NEW" "origin/$BRANCH"
  fi
else
  git switch -c "$BRANCH" "origin/$BRANCH"
fi
echo "  ✓ الان روی $(git rev-parse --abbrev-ref HEAD) @ $(git rev-parse --short HEAD)"

# ۴) کانفیگ سرور برگردد و پنهان شود
if [ -f "$BAK" ]; then
  cp -f "$BAK" config.js
  git update-index --skip-worktree config.js 2>/dev/null || true
  echo "  ✓ config.js سرور برگشت (از دید git پنهان شد)"
fi

# ۵) نصب و تست
[ "${SKIP_INSTALL:-0}" = "1" ] || { echo "  ▸ npm ci …"; npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1 && echo "  ✓ نصب شد"; }
[ -x ./stop.sh ] && ./stop.sh >/dev/null 2>&1 || true
node tools/selftest.js 2>&1 | tail -2 || echo "  ! selftest اجرا نشد (npm ci لازم است؟)"

echo
echo "✓ آماده. بکاپ کانفیگ: $BAK"
echo "  اجرا:  SNIPER_DEST_MODE=pool ./start.sh      # همهٔ ولت‌ها + ۶۰ مقصد چرخشی"
echo "  تست:   SNIPER_WALLETS=W38 SNIPER_DEST_MODE=single ./start.sh"
