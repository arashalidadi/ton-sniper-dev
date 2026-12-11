#!/usr/bin/env node
/**
 * tools/reconfig.js — ساخت config.js پروداکشنِ «یک ولت، فقط v3R2/v4R2، فقط شلیک TON»
 *
 * چرا این ابزار؟ کلیدهای TONAPI/Toncenter (و سقف‌ها، کامنت‌ها، BURST، پنل) در
 * config.js فعلیِ سرور هستند و بازنویسی دستیِ فایل، آن‌ها را از بین می‌برد یا غلط
 * کپی می‌کند. این ابزار:
 *   ۱) config.js موجود را می‌خواند (کلیدها دست‌نخورده می‌مانند)
 *   ۲) فقط این‌ها را عوض می‌کند: WALLETS، ALL_VERSIONS، listen/fire، DEST،
 *      WITHDRAW.enabled، PANEL.enabled، POOL.activeMs/seqnoRecheckMs
 *   ۳) بکاپ می‌گیرد، سینتکس را چک می‌کند، سپس با یک «خودآزمای واقعی» تأیید می‌کند:
 *      هر نسخهٔ شلیکی یک BOC می‌سازد و مقصدِ داخل بایت‌های BOC را با DEST مقایسه می‌کند.
 *
 * اجرا (روی سرور، داخل پوشهٔ پروداکشن):
 *   node tools/reconfig.js --seed-file /tmp/w1.seed --dest-file deploy/dest-pool.txt
 *   node tools/reconfig.js --seed-file /tmp/w1.seed --dest-file deploy/dest-pool.txt --dry-run
 *
 * گزینه‌ها (همه اختیاری جز seed/dest):
 *   --seed-file <f>        فایل سید ۱۲/۲۴ کلمه‌ای (محتویاتش هرگز چاپ نمی‌شود)
 *   --dest-file <f>        فایل آدرس‌های مقصد (پیش‌فرض deploy/dest-pool.txt)
 *   --mode production|dev  پیش‌فرض production  (production ⇒ mainnet)
 *   --versions v3R2,v4R2   نسخه‌هایی که هم گوش داده می‌شوند هم شلیک می‌کنند
 *   --wallet-id W1         شناسهٔ ولت در لاگ‌ها
 *   --active-ms 480000     بازسازی کامل دوره‌ای استخر (باید < ۶۰۰۰۰۰ بماند)
 *   --seqno-recheck-ms 55000  بازخوانی seqno (سقف سخت ۶۰۰۰۰ = «هر یک دقیقه»)
 *   --withdraw on|off      پیش‌فرض off (برداشت جتون/NFT کاملاً خاموش، کد سر جایش)
 *   --panel on|off         پیش‌فرض off (پنل کنترل و پولینگ موجودی‌اش خاموش)
 *   --dry-run              فقط چاپ نتیجه؛ هیچ فایلی نوشته نمی‌شود
 */
'use strict';

const fs = require('fs');
const path = require('path');
const util = require('util');
const { execFileSync } = require('child_process');
const TonWeb = require('tonweb');

const ROOT = path.resolve(__dirname, '..');
const CFG = path.join(ROOT, 'config.js');
const VALID_VERSIONS = ['v3R1', 'v3R2', 'v4R2', 'v5R1'];

const die = (m) => { console.error('✗ ' + m); process.exit(1); };
const say = (m) => console.log(m);
const flag = (n) => process.argv.includes('--' + n);
function opt(n, def) {
  const i = process.argv.indexOf('--' + n);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return (!v || v.startsWith('--')) ? true : v;
}
const onOff = (v, def) => (v === undefined ? def : (v === 'on' || v === true));

// ─────────── ۱) سید ───────────
function readSeed(file) {
  if (!file || file === true) die('--seed-file لازم است (فایل سید ۲۴ کلمه‌ای)');
  if (!fs.existsSync(file)) die('فایل سید پیدا نشد: ' + file);
  const words = fs.readFileSync(file, 'utf8')
    .replace(/[«»"'`,]/g, ' ')
    .trim().split(/\s+/).filter(Boolean);
  if (![12, 24].includes(words.length)) die(`سید باید ۱۲ یا ۲۴ کلمه باشد (این فایل ${words.length} کلمه دارد)`);
  return { mnemonic: words.join(' '), words: words.length };
}

// ─────────── ۲) مقصدها ───────────
function readDests(file) {
  if (!file || file === true) die('--dest-file لازم است');
  if (!fs.existsSync(file)) die('فایل مقصد پیدا نشد: ' + file);
  const raw = [];
  const seen = new Set();
  let dup = 0;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, idx) => {
    let s = line.split('//')[0].replace(/[«»"'`,\s]/g, '').trim();
    if (!s || s.startsWith('#')) return;
    let addr;
    if (/^0:[0-9a-fA-F]{64}$/.test(s)) {
      addr = s.toLowerCase();
    } else {
      try {
        addr = new TonWeb.Address(s).toString(false).toLowerCase(); // فرم friendly → RAW
      } catch (e) {
        die(`خط ${idx + 1}: آدرس نامعتبر «${s.slice(0, 12)}…»`);
      }
    }
    if (!/^0:[0-9a-f]{64}$/.test(addr)) die(`خط ${idx + 1}: آدرس به RAW تبدیل نشد`);
    if (new TonWeb.Address(addr).wc !== 0) die(`خط ${idx + 1}: آدرس روی workchain≠0 است (${addr.slice(0, 10)}…)`);
    if (seen.has(addr)) { dup++; return; }
    seen.add(addr);
    raw.push(addr);
  });
  if (!raw.length) die('هیچ آدرس مقصدی در فایل نیست');
  if (dup) say(`⚠ ${dup} آدرس تکراری در فایل مقصد بود و یک‌بار حساب شد`);
  return raw;
}

// ─────────── ۳) خواندن config فعلی ───────────
function loadOld() {
  if (!fs.existsSync(CFG)) die('config.js در ' + ROOT + ' نیست — این ابزار config موجود را می‌خواند و فقط بخش‌های لازم را عوض می‌کند');
  delete require.cache[require.resolve(CFG)];
  try { return require(CFG); } catch (e) { die('config.js فعلی حتی load نمی‌شود: ' + e.message); }
}

// ─────────── ۴) تولید متن فایل ───────────
function render(out, meta) {
  const insp = (v) => util.inspect(v, { depth: 8, breakLength: 108, compact: false, colors: false, maxArrayLength: null, maxStringLength: null });
  const body = Object.entries(out).map(([k, v]) => `const ${k} = ${insp(v)};`).join('\n\n');
  return `/**
 * ════════════════════════════════════════════════════════════════════════════════
 *  config.js — تولیدشده با tools/reconfig.js  (${meta.ts})
 *  ولت: ${meta.walletId} (${meta.words} کلمه) — نسخه‌ها: ${meta.versions.join(', ')}
 *  مقصدها: ${meta.destCount} آدرس چرخشی (${meta.destFile}) — حالت: pool
 *  برداشت جتون/NFT: ${meta.withdraw ? 'روشن' : 'خاموش'} — پنل: ${meta.panel ? 'روشن' : 'خاموش'}
 *  ⚠ این فایل سکرت است: chmod 600، در .gitignore، هرگز کامیت نشود.
 *  بازگردانی: cp config.js.bak-* config.js  →  ./stop.sh && ./start.sh
 * ════════════════════════════════════════════════════════════════════════════════
 */

${body}

module.exports = {
  MODE, NETWORK, ALL_VERSIONS,
  WALLETS_24, WALLETS_12,
  TREASURY, DEST, COMMENTS,
  TONAPI_KEYS, TONCENTER_KEYS, TONAPI_WS_KEYS, TONCENTER_WS_KEYS,
  BURST, STABILITY, PANEL, WITHDRAW, ENDPOINTS,
  endpoints: ENDPOINTS[NETWORK],
  WALLETS: [
    ...WALLETS_24.map((w) => ({ ...w, words: 24, listen: w.listen || ALL_VERSIONS, fire: (w.fire === undefined ? ALL_VERSIONS : w.fire) })),
    ...WALLETS_12.map((w) => ({ ...w, words: 12, listen: w.listen || ALL_VERSIONS, fire: (w.fire === undefined ? ALL_VERSIONS : w.fire) })),
  ],
};
`;
}

// ─────────── ۵) خودآزمای پس از نوشتن (BOC واقعی + مقصد داخل بایت‌ها) ───────────
function verify(netExpected) {
  const script = `
const cfg = require(${JSON.stringify(CFG)});
const { createBuilder, deriveAddresses } = require(${JSON.stringify(path.join(ROOT, 'src/lib/boc'))});
const bad = (m) => { console.log('  ✗ ' + m); process.exitCode = 1; };
const ok = (m) => console.log('  ✓ ' + m);

const { destHashesIn, hashOf } = require(${JSON.stringify(path.join(ROOT, 'tools/boc-dest'))});

(async () => {
  const w = cfg.WALLETS[0];
  cfg.WALLETS.length === 1 ? ok('یک ولت (' + w.id + ')') : bad('تعداد ولت‌ها: ' + cfg.WALLETS.length);
  (JSON.stringify(w.fire) === JSON.stringify(w.listen)) ? ok('listen=fire=' + w.listen.join(',')) : bad('listen/fire ناهم‌سان: ' + w.listen + ' / ' + w.fire);
  (cfg.DEST.mode === 'pool' && cfg.DEST.pool.length > 1) ? ok('DEST.mode=pool با ' + cfg.DEST.pool.length + ' آدرس') : bad('DEST.mode=' + cfg.DEST.mode + ' pool=' + cfg.DEST.pool.length);
  cfg.DEST.pool.every((a) => /^0:[0-9a-f]{64}$/.test(a)) ? ok('همهٔ مقصدها RAW') : bad('مقصد غیر RAW');
  cfg.DEST.single === cfg.DEST.pool[0] ? ok('DEST.single = pool[0] (فقط برای پیش‌گرم)') : bad('DEST.single با pool[0] یکی نیست');
  cfg.WITHDRAW.enabled === false ? ok('WITHDRAW.enabled=false (کد سر جایش، مسیر خاموش)') : bad('WITHDRAW روشن است');
  cfg.PANEL.enabled === false ? ok('PANEL.enabled=false (پولینگ موجودی پنل خاموش)') : bad('PANEL روشن است');
  (cfg.STABILITY.POOL.seqnoRecheckMs <= 60000) ? ok('seqno هر ' + cfg.STABILITY.POOL.seqnoRecheckMs / 1000 + ' ثانیه بازخوانی می‌شود (≤۶۰)') : bad('seqnoRecheckMs > 60000');
  (cfg.STABILITY.POOL.activeMs < 600000) ? ok('activeMs=' + cfg.STABILITY.POOL.activeMs + ' (کمتر از اعتبار ۶۰۰ ثانیه‌ای پیام)') : bad('activeMs باید < 600000 باشد');
  cfg.NETWORK === (${JSON.stringify(netExpected)}) ? ok('شبکه: ' + cfg.NETWORK) : bad('شبکه: ' + cfg.NETWORK);
  const d = await deriveAddresses({ mnemonic: w.mnemonic, net: cfg.NETWORK });
  ok('آدرس v3R2 (گوش + شلیک): ' + d.addresses.v3R2.friendly);
  ok('آدرس v4R2 (گوش + شلیک): ' + d.addresses.v4R2.friendly);
  console.log('  ·  آدرس v5R1 این ولت NEVER (نه گوش، نه شلیک): ' + d.addresses.v5R1.friendly);
  for (const v of w.fire) {
    const b = await createBuilder({ mnemonic: w.mnemonic, version: v, net: cfg.NETWORK });
    const pick = cfg.DEST.pool[Math.floor(Math.random() * cfg.DEST.pool.length)];
    const item = await b.build({ destRaw: pick, comment: 'reconfig check' }, 1);
    const want = hashOf(pick);
    destHashesIn(item.boc).has(want)
      ? ok('BOC ' + v + ' ساخته شد؛ مقصد داخل بایت‌ها همان ' + pick.slice(0, 14) + '… است (طول ' + item.boc.length + ' کاراکتر)')
      : bad('BOC ' + v + ': مقصد ' + pick + ' داخل بایت‌های BOC پیدا نشد');
  }
  process.exit(process.exitCode || 0);
})().catch((e) => { console.log('  ✗ ' + e.message); process.exit(1); });
`;

  fs.mkdirSync(path.join(ROOT, 'runtime'), { recursive: true });
  const f = path.join(ROOT, 'runtime', `reconfig-verify-${process.pid}.js`); // داخل ریپو تا node_modules پیدا شود
  fs.writeFileSync(f, script);
  try {
    const out = execFileSync(process.execPath, [f], { cwd: ROOT, encoding: 'utf8' });
    process.stdout.write(out);
    return true;
  } catch (e) {
    if (e.stdout) process.stdout.write(e.stdout);
    if (e.stderr) process.stderr.write(e.stderr);
    return false;
  } finally {
    try { fs.unlinkSync(f); } catch (_) {}
  }
}

// ─────────── main ───────────
(async () => {
  const old = loadOld();
  const seed = readSeed(opt('seed-file'));
  const dests = readDests(opt('dest-file', 'deploy/dest-pool.txt'));
  const mode = String(opt('mode', 'production'));
  const netOfArgs = mode === 'production' ? 'mainnet' : 'testnet';
  if (!['production', 'dev'].includes(mode)) die('--mode باید production یا dev باشد');
  const net = mode === 'production' ? 'mainnet' : 'testnet';
  const versions = String(opt('versions', 'v3R2,v4R2')).split(',').map((s) => s.trim()).filter(Boolean);
  if (!versions.length || versions.some((v) => !VALID_VERSIONS.includes(v))) die('--versions نامعتبر: ' + versions.join(','));
  const walletId = String(opt('wallet-id', 'W1'));
  const activeMs = Number(opt('active-ms', 480000));
  const seqnoRecheckMs = Number(opt('seqno-recheck-ms', 55000));
  if (!(activeMs > 30000 && activeMs < 600000)) die('--active-ms باید بین ۳۰٬۰۰۰ و ۶۰۰٬۰۰۰ باشد');
  if (!(seqnoRecheckMs >= 5000 && seqnoRecheckMs <= 60000)) die('--seqno-recheck-ms باید بین ۵٬۰۰۰ و ۶۰٬۰۰۰ باشد');
  const withdraw = onOff(opt('withdraw'), false);
  const panel = onOff(opt('panel'), false);

  // اعتبار سید (بدون چاپ کردنش)
  const { validateMnemonic } = require('tonweb-mnemonic');
  const seedOk = await validateMnemonic(seed.mnemonic.split(' '));
  if (seedOk !== true) die('سید معتبر نیست (چک‌سام ۲۴/۱۲ کلمه رد شد) — کلمات را دوباره از کیف پول کپی کنید');

  const S = Object.assign({ REFIRE: {}, LISTEN: {}, OUTCOME: {}, POOL: {}, HEALTH: {}, ALERTS: {} }, old.STABILITY || {});
  const out = {
    MODE: mode,
    NETWORK: net,
    ALL_VERSIONS: versions,
    WALLETS_24: [{ id: walletId, mnemonic: seed.mnemonic, listen: versions, fire: versions }],
    WALLETS_12: [],
    TREASURY: old.TREASURY,
    DEST: { mode: 'pool', single: dests[0], pool: dests },
    COMMENTS: old.COMMENTS,
    TONAPI_KEYS: old.TONAPI_KEYS,
    TONCENTER_KEYS: old.TONCENTER_KEYS,
    TONAPI_WS_KEYS: old.TONAPI_WS_KEYS,
    TONCENTER_WS_KEYS: old.TONCENTER_WS_KEYS,
    BURST: old.BURST,
    STABILITY: {
      ...S,
      POOL: { margin: (S.POOL && S.POOL.margin) || 40, activeMs, seqnoRecheckMs },
    },
    PANEL: { ...(old.PANEL || {}), enabled: panel },
    WITHDRAW: { ...(old.WITHDRAW || {}), enabled: withdraw },
    ENDPOINTS: old.ENDPOINTS,
  };

  const meta = {
    ts: new Date().toISOString(), walletId, words: seed.words, versions,
    destCount: dests.length, destFile: opt('dest-file', 'deploy/dest-pool.txt'),
    withdraw, panel,
  };
  const text = render(out, meta);

  // ── خلاصهٔ قبل/بعد ──
  const oldWallets = (old.WALLETS || []).length;
  const oldDest = (old.DEST && old.DEST.mode === 'pool' && (old.DEST.pool || []).length) ? old.DEST.pool.length : 1;
  const keyCount = (old.TONAPI_KEYS || []).length + (old.TONCENTER_KEYS || []).length;
  say('════ خلاصهٔ تغییرات config ════');
  say(`  شبکه            : ${old.NETWORK || '?'} → ${net}`);
  say(`  ولت‌ها          : ${oldWallets} → 1 (${walletId}, ${seed.words} کلمه)`);
  say(`  نسخه‌ها         : listen=fire=${versions.join(', ')}  (v5R1 هیچ کاری نمی‌کند)`);
  say(`  مقصد            : ${oldDest} آدرس (${(old.DEST || {}).mode || '?'}) → ${dests.length} آدرس چرخشی (pool)`);
  say(`  برداشت جتون/NFT : ${(old.WITHDRAW || {}).enabled ? 'روشن' : 'خاموش'} → ${withdraw ? 'روشن' : 'خاموش'}`);
  say(`  پنل             : ${(old.PANEL || {}).enabled ? 'روشن' : 'خاموش'} → ${panel ? 'روشن' : 'خاموش'}`);
  say(`  POOL.activeMs   : ${(old.STABILITY && old.STABILITY.POOL && old.STABILITY.POOL.activeMs) || '?'} → ${activeMs}`);
  say(`  seqnoRecheckMs  : ${(old.STABILITY && old.STABILITY.POOL && old.STABILITY.POOL.seqnoRecheckMs) || '?'} → ${seqnoRecheckMs} (≤۶۰٬۰۰۰)`);
  say(`  کلیدهای موجود   : ${keyCount} کلید TONAPI/Toncenter — دست‌نخورده منتقل می‌شوند`);
  say(`  ولت‌های حذف‌شده  : ${Math.max(0, oldWallets - 1)} (در بکاپ می‌مانند)`);
  if ((old.WALLETS || []).some((w) => (w.listen || []).includes('v5R1'))) say('  ⚠ ولت‌های قبلی روی v5R1 گوش می‌دادند — با این config هیچ v5ای شنیده نمی‌شود');

  if (flag('dry-run')) {
    say('\n──── متن config.js پیشنهادی (dry-run) ────\n');
    say(text);
    say('──── پایان (هیچ فایلی نوشته نشد) ────');
    return;
  }

  // ── نوشتن با چک سینتکس و بکاپ ──
  fs.mkdirSync(path.join(ROOT, 'runtime'), { recursive: true });
  const tmp = path.join(ROOT, 'runtime', 'config-new.js');   // .js چون node --check پسوند .tmp را نمی‌شناسد
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  try {
    execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' });
  } catch (e) {
    fs.unlinkSync(tmp);
    die('فایل تولیدشده سینتکس ندارد — هیچ تغییری اعمال نشد');
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const bak = `${CFG}.bak-${stamp}`;
  fs.copyFileSync(CFG, bak);
  fs.chmodSync(bak, 0o600);
  fs.renameSync(tmp, CFG);
  fs.chmodSync(CFG, 0o600);

  say(`\n✓ config.js نوشته شد (chmod 600) — بکاپ: ${path.basename(bak)}`);
  say('\n──── خودآزمای واقعی (بدون هیچ ارسالی) ────');
  const good = verify(netOfArgs);
  if (!good) {
    fs.copyFileSync(bak, CFG);
    die(`خودآزما رد شد — config به بکاپ برگشت (${path.basename(bak)})`);
  }
  say('\n═══ آماده ═══');
  say('  اجرا:      ./stop.sh ; ./start.sh');
  say('  بازگردانی: cp ' + path.basename(bak) + ' config.js && ./stop.sh && ./start.sh');
})().catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
