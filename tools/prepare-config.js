#!/usr/bin/env node
/**
 * tools/prepare-config.js — «config.js را قبل از هر require بساز»
 *
 * چرا لازم است: `config.js` عمداً در گیت نیست (سیدها و کلیدها). ولی هر پلتفرمی که از
 * گیت‌هاب دیپلوی می‌کند (Railway/Render/Fly/Docker/Vercel-مانند) فقط فایل‌های گیت را دارد؛
 * بدون این مرحله برنامه با `Cannot find module '../config'` می‌افتد — همان چیزی که اولین
 * دیپلوی Railway را شکست.
 *
 * ترتیب جست‌وجو:
 *   ۱) config.js همین‌جا موجود است → هیچ کاری نمی‌کند
 *   ۲) SNIPER_CONFIG_B64  → base64 (خام یا gzip) را می‌نویسد  ← روش پیشنهادی برای PaaS
 *   ۳) SNIPER_CONFIG_JSON → متن کامل فایل را می‌نویسد
 *   ۴) config.example.js  → کپی می‌کند و ولت‌های نمونه (سیدِ «…») را حذف می‌کند
 *      ⇒ برنامه با «صفر ولت» بالا می‌آید: پنل و /healthz کار می‌کنند، شلیک نه.
 *
 * استفاده:
 *   node tools/prepare-config.js            # آماده‌سازی (برای prestart/serve/Docker)
 *   node tools/prepare-config.js --check    # فقط بررسی (کد خروج ۱ اگر نبود)
 *   node tools/prepare-config.js --print-b64  # چاپ gzip+base64 فایل فعلی (برای env پلتفرم)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const TARGET = process.env.SNIPER_CONFIG_PATH || path.join(ROOT, 'config.js');
const EXAMPLE = path.join(ROOT, 'config.example.js');
const ARGS = new Set(process.argv.slice(2));

const log = (m) => console.log(`[config] ${m}`);

function b64decodeToText(raw) {
  let buf;
  try { buf = Buffer.from(String(raw).replace(/\s+/g, ''), 'base64'); } catch (e) { throw new Error('SNIPER_CONFIG_B64 معتبر نیست (base64)'); }
  if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf); // gzip
  const text = buf.toString('utf8');
  if (!text.includes('module.exports')) throw new Error('محتوای SNIPER_CONFIG_B64 شبیه config.js نیست');
  return text;
}

/** شمارش ولت‌ها + حذف ولت‌های نمونه (سید با «») از یک متن config */
function sanitize(text) {
  let wallets = 0;
  let placeholders = 0;
  const lines = text.split('\n');
  const out = [];
  for (const line of lines) {
    const isWalletEntry = /^\s*\{\s*id:\s*'W/.test(line);
    const isPlaceholder = line.includes('«') && /mnemonic\s*:/.test(line);
    if (isWalletEntry && isPlaceholder) { placeholders++; continue; } // حذف می‌شود
    if (isWalletEntry) wallets++;
    out.push(line);
  }
  return { text: out.join('\n'), wallets, placeholders };
}

function writeConfig(text, source) {
  const tmp = `${TARGET}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, TARGET);
  try { fs.chmodSync(TARGET, 0o600); } catch (e) { /* FAT */ }
  log(`config.js ساخته شد (${source})`);
}

function main() {
  // ── --print-b64: برای کپی‌کردن کانفیگ یک سرور به پلتفرم دیگر ──
  if (ARGS.has('--print-b64')) {
    if (!fs.existsSync(TARGET)) { console.error('✗ config.js نیست — اول از سروری که دارد کپی کن'); process.exit(1); }
    const gz = zlib.gzipSync(fs.readFileSync(TARGET), { level: 9 });
    process.stdout.write(gz.toString('base64'));
    return;
  }

  if (ARGS.has('--check')) {
    process.exit(fs.existsSync(TARGET) ? 0 : 1);
  }

  if (fs.existsSync(TARGET)) {
    log('config.js موجود است — دست نمی‌زنم');
    return;
  }

  // ۲) از env
  if (process.env.SNIPER_CONFIG_B64) {
    const text = b64decodeToText(process.env.SNIPER_CONFIG_B64);
    writeConfig(text, 'SNIPER_CONFIG_B64');
    return;
  }
  if (process.env.SNIPER_CONFIG_JSON) {
    const text = String(process.env.SNIPER_CONFIG_JSON);
    if (!text.includes('module.exports')) { console.error('✗ SNIPER_CONFIG_JSON شبیه config.js نیست'); process.exit(2); }
    writeConfig(text, 'SNIPER_CONFIG_JSON');
    return;
  }

  // ۴) از نمونه
  if (!fs.existsSync(EXAMPLE)) {
    console.error(`✗ نه config.js هست و نه config.example.js در ${ROOT}\n` +
      `  راه‌حل: روی سروری که کانفیگ دارد بزن  node tools/prepare-config.js --print-b64\n` +
      `  و خروجی را در متغیر محیطی SNIPER_CONFIG_B64 همین سرویس بگذار.`);
    process.exit(3);
  }
  const raw = fs.readFileSync(EXAMPLE, 'utf8');
  const s = sanitize(raw);
  writeConfig(s.text, 'config.example.js');
  if (s.placeholders > 0) log(`  ${s.placeholders} ولتِ نمونه (سیدِ «…») حذف شد تا برنامه با خطا نیفتد`);
  if (s.wallets === 0) {
    log('⚠ این سرور هنوز هیچ ولت واقعی ندارد: پنل و /healthz کار می‌کنند ولی شلیکی انجام نمی‌شود.');
    log('  برای انتقال کانفیگ واقعی:  node tools/prepare-config.js --print-b64  → متغیر SNIPER_CONFIG_B64');
  } else {
    log(`  ${s.wallets} ولت واقعی پیدا شد`);
  }
}

try { main(); } catch (e) { console.error('✗ prepare-config: ' + e.message); process.exit(2); }
