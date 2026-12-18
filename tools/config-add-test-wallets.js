#!/usr/bin/env node
/**
 * tools/config-add-test-wallets.js — ولت‌های تست را به «config.js موجود» اضافه می‌کند
 *
 * چرا: روی سرور، `config.js` با `git update-index --skip-worktree` پنهان است تا کلیدهای
 * سرور دست‌نخورده بمانند؛ پس `git pull` آن را عوض نمی‌کند. این ابزار همان بلوک را
 * به فایل موجود تزریق می‌کند (idempotent = اگر قبلاً باشد کاری نمی‌کند) و اول بکاپ می‌گیرد.
 *
 *   node tools/config-add-test-wallets.js            # روی config.js
 *   node tools/config-add-test-wallets.js --dry      # فقط نشان بده چه می‌کند
 *
 * چه اضافه می‌کند: TEST_VERSIONS (v3R1·v3R2·v4R2·v5R1) + ۱۷ ولت ۱۲ کلمه‌ای (W39…W55)
 * + ولت ۲۴ کلمه‌ای (W56) با poolTarget: 120
 */
'use strict';
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'config.js');
const DRY = process.argv.includes('--dry');

const TWELVE = [
  ['W39', 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'],
  ['W40', 'sell sell sell sell sell sell sell sell sell sell sell sell'],
  ['W41', 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon cactus'],
  ['W42', 'test test test test test test test test test test test junk'],
  ['W43', 'word word word word word word word word word word word word'],
  ['W44', 'legal winner thank year wave sausage worth useful legal winner thank yellow'],
  ['W45', 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong'],
  ['W46', 'more more more more more more more more more more more more'],
  ['W47', 'noble noble noble noble noble noble noble noble noble noble noble noble'],
  ['W48', 'blue blue blue blue blue blue blue blue blue blue blue blue'],
  ['W49', 'kick kick kick kick kick kick kick kick kick kick kick kick'],
  ['W50', 'yellow yellow yellow yellow yellow yellow yellow yellow yellow yellow yellow yellow'],
  ['W51', 'half half half half half half half half half half half half'],
  ['W52', 'escape escape escape escape escape escape escape escape escape escape escape escape'],
  ['W53', 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon cool'],
  ['W54', 'candy maple cake sugar pudding cream honey rich smooth crumble sweet treat'],
  ['W55', 'beef beef beef beef beef beef beef beef beef beef beef beef'],
];
const W24 = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art';

function main() {
  if (!fs.existsSync(FILE)) { console.error('❌ config.js پیدا نشد'); process.exit(1); }
  let s = fs.readFileSync(FILE, 'utf8');
  const had = ['W39', 'W56'].filter((id) => s.includes(`id: '${id}'`));
  if (had.length) {
    console.log(`ℹ️ ولت‌های تست از قبل هستند (${had.join(', ')}) — کاری لازم نیست.`);
    return;
  }
  const bak = FILE + '.bak.' + new Date().toISOString().replace(/[:.]/g, '-');
  if (!s.includes('const TEST_VERSIONS')) {
    if (!s.includes('const WATCHED')) { console.error('❌ ساختار config ناشناخته است (WATCHED پیدا نشد)'); process.exit(2); }
    s = s.replace(/const WATCHED = \[[^\]]*\];/,
      (m) => m + "\n//  ولت‌های تست روی هر چهار نسخه (v3R1 · v3R2 · v4R2 · v5R1)\nconst TEST_VERSIONS = ['v3R1', 'v3R2', 'v4R2', 'v5R1'];");
  }
  const block = TWELVE.map(([id, mn]) => `  { id: '${id}', mnemonic: '${mn}', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },`).join('\n');
  if (/const WALLETS_12 = \[\s*\];/.test(s)) {
    s = s.replace(/const WALLETS_12 = \[\s*\];/, `const WALLETS_12 = [\n${block}\n];`);
  } else if (/const WALLETS_12 = \[/.test(s)) {
    s = s.replace(/const WALLETS_12 = \[/, `const WALLETS_12 = [\n${block}`);
  } else {
    console.error('❌ بلوک WALLETS_12 پیدا نشد'); process.exit(2);
  }
  if (!s.includes(`id: 'W56'`)) {
    //  انتهای آرایهٔ WALLETS_24 را پیدا کن و قبل از آن یک عضو اضافه کن
    const start = s.indexOf('const WALLETS_24 = [');
    if (start < 0) { console.error('❌ WALLETS_24 پیدا نشد'); process.exit(2); }
    const end = s.indexOf('\n];', start);
    if (end < 0) { console.error('❌ انتهای WALLETS_24 پیدا نشد'); process.exit(2); }
    s = s.slice(0, end) + `\n  //  W56 — ولت تستِ ۲۴ کلمه‌ای (abandon×23 + art) روی هر چهار نسخه\n  { id: 'W56', mnemonic: '${W24}', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },` + s.slice(end);
  }
  if (DRY) { console.log('── پیش‌نمایش (--dry) ──'); console.log(s.slice(s.indexOf('const WALLETS_12'), s.indexOf('const WALLETS_12') + 1200)); return; }
  fs.writeFileSync(bak, fs.readFileSync(FILE));
  fs.writeFileSync(FILE, s);
  console.log(`✅ اضافه شد: ۱۷ ولت ۱۲ کلمه‌ای (W39…W55) + ۲۴ کلمه‌ای (W56) روی هر چهار نسخه`);
  console.log(`   بکاپ: ${path.basename(bak)}`);
  console.log('   بررسی: node tools/derive-wallets.js W39,W56');
}

main();
