/**
 * lib/version.js — «چه کدی روی سرور اجرا می‌شود؟»
 *
 * چرا لازم است: یک‌بار کانتینر با کد قدیمی بالا آمده بود و از بیرون معلوم نبود
 * (لاگ نشان می‌داد ۷۴ استخر در حالی که config روی ۱۱۱ بود). حالا هر جا وضعیت
 * چاپ/نوشته می‌شود، همین شناسه هم هست؛ کافی است با آخرین commit مقایسه شود.
 *
 * Railway متغیر RAILWAY_GIT_COMMIT_SHA را خودش ست می‌کند. اگر نبود، GIT_COMMIT.
 */
'use strict';

const raw = process.env.RAILWAY_GIT_COMMIT_SHA || process.env.GIT_COMMIT || process.env.SOURCE_COMMIT || '';
const GIT_SHA = raw ? String(raw).slice(0, 7) : 'local';
const BUILT_AT = process.env.BUILT_AT || '';

module.exports = { GIT_SHA, BUILT_AT };
