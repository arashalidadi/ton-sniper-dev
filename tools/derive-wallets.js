#!/usr/bin/env node
/**
 * tools/derive-wallets.js — آدرس هر ولت config را روی هر چهار نسخه چاپ می‌کند
 *
 *   node tools/derive-wallets.js                 # همهٔ ولت‌ها (۵۶ ولت)
 *   node tools/derive-wallets.js W38,W39,W56     # فقط این‌ها
 *   node tools/derive-wallets.js --words 12      # فقط ۱۲ کلمه‌ای‌ها
 *   NET=testnet node tools/derive-wallets.js W39 # آدرس تست‌نت
 *   node tools/derive-wallets.js --json          # خروجی JSON (برای اسکریپت)
 *
 * چرا: قبل از اجرای واقعی مطمئن شوی آدرس‌ها همان چیزی است که در کیف پول تلگرام/Tonkeeper می‌بینی.
 * هیچ درخواست شبکه‌ای لازم نیست (فقط ریاضیات کلید).
 */
'use strict';
const cfg = require('../config');
const { deriveAddresses } = require('../src/lib/boc');

const args = process.argv.slice(2);
const flag = (n) => args.includes('--' + n);
const val = (n) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : ''; };
const ids = (args.find((a) => /^W\d+(,W\d+)*$/i.test(a)) || '').split(',').filter(Boolean).map((s) => s.toUpperCase());
const words = Number(val('words')) || 0;
const out = {};

(async () => {
  const list = cfg.WALLETS
    .filter((w) => (!ids.length || ids.includes(w.id)) && (!words || w.mnemonic.trim().split(/\s+/).length === words));
  for (const w of list) {
    const r = await deriveAddresses({ mnemonic: w.mnemonic, net: cfg.NETWORK });
    out[w.id] = { words: w.mnemonic.trim().split(/\s+/).length, ...r.addresses };
  }
  if (flag('json')) { console.log(JSON.stringify(out, null, 2)); return; }
  console.log(`شبکه: ${cfg.NETWORK} | تعداد: ${list.length}`);
  console.log('| id | کلمات | v3R1 | v3R2 | v4R2 | v5R1 |');
  console.log('|---|---|---|---|---|---|');
  for (const [id, a] of Object.entries(out)) {
    console.log(`| ${id} | ${a.words} | ${a.v3R1.friendly} | ${a.v3R2.friendly} | ${a.v4R2.friendly} | ${a.v5R1.friendly} |`);
  }
})().catch((e) => { console.error('ERR', e.message || e); process.exit(1); });
