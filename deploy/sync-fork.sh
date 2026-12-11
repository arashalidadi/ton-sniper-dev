#!/usr/bin/env bash
# deploy/sync-fork.sh — همگام‌کردن فورک خودت با آخرین کد توسعه، بدون «فورک مجدد»
#
# مشکل: Railway به شاخهٔ فورک تو وصل است؛ با هر تغییر، فورک باید به‌روز شود.
# راه‌حل: upstream (مخزن اصلی) را fetch کن و شاخهٔ فورک را روی آن ریست کن؛ Railway
# خودش با push دوباره دیپلوی می‌کند. نیازی به فورک/سرویس جدید نیست.
#
#   bash deploy/sync-fork.sh                 # remote=origin (فورک تو)، شاخه پیش‌فرض
#   bash deploy/sync-fork.sh origin main     # دلخواه
#   bash deploy/sync-fork.sh --also-main     # همان کد را روی main فورک هم بگذار
#                                            #   (اگر Railway سرویس را روی «main» ساخته)
#   UPSTREAM_URL=... bash deploy/sync-fork.sh
set -euo pipefail

ALSO_MAIN=0
if [ "${1:-}" = "--also-main" ]; then ALSO_MAIN=1; shift; fi
REMOTE="${1:-origin}"
BRANCH="${2:-arena/89d8054c-ton-sniper-dev}"
UPSTREAM_URL="${UPSTREAM_URL:-https://github.com/arashalidadi/ton-sniper-dev.git}"

cd "$(dirname "$0")/.."

if ! git remote get-url upstream >/dev/null 2>&1; then
  git remote add upstream "$UPSTREAM_URL"
fi

if [ -n "$(git status --porcelain)" ]; then
  echo "⚠ تغییرات commit‌نشده داری. اول commit یا stash کن؛ این اسکریپت history را ریست می‌کند." >&2
  exit 1
fi

echo "→ fetch از upstream ($BRANCH)"
git fetch upstream "$BRANCH"

echo "→ ریست شاخهٔ محلی روی upstream"
git checkout -B "$BRANCH" "upstream/$BRANCH"

echo "→ push به فورک ($REMOTE/$BRANCH)"
git push -f "$REMOTE" "$BRANCH"

if [ "$ALSO_MAIN" = "1" ]; then
  echo "→ همان کد روی main فورک هم می‌رود (تا اگر Railway روی main است، همان را ببیند)"
  git push -f "$REMOTE" "$BRANCH:main"
fi

echo "✅ فورک همگام شد. Railway با همین push خودش دیپلوی می‌کند (نیازی به فورک/سرویس جدید نیست)."
echo "   اگر سرویس Railway به شاخهٔ دیگری وصل است، در Settings → Source همان شاخهٔ بالا را انتخاب کن."
