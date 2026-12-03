/**
 * tools/status.js — نمایش وضعیت زندهٔ برنامه از logs/status.json (بدون اتصال به فرایند)
 *
 * اجرا: node tools/status.js        یک بار نمایش
 *       watch -n2 node tools/status.js   نمایش پیوسته
 */
const fs = require('fs');
const path = require('path');

const f = path.join(__dirname, '..', 'logs', 'status.json');
if (!fs.existsSync(f)) {
  console.log('✗ logs/status.json نیست — یا برنامه اجرا نیست یا تازه رفته بالا (تا ۲ ثانیه صبر کنید)');
  process.exit(1);
}
const s = JSON.parse(fs.readFileSync(f, 'utf8'));
const age = Math.round((Date.now() - s.ts) / 1000);
const TON = 1e9;
console.log('═══════ وضعیت ton-sniper ═══════');
console.log(`شبکه/حالت : ${s.net} / ${s.mode}   (pid=${s.pid})`);
console.log(`ضربان     : ${age} ثانیه پیش ${age > 10 ? '  ⚠ ضربان کند — برنامه مشکل دارد؟' : '✓'}`);
console.log(`فعالیت    : ${(s.uptimeSec / 3600).toFixed(1)} ساعت`);
console.log(`گوش‌دادن  : WS زنده ${s.wsAlive}/${s.wsTarget} | پیام‌های دریافتی=${s.wsMsgCount} | آخرین پیام=${s.lastWsMsgAt ? Math.round((Date.now() - s.lastWsMsgAt) / 1000) + 's پیش' : '—'}`);
console.log(`استخرها   : ${s.pools} | BOC آماده=${s.poolItems}`);
console.log(`انفجار    : ${s.burst} | رویدادها=${s.events}`);
// وضعیت برداشت توکن/NFT (نسخهٔ ۳.۱ به بعد)
if (s.withdraw && (s.withdraw.activeCount || 0) > 0) {
  console.log('برداشت توکن : ' + s.withdraw.activeCount + ' مأموریت فعال');
  for (const j of (s.withdraw.jobs || [])) {
    console.log(`   • ${j.asset} از ${j.walletId}/${j.version} — ${j.state} (تلاش ${j.attempts}, ok=${j.firedOk}/429=${j.firedRl}/err=${j.firedErr})`);
  }
}
