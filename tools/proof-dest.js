/** proof-dest.js — اثبات زندهٔ مقصد برداشت در مود production (بدون هیچ ارسالی) */
const cfg = require('../config');
const { createBuilder } = require('../src/lib/boc');
const { parseDepositDest } = require('../src/lib/boc-fast');
const { CommentSource } = require('../src/lib/comments');
const TonWeb = require('tonweb');

(async () => {
  // دقیقاً همان خط ۶۶ watchtower.js
  const destList = (cfg.DEST.mode === 'pool' && cfg.DEST.pool.length) ? cfg.DEST.pool : [cfg.DEST.single];
  const source = new CommentSource(cfg.COMMENTS, destList, 340);

  console.log('=== نتیجه ===');
  console.log('NETWORK:', cfg.NETWORK);
  console.log('DEST.mode:', cfg.DEST.mode, '| SNIPER_DEST_MODE env:', process.env.SNIPER_DEST_MODE || '(تنظیم نشده)');
  console.log('destList (مقصدهای چرخشی):', destList);
  console.log('TREASURY.raw:', cfg.TREASURY.raw, '| یکی است؟', destList[0] === cfg.TREASURY.raw);
  console.log('source.describe:', source.describe());
  for (let i = 0; i < 3; i++) {
    const s = source.next();
    console.log(`  نمونهٔ source.next()#${i + 1}: dest=${s.destRaw} | comment="${s.comment}"`);
  }

  const friendly = (raw) => new TonWeb.Address(raw).toString(true, true, true).replace(/\./g, '');
  const nonBounce = (raw) => new TonWeb.Address(raw).toString(false, true, true).replace(/\./g, '');
  console.log('فرم دوستانهٔ bounceable (UQ…):', friendly(destList[0]));
  console.log('فرم دوستانهٔ non-bounceable (0Q…):', nonBounce(destList[0]));

  // ساخت BOC واقعی TON (v4R2 و v5R1) — فقط ساخت، هیچ ارسالی
  for (const v of ['v4R2', 'v5R1']) {
    const b = await createBuilder({ mnemonic: cfg.WALLETS[0].mnemonic, version: v, net: 'mainnet' });
    const s = source.next();
    const item = await b.build({ destRaw: s.destRaw, comment: s.comment }, 1); // seqno=1 — بدون تماس با شبکه
    const inside = await parseDepositDest(item.boc);
    console.log(`BOC ${v}: dest داخل بایت‌های BOC = 0:${inside} | با مقصد اعلام‌شده یکی است؟ ${inside === s.destRaw.split(':')[1]}`);
    console.log(`BOC ${v}: هش یکتا = ${item.hash.slice(0, 16)}… | comment="${item.comment}"`);
  }
})().catch((e) => { console.log('ERR', e); process.exit(1); });
