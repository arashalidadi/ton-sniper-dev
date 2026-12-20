#!/usr/bin/env node
/**
 * tools/stream.js — «جریان پیوستهٔ BOC» به یک آدرس دلخواه (ابزار تست/بار، نه مسیر داغ)
 *
 * چه کاری می‌کند؟
 *   • برای یک (ولت × نسخه) که خودت انتخاب می‌کنی، BOC می‌سازد — با همان سیاست برنامه:
 *     چرخش مقصدها (DEST) × کامنت‌های انسانی × فاصلهٔ نامرئی (CommentSource)
 *   • هر ثانیه دقیقاً `--rate` درخواست (پیش‌فرض ۱۰۰) پخش می‌کند؛ ضرب‌آهنگ یکنواخت
 *     (۱۰ms فاصله در ۱۰۰/s) از راه همان فرماندار/بودجهٔ کلیدهای برنامه ⇒ بدون 429.
 *   • دو حالت:
 *       chain (پیش‌فرض) → هر BOC با seqno بعدی ساخته می‌شود، پس واقعاً معتبر و زنجیره‌ای است
 *                         (فقط همین حالت تراکنش واقعی می‌فرستد؛ هزینهٔ CPU دارد)
 *       load           → BOCها یک‌بار ساخته می‌شوند و به‌صورت چرخشی دوباره فرستاده می‌شوند
 *                         (تقریباً صفر CPU — برای تست نرخ/شبکه/منابع سرور)
 *   • منابع را زنده نشان می‌دهد (CPU/RSS/نرخ ساخت) تا روی سرور ضعیف (Railway) بسنجی.
 *
 * چرا پروسهٔ جدا؟ چون مسیر داغ برنامه (watchtower) نباید دست بخورد؛ این ابزار هیچ
 * فایلی از state اصلی را تغییر نمی‌دهد و فقط با کلیدهای همان config حرف می‌زند.
 *
 * نمونه‌ها:
 *   node tools/stream.js --wallet W01 --version v4R2 --dest-index 0 --rate 20
 *   node tools/stream.js --wallet W01 --version v3R1 --to 0:abcd… --rate 10 --keys T6,T4
 *   node tools/stream.js --wallet W01 --version v3R2 --rate 20 --ep both --ta-rate 10 --tc-rate 10
 *   node tools/stream.js --wallet W01 --version v3R1 --ep toncenter --rate 10 --tc-keys C02,C25
 *   node tools/stream.js --wallet W01 --version v4R2 --dest-index 0 --dry   # بدون هیچ ارسالی
 *
 * انتخاب کلید/سرویس (برای این‌که «۲۰ درخواست در ثانیه با ۲ کلید» دقیقاً همان باشد):
 *   --ep tonapi | toncenter | both   (پیش‌فرض tonapi)
 *   --keys T6,T4        فقط همین کلیدهای TONAPI (پیش‌فرض: همهٔ کلیدهای config)
 *   --tc-keys C02,C25   فقط همین کلیدهای Toncenter
 *   --ta-rate / --tc-rate  نرخ هر سرویس (پیش‌فرض: کل --rate روی سرویس انتخاب‌شده؛
 *                          در حالت both نصف/نصف)
 *
 * نکتهٔ مهم: اگر هم‌زمان `watchtower` هم روشن باشد، هر دو از یک سقف کلیدها مصرف می‌کنند
 * (بین دو پروسه تقسیم نمی‌شود) ⇒ برای تست دقیق، اول `./stop.sh` بعد این ابزار.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const https = require('https');

const cfg = require('../config');
const { createBuilder } = require('../src/lib/boc');
const { CommentSource } = require('../src/lib/comments');
const { KeyBudget } = require('../src/lib/keys');
const { Governor } = require('../src/lib/governor');
const { RpcPool } = require('../src/lib/rpc');

// ─────────── آرگومان‌ها ───────────
function opt(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return (!v || v.startsWith('--')) ? true : v;
}
const flag = (n) => process.argv.includes('--' + n);

const WALLET = String(opt('wallet', (cfg.WALLETS[0] || {}).id || ''));
const VERSION = String(opt('version', 'v4R2'));
const RATE = Math.max(1, Math.min(2000, Number(opt('rate', 20))));
const SECS = Number(opt('secs', 0));            // ۰ = بی‌پایان
const MODE = String(opt('mode', 'chain'));      // chain | load
const POOL = Math.max(RATE, Number(opt('pool', Math.max(200, RATE * 3))));
const DRY = flag('dry');
const SEQ_OVERRIDE = (opt('seqno', null) === null) ? null : Number(opt('seqno', 0)); // فقط برای تست آفلاین

const die = (m) => { console.error('✗ ' + m); process.exit(1); };
if (!['chain', 'load'].includes(MODE)) die('--mode باید chain یا load باشد');

// ─────────── ولت / نسخه / مقصد ───────────
const wallet = cfg.WALLETS.find((w) => w.id === WALLET);
if (!wallet) die(`ولت «${WALLET}» در config نیست. موجود: ${cfg.WALLETS.map((w) => w.id).join(', ')}`);
if (!wallet.listen.includes(VERSION)) die(`${wallet.id} روی ${VERSION} گوش نمی‌دهد (listen: ${wallet.listen.join(',')}) — اول به listen اضافه کن`);
if (!wallet.fire.includes(VERSION)) die(`${wallet.id} از ${VERSION} شلیک نمی‌کند (fire: ${wallet.fire.join(',')})`);

const poolCfg = (cfg.DEST.mode === 'pool' && cfg.DEST.pool.length) ? cfg.DEST.pool : [cfg.DEST.single];
let dests;
const toArg = opt('to');
const idxArg = opt('dest-index');
if (toArg && toArg !== true) {
  try { dests = [new (require('tonweb').Address)(String(toArg)).toString(false).toLowerCase()]; }
  catch (e) { die(`--to نامعتبر: ${toArg}`); }
} else if (idxArg !== undefined && idxArg !== true) {
  const i = Number(idxArg);
  if (!Number.isInteger(i) || i < 0 || i >= poolCfg.length) die(`--dest-index باید بین ۰ و ${poolCfg.length - 1} باشد`);
  dests = [poolCfg[i]];
} else {
  dests = poolCfg;
}

const NET = cfg.NETWORK;
const source = new CommentSource(cfg.COMMENTS, dests, POOL);

// ─────────── بودجه/فرماندار (همان منطق برنامه) ───────────
const EP = String(opt('ep', 'tonapi')).toLowerCase();
const useTA = ['tonapi', 'ta', 'both'].includes(EP);
const useTC = ['toncenter', 'tc', 'both'].includes(EP);
if (!useTA && !useTC) die('--ep باید tonapi، toncenter یا both باشد');
const keyFilter = String(opt('keys', '')).split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
const tcFilter = String(opt('tc-keys', '')).split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);

let TA_RATE = useTA ? Math.max(0, Number(opt('ta-rate', 0)) || 0) : 0;
let TC_RATE = useTC ? Math.max(0, Number(opt('tc-rate', 0)) || 0) : 0;
if (!TA_RATE && !TC_RATE) {
  if (useTA && useTC) { TA_RATE = Math.ceil(RATE / 2); TC_RATE = Math.floor(RATE / 2); }
  else if (useTA) TA_RATE = RATE;
  else TC_RATE = RATE;
}

const taEntries = cfg.TONAPI_KEYS
  .map((k) => ({ id: k.id, key: k.key, cap: (k.caps && k.caps[NET]) || 0 }))
  .filter((k) => k.cap > 0 && (!keyFilter.length || keyFilter.includes(String(k.id).toUpperCase())));
const tcEntries = cfg.TONCENTER_KEYS
  .filter((k) => k.net === 'both' || k.net === NET)
  .map((k) => ({ id: k.id, key: k.key, cap: (k.caps && k.caps[NET]) || 0 }))
  .filter((k) => k.cap > 0 && (!tcFilter.length || tcFilter.includes(String(k.id).toUpperCase())));
if (useTA && TA_RATE && !taEntries.length) die(`هیچ کلید TONAPI با فیلتر «${keyFilter.join(',') || 'همه'}» فعال نیست`);
if (useTC && TC_RATE && !tcEntries.length) die(`هیچ کلید Toncenter با فیلتر «${tcFilter.join(',') || 'همه'}» فعال نیست`);

const taBudget = new KeyBudget(taEntries, TA_RATE);
const tcBudget = new KeyBudget(tcEntries, TC_RATE);
const governor = new Governor({ taBudget, tcBudget, cooldownMs: cfg.STABILITY.KEY_COOLDOWN_MS });
const SHARE = { TA: taBudget.effectiveRps, TC: tcBudget.effectiveRps };
const capTotal = SHARE.TA + SHARE.TC;
const NOMINAL = TA_RATE + TC_RATE;
if (!capTotal) die('نرخ مؤثر صفر است — کلید/سرویس را چک کن');

const rpc = new RpcPool({
  net: NET,
  endpoints: cfg.endpoints,
  tonapiKeys: cfg.TONAPI_KEYS.filter((k) => k.caps && k.caps[NET]).map((k) => ({ id: k.id, key: k.key, caps: k.caps })),
  toncenterKeys: cfg.TONCENTER_KEYS.filter((k) => k.net === 'both' || k.net === NET).map((k) => ({ id: k.id, key: k.key, caps: k.caps })),
});

const agents = {
  TA: new https.Agent({ keepAlive: true, maxSockets: 512, maxFreeSockets: 128 }),
  TC: new https.Agent({ keepAlive: true, maxSockets: 512, maxFreeSockets: 128 }),
};

// ─────────── reservoir: BOCهای آماده ───────────
const S = {
  items: [],            // صف آماده (در حالت chain مرتب بر اساس seqno)
  building: false,
  built: 0,             // در این ثانیه
  builtTotal: 0,
  nextSeq: null,        // seqno بعدی که باید ساخته شود (chain)
  fixedSeq: null,       // seqno ثابت (load)
  sent: 0, ok: 0, rl: 0, st: 0, err: 0, miss: 0,
  sec: { sent: 0, ok: 0, rl: 0, st: 0, err: 0, miss: 0, built: 0 },
  running: true,
  resyncs: 0,
};

async function builderOnce() {
  return createBuilder({ mnemonic: wallet.mnemonic, version: VERSION, net: NET, sendMode: cfg.BURST && cfg.BURST.sendMode });
}

async function readSeqno(b) {
  const s = await rpc.seqno(b.address);
  return Number(s) || 0;
}

async function fill(b) {
  if (S.building || !S.running) return;
  S.building = true;
  try {
    while (S.running && S.items.length < POOL) {
      if (S.nextSeq === null) {
        const initial = SEQ_OVERRIDE !== null ? SEQ_OVERRIDE : await readSeqno(b);
        S.nextSeq = MODE === 'chain' ? initial : (S.fixedSeq = initial);
      }
      const seqno = MODE === 'chain' ? S.nextSeq : S.fixedSeq;
      const { destRaw, comment } = source.next();
      const item = await b.build({ destRaw, comment }, seqno);
      item.seqnoUsed = seqno;
      S.items.push(item);
      if (MODE === 'chain') S.nextSeq++;
      S.built++;
      S.sec.built++;
      S.builtTotal++;
      if ((S.builtTotal & 3) === 0) await new Promise((r) => setImmediate(r)); // نفس‌کشیدن برای حلقهٔ رویداد
    }
  } catch (e) {
    console.log(`[BUILD-ERR] ${String(e.message || e).slice(0, 120)}`);
    await new Promise((r) => setTimeout(r, 500));
  } finally {
    S.building = false;
  }
}

/** همگام‌سازی دوبارهٔ seqno با زنجیره (اگر چند ارسال رد شده باشد) */
async function resync(b) {
  try {
    const s = await readSeqno(b);
    if (MODE === 'chain') {
      S.items.length = 0;
      S.nextSeq = s;
      S.resyncs++;
      console.log(`[RESYNC] seqno زنجیره=${s} — صف خالی و از نو ساخته می‌شود (#${S.resyncs})`);
    } else {
      S.fixedSeq = s;
      S.items.length = 0;
    }
  } catch (e) { /* شبکه — تلاش بعدی */ }
}

// ─────────── ارسال ───────────
function pickEp() {
  // نسبت TA:TC مثل BURST (پیش‌فرض ۷۰:۳۰)
  return (Math.random() * capTotal < SHARE.TA) ? 'TA' : 'TC';
}

const TRACE = process.env.SNIPER_TRACE === '1';   // فقط برای «پنجرهٔ زنده» پنل (هزینه در حالت خاموش: صفر)
function sendOne(b, ep) {
  const t0 = TRACE ? Date.now() : 0;
  const token = governor.take(ep, 'stream');
  if (!token) return;
  const item = S.items.shift();
  S.sent++; S.sec.sent++;
  if (!item) { S.miss++; S.sec.miss++; return; }
  if (MODE === 'load') S.items.push(item); // چرخشی: همان BOC دوباره
  const isTA = ep === 'TA';
  const url = isTA ? cfg.endpoints.tonapiSend : cfg.endpoints.toncenterRPC;
  const body = isTA ? { boc: item.boc } : { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc: item.boc } };
  const headers = isTA
    ? { authorization: 'Bearer ' + token.key, 'content-type': 'application/json' }
    : { 'X-API-Key': token.key, 'content-type': 'application/json' };
  axios.post(url, body, { headers, httpsAgent: agents[ep], timeout: 8000, validateStatus: () => true })
    .then((r) => {
      const ok = r.status >= 200 && r.status < 300;
      if (ok) { S.ok++; S.sec.ok++; }
      else if (r.status === 429 || r.status === 403) { S.rl++; S.sec.rl++; governor.bench(ep, token.keyId); }
      else if (r.status === 406 || r.status === 500) { S.st++; S.sec.st++; }
      else { S.err++; S.sec.err++; }
      if (TRACE) process.stdout.write('[TRACE] ' + JSON.stringify({ ep, st: r.status, ms: Date.now() - t0 }) + '\n');
    })
    .catch((e) => {
      const st = e.response ? e.response.status : 0;
      if (st === 429 || st === 403) governor.bench(ep, token.keyId);
      S.err++; S.sec.err++;
      if (TRACE) process.stdout.write('[TRACE] ' + JSON.stringify({ ep, st: st, ms: Date.now() - t0, e: String(e.code || '').slice(0, 24) }) + '\n');
    });
  // نگه‌داشتن reservoir (در حالت chain مصرف شده؛ در load ثابت است)
  if (MODE === 'chain' && S.items.length < POOL) fill(b);   // نگاه‌داشتن reservoir پر (بساز-بفرست پیوسته)
}

// ─────────── اجرا ───────────
(async () => {
  const b = await builderOnce();
  console.log('='.repeat(78));
  console.log(`  STREAM — ${NET.toUpperCase()} | ${wallet.id}/${VERSION} | ${MODE} | درخواست: ${NOMINAL}/s (سرویس ${EP}${keyFilter.length ? ' | کلید ' + keyFilter.join(',') : ''}${tcFilter.length ? ' | tc ' + tcFilter.join(',') : ''})`);
  console.log(`  آدرس ولت   : ${b.address}`);
  console.log(`  مقصد        : ${dests.length === 1 ? dests[0] : dests.length + ' آدرس چرخشی'}`);
  console.log(`  سقف مؤثر    : TA=${SHARE.TA}/s + TC=${SHARE.TC}/s | reservoir=${POOL} BOC` +
    (capTotal < NOMINAL ? `  ⚠ سقف کلیدها کمتر از درخواست است (${capTotal}/${NOMINAL})` : ''));
  console.log('='.repeat(78));

  if (DRY) {
    for (let i = 0; i < 5; i++) {
      const { destRaw, comment } = source.next();
      const it = await b.build({ destRaw, comment }, 1);
      console.log(`  نمونه ${i + 1}: dest=${destRaw.slice(0, 16)}… | comment=${JSON.stringify(comment)} | BOC ${it.boc.length} char`);
    }
    console.log('  (--dry: هیچ درخواستی فرستاده نشد)');
    process.exit(0);
  }

  governor.join('stream');
  const t0 = Date.now();
  // پرشدن اولیه (تا شروع، reservoir آماده باشد)
  process.stdout.write('  پر کردن reservoir');
  await fill(b);
  process.stdout.write(` → ${S.items.length} BOC\n`);

  // ضرب‌آهنگ: هر ۱ms، هرچه وقتش رسیده ارسال می‌شود (دقت ~ms)
  const gap = 1000 / capTotal;   // ضرب‌آهنگ واقعی = سقف کلیدها (هرگز از سقف نمی‌گذریم)
  let slot = Date.now();
  const pacer = setInterval(() => {
    if (!S.running) return;
    const now = Date.now();
    let guard = 0;
    while (slot <= now && S.running && guard++ < capTotal * 2) {
      sendOne(b, pickEp());
      slot += gap;
    }
  }, 1);

  // آمار ثانیه‌ای + منابع
  let lastCpu = process.cpuUsage();
  const stat = setInterval(() => {
    const cpu = process.cpuUsage(lastCpu);
    lastCpu = process.cpuUsage();
    const cpuPct = Math.round(((cpu.user + cpu.system) / 1000) / 10); // درصد یک هسته
    const mem = Math.round(process.memoryUsage().rss / 1048576);
    const sec = S.sec;
    console.log(`[SEC] sent=${sec.sent} ok=${sec.ok} 429=${sec.rl} state=${sec.st} err=${sec.err} miss=${sec.miss} | built=${sec.built} reservoir=${S.items.length} | cpu≈${cpuPct}% rss=${mem}MB`);
    S.sec = { sent: 0, ok: 0, rl: 0, st: 0, err: 0, miss: 0, built: 0 };
    // در حالت chain اگر reservoir خالی شده یا خطای وضعیت زیاد بود، seqno را با زنجیره هم‌گام کن
    if (MODE === 'chain' && (S.items.length === 0 || sec.st > capTotal / 2)) resync(b).then(() => fill(b));
    if (MODE === 'chain' && S.items.length < POOL) fill(b);   // نگاه‌داشتن reservoir پر (بساز-بفرست پیوسته)
  }, 1000);

  const stop = (sig) => {
    if (!S.running) return;
    S.running = false;
    clearInterval(pacer); clearInterval(stat);
    governor.leave('stream');
    const dur = ((Date.now() - t0) / 1000).toFixed(1);
    console.log('\n' + '='.repeat(78));
    console.log(`  پایان (${sig}) — ${dur}s | sent=${S.sent} ok=${S.ok} 429=${S.rl} state=${S.st} err=${S.err} miss=${S.miss} | BOC ساخته‌شده=${S.builtTotal} | resync=${S.resyncs}`);
    console.log(`  میانگین: ${(S.sent / Math.max(1, dur / 1)).toFixed(1)} پیام/ثانیه | موفقیت ${(100 * S.ok / Math.max(1, S.sent)).toFixed(1)}%`);
    console.log('='.repeat(78));
    if (SECS) process.exit(0);
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));

  if (SECS) setTimeout(() => stop('--secs'), SECS * 1000);
})().catch((e) => { console.error('✗ ', e); process.exit(1); });
