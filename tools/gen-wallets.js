/**
 * tools/gen-wallets.js — ساخت ولت‌های جدید (پروداکشن: مقصدها و یا ولت‌های تحت نظارت)
 *
 * دو نقش:
 *   --role destination  → ولت‌های «مقصد برداشت»: فقط آدرس‌شان به DEST.pool در config
 *                          اضافه می‌شود؛ سیدها در فایل جدا (seeds-export-*.json، دسترسی 600)
 *                          ذخیره می‌شوند تا آفلاین نگه دارید و از سرور پاک کنید.
 *   --role monitored    → ولت‌های «تحت نظارت»: سیدها داخل config (بخش WALLETS_12/24)
 *                          اضافه می‌شوند تا برنامه رویشان گوش بدهد و برداشت کند.
 *
 * اجرا:
 *   node tools/gen-wallets.js --count 20 --words 24 --role destination --apply
 *   node tools/gen-wallets.js --count 5  --words 12 --role monitored  --apply --listen all --fire v3R2,v4R2
 *   اختیاری: --net mainnet|testnet (پیش‌فرض mainnet)   --dest-version v4R2 (نسخهٔ آدرس مقصد)
 *   --listen / --fire فقط برای monitored: نسخه‌های جدا با کاما؛ پیش‌فرض هر سه.
 * بدون --apply فقط نمایش می‌دهد و چیزی در config نمی‌نویسد.
 */
const fs = require('fs');
const path = require('path');
const { generateMnemonic, validateMnemonic } = require('tonweb-mnemonic');
const { deriveAddresses } = require('../src/lib/boc');

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : def;
}
const COUNT = parseInt(arg('--count', '1'), 10);
const WORDS = parseInt(arg('--words', '24'), 10);
const ROLE = arg('--role', 'destination');
const APPLY = process.argv.includes('--apply');
const NET = (arg('--net', 'mainnet')).toLowerCase();
const DEST_VERSION = arg('--dest-version', 'v4R2');
const LISTEN = (arg('--listen', 'all') || 'all').split(',').map((s) => s.trim()).filter(Boolean);
const FIRE = (arg('--fire', 'all') || 'all').split(',').map((s) => s.trim()).filter(Boolean);
const norm = (list) => (list.includes('all') ? ['v3R1', 'v3R2', 'v4R2', 'v5R1'] : list.map((v) => (v === 'v3' ? 'v3R2' : v === 'v3r1' ? 'v3R1' : v === 'v4' ? 'v4R2' : v === 'v5' ? 'v5R1' : v)));

(async () => {
  if (ROLE !== 'destination' && ROLE !== 'monitored') { console.log('✗ role باید destination یا monitored باشد'); process.exit(1); }
  if (WORDS !== 12 && WORDS !== 24) { console.log('✗ words باید 12 یا 24 باشد'); process.exit(1); }

  const made = [];
  for (let i = 0; i < COUNT; i++) {
    const mn = await generateMnemonic(WORDS === 12 ? 12 : 24);
    await validateMnemonic(mn);
    const m = mn.join(' ');
    const { addresses } = await deriveAddresses({ mnemonic: m, net: NET });
    made.push({ mnemonic: m, addresses });
    console.log(`#${i + 1}  v3=${addresses.v3R2.friendly}`);
    console.log(`    v4=${addresses.v4R2.friendly}`);
    console.log(`    v5=${addresses.v5R1.friendly}`);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const seedsFile = path.join(__dirname, '..', `seeds-export-${ROLE}-${stamp}.json`);
  fs.writeFileSync(seedsFile, JSON.stringify({ role: ROLE, words: WORDS, net: NET, created: new Date().toISOString(), wallets: made.map((m) => ({ mnemonic: m.mnemonic, addresses: m.addresses })) }, null, 2));
  fs.chmodSync(seedsFile, 0o600);
  console.log(`\nسیدها ذخیره شد در: ${seedsFile}`);
  console.log('  ⚠ این فایل را امن نگه دارید و پس از بکاپ آفلاین از سرور پاک کنید.');

  if (!APPLY) { console.log('(بدون --apply — چیزی در config تغییر نکرد)'); return; }

  const cfgPath = path.join(__dirname, '..', 'config.js');
  fs.copyFileSync(cfgPath, cfgPath + '.bak');
  let src = fs.readFileSync(cfgPath, 'utf8');

  if (ROLE === 'destination') {
    const lines = made.map((m) => `    '${m.addresses[DEST_VERSION].raw}', // ${m.addresses[DEST_VERSION].friendly} (${DEST_VERSION})`);
    const re = /(\/\/ >>> DEST_POOL_ADDRESSES <<<[^\n]*\n)/;
    if (!re.test(src)) { console.log('✗ نشانهٔ DEST_POOL_ADDRESSES در config پیدا نشد'); process.exit(1); }
    src = src.replace(re, `$1${lines.join('\n')}\n`);
    // حالت single → pool اگر کاربر دست نزده باشد
    src = src.replace(/(mode: process\.env\.SNIPER_DEST_MODE \|\| ')(single)(')/, "$1pool$3");
    console.log(`✓ ${made.length} آدرس مقصد (${DEST_VERSION}) به DEST.pool اضافه شد و حالت pool شد (بکاپ: config.js.bak).`);
  } else {
    const listen = norm(LISTEN).map((v) => `'${v}'`).join(', ');
    const fire = norm(FIRE).map((v) => `'${v}'`).join(', ');
    const section = WORDS === 12 ? 'WALLETS_12' : 'WALLETS_24';
    const lines = made.map((m, i) => `  { id: 'G${Date.now() % 10000}${i + 1}', mnemonic: '${m.mnemonic}', listen: [${listen}], fire: [${fire}] },`);
    const re = new RegExp(`(const ${section} = \\[\\n)`);
    if (!re.test(src)) { console.log(`✗ بخش ${section} پیدا نشد`); process.exit(1); }
    src = src.replace(re, `$1${lines.join('\n')}\n`);
    console.log(`✓ ${made.length} ولت به ${section} اضافه شد (listen=[${listen}], fire=[${fire}]).`);
  }
  fs.writeFileSync(cfgPath, src);
  console.log('حالا برنامه را ری‌استارت کنید: ./stop.sh && ./start.sh');
})();
