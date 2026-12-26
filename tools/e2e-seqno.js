#!/usr/bin/env node
/**
 * tools/e2e-seqno.js — سناریوی واقعی «چند واریز پشت‌سرهم روی آدرس‌های یک ولت»
 *
 * خودِ برنامه (src/watchtower.js) روی زنجیرهٔ تقلبی (tools/chain-sim.js) اجرا می‌شود و
 * سه واریز پشت سر هم انجام می‌شود: v4R2 → v3R2 → v4R2. باید هر سه برداشته شوند و seqno
 * هر آدرس با مدل ما بخواند.
 *
 *   node tools/e2e-seqno.js                 # sendMode=162 (نابودگر)
 *   node tools/e2e-seqno.js --mode 128      # sendMode=128 (بدون نابودی؛ seqno جلو می‌رود)
 *   node tools/e2e-seqno.js --mode 128 --deposits 5
 *
 * این فایل بخشی از مسیر اجرای برنامه نیست؛ فقط ابزار تست است (سید موقت، config موقت).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const arg = (n, d) => {
  const i = process.argv.indexOf('--' + n);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d;
};
const MODE = Number(arg('mode', process.env.SIM_MODE || 162));
const PORT = Number(arg('port', process.env.SIM_PORT || 19100));
const DEPOSITS = Number(arg('deposits', 3));
const DESTS = Number(arg('dests', 1));   // >1 ⇒ حالت DEST.mode='pool' با همان تعداد آدرس
const REFRESH_DELAY = Number(arg('refresh-delay', 800));   // برای شبیه‌سازی «حافظهٔ کهنه»
const RIVAL = process.argv.includes('--rival');            // سناریوی «رقیب برنده شد»
const BASE = `http://127.0.0.1:${PORT}`;
const SEED_FILE = path.join(os.tmpdir(), 'ton-sniper-e2e-seed.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (p) => (await fetch(BASE + p)).json();
const K = (raw) => raw.split(':')[1].toLowerCase();

(async () => {
  //  سید موقت (در tmp، هرگز داخل ریپو)
  let seed;
  if (fs.existsSync(SEED_FILE)) seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
  else { seed = await require('@ton/crypto').mnemonicNew(); fs.writeFileSync(SEED_FILE, JSON.stringify(seed)); }

  //  کانفیگ موقت برنامه (برگردانده می‌شود)
  const CFG = path.join(ROOT, 'config.js');
  const backup = fs.existsSync(CFG) ? fs.readFileSync(CFG) : null;
  const restore = () => { try { if (backup) fs.writeFileSync(CFG, backup); else fs.unlinkSync(CFG); } catch (e) {} };
  process.on('exit', restore);

  //  آدرس‌های مقصد: در حالت pool چند آدرس چرخشی (همان مسیر پروداکشن)
  const dests = [];
  for (let i = 0; i < Math.max(1, DESTS); i++) dests.push('0:' + (i + 1).toString(16).padStart(2, '0').repeat(32));
  const destBlock = DESTS > 1
    ? `const DEST = { mode: 'pool', single: ${JSON.stringify(dests[0])}, pool: ${JSON.stringify(dests)} };`
    : `const DEST = { mode: 'single', single: ${JSON.stringify(dests[0])}, pool: [] };`;

  const cfgSrc = `
const MODE = 'dev';
const NETWORK = 'testnet';
const ALL_VERSIONS = ['v3R1','v3R2','v4R2','v5R1'];
const ENDPOINTS = { testnet: {
  tonapiSend: '${BASE}/v2/blockchain/message',
  tonapiWS: null,
  tonapiRest: '${BASE}/v2',
  toncenterRPC: '${BASE}/api/v2/jsonRPC',
  toncenterWS: 'ws://127.0.0.1:${PORT}/streaming',
} };
const K = (id, k) => [{ id, key: k, net: 'testnet', caps: { testnet: 200, mainnet: 200 } }];
const TONCENTER_KEYS = K('C01', 'kc1');
const TONAPI_KEYS = K('T1', 'kt1');
const TONCENTER_WS_KEYS = K('C01', 'kc1');
const TONAPI_WS_KEYS = K('T1', 'kt1');
const TREASURY = { id: 'TREASURY', mnemonic: ${JSON.stringify(seed.join(' '))}, raw: '0:' + 'ab'.repeat(32) };
${destBlock}
const COMMENTS = ['برداشت', 'تست', 'snipe', 'withdraw', 'pay'];
const BURST = { sendMode: ${MODE}, MS: 900, spreadMs: 120, frontloadFrac: 0.5, TA_RPS: 120, TC_RPS: 120 };
const STABILITY = {
  REFRESH: { enabled: true, coalesceMs: ${REFRESH_DELAY}, minGapMs: 0, urgent: ${REFRESH_DELAY <= 2000} },
  POOL: { margin: 20, activeMs: 480000, seqnoRecheckMs: 0, nativeSign: true, maxPerPool: 600 },
  KEY_COOLDOWN_MS: 1000,
  HEALTH: { statusFileSec: 2, heartbeatSec: 30, wsDeadWarnSec: 60 },
  LISTEN: { pollFallbackMs: 60000, pollBatch: 1, pollSpacingMs: 200, echoGuardMs: 3000, dedupMs: 400, tcMaxAddrs: 100, taMaxAccounts: 10 },
  OUTCOME: { maxMs: ${RIVAL ? 6000 : 25000}, everyMs: 400 },
  REFIRE: { max: ${RIVAL ? 0 : 2}, delayMs: 500 },
  ALERTS: { onDeposit: false, onWin: false, onRefire: false },
};
const PRIME = { enabled: true, keys: [], concurrency: 4, timeoutMs: 20000 };
const SHADOW = { enabled: false, count: 10, windowMs: 2000, rps: 0, maxTotal: 400, providers: ['toncenter'], keys: [], taKeys: [], waitMs: 80, verbose: false };
const PANEL = { host: '127.0.0.1', port: 0, token: 'x', balanceRefreshSec: 0 };
const TG = { enabled: false, botToken: '', chatId: '', instanceId: 'e2e', pollCommands: false };
const WITHDRAW = { enabled: false };
const CAPTURE = { enabled: false, maxMb: 5 };
const TXREPORT = { enabled: true, tg: false, minTon: 0 };
module.exports = {
  MODE, NETWORK, ALL_VERSIONS, TREASURY, DEST, COMMENTS,
  TONAPI_KEYS, TONCENTER_KEYS, TONAPI_WS_KEYS, TONCENTER_WS_KEYS,
  BURST, STABILITY, PRIME, SHADOW, PANEL, TG, WITHDRAW, ENDPOINTS, CAPTURE, TXREPORT,
  endpoints: ENDPOINTS[NETWORK],
  WALLETS: [{ id: 'W38', words: 24, mnemonic: ${JSON.stringify(seed.join(' '))}, listen: ['v3R2','v4R2'], fire: ['v3R2','v4R2'] }],
};
`;
  fs.writeFileSync(CFG, cfgSrc);
  const derived = await require(path.join(ROOT, 'src/lib/boc')).deriveAddresses({ mnemonic: seed.join(' '), net: 'testnet' });
  const order = [['v4R2', derived.addresses.v4R2.raw], ['v3R2', derived.addresses.v3R2.raw], ['v4R2-دوباره', derived.addresses.v4R2.raw]];
  const plan = [];
  for (let i = 0; i < DEPOSITS; i++) plan.push(order[i % order.length]);

  const child = spawn('node', ['src/watchtower.js'], {
    cwd: ROOT,
    env: { ...process.env, SNIPER_SHADOW: '0', SNIPER_TG: '0' },
  });
  const out = [];
  const keep = (d) => { const t = String(d); out.push(t); process.stdout.write(t); };
  child.stdout.on('data', keep); child.stderr.on('data', keep);

  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    const t = out.join('');
    if (/\[READY\]/.test(t) && /streaming وصل شد/.test(t)) { ready = true; break; }
  }
  if (!ready) console.log('⚠ برنامه آماده نشد — ادامه می‌دهیم');
  await sleep(3500);

  const results = [];
  let lastDest = 0;
  for (const [label, raw] of plan) {
    const before = (await get('/__state'))[K(raw)] || { outs: 0, seqno: 0 };
    const t0 = Date.now();
    await get(`/__deposit?addr=${encodeURIComponent(raw)}&ton=0.01${RIVAL ? '&drain=1' : ''}`);
    let st = null;
    for (let i = 0; i < 50; i++) {
      await sleep(400);
      st = (await get('/__state'))[K(raw)];
      if (st && st.outs > before.outs) break;
    }
    const all = await get('/__state');
    const destTotal = dests.reduce((sum, d) => sum + ((all[d.split(':')[1].toLowerCase()] || { balance: 0 }).balance || 0), 0);
    const got = destTotal - lastDest;
    const won = !!(st && st.outs > before.outs) && got > 0;
    results.push({ label, won, ms: Date.now() - t0, chain: st, treasury: destTotal, credited: got });
    console.log(`\n=== ${label}: ${won ? '✅ برد' : '❌ باخت'} در ${Date.now() - t0}ms — زنجیره ${JSON.stringify(st)} | مقصدها ${destTotal}${got > 0 ? ` (+${got})` : ''}`);
    lastDest = destTotal;
  }

  if (RIVAL) { console.log('\n(منتظر verdict پس از پایان مهلت تسویه…)'); await sleep(9000); }
  else { await sleep(Number(process.env.E2E_SETTLE_WAIT || 9000)); }   //  فرصت به تسویه/پیام برداشت و flush لاگ
  const log = (await get('/__log'));
  const txt = out.join('');
  console.log('\n--- خطوط کلیدی ---');
  console.log(txt.split('\n').filter((l) => /\[WIN\]|\[FIRE-END\]|\[HIT\]|\[REFIRE\]|\[MISS\]|\[SEQ\]|refresh|PRIME/.test(l)).slice(-18).join('\n'));
  console.log('\nنمونهٔ رد‌شدن‌ها:', JSON.stringify((log.rejects || []).slice(0, 3)));

  child.kill('SIGKILL');
  const won = results.filter((r) => r.won).length;
  const credited = results.filter((r) => r.credited > 0).length;
  if (RIVAL) {
    const vd = [];
    try {
      const lines = fs.readFileSync(path.join(ROOT, 'logs', 'watchtower-testnet.jsonl'), 'utf8').trim().split('\n');
      for (const l of lines) { try { const d = JSON.parse(l); if (d.type === 'verdict') vd.push(d); } catch (e) {} }
    } catch (e) {}
    console.log(`\nverdict: ${vd.length} مورد | ours=false: ${vd.filter((v) => v.ours === false).length} | outDest نمونه: ${vd[0] ? vd[0].outDest : '—'}`);
  }
  console.log(`\nمقصدها: ${DESTS} آدرس (حالت ${DESTS > 1 ? 'pool' : 'single'}) — ${credited}/${plan.length} برداشت به یکی از مقصدها رسید`);
  console.log(`نتیجه: ${won}/${plan.length} برد`);
  const expect = plan.length;
  //  حالت --rival سناریوی باخت است: موفقیت = هیچ برداشتی به مقصد ما نرسد و verdict برای همه ثبت شود
  if (RIVAL) {
    const vd = (() => { try {
      return fs.readFileSync(path.join(ROOT, 'logs', 'watchtower-testnet.jsonl'), 'utf8').trim().split('\n')
        .map((l) => { try { return JSON.parse(l); } catch (e) { return null; } })
        .filter((d) => d && d.type === 'verdict' && d.ours === false);
    } catch (e) { return []; } })();
    process.exit(credited === 0 && vd.length >= expect ? 0 : 1);
  }
  process.exit(won === expect ? 0 : 1);
})().catch((e) => { console.error('[E2E-ERR]', e); process.exit(2); });
