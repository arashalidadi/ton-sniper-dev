/**
 * tools/panel.js — پنل وضعیت سبک (پاسخ به پرسش «پنل ساده»)
 *
 * طراحی صفر-اثر:
 *  • کاملاً جدا از فرایند شلیک/گوش‌دادن است — یک پروسهٔ مستقل که فقط «فایل می‌خواند».
 *  • منبع داده: logs/status.json (ضربانِ خودِ برنامه؛ هر ۲ ثانیه با rename اتمی نوشته می‌شود)
 *    و انتهای logs/watchtower-<net>.jsonl (تاخوانی ۲۵۶KB آخر).
 *  • هیچ اتصالی به برنامه ندارد، هیچ درخواستی از شبکهٔ TON نمی‌زند؛ اگر برنامه هم
 *    نباشد، پنل همان را صادقانه نشان می‌دهد («ضربان کهنه/برنامه اجرا نیست»).
 *  ⇒ حتی اگر پنل زیر فشار باشد یا crash کند، گوش‌دادن و شلیک ۱ms هم عوض نمی‌شود.
 *
 * اجرا:
 *   npm run panel            # روی PANEL.host:PANEL.port از config (پیش‌فرض 127.0.0.1:8787)
 *   # مشاهده از راه دور: SSH tunnel —
 *   ssh -L 8787:127.0.0.1:8787 duna@SERVER   و بعد http://127.0.0.1:8787
 * (پنل عمداً فقط روی localhost گوش می‌دهد تا از اینترنت پیدا نباشد.)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const cfg = require('../config');
const PANEL = (cfg.PANEL && cfg.PANEL.port) ? cfg.PANEL : { host: '127.0.0.1', port: 8787 };
const LOGDIR = path.join(__dirname, '..', 'logs');
const STATUS = path.join(LOGDIR, 'status.json');

const INTERESTING = new Set([
  'deposit', 'withdrawn', 'refire', 'burst-summary', 'burst-abort',
  'ws-dead-warning', 'pool-error', 'no-withdrawal', 'ready', 'pools-ready',
]);

function readStatus() {
  try {
    const s = JSON.parse(fs.readFileSync(STATUS, 'utf8'));
    s.heartbeatAge = Math.max(0, Math.round((Date.now() - s.ts) / 1000));
    s.fresh = s.heartbeatAge <= 10;
    return s;
  } catch (e) { return null; }
}

function tailFromFile(file, bytes, max) {
  try {
    if (!fs.existsSync(file)) return [];
    const fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const len = Math.min(bytes, size);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n').filter(Boolean).slice(1); // اولین خط ممکن است نیمه باشد
    const out = [];
    for (let i = lines.length - 1; i >= 0 && out.length < max; i--) {
      let r = null;
      try { r = JSON.parse(lines[i]); } catch (e) { continue; }
      if (r && INTERESTING.has(r.type)) out.push(r);
    }
    return out.reverse();
  } catch (e) { return []; }
}

function pickNet(status) {
  const net = status && status.net ? status.net : (cfg.NETWORK || 'testnet');
  return net;
}

function apiPayload() {
  const status = readStatus();
  const net = pickNet(status);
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
  return { ts: Date.now(), status, net, events, agg };
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtEvent(e) {
  const t = new Date(e.ts).toLocaleTimeString('en-GB');
  switch (e.type) {
    case 'deposit': return `${t} — 🎯 واریز ${esc(e.walletId)}/${esc(e.version)} از ${esc(e.source)}${e.detail && e.detail.value ? ' (' + (e.detail.value / 1e9).toFixed(4) + ' TON)' : ''}`;
    case 'withdrawn': return `${t} — ✅ برداشت شد ${esc(e.walletId)}/${esc(e.version)} — تشخیص→تسویه ${e.latencyMs}ms`;
    case 'refire': return `${t} — 🔁 شلیک مجدد #${e.refire} ${esc(e.walletId)}/${esc(e.version)} — مانده ${((e.balance || 0) / 1e9).toFixed(4)} TON`;
    case 'burst-summary': return `${t} — 💥 انفجار ${esc(e.key)}: ${e.fired.TA + e.fired.TC} درخواست (TA=${e.fired.TA} TC=${e.fired.TC}) ok=${e.ok.TA + e.ok.TC} 429=${e.rl.TA + e.rl.TC}${e.aborted ? ' [قطع زودهنگام]' : ''}`;
    case 'burst-abort': return `${t} — ⚠️ قطع زودهنگام ${esc(e.key)} (seqno کهنه)`;
    case 'ws-dead-warning': return `${t} — 🔴 هر دو WS مرده — پولینگ پشتیبان فعال`;
    case 'pool-error': return `${t} — 🟠 خطای استخر ${esc(e.tag)}: ${esc(e.err)}`;
    case 'no-withdrawal': return `${t} — ❌ برداشت نشد ${esc(e.walletId)}/${esc(e.version)}`;
    case 'ready': return `${t} — 🚀 آماده — ${e.addresses} آدرس / ${e.wallets} ولت — انفجار ${e.burst.ta}+${e.burst.tc}rps×${e.burst.ms / 1000}s`;
    case 'pools-ready': return `${t} — 🧊 استخرها آماده (${e.pools} استخر)`;
    default: return `${t} — ${esc(e.type)}`;
  }
}

const PAGE = `<!doctype html>
<html lang="fa" dir="rtl"><head><meta charset="utf-8">
<title>ton-sniper — پنل وضعیت</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { --bg:#0e1116; --card:#161b22; --line:#232a33; --txt:#d7dde5; --dim:#8b949e;
          --green:#3fb950; --red:#f85149; --cyan:#58d6f0; --yellow:#d29922; --blue:#6cb6ff; }
  body { background:var(--bg); color:var(--txt); font:14px/1.7 system-ui, Tahoma, sans-serif; margin:0; padding:24px; }
  h1 { font-size:20px; margin:0 0 4px; } .sub { color:var(--dim); font-size:12px; margin-bottom:18px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(230px,1fr)); gap:12px; margin-bottom:18px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:14px 16px; }
  .card b { display:block; font-size:11px; color:var(--dim); font-weight:600; margin-bottom:6px; }
  .card .v { font-size:20px; font-weight:700; }
  .ok { color:var(--green);} .bad { color:var(--red);} .warn { color:var(--yellow);} .dim { color:var(--dim);} .cy { color:var(--cyan);} .bl { color:var(--blue);}
  table { width:100%; border-collapse:collapse; background:var(--card); border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  td { padding:7px 12px; border-top:1px solid var(--line); font-size:13px; direction:rtl; }
  tr:first-child td { border-top:none; }
  .mono { font-family:ui-monospace,Consolas,monospace; direction:ltr; text-align:left; }
  .dead { opacity:.55; }
</style></head><body>
<h1>🎯 ton-sniper — پنل وضعیت</h1>
<div class="sub" id="netinfo">…</div>
<div class="grid">
  <div class="card"><b>ضربان برنامه</b><div class="v" id="hb">—</div><div class="dim" id="hbAge"></div></div>
  <div class="card"><b>گوش‌دادن (WS)</b><div class="v" id="ws">—</div><div class="dim" id="wsMsg"></div></div>
  <div class="card"><b>استخر BOC</b><div class="v" id="pool">—</div><div class="dim" id="poolItems"></div></div>
  <div class="card"><b>انفجار فعال</b><div class="v" id="burst">—</div><div class="dim" id="events"></div></div>
  <div class="card"><b>انفجارهای اخیر (پنجرهٔ لاگ)</b><div class="v" id="aggN">—</div><div class="dim" id="aggD"></div></div>
  <div class="card"><b>برداشت‌ها / شلیک مجدد</b><div class="v" id="wr">—</div><div class="dim">در همین پنجرهٔ لاگ</div></div>
</div>
<table id="feed"><tbody><tr><td class="dim">در حال خواندن لاگ…</td></tr></tbody></table>
<script>
const COLOR = { deposit:'cy', withdrawn:'ok', refire:'warn', 'burst-summary':'bl', 'burst-abort':'warn',
  'ws-dead-warning':'bad', 'pool-error':'warn', 'no-withdrawal':'bad', ready:'dim', 'pools-ready':'dim' };
async function tick() {
  try {
    const r = await fetch('/api/status'); const d = await r.json();
    const s = d.status;
    document.getElementById('netinfo').textContent =
      'شبکه: ' + d.net + ' | حالت: ' + (s ? s.mode : '?') + ' | pid: ' + (s ? s.pid : '—') +
      ' | uptime: ' + (s ? (s.uptimeSec/3600).toFixed(1) + ' ساعت' : '—') + ' | نسخه: ' + (s ? s.version : '—');
    if (!s) {
      document.getElementById('hb').textContent = 'برنامه اجرا نیست'; document.getElementById('hb').className = 'v bad';
    } else {
      const hb = document.getElementById('hb');
      hb.textContent = s.fresh ? 'زنده ✓' : 'کهنه ⚠'; hb.className = 'v ' + (s.fresh ? 'ok' : 'bad');
      document.getElementById('hbAge').textContent = 'آخرین ضربان: ' + s.heartbeatAge + ' ثانیه پیش';
      const ws = document.getElementById('ws');
      ws.textContent = s.wsAlive + ' / ' + s.wsTarget; ws.className = 'v ' + (s.wsAlive === s.wsTarget ? 'ok' : 'bad');
      document.getElementById('wsMsg').textContent = 'پیام‌ها: ' + s.wsMsgCount + ' | آخرین: ' +
        (s.lastWsMsgAt ? Math.round((Date.now()-s.lastWsMsgAt)/1000) + 's پیش' : '—');
      document.getElementById('pool').textContent = s.pools || '—';
      document.getElementById('poolItems').textContent = 'BOC آماده: ' + (s.poolItems || 0);
      const b = document.getElementById('burst');
      b.textContent = (s.burst && s.burst !== 'idle') ? 'شلیک!' : 'آماده'; b.className = 'v ' + ((s.burst && s.burst !== 'idle') ? 'warn' : 'ok');
      document.getElementById('events').textContent = 'کل رویدادها: ' + s.events;
    }
    document.getElementById('aggN').textContent = d.agg.bursts;
    document.getElementById('aggD').textContent = d.agg.fired + ' درخواست | ok ' + d.agg.ok + ' | 429: ' + d.agg.rl429 + (d.agg.rl429 ? ' ⚠' : ' ✓');
    document.getElementById('wr').textContent = d.agg.wins + ' ✅ / ' + d.agg.refires + ' 🔁';
    const tb = document.querySelector('#feed tbody');
    tb.innerHTML = d.events.length
      ? d.events.map((e) => '<tr><td class="mono ' + (COLOR[e.type] || '') + '">' + escapeHtml(fmtEv(e)) + '</td></tr>').join('')
      : '<tr><td class="dim">هنوز رویدادی نیست…</td></tr>';
  } catch (e) { /* حلقه بعدی */ }
}
function escapeHtml(s){return s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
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
    case 'pools-ready': return t+' | POOLS-READY';
    default: return t+' | '+e.type;
  }
}
tick(); setInterval(tick, 2000);
</script></body></html>`;

const server = http.createServer((req, res) => {
  if (req.url === '/api/status') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(apiPayload()));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(PAGE);
});

server.listen(PANEL.port, PANEL.host || '127.0.0.1', () => {
  console.log(`پنل وضعیت: http://${PANEL.host || '127.0.0.1'}:${PANEL.port}  (فقط localhost — از راه دور با SSH tunnel)`);
  console.log('منبع داده: logs/status.json + tail لاگ — هیچ اثری روی برنامهٔ اصلی ندارد');
});
