#!/usr/bin/env node
/**
 * rivals/rival1.js — «ربات حریف ۱» (ابزار تست کارایی — هیچ دخالتی در برنامهٔ اصلی ندارد)
 *
 * این فایل فقط config پروژه را **می‌خواند** (کلیدها + مقصد single + سید ولت) و خودش مستقل
 * کار می‌کند. هیچ خطی از برنامهٔ اصلی تغییر نمی‌کند و هیچ چیزی به آن وصل نمی‌شود.
 *
 * کارش: روی یک ولت/نسخهٔ انتخاب‌شده، BOCهای برداشت با **کامنت‌های متفاوت** می‌سازد و
 * مداوم ارسال می‌کند — تا ببینیم برنامهٔ اصلی (استخر BOC + استریم + شلیک سایه) چقدر
 * سریع‌تر برنده می‌شود، یا نسخهٔ کند/ساده چطور می‌بازد.
 *
 * ─────────────────────────────── نمونه‌ها ───────────────────────────────
 * ۱) مداوم، ۱۰ درخواست در ثانیه، همهٔ کلیدهای Toncenter، روی تست‌نت:
 *    node rivals/rival1.js --wallet W38 --version v4R2 --net testnet --rate 10
 *
 * ۲) بستهٔ ۱۰تایی هر ثانیه، هم Toncenter هم TONAPI، با sendMode غیر ۱۶۲:
 *    node rivals/rival1.js --wallet W38 --version v4R2 --batch 10 --every 1000 \
 *         --provider both --sendmode 128
 *
 * ۳) حالت «گوش‌دادن»: اول گوش می‌دهد، به محض دیدن واریز ۱۰ BOC موازی می‌فرستد:
 *    node rivals/rival1.js --wallet W38 --version v4R2 --mode listen --burst 10 --poll-ms 400
 *
 * ۴) روی مین‌نت (باید --yes بدهی):
 *    node rivals/rival1.js --wallet W38 --version v4R2 --net mainnet --rate 5 --yes
 *
 * ─────────────────────────────── گزینه‌ها ───────────────────────────────
 *  --wallet W38            شناسهٔ ولت در config.js (سید از همان‌جا خوانده می‌شود)
 *  --version v4R2          v3R1 | v3R2 | v4R2 | v5R1 (پیش‌فرض v4R2)
 *  --net testnet|mainnet   (پیش‌فرض: از MODE در config)
 *  --mode spam|listen      spam = ارسال مداوم (پیش‌فرض) · listen = گوش‌دادن و شلیک
 *  --provider toncenter|tonapi|both   (پیش‌فرض toncenter)
 *  --keys C01,C02          محدودکردن کلیدهای Toncenter (خالی = همه)
 *  --ta-keys T1,T2         محدودکردن کلیدهای TONAPI (خالی = همه)
 *  --rate 10               ارسال در ثانیه (حالت تکی)
 *  --batch 10 --every 1000 بستهٔ موازی: هر «every» میلی‌ثانیه، «batch» ارسال هم‌زمان
 *  --burst 10              تعداد ارسال در هر واریز (حالت listen)
 *  --poll-ms 400           فاصلهٔ پایش آدرس در حالت listen
 *  --sendmode 162          162 (کل موجودی + نابودی حساب + نادیده‌گرفتن خطا) یا 160/128
 *  --comment-prefix RIV1   پیشوند کامنت BOCها (برای تشخیص «این یکی حریف بود»)
 *  --dest 0:abc…           مقصد (پیش‌فرض: DEST.single از config)
 *  --seqno-ms 1000         هر چند میلی‌ثانیه seqno از Toncenter تازه شود
 *  --duration 0            بعد از چند ثانیه بایست (۰ = بی‌پایان)
 *  --max 0                 سقف کل ارسال (۰ = بی‌پایان)
 *  --yes                   تأیید اجرا روی مین‌نت (اجباری)
 *  --quiet                 بدون لاگ هر ارسال (فقط خلاصهٔ ثانیه‌ای)
 */
'use strict';

const axios = require('axios');
const https = require('https');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const cfg = require(path.join(ROOT, 'config'));
const { deriveAddresses, createBuilder } = require(path.join(ROOT, 'src/lib/boc'));

// ────────────────────────────── خواندن آرگومان‌ها ──────────────────────────────
function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return (v === undefined || v.startsWith('--')) ? true : v;
}
const hasFlag = (name) => process.argv.includes('--' + name);

const WALLET_ID = String(arg('wallet', 'W38')).toUpperCase();
const VERSION = String(arg('version', 'v4R2'));
const NET = String(arg('net', cfg.NETWORK || 'testnet')).toLowerCase();
const MODE = String(arg('mode', 'spam')).toLowerCase();          // spam | listen
const PROVIDER = String(arg('provider', 'toncenter')).toLowerCase(); // toncenter | tonapi | both
const SEND_MODE = Number(arg('sendmode', 162));
const COMMENT_PREFIX = String(arg('comment-prefix', 'RIV1'));
const RATE = Math.max(1, Number(arg('rate', 10)) || 10);
const BATCH = Math.max(1, Number(arg('batch', 0)) || 0);         // >1 ⇒ حالت بسته‌ای
const EVERY = Math.max(50, Number(arg('every', 1000)) || 1000);
const BURST = Math.max(1, Number(arg('burst', 10)) || 10);
const POLL_MS = Math.max(100, Number(arg('poll-ms', 400)) || 400);
const SEQNO_MS = Math.max(200, Number(arg('seqno-ms', 1000)) || 1000);
const DURATION = Math.max(0, Number(arg('duration', 0)) || 0);
const MAX_SEND = Math.max(0, Number(arg('max', 0)) || 0);
const YES = hasFlag('yes');
const QUIET = hasFlag('quiet');
const FORCE_DEST = arg('dest', null);

const die = (m) => { console.error('[RIVAL] ✗ ' + m); process.exit(2); };
const nowMs = () => Date.now();

// ────────────────────────────── ولت و آدرس ──────────────────────────────
const wallet = (cfg.WALLETS || []).find((w) => String(w.id).toUpperCase() === WALLET_ID);
if (!wallet) die(`ولت ${WALLET_ID} در config نیست (موجود: ${(cfg.WALLETS || []).map((w) => w.id).join(',')})`);
if (!['v3R1', 'v3R2', 'v4R2', 'v5R1'].includes(VERSION)) die(`نسخهٔ ${VERSION} پشتیبانی نمی‌شود`);

// ────────────────────────────── کلیدها (از همان config برنامه) ──────────────────────────────
const onlyIds = (s) => String(s || '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
const tcIds = onlyIds(arg('keys', ''));
const taIds = onlyIds(arg('ta-keys', ''));

const tcKeys = (cfg.TONCENTER_KEYS || [])
  .filter((k) => k && k.key && (k.net === 'both' || k.net === NET))
  .filter((k) => !tcIds.length || tcIds.includes(String(k.id).toUpperCase()))
  .map((k) => ({ id: k.id, key: k.key, cap: (k.caps && (k.caps[NET] != null ? k.caps[NET] : k.caps.mainnet)) || 1 }));
const taKeys = (cfg.TONAPI_KEYS || [])
  .filter((k) => k && k.key)
  .filter((k) => !k.caps || k.caps[NET])
  .filter((k) => !taIds.length || taIds.includes(String(k.id).toUpperCase()))
  .map((k) => ({ id: k.id, key: k.key, cap: (k.caps && k.caps[NET]) || 1 }));

const useTC = (PROVIDER === 'toncenter' || PROVIDER === 'both') && tcKeys.length;
const useTA = (PROVIDER === 'tonapi' || PROVIDER === 'both') && taKeys.length;
if (!useTC && !useTA) die(`هیچ کلیدی برای provider=${PROVIDER} روی ${NET} نیست`);

// ────────────────────────────── مقصد و endpoints ──────────────────────────────
const DEST = FORCE_DEST || (cfg.DEST && (cfg.DEST.single || (cfg.DEST.pool && cfg.DEST.pool[0])));
if (!DEST || !String(DEST).includes(':')) die('مقصد (DEST) پیدا نشد — با --dest یک آدرس RAW بده');
const ep = (cfg.ENDPOINTS && cfg.ENDPOINTS[NET]) || cfg.endpoints;

// ────────────────────────────── زیرساخت شبکه ──────────────────────────────
const agent = new https.Agent({ keepAlive: true, maxSockets: Math.max(8, BATCH * 2) });
const post = async (url, body, headers) => axios.post(url, body, {
  headers: { 'content-type': 'application/json', ...headers },
  httpsAgent: agent, timeout: 8000, validateStatus: () => true,
});

let seqno = 0;
let seqnoAt = 0;
let tcIdx = 0;
let taIdx = 0;
const pick = (arr, which) => {
  if (!arr.length) return null;
  const i = (which === 'ta' ? taIdx++ : tcIdx++) % arr.length;
  return arr[i];
};

/** seqno همان آدرس — فقط از Toncenter (اکانت ناموجود/نابود ⇒ ۰) */
async function readSeqno(raw) {
  const k = pick(tcKeys, 'tc');
  if (!k) return null;
  try {
    const r = await post(ep.toncenterRPC, {
      id: 1, jsonrpc: '2.0', method: 'runGetMethod',
      params: { address: raw, method: 'seqno', stack: [] },
    }, { 'X-API-Key': k.key });
    if (r.status >= 300 || (r.data && r.data.error)) return null;
    const res = r.data && r.data.result;
    if (!res || !res.stack || !res.stack.length) return 0;
    if (res.exit_code !== 0) return 0;                 // uninit/نابود ⇒ seqno=0 (نه عدد آشغال)
    const cell = res.stack[0] && res.stack[0][1];
    if (cell === undefined || cell === null) return 0;
    const hex = typeof cell === 'string' ? cell : (cell.bytes || '');
    const v = parseInt(hex, 16);
    return Number.isFinite(v) ? v : 0;
  } catch (e) { return null; }
}

/** موجودی آدرس (برای حالت listen) */
async function readBalance(raw) {
  const k = pick(tcKeys, 'tc');
  if (!k) return null;
  try {
    const r = await post(ep.toncenterRPC, {
      id: 1, jsonrpc: '2.0', method: 'getAddressInformation', params: { address: raw },
    }, { 'X-API-Key': k.key });
    if (r.status >= 300 || (r.data && r.data.error)) return null;
    const b = (r.data.result && r.data.result.balance) || '0x0';
    return typeof b === 'string' ? Number(BigInt(b)) : Number(b || 0);
  } catch (e) { return null; }
}

// ────────────────────────────── شمارنده‌ها ──────────────────────────────
const st = { sent: 0, ok: 0, state: 0, rl: 0, err: 0, built: 0 };
let seq = 0;
let firstOkAt = 0;
const t0 = nowMs();

/** ساخت و ارسال یک BOC تازه (کامنت یکتا ⇒ هش یکتا) */
async function fireOne(builder, raw) {
  const comment = `${COMMENT_PREFIX}-${Date.now().toString(36)}-${seq++}`;
  let item;
  try {
    item = await builder.build({ destRaw: String(DEST), comment }, seqno);
    st.built++;
  } catch (e) {
    st.err++;
    return;
  }
  //  provider: تصادفی بین انتخاب‌شده‌ها (پخش بار مثل یک رقیب واقعی)
  const wantTa = useTA && (!useTC || Math.random() < 0.5);
  const k = wantTa ? pick(taKeys, 'ta') : pick(tcKeys, 'tc');
  if (!k) { st.err++; return; }
  const isTA = wantTa;
  const url = isTA ? ep.tonapiSend : ep.toncenterRPC;
  const body = isTA ? { boc: item.boc } : { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc: item.boc } };
  const headers = isTA ? { authorization: 'Bearer ' + k.key } : { 'X-API-Key': k.key };
  st.sent++;
  const t = nowMs();
  try {
    const r = await post(url, body, headers);
    const ms = nowMs() - t;
    const kind = (r.status >= 200 && r.status < 300) ? 'ok'
      : (r.status === 429 || r.status === 403) ? 'rl'
      : (r.status === 406 || r.status === 500) ? 'state' : 'err';
    st[kind]++;
    if (kind === 'ok') {
      if (!firstOkAt) firstOkAt = nowMs() - t0;
      seqno += 1;          // پیام ما پذیرفته شد ⇒ seqno جلو رفت (بقیه با seqno تازه)
      seqnoAt = 0;         // دفعهٔ بعد از زنجیره تازه می‌شود
    }
    if (!QUIET) {
      const errTxt = kind === 'ok' ? '' : ' ' + JSON.stringify(r.data || '').slice(0, 90);
      console.log(`[RIVAL] ${isTA ? 'TA' : 'TC'}/${k.id} ${r.status} ${kind} ${ms}ms seqno=${item.seqno} ${comment}${errTxt}`);
    }
  } catch (e) {
    st.err++;
    if (!QUIET) console.log(`[RIVAL] ${isTA ? 'TA' : 'TC'}/${k.id} err ${String(e.code || e.message).slice(0, 60)}`);
  }
}

/** خلاصهٔ ثانیه‌ای */
function statsLine() {
  const s = Math.round((nowMs() - t0) / 1000);
  console.log(`[RIVAL] ${NET} ${WALLET_ID}/${VERSION} | ${MODE}${BATCH > 1 ? ` ${BATCH}×/${EVERY}ms` : ` ${RATE}/s`} | `
    + `s=${s}s sent=${st.sent} ok=${st.ok} state=${st.state} 429=${st.rl} err=${st.err} | seqno=${seqno}`
    + `${firstOkAt ? ` | اولین ok در ${firstOkAt}ms` : ''}`);
}

(async () => {
  const derived = await deriveAddresses({ mnemonic: wallet.mnemonic, net: NET });
  const addr = derived.addresses[VERSION];
  if (!addr) die(`آدرس ${VERSION} برای ${WALLET_ID} ساخته نشد`);

  const builder = await createBuilder({
    mnemonic: wallet.mnemonic, version: VERSION, net: NET,
    sendMode: SEND_MODE,
  });

  console.log('═══════════════ ربات حریف ۱ ═══════════════');
  console.log(`  ولت/نسخه       ${WALLET_ID} / ${VERSION}`);
  console.log(`  آدرس (هدف)     ${addr.friendly}`);
  console.log(`  شبکه           ${NET}`);
  console.log(`  مقصد           ${DEST}`);
  console.log(`  provider       ${PROVIDER}  | Toncenter=${tcKeys.length} کلید  TONAPI=${taKeys.length} کلید`);
  console.log(`  حالت           ${MODE === 'listen' ? `listen (پایش هر ${POLL_MS}ms، ${BURST} ارسال در هر واریز)` : (BATCH > 1 ? `بسته‌ای ${BATCH} هر ${EVERY}ms` : `${RATE} در ثانیه`)}`);
  console.log(`  sendMode       ${SEND_MODE}${SEND_MODE === 162 ? '  (کل موجودی + نابودکردن حساب + نادیده‌گرفتن خطا)' : ''}`);
  console.log(`  کامنت‌ها       ${COMMENT_PREFIX}-…  (پیشوند مخصوص حریف)`);
  console.log(`  تنظیمات کلی   seqno هر ${SEQNO_MS}ms${DURATION ? ` · توقف بعد از ${DURATION}s` : ''}${MAX_SEND ? ` · سقف ${MAX_SEND} ارسال` : ''}`);
  console.log('  توجه: این ابزار مستقل است و هیچ بخشی از برنامهٔ اصلی را تغییر نمی‌دهد.');
  console.log('════════════════════════════════════════════');

  if (NET === 'mainnet' && !YES) die('اجرا روی مین‌نت است — برای تأیید --yes اضافه کن');

  // اولین خواندن seqno (اگر نامعلوم بود، ۰ می‌ماند که برای ولت بدون برداشت درست است)
  const s0 = await readSeqno(addr.raw);
  if (s0 !== null) { seqno = s0; seqnoAt = nowMs(); }
  console.log(`[RIVAL] seqno شروع = ${seqno}${s0 === null ? ' (نامعلوم — ۰ فرض شد)' : ''}`);

  const stopAt = DURATION ? nowMs() + DURATION * 1000 : 0;
  const shouldStop = () => (stopAt && nowMs() >= stopAt) || (MAX_SEND && st.sent >= MAX_SEND);

  // ── تازه‌سازی دوره‌ای seqno (مستقل از ارسال) ──
  const seqTimer = setInterval(async () => {
    if (seqnoAt && nowMs() - seqnoAt < SEQNO_MS) return;
    const s = await readSeqno(addr.raw);
    if (s !== null) { seqno = s; seqnoAt = nowMs(); }
  }, Math.min(SEQNO_MS, 1000));
  if (seqTimer.unref) seqTimer.unref();

  const statTimer = setInterval(() => { statsLine(); if (shouldStop()) stop(); }, 1000);

  function stop() {
    clearInterval(statTimer); clearInterval(seqTimer);
    if (tick) clearInterval(tick);
    if (listenTimer) clearInterval(listenTimer);
    statsLine();
    console.log('[RIVAL] توقف.');
    try { agent.destroy(); } catch (e) {}
    process.exit(0);
  }

  let tick = null;
  let listenTimer = null;

  if (MODE === 'listen') {
    // ── حالت گوش‌دادن: موجودی/seqno آدرس را پایش می‌کند؛ به‌محض واریز، BURST ارسال موازی ──
    let lastBal = await readBalance(addr.raw);
    console.log(`[RIVAL] پایش شروع شد (موجودی فعلی: ${lastBal === null ? 'نامعلوم' : (lastBal / 1e9).toFixed(4) + ' TON'}) — منتظر واریز…`);
    listenTimer = setInterval(async () => {
      if (shouldStop()) return stop();
      const bal = await readBalance(addr.raw);
      if (bal === null) return;
      if (lastBal !== null && bal - lastBal > 0.001e9) {
        const tDetect = nowMs();
        const s = await readSeqno(addr.raw);
        if (s !== null) { seqno = s; seqnoAt = nowMs(); }
        console.log(`[RIVAL] 💰 واریز دیده شد (+${((bal - lastBal) / 1e9).toFixed(4)} TON) — ${BURST} ارسال موازی، seqno=${seqno}`);
        for (let i = 0; i < BURST; i++) fireOne(builder, addr.raw);
        console.log(`[RIVAL] زمان تا شروع شلیک: ${nowMs() - tDetect}ms`);
      }
      lastBal = bal;
    }, POLL_MS);
  } else if (BATCH > 1) {
    // ── بسته‌ای: هر EVERY میلی‌ثانیه، BATCH ارسال هم‌زمان ──
    tick = setInterval(() => {
      if (shouldStop()) return stop();
      for (let i = 0; i < BATCH; i++) fireOne(builder, addr.raw);
    }, EVERY);
  } else {
    // ── تکی و مداوم: RATE ارسال در ثانیه ──
    tick = setInterval(() => {
      if (shouldStop()) return stop();
      fireOne(builder, addr.raw);
    }, Math.max(1, Math.round(1000 / RATE)));
  }

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
})().catch((e) => { console.error('[RIVAL] ✗', e && (e.stack || e.message)); process.exit(1); });
