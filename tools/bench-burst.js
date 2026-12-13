#!/usr/bin/env node
/**
 * tools/bench-burst.js — سنجشِ دقیقِ «رگبار» بدون شبکهٔ TON
 *
 * چه چیزی را می‌سنجد؟
 *   • زمانِ صدا زدنِ اولین `_fire` (داخلی) از لحظهٔ «رویداد»
 *   • زمانِ نوشتنِ هر درخواست روی سوکت (سمت کلاینت)
 *   • زمانِ رسیدنِ هر درخواست به provider (پروسهٔ جدا، تا حلقهٔ رویداد قاطی نشود)
 *   • توزیع: چند درخواست در ۵/۱۰/۵۰/۱۰۰ میلی‌ثانیهٔ اول
 *
 * چرا provider در پروسهٔ جدا؟ اگر سرور قلابی و برنامه در یک پروسه باشند، هر دو
 * یک حلقهٔ رویداد دارند و اندازه‌گیری بی‌معنی می‌شود (اندازه‌گیری‌شده: ~۶۰ms خطای مصنوعی).
 *
 * اجرا:
 *   node tools/bench-burst.js                 # تنظیمات config (frontloadFrac/spreadMs)
 *   FRAC=1 SPREAD=0 node tools/bench-burst.js # همه در یک تیک
 *   FRAC=0.5 SPREAD=120 node tools/bench-burst.js
 */
'use strict';

const { spawn } = require('child_process');
const path = require('path');
const cfg = require(path.join(__dirname, '..', 'config'));
const { BocPool } = require('../src/lib/pool');
const { CommentSource } = require('../src/lib/comments');
const { Burster } = require('../src/lib/fire');
const { Governor } = require('../src/lib/governor');
const { KeyBudget } = require('../src/lib/keys');
const { createBuilder } = require('../src/lib/boc');

const NET = 'mainnet';
const FRAC = process.env.FRAC !== undefined ? Number(process.env.FRAC) : cfg.BURST.frontloadFrac;
const SPREAD = process.env.SPREAD !== undefined ? Number(process.env.SPREAD) : cfg.BURST.spreadMs;
const WALLET_ID = process.env.WALLET || 'W01';
const VERSION = process.env.VERSION || 'v4R2';


/** گواهی موقت برای provider محلی — اگر نباشد خودکار می‌سازد */
function ensureCert() {
  const fs = require('fs');
  const { execSync } = require('child_process');
  if (fs.existsSync('/tmp/k.pem') && fs.existsSync('/tmp/c.pem')) return;
  execSync('openssl req -x509 -newkey rsa:2048 -nodes -keyout /tmp/k.pem -out /tmp/c.pem -days 2 -subj "/CN=127.0.0.1" 2>/dev/null');
}

const PROVIDER_SRC = `
const https = require('https');
const fs = require('fs');
const opts = { key: fs.readFileSync(process.env.TLS_KEY), cert: fs.readFileSync(process.env.TLS_CERT) };
const http = { createServer: (h) => https.createServer(opts, h) };
let baseline = null, arrivals = [], closed = false;
const srv = http.createServer((req, res) => {
  if (req.url === '/sync') { baseline = Date.now(); arrivals = []; res.end('ok'); return; }
  if (req.url === '/report') { res.end(JSON.stringify({ baseline, arrivals, closed })); return; }
  //  پیش‌گرم GET /v2/status (مسیر واقعیِ production) — پاسخ سبک، بدون شمردن در arrivals
  if (req.method === 'GET') { res.writeHead(200, {'content-type':'application/json'}); res.end('{"ok":true}'); return; }
  arrivals.push({ ep: req.url.includes('toncenter') ? 'TC' : 'TA', at: Date.now() - (baseline || Date.now()) });
  req.on('data', () => {});
  req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
});
srv.listen(0, '127.0.0.1', () => console.log('PORT=' + srv.address().port));
`;

function startProvider() {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, TLS_KEY: '/tmp/k.pem', TLS_CERT: '/tmp/c.pem' };
    const child = spawn(process.execPath, ['-e', PROVIDER_SRC], { stdio: ['ignore', 'pipe', 'ignore'], env });
    child.unref();                                  // پروسهٔ یتیم نماند و pipe را باز نگه ندارد
    process.on('exit', () => { try { child.kill('SIGKILL'); } catch (e) {} });
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d.toString();
      const m = buf.match(/PORT=(\d+)/);
      if (m) resolve({ child, port: Number(m[1]) });
    });
    child.on('error', reject);
  });
}

const agentless = { rejectUnauthorized: false };
const httpGet = (port, p) => new Promise((resolve) => {
  require('https').get({ host: '127.0.0.1', port, path: p, rejectUnauthorized: false, agent: false }, (res) => {
    let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve(b));
  }).on('error', () => resolve(''));
});
const httpPost = (port, p, body) => new Promise((resolve) => {
  const req = require('https').request({ host: '127.0.0.1', port, path: p, method: 'POST', agent: false, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => {
    res.resume(); res.on('end', resolve);
  });
  req.on('error', () => resolve());
  req.end(body);
});

async function main() {
  ensureCert();
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';   // فقط برای bench محلی با گواهی self-signed
  const { child, port } = await startProvider();
  const endpoints = {
    tonapiSend: `https://127.0.0.1:${port}/tonapi/message`,
    toncenterRPC: `https://127.0.0.1:${port}/toncenter/jsonRPC`,
  };

  const taEntries = cfg.TONAPI_KEYS.map((k) => ({ id: k.id, key: k.key, cap: (k.caps && k.caps[NET]) || 0 }));
  const tcEntries = cfg.TONCENTER_KEYS.map((k) => ({ id: k.id, key: k.key, cap: (k.caps && k.caps[NET]) || 0 }));
  const governor = new Governor({
    taBudget: new KeyBudget(taEntries, cfg.BURST.TA_RPS),
    tcBudget: new KeyBudget(tcEntries, cfg.BURST.TC_RPS),
    cooldownMs: cfg.STABILITY.KEY_COOLDOWN_MS,
  });

  const wallet = cfg.WALLETS.find((w) => w.id === WALLET_ID) || cfg.WALLETS[0];
  const dests = cfg.DEST.mode === 'single' ? [cfg.DEST.single] : cfg.DEST.pool;
  const source = new CommentSource(cfg.COMMENTS, dests, 340);
  const builder = await createBuilder({ mnemonic: wallet.mnemonic, version: VERSION, net: NET, sendMode: cfg.BURST.sendMode });
  const pool = new BocPool({ tag: 'bench', target: 340, builder, source, rpc: { seqno: async () => 7 }, logj: { write() {} }, activeMs: 600000, seqnoRecheckMs: 55000 });
  pool.start();
  const bT0 = Date.now();
  while (pool.items.length < 340 && Date.now() - bT0 < 30000) await new Promise((r) => setTimeout(r, 10));
  const buildMs = Date.now() - bT0;

  const burster = new Burster({
    net: NET, endpoints, governor, burstMs: cfg.BURST.MS, echoGuardMs: 0,
    abortAllState: { enabled: false, afterN: 999 }, logj: { write() {} }, getPool: () => pool,
    frontloadFrac: FRAC, spreadMs: SPREAD,
  });

  // رهگیری داخلیِ _fire
  const fires = [];
  const orig = burster._fire.bind(burster);
  burster._fire = (st, ep, tk, slot) => { fires.push(performance.now()); return orig(st, ep, tk, slot); };

  // 「آماده‌سازی سوکت」— با WARM=1 یک درخواست از همان agent قبل از رویداد می‌رود
  // (شبیه‌سازی keep-alive گرم در پروداکشن). بدون آن، هر انفجار هزینهٔ اتصال سرد را می‌دهد.
  if (process.env.WARM !== '0') {
    const opened = await burster.warmup(Number(process.env.WARMN || 16));
    console.log(`پیش‌گرم: ${opened} سوکت باز شد`);
  }

  // رهگیری سمت کلاینت: چه زمانی https.request صدا زده شد، سوکت آماده شد و end شد؟
  const https = require('https');
  const origReq = https.request;
  const calls = [];
  https.request = function (o, cb) {
    const at = performance.now();
    const r = origReq.call(this, o, cb);
    const rec = { at, end: null, connect: null };
    calls.push(rec);
    const origEnd = r.end.bind(r);
    r.end = (...args) => { rec.end = performance.now(); return origEnd(...args); };
    r.on('socket', (sock) => {
      if (sock.connecting) sock.once('secureConnect', () => { rec.connect = performance.now(); });
      else rec.connect = performance.now();
    });
    return r;
  };

  const freeOf = (a) => Object.values(a.freeSockets).reduce((n, x) => n + x.length, 0);
  console.log(`سوکت‌های آزاد قبل از رویداد: TA=${freeOf(burster.agents.TA)} TC=${freeOf(burster.agents.TC)}`);

  // «رویداد»
  await httpGet(port, '/sync');               // صفر کردن ساعتِ provider
  const ev = performance.now();
  burster.burst(WALLET_ID, VERSION, { source: 'bench' });

  await new Promise((r) => setTimeout(r, cfg.BURST.MS + 800));
  const { arrivals } = JSON.parse(await httpGet(port, '/report') || '{}');

  const a = arrivals.sort((x, y) => x.at - y.at);
  const within = (ms) => a.filter((x) => x.at <= ms).length;
  const pct = (q) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * q))].at : '-');
  console.log('─'.repeat(74));
  console.log(`استخر: ${pool.items.length} BOC در ${buildMs}ms | frontloadFrac=${FRAC} spreadMs=${SPREAD} | سهم: TA=${governor.share('TA')}/s TC=${governor.share('TC')}/s`);
  if (calls.length) {
    const firstEnd = Math.min(...calls.map((c) => c.end || Infinity));
    const firstConn = Math.min(...calls.map((c) => c.connect || Infinity));
    console.log(`کلاینت: اولین https.request در ${(Math.min(...calls.map((c) => c.at)) - ev).toFixed(2)}ms | اولین secureConnect در ${(firstConn - ev).toFixed(2)}ms | اولین end() در ${(firstEnd - ev).toFixed(2)}ms  (n=${calls.length})`);
  }
  console.log(`اولین _fire داخلی: ${(Math.min(...fires) - ev).toFixed(2)}ms   |   اولین درخواست روی سوکت: ${a.length ? a[0].at : '-'}ms پس از sync`);
  console.log(`رسیده تا ۵ms=${within(5)} | ۱۰ms=${within(10)} | ۲۵ms=${within(25)} | ۵۰ms=${within(50)} | ۱۰۰ms=${within(100)} | ۲۰۰ms=${within(200)} | ۱s=${within(1000)} | کل=${a.length}  (TA=${a.filter(x => x.ep === 'TA').length} TC=${a.filter(x => x.ep === 'TC').length})`);
  console.log(`صدک‌ها(ms): p10=${pct(0.1)} p50=${pct(0.5)} p90=${pct(0.9)}  |  آخرین=${a.length ? a[a.length - 1].at : '-'}ms`);
  //  خلاصهٔ تصمیم‌گیری
  const firstFire = Math.min(...fires) - ev;
  const firstReq = Math.min(...calls.map((c) => c.at)) - ev;
  const firstEnd = Math.min(...calls.map((c) => c.end || Infinity)) - ev;
  console.log('─'.repeat(74));
  console.log(`خلاصه: _fire=${firstFire.toFixed(2)}ms | https.request=${firstReq.toFixed(2)}ms | نوشتن روی سوکت=${firstEnd.toFixed(2)}ms | رسیدن به provider=${a.length ? a[0].at : '-'}ms`);
  console.log('یادآوری: فاصلهٔ «نوشتن» تا «رسیدن» = شبکه/TLS. اگر سوکت گرم باشد، فقط RTT می‌ماند.');
  console.log(`سقف این ثانیه: TA=${governor.share('TA')} TC=${governor.share('TC')} ⇒ بیشتر از این تعداد در هر ثانیه ممکن نیست (سقف کلیدها).`);
  child.kill('SIGKILL');
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
