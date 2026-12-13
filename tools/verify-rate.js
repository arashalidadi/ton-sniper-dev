#!/usr/bin/env node
/**
 * tools/verify-rate.js — «آیا واقعاً همان تعداد درخواست در ثانیه که انتخاب می‌کنم ارسال می‌شود؟»
 *
 * روش: یک provider قلابی محلی (پروسهٔ جدا) که «هر درخواستِ رسیده» را با ثانیهٔ دیوار
 * می‌شمارد، سپس `tools/stream.js` واقعی را با همان فلگ‌های پنل اجرا می‌کند و نرخِ
 * **رسیده‌ها** را با نرخِ **درخواستی** مقایسه می‌کند. هیچ شبکهٔ TON لازم نیست.
 *
 * اجرا:
 *   node tools/verify-rate.js 20 10        # ۲۰ درخواست/ثانیه برای ۱۰ ثانیه
 *   node tools/verify-rate.js 20 10 both   # TONAPI + Toncenter
 *   RATE=40 SECS=6 node tools/verify-rate.js
 */
'use strict';

const { spawn } = require('child_process');
const https = require('https');
const fs = require('fs');
const path = require('path');

const RATE = Number(process.argv[2] || process.env.RATE || 20);
const SECS = Number(process.argv[3] || process.env.SECS || 10);
const EP = process.argv[4] || process.env.EP || 'tonapi';
const WALLET = process.env.WALLET || 'W38';
const VERSION = process.env.VERSION || 'v4R2';
const ROOT = path.join(__dirname, '..');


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
const perSec = new Map();
const srv = https.createServer(opts, (req, res) => {
  if (req.url === '/report') { res.end(JSON.stringify([...perSec.entries()].sort((a,b)=>a[0]-b[0]))); return; }
  req.resume();
  req.on('end', () => {
    const s = Math.floor(Date.now() / 1000);
    perSec.set(s, (perSec.get(s) || 0) + 1);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
  });
});
srv.listen(0, '127.0.0.1', () => console.log('PORT=' + srv.address().port));
`;

function startProvider() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', PROVIDER_SRC], {
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, TLS_KEY: '/tmp/k.pem', TLS_CERT: '/tmp/c.pem' },
    });
    child.unref();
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

const getJson = (port, p) => new Promise((resolve) => {
  https.get({ host: '127.0.0.1', port, path: p, rejectUnauthorized: false, agent: false }, (res) => {
    let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { resolve([]); } });
  }).on('error', () => resolve([]));
});

async function main() {
  ensureCert();
  if (!fs.existsSync('/tmp/c.pem')) {
    console.error('ابتدا گواهی موقت بساز: openssl req -x509 -newkey rsa:2048 -nodes -keyout /tmp/k.pem -out /tmp/c.pem -days 2 -subj "/CN=127.0.0.1"');
    process.exit(1);
  }
  const { port } = await startProvider();
  const env = {
    ...process.env,
    NODE_TLS_REJECT_UNAUTHORIZED: '0',
    SNIPER_TONAPI_SEND: `https://127.0.0.1:${port}/ta`,
    SNIPER_TONCENTER_RPC: `https://127.0.0.1:${port}/tc`,
  };
  const args = [
    path.join(ROOT, 'tools', 'stream.js'),
    '--wallet', WALLET, '--version', VERSION,
    '--rate', String(RATE), '--secs', String(SECS),
    '--ep', EP, '--mode', 'load', '--seqno', '1',
    '--keys', 'T6,T4', '--tc-keys', 'C01,C02',
  ];
  console.log('─'.repeat(72));
  console.log(`درخواست: ${RATE}/s × ${SECS}s | سرویس: ${EP} | ولت ${WALLET}/${VERSION}`);
  const startedAt = Date.now();
  const child = spawn(process.execPath, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let tail = '';
  child.stdout.on('data', (d) => { tail += d.toString(); });
  child.stderr.on('data', (d) => { tail += d.toString(); });
  const done = new Promise((r) => child.on('exit', r));
  await done;
  const elapsed = (Date.now() - startedAt) / 1000;
  const rows = await getJson(port, '/report');
  //  ثانیهٔ شروع/پایان را کنار بگذار (ناقص‌اند)
  const mid = rows.slice(1, -1);
  const counts = mid.map((r) => r[1]);
  const avg = counts.length ? counts.reduce((a, b) => a + b, 0) / counts.length : 0;
  //  سقف مؤثر را از خروجی خود برنامه بگیر (governor/کلیدها ممکن است کمتر از --rate اجازه دهند)
  const m = tail.match(/سقف مؤثر\s*:\s*TA=(\d+)\/s\s*\+\s*TC=(\d+)\/s/);
  const expected = m ? Number(m[1]) + Number(m[2]) : RATE;
  console.log(`برنامه در ${elapsed.toFixed(1)}s تمام شد | ثانیه‌های کامل: ${counts.length}`);
  console.log(`نرخ رسیده در هر ثانیه: ${counts.join(', ')}`);
  console.log(`میانگین رسیده: ${avg.toFixed(2)}/s | درخواستی: ${RATE}/s | سقف مؤثر: ${expected}/s`);
  const ok = Math.abs(avg - expected) <= Math.max(1, expected * 0.1);
  if (ok && expected < RATE) {
    console.log(`✅ نرخ دقیقاً روی «سقف مؤثر» نشست (${expected}/s). برای رسیدن به ${RATE}/s کلید بیشتری لازم است (caps در config).`);
  } else if (ok) {
    console.log('✅ نرخ دقیقاً همان است که انتخاب شد.');
  } else {
    console.log('⚠ اختلاف بیش از ۱۰٪ — governor یا سقف کلیدها را چک کن.');
  }
  if (!ok) console.log('— خروجی برنامه —\n' + tail.split('\n').filter((l) => l.startsWith('[SEC]')).slice(-4).join('\n'));
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
