#!/usr/bin/env bash
# stop.sh — نام قدیمی، رفتار جدید: توقف کاملِ پنل + واتچ‌تاور با `bash deploy/ctl.sh stop`
#  (اگر پنلِ قدیمی/سرگردانی هنوز روی پورت باشد، همان‌جا بسته می‌شود.)
set -uo pipefail
cd "$(dirname "$0")" || exit 1
exec bash deploy/ctl.sh stop
