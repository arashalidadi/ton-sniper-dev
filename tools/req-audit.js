#!/usr/bin/env node
/**
 * tools/req-audit.js — «حساب‌رس» درخواست‌های خروجی: هر درخواست HTTP(S) برنامه را
 * با URL، ساعت و شمارش به تفکیک مسیر ثبت می‌کند و هر ۵ ثانیه خلاصه چاپ می‌کند.
 *
 * چرا: برای پاسخ به «این ۴۰ درخواست هر چند ثانیه از کجا می‌آید؟» بدون حدس.
 * این فایل هیچ تغییری در رفتار برنامه نمی‌دهد؛ فقط `http.request`/`https.request`
 * را می‌پیچد و می‌شمارد (همان‌هایی که axios استفاده می‌کند).
 *
 * طرز استفاده (نکته: برنامهٔ اصلی نباید هم‌زمان اجرا باشد؛ دو نمونه = دو برابر درخواست):
 *   cd /home/duna/wallet/ton-sniper-prod
 *   ./stop.sh
 *   node tools/req-audit.js          # ۲ تا ۵ دقیقه بگذارید بماند
 *   #   Ctrl+C  → جدول نهایی
 *   ./start.sh
 *
 * خروجی‌ها:
 *   • کنسول: هر ۵ ثانیه، تعداد کل + نرخ + ۱۵ مسیر پرتکرار (آدرس‌ها با {addr} خلاصه شده‌اند)
 *   • فایل: logs/req-audit.jsonl (هر خط: {ts, key}) برای تحلیل دقیق بازه‌ها
 */
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const LOGDIR = path.join(ROOT, 'logs');
const FILE = path.join(LOGDIR, 'req-audit.jsonl');
try { fs.mkdirSync(LOGDIR, { recursive: true }); } catch (e) { }
try { fs.unlinkSync(FILE); } catch (e) { }

const stats = new Map();   // key -> count
const anchors = [];        // [{ts, key}] برای تحلیل موج‌ها
let total = 0;
const t0 = Date.now();

/** مسیر را نرمال می‌کند: آدرس‌ها (raw با : یا %3A و friendly) با {addr} جای‌گزین می‌شوند */
function norm(host, p) {
  let s = String(p || '/');
  const q = s.indexOf('?');
  if (q >= 0) s = s.slice(0, q);                     // query حذف (limit=1000 و…)
  s = s.replace(/\/0(%3A|:)[0-9a-fA-F]{64}/g, '/{addr}')   // raw: /0:hex و /0%3Ahex
    .replace(/[0-9a-fA-F]{64}/g, '{addr}')                  // bare hex
    .replace(/\/(EQ|UQ|kQ|0Q)[A-Za-z0-9_-]{46}/g, '/{addr}'); // friendly
  return (host ? host + ' ' : '') + s;
}

function patch(mod, scheme) {
  const orig = mod.request;
  mod.request = function (a, b, c) {
    const req = orig.apply(this, arguments);
    try {
      const opts = (typeof a === 'string') ? (global.URL ? new URL(a) : {}) : (a || {});
      const host = opts.hostname || opts.host || '';
      const p = opts.path || opts.pathname || '';
      const key = norm(host, p);
      stats.set(key, (stats.get(key) || 0) + 1);
      total++;
      anchors.push({ ts: Date.now(), key });
      if (anchors.length > 200000) anchors.splice(0, 50000);
      fs.appendFile(FILE, JSON.stringify({ ts: Date.now(), key }) + '\n', () => { });
    } catch (e) { /* شمارش هرگز برنامه را نمی‌شکند */ }
    return req;
  };
}
patch(https);
patch(http);

function report(final) {
  const el = Math.max(1, (Date.now() - t0) / 1000);
  const rows = [...stats.entries()].sort((x, y) => y[1] - x[1]);
  console.log('═'.repeat(78));
  console.log(`⏱  ${el.toFixed(0)}s | کل درخواست‌ها: ${total}  (${(total / el).toFixed(2)}/ثانیه)${final ? '  [پایان]' : ''}`);
  for (const [k, v] of rows.slice(0, 15)) {
    console.log(`  ${String(v).padStart(7)}  ${(v / el).toFixed(2).padStart(6)}/s  ${k}`);
  }
  // الگوی موج: چند درخواست در هر ثانیه
  const perSec = new Map();
  for (const a of anchors) {
    const s = Math.floor(a.ts / 1000);
    perSec.set(s, (perSec.get(s) || 0) + 1);
  }
  const secs = [...perSec.keys()].sort((x, y) => x - y).slice(-30);
  if (secs.length) {
    console.log('  ثانیه‌های اخیر (تعداد درخواست): ' + secs.map((s) => perSec.get(s)).join(' '));
  }
  console.log('═'.repeat(78));
}
const timer = setInterval(() => report(false), 5000);
process.on('SIGINT', () => { clearInterval(timer); report(true); console.log('فایل کامل: logs/req-audit.jsonl'); process.exit(0); });

console.log('[AUDIT] شروع — هر درخواست خروجی برنامه ثبت می‌شود (برنامه در همین پروسه اجرا می‌شود).');
require(path.join(ROOT, 'src', 'watchtower.js'));
