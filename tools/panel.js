/**
 * tools/panel.js — پنل کنترل و وضعیت ton-sniper (نسخهٔ ۲)
 *
 * چیدمان صفر-اثر (پاسخ به «هیچ چیز نباید روی کار اصلی تاخیر/خلل بگذارد»):
 *  • پنل یک پروسهٔ کاملاً جدا است؛ با برنامه فقط از طریق «فایل» حرف می‌زند:
 *      - می‌خواند:  logs/status.json (ضربان برنامه) + tail لاگ + runtime/withdraw-jobs.json
 *      - می‌نویسد: runtime/cmd/*.json  (فرمان برداشت توکن/NFT و لغو مأموریت)
 *  • پرس‌وجوی موجودی (TON/جتون/NFT) خودِ پنل انجام می‌دهد، نه برنامهٔ اصلی؛
 *    سه بازهٔ مستقل دارد (TON/جتون/NFT — پایین‌تر: BAL) تا فهرست جتون/NFT که
 *    عملاً هیچ‌وقت عوض نمی‌شود با ریتم موجودی TON خوانده نشود (صرفه‌جویی درخواست)؛
 *    و در لحظهٔ انفجارِ فعال، پولینگ موجودی خودکار مکث می‌کند تا حتی یک بایت
 *    از سقف کلیدها برای شلیک اصلی نگه داشته شود.
 *  • اگر پنل crash کند یا کند شود، گوش‌دادن و شلیک حتی ۱ms هم عوض نمی‌شود.
 *
 * امنیت: PANEL.token در config — پنل روی 0.0.0.0 گوش می‌دهد و بدون توکن باز نمی‌شود:
 *   http://IP:PORT/?token=XXXXX  (کوکی ست می‌شود؛ بعداً همان URL ساده کافی است)
 *
 * برداشت توکن/NFT (دستی، تصمیم کاربر):
 *   در جدول «ولت‌ها و موجودی‌ها» هر آدرس: موجودی TON + جتون‌ها + NFTها؛ دکمهٔ برداشت
 *   کنار هرکدام. برداشت = نوشتن فرمان => برنامهٔ اصلی 10 BOC برداشت از پیش‌ساخته می‌سازد
 *   (مقصد × کامنت انسانی، sendMode 162) و لحظهٔ واریز TON بعدی، موازی با شلیک اصلی
 *   شلیک می‌کند؛ با موفقیت خودکار خاموش می‌شود. شلیک اصلی TON هرگز خاموش نمی‌شود.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const https = require('https');

const cfg = require('../config');
const { deriveAddresses } = require('../src/lib/boc');

const PANEL = (cfg.PANEL && cfg.PANEL.port) ? cfg.PANEL : { host: '0.0.0.0', port: 8899, token: '' };
const LOGDIR = path.join(__dirname, '..', 'logs');
const RUNTIME = path.join(__dirname, '..', 'runtime');
const CMDDIR = path.join(RUNTIME, 'cmd');
const STATUS = path.join(LOGDIR, 'status.json');
const WJOBS = path.join(RUNTIME, 'withdraw-jobs.json');

// ---------- تنظیمات پولینگ موجودی ----------
//  سه بازهٔ «کاملاً مستقل» — چون TON دائم عوض می‌شود ولی جتون/NFT تقریباً هیچ‌وقت:
//    • TON:   balanceRefreshSec  (پیش‌فرض ۶۰s)  — یک درخواست /accounts/{id}
//    • جتون:  jettonRefreshSec   (پیش‌فرض ۳۰۰s = ۵ دقیقه) — یک درخواست /jettons
//    • NFT:   nftRefreshSec      (پیش‌فرض ۹۰۰s = ۱۵ دقیقه) — یک درخواست /nfts
//  قبلاً هر سه با یک بازه (۱۵–۶۰s) خوانده می‌شدند ⇒ با ۱۵ ولت×۳ نسخه = ۱۳۵ درخواست
//  در هر چرخه که برای نمایش «جتون روی ولت» کاملاً بی‌مصرف بود و سهم کلید را می‌خورد.
//  budget (تعداد نوبت در هر تیک ۵ ثانیه) از خودِ بازه‌ها محاسبه می‌شود ⇒ نرخ کل
//  درخواست‌ها ثابت و پیش‌بینی‌پذیر است: تعداد آدرس‌ها × (۱/TON + ۱/جتون + ۱/NFT).
//  balanceSlices فقط برای سازگاری با configهای قدیمی پذیرفته می‌شود (دیگر لازم نیست).
const TICK_MS = 5000;
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const nz = (v, d) => { const n = Number(v); return (Number.isFinite(n) && n >= 0 && v !== undefined && v !== null) ? n : d; };
const BAL = {
  refreshSec: Math.max(10, num(PANEL.balanceRefreshSec, 60)),
  jettonRefreshSec: Math.max(30, num(PANEL.jettonRefreshSec, num(PANEL.assetRefreshSec, 300))),
  nftRefreshSec: Math.max(60, num(PANEL.nftRefreshSec, num(PANEL.assetRefreshSec, 900))),
  slices: Math.max(1, num(PANEL.balanceSlices, 3)), // منسوخ — فقط برای سازگاری
  minGapMs: nz(PANEL.balanceMinGapMs, 250), // فاصلهٔ حداقلی بین دو درخواست پنل (۰ = بی‌محدود)
  concurrency: Math.min(6, Math.max(1, num(PANEL.balanceConcurrency, 3))),
  keys: (PANEL.balanceKeys || []), // شناسه‌های کلید TONAPI برای پنل (خالی = همه)
};

/** سقف نوبت هر بخش در هر تیک — طوری که نرخ میانگین دقیقاً برابر بازهٔ خودش شود */
function partBudget(total, sec) {
  return Math.max(1, Math.ceil((total * (TICK_MS / 1000)) / Math.max(1, sec)));
}

const NET = cfg.NETWORK;
const TONAPI_REST = (cfg.ENDPOINTS && cfg.ENDPOINTS[NET] && cfg.ENDPOINTS[NET].tonapiRest) || cfg.endpoints.tonapiRest;
const REST_KEYS = (cfg.TONAPI_KEYS || [])
  .filter((k) => !BAL.keys.length || BAL.keys.includes(String(k.id).toUpperCase()))
  .map((k) => k.key);
let restIdx = 0;
const restAgent = new https.Agent({ keepAlive: true, maxSockets: 8 });

const INTERESTING = new Set([
  'deposit', 'withdrawn', 'refire', 'burst-summary', 'burst-abort',
  'ws-dead-warning', 'pool-error', 'no-withdrawal', 'ready', 'pools-ready',
  'withdraw-arm', 'withdraw-armed', 'withdraw-fire', 'withdraw-done', 'withdraw-cancelled',
  'withdraw-failed', 'withdraw-build-error', 'withdraw-retry-armed',
]);

// ---------- آدرس‌های ولت‌ها (محاسبهٔ محلی — بدون هیچ تماس شبکه‌ای) ----------
const walletsView = []; // [{id, words, listen, fire, versions: {v3R2: {friendly, raw}}}]
(async () => {
  for (const w of cfg.WALLETS) {
    try {
      const d = await deriveAddresses({ mnemonic: w.mnemonic, net: NET });
      const versions = {};
      for (const v of w.listen) if (d.addresses[v]) versions[v] = d.addresses[v];
      walletsView.push({ id: w.id, words: w.words, listen: w.listen, fire: w.fire, versions });
    } catch (e) {
      walletsView.push({ id: w.id, words: w.words, listen: w.listen, fire: w.fire, versions: {}, error: String(e.message || e).slice(0, 80) });
    }
  }
  console.log(`پنل: ${walletsView.length} ولت (${addrTotal()} آدرس) شناخته شد — پولینگ TON هر ${BAL.refreshSec}s | جتون هر ${BAL.jettonRefreshSec}s | NFT هر ${BAL.nftRefreshSec}s`);
  console.log(`  سقف مصرف پنل: ~${estRate().toFixed(2)} درخواست/ثانیه (فاصلهٔ حداقلی ${BAL.minGapMs}ms بین درخواست‌ها)`);
  balances.version = 0; // شروع پولینگ
  // اولین دور کامل «فوری» پر شود (نه به‌اندازهٔ بودجهٔ هر تیک) — با همان دروازهٔ نرخ،
  // پس ۹ درخواست هر آدرس پشت سر هم ولی با فاصلهٔ balanceMinGapMs می‌رود.
  forceUntil = Date.now() + Math.min(30000, 3000 + addrTotal() * 3 * BAL.minGapMs);
  await pollTick();
})();

// ---------- پولینگ موجودی (با مکث در لحظهٔ انفجار) ----------
const balances = { version: 0, ts: 0, byAddr: {} }; // byAddr[friendly] = {ton, jettons:[], nfts:[], at}
let polling = false;

function readStatus() {
  try {
    const s = JSON.parse(fs.readFileSync(STATUS, 'utf8'));
    s.heartbeatAge = Math.max(0, Math.round((Date.now() - s.ts) / 1000));
    s.fresh = s.heartbeatAge <= 10;
    return s;
  } catch (e) { return null; }
}

function burstActive(status) {
  return !!(status && status.fresh && status.burstsActive > 0);
}

async function tonapiGet(pathname, allowNotFound) {
  let lastErr = null;
  for (let t = 0; t < Math.max(1, REST_KEYS.length); t++) {
    const key = REST_KEYS[restIdx % Math.max(1, REST_KEYS.length)];
    restIdx++;
    try {
      const r = await axios.get(TONAPI_REST + pathname, {
        headers: key ? { authorization: 'Bearer ' + key } : {},
        httpsAgent: restAgent, timeout: 9000, validateStatus: () => true,
      });
      if (r.status === 404 && allowNotFound) return { notFound: true };
      if (r.status === 404) return null;
      if (r.status === 429 || r.status === 403 || r.status >= 300) { lastErr = new Error('tonapi ' + r.status); continue; }
      return r.data;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('tonapi unreachable');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** دروازهٔ نرخ: هیچ دو درخواستِ پنل نزدیک‌تر از BAL.minGapMs از هم نمی‌روند
 *  (زنجیرهٔ Promise — بدون مسابقه، حتی وقتی چند آدرس موازی خوانده می‌شوند). */
let reqChain = Promise.resolve();
let lastReqAt = 0;
function gate() {
  const p = reqChain.then(async () => {
    const wait = BAL.minGapMs - (Date.now() - lastReqAt);
    if (wait > 0) await sleep(wait);
    lastReqAt = Date.now();
  });
  reqChain = p.catch(() => {});
  return p;
}

/** همهٔ آدرس‌های تحت نظارت (هر ولت × هر نسخهٔ قابل‌گوش‌دادن) */
function addrTotal() {
  let n = 0;
  for (const w of walletsView) n += Object.keys(w.versions || {}).length;
  return n;
}

/** نرخ میانگین درخواست‌های پنل در ثانیه — همان چیزی که در لاگ شروع چاپ می‌شود */
function estRate() {
  const n = addrTotal();
  const r = n * (1 / BAL.refreshSec + 1 / BAL.jettonRefreshSec + 1 / BAL.nftRefreshSec);
  return BAL.minGapMs > 0 ? Math.min(r, 1000 / BAL.minGapMs) : r;
}

function recOf(friendly) {
  let rec = balances.byAddr[friendly];
  if (!rec) {
    rec = balances.byAddr[friendly] = {
      at: 0, ton: null, jettons: [], nfts: [], err: null,
      atTon: 0, atJetton: 0, atNft: 0, fails: 0, errUntil: 0,
    };
  }
  return rec;
}

/** خواندن فقط بخش‌هایی که «موعدشان رسیده»: need = {ton, jetton, nft}
 *  هر بخش بازهٔ خودش را دارد ⇒ توکن/NFT دیگر با ریتم موجودی TON خوانده نمی‌شوند. */
async function pollAddr(view, v, need) {
  const addr = view && view.versions ? view.versions[v] : null;
  if (!addr) return;
  const rec = recOf(addr.friendly);
  const raw = addr.raw.replace(':', '%3A');
  const now = Date.now();
  let failed = false;
  const fail = (e) => {
    failed = true;
    rec.err = String((e && e.message) || e).slice(0, 80);
  };

  // ۱) موجودی TON — /accounts/{id}
  if (need.ton) {
    try {
      await gate();
      const info = await tonapiGet('/accounts/' + raw);
      rec.ton = info ? { balance: Number(info.balance || 0), status: info.status } : null;
      rec.atTon = Date.now();
    } catch (e) { fail(e); }
  }

  // ۲) جتون‌ها — /accounts/{id}/jettons (همه در یک درخواست، پاسخ: balances)
  if (need.jetton) {
    try {
      await gate();
      const jt = await tonapiGet('/accounts/' + raw + '/jettons?limit=1000');
      // فیلد پاسخ طبق داکیومنت «balances» است (نسخهٔ قبل «jettons» می‌خواند و همیشه خالی می‌افتاد)
      rec.jettons = ((jt && (jt.balances || jt.jettons)) || []).map((x) => ({
        balance: Number(x.balance || 0),
        symbol: x.jetton && (x.jetton.symbol || x.jetton.name) || '?',
        decimals: Number(x.jetton && x.jetton.decimals) || 0,
        master: x.jetton && x.jetton.address || null,
        wallet: x.wallet_address && x.wallet_address.address || null,
        name: x.jetton && x.jetton.name || null,
        image: x.jetton && x.jetton.image || null,
      })).filter((x) => x.balance > 0);
      rec.atJetton = Date.now();
    } catch (e) { fail(e); }
  }

  // ۳) NFT‌ها — /accounts/{id}/nfts (پاسخ: nft_items)
  if (need.nft) {
    try {
      await gate();
      const nf = await tonapiGet('/accounts/' + raw + '/nfts?indirect_ownership=false&limit=1000');
      rec.nfts = (nf && nf.nft_items || []).map((x) => ({
        address: x.address,
        name: (x.metadata && (x.metadata.name || x.metadata['name'])) || 'NFT',
        image: x.metadata && x.metadata.image || null,
        collection: x.collection && x.collection.name || null,
      }));
      rec.atNft = Date.now();
    } catch (e) { fail(e); }
  }

  if (failed) {
    // خطا (429/شبکه) => این آدرس مدتی کنار می‌رود؛ تلاش هر ۵ ثانیه ممنوع (خودش 429 می‌سازد)
    rec.fails = (rec.fails || 0) + 1;
    rec.errUntil = Date.now() + Math.min(60000, 5000 * rec.fails);
  } else {
    rec.fails = 0;
    rec.errUntil = 0;
    rec.err = null;
    rec.at = Date.now();
  }
}

/** اجرای موازی محدود — پیک درخواست به سرویس نمی‌زنیم */
async function mapLimit(items, limit, fn) {
  let i = 0;
  const workers = [];
  for (let w = 0; w < Math.min(limit, items.length); w++) {
    workers.push((async () => {
      while (i < items.length) {
        const idx = i++;
        await fn(items[idx]);
      }
    })());
  }
  await Promise.all(workers);
}

// آدرس‌هایی که همین چند ثانیهٔ اخیر رویشان واریز/شلیک/برداشت دیده شده —
// موجودی‌شان فوری تازه می‌شود (دیدِ «همان لحظه»؛ بدون نیاز به صبر تا نوبت پولینگ)
function recentActiveAddrs() {
  const out = new Set();
  try {
    const st = readStatus();
    const net = st && st.net ? st.net : (cfg.NETWORK || 'testnet');
    const file = path.join(LOGDIR, `watchtower-${net}.jsonl`);
    if (!fs.existsSync(file)) return out;
    const fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const len = Math.min(65536, size);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n').filter(Boolean);
    const cutoff = Date.now() - 45000;
    for (let i = lines.length - 1; i >= 0; i--) {
      let r = null;
      try { r = JSON.parse(lines[i]); } catch (e) { continue; }
      if (!r || !r.ts || r.ts < cutoff) break;
      if (['deposit', 'withdrawn', 'refire', 'no-withdrawal'].includes(r.type) && r.walletId && r.version) {
        const w = walletsView.find((x) => x.id === r.walletId);
        const a = w && w.versions && w.versions[r.version];
        if (a) out.add(a.friendly);
      }
    }
  } catch (e) { /* پنل نباید خودش را بشکند */ }
  return out;
}

// «تازه‌سازی دستی» از دکمهٔ پنل: تا این لحظه همه‌چیز موعددار حساب می‌شود و
// در چند تیک بعدی (با همان دروازهٔ نرخ) خوانده می‌شود — نه یک سیلِ لحظه‌ای.
let forceUntil = 0;

async function pollTick() {
  if (polling) return;
  polling = true;
  try {
    const st = readStatus();
    if (!burstActive(st)) {
      const now = Date.now();
      const forced = now < forceUntil;
      const urgent = recentActiveAddrs(); // آدرس‌های فعال اخیر => تازه‌سازی فوری
      const total = addrTotal();
      const tonQ = [], jetQ = [], nftQ = [], urgentQ = [];
      for (const view of walletsView) {
        for (const v of Object.keys(view.versions || {})) {
          const addr = view.versions[v];
          const rec = balances.byAddr[addr.friendly];
          if (rec && rec.errUntil && now < rec.errUntil) continue; // در عقب‌نشینی خطا
          const e = { view, v, friendly: addr.friendly };
          // تلورانس نیم‌تیک: وگرنه با تیک ۵ثانیه‌ای، بازهٔ ۱۰ ثانیه در عمل ۱۵ ثانیه می‌شود
          const due = (at, sec) => forced || !at || now - at >= sec * 1000 - TICK_MS / 2;
          const dueTon = due(rec && rec.atTon, BAL.refreshSec);
          const dueJet = due(rec && rec.atJetton, BAL.jettonRefreshSec);
          const dueNft = due(rec && rec.atNft, BAL.nftRefreshSec);
          if (dueTon) tonQ.push(e);
          if (dueJet) jetQ.push(e);
          if (dueNft) nftQ.push(e);
          // آدرسِ دارای رویداد تازه: TON فوری (۴s) و توکن هم یک‌بار در دقیقه
          if (!dueTon && urgent.has(addr.friendly) && now - (rec ? rec.atTon || 0 : 0) > 4000) urgentQ.push({ e, part: 'ton' });
          if (!dueJet && urgent.has(addr.friendly) && now - (rec ? rec.atJetton || 0 : 0) > 60000) urgentQ.push({ e, part: 'jetton' });
        }
      }
      // اول قدیمی‌ترین‌ها (عدالت)، بعد فقط به‌اندازهٔ بودجهٔ همان بخش
      const byAge = (a, b) => ((balances.byAddr[a.friendly] || {}).at || 0) - ((balances.byAddr[b.friendly] || {}).at || 0);
      const pick = (q, n) => q.slice().sort(byAge).slice(0, n);
      const jobs = new Map(); // friendly -> {view, v, need}
      const add = (e, part) => {
        let j = jobs.get(e.friendly);
        if (!j) { j = { view: e.view, v: e.v, need: { ton: false, jetton: false, nft: false } }; jobs.set(e.friendly, j); }
        j.need[part] = true;
      };
      for (const e of pick(tonQ, partBudget(total, BAL.refreshSec))) add(e, 'ton');
      for (const e of pick(jetQ, partBudget(total, BAL.jettonRefreshSec))) add(e, 'jetton');
      for (const e of pick(nftQ, partBudget(total, BAL.nftRefreshSec))) add(e, 'nft');
      for (const u of urgentQ) add(u.e, u.part);
      const list = [...jobs.values()];
      if (list.length) await mapLimit(list, BAL.concurrency, (j) => pollAddr(j.view, j.v, j.need));
    }
  } catch (e) { /* حلقهٔ بعدی */ }
  balances.ts = Date.now();
  polling = false;
}
// تیک ۵ ثانیه‌ای + بودجهٔ هر بخش از بازهٔ خودش:
//   TON هر balanceRefreshSec | جتون هر jettonRefreshSec | NFT هر nftRefreshSec
// ⇒ نرخ کل ثابت است (پیش‌فرض: ۱ درخواست TON در دقیقه و ۱ درخواست جتون در ۵ دقیقه
//   برای هر آدرس) و در لحظهٔ انفجارِ برنامهٔ اصلی کاملاً مکث می‌کند.
setInterval(() => { pollTick().catch(() => {}); }, TICK_MS).unref();

// ---------- وضعیت برداشت‌ها ----------
function readWJobs() {
  try { return JSON.parse(fs.readFileSync(WJOBS, 'utf8')); } catch (e) { return { active: [], history: [] }; }
}

function writeCmd(cmd) {
  fs.mkdirSync(CMDDIR, { recursive: true });
  const f = path.join(CMDDIR, `w-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.json`);
  fs.writeFileSync(f, JSON.stringify(cmd));
  return f;
}

// ---------- لاگ ----------
function tailFromFile(file, bytes, max) {
  try {
    if (!fs.existsSync(file)) return [];
    const fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const len = Math.min(bytes, size);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n').filter(Boolean).slice(1);
    const out = [];
    for (let i = lines.length - 1; i >= 0 && out.length < max; i--) {
      let r = null;
      try { r = JSON.parse(lines[i]); } catch (e) { continue; }
      if (r && INTERESTING.has(r.type)) out.push(r);
    }
    return out.reverse();
  } catch (e) { return []; }
}

function apiPayload() {
  const status = readStatus();
  const net = status && status.net ? status.net : (cfg.NETWORK || 'testnet');
  const events = tailFromFile(path.join(LOGDIR, `watchtower-${net}.jsonl`));
  const sums = events.filter((e) => e.type === 'burst-summary');
  const agg = {
    bursts: sums.length,
    fired: sums.reduce((x, s) => x + (s.fired ? s.fired.TA + s.fired.TC : 0), 0),
    ok: sums.reduce((x, s) => x + (s.ok ? s.ok.TA + s.ok.TC : 0), 0),
    rl429: sums.reduce((x, s) => x + (s.rl ? s.rl.TA + s.rl.TC : 0), 0),
    wins: events.filter((e) => e.type === 'withdrawn').length,
    refires: events.filter((e) => e.type === 'refire').length,
  };
  return {
    ts: Date.now(), status, net, events, agg,
    wallets: walletsView, balances, balancePaused: burstActive(status),
    withdraw: readWJobs(), mode: cfg.MODE, panelVersion: '2.1',
    balanceCfg: { ton: BAL.refreshSec, jetton: BAL.jettonRefreshSec, nft: BAL.nftRefreshSec, gapMs: BAL.minGapMs },
  };
}

// ---------- رندر رویداد ----------
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtEv(e) {
  const t = new Date(e.ts).toLocaleTimeString('en-GB');
  const f = (x, n = 4) => (x / 1e9).toFixed(n);
  switch (e.type) {
    case 'deposit': return t + ' | DEPOSIT ' + e.walletId + '/' + e.version + ' via ' + e.source + (e.detail && e.detail.value ? (' ' + f(e.detail.value) + ' TON') : '');
    case 'withdrawn': return t + ' | WIN ' + e.walletId + '/' + e.version + ' detect->settle ' + e.latencyMs + 'ms';
    case 'refire': return t + ' | REFIRE#' + e.refire + ' ' + e.walletId + '/' + e.version + ' left ' + f(e.balance || 0) + ' TON';
    case 'burst-summary': return t + ' | BURST ' + e.key + ' ' + (e.fired.TA + e.fired.TC) + 'req (TA=' + e.fired.TA + ' TC=' + e.fired.TC + ') ok=' + (e.ok.TA + e.ok.TC) + ' 429=' + (e.rl.TA + e.rl.TC) + (e.aborted ? ' ABORTED' : '');
    case 'burst-abort': return t + ' | ABORT ' + e.key + ' (stale seqno)';
    case 'ws-dead-warning': return t + ' | WS-DEAD — poll fallback active';
    case 'pool-error': return t + ' | POOL-ERR ' + e.tag + ': ' + e.err;
    case 'no-withdrawal': return t + ' | MISS ' + e.walletId + '/' + e.version;
    case 'ready': return t + ' | READY ' + e.addresses + ' addrs / ' + e.wallets + ' wallets, burst ' + e.burst.ta + '+' + e.burst.tc + 'rps x ' + (e.burst.ms / 1000) + 's';
    case 'withdraw-arm': return t + ' | WDR-ARM ' + (e.asset || '') + ' on ' + e.walletId + '/' + e.version;
    case 'withdraw-armed': return t + ' | WDR-READY ' + (e.asset || '') + ' ' + e.walletId + '/' + e.version + ' — ' + e.bocs + ' BOC built';
    case 'withdraw-fire': return t + ' | WDR-FIRE ' + (e.asset || '') + ' ' + e.walletId + '/' + e.version + ' attempt#' + e.attempts + ' (' + e.trigger + ')';
    case 'withdraw-done': return t + ' | WDR-DONE ✅ ' + (e.asset || '') + ' ' + e.walletId + '/' + e.version + ' after ' + e.attempts + ' attempt(s)';
    case 'withdraw-cancelled': return t + ' | WDR-CANCEL ' + (e.asset || '') + ' ' + e.walletId + '/' + e.version;
    case 'withdraw-failed': return t + ' | WDR-FAILED ' + (e.asset || '') + ' ' + e.walletId + '/' + e.version + ' after ' + e.attempts + ' attempts';
    case 'withdraw-build-error': return t + ' | WDR-BUILD-ERR ' + (e.err || '');
    case 'withdraw-retry-armed': return t + ' | WDR-RETRY-ARMED ' + (e.asset || '') + ' attempt#' + e.attempts + ' failed — stays armed';
    default: return t + ' | ' + e.type;
  }
}

// ---------- صفحه ----------
const PAGE = `<!doctype html>
<html lang="fa" dir="rtl"><head><meta charset="utf-8">
<title>ton-sniper — پنل کنترل</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { --bg:#0e1116; --card:#161b22; --line:#232a33; --txt:#d7dde5; --dim:#8b949e;
          --green:#3fb950; --red:#f85149; --cyan:#58d6f0; --yellow:#d29922; --blue:#6cb6ff; --violet:#a371f7; }
  body { background:var(--bg); color:var(--txt); font:14px/1.7 system-ui, Tahoma, sans-serif; margin:0; padding:24px; }
  h1 { font-size:20px; margin:0 0 4px; } .sub { color:var(--dim); font-size:12px; margin-bottom:18px; }
  h2 { font-size:16px; margin:26px 0 10px; border-right:3px solid var(--blue); padding-right:10px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:12px; margin-bottom:8px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:14px 16px; }
  .card b { display:block; font-size:11px; color:var(--dim); font-weight:600; margin-bottom:6px; }
  .card .v { font-size:20px; font-weight:700; }
  .ok { color:var(--green);} .bad { color:var(--red);} .warn { color:var(--yellow);} .dim { color:var(--dim);} .cy { color:var(--cyan);} .bl { color:var(--blue);} .vi { color:var(--violet);}
  table { width:100%; border-collapse:collapse; background:var(--card); border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  td { padding:7px 12px; border-top:1px solid var(--line); font-size:13px; direction:rtl; vertical-align:top; }
  tr:first-child td { border-top:none; }
  .mono { font-family:ui-monospace,Consolas,monospace; direction:ltr; text-align:left; }
  button { background:#21262d; color:var(--txt); border:1px solid #30363d; border-radius:6px; padding:3px 12px; cursor:pointer; font:12px Tahoma, sans-serif; }
  button.wdr { background:#238636; border-color:#2ea043; color:#fff; }
  button.wdr:hover { background:#2ea043; }
  button.cxl { background:#8b3232; border-color:#b34a4a; color:#fff; }
  button:disabled { opacity:.45; cursor:default; }
  .jrow { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin:2px 0; direction:ltr; }
  .badge { background:#21262d; border:1px solid #30363d; border-radius:5px; padding:1px 8px; font-size:11px; }
  .paused { color:var(--yellow); font-size:11px; }
  .sec { color:var(--dim); font-size:11px; }
</style></head><body>
<h1>🎯 ton-sniper — پنل کنترل</h1>
<div class="sub" id="netinfo">…</div>
<div class="grid">
  <div class="card"><b>ضربان برنامه</b><div class="v" id="hb">—</div><div class="dim" id="hbAge"></div></div>
  <div class="card"><b>گوش‌دادن (WS)</b><div class="v" id="ws">—</div><div class="dim" id="wsMsg"></div></div>
  <div class="card"><b>استخر BOC</b><div class="v" id="pool">—</div><div class="dim" id="poolItems"></div></div>
  <div class="card"><b>انفجار فعال</b><div class="v" id="burst">—</div><div class="dim" id="events"></div></div>
  <div class="card"><b>انفجارهای اخیر</b><div class="v" id="aggN">—</div><div class="dim" id="aggD"></div></div>
  <div class="card"><b>برداشت TON / شلیک مجدد</b><div class="v" id="wr">—</div><div class="dim">در همین پنجرهٔ لاگ</div></div>
  <div class="card"><b>درخواست‌های پس‌زمینه</b><div class="v" id="rpc">—</div><div class="dim">TONAPI / Toncenter در ثانیه (خارج از انفجار)</div></div>
</div>

<h2>🪙 برداشت توکن / NFT — مأموریت‌های فعال</h2>
<table id="wjobs"><tbody><tr><td class="dim">—</td></tr></tbody></table>
<div class="sec">برداشت دستی است: دکمهٔ برداشت در جدول پایین. بعد از فعال‌سازی، برنامه 10 BOC می‌سازد و لحظهٔ واریز TON بعدی موازی با شلیک اصلی، برداشت توکن را هم شلیک می‌کند؛ با موفقیت خودش خاموش می‌شود.</div>

<h2>👛 ولت‌ها و موجودی‌ها</h2>
<div class="sec" id="balstate">…</div>
<table id="wallets"><tbody><tr><td class="dim">در حال دریافت موجودی…</td></tr></tbody></table>

<h2>📡 جریان رویدادها</h2>
<table id="feed"><tbody><tr><td class="dim">در حال خواندن لاگ…</td></tr></tbody></table>

<script>
var BALTON = ${Math.max(10, BAL.refreshSec)}; var BALJET = ${Math.max(30, BAL.jettonRefreshSec)}; var BALNFT = ${Math.max(60, BAL.nftRefreshSec)};
const Q = (id) => document.getElementById(id);
const esc = (s) => String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtTon = (n, d=4) => (n/1e9).toFixed(d);
const fmtTok = (n, dec) => { const v = Number(n||0)/Math.pow(10, dec||0); return v.toFixed(Math.min(9, dec||0)).replace(/\\.?0+$/,''); };
const ageStr = (ts) => { if (!ts) return 'هنوز خوانده نشده';
  const s = Math.max(0, Math.round((Date.now()-ts)/1000));
  return s < 90 ? (s + ' ثانیه پیش') : (Math.round(s/60) + ' دقیقه پیش'); };
async function refreshAddr(a) {
  try {
    const r = await fetch('/api/refresh', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ addr: a || null }) });
    const note = Q('rfnote'); if (note) note.textContent = r.ok ? (' ⏳ در صف بروزرسانی: ' + (a ? 'همین آدرس' : 'همهٔ آدرس‌ها')) : (' ❌ ' + r.status);
  } catch (e) { alert('بروزرسانی ناموفق: ' + e); }
}
function refreshAll() { refreshAddr(null); }
const COLOR = { deposit:'cy', withdrawn:'ok', refire:'warn', 'burst-summary':'bl', 'burst-abort':'warn',
  'ws-dead-warning':'bad', 'pool-error':'warn', 'no-withdrawal':'bad', ready:'dim',
  'withdraw-arm':'vi','withdraw-armed':'vi','withdraw-fire':'vi','withdraw-done':'ok','withdraw-cancelled':'dim','withdraw-failed':'bad','withdraw-build-error':'bad','withdraw-retry-armed':'warn' };

async function tick() {
  try {
    const r = await fetch('/api/status'); if (!r.ok) throw 0; const d = await r.json();
    const s = d.status;
    Q('netinfo').textContent = 'شبکه: ' + d.net + ' | حالت: ' + d.mode + ' | pid: ' + (s ? s.pid : '—') +
      ' | uptime: ' + (s ? (s.uptimeSec/3600).toFixed(1) + ' ساعت' : '—') + ' | نسخه: ' + (s ? s.version : '—');
    if (!s) { Q('hb').textContent='برنامه اجرا نیست'; Q('hb').className='v bad'; }
    else {
      const hb = Q('hb');
      hb.textContent = s.fresh ? 'زنده ✓' : 'کهنه ⚠'; hb.className = 'v ' + (s.fresh ? 'ok' : 'bad');
      Q('hbAge').textContent = 'آخرین ضربان: ' + s.heartbeatAge + ' ثانیه پیش';
      const ws = Q('ws');
      ws.textContent = s.wsAlive + ' / ' + s.wsTarget; ws.className = 'v ' + (s.wsAlive === s.wsTarget ? 'ok' : 'bad');
      Q('wsMsg').textContent = 'پیام‌ها: ' + s.wsMsgCount + ' | آخرین: ' + (s.lastWsMsgAt ? Math.round((Date.now()-s.lastWsMsgAt)/1000) + 's پیش' : '—');
      Q('pool').textContent = s.pools || '—';
      Q('poolItems').textContent = 'BOC آماده: ' + (s.poolItems || 0);
      const b = Q('burst');
      b.textContent = (s.burst && s.burst !== 'idle') ? 'شلیک!' : 'آماده'; b.className = 'v ' + ((s.burst && s.burst !== 'idle') ? 'warn' : 'ok');
      Q('events').textContent = 'کل رویدادها: ' + s.events;
    }
    Q('aggN').textContent = d.agg.bursts;
    Q('aggD').textContent = d.agg.fired + ' درخواست | ok ' + d.agg.ok + ' | 429: ' + d.agg.rl429 + (d.agg.rl429 ? ' ⚠' : ' ✓');
    Q('wr').textContent = d.agg.wins + ' ✅ / ' + d.agg.refires + ' 🔁';
    const rr = s && s.rpcRates ? s.rpcRates : null;
    Q('rpc').textContent = rr ? (rr.ta + ' / ' + rr.tc) : '—';
    // مأموریت‌های برداشت فعال
    const wj = d.withdraw || { active: [], history: [] };
    const act = wj.active || [];
    Q('wjobs').querySelector('tbody').innerHTML = act.length
      ? act.map(j => '<tr><td><b>' + esc(j.asset) + '</b> از ' + esc(j.walletId) + '/' + esc(j.version) +
          ' — وضعیت: <span class="' + (j.state==='done'?'ok':j.state==='armed'?'vi':j.state==='firing'?'warn':'dim') + '">' + esc(wstate(j.state)) + '</span>' +
          ' | تلاش: ' + j.attempts + ' | ارسال ok/429/err: ' + j.firedOk + '/' + j.firedRl + '/' + j.firedErr +
          (j.lastError ? ' | <span class="bad">خطا: ' + esc(j.lastError) + '</span>' : '') +
          ' <button class="cxl" data-id="' + esc(j.id) + '" onclick="cancelJob(this.dataset.id)">لغو</button></td></tr>').join('')
      : '<tr><td class="dim">مأموریت فعالی نیست — برای برداشت توکن/NFT از دکمه‌های جدول پایین استفاده کنید.</td></tr>';
    renderWallets(d);
    const tb = document.querySelector('#feed tbody');
    tb.innerHTML = d.events.length
      ? d.events.map((e) => '<tr><td class="mono ' + (COLOR[e.type] || '') + '">' + esc(fmtEv(e)) + '</td></tr>').join('')
      : '<tr><td class="dim">هنوز رویدادی نیست…</td></tr>';
  } catch (e) {
    // خطا را «دیدنی» می‌کنیم — پنل هرگز بی‌صدا خط تیره نشان نمی‌دهد (درسِ باگ ۲۰۲۶-۱۲-۰۵)
    try { Q('netinfo').textContent = 'خطای به‌روزرسانی پنل: ' + (e && e.message ? e.message : e); } catch (e2) {}
  }
}

function wstate(s) { return { arming:'در حال ساخت BOC', armed:'مسلح — منتظر واریز', firing:'در حال شلیک!', checking:'بررسی نتیجه…', done:'موفق ✅', cancelled:'لغو شد', failed:'ناکام — متوقف', error:'خطا' }[s] || s; }

function renderWallets(d) {
  const el = document.querySelector('#wallets tbody');
  Q('balstate').innerHTML = (d.balancePaused
    ? '<span class="paused">⏸ پولینگ موجودی در لحظهٔ انفجار مکث کرد — بلافاصله بعد از انفجار ادامه می‌یابد</span>'
    : '<span class="sec">به‌روزرسانی: TON هر ' + BALTON + ' ثانیه • جتون هر ' + BALJET + ' ثانیه • NFT هر ' + BALNFT + ' ثانیه (هر آدرس یک درخواست برای هر بخش) — در لحظهٔ انفجار مکث می‌کند.</span>')
    + ' <button class="rf" onclick="refreshAll()">🔄 بروزرسانی همه</button>'
    + '<span class="dim sec" id="rfnote"></span>';
  WCMDS = {}; WIDX = 0;
  const bal = d.balances && d.balances.byAddr || {};
  let html = '';
  for (const w of (d.wallets||[])) {
    let rows = '';
    for (const v of Object.keys(w.versions||{})) {
      const addr = w.versions[v];
      const b = bal[addr.friendly];
      const locked = (w.fire||[]).indexOf(v) < 0;
      let cell = '<div class="jrow"><span class="mono">' + esc(addr.friendly.slice(0,10)) + '…' + esc(addr.friendly.slice(-6)) + (locked ? ' <span class="warn" title="شلیک از این نسخه در config قفل است">🔒قفل</span>' : '') + '</span>' +
        ' <button class="rf" title="تازه‌سازی فوری همین آدرس (TON + جتون + NFT)" data-a="' + esc(addr.friendly) + '" onclick="refreshAddr(this.dataset.a)">↻</button>' +
        (b ? ' <span class="dim sec">' + ageStr(b.atTon) + '</span>' : '') + '</div>';
      if (!b) cell += '<div class="dim sec">…</div>';
      else {
        cell += '<div>TON: <b>' + (b.ton ? fmtTon(b.ton.balance) : '—') + '</b>' + (b.err ? ' <span class="bad sec">'+esc(b.err)+'</span>' : '') + '</div>';
        for (const j of (b.jettons||[])) {
          if (j.balance > 0) cell += '<div class="jrow"><span class="badge">' + esc(j.symbol) + ': <b>' + esc(fmtTok(j.balance, j.decimals)) + '</b></span>' +
            '<button class="wdr" onclick="doWithdraw(' + regCmd({walletId:w.id, version:v, kind:'jetton', master:j.master, jettonWallet:j.wallet, symbol:j.symbol, decimals:j.decimals, balance:j.balance}) + ')">برداشت</button></div>';
        }
        for (const n of (b.nfts||[])) {
          cell += '<div class="jrow"><span class="badge">🖼 ' + esc(n.name) + (n.collection? ' <span class="dim">('+esc(n.collection)+')</span>':'') + '</span>' +
            '<button class="wdr" onclick="doWithdraw(' + regCmd({walletId:w.id, version:v, kind:'nft', nft:n.address, name:n.name}) + ')">برداشت</button></div>';
        }
        if (!(b.jettons||[]).length && !(b.nfts||[]).length) cell += '<div class="dim sec">جتون/NFT: ندارد (' + ageStr(b.atJetton) + ')</div>';
        else cell += '<div class="dim sec">جتون ' + ageStr(b.atJetton) + ' • NFT ' + ageStr(b.atNft) + '</div>';
      }
      rows += '<tr><td>' + esc(w.id) + ' <span class="dim">(' + w.words + 'ک)</span></td><td class="dim">' + esc(v) + '</td><td>' + cell + '</td></tr>';
    }
    html += rows || '<tr><td>' + esc(w.id) + '</td><td class="bad" colspan="2">آدرس‌سازی ناموفق: ' + esc(w.error||'؟') + '</td></tr>';
  }
  el.innerHTML = html || '<tr><td class="dim">ولتی تعریف نشده…</td></tr>';
}

var WCMDS = {}, WIDX = 0;
function regCmd(cmd) { WIDX++; WCMDS[WIDX] = cmd; return WIDX; }

async function doWithdraw(idx) {
  var cmd = WCMDS[idx]; if (!cmd) return;
  var what = cmd.kind === 'nft' ? ('NFT «' + (cmd.name||'') + '»') : ('توکن ' + (cmd.symbol||'') + ' (' + fmtTok(cmd.balance, cmd.decimals) + ')');
  if (!confirm('برداشت ' + what + ' از ' + cmd.walletId + '/' + cmd.version + ' فعال شود؟\\n(10 BOC ساخته می‌شود؛ لحظهٔ واریز TON بعدی موازی با شلیک اصلی شلیک می‌کند؛ شلیک اصلی TON خاموش نمی‌شود)')) return;
  var r = await fetch('/api/withdraw', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(cmd) });
  alert(r.ok ? '✅ فرمان برداشت ثبت شد — مأموریت در جدول «مأموریت‌های فعال» دیده می‌شود.' : '❌ ثبت فرمان ناموفق: ' + r.status);
}
async function cancelJob(id) {
  if (!confirm('مأموریت ' + id + ' لغو شود؟')) return;
  var r = await fetch('/api/cancel', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({jobId:id}) });
  alert(r.ok ? 'مأموریت لغو شد.' : 'لغو ناموفق: ' + r.status);
}

function fmtEv(e){
  const t = new Date(e.ts).toLocaleTimeString('en-GB');
  const f=(x,n=4)=>(x/1e9).toFixed(n);
  switch(e.type){
    case 'deposit': return t+' | DEPOSIT '+e.walletId+'/'+e.version+' via '+e.source+(e.detail&&e.detail.value?(' '+f(e.detail.value)+' TON'):'');
    case 'withdrawn': return t+' | WIN '+e.walletId+'/'+e.version+' detect->settle '+e.latencyMs+'ms';
    case 'refire': return t+' | REFIRE#'+e.refire+' '+e.walletId+'/'+e.version+' left '+f(e.balance||0)+' TON';
    case 'burst-summary': return t+' | BURST '+e.key+' '+(e.fired.TA+e.fired.TC)+'req (TA='+e.fired.TA+' TC='+e.fired.TC+') ok='+(e.ok.TA+e.ok.TC)+' 429='+(e.rl.TA+e.rl.TC)+(e.aborted?' ABORTED':'');
    case 'burst-abort': return t+' | ABORT '+e.key+' (stale seqno)';
    case 'ws-dead-warning': return t+' | WS-DEAD — poll fallback active';
    case 'pool-error': return t+' | POOL-ERR '+e.tag+': '+e.err;
    case 'no-withdrawal': return t+' | MISS '+e.walletId+'/'+e.version;
    case 'ready': return t+' | READY '+e.addresses+' addrs / '+e.wallets+' wallets, burst '+e.burst.ta+'+'+e.burst.tc+'rps x '+(e.burst.ms/1000)+'s';
    case 'withdraw-arm': return t+' | WDR-ARM '+(e.asset||'')+' on '+e.walletId+'/'+e.version;
    case 'withdraw-armed': return t+' | WDR-READY '+(e.asset||'')+' '+e.walletId+'/'+e.version+' — '+e.bocs+' BOC built';
    case 'withdraw-fire': return t+' | WDR-FIRE '+(e.asset||'')+' '+e.walletId+'/'+e.version+' attempt#'+e.attempts+' ('+e.trigger+')';
    case 'withdraw-done': return t+' | WDR-DONE OK '+(e.asset||'')+' '+e.walletId+'/'+e.version+' after '+e.attempts+' attempt(s)';
    case 'withdraw-cancelled': return t+' | WDR-CANCEL '+(e.asset||'')+' '+e.walletId+'/'+e.version;
    case 'withdraw-failed': return t+' | WDR-FAILED '+(e.asset||'')+' '+e.walletId+'/'+e.version+' after '+e.attempts+' attempts';
    case 'withdraw-build-error': return t+' | WDR-BUILD-ERR '+(e.err||'');
    case 'withdraw-retry-armed': return t+' | WDR-RETRY-ARMED '+(e.asset||'')+' attempt#'+e.attempts+' failed — stays armed';
    default: return t+' | '+e.type;
  }
}
tick(); setInterval(tick, 2000);
</script></body></html>`;

// ---------- احراز هویت ----------
const TOKEN = String(PANEL.token || '');
function authed(req) {
  if (!TOKEN) return true; // توکن خالی => فقط localhost پیشنهاد می‌شود
  const url = new URL(req.url, 'http://x');
  if (url.searchParams.get('token') === TOKEN) return true;
  const h = req.headers.cookie || '';
  const m = /(?:^|;\s*)sniper_token=([^;]+)/.exec(h);
  return !!(m && m[1] === TOKEN);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/withdraw' && req.method === 'POST') {
    if (!authed(req)) { res.writeHead(401); res.end('unauthorized'); return; }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 20000) req.destroy(); });
    req.on('end', () => {
      try {
        const cmd = JSON.parse(body);
        cmd.action = 'arm';
        if (!cmd.walletId || !cmd.version) throw new Error('walletId/version لازم است');
        if (cmd.kind !== 'jetton' && cmd.kind !== 'nft') throw new Error('kind نامعتبر');
        const f = writeCmd(cmd);
        console.log(`[PANEL] فرمان برداشت ثبت شد: ${cmd.kind} ${cmd.symbol || cmd.name || ''} روی ${cmd.walletId}/${cmd.version} => ${f}`);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, err: String(e.message || e) }));
      }
    });
    return;
  }
  // تازه‌سازی دستی موجودی — «addr» خالی یعنی همهٔ آدرس‌ها.
  // فقط موعدها صفر می‌شوند؛ خودِ پولینگ با همان دروازهٔ نرخ (minGapMs) می‌خواند
  // ⇒ دکمهٔ پنل هم سیل درخواست نمی‌سازد.
  if (url.pathname === '/api/refresh' && req.method === 'POST') {
    if (!authed(req)) { res.writeHead(401); res.end('unauthorized'); return; }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 2000) req.destroy(); });
    req.on('end', () => {
      try {
        let addr = null;
        try { addr = JSON.parse(body || '{}').addr || null; } catch (e) { addr = null; }
        const reset = (rec) => { rec.atTon = 0; rec.atJetton = 0; rec.atNft = 0; rec.errUntil = 0; rec.fails = 0; };
        if (addr) {
          const rec = balances.byAddr[addr];
          if (rec) reset(rec);
          forceUntil = Date.now() + 15000;
        } else {
          for (const k of Object.keys(balances.byAddr)) reset(balances.byAddr[k]);
          forceUntil = Date.now() + 60000;
        }
        console.log(`[PANEL] بروزرسانی دستی موجودی: ${addr || 'همهٔ آدرس‌ها'}`);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, addr, until: forceUntil }));
      } catch (e) {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, err: String(e.message || e) }));
      }
    });
    return;
  }
  if (url.pathname === '/api/cancel' && req.method === 'POST') {
    if (!authed(req)) { res.writeHead(401); res.end('unauthorized'); return; }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 2000) req.destroy(); });
    req.on('end', () => {
      try {
        const cmd = JSON.parse(body);
        writeCmd({ action: 'cancel', jobId: String(cmd.jobId || '') });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(400); res.end(JSON.stringify({ ok: false }));
      }
    });
    return;
  }
  if (url.pathname === '/api/status') {
    if (!authed(req)) { res.writeHead(401); res.end('unauthorized'); return; }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(apiPayload()));
    return;
  }
  // صفحهٔ اصلی
  if (TOKEN && url.searchParams.get('token') === TOKEN) {
    res.setHeader('Set-Cookie', 'sniper_token=' + TOKEN + '; Path=/; HttpOnly; SameSite=Lax');
  }
  if (!authed(req)) {
    res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><body style="background:#0e1116;color:#d7dde5;font-family:Tahoma;padding:40px">' +
      '<h2>دسترسی به پنل نیازمند توکن است</h2><p>آدرس درست: <code>http://HOST:PORT/?token=XXXX</code> — توکن در config بخش PANEL است.</p></body></html>');
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(PAGE);
});

const HOST = PANEL.host || '0.0.0.0';
server.listen(PANEL.port, HOST, () => {
  // نشانی «قابل بازکردن» — نه 0.0.0.0؛ با توکن کامل تا کاربر مستقیم باز کند و صفحه خالی نبیند
  let lanIp = '127.0.0.1';
  try {
    const os = require('os');
    for (const [, list] of Object.entries(os.networkInterfaces())) {
      for (const ni of list || []) {
        if (ni.family === 'IPv4' && !ni.internal) { lanIp = ni.address; break; }
      }
      if (lanIp !== '127.0.0.1') break;
    }
  } catch (e) { /* پیش‌فرض localhost */ }
  const full = `http://${lanIp}:${PANEL.port}/?token=${TOKEN || '(توکن خالی — بدون توکن باز می‌شود)'}`;
  console.log('پنل کنترل آماده است — این نشانی را در مرورگر باز کنید:');
  console.log(`  ${full}`);
  console.log('  (همین نشانی کافی است؛ اگر فقط http://IP:PORT باز کنید صفحه «توکن لازم است» می‌بینید)');
  console.log('منبع: logs/status.json + tail لاگ + runtime/withdraw-jobs.json — فرمان‌ها با فایل به برنامه می‌رسند؛ صفر اثر روی مسیر داغ.');
});
