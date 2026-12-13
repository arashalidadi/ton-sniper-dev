#!/usr/bin/env node
/**
 * tools/key-audit.js — «سقف واقعی هر کلید» را اندازه می‌گیرد (نه حدس از config)
 *
 * چرا: عددهای caps در config حدس‌اند. اگر واقعی نباشد یا ۴۲۹ بخوریم یا بودجه هدر می‌رود.
 * روش: نرخ را پله‌پله بالا می‌برد (۱،۲،۴،۸،۱۲،۱۶،۲۰،۳۰ درخواست/ثانیه) و در هر پله ۳ ثانیه
 *       می‌فرستد؛ اولین پله‌ای که ۴۲۹/۴۰۳ بدهد = سقف آن کلید.
 *
 * چه می‌فرستد (هیچ BOC واقعی و هیچ TX ساخته نمی‌شود):
 *   • TONAPI   → POST /v2/blockchain/message با بدنهٔ {} ⇒ پاسخ ۴۰۰ «boc نامعتبر» است،
 *                ولی همین مسیر سقف نرخ را هم نشان می‌دهد (۴۲۹ = سقف).
 *   • Toncenter → jsonRPC getMasterchainInfo (فقط‌خواندنی).
 *
 * اجرا (روی سرور، نه سندباکس — شبکهٔ TON لازم است):
 *   node tools/key-audit.js                     # همهٔ کلیدها
 *   node tools/key-audit.js --keys T6,T4        # فقط این‌ها
 *   node tools/key-audit.js --tc C01,C02        # فقط Toncenter
 *   node tools/key-audit.js --net testnet
 *
 * ⚠ این ابزار باید فقط روی کلیدهای مخصوص «سنجش» اجرا شود؛ روی کلید عمومیِ پروداکشن
 *   ممکن است بقیهٔ نمونه‌ها موقتاً ۴۲۹ بگیرند.
 */
'use strict';

const https = require('https');
const cfg = require('../config');

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const NET = arg('net', cfg.NETWORK || 'mainnet');
const LEVELS = [1, 2, 4, 8, 12, 16, 20, 30];
const PER_LEVEL_MS = 3000;

const only = (arg('keys', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const onlyTc = (arg('tc', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const useta = onlyTc.length === 0;
const usetc = only.length === 0;

function request(opts, body) {
  return new Promise((resolve) => {
    const req = https.request(opts, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', () => resolve(0));
    req.setTimeout(8000, () => { try { req.destroy(); } catch (e) {} resolve(0); });
    if (body) req.write(body);
    req.end();
  });
}

function taReq(key) {
  const url = new URL(cfg.endpoints.tonapiSend);
  const body = '{}';
  return request({
    hostname: url.hostname, port: url.port || 443, path: url.pathname, method: 'POST',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    agent: new https.Agent({ keepAlive: true, maxSockets: 32 }),
  }, body);
}

function tcReq(key) {
  const url = new URL(cfg.endpoints.toncenterRPC);
  const body = JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'getMasterchainInfo', params: {} });
  return request({
    hostname: url.hostname, port: url.port || 443, path: url.pathname, method: 'POST',
    headers: { 'X-API-Key': key, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    agent: new https.Agent({ keepAlive: true, maxSockets: 32 }),
  }, body);
}

/** یک پله: rps درخواست در PER_LEVEL_MS می‌فرستد؛ خروجی {ok, limit, err} */
async function level(fn, key, rps) {
  const total = Math.max(1, Math.round((rps * PER_LEVEL_MS) / 1000));
  const gap = PER_LEVEL_MS / total;
  let ok = 0, limit = 0, err = 0;
  const jobs = [];
  for (let i = 0; i < total; i++) {
    jobs.push(new Promise((r) => setTimeout(r, i * gap)).then(() => fn(key)).then((code) => {
      if (code >= 200 && code < 300) ok++;
      else if (code === 429 || code === 403) limit++;
      else err++;      // 400 «boc نامعتبر» برای TONAPI طبیعی است ⇒ یعنی سقف نخورده
    }));
  }
  await Promise.all(jobs);
  return { ok, limit, err };
}

async function auditOne(label, fn, key, declared) {
  const rows = [];
  let capped = null;
  for (const rps of LEVELS) {
    const r = await level(fn, key, rps);
    rows.push(`    ${String(rps).padStart(3)}/s → پاسخ‌ها: ok=${r.ok} 429/403=${r.limit} سایر=${r.err}`);
    if (r.limit > 0) { capped = rps; break; }
    await new Promise((res) => setTimeout(res, 250));
  }
  console.log(`\n  ${label}  (caps اعلام‌شده: ${declared}/s)`);
  rows.forEach((x) => console.log(x));
  console.log(`    ⇒ سقف اندازه‌گیری‌شده: ${capped ? `زیر ${capped}/s` : `≥ ${LEVELS[LEVELS.length - 1]}/s`}`);
  return capped;
}

(async () => {
  console.log(`سنجش سقف کلیدها | شبکه: ${NET} | هر پله ${PER_LEVEL_MS / 1000}s`);
  const out = {};
  if (useta) {
    const keys = (cfg.TONAPI_KEYS || []).filter((k) => !only.length || only.includes(k.id))
      .filter((k) => (k.net || 'mainnet') === NET || k.net === 'both' || NET === 'mainnet');
    for (const k of keys) {
      const cap = (k.caps && k.caps[NET]) || 1;
      out[k.id] = await auditOne(`TONAPI ${k.id} (${(k.key || '').slice(0, 6)}…, net=${k.net || 'mainnet'})`, taReq, k.key, cap);
    }
  }
  if (usetc) {
    const keys = (cfg.TONCENTER_KEYS || []).filter((k) => !onlyTc.length || onlyTc.includes(k.id))
      .filter((k) => (k.net || 'mainnet') === NET || k.net === 'both' || NET === 'mainnet');
    for (const k of keys) {
      const cap = (k.caps && k.caps[NET]) || 1;
      out[k.id] = await auditOne(`Toncenter ${k.id} (${(k.key || '').slice(0, 6)}…, net=${k.net || 'mainnet'})`, tcReq, k.key, cap);
    }
  }
  console.log('\n═══ خلاصه (برای گذاشتن در caps) ═══');
  for (const [id, capped] of Object.entries(out)) {
    console.log(`  ${id}: ${capped ? `caps ≈ ${Math.max(1, capped - 1)}` : 'بالاتر از ۳۰'}`);
  }
  console.log('  نکته: عدد امن = یک پله کمتر از اولین ۴۲۹.');
})();
