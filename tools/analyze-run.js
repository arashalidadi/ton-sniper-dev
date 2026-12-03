/**
 * tools/analyze-run.js — تحلیل نتایج تست: از ارسال واریز تا برداشت (زمان‌بندی کامل)
 *
 * اجرا: node tools/analyze-run.js [testnet|mainnet] [آخرین N ساعت]
 *
 * ورودی: logs/fund-log.jsonl (لحظهٔ ارسال واریز) + logs/watchtower-<net>.jsonl
 * خروجی: جدول زمانی هر تست: ارسال→تشخیص→شلیک→اولین پاسخ موفق→تسویه + آمار انفجار و شلیک مجدد
 */
const fs = require('fs');
const path = require('path');

const NET = (process.argv[2] || 'testnet').toLowerCase();
const HOURS = parseFloat(process.argv[3] || '24');
const dir = path.join(__dirname, '..', 'logs');
const read = (f) => {
  const p = path.join(dir, f);
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
};

const funds = read('fund-log.jsonl').filter((e) => e.type === 'fund' && e.net === NET && Date.now() - e.ts < HOURS * 3600e3);
const wt = read(`watchtower-${NET}.jsonl`);
const deposits = wt.filter((e) => e.type === 'deposit');
const bursts = wt.filter((e) => e.type === 'burst-start');
const summaries = wt.filter((e) => e.type === 'burst-summary');
const wins = wt.filter((e) => e.type === 'withdrawn');
const misses = wt.filter((e) => e.type === 'no-withdrawal');
const refires = wt.filter((e) => e.type === 'refire');

console.log(`═══ تحلیل ${NET} (چند ساعت اخیر: ${HOURS}) ═══`);
console.log(`واریزهای تست: ${funds.length} | تشخیص واریز: ${deposits.length} | انفجار: ${bursts.length} | شلیک مجدد: ${refires.length} | برداشت موفق: ${wins.length} | ناموفق: ${misses.length}`);
console.log('─'.repeat(110));

// زنجیرهٔ هر تست: fund → deposit → burst → summary → win
for (const f of funds) {
  const dot = f.to.lastIndexOf('.');
  const wId = f.to.slice(0, dot);
  const ver = f.to.slice(dot + 1);
  const key = wId + '|' + ver;
  const dep = deposits
    .filter((d) => d.walletId === wId && d.version === ver && d.ts >= f.ts - 5000 && d.ts - f.ts < 120000)
    .sort((a, b) => a.ts - b.ts)[0];
  const b = bursts
    .filter((x) => x.key === key && x.started >= f.ts - 5000 && x.started - f.ts < 120000)
    .sort((a, b2) => a.started - b2.started)[0];
  const s = summaries.find((x) => b && x.key === b.key && x.started === b.started);
  const w = wins.filter((x) => b && x.walletId === wId && x.version === ver && x.ts > b.started && x.ts - b.started < 60000)
    .sort((a, b2) => a.ts - b2.ts)[0];
  const fmt = (t) => (t !== null && t >= 0 ? '+' + t + 'ms' : '—');
  const det = dep ? dep.ts - f.ts : null;
  const fire = b ? b.started - f.ts : null;
  let firstOk = null;
  if (b) {
    const fires = wt.filter((e) => e.type === 'fire' && e.walletId === wId && e.version === ver && e.ts >= b.started && e.ts < b.started + 15000 && e.kind === 'ok');
    if (fires.length) firstOk = Math.min(...fires.map((e) => e.ts)) - f.ts;
  }
  const win = w ? w.ts - f.ts : null;
  const detToWin = w && dep ? w.ts - dep.ts : null;
  const included = dep || b;
  const tag = included ? '' : '   ← پیام ثبت نشد (زنجیره نپذیرفت)';
  const ref = wt.filter((e) => e.type === 'refire' && e.walletId === wId && e.ts >= f.ts && e.ts - f.ts < 120000).length;
  console.log(`${f.to.padEnd(9)} amount=${String(f.amount).padEnd(6)} ارسال→تشخیص=${fmt(det)}  ارسال→شلیک=${fmt(fire)}  ارسال→اولین200=${fmt(firstOk)}  ارسال→تسویه=${fmt(win)}  تشخیص→تسویه=${fmt(detToWin)}${ref ? '  refire×' + ref : ''}${tag}`);
  if (s) {
    const p = s.planned, fr = s.fired;
    console.log(`          انفجار: TA=${fr.TA}/${p.TA} TC=${fr.TC}/${p.TC} | 429: TA=${s.rl.TA} TC=${s.rl.TC} | ok: TA=${s.ok.TA} TC=${s.ok.TC} | state: TA=${s.state.TA} TC=${s.state.TC}${s.aborted ? ' | قطع زودهنگام' : ''}`);
  }
}
console.log('─'.repeat(110));
const plannedTA = summaries.reduce((x, s) => x + s.planned.TA, 0);
const firedTA = summaries.reduce((x, s) => x + s.fired.TA, 0);
const plannedTC = summaries.reduce((x, s) => x + s.planned.TC, 0);
const firedTC = summaries.reduce((x, s) => x + s.fired.TC, 0);
const rlTA = summaries.reduce((x, s) => x + s.rl.TA, 0);
const rlTC = summaries.reduce((x, s) => x + s.rl.TC, 0);
const okTA = summaries.reduce((x, s) => x + s.ok.TA, 0);
const okTC = summaries.reduce((x, s) => x + s.ok.TC, 0);
const winsLat = wins.map((w) => w.latencyMs);
console.log(`جمع انفجارها: TA ${firedTA}/${plannedTA} (ok=${okTA}) | TC ${firedTC}/${plannedTC} (ok=${okTC}) | مجموع 429: ${rlTA + rlTC}`);
if (winsLat.length) {
  const avg = Math.round(winsLat.reduce((a, b) => a + b, 0) / winsLat.length);
  console.log(`تأخیر تشخیص→تسویه: min=${Math.min(...winsLat)}ms avg=${avg}ms max=${Math.max(...winsLat)}ms (${winsLat.length} برداشت)`);
}
