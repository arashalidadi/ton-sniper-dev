#!/usr/bin/env node
/**
 * tools/preflight.js — «آیا این نصب درست تنظیم شده؟» در یک نگاه
 *
 *   node tools/preflight.js           # بررسی + گزارش (کد خروج ۱ اگر مانع جدی باشد)
 *   node tools/preflight.js --quiet   # فقط خطاهای مانع
 *
 * چه چیزی را چک می‌کند (بدون چاپ هیچ سید/کلیدی):
 *   • config.js: تعداد ولت (۲۴ و ۱۲ کلمه)، شناسه‌های تکراری، خزانه، شبکه، مقصد، کلیدها
 *   • .env: وجود، دسترسی ۶۰۰، و متغیرهای مؤثر (نمونه/شبکه/مقصد/پورت/بات/توکن پنل)
 *   • SNIPER_WALLETS: اگر ست باشد می‌گوید چند ولت از چند ولت اجرا می‌شود (منبع سردرگمی «۳۸ از ۵۶»)
 *   • پوشه/فایل‌های لازم و نسخهٔ node
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const QUIET = process.argv.includes('--quiet');
const fails = [];
const warns = [];
const ok = [];

function row(label, value) {
  if (QUIET) return;
  console.log(`  ${label.padEnd(24, ' ')} ${value}`);
}

console.log('══════ preflight ══════');
row('node', process.version);
row('پوشه', ROOT);

// ─────────── .env ───────────
const envPath = path.join(ROOT, '.env');
if (fs.existsSync(envPath)) {
  const st = fs.statSync(envPath);
  const mode = (st.mode & 0o777).toString(8);
  if (mode !== '600') warns.push(`.env دسترسی ${mode} دارد (بهتر است ۶۰۰: chmod 600 .env)`);
  const txt = fs.readFileSync(envPath, 'utf8');
  const get = (k) => {
    const m = txt.match(new RegExp(`^${k}=(.*)$`, 'm'));
    return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
  };
  row('.env', `هست (${mode})`);
  row('SNIPER_INSTANCE', get('SNIPER_INSTANCE') || '(خالی)');
  row('SNIPER_MODE', get('SNIPER_MODE') || '(از config)');
  row('SNIPER_DEST_MODE', get('SNIPER_DEST_MODE') || '(از config)');
  row('PANEL_PORT', get('PANEL_PORT') || process.env.PANEL_PORT || '(از config)');
  row('SNIPER_WALLETS', get('SNIPER_WALLETS') || '(همهٔ ولت‌ها)');
  const tg = get('TG_BOT_TOKEN') || process.env.TG_BOT_TOKEN || '';
  row('بات تلگرام', tg ? `تنظیم شده (${tg.split(':')[0]})` : '⚠ تنظیم نشده — اعلان/کنترل تلگرام ندارد');
  if (!tg) warns.push('TG_BOT_TOKEN خالی است ⇒ اعلان و دستورهای بات کار نمی‌کنند');
  if (!get('TG_CHAT_ID') && !process.env.TG_CHAT_ID) warns.push('TG_CHAT_ID خالی است ⇒ بات به کسی جواب نمی‌دهد');
  const pt = get('PANEL_TOKEN') || process.env.PANEL_TOKEN || '';
  row('PANEL_TOKEN', pt ? (pt.length >= 12 ? `تنظیم شده (${pt.length} کاراکتر)` : `کوتاه (${pt.length})`) : '(از config)');
  if (pt && pt.length < 12) warns.push('PANEL_TOKEN کوتاه است؛ حداقل ۱۶ کاراکتر بگذار');
  const ptw = /^change-?me/i.test(pt);
  if (ptw) warns.push('PANEL_TOKEN هنوز مقدار نمونه است — عوضش کن');
  if (!get('CTL_TOKEN') && !process.env.CTL_TOKEN) warns.push('CTL_TOKEN خالی ⇒ کنترل ناوگان (/api/ctl) کار نمی‌کند');
} else {
  warns.push('.env نیست ⇒ برنامه با پیش‌فرض‌های config بالا می‌آید (بات/توکن پنل تنظیم نیست)');
  row('.env', 'نیست');
}

// ─────────── config.js ───────────
const cfgPath = path.join(ROOT, 'config.js');
if (!fs.existsSync(cfgPath)) {
  fails.push('config.js نیست — این فایل سکرت است و در گیت نیست؛ از سرور/بکاپ کپی کن یا SNIPER_CONFIG_B64 بده');
  report();
}
let cfg;
try {
  cfg = require(cfgPath);
} catch (e) {
  fails.push(`config.js خطا می‌دهد: ${e.message}`);
  report();
}

const W = cfg.WALLETS || [];
const ids = W.map((w) => w.id);
const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
row('شبکه', cfg.NETWORK || '(نامعلوم)');
row('ولت‌ها', `${W.length} (۲۴کلمه: ${W.filter((w) => w.words === 24).length} · ۱۲کلمه: ${W.filter((w) => w.words === 12).length})`);
if (!W.length) fails.push('در config هیچ ولتی تعریف نشده (WALLETS خالی است)');
if (dup.length) fails.push(`شناسهٔ تکراری در ولت‌ها: ${[...new Set(dup)].join(', ')}`);

//  تقسیم بین سرورها
const shard = String(process.env.SNIPER_WALLETS || '').split(',').map((s) => s.trim()).filter(Boolean);
if (shard.length) {
  const hit = W.filter((w) => shard.includes(w.id)).length;
  row('اجرای واقعی', `${hit} از ${W.length} ولت (SNIPER_WALLETS)`);
  const missing = shard.filter((s) => !ids.includes(s));
  if (missing.length) warns.push(`SNIPER_WALLETS شامل شناسه‌های ناشناخته است: ${missing.join(', ')}`);
  if (hit === 0) fails.push('SNIPER_WALLETS هیچ ولت موجودی را انتخاب نکرده ⇒ برنامه بی‌کار می‌ماند');
  if (hit < W.length) warns.push(`SNIPER_WALLETS فعال است ⇒ فقط ${hit} ولت از ${W.length} ولت اجرا می‌شوند (اگر «۳۸ از ۵۶» می‌بینی علتش همین است؛ برای همه: خط را از .env پاک کن)`);
}

//  خزانه و مقصد
const T = cfg.TREASURY || {};
if (!/^-?\d+:[0-9a-fA-F]{64}$/.test(T.raw || '')) fails.push('TREASURY.raw معتبر نیست');
row('خزانه', (T.raw || '(ندارد)').slice(0, 14) + '…');
const D = cfg.DEST || {};
row('مقصد برداشت', D.mode === 'pool' ? `pool (${(D.pool || []).length} آدرس)` : 'single ⇒ خزانه');
if (D.mode === 'pool' && !(D.pool || []).length) fails.push('DEST.mode=pool است ولی DEST.pool خالی است');

//  کلیدها
row('کلیدها', `TONAPI: ${(cfg.TONAPI_KEYS || []).length} · Toncenter: ${(cfg.TONCENTER_KEYS || []).length}`);
if (!(cfg.TONCENTER_KEYS || []).length) fails.push('هیچ کلید Toncenter نیست ⇒ خواندن/ارسال کار نمی‌کند');

//  نسخه‌ها
const vers = cfg.ALL_VERSIONS || [];
row('نسخه‌ها', vers.join(', '));
const covered = vers.filter((v) => W.some((w) => (w.listen || cfg.ALL_VERSIONS || []).includes(v)));
if (covered.length < vers.length) warns.push(`این نسخه‌ها در هیچ ولتی گوش داده نمی‌شوند: ${vers.filter((v) => !covered.includes(v)).join(', ')}`);

report();

function report() {
  if (!QUIET) console.log('');
  for (const w of warns) console.log(`  ⚠ ${w}`);
  for (const f of fails) console.log(`  ✗ ${f}`);
  if (fails.length) {
    console.log(`\n✗ preflight: ${fails.length} مانع — برنامه بالا می‌آید ولی درست کار نمی‌کند.`);
    process.exit(1);
  }
  if (!QUIET) console.log(`\n✓ preflight: همه‌چیز برای اجرا آماده است${warns.length ? ` (${warns.length} هشدار)` : ''}.`);
  process.exit(0);
}
