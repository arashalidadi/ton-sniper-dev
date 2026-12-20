#!/usr/bin/env node
/**
 * tools/upgrade-config.js — ارتقای config.js قدیمی به شکلِ سازگار با کدِ امروز
 *
 * چرا لازم است؟
 *   کانفیگ‌های قدیمی (نمونه: نسخه‌ای که فقط ۳۸ ولت داشت) این سه چیز را ندارند:
 *     ۱) خواندنِ فایل `.env`  → همهٔ متغیرهای محیطی نادیده می‌مانند
 *     ۲) PANEL از env        → PORT/PANEL_TOKEN هر نمونه قابل تغییر نیست
 *     ۳) LISTEN              → سقفِ account در هر subscribe ممپول (پیش‌فرض کد ۶۰)
 *
 * این ابزار فقط همین سه چیز را «اضافه» می‌کند. هیچ ولت، سید، کلید، خزانه یا مقصدی
 * دست نمی‌خورد. اگر فایل از قبل ارتقا یافته باشد، کاری نمی‌کند (idempotent).
 *
 * استفاده:
 *   node tools/upgrade-config.js                     # config.js → config.js (بکاپ می‌سازد)
 *   node tools/upgrade-config.js --dry               # فقط نشان بده چه می‌کند
 *   node tools/upgrade-config.js old.js new.js       # ورودی/خروجی دلخواه
 */

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2).filter((a) => a !== '--dry');
const dry = process.argv.includes('--dry');
const src = path.resolve(args[0] || 'config.js');
const dst = path.resolve(args[1] || args[0] || 'config.js');

if (!fs.existsSync(src)) {
  console.error(`✗ فایل پیدا نشد: ${src}`);
  process.exit(1);
}

let s = fs.readFileSync(src, 'utf8');
const before = s;
const done = [];

// ─────────── ۱) خواندن .env ───────────
if (!s.includes('loadDotEnv')) {
  const loader =
    `const path = require('path');\n` +
    `const { loadDotEnv } = require('./src/lib/env');\n` +
    `loadDotEnv(path.join(__dirname, '.env'));\n`;
  // بعد از آخرین require سرآغاز فایل (یا بعد از 'use strict') می‌گذاریم
  const head = s.slice(0, 2000);
  const lastReq = [...head.matchAll(/^.*require\([^\n]*\);[^\n]*\n/gm)].pop();
  if (lastReq) {
    const at = lastReq.index + lastReq[0].length;
    s = s.slice(0, at) + loader + s.slice(at);
  } else {
    s = loader + s;
  }
  done.push('.env خوانده می‌شود (loadDotEnv)');
}

// ─────────── ۲) PANEL از env ───────────
const panelRe = /const PANEL = \{[^}]*\}\s*;/;
const m = s.match(panelRe);
if (m && !m[0].includes('process.env.PANEL_PORT')) {
  const oldToken = (m[0].match(/token:\s*['"]([^'"]*)['"]/) || [])[1] || '';
  const oldPort = (m[0].match(/port:\s*(\d+)/) || [])[1] || '8899';
  // بدنهٔ شیء را می‌گیریم و فقط host/port/token را با نسخهٔ env عوض می‌کنیم؛
  // بقیهٔ فیلدها (balanceRefreshSec، balanceSlices، balanceKeys، sendKeys…) دست‌نخورده می‌مانند.
  const body = m[0].replace(/^const PANEL = \{/, '').replace(/\}\s*;\s*$/, '');
  // تقسیم بر کاماهای سطح-بالا (داخل [] و {} و () را نمی‌شکنیم)
  const parts = [];
  let depth = 0, cur = '';
  for (const ch of body) {
    if (ch === '[' || ch === '{' || ch === '(') depth++;
    else if (ch === ']' || ch === '}' || ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
  }
  parts.push(cur);
  const fields = parts
    .map((f) => f.trim())
    .filter((f) => f && !/^(host|port|token)\s*:/.test(f));
  const rest = fields.map((f) => `  ${f},\n`).join('');
  const neu =
    `const PANEL = {\n` +
    `  host: process.env.PANEL_HOST || '0.0.0.0',\n` +
    `  port: Number(process.env.PANEL_PORT || process.env.PORT || ${oldPort}),\n` +
    `  token: process.env.PANEL_TOKEN || '${oldToken}',\n` +
    `  ctlToken: process.env.CTL_TOKEN || '',\n` +
    `${rest}};\n`;
  s = s.replace(panelRe, neu);
  done.push('PANEL از env (PORT/PANEL_TOKEN/CTL_TOKEN)');
}

// ─────────── ۳) LISTEN ───────────
if (!/const LISTEN\s*=/.test(s)) {
  const block =
    `// ─────────── سقفِ هر اتصال وب‌سوکت (subscribe بخش‌بندی‌شده) ───────────\n` +
    `const LISTEN = {\n` +
    `  taMaxAccounts: Number(process.env.SNIPER_TA_MAX_ACCOUNTS || 60), // TONAPI mempool\n` +
    `  tcMaxAddrs: 100,                                                // Toncenter streaming\n` +
    `};\n\n`;
  const anchor = /^const PANEL = /m;
  if (anchor.test(s)) s = s.replace(anchor, block + 'const PANEL = ');
  else s = s.replace(/^module\.exports/m, block + 'module.exports');
  done.push('LISTEN (سقف ۶۰/۱۰۰ + override با SNIPER_TA_MAX_ACCOUNTS)');
}

// ─────────── ۴) LISTEN به module.exports ───────────
if (/const LISTEN\s*=/.test(s) && /module\.exports\s*=\s*\{/.test(s) && !/module\.exports\s*=\s*\{[^}]*\bLISTEN\b/s.test(s)) {
  s = s.replace(/module\.exports\s*=\s*\{/, (mm) => `${mm}\n  LISTEN,`);
  done.push('LISTEN صادر شد (module.exports)');
}

if (!done.length) {
  console.log('✓ کانفیگ از قبل به‌روز است؛ چیزی تغییر نکرد.');
  process.exit(0);
}

console.log('تغییرات:');
for (const d of done) console.log('  + ' + d);

if (dry) {
  console.log('\n(--dry) چیزی نوشته نشد.');
  process.exit(0);
}

// بکاپ قبل از نوشتن (اگر ورودی و خروجی یکی است)
if (src === dst) {
  const bak = `${src}.bak-${Date.now()}`;
  fs.copyFileSync(src, bak);
  console.log(`  بکاپ: ${path.basename(bak)}`);
}

fs.writeFileSync(dst, s, { mode: 0o600 });

// به‌روزرسانی جزئی: مطمئن شو فایل با node لود می‌شود
try {
  delete require.cache[require.resolve(dst)];
  const cfg = require(dst);
  console.log(
    `✓ نوشته شد: ${path.basename(dst)} — ولت‌ها: ${cfg.WALLETS.length} · مقصد: ${cfg.DEST.mode} · ` +
      `LISTEN: ${JSON.stringify(cfg.LISTEN)} · پنل: ${cfg.PANEL.port}`
  );
} catch (e) {
  console.error(`✗ فایل نوشته شد ولی لود نشد: ${e.message}`);
  console.error('  بکاپ را برگردان: cp config.js.bak-* config.js');
  process.exit(1);
}
