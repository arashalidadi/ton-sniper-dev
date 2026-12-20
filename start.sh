#!/usr/bin/env bash
# start.sh — نام قدیمی، رفتار جدید: همان `bash deploy/up.sh`
#  (نسخه‌های قدیمی pid را در logs/ نگه می‌داشتند و پنل را تنها می‌گذاشتند؛ این نسخه از
#   deploy/ctl.sh و runtime/pid استفاده می‌کند و پنلِ سرگردان را هم می‌بندد.)
set -uo pipefail
cd "$(dirname "$0")" || exit 1
exec bash deploy/up.sh up
