#!/usr/bin/env node
/**
 * tools/diag-bundle.js — یک فایلِ «همه‌چیز» برای عیب‌یابی از راه دور
 *
 * چرا: توسعه‌دهنده (یا مدل/عامل بیرونی) به سرور SSH ندارد. این ابزار یک فایل متنی می‌سازد
 * که با یک بار فرستادن در تلگرام/چت، تصویر کامل وضعیت را می‌دهد — با «ماسک‌کردنِ» سکرت‌ها.
 *
 *   node tools/diag-bundle.js                # → runtime/diag-<ts>.txt
 *   node tools/diag-bundle.js --print        # چاپ در stdout (برای کپی/پیست)
 *   node tools/diag-bundle.js --lines 1500   # تعداد خط لاگ (پیش‌فرض 400)
 *
 * چه چیزی داخلش است: نسخهٔ کد/برنچ، وضعیت سرویس و پنل، healthz، status.json،
 * شکلِ config (تعداد ولت/کلید، بدون هیچ سکرتی)، متغیرهای محیطی با مقادیر ماسک‌شده،
 * و انتهای لاگ‌ها با ماسک توکن/کلید/سید.
 *
 * چه چیزی هرگز داخلش نیست: سید/مخفی، توکن بات، کلید API، token پنل — همه با *** جایگزین می‌شوند.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ARGS = process.argv.slice(2);
const PRINT = ARGS.includes('--print');
const LINES = (() => {
  const i = ARGS.indexOf('--lines');
  const n = i >= 0 ? parseInt(ARGS[i + 1], 10) : 400;
  return Number.isFinite(n) && n > 0 ? Math.min(n, 5000) : 400;
})();

// ───────────── ماسک‌کردن سکرت‌ها ─────────────
const SECRET_KEYS = /^(TG_BOT_TOKEN|TG_CHAT_ID|PANEL_TOKEN|CTL_TOKEN|SNIPER_CONFIG_B64|SNIPER_CONFIG_JSON|TONAPI_KEYS?|TONCENTER_KEYS?|API_KEY|SECRET|PRIVATE_KEY|MNEMONIC)$/i;

function maskText(s) {
  if (!s) return s;
  return String(s)
    // توکن بات تلگرام:  123456789:AAH...
    .replace(/\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/g, '***BOT_TOKEN***')
    // کلیدهای ۶۴ کاراکتری هگز (toncenter/tonapi)
    .replace(/\b[a-fA-F0-9]{64}\b/g, '***HEX64***')
    // توکن در URL
    .replace(/([?&](?:token|key|api_key)=)[^&\s"']+/gi, '$1***')
    .replace(/\b(token|secret|password|passwd|authorization)\s*=\s*[^&\s"']+/gi, '$1=***')
    // مقدارهای طولانی base64/urlsafe (سید/کانفیگ)
    .replace(/\b[A-Za-z0-9+/_-]{60,}={0,2}/g, (m) => (m.length > 90 ? '***B64***' : m))
    // خطوط «key: value» برای کلیدهای حساس (در env و لاگ)
    .replace(/^([A-Z0-9_]*(?:TOKEN|SECRET|KEY|MNEMONIC|SEED|PASS)[A-Z0-9_]*\s*[=:]\s*)(.+)$/gim, '$1***')
    // سید ۱۲/۲۴ کلمه‌ای — فقط در خطوطی که صریحاً به سید اشاره می‌کنند
    //  (ماسک‌کردن همهٔ جمله‌های ۱۲+ کلمه‌ای، لاگ‌های واقعی را نابود می‌کرد)
    .split('\n')
    .map((line) => (/mnemonic|seed|سید|عبارت بازیابی/i.test(line)
      ? line.replace(/\b((?:[a-z]{3,10}\s+){11,23}[a-z]{3,10})\b/g, '***MNEMONIC***')
      : line))
    .join('\n');
}

function safeRead(p, maxBytes = 512 * 1024) {
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return null;
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(Math.min(st.size, maxBytes));
    fs.readSync(fd, buf, 0, buf.length, Math.max(0, st.size - buf.length));
    fs.closeSync(fd);
    return buf.toString('utf8');
  } catch (e) { return null; }
}

function sh(cmd, args) {
  try {
    return execFileSync(cmd, args, { cwd: ROOT, timeout: 4000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch (e) { return ''; }
}

function tailLines(text, n) {
  if (!text) return '(خالی)';
  const l = text.split('\n');
  return l.slice(-n).join('\n');
}

function envDump() {
  const keys = Object.keys(process.env).sort();
  const interesting = keys.filter((k) => /^(SNIPER_|TG_|PANEL_|CTL_|TON|PORT$|NODE_|RUN_MODE|PANEL_OFF|TZ$|HOSTNAME$|RAILWAY|RENDER|FLY|VERCEL|KOYEB)/i.test(k));
  const rows = interesting.map((k) => {
    const v = process.env[k] || '';
    const val = SECRET_KEYS.test(k) || /TOKEN|SECRET|KEY|B64/i.test(k) ? (v ? `***(${v.length} chars)***` : '(خالی)') : maskText(v);
    return `${k}=${val}`;
  });
  return rows.length ? rows.join('\n') : '(هیچ متغیر مرتبطی ست نشده)';
}

function configShape() {
  const p = path.join(ROOT, 'config.js');
  if (!fs.existsSync(p)) return 'config.js وجود ندارد';
  const src = fs.readFileSync(p, 'utf8');
  const count = (re) => (src.match(re) || []).length;
  const w24 = count(/mnemonic\s*:/g);
  const versions = ['v3R1', 'v3R2', 'v4R2', 'v5R1'].map((v) => `${v}:${count(new RegExp(`'${v}'`, 'g'))}`).join(' ');
  const keys = {
    TONAPI_KEYS: count(/TONAPI_KEYS\s*[:=]/g),
    TONCENTER_KEYS: count(/TONCENTER_KEYS\s*[:=]/g),
    'apiKey:': count(/apiKey\s*:/g),
  };
  const destSingle = /mode\s*:\s*'single'/.test(src);
  return [
    `تعداد سید (mnemonic:) : ${w24}`,
    `تکرار نسخه‌ها در کانفیگ: ${versions}`,
    `کلیدها: ${JSON.stringify(keys)}`,
    `DEST.mode: ${destSingle ? 'single (خزانه)' : 'pool'}`,
    `اندازهٔ فایل: ${Buffer.byteLength(src)} بایت`,
  ].join('\n');
}

function statusSection() {
  const p = path.join(ROOT, 'logs', 'status.json');
  const raw = safeRead(p, 256 * 1024);
  if (!raw) return 'status.json موجود نیست (برنامه هنوز تیک وضعیت نداده)';
  try {
    const s = JSON.parse(raw);
    const pick = {
      ts: new Date(s.ts || Date.now()).toISOString(),
      uptimeSec: s.uptimeSec, net: s.net, mode: s.mode, commit: s.commit,
      wsAlive: s.wsAlive, wsTarget: s.wsTarget, wsMsgCount: s.wsMsgCount,
      pools: s.pools, burst: s.burst, heapMB: s.heapMB, rssMB: s.rssMB,
      rpcRates: s.rpcRates, withdraw: s.withdraw && { enabled: s.withdraw.enabled, activeCount: s.withdraw.activeCount },
      fireLatency: s.metrics && s.metrics.fireLatency,
      eventLoop: s.metrics && s.metrics.eventLoop,
    };
    return JSON.stringify(pick, null, 1);
  } catch (e) { return 'status.json خوانده نشد'; }
}

function main() {
  const now = new Date();
  const parts = [];
  const add = (title, body) => parts.push(`\n===== ${title} =====\n${body}`);

  add('هویت', [
    `زمان: ${now.toISOString()} (${now.toString()})`,
    `نمونه: ${process.env.SNIPER_INSTANCE || '—'}`,
    `مسیر: ${ROOT}`,
    `میزبان: ${os.hostname()} | ${os.type()} ${os.release()} | ${os.arch()}`,
    `پلتفرم: ${process.env.RAILWAY_ENVIRONMENT ? 'Railway' : process.env.RENDER ? 'Render' : process.env.FLY_APP_NAME ? 'Fly' : fs.existsSync('/.dockerenv') ? 'Docker' : 'VPS/سایر'}`,
    `نود: ${process.version} | npm: ${sh('npm', ['-v']) || '?'}`,
    `برنچ/کامیت: ${sh('git', ['rev-parse', '--abbrev-ref', 'HEAD']) || '?'} @ ${sh('git', ['rev-parse', '--short', 'HEAD']) || '?'}`,
    `منابع: ${os.cpus().length} CPU | ${Math.round(os.totalmem() / 1048576)}MB RAM | load ${os.loadavg().map((x) => x.toFixed(2)).join(' ')}`,
    `دیسک: ${(() => { try { return sh('df', ['-h', ROOT]).split('\n').pop(); } catch (e) { return '?'; } })()}`,
  ].join('\n'));

  add('سرویس (ctl)', maskText(sh('bash', ['deploy/ctl.sh', 'status']) || '(ctl.sh اجرا نشد)'));

  // health پنل
  let health = '';
  const port = process.env.PANEL_PORT || process.env.PORT || '8899';
  try {
    health = sh('curl', ['-fsS', '--max-time', '3', `http://127.0.0.1:${port}/healthz`]) || '(بدون پاسخ)';
  } catch (e) { health = '(پاسخ نداد)'; }
  add('healthz', `پورت ${port} → ${maskText(health)}`);

  add('status.json', statusSection());
  add('شکل config (بدون سکرت)', configShape());
  add('متغیرهای محیطی (ماسک‌شده)', envDump());

  const outLog = tailLines(safeRead(path.join(ROOT, 'logs', 'stdout.log')), LINES);
  add(`لاگ stdout (${LINES} خط آخر)`, maskText(outLog));
  const panelLog = safeRead(path.join(ROOT, 'logs', 'panel.log'));
  if (panelLog) add('لاگ پنل (آخر)', maskText(tailLines(panelLog, 120)));

  const errLines = (maskText(outLog) || '').split('\n').filter((l) => /ERROR|FATAL|✗|ECONN|ETIMEDOUT|429|401|500|heap|OOM/i.test(l));
  add('خطوط خطا/هشدار مهم', errLines.length ? errLines.slice(-60).join('\n') : '(خطای برجسته‌ای نیست)');

  const lastErr = safeRead(path.join(ROOT, 'runtime', 'last-error.txt'));
  if (lastErr) add('آخرین خطای ثبت‌شده', maskText(lastErr));

  const sample = safeRead(path.join(ROOT, 'logs', 'ws-sample.jsonl'), 20000);
  if (sample) add('نمونهٔ پیام WS (۲۰KB آخر، ماسک‌شده)', maskText(sample));

  const text = `# diag-bundle — ${now.toISOString()}\n${parts.join('\n')}\n`;
  if (PRINT) { process.stdout.write(text); return; }

  const dir = path.join(ROOT, 'runtime');
  fs.mkdirSync(dir, { recursive: true });
  const ts = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const file = path.join(dir, `diag-${ts}.txt`);
  fs.writeFileSync(file, text, { mode: 0o600 });
  //  نگه‌داشتن فقط ۵ فایل آخر
  try {
    const olds = fs.readdirSync(dir).filter((f) => f.startsWith('diag-')).sort();
    for (const f of olds.slice(0, Math.max(0, olds.length - 5))) fs.unlinkSync(path.join(dir, f));
  } catch (e) { /* */ }
  console.log(file);
}

try { main(); } catch (e) { console.error('✗ diag-bundle: ' + e.message); process.exit(1); }
