#!/bin/bash
# update-prod.sh — اعمال «فقط فایل‌های تغییریافتهٔ» یک برنچ روی پوشهٔ پروداکشن، با پشتیبان و
# چک سینتکس، و (اختیاری) ری‌استارت پروداکشن. فایل سکرت config.js هرگز دست نمی‌خورد.
#
# نمونه‌ها:
#   # ۱) بدون شبکه: از clone توسعهٔ همین سرور (اول روی آن برنچ را pull کنید)
#   bash deploy/update-prod.sh --from /home/duna/wallet/ton-sniper-dev --check   # نمایش تغییرات
#   bash deploy/update-prod.sh --from /home/duna/wallet/ton-sniper-dev           # اعمال
#   bash deploy/update-prod.sh --from /home/duna/wallet/ton-sniper-dev --restart # اعمال + اجرا
#
#   # ۲) مستقیم از گیت‌هاب (پروداکشن خودش git دارد و به origin دسترسی دارد)
#   bash deploy/update-prod.sh --restart
#
#   # ۳) برگشت به نسخهٔ قبل
#   bash deploy/update-prod.sh --restore 20261211-101500
#
# کدهای خروج: ۰ موفق | ۱ خطا/برگشت | ۲ پارامتر اشتباه

set -u
BRANCH_DEFAULT="arena/89d8054c-ton-sniper-dev"
PROD_DEFAULT="/home/duna/wallet/ton-sniper-prod"

PROD="$PROD_DEFAULT"
SRC=""
BRANCH="$BRANCH_DEFAULT"
DO_RESTART=0
CHECK_ONLY=0
RESTORE=""

die()  { echo "✗ $*" >&2; exit 1; }
ok()   { echo "✓ $*"; }
warn() { echo "⚠ $*"; }

usage() { sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }

while [ $# -gt 0 ]; do
  case "$1" in
    --prod)    PROD="${2:-}"; shift 2 ;;
    --from)    SRC="${2:-}"; shift 2 ;;
    --branch)  BRANCH="${2:-}"; shift 2 ;;
    --restore) RESTORE="${2:-}"; shift 2 ;;
    --restart) DO_RESTART=1; shift ;;
    --check)   CHECK_ONLY=1; shift ;;
    -h|--help) usage ;;
    *) die "پارامتر ناشناخته: $1 (راهنما: --help)" ;;
  esac
done

[ -d "$PROD" ] || die "پوشهٔ پروداکشن نیست: $PROD"
[ -f "$PROD/src/watchtower.js" ] || die "این پوشه برنامهٔ ton-sniper نیست (src/watchtower.js ندارد): $PROD"
BAKROOT="$PROD/logs/deploy-backups"

# ---------- برگشت ----------
if [ -n "$RESTORE" ]; then
  B="$BAKROOT/$RESTORE"
  [ -d "$B" ] || die "پشتیبان پیدا نشد: $B"
  [ -f "$B/FILES.txt" ] || die "فهرست فایل‌های پشتیبان نیست: $B/FILES.txt"
  while IFS= read -r f; do
    [ -z "$f" ] && continue
    if [ -f "$B/$f" ]; then
      install -m "$(stat -c %a "$B/$f")" "$B/$f" "$PROD/$f" && echo "  ← $f"
    fi
  done < "$B/FILES.txt"
  ok "برگشت به نسخهٔ $RESTORE انجام شد. برای اجرا: cd $PROD && ./stop.sh && ./start.sh"
  exit 0
fi

TS=$(date +%Y%m%d-%H%M%S)
BAK="$BAKROOT/$TS"
TMP=""
cleanup() { [ -n "$TMP" ] && rm -rf "$TMP"; }
trap cleanup EXIT

# ---------- ۱) منبع فایل‌ها ----------
if [ -n "$SRC" ]; then
  [ -d "$SRC" ] || die "مسیر منبع نیست: $SRC"
  git -C "$SRC" rev-parse --git-dir >/dev/null 2>&1 || die "مسیر منبع ریپوی گیت نیست: $SRC"
  SRC_HEAD=$(git -C "$SRC" rev-parse --short HEAD) || die "HEAD منبع خوانده نشد"
  SRC_BRANCH=$(git -C "$SRC" rev-parse --abbrev-ref HEAD 2>/dev/null || echo "?")
  SRC_DIR="$SRC"
  echo "منبع: $SRC (branch=$SRC_BRANCH, HEAD=$SRC_HEAD)"
  [ "$SRC_BRANCH" != "$BRANCH" ] && { \
    warn "منبع روی برنچ «$SRC_BRANCH» است نه «$BRANCH» — همان چیزی که الان هست اعمال می‌شود."; \
    warn "اگر لازم است:  git -C $SRC fetch origin && git -C $SRC checkout $BRANCH && git -C $SRC pull"; }
  [ -n "$(git -C "$SRC" status --porcelain 2>/dev/null)" ] && warn "در منبع تغییرات commit‌نشده هست (همان‌ها هم کپی می‌شوند)."
else
  git -C "$PROD" rev-parse --git-dir >/dev/null 2>&1 || \
    die "پروداکشن ریپوی گیت نیست؛ با --from <مسیر clone توسعه> اجرا کنید"
  echo "منبع: origin/$BRANCH (fetch در $PROD)"
  git -C "$PROD" fetch --quiet origin "$BRANCH" || die "fetch از origin ناموفق (دسترسی/کلید گیت را چک کنید)"
  SRC_HEAD=$(git -C "$PROD" rev-parse --short FETCH_HEAD) || die "FETCH_HEAD خوانده نشد"
  TMP=$(mktemp -d)
  git -C "$PROD" archive FETCH_HEAD | tar -x -C "$TMP" || die "استخراج برنچ ناموفق"
  SRC_DIR="$TMP"
  echo "منبع: origin/$BRANCH @ $SRC_HEAD"
fi

# ---------- ۲) فایل‌های runtime که تفاوت دارند ----------
candidates() {
  ( cd "$1" || exit 1
    for d in src tools deploy; do [ -d "$d" ] && find "$d" -type f; done
    for f in config.example.js start.sh stop.sh package.json package-lock.json; do
      [ -f "$f" ] && echo "$f"
    done ) | sort -u
}

LIST=""
while IFS= read -r f; do
  [ -z "$f" ] && continue
  if [ ! -f "$PROD/$f" ] || ! cmp -s "$SRC_DIR/$f" "$PROD/$f"; then
    LIST="$LIST$f"$'\n'
  fi
done < <(candidates "$SRC_DIR")
LIST=$(printf '%s' "$LIST" | sed '/^$/d')

if [ -z "$LIST" ]; then
  ok "هیچ فایلی تفاوت ندارد — پروداکشن از قبل همین نسخه است."
  exit 0
fi

echo
echo "فایل‌های تغییریافته:"
printf '%s\n' "$LIST" | sed 's/^/  - /'
COUNT=$(printf '%s\n' "$LIST" | wc -l)
echo "  ⇒ $COUNT فایل"
echo

if [ "$CHECK_ONLY" = "1" ]; then
  ok "حالت --check: هیچ فایلی نوشته نشد."
  printf '%s\n' "$LIST" | grep -qx 'package.json' && warn "package.json تغییر کرده — بعد از اعمال: npm ci --omit=dev"
  exit 0
fi

# ---------- ۳) پشتیبان ----------
mkdir -p "$BAK" || die "ساخت پوشهٔ پشتیبان ناموفق: $BAK"
while IFS= read -r f; do
  [ -z "$f" ] && continue
  if [ -f "$PROD/$f" ]; then
    mkdir -p "$BAK/$(dirname "$f")"
    cp -p "$PROD/$f" "$BAK/$f" || die "پشتیبان‌گیری ناموفق: $f"
  fi
done <<< "$LIST"
printf '%s\n' "$LIST" > "$BAK/FILES.txt"
echo "پشتیبان نسخهٔ قبلی: $BAK"
echo "  برگشت: bash $0 --restore $TS"

# ---------- ۴) اعمال ----------
while IFS= read -r f; do
  [ -z "$f" ] && continue
  mkdir -p "$PROD/$(dirname "$f")"
  if ! install -m "$(stat -c %a "$SRC_DIR/$f")" "$SRC_DIR/$f" "$PROD/$f"; then
    warn "نوشتن $f ناموفق — برگشت همهٔ فایل‌ها"
    while IFS= read -r r; do [ -n "$r" ] && [ -f "$BAK/$r" ] && cp -p "$BAK/$r" "$PROD/$r"; done <<< "$LIST"
    exit 1
  fi
  echo "  ← $f"
done <<< "$LIST"

# ---------- ۵) دروازهٔ سینتکس ----------
BAD=""
while IFS= read -r f; do
  [ -z "$f" ] && continue
  case "$f" in
    *.js) node --check "$PROD/$f" >/dev/null 2>&1 || BAD="$BAD$f " ;;
    *.sh) bash -n  "$PROD/$f" >/dev/null 2>&1 || BAD="$BAD$f " ;;
  esac
done <<< "$LIST"
if [ -n "$BAD" ]; then
  warn "خطای سینتکس در: $BAD — همهٔ فایل‌ها به نسخهٔ قبل برمی‌گردند"
  while IFS= read -r r; do
    [ -z "$r" ] && continue
    if [ -f "$BAK/$r" ]; then cp -p "$BAK/$r" "$PROD/$r"; else rm -f "$PROD/$r"; fi
  done <<< "$LIST"
  exit 1
fi
ok "سینتکس همهٔ فایل‌های نوشته‌شده سالم است"

# ---------- ۶) وضعیت config پروداکشن (فقط خواندن) ----------
if [ -f "$PROD/config.js" ]; then
  ( cd "$PROD" && node -e '
    try {
      const c = require("./config");
      const p = c.PANEL || {};
      const d = (v, x) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : x);
      console.log("  MODE = " + c.MODE + " | NETWORK = " + c.NETWORK);
      console.log("  پولینگ پنل: TON هر " + d(p.balanceRefreshSec, 60) + "s | جتون هر " +
        d(p.jettonRefreshSec, 300) + "s | NFT هر " + d(p.nftRefreshSec, 900) + "s");
      if (d(p.balanceRefreshSec, 60) < 30) {
        console.log("  ⚠ balanceRefreshSec کوچک است — برای درخواست کمتر PANEL.balanceRefreshSec=60 بگذارید");
      }
    } catch (e) { console.log("  ⚠ config.js خوانده نشد: " + e.message); }
  ' 2>/dev/null || echo "  ⚠ node در دسترس نیست")
else
  warn "config.js در پروداکشن نیست — فایل‌ها به‌روز شدند ولی برنامه بدون config بالا نمی‌آید"
fi

printf '%s\n' "$LIST" | grep -qx 'package.json' && warn "package.json عوض شده — اجرا کنید: cd $PROD && npm ci --omit=dev --no-audit --no-fund"

# ---------- ۷) ری‌استارت ----------
if [ "$DO_RESTART" = "1" ]; then
  cd "$PROD" || die "cd ناموفق"
  ./stop.sh || warn "stop.sh خطا داد (شاید چیزی اجرا نبود)"
  ./start.sh || die "start.sh ناموفق — لاگ: $PROD/logs/stdout.log"
  sleep 3
  node tools/status.js 2>/dev/null || echo "  (tools/status.js در دسترس نبود)"
  ok "پروداکشن با نسخهٔ جدید اجرا شد"
else
  ok "فایل‌ها اعمال شد. برای اجرا:  cd $PROD && ./stop.sh && ./start.sh"
fi
