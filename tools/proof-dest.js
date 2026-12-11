/**
 * proof-dest.js — اثبات زندهٔ مقصد برداشت (بدون هیچ ارسالی به شبکه)
 *
 * چه چیزی را ثابت می‌کند؟
 *   ۱) DEST.mode و destList واقعیِ برنامه را نشان می‌دهد (همان خط ۶۶ watchtower.js)
 *   ۲) چرخش مقصدها: در یک انفجار، هر ۶۰ آدرس چند بار سهم می‌گیرد (یک‌به‌یک، نه تصادفی)
 *   ۳) برای هر نسخهٔ شلیکی و «هر یک از مقصدها» یک BOC واقعی می‌سازد و هش مقصد را
 *      از بایت‌های همان BOC امضاشده بیرون می‌کشد و با مقدار اعلام‌شده مقایسه می‌کند.
 *
 * اجرا:  node tools/proof-dest.js
 * خروج با کد ۰ یعنی همهٔ مقصدها داخل BOC تأیید شدند.
 */
const cfg = require('../config');
const { createBuilder } = require('../src/lib/boc');
const { CommentSource } = require('../src/lib/comments');
const { destHashesIn, hashOf, friendly } = require('./boc-dest');

(async () => {
  // دقیقاً همان خط ۶۶ watchtower.js
  const destList = (cfg.DEST.mode === 'pool' && cfg.DEST.pool.length) ? cfg.DEST.pool : [cfg.DEST.single];
  const poolTarget = Math.ceil((cfg.BURST.TA_RPS + cfg.BURST.TC_RPS) * (cfg.BURST.MS / 1000)) + cfg.STABILITY.POOL.margin;
  const source = new CommentSource(cfg.COMMENTS, destList, poolTarget);

  console.log('=== config و مقصدها ===');
  console.log('NETWORK          :', cfg.NETWORK);
  console.log('DEST.mode        :', cfg.DEST.mode, '| SNIPER_DEST_MODE env:', process.env.SNIPER_DEST_MODE || '(تنظیم نشده)');
  console.log('تعداد مقصد        :', destList.length, '| یکتا:', new Set(destList).size);
  console.log('DEST.single      :', cfg.DEST.single, '(در حالت pool فقط برای پیش‌گرم سوکت استفاده می‌شود)');
  console.log('source           :', source.describe());
  console.log('اندازهٔ انفجار     :', poolTarget, 'BOC در هر (ولت×نسخه)');

  // ── ۲) چرخش: هر مقصد چند بار در یک انفجار ──
  const hits = new Map();
  for (let i = 0; i < poolTarget; i++) {
    const s = source.next();
    hits.set(s.destRaw, (hits.get(s.destRaw) || 0) + 1);
  }
  const counts = [...hits.values()];
  console.log('\n=== چرخش در یک انفجار ===');
  console.log(`  مقصدهای استفاده‌شده: ${hits.size}/${destList.length} | سهم هر مقصد: ${Math.min(...counts)} تا ${Math.max(...counts)} BOC`);
  if (hits.size !== destList.length) console.log('  ⚠ بعضی مقصدها در این انفجار استفاده نشدند (DEST.pool را چک کنید)');

  // ── ۳) اثبات بایتی: مقصد داخل BOC ──
  console.log('\n=== اثبات بایتی (هر مقصد × هر نسخهٔ شلیکی) ===');
  let checked = 0;
  let failed = 0;
  for (const w of cfg.WALLETS) {
    for (const version of w.fire) {
      const b = await createBuilder({ mnemonic: w.mnemonic, version, net: cfg.NETWORK });
      const t0 = Date.now();
      for (let i = 0; i < destList.length; i++) {
        const destRaw = destList[i];
        const item = await b.build({ destRaw, comment: 'proof' }, 1); // seqno=1 — بدون تماس با شبکه
        const hit = destHashesIn(item.boc).has(hashOf(destRaw));
        checked++;
        if (!hit) { failed++; console.log(`  ✗ ${w.id}|${version} مقصد ${destRaw} داخل BOC پیدا نشد`); }
      }
      console.log(`  ${failed ? '✗' : '✓'} ${w.id}|${version}: ${destList.length}/${destList.length} مقصد داخل BOC تأیید شد (${Date.now() - t0} ms)`);
    }
  }

  // ── ۴) فرم خوانا ──
  console.log('\n=== فرم خوانا (برای تطبیق چشمی با اکسپلورر) ===');
  for (const d of destList.slice(0, 3)) {
    console.log(`  ${d}\n    bounceable: ${friendly(d, true)}  |  non-bounceable: ${friendly(d, false)}`);
  }
  if (destList.length > 3) console.log(`  … و ${destList.length - 3} آدرس دیگر`);

  console.log(`\n${failed === 0 ? '═══ همهٔ مقصدها تأیید شدند' : '═══ ' + failed + ' خطا'} — ${checked} BOC ساخته و دیکود شد ═══`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.log('ERR', e); process.exit(2); });
