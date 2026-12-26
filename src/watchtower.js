/**
 * watchtower.js — «تک‌تیرانداز» برنامهٔ نهایی یکپارچه چندولتی
 *
 * اجرا:   ./start.sh            (بر اساس MODE در config)
 *         ./stop.sh
 *
 * کارکرد:
 *  • روی نسخه‌های مشخص‌شدهٔ هر ولت گوش می‌دهد (config: per-wallet listen)
 *  • لحظهٔ تشخیص واریز => شلیک فوری BOCهای از پیش‌ساخته از همان نسخه‌ای که واریز آمده
 *    (نسخهٔ قفل/غیرشلیک در config => بدون شلیک)
 *  • انفجار دقیق ۷۰ TONAPI + ۳۰ Toncenter در ثانیه طی ۳ ثانیه؛ با چند واریز هم‌زمان
 *    فرماندار سقف کلیدها را عادلانه تقسیم می‌کند — هیچ 429 و هیچ واریزِ گم‌شده‌ای نیست
 *  • بعد از هر انفجار موجودی بررسی می‌شود؛ اگر پولی مانده (اسپم قبل از واریز واقعی،
 *    واریز دیر ثبت‌شده، seqno کهنه) خودکار تا ۳ بار با seqno تازه دوباره شلیک می‌شود
 *  • Toncenter با قالب درست jsonRPC (params:[boc]) — هر ۳۰rps واقعاً می‌رسد
 *  • استخر BOC خودتنظیم؛ اکوی خودی فیلتر؛ ضربان status.json؛ اعلان اختیاری تلگرام
 */
const axios = require('axios');
const path = require('path');

const cfg = require('../config');
const { createJsonl, createStatusLine } = require('./lib/log');
const { deriveAddresses, createBuilder, TON } = require('./lib/boc');
const { BocPool } = require('./lib/pool');
const { KeyBudget } = require('./lib/keys');
const { Governor } = require('./lib/governor');
const { Burster } = require('./lib/fire');
const { Listeners } = require('./lib/listen');
const { CommentSource } = require('./lib/comments');
const { RpcPool } = require('./lib/rpc');
const { Health } = require('./lib/health');
const { Alerts } = require('./lib/alerts');
const { WithdrawManager } = require('./lib/withdraw');
const { Metrics } = require('./lib/metrics');
const { TgBot } = require('./lib/tgbot');
const { CompetitorTracker } = require('./lib/competitor');
const { Traffic } = require('./lib/traffic');
const { KeyHealth } = require('./lib/keyhealth');
const { Refresher } = require('./lib/refresher');
const { txLink, addrLink, friendly, short } = require('./lib/links');
const { AddrStates } = require('./lib/addrstates');
const { Prime } = require('./lib/prime');
const { proofFromState, proofFromChain } = require('./lib/proof');
const { Shadow } = require('./lib/shadow');
const { execFile, spawn } = require('child_process');

const NET = cfg.NETWORK;
const MODE = cfg.MODE;
const S = cfg.STABILITY;
//  پیش‌فرض‌های تازه (configهای قدیمی چیزی از دست نمی‌دهند):
//   REFRESH = «هر رویداد ⇒ یک درخواست، کل وضعیت آدرس»  (lib/refresher.js)
S.REFRESH = Object.assign({ enabled: true, coalesceMs: 800, minGapMs: 120 }, S.REFRESH || {});
S.LISTEN = S.LISTEN || {};
S.LISTEN.echoGuardMs = S.LISTEN.echoGuardMs === undefined ? 3000 : S.LISTEN.echoGuardMs;
const DUST = Math.round(S.REFIRE.dustTon * TON);

(async () => {
  console.log('='.repeat(78));
  console.log(`  TON-SNIPER — حالت: ${MODE.toUpperCase()} | شبکه: ${NET.toUpperCase()} | کد: ${require('./lib/version').GIT_SHA} | شروع...`);
  console.log('='.repeat(78));

  // ---------- ۰) تقسیم ولت‌ها بین چند سرور (اختیاری) ----------
  //  SNIPER_WALLETS=W01,W02,W03  → این نمونه فقط همان ولت‌ها را گوش می‌دهد و شلیک می‌کند.
  //  برای دیپلوی روی چند سرور کم‌منبع (Railway و…): همان ایمیج، همان config، فقط env فرق می‌کند.
  const shardEnv = String(process.env.SNIPER_WALLETS || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (shardEnv.length) {
    const all = cfg.WALLETS.map((w) => w.id);
    const unknown = shardEnv.filter((id) => !all.includes(id));
    cfg.WALLETS = cfg.WALLETS.filter((w) => shardEnv.includes(w.id));
    if (!cfg.WALLETS.length) {
      console.error(`[FATAL] SNIPER_WALLETS=${shardEnv.join(',')} با هیچ ولتی در config جور نیست (موجود: ${all.join(',')})`);
      process.exit(2);
    }
    console.log(`  تقسیم بین سرورها (SNIPER_WALLETS): ${cfg.WALLETS.length}/${all.length} ولت — ${cfg.WALLETS.map((w) => w.id).join(', ')}`);
    if (unknown.length) console.log(`  ⚠ شناسهٔ ناشناخته در SNIPER_WALLETS (نادیده): ${unknown.join(', ')}`);
  }

  // ---------- ۰ب) تقسیم کلیدها بین چند سرور (اختیاری) ----------
  //  SNIPER_TA_KEYS=T6,T4   SNIPER_TC_KEYS=C02,C25  → این نمونه فقط با همین کلیدها شلیک می‌کند.
  //  چرا؟ فرماندار سقف کلیدها را فقط «داخل یک پروسه» تقسیم می‌کند؛ اگر چند سرور با کل
  //  کلیدها شلیک کنند، هر کلید از چند جا هم‌زمان خورده می‌شود ⇒ 429. با این دو env،
  //  هر سرور سهم کلیدی خودش را دارد و سقف هر کلید واقعاً رعایت می‌شود.
  const idList = (v) => String(v || '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
  const taKeyIds = idList(process.env.SNIPER_TA_KEYS);
  const tcKeyIds = idList(process.env.SNIPER_TC_KEYS);

  // ---------- ۰) زیرساخت: پنجرهٔ زنده (خاموش پیش‌فرض)، rpc، بودجهٔ کلیدها، فرماندار ----------
  //  SNIPER_TRAFFIC=1 یا پرچم runtime/traffic.flag (از پنل) آن را روشن می‌کند.
  const traffic = new Traffic({ enabledByEnv: process.env.SNIPER_TRAFFIC === '1' });
  const rpc = new RpcPool({
    net: NET,
    endpoints: cfg.endpoints,
    //  دو نکتهٔ هم‌زمان (وصلهٔ تست W38 + اصلاحِ خودم):
    //   ۱) KeyRing آبجکت {id,key,caps} می‌خواهد تا سقف واقعی هر کلید حفظ شود
    //      (رشتهٔ خام فقط با normKeys در rpc.js کار می‌کرد، ولی caps از دست می‌رفت).
    //   ۲) اتحاد کلیدهای WS و TONAPI حفظ می‌شود: کلید مخصوص WS ممکن است در TONAPI_KEYS
    //      نباشد و حذف‌کردنش سبد خواندن/ارسال TONAPI را بی‌دلیل کوچک می‌کند.
    //      مشخصات (id/caps) از TONAPI_KEYS گرفته می‌شود؛ کلید WS-only با caps خالی می‌آید.
    tonapiKeys: (() => {
      const byKey = new Map((cfg.TONAPI_KEYS || []).map((k) => [k.key, k]));
      const seen = new Set();
      const out = [];
      for (const k of [...(cfg.TONAPI_WS_KEYS || []), ...(cfg.TONAPI_KEYS || [])]) {
        const key = typeof k === 'string' ? k : (k && k.key);
        if (!key || seen.has(key)) continue;
        const meta = typeof k === 'string' ? byKey.get(key) : k;
        //  کلیدی که روی این شبکه سقف ندارد، در سبدِ این شبکه بی‌فایده است
        if (meta && meta.caps && !meta.caps[NET]) continue;
        seen.add(key);
        out.push({ id: (meta && meta.id) || `W${out.length + 1}`, key, caps: (meta && meta.caps) || {} });
      }
      return out;
    })(),
    //  شیء کامل پاس داده می‌شود تا caps هر کلید (سقف واقعی) در سبد کلید حفظ شود
    toncenterKeys: cfg.TONCENTER_KEYS.filter((k) => (k.net === 'both' || k.net === NET)),
  });
  rpc.traffic = traffic;

  let taEntries = cfg.TONAPI_KEYS.map((k) => ({ id: k.id, key: k.key, cap: (k.caps && k.caps[NET]) || 0 }));
  if (taKeyIds.length) {
    const kept = taEntries.filter((k) => taKeyIds.includes(String(k.id).toUpperCase()));
    if (!kept.length) { console.error(`[FATAL] SNIPER_TA_KEYS=${taKeyIds.join(',')} با هیچ کلید TONAPI جور نیست (موجود: ${taEntries.map((k) => k.id).join(',')})`); process.exit(2); }
    taEntries = kept;
    console.log(`  کلیدهای TONAPI این نمونه (SNIPER_TA_KEYS): ${taEntries.map((k) => k.id).join(', ')}`);
  }
  let tcEntries = cfg.TONCENTER_KEYS
    .filter((k) => k.net === 'both' || k.net === NET)
    .map((k) => ({ id: k.id, key: k.key, cap: (k.caps && k.caps[NET]) || 0 }));
  if (tcKeyIds.length) {
    const kept = tcEntries.filter((k) => tcKeyIds.includes(String(k.id).toUpperCase()));
    if (!kept.length) { console.error(`[FATAL] SNIPER_TC_KEYS=${tcKeyIds.join(',')} با هیچ کلید Toncenter جور نیست`); process.exit(2); }
    tcEntries = kept;
    console.log(`  کلیدهای Toncenter این نمونه (SNIPER_TC_KEYS): ${tcEntries.map((k) => k.id).join(', ')}`);
  }
  const taBudget = new KeyBudget(taEntries, cfg.BURST.TA_RPS);
  const tcBudget = new KeyBudget(tcEntries, cfg.BURST.TC_RPS);
  const governor = new Governor({ taBudget, tcBudget, cooldownMs: S.KEY_COOLDOWN_MS });
  console.log(`  بودجهٔ TONAPI:    هدف ${cfg.BURST.TA_RPS}/s → مؤثر ${taBudget.effectiveRps}/s  [${taBudget.describe()}]`);
  if (taBudget.effectiveRps < cfg.BURST.TA_RPS) console.log(`  ⚠ جمع سقف کلیدهای TONAPI روی ${NET} از هدف کمتر است — کلید جدید در config اضافه کنید`);
  console.log(`  بودجهٔ Toncenter: هدف ${cfg.BURST.TC_RPS}/s → مؤثر ${tcBudget.effectiveRps}/s  [${tcBudget.describe()}]`);
  if (tcBudget.effectiveRps < cfg.BURST.TC_RPS) console.log(`  ⚠ جمع سقف کلیدهای Toncenter روی ${NET} از هدف کمتر است`);

  // ---------- ۱) مقصد برداشت ----------
  //  مقصدها همیشه به RAW نرمال می‌شوند و تکراری‌ها حذف:
  //   • بعضی نسخه‌ها (v5R1) فقط RAW قبول می‌کنند (Address.parseRaw) و آدرس friendly
  //     (EQ…) باعث خطا در ساخت BOC می‌شد — یعنی با اضافه‌کردن آدرس مقصد به‌صورت
  //     friendly، کل استخر آن نسخه خالی می‌ماند.
  //   • آدرس تکراری، یکتایی ترکیب (مقصد×کامنت) را کم می‌کند.
  const normDest = (a) => {
    const t = String(a == null ? '' : a).trim();
    if (!t) return null;
    if (/^0:[0-9a-fA-F]{64}$/.test(t)) return '0:' + t.slice(2).toLowerCase();
    try { return require('@ton/core').Address.parse(t).toRawString(); } catch (e) { return null; }
  };
  const rawDests = ((cfg.DEST.mode === 'pool' && Array.isArray(cfg.DEST.pool) && cfg.DEST.pool.length) ? cfg.DEST.pool : [cfg.DEST.single])
    .map(normDest).filter(Boolean);
  const destList = [...new Set(rawDests)];
  if (destList.length !== rawDests.length) console.log(`  ⚠ ${rawDests.length - destList.length} مقصد تکراری/نامعتبر حذف شد`);
  //  اگر config تازه/نمونه باشد (مقصد جای‌نگهدار)، برنامه باید بالا بیاید (پنل/health)
  //  ولی **هیچ شلیکی** نکند — پول به مقصد نامعتبر نمی‌رود.
  const NO_DEST = destList.length === 0;
  if (NO_DEST) console.error('[DEST] هیچ مقصد برداشت معتبری در config نیست — شلیک غیرفعال است تا DEST اصلاح شود');
  console.log(`  مقصد برداشت (${cfg.DEST.mode}): ${destList.length === 0 ? '— (نامعتبر)' : destList.length === 1 ? destList[0] : destList.length + ' آدرس چرخشی'}`);

  // ---------- ۲) آدرس‌ها و سازنده‌ها (هر ولت: listen و fire جدا) ----------
  const addrMap = new Map();   // hash -> {walletId, version, raw, friendly}
  const walletById = new Map();
  const walletRows = [];

  for (const w of cfg.WALLETS) {
    walletById.set(w.id, w);
    const row = { id: w.id, words: w.words, listen: w.listen, fire: w.fire, versions: {} };
    const derived = await deriveAddresses({ mnemonic: w.mnemonic, net: NET });
    for (const version of w.listen) {
      const a = derived.addresses[version];
      const h = a.raw.split(':')[1].toLowerCase();
      addrMap.set(h, { walletId: w.id, version, raw: a.raw, friendly: a.friendly });
      row.versions[version] = a.friendly;
    }
    walletRows.push(row);
  }
  const listenCount = [...addrMap.values()].length;

  //  لینک قابل‌کلیک اکسپلورر برای هر آدرس (مین‌نت/تست‌نت) — در اعلان‌ها و پنل استفاده می‌شود
  const EXPLORER = NET === 'mainnet' ? 'https://tonviewer.com' : 'https://testnet.tonviewer.com';
  const rowById = new Map(walletRows.map((r) => [r.id, r]));
  //  خلاصهٔ مقصد برای اعلان‌ها: در حالت single خود آدرس خزانه، در pool تعداد مقصدها
  const DEST_SHORT0 = destList.length === 0 ? 'مقصد نامعتبر — شلیک غیرفعال' : null;
  const DEST_SHORT = destList.length === 1
    ? `${EXPLORER}/${destList[0]}`.slice(0, 120)
    : `یکی از ${destList.length} مقصد چرخشی`;
  const DEST_TXT = DEST_SHORT0 || DEST_SHORT;
  const explorerFor = (walletId, version) => {
    const r = rowById.get(walletId);
    const f = r && r.versions && r.versions[version];
    return f ? `${EXPLORER}/${f}` : '';
  };

  // ---------- ۳) منبع کامنت + استخرهای BOC (فقط نسخه‌های قابل‌شلیک) ----------
  const burstNeed = Math.ceil((taBudget.effectiveRps + tcBudget.effectiveRps) * (cfg.BURST.MS / 1000));
  const poolTarget = Math.min(burstNeed + S.POOL.margin, Number(S.POOL.maxPerPool) || burstNeed + S.POOL.margin);
  //  پیشوندِ هر اجرا (خواستهٔ کاربر): از کامنتِ هر BOC در اکسپلورر بفهمیم کدام اجرا و
  //  کدام مسیر (استخر P / سایه S) برنده شده. با SNIPER_RUN_TAG قابل تعیین است.
  const RUN_TAG = (String(process.env.SNIPER_RUN_TAG || '').trim()
    || ('k' + Math.random().toString(36).slice(2, 6))).replace(/\s+/g, '').slice(0, 12);
  //  هش مقصدهای ما — برای اینکه در هر خروجی بفهمیم «به مقصد ما رفت» یا «نه»
  const destHashes = new Set();
  for (const d of destList) {
    const m = String(d).match(/^0:([0-9a-f]{64})$/i);
    if (m) destHashes.add(m[1].toLowerCase());
    else { try { destHashes.add(require('@ton/core').Address.parse(d).hash.toString('hex')); } catch (e) {} }
  }
  const isOurDest = (addr) => {
    if (!addr) return false;
    const m = String(addr).match(/^0:([0-9a-f]{64})$/i);
    if (m) return destHashes.has(m[1].toLowerCase());
    try { return destHashes.has(require('@ton/core').Address.parse(String(addr)).hash.toString('hex')); } catch (e) { return false; }
  };
  const destIndexOf = (addr) => destList.findIndex((d) => d.toLowerCase() === String(addr).toLowerCase());
  const source = new CommentSource(cfg.COMMENTS, destList.length ? destList : ['0:' + '0'.repeat(64)], poolTarget, RUN_TAG);
  console.log('  ' + source.describe());
  console.log(`  پیشوند کامنت این اجرا: ${RUN_TAG}  (استخر: ${RUN_TAG}P-…  |  سایه: ${RUN_TAG}S-…)`);
  console.log(`  استخر BOC: هدف ${poolTarget} به‌ازای هر (ولت×نسخهٔ شلیکی)`);

  const logj = createJsonl(path.join(__dirname, '..', 'logs', `watchtower-${NET}.jsonl`));

  // ---------- جعبهٔ سیاه (اختیاری): هر درخواست/پاسخ در یک فایل ----------
  //  SNIPER_CAPTURE=1 یا CAPTURE.enabled=true در config — خاموش = هیچ hook ای نصب نمی‌شود.
  let capture = null;
  const capCfg = Object.assign({ enabled: false, maxMb: 20 }, cfg.CAPTURE || {});
  if (String(process.env.SNIPER_CAPTURE || '') === '1') capCfg.enabled = true;
  if (String(process.env.SNIPER_CAPTURE || '') === '0') capCfg.enabled = false;
  if (capCfg.enabled) {
    try {
      const capMod = require('./lib/capture');
      capture = capMod.install({
        dir: path.join(__dirname, '..', 'runtime', 'capture'),
        net: NET, instance: process.env.SNIPER_INSTANCE || '',
        keys: [...(tcEntries || []), ...(taEntries || [])],
        maxBytes: Math.max(1, Number(capCfg.maxMb) || 20) * 1024 * 1024,
        log: (m) => console.log(m),
      });
      console.log('  (برای گرفتن فایل: node tools/capture-bundle.js — یک فایل ماسک‌شده در diag/ می‌سازد)');
    } catch (e) { console.log('  ⚠ CAPTURE نصب نشد: ' + (e && e.message)); }
  }
  //  حافظهٔ زندهٔ آدرس‌ها: seqno/موجودی از استریم — درخواست شبکه فقط در بوت (اصل کاری)
  const states = new AddrStates({ net: NET, dir: path.join(__dirname, '..', 'runtime'), logj });
  const pools = new Map(); // walletId|version -> BocPool
  const builders = new Map(); // walletId|version -> builder (برای شلیک سایه)
  const rawByKey = new Map(); // walletId|version -> آدرس raw
  let poolsReady = 0;
  for (const w of cfg.WALLETS) {
    const derived = await deriveAddresses({ mnemonic: w.mnemonic, net: NET });
    for (const version of w.fire) {
      if (!w.listen.includes(version)) continue;
      const key = `${w.id}|${version}`;
      const builder = await createBuilder({
        mnemonic: w.mnemonic, version, net: NET,
        nativeSign: S.POOL.nativeSign !== false,
        sendMode: cfg.BURST.sendMode,
      });
      //  هر ولت می‌تواند سقف استخر خودش را داشته باشد (ولت‌های تست: ۱۲۰ به‌جای ۳۴۰)
      const pool = new BocPool({
        tag: key,
        target: w.poolTarget ? Math.min(poolTarget, Number(w.poolTarget)) : poolTarget,
        builder,
        source,
        rpc,
        logj,
        activeMs: cfg.STABILITY.POOL.activeMs,
        //  وقتی استریم Toncenter وصل است، seqno از «حافظهٔ زنده» می‌آید ⇒ بازخوانی دوره‌ای خاموش
        seqnoRecheckMs: cfg.endpoints && cfg.endpoints.toncenterWS ? 0 : S.POOL.seqnoRecheckMs,
        bootJitterMs: S.POOL.bootJitterMs,
        onReady: (tag, size, target) => {
          if (size >= target && !pool.wasReady) { pool.wasReady = true; poolsReady++; }
        },
      });
      pools.set(key, pool);
      builders.set(key, builder);
      const hit = [...addrMap.values()].find((a) => a.walletId === w.id && a.version === version);
      if (hit) rawByKey.set(key, hit.raw);
    }
  }
  //  آدرس raw → استخر: seqno تازهٔ استریم مستقیماً همان استخر را بازسازی می‌کند
  const poolByRaw = new Map();
  for (const [, m] of addrMap) {
    const key = `${m.walletId}|${m.version}`;
    const pl = pools.get(key);
    if (pl && m.raw && !poolByRaw.has(m.raw)) poolByRaw.set(m.raw, pl);
  }
  // ---------- ۲ب) Refresher: «رویداد ⇒ یک درخواست، کل وضعیت آدرس» ----------
  //  وب‌سوکت فقط خبر می‌دهد؛ seqno/موجودی/status با HTTP خوانده و در همان حافظهٔ prime
  //  نوشته می‌شود. این تنها مسیرِ تغییر seqno بعد از استارت است (نه +۱ از رویداد، نه +۱
  //  از پاسخِ ok) — همان چیزی که در حالت sendMode=128 seqno را دوتا جلو می‌برد.
  const refresher = new Refresher({
    rpc, states, poolOf: (raw) => poolByRaw.get(raw) || null, logj, net: NET,
    coalesceMs: (S.REFRESH && S.REFRESH.coalesceMs) || 800,
    minGapMs: (S.REFRESH && S.REFRESH.minGapMs) || 120,
    enabled: !(S.REFRESH && S.REFRESH.enabled === false),
    urgent: !(S.REFRESH && S.REFRESH.urgent === false),
  });
  if (S.REFRESH && S.REFRESH.enabled === false) console.log('  ⚠ REFRESH خاموش است — seqno فقط در استارت و هنگام خطا خوانده می‌شود');
  const addrByRaw = new Map();          // raw -> {walletId, version} برای لاگ/شلیک تأخیری
  for (const [, m] of addrMap) if (!addrByRaw.has(m.raw)) addrByRaw.set(m.raw, m);

  // ---------- ۳الف) پرایم استارت: یک‌بار همهٔ seqno/موجودی/وضعیت، با کلیدهای کم‌مصرف ----------
  //  چرا: قبلاً هر ۱۱۴ استخر در استارت هم‌زمان seqno می‌خواند (موج ۴۲۹) و موجودی هیچ‌جا
  //  خوانده نمی‌شد (پنل خالی). حالا یک درخواست به‌ازای هر آدرس، فقط همین یک‌بار؛
  //  بعد از آن هیچ poll ای نیست — همه‌چیز از استریم Toncenter به حافظه می‌آید.
  const primeCfg = Object.assign({ enabled: true, keys: [], concurrency: 0, timeoutMs: 90000 }, cfg.PRIME || {});
  if (String(process.env.SNIPER_PRIME || '') === '0') primeCfg.enabled = false;
  if (process.env.SNIPER_PRIME_TIMEOUT) primeCfg.timeoutMs = Math.max(5, Number(process.env.SNIPER_PRIME_TIMEOUT) || 90) * 1000;
  const primeIds = idList(process.env.SNIPER_PRIME_KEYS || (Array.isArray(primeCfg.keys) ? primeCfg.keys.join(',') : primeCfg.keys));
  let primeKeys = tcEntries;
  if (primeIds.length) {
    const kept = tcEntries.filter((k) => primeIds.includes(String(k.id).toUpperCase()));
    if (kept.length) primeKeys = kept;
    else console.log(`  ⚠ SNIPER_PRIME_KEYS=${primeIds.join(',')} با هیچ کلید Toncenter جور نیست — همهٔ کلیدها استفاده می‌شود`);
  }
  const prime = new Prime({
    net: NET, endpoints: cfg.endpoints, keys: primeKeys, states, logj, traffic,
    concurrency: Number(primeCfg.concurrency) || 0,
    timeoutMs: Number(primeCfg.timeoutMs) || 90000,
  });
  const primeWaitMs = primeCfg.enabled ? (Number(primeCfg.timeoutMs) || 90000) : 0;
  const primeDone = primeCfg.enabled
    ? prime.run([...addrMap.values()].map((a) => a.raw)).then(() => states.finishPrime())
    : (states.finishPrime(), Promise.resolve(null));

  //  منبع seqno هر استخر = حافظهٔ زنده (prime استارت + استریم). اگر seqno هنوز نرسیده،
  //  پمپ پس‌زمینه منتظرِ همان PRIME می‌ماند (صفر درخواست موازی)، بعد از پایان prime
  //  هر منتظرِ باقی‌مانده «نامعلوم» می‌شود و مسیر RPC معمول (تک‌تک، با عقب‌نشینی) می‌آید.
  for (const [, pl] of pools) {
    pl.setSeqnoSource(async (raw) => {
      const st = states.get(raw);
      if (st && st.seqno !== null && st.seqno !== undefined) return st.seqno;
      const v = await states.waitSeqno(raw, primeWaitMs);
      return v === undefined ? null : v;
    });
  }
  //  آدرس‌هایی که همین لحظه با برداشت موفق نابود شده‌اند: تا ۱۵ ثانیه، هیچ seqno
  //  بالاتری باور نمی‌شود. (رویدادهای در صف seqno=۱ را نشان می‌دهند، ولی حساب نابود شده.)
  const destroyedAt = new Map();
  states.onSeqno((raw, n, meta) => {
    const pl = poolByRaw.get(raw);
    if (!pl) return;
    const d = destroyedAt.get(raw);
    if (d && Date.now() - d < 15000 && Number(n) !== 0) return;
    pl.applySeqno(n, 'mem:' + (meta && meta.reason));
  });
  states.onBalance(() => { /* پنل از status.json می‌خواند */ });

  //  شلیک سایه: در لحظهٔ تشخیص، همان دسته را با seqno حافظهٔ زنده از نو می‌سازد و موازی می‌فرستد
  //  سایه: پیش‌فرض **خاموش** (خواستهٔ کاربر ۲۰۲۶-۱۲: «فعلاً سایه را کلاً خاموش کن»).
  //  روشن‌کردن: SNIPER_SHADOW=1 یا SHADOW.enabled:true در config — مسیر کد دست‌نخورده و کامل.
  const shCfg = Object.assign({ enabled: false, count: 10, windowMs: 2000, rps: 0, maxTotal: 400, providers: ['toncenter'], keys: [], waitMs: 80, verbose: false }, cfg.SHADOW || {});
  //  سایه فقط با SNIPER_SHADOW=1 روشن می‌شود — حتی اگر config بگوید true.
  //  (خواستهٔ صریح کاربر ۲۰۲۶-۱۲: «سایه را کلاً خاموش کن» — هیچ مسیر موازیِ اضافه‌ای
  //   روی همان seqno/کلیدها اجرا نشود تا استخر اصلی تمیز بماند.)
  shCfg.enabled = String(process.env.SNIPER_SHADOW || '') === '1';
  if (!shCfg.enabled) console.log('  شلیک سایه: خاموش (برای روشن‌کردن SNIPER_SHADOW=1)');
  if (process.env.SNIPER_SHADOW_COUNT) shCfg.count = Number(process.env.SNIPER_SHADOW_COUNT) || shCfg.count;
  if (process.env.SNIPER_SHADOW_WINDOW_MS) shCfg.windowMs = Number(process.env.SNIPER_SHADOW_WINDOW_MS);
  if (process.env.SNIPER_SHADOW_RPS) shCfg.rps = Number(process.env.SNIPER_SHADOW_RPS) || shCfg.rps;
  if (process.env.SNIPER_SHADOW_MAX) shCfg.maxTotal = Number(process.env.SNIPER_SHADOW_MAX) || shCfg.maxTotal;
  if (String(process.env.SNIPER_SHADOW_VERBOSE || '') === '1') shCfg.verbose = true;
  if (process.env.SNIPER_SHADOW_WAIT_MS) shCfg.waitMs = Number(process.env.SNIPER_SHADOW_WAIT_MS);
  if (process.env.SNIPER_SHADOW_PROVIDERS) shCfg.providers = idList(process.env.SNIPER_SHADOW_PROVIDERS).map((x) => x.toLowerCase());
  const shTcIds = idList(process.env.SNIPER_SHADOW_KEYS || (Array.isArray(shCfg.keys) ? shCfg.keys.join(',') : shCfg.keys));
  const shTaIds = idList(process.env.SNIPER_SHADOW_TA_KEYS || (Array.isArray(shCfg.taKeys) ? shCfg.taKeys.join(',') : shCfg.taKeys));
  const shTc = shTcIds.length ? tcEntries.filter((k) => shTcIds.includes(String(k.id).toUpperCase())) : tcEntries;
  const shTa = shTaIds.length ? taEntries.filter((k) => shTaIds.includes(String(k.id).toUpperCase())) : taEntries;
  const shadow = new Shadow({
    net: NET, endpoints: cfg.endpoints,
    tcKeys: shTc, taKeys: shTa,
    providers: shCfg.enabled ? shCfg.providers : [],
    count: shCfg.count, windowMs: shCfg.windowMs, rps: shCfg.rps, maxTotal: shCfg.maxTotal,
    states, logj, traffic, source,
    getBuilder: async (walletId, version) => builders.get(`${walletId}|${version}`) || null,
    isFired: (boc) => burster.isFired(boc),
    onSent: (boc) => burster.registerFired(boc),
    waitMs: shCfg.waitMs, verbose: shCfg.verbose, tagInfo: source.tagInfo(),
  });
  console.log(shadow.describe());

  for (const [, p] of pools) p.start();

  console.log(`  ولت‌ها (${walletRows.length}) — گوش‌دادن روی ${listenCount} آدرس:`);
  for (const r of walletRows) {
    const lock = r.listen.filter((v) => !r.fire.includes(v));
    const parts = Object.entries(r.versions).map(([v, f]) => `${v}=${f.slice(0, 12)}…${lock.includes(v) ? '(فقط‌گوش)' : ''}`);
    console.log(`    ${r.id.padEnd(4)} ${r.words === 12 ? '(۱۲ک)' : '(۲۴ک)'} ${parts.join('  ')}`);
    if (lock.length) console.log(`      ⚠ نسخه‌های فقط‌گوش (بدون شلیک): ${lock.join(', ')}`);
  }
  console.log('='.repeat(78));

  // ---------- ۳ب) متریک‌ها + بات تلگرام + ردیاب رقیب ----------
  const metrics = new Metrics({ heapWarnMb: 300, logj });
  const competitor = new CompetitorTracker({ logj });
  const tgCfg = cfg.TG || {};
  const tg = new TgBot({
    botToken: tgCfg.botToken,
    chatId: tgCfg.chatId,
    instanceId: tgCfg.instanceId || `${MODE}-${NET}`,
    enabled: tgCfg.enabled !== false,
    pollCommands: !!tgCfg.pollCommands,
  }, { logj });
  tg.start();
  if (tg.enabled) {
    console.log(`  بات تلگرام این نمونه فعال است (${tgCfg.instanceId || MODE + '-' + NET})`);
    if (tgCfg.notifyBoot !== false) tg.send(`🟢 بالا آمدم — ${tgCfg.instanceId || MODE} | کد ${require('./lib/version').GIT_SHA} | /status`);
  }

  // ---------- ۴) شلیک ----------
  const alerts = new Alerts(S.ALERTS); // زودتر ساخته می‌شود تا برداشت توکن هم از آن استفاده کند
  const burster = new Burster({
    net: NET,
    endpoints: cfg.endpoints,
    governor,
    burstMs: cfg.BURST.MS,
    echoGuardMs: S.LISTEN.echoGuardMs,
    abortAllState: cfg.BURST.abortAllState,
    traffic,                                  // پنجرهٔ زنده (null/خاموش = هزینهٔ صفر)
    maxSockets: cfg.BURST.maxSockets,
    warmTaPath: S.WARM && S.WARM.taPath,
    warmTc: !!(S.WARM && S.WARM.tc),
    frontloadFrac: cfg.BURST.frontloadFrac,
    spreadMs: cfg.BURST.spreadMs,
    logj,
    getPool: (walletId, version) => pools.get(`${walletId}|${version}`),
    sendMode: cfg.BURST.sendMode,
    //  «ok» یعنی زنجیره پیام ما را پذیرفت ⇒ seqno همان آدرس یک واحد جلو رفت.
    //  بدون این قلاب، حافظه تا پیام بعدی WS کهنه می‌ماند و شلیک بعدی «state» می‌خورد.
    onOk: (walletId, version, item) => {
      let rec = null;
      for (const a of addrMap.values()) if (a.walletId === walletId && a.version === version) { rec = a; break; }
      if (!rec) return;
      const DESTROY = ((Number(cfg.BURST.sendMode) || 0) & 32) !== 0;
      if (DESTROY) {
        //  mode 162 = 128 (کل موجودی) + 32 (نابودی حساب) + 2 (نادیده‌گرفتن خطای اکشن)
        //  ⇒ بعد از موفقیت، حساب نابود می‌شود و **seqno برمی‌گردد به صفر**.
        //  باگ واقعی ۲۰۲۶-۱۲: این‌جا seqno را +۱ می‌کردیم؛ واریز بعدی روی همان آدرس با
        //  seqno=1 و بدون stateInit ساخته می‌شد ⇒ provider: «Failed to unpack account
        //  state» برای هر ۳۰ شلیک و هیچ برداشتی. حالا صفر می‌شود و بعد با یک خواندن
        //  از زنجیره تأیید/اصلاح می‌شود.
        destroyedAt.set(rec.raw, Date.now());
        states.setSeqno(rec.raw, 0, 'send-ok-destroy', { force: true });
        const pl0 = pools.get(`${walletId}|${version}`);
        if (pl0) pl0.forceSeqno(0, 'destroy');
        //  هیچ بازخوانیِ تأییدی نمی‌کنیم: بعد از نابودی، صفر «قطعیت» است و خواندنِ
        //  دیرهنگامِ زنجیره فقط می‌تواند عدد میان‌راه (۱) را برگرداند و همان باگ را باز کند.
        //  اگر واریز تازه‌ای برسد، مسیر deposit-on-empty / prime خودش دوباره می‌خواند.
      } else {
        //  هیچ +۱ ای این‌جا نیست: پاسخ «ok» یعنی زنجیره پذیرفت، نه اینکه seqno چند است.
        //  آدرس را کثیف می‌کنیم و Refresher با یک درخواست seqno/موجودی/status را می‌نویسد.
        refresher.mark(rec.raw, 'send-ok', { urgent: true });
      }
      //  در هر دو حالت استخر با seqno تازه بازسازی می‌شود (بدون هیچ درخواست)
      if (!DESTROY) {
        const pl = pools.get(`${walletId}|${version}`);
        if (pl) pl.rebuild('send-ok');
      }
    },
  });

  // ---------- ۵) بعد از انفجار: نتیجه + شلیک مجدد در صورت پولِ مانده ----------
  const settleActive = new Set();
  const refireCount = new Map();

  async function accOf(key) {
    const [walletId, version] = key.split('|');
    for (const a of addrMap.values()) {
      if (a.walletId === walletId && a.version === version) return a;
    }
    return null;
  }

  async function startSettle(key, tDetect) {
    if (settleActive.has(key)) return;
    settleActive.add(key);
    try { await runSettle(key, tDetect); } catch (e) { /* هرگز نمرید */ }
    settleActive.delete(key);
  }

  async function runSettle(key, tDetect) {
    const rec = await accOf(key);
    if (!rec) { console.log(`[SETTLE] ${key} آدرس پیدا نشد — رد شد`); return; }
    const t0 = Date.now();
    let refires = refireCount.get(key) || 0;
    let chainAt = 0;
    while (Date.now() - t0 < S.OUTCOME.maxMs) {
      await new Promise((r) => setTimeout(r, S.OUTCOME.everyMs));
      //  ۱) شاهد از حافظهٔ استریم (صفر درخواست) — اگر برداشت واقعاً انجام شده باشد،
      //     همین‌جا معلوم می‌شود؛ حتی اگر موجودی هنوز در RPC صفر نشده باشد.
      const stNow = states.get(rec.raw) || {};
      let evidence = proofFromState(stNow, destList, tDetect - 3000);
      let info = null;
      try { info = await rpc.accInfo(rec.raw); } catch (e) { info = null; }
      const gone = !info;                       // 404/خطا = حساب با mode 162 نابود شده
      const bal = info ? (info.balance || 0) : 0;
      //  ۲) اگر شاهد حافظه نبود و حساب خالی/نابود است، هر ~۲.۵ ثانیه یک نگاه به زنجیره
      if (!evidence && (gone || bal <= DUST) && Date.now() - chainAt > 2500) {
        chainAt = Date.now();
        try { evidence = proofFromChain(await rpc.lastOutTo(rec.raw, destList, tDetect - 3000), destList, tDetect - 3000); } catch (e) {}
      }
      if (evidence) {
        const lat = Date.now() - tDetect;
        console.log(`[WIN] ${key} برداشت شد — تشخیص→تسویه = ${lat}ms (شاهد: ${evidence.src} | مقصد ${String(evidence.dest).slice(0, 10)}… | ${String(evidence.value)} nano)`);
        logj.write({ type: 'withdrawn', net: NET, walletId: rec.walletId, version: rec.version, ts: Date.now(), latencyMs: lat, refires,
          verified: true, proofSrc: evidence.src, dest: evidence.dest, value: evidence.value, txHash: evidence.hash || null });
        competitor.recordWin(rec.walletId, rec.version);
        const winLink = explorerFor(rec.walletId, rec.version);
        const destIdx = destIndexOf(evidence.dest);
        const destTxt = destIdx >= 0 ? `#${destIdx + 1} از ${destList.length}` : 'یکی از مقصدها';
        const destAddr = friendly(NET, evidence.dest);
        tg.send(
          `✅ برداشت انجام شد — مالِ ما بود\n`
          + `آدرس: ${rec.walletId}/${rec.version} (${lat}ms از تشخیص)\n`
          + `مبلغ: ${(Number(evidence.value) / 1e9).toFixed(6)} TON\n`
          + `مقصد: ${destTxt}\n${destAddr}\n${addrLink(NET, evidence.dest)}\n`
          + (evidence.hash ? `تراکنش: ${txLink(NET, evidence.hash)}` : '')
          + `\n${winLink}`,
        );
        if (S.ALERTS.onWin) alerts.send(`✅ ${key} برداشت شد — ${lat}ms → ${DEST_TXT} (${NET})`);
        refireCount.delete(key);
        return;
      }
      if (gone && Date.now() - t0 > 12000) {
        //  حساب رفته ولی هیچ خروجی به مقصد ندیدیم (شاهد ندارد) ⇒ ادعای برداشت نمی‌کنیم،
        //  ولی حالا **دقیق** می‌گوییم پول کجا رفت (اگر اطلاعاتش را داشته باشیم).
        console.log(`[EMPTY] ${key} حساب نابود/ناموجود شد ولی خروجی به مقصد دیده نشد — بررسی خروجی واقعی`);
        logj.write({ type: 'withdraw-unverified', net: NET, walletId: rec.walletId, version: rec.version, ts: Date.now(), reason: 'gone-no-proof' });
        refireCount.delete(key);
        reportVerdict(key, rec, { tDetect, bal: 0, gone: true, why: 'gone-no-proof' });
        return;
      }
      // پول مانده روی ولت — شلیک مجدد با seqno تازه (اسپم قبل از واریز واقعی / واریز دیر / seqno کهنه)
      const canRefire = info && bal > DUST && refires < S.REFIRE.max
        && !burster.isBursting(key)
        && Date.now() - t0 > 600
        && Date.now() - (refireCount.get(key + ':at') || 0) > S.REFIRE.delayMs;
      if (canRefire) {
        refires++;
        refireCount.set(key, refires);
        refireCount.set(key + ':at', Date.now());
        console.log(`[REFIRE] ${key} پول مانده (${(bal / TON).toFixed(4)} TON) — شلیک مجدد #${refires}/${S.REFIRE.max} با seqno تازه`);
        logj.write({ type: 'refire', net: NET, walletId: rec.walletId, version: rec.version, ts: Date.now(), balance: bal, refire: refires });
        if (S.ALERTS.onRefire) alerts.send(`🔁 ${key} شلیک مجدد #${refires} — ${(bal / TON).toFixed(4)} TON مانده (${NET})`);
        burster.burst(rec.walletId, rec.version, { tDetect: Date.now(), source: 'refire', refire: refires });
        return; // پایان این انفجار دوباره startSettle می‌چیند
      }
    }
    console.log(`[MISS] ${key} بعد از انفجار برداشته نشد — بررسی خروجی واقعی`);
    logj.write({ type: 'no-withdrawal', net: NET, walletId: rec.walletId, version: rec.version, ts: Date.now(), refires });
    competitor.recordLoss({ walletId: rec.walletId, version: rec.version, ourLatencyMs: Date.now() - tDetect, source: 'settle-timeout' });
    let balEnd = 0;
    try { const i2 = await rpc.accInfo(rec.raw); balEnd = i2 ? (i2.balance || 0) : 0; } catch (e) { balEnd = 0; }
    reportVerdict(key, rec, { tDetect, bal: balEnd, gone: false, why: 'settle-timeout' });
  }

  /**
   * پیام قطعی «چه شد؟» — بر اساس **خروجی واقعی** روی زنجیره، نه حدس:
   *   • خروجی به یکی از مقصدهای ما  ⇒ ما بردیم (با مقصد/مبلغ/لینک)
   *   • خروجی به آدرس دیگر           ⇒ به آن آدرس رفت (رقیب یا نمونهٔ دیگر) + لینک
   *   • هیچ خروجی نبود               ⇒ هیچ‌کس نبرد؛ پول روی آدرس است
   */
  async function reportVerdict(key, rec, { tDetect, bal, gone, why }) {
    let out = null;
    try { out = await rpc.lastOutAny(rec.raw, tDetect - 5000); } catch (e) { out = null; }
    const balTxt = `${(Number(bal || 0) / 1e9).toFixed(4)} TON`;
    const accLink = explorerFor(rec.walletId, rec.version);
    logj.write({
      type: 'verdict', net: NET, walletId: rec.walletId, version: rec.version, why,
      outDest: out ? out.dest : null, outValue: out ? out.value : null, outHash: out ? out.hash : null,
      ours: out ? isOurDest(out.dest) : null, balance: bal, ts: Date.now(),
    });
    if (out && isOurDest(out.dest)) {
      const i = destIndexOf(out.dest);
      tg.send(`✅ برداشت انجام شد — مالِ ما بود\nآدرس: ${key}\nمبلغ: ${(out.value / 1e9).toFixed(6)} TON\n`
        + `مقصد: ${i >= 0 ? `#${i + 1} از ${destList.length}` : 'یکی از مقصدها'}\n${friendly(NET, out.dest)}\n${addrLink(NET, out.dest)}`
        + (out.hash ? `\nتراکنش: ${txLink(NET, out.hash)}` : '')
        + `\n${accLink}`);
      return;
    }
    if (out) {
      tg.send(`❌ برداشتِ ما نبود — به آدرس دیگری رفت\nآدرس: ${key}\n`
        + `مبلغ: ${(out.value / 1e9).toFixed(6)} TON\n`
        + `مقصدِ واقعی: ${friendly(NET, out.dest)}\n${addrLink(NET, out.dest)}\n`
        + (out.hash ? `تراکنش: ${txLink(NET, out.hash)}` : '')
        + `\n(این آدرس در DEST این نمونه نیست ⇒ رقیب، یا نمونهٔ دیگری از خودت)\n${accLink}`);
      return;
    }
    if (gone || Number(bal || 0) <= DUST) {
      tg.send(`⚠️ نه ما برداشتیم، نه خروجی دیده شد\nآدرس: ${key}\nحساب خالی/نابود شد ولی تراکنش خروجی با مبلغ > ۰ پیدا نشد\n${accLink}`);
      return;
    }
    tg.send(`⚠️ هیچ‌کس نبرد — پول روی آدرس مانده\nآدرس: ${key}\nموجودی: ${balTxt}\n${accLink}`);
  }

  burster.onBurstEnd = (key, state) => {
    const pool = pools.get(key);
    if (pool) pool.rebuild('burst-end');
    // متریک: ثبت نتیجهٔ انفجار
    const totalState = (state.TA.state || 0) + (state.TC.state || 0);
    const totalOk = (state.TA.ok || 0) + (state.TC.ok || 0);
    const totalMiss = (state.TA.miss || 0) + (state.TC.miss || 0);
    metrics.bump('bursts');
    if (totalMiss > 0) metrics.bump('poolMiss', totalMiss);
    if (totalState > 0) metrics.bump('stateTotal', totalState);
    const totalRl = (state.TA.rl || 0) + (state.TC.rl || 0);
    if (totalRl > 0) { metrics.bump('total429', totalRl); tg.send(`🟠 ${key}: ${totalRl} مورد ۴۲۹/۴۰۳ در این انفجار — کلید جریمه شد`); }
    //  شلیک موفق ⇒ حافظه را با زنجیره هم‌خوان کن و «انتظار شلیک جبرانی» را پاک کن
    if (totalOk > 0) {
      const r0 = rawByKey.get(key);
      if (r0) refresher.mark(r0, 'burst-ok', { urgent: true });
      resync.delete(key);
      resyncExpect.delete(key);
    }
    if (totalOk === 0 && totalState > 10) {
      //  ⚠ این حالت همیشه «خرابی» نیست: در مدل نابودگر/۱۲۸، اولین پیامی که زنجیره
      //  می‌پذیرد حساب را خالی می‌کند و بقیهٔ همان انفجار «state» می‌خورند. اگر پاسخِ
      //  همان برنده دیر برسد یا در شمارش نیامده باشد، totalOk=0 می‌شود در حالی که
      //  برداشت انجام شده است. پس:
      //    • اگر این خودِ شلیکِ جبرانی بود ⇒ واقعاً هیچ‌چیز برداشته نشد = قرمز (اطلاع بده)
      //    • وگرنه ⇒ فقط لاگ/رویداد محلی + یک هم‌خوانی و شلیک جبرانی (بدون آلارم ترسناک)
      const wasResync = resyncExpect.has(key);
      resyncExpect.delete(key);
      const ecTxt = ecSummary(state);
      const r0 = rawByKey.get(key);
      if (wasResync) {
        tg.send(`🔴 ${key}: برداشت انجام نشد — ${totalState} شلیک «state»${ecTxt ? ` (${ecTxt})` : ''}. پول روی آدرس مانده؛ seqno/keys را چک کن`);
      } else {
        console.log(`[SEQ] ${key} همهٔ ${totalState} شلیک «state»${ecTxt ? ` (${ecTxt})` : ''} — هم‌خوانی با زنجیره`);
      }
      logj.write({ type: 'all-state', net: NET, key, state: totalState, wasResync, exit: ecTxt || null, ts: Date.now() });
      //  «همه state» یعنی حافظهٔ seqno با زنجیره نمی‌خواند (یا حساب همین لحظه خالی شد).
      //  یک درخواست، و اگر پول روی آدرس مانده بود بیدرنگ با seqno تازه شلیک می‌کنیم.
      if (r0) {
        const n = resync.get(key) || 0;
        if (n < 2) {
          resync.set(key, n + 1);
          refresher.confirm(r0, 1500).then(async (st) => {
            if (!st) return;
            //  پولی نمانده ⇒ همان شلیک قبلی برنده بوده؛ پیام «برداشت شد» از مسیر settle می‌آید
            if (st.balance === null || st.balance <= DUST) {
              console.log(`[SEQ] ${key} موجودی صفر شد — برداشت همان شلیک اول بود (آلارم لازم نیست)`);
              return;
            }
            //  استخر با seqno تازه در حال بازسازی است؛ کمی صبر تا با BOC آماده شلیک کنیم
            const pl0 = pools.get(key);
            if (pl0 && typeof pl0.waitReady === 'function') await pl0.waitReady(60, 300);
            const ok = burster.burst(codecId(key), versionOf(key), { tDetect: Date.now(), source: 'seqno-resync' });
            if (ok) resyncExpect.set(key, Date.now());
            console.log(`[RESYNC] ${key} seqno از زنجیره = ${st.seqno} (موجودی ${(st.balance / TON).toFixed(4)} TON) — شلیک مجدد ${ok ? 'شروع شد' : 'انفجار فعال بود'}`);
            logj.write({ type: 'seqno-resync', net: NET, key, seqno: st.seqno, balance: st.balance, fired: !!ok, tries: n + 1, ts: Date.now() });
          }).catch(() => {});
        }
      }
    }
    console.log(`[SETTLE] ${key} شروع بررسی نتیجه (حداکثر ${Math.round(S.OUTCOME.maxMs / 1000)}s)`);
    startSettle(key, (state.meta && state.meta.tDetect) || state.t0);
  };

  // ---------- ۵ب) برداشت دستی توکن/NFT (مسیر کاملاً مستقل از شلیک اصلی) ----------
  const withdraw = new WithdrawManager({
    cfg, net: NET, endpoints: cfg.endpoints,
    walletById, addrMap, source, rpc, burster, logj, alerts,
  });
  withdraw.setKeyPools({ tonapiKeys: taEntries });
  withdraw.start();

  // ---------- ۵ج) شلیک تأخیری (واریز در حین انفجار) ----------
  //  اگر واریز وقتی رسید که انفجار همان کلید باز است، در عوض «رهاکردن»، یک تایمر
  //  کوتاه می‌گذاریم تا بعد از بازشدن پنجره با seqno تازه شلیک کند. سقف ۲ تلاش.
  const delayedFire = new Map();   // key -> {timer, tries}
  const resync = new Map();        // key -> تعداد هم‌خوانی مجدد (سقف ۲)
  const resyncExpect = new Map();  // key -> زمان شلیک جبرانی (برای تشخیص «برداشت واقعاً نشد»)
  //  خلاصهٔ exitcode برای پیام‌ها: 33=seqno کهنه، 34=subwallet، 35=امضا/انقضا، -13=موجودی
  const ecSummary = (state) => {
    const all = {};
    for (const side of ['TA', 'TC']) {
      const m = (state[side] && state[side].ec) || null;
      if (!m) continue;
      for (const [k, v] of m) all[k] = (all[k] || 0) + v;
    }
    return Object.entries(all).sort((a, b) => b[1] - a[1]).map(([k, v]) => `exit ${k}×${v}`).join(' ');
  };
  const codecId = (key) => String(key).split('|')[0];
  const versionOf = (key) => String(key).split('|')[1];
  function burstWaitMs(walletId, version) {
    const key = `${walletId}|${version}`;
    const guard = Number(S.LISTEN.echoGuardMs) || 3000;
    const last = (burster.lastBurstAt && burster.lastBurstAt.get(key)) || 0;
    const left = Math.max(0, guard - (Date.now() - last));
    return Math.min(4000, Math.max(250, left + 100));
  }
  function scheduleDelayedFire(walletId, version, why, waitMs) {
    const key = `${walletId}|${version}`;
    if (delayedFire.has(key)) return;
    const rec = { tries: 0 };
    const arm = (ms) => {
      rec.timer = setTimeout(async () => {
        const rawL = rawByKey.get(key);
        try { if (rawL && refresher.isDirty(rawL)) await refresher.settle(rawL, 500); } catch (e) {}
        const ok = burster.burst(walletId, version, { tDetect: Date.now(), source: 'delayed:' + why });
        rec.tries++;
        if (ok) {
          console.log(`[LATE] ${key} شلیک تأخیری اجرا شد (تلاش ${rec.tries})`);
          logj.write({ type: 'late-fire', net: NET, walletId, version, why, tries: rec.tries, ts: Date.now() });
          delayedFire.delete(key);
        } else if (rec.tries < 2) {
          arm(1200);
        } else {
          console.log(`[LATE] ${key} پس از ۲ تلاش باز هم انفجار فعال بود — رها شد`);
          delayedFire.delete(key);
        }
      }, ms);
      rec.timer.unref?.();
    };
    delayedFire.set(key, rec);
    arm(waitMs);
  }

  // ---------- ۶) گوش‌دادن ----------
  async function onDeposit({ walletId, version, source: src, detail }) {
    const w = walletById.get(walletId);
    if (!w) return;
    if (!w.fire.includes(version)) {
      console.log(`[HIT] ${walletId}/${version} واریز روی نسخهٔ بدون‌شلیک (قفل؟) — گوش می‌دهیم، شلیک نمی‌کنیم`);
      logj.write({ type: 'deposit-locked', net: NET, walletId, version, source: src, ts: Date.now(), detail });
      return;
    }
    if (NO_DEST) {
      console.log(`[HIT] ${walletId}/${version} واریز رسید ولی مقصد برداشت معتبر نیست — شلیک نشد`);
      try { tg.send(`⚠️ واریز رسید ولی DEST در config نامعتبر است — هیچ شلیکی انجام نشد`); } catch (e) {}
      logj.write({ type: 'deposit-no-dest', net: NET, walletId, version, ts: Date.now() });
      return;
    }
    const t0 = Date.now();
    const rawD = rawByKey.get(`${walletId}|${version}`);
    //  اگر برای این آدرس تغییری «کثیف» است (رویدادی دیدیم و تأییدش نرسیده)، همین حالا
    //  یک‌بار منتظرش می‌مانیم تا seqno حقیقتِ زنجیره باشد — ولی هیچ درخواستِ اضافه‌ای
    //  وقتی همه‌چیز تازه است زده نمی‌شود.
    try {
      if (rawD && refresher.isDirty(rawD)) await refresher.settle(rawD, 500);
      //  حافظهٔ seqno با استخری که در دست داریم یکی نیست؟ (مثلاً همین لحظه پس از یک
      //  برداشت عوض شده و بازسازی استخر در جریان است) ⇒ تا آماده‌شدن BOCهای تازه صبر
      //  می‌کنیم؛ یک انتظار کوتاه، بهتر از یک انفجارِ کاملاً تلف‌شده.
      const pl0 = pools.get(`${walletId}|${version}`);
      const st0 = rawD ? states.get(rawD) : null;
      if (pl0 && st0 && st0.seqno !== null && st0.seqno !== undefined && typeof pl0.waitReady === 'function') {
        if (!pl0.seqnoKnown || Number(pl0.seqnoCache) !== Number(st0.seqno)) await pl0.waitReady(60, 300);
      }
    } catch (e) { /* مسیر داغ */ }
    const link = explorerFor(walletId, version);
    const vTon = detail && detail.value ? ` — ${(Number(detail.value) / 1e9).toFixed(4)} TON` : '';
    //  اعلان واریز: همیشه (این هستهٔ کار است؛ بدون آن معلوم نیست چیزی رسیده یا نه)
    try {
      tg.send(`💰 واریز: ${walletId}/${version}${vTon}\nمنبع: ${src}${link ? '\n' + link : ''}`);
    } catch (e) { /* بی‌اثر */ }
    if (S.ALERTS.onDeposit) alerts.send(`💰 واریز: ${walletId}/${version}${vTon} (${NET}) ${link}`);
    logj.write({ type: 'deposit-ack', net: NET, walletId, version, source: src, ts: t0, value: detail && detail.value });
    const fired = burster.burst(walletId, version, { tDetect: t0, source: src, detail });
    //  مسیر پشتیبانِ موازی: همان لحظه، دستهٔ تازه با seqno حافظهٔ زنده ساخته و شلیک می‌شود
    //  (مسیر اصلی بالا هیچ انتظاری برای این ندارد — async و بی‌بلوک).
    if (shadow.enabled) {
      //  حملهٔ ممتد: دورهای «۱۰ BOC تازه + ۱۰ ارسال موازی» تا پایان پنجره (پیش‌فرض 2s)
      shadow.attack({ walletId, version, raw: rawByKey.get(`${walletId}|${version}`), tDetect: t0, source: src, rpc })
        .catch(() => { /* مسیر سایه هرگز مسیر اصلی را نمی‌شکند */ });
    }
    // متریک مسیر داغ: فاصلهٔ «لحظهٔ تصمیم» تا «شروع شلیک» — باید <۲ms بماند (بدون انتظار شبکه)
    metrics.fireLatency(Date.now() - t0);
    if (!fired) {
      //  واریز درست وقتی رسید که انفجار قبلی هنوز باز (یا در پنجرهٔ echo) بود. قبلاً
      //  همین‌جا رها می‌شد و اگر انفجار قبلی برده بود، پول تا «settle» بعدی می‌ماند و
      //  دیگر شلیکی نمی‌شد (باگ ۲۰۲۶-۱۲: واریز سوم بدون هیچ شلیک).
      const wait = burstWaitMs(walletId, version);
      console.log(`[HIT] انفجار ${walletId}/${version} از قبل فعال است — شلیک تأخیری تا ${wait}ms دیگر`);
      scheduleDelayedFire(walletId, version, 'hit-while-active', wait);
    }
    withdraw.onInflow(walletId, version); // برداشت دستی توکن/NFT — هزینهٔ صفر اگر مأموریتی مسلح نباشد
  }

  //  کلیدهای WS: همهٔ کلیدهای TONAPI (آن‌هایی که در TONAPI_WS_KEYS آمده‌اند اول)،
  //  با شناسه — KeyHealth یاد می‌گیرد کدام‌ها واقعاً به ممپول وصل می‌شوند و بقیه را
  //  cooldown می‌کند؛ انتخاب هر اتصال تصادفی است تا بار بین نمونه‌ها/کلیدها پخش شود.
  const taById = new Map(taEntries.map((k) => [k.key, k.id]));
  const taWsList = [];
  const seenTa = new Set();
  for (const k of cfg.TONAPI_WS_KEYS || []) {
    const id = taById.get(k);
    if (id && !seenTa.has(id)) { taWsList.push({ id, key: k }); seenTa.add(id); }
  }
  for (const e of taEntries) {
    if (!seenTa.has(e.id)) { taWsList.push({ id: e.id, key: e.key }); seenTa.add(e.id); }
  }
  const tcWsList = tcEntries.map((e) => ({ id: e.id, key: e.key }));
  const keyHealth = new KeyHealth({ log: (m) => console.log(m) });
  console.log(`  کلیدهای WS: TONAPI=${taWsList.map((k) => k.id).join(',') || '—'} | Toncenter=${tcWsList.map((k) => k.id).join(',') || '—'}`);

  // ---------- گزارش هر تراکنش (ورودی/خروجی) که روی آدرس‌های ما دیده می‌شود ----------
  //  خواستهٔ کاربر: «هر تراکنشی که روی یک آدرس فاینالیز می‌شود گزارش شود — هم واریز هم برداشت»؛
  //  نه گزارشِ ساختگی از روی موجودی. منبع: همان پیام‌های استریم (صفر درخواست).
  const txrCfg = Object.assign({ enabled: true, tg: true, minTon: 0 }, cfg.TXREPORT || {});
  if (String(process.env.SNIPER_TXREPORT || '') === '0') txrCfg.enabled = false;
  if (String(process.env.SNIPER_TXREPORT || '') === '1') txrCfg.enabled = true;
  if (String(process.env.SNIPER_TXREPORT_TG || '') === '0') txrCfg.tg = false;
  const onTransaction = txrCfg.enabled ? (tx) => {
    try {
      logj.write({
        type: 'tx', net: NET, walletId: tx.walletId, version: tx.version, dir: tx.dir,
        value: tx.value, counterparty: tx.counterparty, hash: tx.hash, lt: tx.lt,
        finality: tx.finality, source: tx.source, ts: tx.ts,
      });
    } catch (e) { /* لاگ */ }
    const ton = tx.value / 1e9;
    const arrow = tx.dir === 'in' ? '📥 ورودی' : '📤 خروجی';
    console.log(`[TX] ${tx.walletId}/${tx.version} ${arrow} ${ton.toFixed(6)} TON | ${tx.finality} | ${String(tx.counterparty || '—').slice(0, 12)}…`);
    if (txrCfg.tg && ton >= Number(txrCfg.minTon || 0)) {
      const link = txLink(NET, tx.hash);
      let tag = '';
      if (tx.dir === 'out' && tx.counterparty) {
        if (isOurDest(tx.counterparty)) {
          const i = destIndexOf(tx.counterparty);
          tag = `\n🎯 مقصد ما${i >= 0 ? ` (#${i + 1} از ${destList.length})` : ''}`;
        } else {
          //  خروجیِ ما به آدرسی که در مقصدهای این نمونه نیست: یا رقیب است یا نمونهٔ دیگرِ خودمان
          tag = '\n⚠️ به مقصدهای این نمونه نیست (رقیب یا نمونهٔ دیگر؟)';
        }
      }
      tg.send(`${arrow} ${tx.walletId}/${tx.version} — ${ton.toFixed(6)} TON\n`
        + `${tx.dir === 'in' ? 'از' : 'به'}: ${friendly(NET, tx.counterparty) || '—'}`
        + (tx.counterparty && tx.counterparty !== '—' ? `\n${addrLink(NET, tx.counterparty)}` : '')
        + tag
        + `\nوضعیت: ${tx.finality}${link ? `\n${link}` : ''}`);
    }
  } : null;

  const listeners = new Listeners({
    states,
    net: NET,
    endpoints: cfg.endpoints,
    addrMap,
    onDeposit,
    onTransaction,
    logj,
    keyHealth,
    //  env برای تست/تنظیم سریع اولویت دارد: SNIPER_TA_MAX_ACCOUNTS
    taMaxAccounts: Number(process.env.SNIPER_TA_MAX_ACCOUNTS || (S.LISTEN && S.LISTEN.taMaxAccounts)) || 60,
    taKeys: taWsList,
    tcKeys: tcWsList,
    rpc,
    pollFallbackMs: S.LISTEN.pollFallbackMs,
    pollBatch: S.LISTEN.pollBatch,
    pollSpacingMs: S.LISTEN.pollSpacingMs,
    echoGuardMs: S.LISTEN.echoGuardMs,
    dedupMs: S.LISTEN.dedupMs,
    tcMaxAddrs: S.LISTEN.tcMaxAddrs,
    //  «هر رویداد روی آدرس = یک درخواست تأیید وضعیت» (به‌جای استنتاج seqno از رویداد)
    onAddrEvent: (raw, why) => refresher.mark(raw, why),
    isFired: (boc) => burster.isFired(boc),
  });
  listeners.start();

  // ---------- ۷) بازسازی دوره‌ای اکانت‌های فعال (انقضای ~۶۰s) ----------
  setInterval(() => {
    const now = Date.now();
    for (const [key, pool] of pools) {
      if (burster.isBursting(key)) continue; // وسط انفجار استخر عوض نمی‌شود
      pool.tickPeriodic(now);
    }
  }, 5000).unref();

  // ---------- ۸) سلامت، وضعیت، اعلان ----------
  // هندلرهای بات تلگرام (دستورهای دوطرفه)
  tg.onCommand('status', async () => {
    let base = 'فایل وضعیت هنوز نوشته نشده';
    try {
      const st = JSON.parse(require('fs').readFileSync(path.join(__dirname, '..', 'logs', 'status.json'), 'utf8'));
      base = `WS=${st.wsAlive}/${st.wsTarget} | استخرها=${st.pools} | heap=${st.heapMB}MB | رویداد=${st.events} | انفجار=${st.burst || 'idle'}`;
    } catch (e) { /* */ }
    return `📊 ${tg.instanceId || 'instance'} | کد ${require('./lib/version').GIT_SHA}\n${base}\n` +
      `نرخ خواندن/ارسال: ${JSON.stringify(rpc.rates())}\nرقیب: ${JSON.stringify(competitor.summary())}\n/panel برای لینک پنل`;
  });
  tg.onCommand('pause', (arg) => {
    const pool = pools.get(arg);
    if (pool) { pool.stop(); return `⏸ ${arg} متوقف شد`; }
    return `ولت ${arg} پیدا نشد`;
  });
  tg.onCommand('resume', (arg) => {
    const pool = pools.get(arg);
    if (pool) { pool.start(); return `▶️ ${arg} ادامه یافت`; }
    return `ولت ${arg} پیدا نشد`;
  });

  // ---------- ۸ب) کنترل از راه دور (همان چیزهایی که bot نشان می‌دهد) ----------
  const ROOT = path.join(__dirname, '..');
  const ctlRun = (action, arg, timeoutMs = 20000) => new Promise((resolve) => {
    const args = ['deploy/ctl.sh', action];
    if (arg !== undefined && arg !== null && arg !== '') args.push(String(arg));
    execFile('bash', args, { cwd: ROOT, timeout: timeoutMs, maxBuffer: 512 * 1024 }, (err, stdout, stderr) => {
      const out = String(stdout || '').trim();
      if (out) return resolve(out.slice(0, 3500));
      if (err) return resolve(`⚠️ خطا: ${String(stderr || err.message || err).slice(0, 400)}`);
      resolve('(بدون خروجی)');
    });
  });
  //  ری‌استارت/آپدیت باید «جدا از این پروسه» اجرا شود تا خودمان را بکشد و برگردد
  const ctlDetach = (action) => {
    try {
      const p = spawn('bash', ['deploy/ctl.sh', action], { cwd: ROOT, detached: true, stdio: 'ignore' });
      p.unref();
      return true;
    } catch (e) { return false; }
  };

  tg.onCommand('report', () => JSON.stringify(competitor.dailyReport(), null, 2));
  tg.onCommand('panel', async () => {
    const out = await ctlRun('panel');
    const url = out.split('\n').find((x) => x.startsWith('http')) || '(آدرس پیدا نشد)';
    let health = '';
    try { health = new URL(url).origin + '/healthz'; } catch (e) { health = '—'; }
    return `🖥 پنل این سرور:\n${url}\nسلامت: ${health}`;
  });
  tg.onCommand('restart', () => {
    const ok = ctlDetach('restart');
    return ok ? '🔁 ری‌استارت در جریان است… چند ثانیه بعد /status بزن.' : '⚠️ نشد (deploy/ctl.sh پیدا نشد)';
  });
  tg.onCommand('update', () => {
    const ok = ctlDetach('update');
    return ok ? '⬆️ آپدیت از گیت‌هاب شروع شد (pull → npm ci → restart). بعدش /status بزن.' : '⚠️ نشد (deploy/ctl.sh پیدا نشد)';
  });
  tg.onCommand('logs', async (args) => {
    const n = (args && args[0]) || '40';
    return '📜 ' + (await ctlRun('logs', /^\d+$/.test(n) ? n : '40'));
  });
  tg.onCommand('traffic', (args) => {
    const a = String((args && args[0]) || '').toLowerCase();
    const flagPath = path.join(ROOT, 'runtime', 'traffic.flag');
    try { require('fs').mkdirSync(path.dirname(flagPath), { recursive: true }); } catch (e) {}
    if (a === 'on') { require('fs').writeFileSync(flagPath, String(Date.now())); return '🔎 پنجرهٔ زنده روشن شد (۲ ثانیه بعد فعال)'; }
    if (a === 'off') { try { require('fs').unlinkSync(flagPath); } catch (e) {} return '🔒 پنجرهٔ زنده خاموش شد'; }
    return 'استفاده: /traffic on | off';
  });
  tg.onCommand('diag', async () => {
    const out = await ctlRun('bundle', '250', 40000);
    const file = String(out).trim().split('\n').pop().trim();
    if (!file.endsWith('.txt')) return '⚠️ ساخت بسته نشد: ' + String(out).slice(0, 300);
    const r = await tg.sendDocument(file, `🩺 عیب‌یابی ${tgCfg.instanceId || ''} — ${new Date().toISOString()}`).catch(() => ({ ok: false }));
    if (r && r.ok) return `📎 بستهٔ عیب‌یابی ارسال شد (${file.split('/').pop()})\nسکرت‌ها ماسک شده‌اند.`;
    return `⚠️ فایل ساخته شد ولی ارسال نشد:\n${file}`;
  });
  tg.onCommand('ws', () => {
    const d = listeners.diag();
    const lines = [`🔌 WS: ${d.tonapi.alive}/${d.tonapi.target} tonapi | ${d.toncenter.alive}/${d.toncenter.target} toncenter`
      + (d.msgAgoSec != null ? ` | آخرین پیام ${d.msgAgoSec}s پیش` : '')];
    for (const [ch, block] of [['tonapi', d.tonapi], ['toncenter', d.toncenter]]) {
      for (const c of block.conns || []) {
        if (c.state === 'open' || c.state === 'subscribed') continue;
        lines.push(`✗ ${ch} #${c.chunk} کلید ${c.keyId} • ${c.state} • کد ${c.lastCode == null ? '—' : c.lastCode} ${(c.lastReason || '').slice(0, 60)}`);
      }
    }
    lines.push(keyHealth.brief('tonapi-ws'), keyHealth.brief('toncenter-ws'));
    lines.push('جزئیات: /panel → «سلامت WS و کلیدها»');
    return lines.join('\n');
  });
  tg.onCommand('events', (arg) => {
    const n = Math.max(5, Math.min(40, Number(arg) || 10));
    try {
      const rows = require('fs').readFileSync(path.join(ROOT, 'logs', `watchtower-${NET}.jsonl`), 'utf8')
        .trim().split('\n').slice(-800)
        .map((l) => { try { return JSON.parse(l); } catch (e) { return null; } })
        .filter(Boolean)
        .filter((r) => ['deposit', 'deposit-ack', 'withdrawn', 'no-withdrawal', 'refire', 'burst-summary'].includes(r.type))
        .slice(-n);
      if (!rows.length) return 'رویدادی در لاگ نیست (هنوز واریزی دیده نشده)';
      return rows.map((r) => {
        const t = new Date(r.ts).toISOString().slice(11, 19);
        const v = r.detail && r.detail.value ? ` ${(Number(r.detail.value) / 1e9).toFixed(4)} TON` : '';
        return `${t} ${r.type} ${r.walletId || r.key || ''}/${r.version || ''}${v}`;
      }).join('\n');
    } catch (e) { return 'لاگ خوانده نشد: ' + e.message; }
  });
  tg.onCommand('help', () => [
    'دستورها:',
    '/status — وضعیت کامل',
    '/panel — لینک پنل برای مرورگر',
    '/restart — ری‌استارت سرویس',
    '/update — آپدیت از گیت‌هاب + ری‌استارت',
    '/logs 50 — خطوط آخر لاگ',
    '/ws — وضعیت دقیق کانال‌های وب‌سوکت + کلیدها',
    '/events 10 — آخرین واریز/انفجار/برداشت از لاگ',
    '/diag — فایل عیب‌یابی کامل (ماسک‌شده) در همین چت',
    '/traffic on|off — پنجرهٔ زندهٔ درخواست‌ها',
    '/pause W38 · /resume W38 — توقف/ادامهٔ یک ولت',
    '/report — گزارش رقیب',
  ].join('\n'));
  tg.onCommand('id', () => `${tg.instanceId || 'instance'} | ${path.basename(ROOT)} | ${require('./lib/version').GIT_SHA}`);

  const health = new Health({
    cfg, net: NET, mode: MODE, logj, listeners,
    getState: () => ({
      ws: listeners.wsAlive,
      wsTarget: listeners.wsTarget,
      wsDiag: listeners.diag(),
      keyHealth: keyHealth.summary(),
      pools: `${poolsReady}/${pools.size}`,
      //  وضعیت هر استخر برای داشبورد: اندازه/هدف/seqno فعلی
      poolStates: (() => {
        const o = {};
        for (const [k, p] of pools) o[k] = { s: p.size, t: p.target, q: p.seqnoKnown ? p.seqnoCache : null, r: p.ready ? 1 : 0 };
        return o;
      })(),
      poolItems: [...pools.values()].reduce((x, p) => x + p.size, 0),
      burst: burster.active.size ? [...burster.active.keys()].join(',') : 'idle',
      burstsActive: burster.active.size,
      events: listeners.events,
      rpcRates: rpc.rates(),
      withdraw: withdraw.summary(),
      metrics: metrics.snapshot({
        readRps: rpc.rates().tc,
        sendRps: rpc.rates().ta,
        poolReady: `${poolsReady}/${pools.size}`,
        poolAgeS: pools.size ? Math.round(Math.max(0, ...[...pools.values()].map((p) => Date.now() - (p.lastRebuild || Date.now()))) / 1000) : 0,
      }),
      competitor: competitor.summary(),
      //  موجودی/seqno/وضعیت همهٔ آدرس‌ها: prime استارت + استریم (پنل بدون هیچ درخواست REST)
      addrState: states.snapshot(),
      addrKnown: states.map.size,
      primed: states.stats(),
      prime: prime.summary(),
      shadow: shadow.summary(),
      runTag: source.tagInfo(),
      capture: capture && capture.capture ? capture.capture.summary() : null,
    }),
    alerts,
  });
  health.start();

  // ---------- ۸ج) پایش «چرا WS ناقص است؟» + اعلان ----------
  //  قبلاً فقط «هر دو کانال مرده» هشدار داشت؛ حالا اگر ۲ از ۳ اتصال زنده بود هم بعد از
  //  ۶۰ ثانیه با دلیلِ هر اتصال (کلید، کد قطع، متن خطا) هشدار می‌دهد و بازیابی را اعلام می‌کند.
  let wsBadSince = 0;
  let wsLastAlertAt = 0;
  const wsTimer = setInterval(() => {
    let d;
    try { d = listeners.diag(); } catch (e) { return; }
    const target = (d.tonapi ? d.tonapi.target : 0) + (d.toncenter ? d.toncenter.target : 0);
    const alive = (d.tonapi ? d.tonapi.alive : 0) + (d.toncenter ? d.toncenter.alive : 0);
    if (!target) return;
    if (alive < target) {
      if (!wsBadSince) wsBadSince = Date.now();
      if (Date.now() - wsBadSince > 60000 && Date.now() - wsLastAlertAt > 10 * 60000) {
        wsLastAlertAt = Date.now();
        const bad = [...(d.tonapi.conns || []), ...(d.toncenter.conns || [])]
          .filter((c) => c.state !== 'open' && c.state !== 'subscribed')
          .slice(0, 6)
          .map((c) => `• ${c.state} #${c.chunk} کلید ${c.keyId} کد ${c.lastCode == null ? '—' : c.lastCode} ${(c.lastReason || '').slice(0, 70)}`)
          .join('\n');
        tg.send(`🟠 WS ناقص: ${alive}/${target} — ${Math.round((Date.now() - wsBadSince) / 1000)}s\n${bad}\n${keyHealth.brief('tonapi-ws')}\n${keyHealth.brief('toncenter-ws')}`);
        logj.write({ type: 'ws-degraded', net: NET, ts: Date.now(), alive, target, diag: d });
      }
    } else if (wsBadSince) {
      const down = Math.round((Date.now() - wsBadSince) / 1000);
      wsBadSince = 0;
      tg.send(`🟢 WS کامل شد: ${alive}/${target} (بعد از ${down}s)`);
      logj.write({ type: 'ws-recovered', net: NET, ts: Date.now(), alive, target, downSec: down });
    }
  }, 15000);
  if (wsTimer.unref) wsTimer.unref();

  // TG: هشدار قطع WS > ۳۰ ثانیه (در کنار health._check)
  setInterval(() => {
    if (listeners.wsAlive === 0 && Date.now() - listeners.lastWsDeadAt > 30000) {
      metrics.bump('wsGaps');
      tg.send(`⚠️ هر دو کانال WS قطع > ۳۰ ثانیه — پولینگ پشتیبان فعال`);
    }
  }, 30000).unref();

  const status = createStatusLine(NET, () => ({
    ws: listeners.wsAlive,
    pools: `${poolsReady}/${pools.size}`,
    burst: burster.active.size ? [...burster.active.keys()].join(',') : 'idle',
    events: listeners.events,
  }));
  setInterval(status, 1000).unref();
  setInterval(() => {
    const s = burster.lastSecond();
    if (s) console.log(`[STAT][${NET}] sent=${s.sent} ok=${s.ok} 429=${s.rl} state=${s.state} err=${s.err} TA=${s.TA} TC=${s.TC}`);
  }, 1000).unref();

  // ---------- ۹) پیش‌گرم سوکت‌های شلیک ----------
  //  مهم: پیش‌گرم باید با «همان agent ای» باشد که شلیک می‌کند؛ قبلاً با axios پیش‌فرض
  //  انجام می‌شد و عملاً هیچ سوکتی برای مسیر آتش گرم نمی‌کرد (اندازه‌گیری: اولین پیام
  //  تا ~۱۰۰ms عقب می‌افتاد، چون ۱۰۰ handshake هم‌زمان حلقهٔ رویداد را می‌بست).
  try {
    const opened = await burster.warmup(Math.min(16, burster.maxSockets));
    console.log(`[WARM] ${opened} سوکت keep-alive برای شلیک آماده شد (سقف ${burster.maxSockets})`);
  } catch (e) { /* پیش‌گرم اختیاری */ }
  //  هر ۲۰ ثانیه گرم نگه دار (provider اتصال بی‌استفاده را می‌بندد)
  setInterval(() => { burster.warmup((S.WARM && S.WARM.sockets) || 4).catch(() => {}); }, (S.WARM && S.WARM.everyMs) || 20000).unref();

  console.log(`[READY] ${NET} — گوش دادن روی ${listenCount} آدرس در ${cfg.WALLETS.length} ولت — منتظر واریز... (استخرها تا ${poolTarget} در حال پر شدن)`);
  logj.write({ type: 'ready', net: NET, mode: MODE, runTag: source.tagInfo(), shadow: shadow.summary(), addresses: listenCount, wallets: cfg.WALLETS.length, poolTarget, burst: { ta: taBudget.effectiveRps, tc: tcBudget.effectiveRps, ms: cfg.BURST.MS }, ts: Date.now() });
  if (S.ALERTS.enabled) alerts.send(`🚀 ton-sniper اجرا شد — ${MODE}/${NET} — ${listenCount} آدرس، انفجار ${taBudget.effectiveRps}+${tcBudget.effectiveRps}rps×${cfg.BURST.MS / 1000}s`);

  // ---------- ۱۰) توقف تمیز ----------
  function shutdown() {
    console.log('\n[STOP] ton-sniper در حال توقف...');
    tg.send('🛑 ton-sniper در حال توقف دستی');
    listeners.stop();
    burster.shutdown();
    for (const [, p] of pools) p.stop();
    shadow.shutdown();
    withdraw.stop();
    health.stop();
    tg.stop();
    logj.close();
    process.exit(0);
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  //  نگه‌دارندهٔ حلقهٔ رویداد: تمام تایمرهای داخلی unref هستند؛ اگر همهٔ سوکت‌ها قطع شوند
  //  (فیلتر شبکه، بلاک‌شدن پورت، قطع کامل اینترنت) پروسه می‌توانست «بی‌صدا با کد ۰» خارج شود.
  //  یک تایمر ارجاع‌دار سبک (بدون هیچ کار) این را غیرممکن می‌کند — هزینه: صفر.
  setInterval(() => {}, 30000);
})().catch((e) => {
  console.error('[FATAL]', e);
  process.exit(1);
});

// محافظ‌های سطح فرایند: خطای گذرا هرگز برنامه را نمی‌کشد؛ خطای مرگبار → خروج تمیز
// (systemd/start.sh دوباره بالا می‌آورد — هدف: هیچ لحظه‌ای بدون گوش‌دادن نمانیم)
process.on('unhandledRejection', (e) => {
  console.error('[REJ]', (e && (e.stack || e.message)) || e);
  try { require('fs').appendFileSync(path.join(__dirname, '..', 'logs', 'fatal.log'), new Date().toISOString() + ' REJ ' + String((e && (e.stack || e.message)) || e) + '\n'); } catch (_) {}
});
process.on('uncaughtException', (e) => {
  console.error('[FATAL-UNCAUGHT]', (e && (e.stack || e.message)) || e);
  try { require('fs').appendFileSync(path.join(__dirname, '..', 'logs', 'fatal.log'), new Date().toISOString() + ' FATAL ' + String((e && (e.stack || e.message)) || e) + '\n'); } catch (_) {}
  try { const { TgBot } = require('./lib/tgbot'); const tgE = new TgBot(cfg.TG || {}, {}); tgE.send(`💥 کرش: ${String((e && e.message) || e).slice(0, 200)}`); } catch (_) {}
  process.exit(1);
});
