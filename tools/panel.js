/**
 * tools/panel.js — پنل کنترل و وضعیت ton-sniper (نسخهٔ ۲)
 *
 * چیدمان صفر-اثر (پاسخ به «هیچ چیز نباید روی کار اصلی تاخیر/خلل بگذارد»):
 *  • پنل یک پروسهٔ کاملاً جدا است؛ با برنامه فقط از طریق «فایل» حرف می‌زند:
 *      - می‌خواند:  logs/status.json (ضربان برنامه) + tail لاگ + runtime/withdraw-jobs.json
 *      - می‌نویسد: runtime/cmd/*.json  (فرمان برداشت توکن/NFT و لغو مأموریت)
 *  • پرس‌وجوی موجودی (TON/جتون/NFT) خودِ پنل انجام می‌دهد، نه برنامهٔ اصلی؛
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
const { createStreamManager } = require('./panel-stream');
const { Traffic, readTraffic, setTraffic } = require('../src/lib/traffic');

const PANEL = (cfg.PANEL && cfg.PANEL.port) ? cfg.PANEL : { host: '0.0.0.0', port: 8899, token: '' };
// همان تقسیم بین سرورها (SNIPER_WALLETS): پنل هر نمونه فقط ولت‌های همان نمونه را نشان می‌دهد
const SHARD = String(process.env.SNIPER_WALLETS || '').split(',').map((x) => x.trim()).filter(Boolean);
if (SHARD.length) cfg.WALLETS = cfg.WALLETS.filter((w) => SHARD.includes(w.id));
// روی Railway/هر PaaS، پورت را پلتفرم با env PORT می‌دهد و ترافیک فقط به همان پورت می‌رسد.
// روی VPS معمولی (بدون PORT) همان PANEL.port استفاده می‌شود — رفتار قبلی دست‌نخورده.
const PORT = Number(process.env.PORT) || PANEL.port;
const HOST = process.env.PANEL_HOST || PANEL.host || '0.0.0.0';
const LOGDIR = path.join(__dirname, '..', 'logs');
const RUNTIME = path.join(__dirname, '..', 'runtime');
const CMDDIR = path.join(RUNTIME, 'cmd');
const STATUS = path.join(LOGDIR, 'status.json');
const WJOBS = path.join(RUNTIME, 'withdraw-jobs.json');
try { fs.mkdirSync(LOGDIR, { recursive: true }); fs.mkdirSync(RUNTIME, { recursive: true }); } catch (e) { /* */ }
// ارسال مداوم (پروسهٔ فرزند tools/stream.js) — پنل خودش هیچ درخواستی به شبکه نمی‌زند
//  پنجرهٔ زنده: پنل رخدادهای «ارسال مداوم» را ضبط می‌کند؛ رخدادهای خود موتور
//  (شلیک/خواندن) را فرایند watchtower در همان فایل می‌نویسد — هر دو در حالت خاموش صفر هزینه‌اند.
const traffic = new Traffic({ enabledByEnv: process.env.SNIPER_TRAFFIC === '1' });
traffic.refresh();
const streams = createStreamManager({ root: path.join(__dirname, '..'), logDir: LOGDIR, cfg, traffic });

const BAL = {
  // ۰ = کاملاً خاموش: پنل هیچ درخواست موجودی/جتون/NFT نمی‌زند (فقط وضعیت و لاگ‌ها)
  off: Number(PANEL.balanceRefreshSec) === 0,
  //  توکن/NFT از TONAPI خوانده می‌شود (گران) ⇒ پیش‌فرض هر ۳۰ دقیقه و حداکثر ۸ آدرس در هر تیک
  tokenSec: Number(PANEL.balanceTokenSec) || 1800,
  tokenPerTick: Math.max(0, PANEL.balanceTokenPerTick === undefined ? 8 : Number(PANEL.balanceTokenPerTick)),
  //  تازه‌سازی موجودی: SNIPER_BALANCE_SEC از env (پیش‌فرض همان config)
  refreshSec: Number(process.env.SNIPER_BALANCE_SEC) > 0
    ? Number(process.env.SNIPER_BALANCE_SEC)
    : (Number(PANEL.balanceRefreshSec) > 0 ? Number(PANEL.balanceRefreshSec) : 60),
  slices: Math.max(1, PANEL.balanceSlices || 3),
  keys: (PANEL.balanceKeys || []), // شناسه‌های کلید TONAPI برای پنل (خالی = همه)
};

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

// ---------- پولینگ موجودی (با مکث در لحظهٔ انفجار) ----------
//  ⚠ این تعریف باید *قبل* از IIFE پایین باشد: با «۰ ولت» (دیپلوی بدون config واقعی)
//  حلقه هیچ await ندارد و اجرا به‌صورت همگام به balances.version می‌رسد؛ اگر بعد تعریف شود
//  ReferenceError (TDZ) می‌دهد و پنل کرش می‌کند.
const balances = { version: 0, ts: 0, byAddr: {} }; // byAddr[friendly] = {ton, jettons:[], nfts:[], at}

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
  console.log(`پنل: ${walletsView.length} ولت شناخته شد — ` +
    (BAL.off ? 'پولینگ موجودی خاموش است (PANEL.balanceRefreshSec=0)' : `پولینگ موجودی هر ${BAL.refreshSec}s در ${BAL.slices} نوبت`));
  balances.version = 0; // شروع پولینگ
  //  ⚠ pollTick را همگام صدا نمی‌زنیم: با «۰ ولت» هیچ await‌ای قبلش نبود و متغیرهای
  //  پایین‌ترِ فایل (let polling/pollCursor) هنوز مقدار نگرفته‌اند → ReferenceError/TDZ.
  setImmediate(() => { pollTick().catch(() => {}); });
})();

let pollCursor = 0;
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

// —— موجودی TON از Toncenter (۳۲ کلید، سقف بالا) — TONAPI فقط برای توکن/NFT ——
const TC_KEYS = (cfg.TONCENTER_KEYS || [])
  .filter((k) => k && (k.net === 'both' || k.net === cfg.NETWORK))
  .map((k) => k.key);
let tcIdx = 0;
let tokenCalls = 0;   // سقف درخواست TONAPI در هر تیک

async function tcBalance(raw) {
  const n = Math.max(1, TC_KEYS.length);
  let lastErr = null;
  for (let t = 0; t < n; t++) {
    const key = TC_KEYS[tcIdx++ % n];
    try {
      const r = await axios.post(cfg.endpoints.toncenterRPC,
        { id: 1, jsonrpc: '2.0', method: 'getAddressBalance', params: { address: raw } },
        { headers: key ? { 'X-API-Key': key } : {}, timeout: 8000, validateStatus: () => true });
      if (r.status === 429 || r.status === 403 || r.status >= 300) { lastErr = new Error('tc ' + r.status); continue; }
      if (r.data && r.data.ok) return Number(r.data.result) || 0;
      if (r.data && r.data.error) { lastErr = new Error('tc ' + ((r.data.error && (r.data.error.message || r.data.error.code)) || '?')); continue; }
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('toncenter unreachable');
}

async function pollAddr(view, v, entry) {
  const addr = view.versions[v];
  const rec = balances.byAddr[addr.friendly] || (balances.byAddr[addr.friendly] = { at: 0, ton: null, jettons: [], nfts: [], err: null });
  try {
    // ۱) موجودی TON از Toncenter (کلیدهای زیاد و سقف بالا) — اگر نشد TONAPI پشتیبان
    let bal = null;
    try { bal = await tcBalance(addr.raw); } catch (e) { bal = null; }
    if (bal === null) {
      const rawTa = addr.raw.replace(':', '%3A');
      const info = await tonapiGet('/accounts/' + rawTa);
      rec.ton = info ? { balance: Number(info.balance || 0), status: info.status } : null;
    } else {
      rec.ton = { balance: bal, status: 'active' };
    }
    // ۲) توکن/NFT فقط سر موعد و فقط برای آدرسی که موجودی TON دارد (TONAPI گران است)
    const dueTokens = (Date.now() - (rec.jetAt || 0) > BAL.tokenSec * 1000) &&
                      rec.ton && rec.ton.balance > 0 && tokenCalls < BAL.tokenPerTick;
    if (dueTokens) {
      tokenCalls++;
      const raw = addr.raw.replace(':', '%3A');
      try {
        const jt = await tonapiGet('/accounts/' + raw + '/jettons?limit=1000');
        // فیلد پاسخ طبق داکیومنت «balances» است
        rec.jettons = ((jt && (jt.balances || jt.jettons)) || []).map((x) => ({
          balance: Number(x.balance || 0),
          symbol: x.jetton && (x.jetton.symbol || x.jetton.name) || '?',
          decimals: Number(x.jetton && x.jetton.decimals) || 0,
          master: x.jetton && x.jetton.address || null,
          wallet: x.wallet_address && x.wallet_address.address || null,
          name: x.jetton && x.jetton.name || null,
          image: x.jetton && x.jetton.image || null,
        })).filter((x) => x.balance > 0);
      } catch (e) { rec.jettons = rec.jettons || []; }
      try {
        const nf = await tonapiGet('/accounts/' + raw + '/nfts?indirect_ownership=false&limit=1000');
        rec.nfts = (nf && nf.nft_items || []).map((x) => ({
          address: x.address,
          name: (x.metadata && (x.metadata.name || x.metadata['name'])) || 'NFT',
          image: x.metadata && x.metadata.image || null,
          collection: x.collection && x.collection.name || null,
        }));
      } catch (e) { rec.nfts = rec.nfts || []; }
      rec.jetAt = Date.now();
    }
    rec.at = Date.now();
    rec.err = null;
  } catch (e) {
    rec.err = String(e.message || e).slice(0, 80);
    rec.at = Date.now();
  }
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

async function pollTick() {
  if (polling) return;
  polling = true;
  tokenCalls = 0;
  try {
    const st = readStatus();
    mergeAddrState(st);            // موجودی/seqno از استریم (بدون درخواست)
    if (!burstActive(st)) {
      const urgent = recentActiveAddrs(); // آدرس‌های فعال اخیر => تازه‌سازی فوری
      // فقط یک نوبت از کل آدرس‌ها را هر بار تازه می‌کنیم (سربار کم؛ مکث در انفجار)
      const todo = [];
      const stale = [];
      for (const view of walletsView) {
        for (const v of Object.keys(view.versions)) {
          const addr = view.versions[v];
          const rec = balances.byAddr[addr.friendly];
          const old = !rec || Date.now() - (rec.at || 0) > BAL.refreshSec * 1000;
          if (old) stale.push([view, v]);
          else if (urgent.has(addr.friendly) && Date.now() - (rec.at || 0) > 4000) todo.push([view, v]);
        }
      }
      const slice = stale.slice(0, Math.max(1, Math.ceil(stale.length / BAL.slices)));
      todo.push(...slice);
      await Promise.all(todo.map(([view, v]) => pollAddr(view, v)));
    }
  } catch (e) { /* حلقهٔ بعدی */ }
  balances.ts = Date.now();
  polling = false;
}
// تیک ۵ ثانیه‌ای: نشانی‌های کهنه (>۶۰ثانیه) در هر تیک فقط ۱/۳شان تازه می‌شوند
// و آدرس‌های دارای رویداد تازه (واریز/شلیک) فوری — میانگین: کمتر از ۱ درخواست بر ثانیه
setInterval(() => { if (!BAL.off) pollTick().catch(() => {}); }, 5000).unref();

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
function tailFromFile(file, bytes = 262144, max = 200) { // [fix 2026-12-20] Buffer.alloc(NaN) => events خالی همیشگی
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

/**
 * موجودی‌ها را با «حافظهٔ زندهٔ» واتچ‌تاور (status.addrState) ادغام می‌کند.
 * چرا: اصل کاری «درخواست فقط در بوت» است؛ بعد از آن seqno/موجودی از استریم Toncenter می‌آید.
 * پنل مقدار استریم را نشان می‌دهد و REST فقط برای آدرس‌هایی می‌زند که هیچ داده‌ای ندارند.
 */
function mergeAddrState(status) {
  const st = status && status.addrState;
  if (!st) return 0;
  let n = 0;
  for (const view of walletsView) {
    for (const v of Object.keys(view.versions || {})) {
      const a = view.versions[v];
      const live = st[a.raw];
      if (!live) continue;
      const rec = balances.byAddr[a.friendly] || (balances.byAddr[a.friendly] = { at: 0, ton: null, jettons: [], nfts: [], err: null });
      if (live.balance !== null && live.balance !== undefined && (!rec.ton || live.at > (rec.at || 0))) {
        rec.ton = { balance: Number(live.balance), status: 'stream' };
        rec.at = live.at || Date.now();
        n++;
      }
      if (live.seqno !== null && live.seqno !== undefined) rec.seqno = live.seqno;
      if (live.status) rec.accStatus = live.status;      // active | uninit | nonexist | frozen
    }
  }
  return n;
}

function apiPayload() {
  const status = readStatus();
  mergeAddrState(status);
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
    withdraw: readWJobs(), mode: cfg.MODE, panelVersion: '2.0',
  };
}

// ---------- رندر رویداد ----------
/** فقط URLهای https مجاز را به href می‌دهد (جلوگیری از تزریق طرح‌های خطرناک) */
function safeHref(u) { return /^https:\/\/[a-z0-9.-]+(\/|$)/i.test(String(u)) ? String(u) : '#'; }

/** رویدادهای مهم لاگ (واریز/انفجار/برداشت/شکست) + آدرس قابل‌کلیک */
function readEvents(n) {
  const file = path.join(LOGDIR, 'watchtower-' + cfg.NETWORK + '.jsonl');
  const keep = new Set(['deposit', 'deposit-ack', 'deposit-locked', 'withdrawn', 'no-withdrawal',
    'refire', 'burst-summary', 'burst-abort', 'ws-degraded', 'ws-recovered', 'ws-dead-warning',
    'withdraw-done', 'withdraw-failed', 'withdraw-arm', 'withdraw-armed', 'withdraw-fire',
    'ready', 'pools-ready', 'pool-error', 'seqno-changed', 'seqno-refresh']);
  const all = tailJsonl(file);
  const picked = all.filter((r) => keep.has(r.type)).slice(-Math.max(1, Math.min(500, n)));
  const rows = picked.map((r) => {
    const w = walletsView.find((x) => x.id === r.walletId);
    const a = w && w.versions && w.versions[r.version];
    return { ...r, friendly: a ? a.friendly : '' };
  }).reverse();
  //  اگر خالی بود، دقیقاً بگو چرا (فایل نیست؟ هست ولی هیچ واقعهٔ مهمی ثبت نشده؟)
  let hint = '';
  if (!rows.length) {
    let exists = false, size = 0;
    try { const st = fs.statSync(file); exists = true; size = st.size; } catch (e) {}
    const count = {};
    for (const r of all) count[r.type] = (count[r.type] || 0) + 1;
    const summary = Object.entries(count).sort((a, b) => b[1] - a[1]).slice(0, 8)
      .map(([k, v]) => `${k}×${v}`).join(' · ') || '—';
    hint = !exists
      ? `فایل رویدادها ساخته نشده: ${file} — یعنی واتچ‌تاور هنوز چیزی ثبت نکرده (یا بالا نیامده).`
      : `فایل هست (${(size / 1024).toFixed(1)}KB، ${all.length} خط) ولی هنوز واریز/شلیک/برداشتی ثبت نشده. توزیع خط‌های آخر: ${summary}`;
  }
  return { rows, hint, file, total: all.length };
}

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
  .nav { display:flex; gap:14px; flex-wrap:wrap; margin:6px 0 12px; font-size:12px; }
  .nav a { color:var(--blue,#58a6ff); text-decoration:none; background:#161b22; border:1px solid #30363d; padding:4px 10px; border-radius:6px; }
  .nav a:hover { background:#21262d; }
  a { color:var(--blue,#58a6ff); }
</style></head><body>
<h1>🎯 ton-sniper — پنل کنترل</h1>
<div class="nav">
  <a href="/dash">📊 داشبورد</a>
  <a href="/events" target="_blank" rel="noopener">📜 رویدادها (واریز/انفجار/برداشت)</a>
  <a href="/ws" target="_blank" rel="noopener">🔌 سلامت WS و کلیدها</a>
  <a href="/capture" target="_blank" rel="noopener" title="هر درخواست و پاسخ خام (کلیدها ماسک شده) — برای عیب‌یابی">🕵️ جعبهٔ سیاه (capture)</a>
  <a href="/healthz" target="_blank">❤️ healthz</a>
</div>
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

<h2>🔁 ارسال مداوم (stream) — ولت / نسخه / مقصد / نرخ</h2>
<div class="card">
  <div class="jrow">
    <span class="sec">ولت</span><select id="stW" onchange="syncVersions()"></select>
    <span class="sec">نسخه</span><select id="stV"></select>
    <span class="sec">مقصد</span><select id="stD"></select>
    <span class="sec">درخواست/ث</span><input id="stRate" type="number" min="1" max="200" value="20" style="width:64px;background:#0d1117;color:var(--txt);border:1px solid #30363d;border-radius:6px;padding:3px 6px">
    <span class="sec">سرویس</span><select id="stEp"><option value="tonapi">TONAPI</option><option value="toncenter">Toncenter</option><option value="both">هر دو</option></select>
    <select id="stMode" title="chain = seqno واقعی از شبکه (پروداکشن) | load = فقط تست نرخ"><option value="chain">chain</option><option value="load">load (تست)</option></select>
    <input id="stSeqno" type="number" min="0" placeholder="seqno (فقط load)" style="width:120px;background:#0d1117;color:var(--txt);border:1px solid #30363d;border-radius:6px;padding:3px 6px">
    <input id="stKeys" placeholder="کلیدهای TONAPI: T6,T4 (خالی=همه)" style="width:210px;background:#0d1117;color:var(--txt);border:1px solid #30363d;border-radius:6px;padding:3px 6px">
    <button class="wdr" onclick="startStream()">▶ شروع</button>
    <button class="cxl" onclick="stopAllStreams()">■ همه</button>
  </div>
  <table id="streams"><tbody><tr><td class="dim">جریانی فعال نیست…</td></tr></tbody></table>
  <div class="sec">BOCهای هر پیام با چرخش مقصدهای config × کامنت‌های انسانی ساخته می‌شوند؛ حالت <b>chain</b> برای هر پیام seqno تازه می‌گیرد (یکتا و معتبر) و <b>load</b> فقط نرخ/شبکه را می‌سنجد.
  ارسال با همان سقف کلیدهای برنامه انجام می‌شود (بدون 429). این بخش پروسهٔ جداست و روی مسیر داغ هیچ اثری ندارد. حداکثر ۳ جریان هم‌زمان.</div>
</div>

<h2>🔎 پنجرهٔ زندهٔ درخواست‌ها (اختیاری — خاموش = هزینهٔ صفر)</h2>
<div class="card">
  <div class="jrow">
    <button class="wdr" onclick="trafficSet('on')">▶ روشن‌کردن ثبت</button>
    <button class="cxl" onclick="trafficSet('off')">■ خاموش</button>
    <button class="cxl" onclick="trafficSet('clear')">🧹 پاک‌کردن</button>
    <span class="sec" id="trState">—</span>
  </div>
  <div class="sec">هر درخواست خروجی (شلیک، خواندن seqno، ارسال مداوم) + کد پاسخ + مدت (ms) — <b>فقط متادیتا، بدون بدنه و بدون ذخیرهٔ دائمی</b>. روشن‌کردن حداکثر ۲ ثانیه طول می‌کشد تا موتور ببیند؛ خاموش‌کردن فوری است.</div>
  <table id="trStats"><tbody><tr><td class="dim">—</td></tr></tbody></table>
  <table id="trEvents"><tbody><tr><td class="dim">—</td></tr></tbody></table>
</div>

<h2>👛 ولت‌ها و موجودی‌ها</h2>
<div class="sec" id="balstate">…</div>
<table id="wallets"><tbody><tr><td class="dim">در حال دریافت موجودی…</td></tr></tbody></table>

<h2>📡 جریان رویدادها</h2>
<table id="feed"><tbody><tr><td class="dim">در حال خواندن لاگ…</td></tr></tbody></table>

<script>
var BALREF = ${Math.max(5, BAL.refreshSec)}; var BALSLICE = ${BAL.slices};
var DESTN = ${(cfg.DEST && cfg.DEST.pool ? cfg.DEST.pool.length : 0)}; var STW = [];
var NETNAME = ${JSON.stringify(NET)};
const Q = (id) => document.getElementById(id);
const esc = (s) => String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
//  باگ واقعی (۲۰۲۶-۱۲): این تابع فقط در کد سرور تعریف شده بود ولی داخل اسکریپت مرورگر
//  صدا زده می‌شد ⇒ ReferenceError در renderWallets، کل tick() می‌ترکید و پنل هیچ چیزی
//  نشان نمی‌داد (نه ولت، نه موجودی، نه seqno). حالا داخل خودِ اسکریپت هم هست.
const safeHref = (u) => /^https:\\/\\/[a-z0-9.-]+(\\/|$)/i.test(String(u == null ? '' : u)) ? String(u) : '#';
const fmtTon = (n, d=4) => (n/1e9).toFixed(d);
const fmtTok = (n, dec) => { const v = Number(n||0)/Math.pow(10, dec||0); return v.toFixed(Math.min(9, dec||0)).replace(/\\.?0+$/,''); };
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
    fillStreamSelectors(d.wallets || []);
    renderStreams();
    renderTraffic();
    if (!trTimer) fetch('/api/traffic').then(r => r.ok ? r.json() : null).then(t => {
      // اگر قبلاً روشن شده بود، خودکار زنده بماند
      if (t && t.enabled && !trTimer) trTimer = setInterval(renderTraffic, 1500);
    }).catch(() => {});
    const tb = document.querySelector('#feed tbody');
    tb.innerHTML = d.events.length
      ? d.events.map((e) => '<tr><td class="mono ' + (COLOR[e.type] || '') + '">' + esc(fmtEv(e)) + '</td></tr>').join('')
      : '<tr><td class="dim">هنوز رویدادی نیست…</td></tr>';
  } catch (e) {
    // خطا را «دیدنی» می‌کنیم — پنل هرگز بی‌صدا خط تیره نشان نمی‌دهد (درسِ باگ ۲۰۲۶-۱۲-۰۵)
    try { Q('netinfo').textContent = 'خطای به‌روزرسانی پنل: ' + (e && e.message ? e.message : e); } catch (e2) {}
  }
}


// ---------- ارسال مداوم ----------
function syncVersions() {
  var w = STW.find(function (x) { return x.id === Q('stW').value; });
  var vsel = Q('stV'); var cur = vsel.value;
  var vs = (w && w.fire) ? w.fire : [];
  vsel.innerHTML = vs.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + '</option>'; }).join('');
  if (cur && vs.indexOf(cur) >= 0) vsel.value = cur;
  var dsel = Q('stD'); var dc = dsel.value;
  var opts = ['<option value="">چرخشی همهٔ مقصدها</option>'];
  for (var i = 0; i < DESTN; i++) opts.push('<option value="' + i + '">#' + i + '</option>');
  dsel.innerHTML = opts.join('');
  if (dc) dsel.value = dc;
}
function fillStreamSelectors(wallets) {
  if (!wallets || !wallets.length) return;
  if (STW.length === wallets.length && Q('stW').options.length) return;
  STW = wallets;
  var wsel = Q('stW'); var cur = wsel.value;
  wsel.innerHTML = wallets.map(function (w) { return '<option value="' + esc(w.id) + '">' + esc(w.id) + '</option>'; }).join('');
  if (cur) wsel.value = cur;
  syncVersions();
}
async function startStream() {
  if (!Q('stW').value || !Q('stV').value) { alert('اول ولت و نسخه را انتخاب کن'); return; }
  var cmd = { action: 'start', wallet: Q('stW').value, version: Q('stV').value,
              destIndex: Q('stD').value, rate: Number(Q('stRate').value) || 20,
              ep: Q('stEp').value, keys: Q('stKeys').value, mode: Q('stMode') ? Q('stMode').value : 'chain',
              seqno: Q('stSeqno') ? Q('stSeqno').value : '' };
  var r = await fetch('/api/stream', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cmd) });
  var j = {}; try { j = await r.json(); } catch (e) {}
  if (!r.ok || !j.ok) alert('❌ ' + (j.error || ('HTTP ' + r.status)));
  renderStreams();
}
async function stopStream(key) {
  await fetch('/api/stream', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'stop', key: key }) });
  renderStreams();
}
async function stopAllStreams() {
  if (!confirm('همهٔ جریان‌های ارسال مداوم متوقف شوند؟')) return;
  await fetch('/api/stream', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'stopAll' }) });
  renderStreams();
}
var trTimer = null;
async function trafficSet(action) {
  var r = await fetch('/api/traffic', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: action }) });
  var j = {}; try { j = await r.json(); } catch (e) {}
  if (!r.ok) { alert('❌ HTTP ' + r.status); return; }
  if (action === 'off') { if (trTimer) { clearInterval(trTimer); trTimer = null; } }
  renderTraffic();
  if (action === 'on' && !trTimer) trTimer = setInterval(renderTraffic, 1500);
}
function trBadge(st) {
  if (st == null) return '<span class="dim">—</span>';
  if (st === 429 || st === 403) return '<span class="bad">' + st + '</span>';
  if (st >= 200 && st < 300) return '<span class="ok">' + st + '</span>';
  if (st === 0) return '<span class="bad">خطا</span>';
  return '<span class="sec">' + st + '</span>';
}
async function renderTraffic() {
  try {
    var r = await fetch('/api/traffic?n=120'); if (!r.ok) return;
    var d = await r.json();
    if (Q('trState')) Q('trState').innerHTML = d.enabled ? '<span class="ok">● روشن</span> — کل ' + d.total + ' | ok ' + d.ok + ' | 429 ' + d.rl + ' | خطا ' + d.err : '<span class="dim">○ خاموش (هیچ چیزی ثبت نمی‌شود)</span>';
    if (Q('trStats')) Q('trStats').innerHTML = (d.stats || []).length
      ? '<tr><td class="dim">مسیر</td><td class="dim">تعداد</td><td class="dim">ok</td><td class="dim">429</td><td class="dim">خطا</td><td class="dim">میانگین ms</td></tr>' + d.stats.map(function (s) {
        return '<tr><td class="dim sec">' + esc(s.key) + '</td><td>' + s.n + '</td><td>' + s.ok + '</td><td>' + (s.rl ? '<span class="bad">' + s.rl + '</span>' : 0) + '</td><td>' + s.err + '</td><td>' + (s.avgMs == null ? '—' : s.avgMs) + '</td></tr>';
      }).join('') : '<tr><td class="dim">هنوز رخدادی نیست — اگر روشن کردی، ۲ ثانیه صبر کن یا یک شلیک/جریان راه بینداز.</td></tr>';
    if (Q('trEvents')) Q('trEvents').innerHTML = (d.events || []).length
      ? '<tr><td class="dim">ساعت</td><td class="dim">منبع</td><td class="dim">مسیر</td><td class="dim">پاسخ</td><td class="dim">ms</td><td class="dim">بایت</td></tr>' + d.events.map(function (e) {
        return '<tr><td class="dim">' + new Date(e.t).toLocaleTimeString('fa-IR') + '</td><td class="sec">' + esc(e.src) + '/' + esc(e.ep) + '</td><td class="dim sec">' + esc(e.p) + '</td><td>' + trBadge(e.st) + (e.e ? ' <span class="bad">' + esc(e.e) + '</span>' : '') + '</td><td>' + (e.ms == null ? '—' : e.ms) + '</td><td class="dim">' + (e.b || '—') + '</td></tr>';
      }).join('') : '<tr><td class="dim">—</td></tr>';
  } catch (e) {}
}
async function renderStreams() {
  try {
    var r = await fetch('/api/stream'); if (!r.ok) return;
    var d = await r.json();
    var rows = (d.streams || []).map(function (s) {
      var tail = (s.tail || []).map(function (l) { return esc(l); }).join('<br>');
      return '<tr><td><b>' + esc(s.wallet) + '/' + esc(s.version) + '</b><div class="dim sec">' + s.rate + '/s · ' + esc(s.ep) + ' · ' + esc(s.mode) + '</div></td>' +
        '<td>' + (s.alive ? '<span class="ok">در حال ارسال</span>' : '<span class="bad">متوقف (' + esc(s.exitCode) + ')</span>') +
        '<div class="dim sec">' + s.upSec + 's | بی‌حرکت ' + s.idleSec + 's</div></td>' +
        '<td class="mono" style="font-size:11px">' + (tail || '<span class="dim">…</span>') + '</td>' +
        '<td>' + (s.alive ? '<button class="cxl" data-k="' + esc(s.key) + '" onclick="stopStream(this.dataset.k)">توقف</button>' : '') + '</td></tr>';
    });
    document.querySelector('#streams tbody').innerHTML = rows.length
      ? rows.join('')
      : '<tr><td class="dim" colspan="4">جریانی فعال نیست…</td></tr>';
  } catch (e) { /* */ }
}

function wstate(s) { return { arming:'در حال ساخت BOC', armed:'مسلح — منتظر واریز', firing:'در حال شلیک!', checking:'بررسی نتیجه…', done:'موفق ✅', cancelled:'لغو شد', failed:'ناکام — متوقف', error:'خطا' }[s] || s; }

function renderWallets(d) {
  const el = document.querySelector('#wallets tbody');
  Q('balstate').innerHTML = d.balancePaused
    ? '<span class="paused">⏸ پولینگ موجودی در لحظهٔ انفجار مکث کرد — بلافاصله بعد از انفجار ادامه می‌یابد</span>'
    : '<span class="sec">به‌روزرسانی موجودی هر ' + BALREF + ' ثانیه در ' + BALSLICE + ' نوبت — در لحظهٔ انفجار مکث می‌کند</span>';
  WCMDS = {}; WIDX = 0;
  const bal = d.balances && d.balances.byAddr || {};
  let html = '';
  for (const w of (d.wallets||[])) {
    let rows = '';
    for (const v of Object.keys(w.versions||{})) {
      const addr = w.versions[v];
      const b = bal[addr.friendly];
      const locked = (w.fire||[]).indexOf(v) < 0;
      //  آدرس کامل، کلیک‌پذیر (تب جدید) — برای دیدن سابقه در Tonviewer
      const explorer = (NETNAME === 'mainnet' ? 'https://tonviewer.com' : 'https://testnet.tonviewer.com') + '/' + encodeURIComponent(addr.friendly);
      let cell = '<div class="mono"><a href="' + safeHref(explorer) + '" target="_blank" rel="noopener noreferrer" title="' + esc(addr.friendly) + '">'
        + esc(addr.friendly.slice(0,10)) + '…' + esc(addr.friendly.slice(-6)) + ' ↗</a>'
        + (locked ? ' <span class="warn" title="شلیک از این نسخه در config قفل است">🔒قفل</span>' : '') + '</div>';
      if (!b) cell += '<div class="dim sec">…</div>';
      else {
        cell += '<div>TON: <b>' + (b.ton ? fmtTon(b.ton.balance) : '—') + '</b>'
          + (b.ton && b.ton.status === 'stream' ? ' <span class="sec" title="از استریم Toncenter — بدون درخواست REST">⚡</span>' : '')
          + (b.seqno !== undefined && b.seqno !== null ? ' <span class="dim sec">seqno ' + esc(b.seqno) + '</span>' : '')
          + (b.accStatus ? ' <span class="' + (b.accStatus === 'active' ? 'sec' : 'dim') + '">' + esc(b.accStatus) + '</span>' : '')
          + (b.err ? ' <span class="bad sec">'+esc(b.err)+'</span>' : '') + '</div>';
        for (const j of (b.jettons||[])) {
          if (j.balance > 0) cell += '<div class="jrow"><span class="badge">' + esc(j.symbol) + ': <b>' + esc(fmtTok(j.balance, j.decimals)) + '</b></span>' +
            '<button class="wdr" onclick="doWithdraw(' + regCmd({walletId:w.id, version:v, kind:'jetton', master:j.master, jettonWallet:j.wallet, symbol:j.symbol, decimals:j.decimals, balance:j.balance}) + ')">برداشت</button></div>';
        }
        for (const n of (b.nfts||[])) {
          cell += '<div class="jrow"><span class="badge">🖼 ' + esc(n.name) + (n.collection? ' <span class="dim">('+esc(n.collection)+')</span>':'') + '</span>' +
            '<button class="wdr" onclick="doWithdraw(' + regCmd({walletId:w.id, version:v, kind:'nft', nft:n.address, name:n.name}) + ')">برداشت</button></div>';
        }
        if (!(b.jettons||[]).length && !(b.nfts||[]).length) cell += '<div class="dim sec">جتون/NFT: ندارد</div>';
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
/** توکن کنترل از راه دور (بات ناوگان) — هدر x-ctl-token */
function ctlAuthed(req) {
  const t = (cfg.PANEL && cfg.PANEL.ctlToken) || '';
  return !!t && String(req.headers['x-ctl-token'] || '') === t;
}

function authed(req) {
  if (!TOKEN) return true; // توکن خالی => فقط localhost پیشنهاد می‌شود
  const url = new URL(req.url, 'http://x');
  if (url.searchParams.get('token') === TOKEN) return true;
  const h = req.headers.cookie || '';
  const m = /(?:^|;\s*)sniper_token=([^;]+)/.exec(h);
  return !!(m && m[1] === TOKEN);
}

// ---------- تشخیص: خلاصهٔ لاگ JSONL برای «چرا باختیم؟» ----------
function tailJsonl(file, maxBytes = 1024 * 1024, maxLines = 8000) {
  try {
    const st = fs.statSync(file);
    const start = Math.max(0, st.size - maxBytes);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(st.size - start);
    let off = 0;
    while (off < buf.length) {
      const n = fs.readSync(fd, buf, off, buf.length - off, start + off);
      if (!n) break;
      off += n;
    }
    fs.closeSync(fd);
    return buf.toString('utf8').split('\n').filter(Boolean).slice(-maxLines)
      .map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
  } catch (e) { return []; }
}

function diagPayload() {
  const file = path.join(LOGDIR, 'watchtower-' + cfg.NETWORK + '.jsonl');
  const rows = tailJsonl(file);
  const deposits = rows.filter((r) => r.type === 'deposit');
  const bursts = rows.filter((r) => r.type === 'burst-summary');
  const seqnoChanges = rows.filter((r) => r.type === 'seqno-changed');
  const fires = rows.filter((r) => r.type === 'fire');
  const kinds = {};
  for (const f of fires) kinds[f.kind] = (kinds[f.kind] || 0) + 1;
  const lat = [];
  for (const d of deposits.slice(-25)) {
    const f = fires.find((x) => x.walletId === d.walletId && x.version === d.version && x.ts >= d.ts);
    if (f) {
      const send = f.sendT || f.sentT || f.ts;      // sendT = لحظهٔ واقعیِ ارسال (نه پاسخ)
      lat.push({ key: d.walletId + '|' + d.version, source: f.source || d.source, detect: d.ts,
        firstSend: send, firstReply: f.sentT || null,
        ms: send - d.ts, replyMs: f.sentT ? f.sentT - send : null, plannedT: f.plannedT || null });
    }
  }
  return {
    now: Date.now(), net: cfg.NETWORK, mode: cfg.MODE, commit: require('../src/lib/version').GIT_SHA, file,
    lines: rows.length,
    fireKinds: kinds,
    latencies: lat.slice(-12),
    lastDeposits: deposits.slice(-6),
    lastBursts: bursts.slice(-8).map((b) => ({
      key: b.key, started: b.started, durationMs: b.durationMs, aborted: b.aborted,
      fired: b.fired, ok: b.ok, state: b.state, rl: b.rl, err: b.err, miss: b.miss,
    })),
    seqnoChanges: seqnoChanges.slice(-8),
    // متریک‌های زنده از ضربان برنامه (پرامپت §۴.۶):
    //   live.metrics = poolReady/poolAgeS/fireLatency صدک‌ها/حلقهٔ رویداد/429 کل/wsGaps/heap
    //   live.competitor = درصد باخت، میانگین تأخیر رقیب (گزارش روزانهٔ کامل: دستور /report در تلگرام)
    live: readStatus(),
    hint: 'اگر latencies.ms بزرگ است ⇒ تأخیر تشخیص/شلیک؛ اگر ok=0 و state>0 در burst ⇒ seqno کهنه؛ اگر ok>0 ولی no-withdrawal ⇒ رقیب زودتر برداشت کرد؛ در live: metrics.httpInHotPath باید ۰ باشد و fireLatency.p95 < ۲ms.',
  };
}

//  شناسهٔ پنل را می‌نویسیم تا ctl.sh/stop دقیقاً همین پروسه را ببندد
try {
  const fsx = require('fs'), px = require('path');
  const dir = px.join(__dirname, '..', 'runtime');
  fsx.mkdirSync(dir, { recursive: true });
  fsx.writeFileSync(px.join(dir, 'panel.pid'), String(process.pid));
  const clean = () => { try { fsx.unlinkSync(px.join(dir, 'panel.pid')); } catch (e) {} };
  process.on('exit', clean);
  process.on('SIGINT', () => process.exit(0));
  process.on('SIGTERM', () => process.exit(0));
} catch (e) {}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  // healthcheck پلتفرم (Railway/…): بدون توکن، سبک، بی‌اثر روی برنامه
  if (url.pathname === '/healthz') {
    let wsAlive = null;
    try { wsAlive = JSON.parse(fs.readFileSync(STATUS, 'utf8')).ws; } catch (e) { /* هنوز نوشته نشده */ }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, ts: Date.now(), ws: wsAlive }));
    return;
  }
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
  // ---------- ارسال مداوم ----------
  if (url.pathname === '/api/stream' && req.method === 'POST') {
    if (!authed(req)) { res.writeHead(401); res.end('unauthorized'); return; }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 4000) req.destroy(); });
    req.on('end', () => {
      let out;
      try {
        const cmd = JSON.parse(body);
        const action = String(cmd.action || 'start');
        if (action === 'stop') out = streams.stop(cmd.key);
        else if (action === 'stopAll') { streams.stopAll(); out = { ok: true }; }
        else out = streams.start(cmd);
      } catch (e) { out = { ok: false, error: String(e.message || e) }; }
      res.writeHead(out.ok ? 200 : 400, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(out));
    });
    return;
  }
  if (url.pathname === '/api/stream') {
    if (!authed(req)) { res.writeHead(401); res.end('unauthorized'); return; }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, max: 3, streams: streams.status() }));
    return;
  }
  // ---------- کنترل از راه دور (برای «بات ناوگان» یا اسکریپت بیرونی) ----------
  //  امنیت: هدر x-ctl-token باید برابر PANEL.ctlToken باشد (یا PANEL.token به‌عنوان جایگزین).
  if (url.pathname === '/api/ctl') {
    const ctlToken = (cfg.PANEL && cfg.PANEL.ctlToken) || '';
    const given = String(req.headers['x-ctl-token'] || '');
    const okAuth = !!ctlToken && given === ctlToken;
    if (!okAuth) { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"ok":false,"error":"unauthorized"}'); return; }
    const runCtl = (action, arg) => new Promise((done) => {
      const args = ['deploy/ctl.sh', action];
      if (arg) args.push(String(arg));
      require('child_process').execFile('bash', args, { cwd: path.join(__dirname, '..'), timeout: 25000, maxBuffer: 512 * 1024 },
        (err, stdout, stderr) => done({ ok: !err, out: String(stdout || stderr || '').trim().slice(0, 3500) }));
    });
    const detachCtl = (action) => {
      try {
        const p2 = require('child_process').spawn('bash', ['deploy/ctl.sh', action], { cwd: path.join(__dirname, '..'), detached: true, stdio: 'ignore' });
        p2.unref(); return true;
      } catch (e) { return false; }
    };
    const finish = (obj, code = 200) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(obj));
    };
    if (req.method === 'GET') { finish({ ok: true, instance: process.env.SNIPER_INSTANCE || '', commit: require('../src/lib/version').GIT_SHA }); return; }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 4000) req.destroy(); });
    req.on('end', async () => {
      let cmd = {};
      try { cmd = JSON.parse(body || '{}'); } catch (e) { return finish({ ok: false, error: 'bad-json' }, 400); }
      const action = String(cmd.action || 'status');
      if (action === 'restart' || action === 'update') {
        const ok = detachCtl(action);
        return finish({ ok, action, note: 'در حال اجرا — چند ثانیه بعد status بزن' });
      }
      const r = await runCtl(action, cmd.arg);
      return finish(r);
    });
    return;
  }

  // ---------- پنجرهٔ زندهٔ درخواست‌ها ----------
  if (url.pathname === '/api/traffic' && req.method === 'POST') {
    if (!authed(req)) { res.writeHead(401); res.end('unauthorized'); return; }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 2000) req.destroy(); });
    req.on('end', () => {
      let out = {};
      try {
        const cmd = JSON.parse(body || '{}');
        out = setTraffic(String(cmd.action || 'status'));
        traffic.refresh();                     // پنل بی‌درنگ همگام شود
      } catch (e) { out = { ok: false, err: String(e.message || e) }; }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: true, ...out }));
    });
    return;
  }
  if (url.pathname === '/api/traffic') {
    if (!authed(req)) { res.writeHead(401); res.end('unauthorized'); return; }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(readTraffic(Math.min(500, Number(url.searchParams.get('n')) || 150))));
    return;
  }
  if (url.pathname === '/api/diag') {
    //  هم توکن پنل (مرورگر) و هم توکن کنترل (بات ناوگان) پذیرفته می‌شود
    if (!authed(req) && !ctlAuthed(req)) { res.writeHead(401); res.end('unauthorized'); return; }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(diagPayload()));
    return;
  }
  //  متن کاملِ «همه‌چیز» (ماسک‌شده) برای توسعه‌دهنده — همان چیزی که /diag در تلگرام می‌فرستد
  if (url.pathname === '/api/diag.txt') {
    if (!authed(req) && !ctlAuthed(req)) { res.writeHead(401); res.end('unauthorized'); return; }
    require('child_process').execFile('node', ['tools/diag-bundle.js', '--print', '--lines', '250'],
      { cwd: path.join(__dirname, '..'), timeout: 40000, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout) => {
        res.writeHead(err ? 500 : 200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        res.end(stdout || 'diag failed');
      });
    return;
  }

  // ---------- جعبهٔ سیاه: دانلود آخرین فایل capture (ماسک‌شده) ----------
  if (url.pathname === '/capture') {
    if (!authed(req)) { res.writeHead(401); res.end('unauthorized'); return; }
    const dir = path.join(RUNTIME, 'capture');
    let file = null;
    try {
      const list = fs.readdirSync(dir).filter((f) => /^capture-.*\.jsonl$/.test(f))
        .map((f) => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.m - a.m);
      if (list.length) file = path.join(dir, list[0].f);
    } catch (e) { /* خاموش */ }
    if (!file) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('جعبهٔ سیاه خاموش است یا هنوز فایلی نیست.\nSNIPER_CAPTURE=1 را در .env بگذار و ری‌استارت کن.\n');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
    return;
  }

  // ---------- صفحهٔ سلامت WS/کلیدها (سرور-ساید) ----------
  if (url.pathname === '/ws') {
    if (!authed(req)) { res.writeHead(401); res.end('unauthorized'); return; }
    const st = readStatus() || {};
    const ws = st.wsDiag || {};
    const kh = st.keyHealth || { channels: {} };
    const row = (c, ch) => `<tr><td>${esc(ch)}</td><td>#${esc(c.chunk)}</td><td>${esc(c.keyId)}</td>
      <td class="${c.state === 'open' || c.state === 'subscribed' ? 'ok' : 'bad'}">${esc(c.state)}</td>
      <td>${esc(c.lastCode == null ? '—' : c.lastCode)}</td><td class="dim">${esc(c.lastReason || '')}</td>
      <td>${esc(c.addrs)}</td><td>${esc(c.upSec == null ? '—' : c.upSec + 's')}</td></tr>`;
    const conns = [...(ws.tonapi && ws.tonapi.conns || []).map((c) => row(c, 'tonapi')),
                   ...(ws.toncenter && ws.toncenter.conns || []).map((c) => row(c, 'toncenter'))].join('');
    const khRows = Object.entries(kh.channels || {}).flatMap(([ch, list]) => list.map((k) =>
      `<tr><td>${esc(ch)}</td><td>${esc(k.id)}</td><td class="${k.healthy ? 'ok' : 'bad'}">${k.healthy ? 'سالم' : 'cooldown'}</td>
       <td>${esc(k.ok)}</td><td>${esc(k.fail)}</td><td class="dim">${esc(k.lastErr || '')}</td>
       <td>${esc(k.lastOkAgoSec == null ? '—' : k.lastOkAgoSec + 's پیش')}</td></tr>`)).join('');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><title>WS/کلیدها</title>
<style>body{background:#0e1116;color:#d7dde5;font-family:Tahoma;padding:20px}a{color:#58a6ff}
table{border-collapse:collapse;width:100%;margin:10px 0}td,th{border:1px solid #30363d;padding:6px;font-size:12px;text-align:right}
.ok{color:#3fb950}.bad{color:#f85149}.dim{color:#8b949e}.mono{font-family:monospace;direction:ltr}</style>
<h2>🔌 وضعیت کانال‌های وب‌سوکت</h2>
<p>زنده: <b>${esc(ws.alive == null ? '—' : ws.alive)}</b> از <b>${esc(ws.target == null ? '—' : ws.target)}</b>
 | tonapi ${esc(ws.tonapi && ws.tonapi.alive)}/${esc(ws.tonapi && ws.tonapi.target)}
 | toncenter ${esc(ws.toncenter && ws.toncenter.alive)}/${esc(ws.toncenter && ws.toncenter.target)}
 ${ws.msgAgoSec != null ? ' | آخرین پیام: ' + esc(ws.msgAgoSec) + 's پیش' : ''}</p>
<table><tr><th>کانال</th><th>بخش</th><th>کلید</th><th>وضعیت</th><th>کد قطع</th><th>دلیل</th><th>آدرس‌ها</th><th>مدت اتصال</th></tr>${conns || '<tr><td colspan="8" class="dim">هنوز اتصالی ثبت نشده</td></tr>'}</table>
<h2>🗝️ سلامت کلیدها</h2>
<table><tr><th>کانال</th><th>کلید</th><th>وضعیت</th><th>موفق</th><th>ناموفق</th><th>آخرین خطا</th><th>آخرین موفقیت</th></tr>${khRows || '<tr><td colspan="7" class="dim">—</td></tr>'}</table>
<p><a href="/">بازگشت به پنل</a></p></body></html>`);
    return;
  }

  // ---------- داشبورد سرور-ساید (HTML آماده؛ مستقل از JS) ----------
  if (url.pathname === '/dash') {
    if (!authed(req)) { res.writeHead(401); res.end('unauthorized'); return; }
    const st = readStatus() || {};
    mergeAddrState(st);
    const live = st.addrState || {};
    const ps = st.poolStates || {};
    const base = (NET === 'mainnet' ? 'https://tonviewer.com' : 'https://testnet.tonviewer.com');
    const fmt = (n) => (n === null || n === undefined ? '—' : (Number(n) / 1e9).toFixed(4));
    const ago = (t) => { if (!t) return '—'; const d = Math.round((Date.now() - t) / 1000); return d < 60 ? d + 's' : d < 3600 ? Math.round(d / 60) + 'm' : Math.round(d / 3600) + 'h'; };
    let rows = '', totalTon = 0, withBal = 0;
    for (const w of walletsView) {
      for (const v of Object.keys(w.versions || {})) {
        const a = w.versions[v];
        const L = live[a.raw] || null;
        const bal = L && L.balance !== null && L.balance !== undefined ? L.balance
          : (balances.byAddr[a.friendly] && balances.byAddr[a.friendly].ton ? balances.byAddr[a.friendly].ton.balance : null);
        if (bal !== null) { totalTon += bal; withBal++; }
        const seq = L && L.seqno !== null && L.seqno !== undefined ? L.seqno : (balances.byAddr[a.friendly] && balances.byAddr[a.friendly].seqno);
        const acc = (L && L.status) || (balances.byAddr[a.friendly] && balances.byAddr[a.friendly].ton ? balances.byAddr[a.friendly].ton.status : null);
        const accTxt = acc === 'active' ? '<span class="ok">active</span>'
          : acc === 'nonexist' ? '<span class="dim">nonexist</span>'
          : acc === 'uninit' ? '<span class="warn">uninit</span>'
          : acc === 'frozen' ? '<span class="warn">frozen</span>'
          : acc === 'stream' ? '<span class="ok">stream</span>'
          : '—';
        const pool = ps[w.id + '|' + v] || null;
        const lock = (w.fire || []).indexOf(v) < 0;
        rows += `<tr data-f="${esc((w.id + ' ' + v + ' ' + a.friendly).toLowerCase())}">`
          + `<td><b>${esc(w.id)}</b> <span class="dim">${w.words}ک</span></td>`
          + `<td class="mono">${esc(v)}${lock ? ' <span class="warn">🔒</span>' : ''}</td>`
          + `<td class="mono break"><a href="${base}/${encodeURIComponent(a.friendly)}" target="_blank" rel="noopener noreferrer">${esc(a.friendly)}</a>`
          + `<button class="cp" data-copy="${esc(a.friendly)}" title="کپی آدرس">⧉</button></td>`
          + `<td class="num">${fmt(bal)}</td>`
          + `<td class="num">${seq === undefined || seq === null ? '—' : esc(seq)}</td>`
          + `<td>${accTxt}</td>`
          + `<td class="num">${pool ? `${pool.s}/${pool.t}${pool.r ? ' ✅' : ''}` : '—'}</td>`
          + `<td class="dim">${ago(L && L.at)}</td></tr>`;
      }
    }
    const wsTxt = `${st.wsAlive ?? '—'} / ${st.wsTarget ?? '—'}`;
    const cards = [
      ['نمونه', esc(process.env.SNIPER_INSTANCE || '—')],
      ['شبکه', NET],
      ['ولت / آدرس', `${walletsView.length} / ${rows.split('<tr').length - 1}`],
      ['WS', wsTxt],
      ['استخر BOC', esc(st.pools || '—')],
      ['BOC آماده', esc(st.poolItems || 0)],
      ['موجودی کل', fmt(totalTon) + ' TON'],
      ['آدرس با موجودی', withBal],
      ['پرایم استارت', st.prime ? `${(st.primed && st.primed.primed) || 0}/${st.prime.total || 0}` + (st.prime.phase === 'running' ? ' ⏳' : '') : '—'],
      ['شلیک سایه', st.shadow && st.shadow.enabled ? `${st.shadow.count}×/${st.shadow.windowMs || 0}ms ${esc((st.shadow.providers || []).join('+'))}` : 'خاموش'],
      ['پیشوند اجرا', st.runTag ? `<span class="mono">${esc(st.runTag.pool)}…</span> / <span class="mono">${esc(st.runTag.shadow)}…</span>` : '—'],
    ].map(([k, v]) => `<div class="card"><div class="dim">${k}</div><div class="v">${v}</div></div>`).join('');

    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="10">
<title>داشبورد — ${esc(process.env.SNIPER_INSTANCE || 'ton-sniper')}</title>
<style>
:root{--bg:#0b0f14;--card:#131a23;--line:#233042;--txt:#dbe4ee;--dim:#8b98a8;--ok:#3fb950;--bad:#f85149;--accent:#4aa8ff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--txt);font:14px/1.6 Tahoma,system-ui,sans-serif;padding:16px}
h1{font-size:18px;margin:0 0 12px}a{color:var(--accent);text-decoration:none}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 12px}
.card .v{font-size:18px;font-weight:700;margin-top:2px}
.bar{display:flex;gap:8px;align-items:center;margin:10px 0}
input#q{flex:1;background:#0f1621;border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:9px 12px}
table{width:100%;border-collapse:collapse;background:var(--card);border-radius:12px;overflow:hidden}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:right;font-size:13px}
th{background:#182230;position:sticky;top:0;font-weight:600}
tr:hover td{background:#16202b}
.mono{font-family:ui-monospace,Menlo,monospace;direction:ltr;text-align:left}
.num{font-variant-numeric:tabular-nums;font-family:ui-monospace,monospace}
.break a{word-break:break-all}
.dim{color:var(--dim);font-size:12px}.warn{color:#d29922}.ok{color:var(--ok)}
.cp{background:none;border:1px solid var(--line);color:var(--dim);border-radius:6px;cursor:pointer;margin-inline-start:6px;padding:1px 6px}
.cp:hover{color:var(--txt)}
.nav a{margin-inline-end:14px}
</style>
<h1>📊 داشبورد <span class="dim">(هر ۱۰ ثانیه خودکار تازه می‌شود)</span></h1>
<div class="nav"><a href="/">پنل اصلی</a><a href="/ws">سلامت WS</a><a href="/events">رویدادها</a><a href="/capture">جعبهٔ سیاه</a><a href="/healthz">healthz</a></div>
<div class="grid">${cards}</div>
<div class="bar"><input id="q" placeholder="جستجو: W01 یا v4R2 یا آدرس…"><span class="dim">${rows.split('<tr').length - 1} ردیف — روی آدرس کلیک کن تا Tonviewer باز شود</span></div>
<table><thead><tr><th>ولت</th><th>نسخه</th><th>آدرس (Tonviewer)</th><th>موجودی TON</th><th>seqno</th><th>اکانت</th><th>استخر</th><th>آخرین فعالیت</th></tr></thead>
<tbody id="tb">${rows || '<tr><td colspan="8" class="dim">ولتی تعریف نشده…</td></tr>'}</tbody></table>
<script>
(function(){
  var q=document.getElementById('q'), tb=document.getElementById('tb');
  if(q&&tb) q.addEventListener('input',function(){var v=q.value.toLowerCase().trim();
    [].forEach.call(tb.rows,function(r){var f=r.getAttribute('data-f')||'';r.style.display=(!v||f.indexOf(v)>=0)?'':'none';});});
  document.addEventListener('click',function(e){var b=e.target.closest('.cp');if(!b)return;
    var t=b.getAttribute('data-copy')||'';navigator.clipboard&&navigator.clipboard.writeText(t);b.textContent='✓';setTimeout(function(){b.textContent='⧉';},900);});
})();
</script>
</body></html>`);
    return;
  }

  // ---------- صفحهٔ رویدادها (واریز/انفجار/برداشت) با لینک اکسپلورر ----------
  if (url.pathname === '/events') {
    if (!authed(req)) { res.writeHead(401); res.end('unauthorized'); return; }
    const ev = readEvents(Number(url.searchParams.get('n')) || 60);
    const rows = ev.rows;
    const base = (NET === 'mainnet' ? 'https://tonviewer.com' : 'https://testnet.tonviewer.com');
    let html = '';
    for (const e of rows) {
      const t = new Date(e.ts || Date.now()).toISOString().slice(11, 19);
      const addr = (e.detail && e.detail.friendly) || e.friendly || '';
      const link = addr ? `<a href="${base}/${encodeURIComponent(addr)}" target="_blank" rel="noopener noreferrer">${esc(addr)}</a>` : '';
      const amt = e.detail && e.detail.value ? (Number(e.detail.value) / 1e9).toFixed(4) + ' TON' : (e.balance ? (e.balance / 1e9).toFixed(4) + ' TON' : '');
      const cls = /deposit/.test(e.type) ? 'ok' : /withdrawn/.test(e.type) ? 'ok' : /no-withdrawal|error|fail/i.test(e.type) ? 'bad' : 'dim';
      html += `<tr><td class="mono">${t}</td><td class="${cls}">${esc(e.type)}</td><td>${esc(e.walletId || e.key || '')}</td>
        <td>${esc(e.version || '')}</td><td>${esc(amt)}</td><td class="mono">${link}</td>
        <td class="dim">${esc(e.source || e.latencyMs ? (e.latencyMs ? e.latencyMs + 'ms' : e.source) : '')}</td></tr>`;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><title>رویدادها</title>
<style>body{background:#0e1116;color:#d7dde5;font-family:Tahoma;padding:20px}a{color:#58a6ff}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #30363d;padding:6px;font-size:12px;text-align:right}
.ok{color:#3fb950}.bad{color:#f85149}.dim{color:#8b949e}.mono{font-family:monospace;direction:ltr}</style>
<h2>📜 آخرین رویدادها (${rows.length})</h2>
${ev.hint ? `<p class="dim">${esc(ev.hint)}</p>` : ''}
<table><tr><th>زمان</th><th>نوع</th><th>ولت/کلید</th><th>نسخه</th><th>مبلغ</th><th>آدرس</th><th>جزئیات</th></tr>
${html || '<tr><td colspan="7" class="dim">هیچ رویدادی در لاگ نیست</td></tr>'}</table>
<p><a href="/">بازگشت به پنل</a></p></body></html>`);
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

server.on('error', (e) => {
  if (e && e.code === 'EADDRINUSE') {
    console.error(`✗ پورت ${PORT} اشغال است — یک پنل دیگر روی این پورت است.`);
    console.error('   بستن پنلِ این پوشه:  bash deploy/ctl.sh kill-panel');
    console.error('   دیدن صاحب پورت:      ss -ltnp | grep ' + PORT);
    process.exit(3);
  }
  console.error('[panel] خطای سرور:', e && e.message ? e.message : e);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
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
  const full = `http://${lanIp}:${PORT}/?token=${TOKEN || '(توکن خالی — بدون توکن باز می‌شود)'}`;
  console.log('پنل کنترل آماده است — این نشانی را در مرورگر باز کنید:');
  console.log(`  ${full}`);
  console.log('  (همین نشانی کافی است؛ اگر فقط http://IP:PORT باز کنید صفحه «توکن لازم است» می‌بینید)');
  console.log('منبع: logs/status.json + tail لاگ + runtime/withdraw-jobs.json — فرمان‌ها با فایل به برنامه می‌رسند؛ صفر اثر روی مسیر داغ.');
});
