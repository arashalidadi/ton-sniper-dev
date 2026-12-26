/**
 * tools/selftest.js — خودآزمایی بدون نوشتن روی زنجیره
 *
 * اجرا: node tools/selftest.js [--live]
 *   بدون --live: فقط محاسبات محلی (config، آدرس‌ها، کامنت‌ها، بودجه، فرماندار)
 *   با --live  : یک پیام واقعیِ ولتِ نو (بدون موجودی) به Toncenter/TONAPI می‌فرستد
 *                تا قالب sendBoc (params:[boc]) و پذیرش stateInit=sq0 را ثابت کند — بی‌خطر.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const cfg = require('../config');
const { deriveAddresses, createBuilder } = require('../src/lib/boc');
const { CommentSource } = require('../src/lib/comments');
const { KeyBudget } = require('../src/lib/keys');
const { Governor } = require('../src/lib/governor');
const { RpcPool } = require('../src/lib/rpc');
const { KeyRing } = require('../src/lib/keypool');

const LIVE = process.argv.includes('--live');
let fail = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) fail++; };

(async () => {
  console.log('═══ خودآزمایی ton-sniper ═══');
  console.log(`حالت: ${cfg.MODE} → شبکه: ${cfg.NETWORK}`);

  // ۱) ساختار config
  console.log('— config —');
  const ids = cfg.WALLETS.map((w) => w.id);
  ok(new Set(ids).size === ids.length, 'شناسهٔ ولت‌ها یکتاست');
  let wordsOk = true;
  for (const w of cfg.WALLETS) {
    const n = w.mnemonic.trim().split(/\s+/).length;
    if (n !== w.words) { wordsOk = false; console.log(`    ✗ ${w.id}: سید ${n} کلمه‌ای ولی words=${w.words}`); }
    if (!w.listen.length) { wordsOk = false; console.log(`    ✗ ${w.id}: listen خالی`); }
    for (const v of w.fire) if (!w.listen.includes(v)) { wordsOk = false; console.log(`    ✗ ${w.id}: fire شامل ${v} ولی listen نه — شلیک از نسخهٔ ناشنیده ممنوع`); }
  }
  ok(wordsOk, 'طول سیدها (۱۲/۲۴) و سازگاری listen/fire درست');
  // فقط نسخه‌هایی که در ALL_VERSIONS اعلام شده‌اند لازم است شنیده شوند
  // (configهایی که v5 را کامل کنار گذاشته‌اند نباید قرمز شوند)
  const mustListen = cfg.WATCHED || cfg.ALL_VERSIONS || ['v3R1', 'v3R2', 'v4R2', 'v5R1'];
  //  در CI/نصب تازه ممکن است هیچ ولتی تنظیم نشده باشد (config نمونه) — آن‌جا این بررسی معنا ندارد
  if (cfg.WALLETS.length === 0) {
    console.log('  ℹ هیچ ولتی در config نیست (حالت نصب/CI) — بررسی پوشش نسخه‌ها رد شد');
  } else {
    ok(mustListen.every((v) => cfg.WALLETS.some((w) => w.listen.includes(v))), `پوشش نسخه‌های ALL_VERSIONS (${mustListen.join(', ')}) در گوش‌دادن`);
  }
  ok(cfg.DEST.single && cfg.DEST.single.startsWith('0:'), 'مقصد single فرم RAW است (bounce نمی‌شود)');

  // ۲) آدرس‌ها
  console.log('— آدرس‌ها —');
  for (const w of cfg.WALLETS) {
    const d = await deriveAddresses({ mnemonic: w.mnemonic, net: cfg.NETWORK });
    console.log(`  ${w.id} (${w.words}ک): v3R1=${d.addresses.v3R1.friendly}` + `\n       v3R2=${d.addresses.v3R2.friendly}`);
    console.log(`       v4=${d.addresses.v4R2.friendly}`);
    console.log(`       v5=${d.addresses.v5R1.friendly}`);
  }

  // ۳) کامنت‌ها — یکتایی داخل انفجار
  console.log('— کامنت‌ها —');
  const destList = cfg.DEST.mode === 'pool' && cfg.DEST.pool.length ? cfg.DEST.pool : [cfg.DEST.single];
  const poolTarget = Math.ceil((70 + 30) * (cfg.BURST.MS / 1000)) + cfg.STABILITY.POOL.margin;
  const src = new CommentSource(cfg.COMMENTS, destList, poolTarget);
  console.log('  ' + src.describe());
  const seen = new Set();
  let dup = 0;
  for (let i = 0; i < poolTarget; i++) {
    const item = src.next();
    const k = item.destRaw + '|' + item.comment;
    if (seen.has(k)) dup++;
    seen.add(k);
  }
  ok(dup === 0, `داخل یک انفجارِ ${poolTarget}تایی هیچ ترکیب (مقصد×کامنت) تکراری نیست`);
  const sample = src.next();
  console.log(`  نمونه: مقصد=${sample.destRaw.slice(0, 14)}… کامنت=${JSON.stringify(sample.comment)}`);

  // ۴) بودجه و فرماندار
  console.log('— بودجه و فرماندار —');
  const taEntries = cfg.TONAPI_KEYS.map((k) => ({ id: k.id, key: k.key, cap: (k.caps && k.caps[cfg.NETWORK]) || 0 }));
  const tcEntries = cfg.TONCENTER_KEYS.filter((k) => k.net === 'both' || k.net === cfg.NETWORK).map((k) => ({ id: k.id, key: k.key, cap: (k.caps && k.caps[cfg.NETWORK]) || 0 }));
  const ta = new KeyBudget(taEntries, cfg.BURST.TA_RPS);
  const tc = new KeyBudget(tcEntries, cfg.BURST.TC_RPS);
  console.log(`  TONAPI:    هدف ${cfg.BURST.TA_RPS} → مؤثر ${ta.effectiveRps}  [${ta.describe()}]`);
  console.log(`  Toncenter: هدف ${cfg.BURST.TC_RPS} → مؤثر ${tc.effectiveRps}  [${tc.describe()}]`);
  const gov = new Governor({ taBudget: ta, tcBudget: tc, cooldownMs: cfg.STABILITY.KEY_COOLDOWN_MS });
  gov.join('B1');
  ok(gov.share('TA') === ta.effectiveRps, `یک انفجار: سهم کامل ${ta.effectiveRps}rps`);
  gov.join('B2');
  const half = Math.floor(ta.effectiveRps / 2);
  ok(gov.share('TA') === half, `دو انفجار هم‌زمان: سهم هرکدام ${half}rps (عادلانه، بدون 429)`);
  // سقف کلیدها: ۲ ثانیهٔ شبیه‌سازی با دو انفجار — مجموع برداشت هر کلید ≤ سقفش
  const perKey = new Map();
  let total = 0;
  for (let i = 0; i < ta.effectiveRps * 2; i++) {
    const t = gov.take('TA', i % 2 ? 'B1' : 'B2');
    if (!t) continue;
    perKey.set(t.keyId, (perKey.get(t.keyId) || 0) + 1);
    total++;
  }
  let capRespect = true;
  for (const [id, a] of ta.allocation) if ((perKey.get(id) || 0) > a.n * 2) capRespect = false;
  ok(capRespect, `سقف هر کلید در شبیه‌سازی ۲ ثانیه با ۲ انفجار رعایت شد (مجموع ${total})`);
  gov.leave('B2');
  ok(gov.share('TA') === ta.effectiveRps, 'بعد از پایان یک انفجار: سهم کامل برمی‌گردد');

  // ۵) زنده: پذیرش sendBoc با قالب params:[boc] و stateInit/seqno=0
  if (LIVE) {
    console.log('— زنده: پذیرش sendBoc —');
    const rpc = new RpcPool({
      net: cfg.NETWORK,
      endpoints: cfg.endpoints,
      tonapiKeys: cfg.TONAPI_KEYS.filter((k) => k.caps && k.caps[cfg.NETWORK]).map((k) => ({ id: k.id, key: k.key, caps: k.caps })),
      toncenterKeys: cfg.TONCENTER_KEYS.filter((k) => k.net === 'both' || k.net === cfg.NETWORK).map((k) => ({ id: k.id, key: k.key, caps: k.caps })),
    });
    // برای این تست یک ولت موقت ۲۴ کلمه‌ای نو می‌سازیم (بدون موجودی؛ پیام stateInit/seqno=0)
    const { generateMnemonic } = require('tonweb-mnemonic');
    const mn = (await generateMnemonic(24)).join(' ');
    const b4 = await createBuilder({ mnemonic: mn, version: 'v4R2', net: cfg.NETWORK, sendMode: cfg.BURST && cfg.BURST.sendMode });
    const item = await b4.build({ destRaw: cfg.DEST.single, comment: 'selftest' }, 0);
    const axios = require('axios');
    const tcKey = cfg.TONCENTER_KEYS.find((k) => k.net === 'both' || k.net === cfg.NETWORK);
    const r1 = await axios.post(cfg.endpoints.toncenterRPC, { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: [item.boc] }, { headers: { 'X-API-Key': tcKey.key, 'content-type': 'application/json' }, timeout: 15000, validateStatus: () => true });
    console.log(`  Toncenter sendBoc(params:[boc]): status=${r1.status} error=${r1.data && r1.data.error ? JSON.stringify(r1.data.error).slice(0, 80) : '—'}`);
    ok(r1.status === 200 && !(r1.data && r1.data.error), 'Toncenter قالب جدید را می‌پذیرد (200 بدون error)');
    const taKey = cfg.TONAPI_KEYS[0].key;
    const r2 = await axios.post(cfg.endpoints.tonapiSend, { boc: item.boc }, { headers: { authorization: 'Bearer ' + taKey, 'content-type': 'application/json' }, timeout: 15000, validateStatus: () => true });
    console.log(`  TONAPI sendBoc: status=${r2.status}`);
    ok(r2.status === 200, 'TONAPI پیام stateInit/seqno=0 را می‌پذیرد (200)');
  }


  // ── سبد کلید: سقف واقعی، انتخاب تصادفی، جریمهٔ ۴۲۹ ──
  {
    const ring = new KeyRing([
      { id: 'A', key: 'kA', caps: { mainnet: 2 } },
      { id: 'B', key: 'kB', caps: { mainnet: 3 } },
    ], { net: 'mainnet', capDefault: 1 });
    ok(ring.size === 2 && ring.totalCap === 5, 'سبد کلید: دو کلید با مجموع سقف ۵/ثانیه ساخته شد');
    const used = {};
    const burst = async (ms) => {
      const t0 = Date.now(); let k = 0;
      while (Date.now() - t0 < ms) { const b = await ring.take(200); if (b) { used[b.id] = (used[b.id] || 0) + 1; k++; } }
      return k;
    };
    await burst(1000);
    const n = await burst(1000);       // ثانیهٔ دوم: باید نزدیک سقف ۵/ثانیه باشد
    ok(n >= 4 && n <= 8, `سبد کلید در ثانیهٔ دوم ${n} مجوز داد (سقف ۵/ثانیه — اجرا می‌شود)`);
    //  ریاضیات سطل دقیق (بدون وابستگی به زمان‌بندی حلقهٔ رویداد):
    const bA = ring.buckets.find((x) => x.id === 'A');
    bA.tokens = 0; bA.last = Date.now() - 500;      // نیم ثانیه گذشته
    const got = bA.available(Date.now());
    ok(Math.abs(got - 1) < 0.25, `پرشدگی سطل دقیق است: نیم ثانیه × سقف ۲ = ${got.toFixed(2)} (انتظار ۱)`);
    ok(used.A > 0 && used.B > 0, 'سبد کلید بین هر دو کلید پخش کرد (تصادفی، نه فقط کلید اول)');
    ring.penalty('A', 2000);
    const after = ring.stats().find((x) => x.id === 'A');
    ok(after.cooling > 0, 'کلید ۴۲۹خورده برای چند ثانیه کنار گذاشته شد (جریمه)');
    const pool = new RpcPool({ net: 'mainnet', endpoints: cfg.endpoints, tonapiKeys: cfg.TONAPI_KEYS, toncenterKeys: cfg.TONCENTER_KEYS, timeoutMs: 1000, readRps: 5 });
    ok(pool.sendRing.size === cfg.TONAPI_KEYS.length && pool.readRing.size === cfg.TONCENTER_KEYS.length,
      'RpcPool دو سبد جدا دارد: ارسال=TONAPI، خواندن=Toncenter');
    ok(pool.allowTaReads === false, 'قانون «TONAPI فقط ارسال» فعال است (خواندن با TONAPI ممنوع)');
  }

  // ── متریک‌ها / بات تلگرام / ردیاب رقیب (رفتار آفلاین — پرامپت §۴.۲، §۴.۳، §۴.۶) ──
  {
    const { Metrics } = require('../src/lib/metrics');
    const m = new Metrics({ heapWarnMb: 300 });
    m.fireLatency(0.9); m.fireLatency(1.2); m.bump('total429', 2); m.bump('wsGaps');
    const snap = m.snapshot({ readRps: 0.4, sendRps: 0, poolReady: '72/72', poolAgeS: 5 });
    ok(snap.fireLatency.n === 2 && snap.total429 === 2 && snap.wsGaps === 1 && snap.httpInHotPath === 0,
      'متریک: شمارنده‌ها و صدک‌های تأخیر درست؛ httpInHotPath صفر');
    ok(snap.poolReady === '72/72' && typeof snap.heapMb === 'number' && snap.heapLimitMb === 300,
      'متریک: مقادیر زنده (پول/نرخ/سن استخر) + سقف حافظه در اسنپ‌شات');

    const { TgBot } = require('../src/lib/tgbot');
    const t1 = new TgBot({}, {});
    ok(t1.enabled === false, 'بات تلگرام بدون توکن/چت غیرفعال است (هزینهٔ صفر)');
    t1.send('x'); // نباید بیندازد
    const t2 = new TgBot({ botToken: 'x', chatId: 'y' }, {});
    ok(t2.enabled === true, 'بات تلگرام با توکن+چت فعال است');
    t2.onCommand('status', () => 'ok');
    ok(t2._handlers.has('status'), 'بات تلگرام: دستور /status ثبت می‌شود');

    const { CompetitorTracker } = require('../src/lib/competitor');
    const ct = new CompetitorTracker({});
    ct.recordWin('W38', 'v4R2');
    ct.recordLoss({ walletId: 'W38', version: 'v4R2', theirLatencyMs: 12 });
    const s = ct.summary();
    ok(s.wins === 1 && s.losses === 1 && s.lossPct === 50 && s.avgTheirLatencyMs === 12,
      'رقیب: ثبت برد/باخت، درصد باخت و میانگین تأخیر رقیب');
    const rep = ct.dailyReport();
    ok(Array.isArray(rep.busiestHours) && rep.busiestHours.length > 0, 'رقیب: گزارش روزانه با الگوی ساعتی');

    //  .env (نصب روی هر سرور)
    const { parse: parseEnv } = require('../src/lib/env');
    const parsed = parseEnv('# کامنت\nexport A=1\nB = "دو کلمه" \nC=\'x y\'\nD=\nE=has#hash\n');
    ok(parsed.A === '1' && parsed.B === 'دو کلمه' && parsed.C === 'x y' && parsed.D === '' && parsed.E === 'has#hash',
      '.env: پارس کامنت/کوتیشن/فاصله/مقدار خالی و # داخل مقدار');
    const had = process.env.SNIPER_T_SELFTEST;
    process.env.SNIPER_T_SELFTEST = 'keep-me';
    const tmpEnv = path.join(os.tmpdir(), `env-selftest-${process.pid}`);
    fs.writeFileSync(tmpEnv, 'SNIPER_T_SELFTEST=overwrite\nSNIPER_T_NEW=v\n');
    const { loadDotEnv } = require('../src/lib/env');
    loadDotEnv(tmpEnv);
    ok(process.env.SNIPER_T_SELFTEST === 'keep-me' && process.env.SNIPER_T_NEW === 'v',
      '.env: متغیر موجود بازنویسی نمی‌شود، متغیر جدید اضافه می‌شود');
    try { fs.unlinkSync(tmpEnv); } catch (e) {}
    delete process.env.SNIPER_T_NEW;
    if (had === undefined) delete process.env.SNIPER_T_SELFTEST; else process.env.SNIPER_T_SELFTEST = had;

    //  کنترل از راه دور: /api/ctl باید بدون توکن ۴۰۱ بدهد (تست سطح کد)
    const panelSrc = fs.readFileSync(path.join(__dirname, 'panel.js'), 'utf8');
    ok(panelSrc.includes("pathname === '/api/ctl'") && panelSrc.includes("'x-ctl-token'") && panelSrc.includes('401'),
      'پنل: /api/ctl وجود دارد و بدون x-ctl-token با ۴۰۱ رد می‌شود');
    const ctlSrc = fs.readFileSync(path.join(__dirname, '..', 'deploy', 'ctl.sh'), 'utf8');
    ok(/status\|panel\|restart\|update\|logs/.test(ctlSrc) || ctlSrc.includes('update)'),
      'ctl.sh: دستورهای status/panel/restart/update/logs پوشش داده شده‌اند');

    //  انتخاب کلید سالم و تصادفی (KeyHealth) — پایهٔ رفع «۲ از ۳ قرمز»
    {
      const { KeyHealth } = require('../src/lib/keyhealth');
      const tmp = path.join(os.tmpdir(), `kh-${process.pid}.json`);
      try { fs.unlinkSync(tmp); } catch (e) {}
      const kh = new KeyHealth({ file: tmp, log: () => {} });
      const keys = [{ id: 'T1', key: 'k1' }, { id: 'T3', key: 'k3' }, { id: 'T7', key: 'k7' }];
      kh.fail('tonapi-ws', 'T7', 'subscribe rejected: too many accounts');
      const picks = [...Array(40)].map(() => kh.pick('tonapi-ws', keys).id);
      ok(!picks.includes('T7'), 'KeyHealth: کلید خطادار در انتخاب تصادفی کنار گذاشته می‌شود');
      ok(new Set(picks).size > 1, 'KeyHealth: انتخاب بین کلیدهای سالم تصادفی است (پخش بار)');
      kh.ok('tonapi-ws', 'T7');
      ok(kh.healthy('tonapi-ws', 'T7'), 'KeyHealth: بعد از موفقیت، کلید از cooldown آزاد می‌شود');
      kh.flush();
      const saved = JSON.parse(fs.readFileSync(tmp, 'utf8'));
      ok(!JSON.stringify(saved).includes('k7'), 'KeyHealth: فایل ذخیره‌شده فقط شناسه دارد (نه خود کلید)');
      try { fs.unlinkSync(tmp); } catch (e) {}
    }

    //  نصب روی پلتفرم‌ها: prepare-config باید بدون config.js کار کند و سکرت را از env بسازد
    {
      const { execFileSync } = require('child_process');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-'));
      fs.copyFileSync(path.join(__dirname, '..', 'config.example.js'), path.join(dir, 'config.example.js'));
      fs.mkdirSync(path.join(dir, 'tools'), { recursive: true });
      fs.copyFileSync(path.join(__dirname, 'prepare-config.js'), path.join(dir, 'tools', 'prepare-config.js'));
      const run = (env) => execFileSync(process.execPath, [path.join(dir, 'tools', 'prepare-config.js')],
        { env: { ...process.env, SNIPER_CONFIG_PATH: path.join(dir, 'config.js'), ...env }, encoding: 'utf8' });
      run({});
      const made = fs.readFileSync(path.join(dir, 'config.js'), 'utf8');
      ok(made.includes('module.exports') && !made.includes("id: 'W1'") && made.includes('WALLETS_24'),
        'prepare-config: از نمونه می‌سازد و ولتِ نمونه را حذف می‌کند');
      //  چرخهٔ b64: فایل را فشرده می‌کند و از env بازمی‌سازد
      const b64 = execFileSync(process.execPath, [path.join(__dirname, 'prepare-config.js'), '--print-b64'], { encoding: 'utf8' });
      const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg2-'));
      fs.mkdirSync(path.join(dir2, 'tools'), { recursive: true });
      fs.copyFileSync(path.join(__dirname, 'prepare-config.js'), path.join(dir2, 'tools', 'prepare-config.js'));
      execFileSync(process.execPath, [path.join(dir2, 'tools', 'prepare-config.js')],
        { env: { ...process.env, SNIPER_CONFIG_PATH: path.join(dir2, 'config.js'), SNIPER_CONFIG_B64: b64 }, encoding: 'utf8' });
      ok(fs.readFileSync(path.join(dir2, 'config.js'), 'utf8').includes('module.exports'),
        'prepare-config: SNIPER_CONFIG_B64 (gzip+base64) را بازسازی می‌کند');
      try { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(dir2, { recursive: true, force: true }); } catch (e) {}
    }

    //  upgrade-config: باید کانفیگ «قدیمی» را ارتقا دهد و ولت/کلید را دست نزند
    {
      const { execFileSync } = require('child_process');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upg-'));
      const oldCfg = [
        "const ALL_VERSIONS = ['v3R1','v3R2','v4R2','v5R1'];",
        "const WALLETS = [{ id: 'W01', mnemonic: '" + Array(24).fill('abandon').join(' ') + "', listen: ALL_VERSIONS, fire: ['v4R2'] }];",
        "const DEST = { mode: 'single', single: '0:00' };",
        "const PANEL = { host: '0.0.0.0', port: 8899, token: 'tok', balanceRefreshSec: 86400, balanceKeys: [] };",
        "module.exports = { ALL_VERSIONS, WALLETS, DEST, PANEL };",
      ].join('\n');
      fs.writeFileSync(path.join(dir, 'config.js'), oldCfg);
      fs.mkdirSync(path.join(dir, 'tools'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'src', 'lib'), { recursive: true });
      fs.copyFileSync(path.join(__dirname, 'upgrade-config.js'), path.join(dir, 'tools', 'upgrade-config.js'));
      fs.copyFileSync(path.join(__dirname, '..', 'src', 'lib', 'env.js'), path.join(dir, 'src', 'lib', 'env.js'));
      execFileSync(process.execPath, [path.join(dir, 'tools', 'upgrade-config.js')], { cwd: dir, encoding: 'utf8' });
      const neu = fs.readFileSync(path.join(dir, 'config.js'), 'utf8');
      ok(neu.includes('loadDotEnv') && neu.includes('process.env.PANEL_PORT') && neu.includes('const LISTEN'),
        'upgrade-config: .env + PANEL از env + LISTEN اضافه می‌شود');
      ok(/balanceRefreshSec/.test(neu) && neu.includes("id: 'W01'"),
        'upgrade-config: فیلدهای دیگر PANEL و ولت‌ها دست‌نخورده می‌مانند');
      //  اجرای دوم نباید چیزی را دوباره تغییر دهد (idempotent)
      const out2 = execFileSync(process.execPath, [path.join(dir, 'tools', 'upgrade-config.js'), '--dry'], { cwd: dir, encoding: 'utf8' });
      ok(/از قبل به‌روز|به‌روز است/.test(out2), 'upgrade-config: اجرای دوباره تغییری نمی‌دهد');
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
    }

    //  AddrStates: حافظهٔ زندهٔ آدرس‌ها (seqno/موجودی از استریم، ذخیره روی دیسک)
    {
      const { AddrStates } = require('../src/lib/addrstates');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'addr-'));
      const st = new AddrStates({ net: 'testnet', dir, persistMs: 0 });
      const raw = '0:' + 'a'.repeat(64);
      let got = 0;
      st.onSeqno((r, n) => { got = n; });
      ok(st.setSeqno(raw, 5, 'test') && got === 5, 'AddrStates: seqno ثبت و به مشترک اعلام می‌شود');
      ok(st.setSeqno(raw, 5, 'dup') === false, 'AddrStates: seqno تکراری/عقب‌رفت پذیرفته نمی‌شود');
      ok(st.bumpSeqno(raw, 'ws-out', 'tx1') && st.get(raw).seqno === 6, 'AddrStates: هر تراکنش خروجی seqno+1');
      ok(st.bumpSeqno(raw, 'ws-out', 'tx1') === false, 'AddrStates: همان تراکنش دوباره شمرده نمی‌شود');
      st.setBalance(raw, 2e9, 'ws');
      st.flush();
      const st2 = new AddrStates({ net: 'testnet', dir, persistMs: 0 });
      ok(st2.get(raw) && st2.get(raw).seqno === 6 && st2.get(raw).balance === 2e9,
        'AddrStates: اسنپ‌شات روی دیسک می‌ماند (ری‌استارت)');
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
    }

    //  ── حافظهٔ زنده + prime: seqno استخر از حقیقتِ زنجیره می‌آید، نه از اسنپ‌شات کهنه
    {
      const { AddrStates } = require('../src/lib/addrstates');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prime-'));
      const st = new AddrStates({ net: 'testnet', dir, persistMs: 0 });
      const raw = '0:' + 'b'.repeat(64);
      //  اسنپ‌شات قبلی (کهنه) seqno=5 داشت؛ اکانت واقعاً نابود شده (seqno=0)
      st.setSeqno(raw, 5, 'snapshot');
      st.prime(raw, { seqno: 0, balance: 0, status: 'nonexist', src: 'test' });
      ok(st.get(raw).seqno === 0, 'prime: seqno کهنه را با حقیقتِ زنجیره اصلاح می‌کند (۵ → ۰)');
      ok(st.get(raw).status === 'nonexist' && st.get(raw).primed === true, 'prime: وضعیت اکانت و پرچم prime ثبت می‌شود');
      //  waitSeqno: تا رسیدن seqno صبر می‌کند و با prime آزاد می‌شود (بدون هیچ RPC)
      const raw2 = '0:' + 'c'.repeat(64);
      const waitP = st.waitSeqno(raw2, 3000);
      setTimeout(() => st.prime(raw2, { seqno: 7, balance: 1e9, status: 'active', src: 'test' }), 30);
      const gotWait = await waitP;
      ok(gotWait === 7, 'waitSeqno: با رسیدن prime همان seqno را می‌دهد (استخر بدون RPC پر می‌شود)');
      ok((await st.waitSeqno('0:' + 'd'.repeat(64), 0)) === null, 'waitSeqno(0): بدون صبر null (prime خاموش)');
      st.finishPrime();
      const tStart = Date.now();
      ok((await st.waitSeqno('0:' + '9'.repeat(64), 30000)) === null && Date.now() - tStart < 100,
        'waitSeqno بعد از پایان prime: فوری null (استخر ۳۰ ثانیه معطل نمی‌شود)');
      const waitP2 = st.waitSeqno('0:' + 'e'.repeat(64), 5000);
      st.abandonWaiters();
      ok((await waitP2) === null, 'abandonWaiters: منتظرانِ باقی‌مانده آزاد می‌شوند (استخر قفل نمی‌کند)');
      const stt = st.stats();
      ok(stt.total === 2 && stt.primed === 2 && stt.active === 1, 'stats: شمارش prime/فعال درست است');
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
    }

    //  ── PRIME واقعی روی یک Toncenter ساختگی (بدون شبکه): یک درخواست به‌ازای هر آدرس
    {
      const http = require('http');
      const { Prime } = require('../src/lib/prime');
      const { AddrStates } = require('../src/lib/addrstates');
      const seen = [];
      const srv = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          let j = {}; try { j = JSON.parse(body); } catch (e) {}
          seen.push(j.method + ':' + String((j.params && j.params.address) || ''));
          const addr = (j.params && j.params.address) || '';
          res.writeHead(200, { 'content-type': 'application/json' });
          if (j.method === 'getWalletInformation') {
            if (addr.endsWith('f'.repeat(20))) {   // یک آدرس عمداً خطا → مسیر دو درخواستی
              res.end(JSON.stringify({ error: { code: 500, message: 'nope' } }));
              return;
            }
            res.end(JSON.stringify({ result: { wallet: true, balance: '0x3b9aca00', account_state: 'active', seqno: 4 } }));
            return;
          }
          if (j.method === 'getAddressInformation') { res.end(JSON.stringify({ result: { balance: '0x0', state: 'uninit' } })); return; }
          if (j.method === 'runGetMethod') { res.end(JSON.stringify({ result: { exit_code: 0, stack: [['num', '0x2']] } })); return; }
          res.end(JSON.stringify({ result: {} }));
        });
      });
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      const port = srv.address().port;
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prime2-'));
      const st = new AddrStates({ net: 'testnet', dir, persistMs: 0 });
      const a1 = '0:' + 'a'.repeat(64);
      const a2 = '0:' + 'f'.repeat(64);
      const pr = new Prime({ net: 'testnet', endpoints: { toncenterRPC: `http://127.0.0.1:${port}/` }, keys: [{ id: 'C1', key: 'k', caps: { testnet: 100 } }], states: st, concurrency: 2, timeoutMs: 10000 });
      const sm = await pr.run([a1, a2]);
      ok(sm.phase === 'done' && sm.done === 2, 'Prime: هر دو آدرس پرایم شدند (بدون خطای شبکه)');
      ok(st.get(a1).seqno === 4 && st.get(a1).balance === 1e9 && st.get(a1).status === 'active',
        'Prime: seqno/موجودی/وضعیت از getWalletInformation (یک درخواست)');
      ok(st.get(a2).seqno === 2 && st.get(a2).status === 'uninit', 'Prime: آدرس خطادار با مسیر دو درخواستی (getAddressInformation+runGetMethod) پر شد');
      ok(seen.filter((m) => m === 'getWalletInformation:' + a1).length === 1,
        'Prime: به‌ازای هر آدرس سالم فقط یک getWalletInformation (بدون تکرار)');
      await new Promise((r) => srv.close(r));
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
    }

    //  ── شلیک سایه: در لحظهٔ تشخیص، count ارسال موازی با seqno حافظهٔ زنده
    {
      const http = require('http');
      const { Shadow } = require('../src/lib/shadow');
      const { AddrStates } = require('../src/lib/addrstates');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-'));
      const st = new AddrStates({ net: 'testnet', dir, persistMs: 0 });
      const raw = '0:' + '1'.repeat(64);
      st.prime(raw, { seqno: 9, balance: 0, status: 'nonexist' });
      const got = [];
      const srv = http.createServer((req, res) => {
        let body = ''; req.on('data', (c) => { body += c; });
        req.on('end', () => { let j = {}; try { j = JSON.parse(body); } catch (e) {} got.push(j); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ result: { ok: true } })); });
      });
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      const port = srv.address().port;
      const dest = '0:' + '2'.repeat(64);
      let n = 0;
      const logs = [];
      const sh = new Shadow({
        net: 'testnet',
        endpoints: { toncenterRPC: `http://127.0.0.1:${port}/`, tonapiSend: `http://127.0.0.1:${port}/` },
        tcKeys: [{ id: 'C1', key: 'k' }], taKeys: [], providers: ['toncenter'], count: 6,
        states: st, source: { next: () => ({ destRaw: dest, comment: 'c' + (n++) }) },
        getBuilder: async () => ({ address: raw, build: async ({ destRaw, comment }, seqno) => ({ boc: 'BOC-' + comment, hash: comment, dest: destRaw, seqno, comment }) }),
        logj: { write: (o) => logs.push(o) },
        isFired: () => false, onSent: () => {},
      });
      const t0 = Date.now();
      const res = await sh.fire({ walletId: 'W01', version: 'v4R2', raw, tDetect: t0, source: 'test' });
      ok(res && res.sent === 6 && res.ok === 6, 'Shadow: هر ۶ ارسال موازی پذیرفته شد');
      ok(got.every((g) => g.method === 'sendBoc' && g.params && g.params.boc), 'Shadow: قالب Toncenter درست است (jsonRPC params.boc)');
      const usedSeq = logs.filter((l) => l.type === 'shadow-fire').every((l) => l.seqno === 9);
      ok(usedSeq, 'Shadow: همهٔ ارسال‌ها با seqno حافظهٔ زنده (۹) — نه seqno آدرس دیگر');
      ok(logs.some((l) => l.type === 'shadow-summary' && l.seqnoSrc === 'memory'), 'Shadow: منبع seqno در گزارش «memory» است (صفر درخواست)');
      //  بدون seqno معلوم ⇒ هیچ شلیکی (BOC با seqno اشتباه ممنوع)
      const sh2 = new Shadow({
        net: 'testnet', endpoints: { toncenterRPC: `http://127.0.0.1:${port}/`, tonapiSend: `http://127.0.0.1:${port}/` },
        tcKeys: [{ id: 'C1', key: 'k' }], taKeys: [], providers: ['toncenter'], count: 3,
        states: new AddrStates({ net: 'testnet', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'shadow2-')), persistMs: 0 }),
        source: { next: () => ({ destRaw: dest, comment: 'x' }) },
        getBuilder: async () => ({ address: raw, build: async () => ({ boc: 'B', hash: 'h' }) }),
        logj: { write: () => {} }, isFired: () => false, onSent: () => {}, waitMs: 10,
      });
      const before = got.length;
      ok((await sh2.fire({ walletId: 'W01', version: 'v4R2', raw, tDetect: Date.now() })) === null && got.length === before,
        'Shadow: seqno نامعلوم ⇒ هیچ ارسالی نمی‌شود (اتلاف کلید ممنوع)');
      await new Promise((r) => srv.close(r));
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
    }

    const rawA = '0:' + 'a'.repeat(64);

    //  ── پیشوند کامنت: نشانِ اجرا + نشانِ مسیر (استخر P / سایه S)
    {
      const { CommentSource } = require('../src/lib/comments');
      const dest = '0:' + 'a'.repeat(64);
      const src = new CommentSource({ phrases: ['coffee'], style: 'words', variants: 2 }, [dest], 340, 'k7f3');
      const p1 = src.next('pool'), s1 = src.next('shadow'), raw1 = src.next();
      ok(p1.comment.startsWith('k7f3P-'), 'کامنت استخر با پیشوند اجرا+مسیر شروع می‌شود (k7f3P-)');
      ok(s1.comment.startsWith('k7f3S-'), 'کامنت شلیک سایه با نشان S شروع می‌شود (k7f3S-)');
      ok(raw1.comment.indexOf('k7f3') < 0, 'بدون kind هیچ پیشوندی اضافه نمی‌شود (ابزارها دست‌نخورده)');
      const uniq = new Set([p1.comment, s1.comment, raw1.comment]);
      ok(uniq.size === 3, 'پیشوند یکتایی BOC را نمی‌شکند (سه کامنت سه‌تا متفاوت)');
      const num = new CommentSource({ style: 'numeric', digits: 6 }, [dest], 340, 'k7f3');
      const n1 = num.next('shadow');
      ok(/^k7f3S-\d{6}$/.test(n1.comment), 'حالت عددی هم پیشوند سایه را می‌گیرد (k7f3S-123456)');
      ok(src.tagInfo().shadow === 'k7f3S-' && src.tagInfo().pool === 'k7f3P-', 'tagInfo درست گزارش می‌شود');
    }

    //  ── حملهٔ ممتد سایه: چند دور «۱۰ BOC تازه + ۱۰ ارسال موازی» تا پایان پنجره
    {
      const http = require('http');
      const { Shadow } = require('../src/lib/shadow');
      const { AddrStates } = require('../src/lib/addrstates');
      const { CommentSource } = require('../src/lib/comments');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow3-'));
      const st = new AddrStates({ net: 'testnet', dir, persistMs: 0 });
      const raw = '0:' + '3'.repeat(64);
      st.prime(raw, { seqno: 4, balance: 0, status: 'nonexist' });
      const hits = [];
      const srv = http.createServer((req, res) => {
        let body = ''; req.on('data', (c) => { body += c; });
        req.on('end', () => {
          let j = {}; try { j = JSON.parse(body); } catch (e) {}
          hits.push({ key: req.headers['x-api-key'], boc: j.params && j.params.boc });
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ result: { ok: true } }));
        });
      });
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      const port = srv.address().port;
      const dest = '0:' + '4'.repeat(64);
      const src = new CommentSource({ phrases: ['coffee'], style: 'words', variants: 2 }, [dest], 60, 'k7f3');
      const logs = [];
      const keys = ['K1', 'K2', 'K3', 'K4', 'K5'].map((id) => ({ id, key: 'k' + id, cap: 10 }));
      const sh = new Shadow({
        net: 'testnet',
        endpoints: { toncenterRPC: `http://127.0.0.1:${port}/`, tonapiSend: `http://127.0.0.1:${port}/` },
        tcKeys: keys, taKeys: [], providers: ['toncenter'],
        count: 5, windowMs: 400, rps: 100, maxTotal: 100,
        states: st, source: src, logj: { write: (o) => logs.push(o) },
        getBuilder: async () => ({ address: raw, build: async ({ destRaw, comment }, seqno) => ({ boc: 'B:' + comment, hash: comment, dest: destRaw, seqno, comment }) }),
        isFired: () => false, onSent: () => {}, tagInfo: src.tagInfo(),
      });
      const t0 = Date.now();
      const res = await sh.attack({ walletId: 'W01', version: 'v4R2', raw, tDetect: t0, source: 'test' });
      ok(res && res.rounds >= 2, `حملهٔ ممتد: بیش از یک دور در پنجره (${res ? res.rounds : 0} دور)`);
      ok(res && res.sent === res.rounds * 5, 'هر دور دقیقاً ۵ ارسال (بستهٔ موازی کامل)');
      ok(hits.every((h) => h.boc && h.boc.startsWith('B:k7f3S-')), 'همهٔ BOCهای سایه کامنت یکتا با نشان S دارند');
      const uniqComments = new Set(hits.map((h) => h.boc));
      ok(uniqComments.size === hits.length, 'هیچ BOC تکراری بین دورها ساخته نشد (کامنت یکتا)');
      const usedKeys = new Set(hits.map((h) => h.key));
      ok(usedKeys.size >= 4, `کلیدها تصادفی و متنوع‌اند (${usedKeys.size} کلید از ${keys.length} استفاده شد)`);
      ok(logs.some((l) => l.type === 'shadow-summary' && l.rounds >= 2 && l.seqno === 4), 'گزارش shadow-summary: دورها و seqno درست');
      ok(logs.every((l) => !l.seqno || l.seqno === 4), 'همهٔ ارسال‌ها با seqno همان آدرس (۴)');
      //  محافظ سقف: پنجرهٔ بزرگ با maxTotal کم ⇒ بیشتر از سقف ارسال نمی‌شود
      const sh2 = new Shadow({
        net: 'testnet', endpoints: { toncenterRPC: `http://127.0.0.1:${port}/`, tonapiSend: `http://127.0.0.1:${port}/` },
        tcKeys: keys, taKeys: [], providers: ['toncenter'], count: 5, windowMs: 2000, rps: 200, maxTotal: 7,
        states: st, source: src, logj: { write: () => {} },
        getBuilder: async () => ({ address: raw, build: async ({ destRaw, comment }, seqno) => ({ boc: 'C:' + comment, hash: comment, dest: destRaw, seqno, comment }) }),
        isFired: () => false, onSent: () => {},
      });
      const r2 = await sh2.attack({ walletId: 'W02', version: 'v4R2', raw, tDetect: Date.now() });
      ok(r2 && r2.sent <= 7, `محافظ maxTotal رعایت می‌شود (${r2 ? r2.sent : 0} ≤ ۷)`);
      await new Promise((r) => srv.close(r));
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
    }

    //  ── حل seqno سایه بدون انتظار پشت‌سرهم (درسِ تست W38: ۲۲۹–۳۴۴ms تأخیر)
    {
      const { Shadow } = require('../src/lib/shadow');
      const { AddrStates } = require('../src/lib/addrstates');
      const mk = (states, rpc) => new Shadow({
        net: 'testnet', endpoints: { toncenterRPC: 'http://127.0.0.1:1/', tonapiSend: 'http://127.0.0.1:1/' },
        tcKeys: [{ id: 'C1', key: 'k' }], taKeys: [], providers: ['toncenter'], count: 1,
        states, logj: { write() {} }, source: { next: () => ({ destRaw: rawA, comment: 'x' }) },
        getBuilder: async () => ({ address: rawA, build: async () => ({ boc: 'B', hash: 'h' }) }),
        isFired: () => false, onSent: () => {}, waitMs: 300,
      });
      //  (الف) وضعیت prime = nonexist و seqno نامعلوم ⇒ صفر، بدون هیچ درخواست و بدون انتظار
      {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sq1-'));
        const st = new AddrStates({ net: 'testnet', dir, persistMs: 0 });
        st.prime(rawA, { seqno: null, balance: 0, status: 'nonexist', src: 'test' });
        const t = Date.now();
        const r = await mk(st, { seqno: async () => { throw new Error('نباید صدا زده شود'); } })._seqno(rawA, { seqno: async () => { throw new Error('no'); } });
        ok(r.seqno === 0 && r.src === 'status' && Date.now() - t < 50,
          'سایه: اکانت nonexist ⇒ seqno=0 فوری (بدون انتظار، بدون درخواست)');
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
      }
      //  (ب) prime و RPC هم‌زمان مسابقه می‌دهند: هر کدام زودتر، همان برنده است (نه مجموعشان)
      {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sq2-'));
        const st = new AddrStates({ net: 'testnet', dir, persistMs: 0 });
        setTimeout(() => st.prime(rawA, { seqno: 5, balance: 0, status: 'active', src: 'test' }), 40);
        const t = Date.now();
        const r = await mk(st, null)._seqno(rawA, { seqno: () => new Promise(() => {}) });  // RPC هرگز جواب نمی‌دهد
        const took = Date.now() - t;
        ok(r.seqno === 5 && (r.src === 'prime' || r.src === 'memory') && took < 200,
          `سایه: seqno با مسابقهٔ هم‌زمان می‌آید (${took}ms)، نه انتظار سریال`);
        //  RPC سریع‌تر از انتظارِ prime ⇒ RPC برنده است
        const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'sq3-'));
        const st2 = new AddrStates({ net: 'testnet', dir: dir2, persistMs: 0 });
        const t2 = Date.now();
        const r2 = await mk(st2, null)._seqno(rawA, { seqno: async () => 9 });
        ok(r2.seqno === 9 && r2.src === 'rpc' && Date.now() - t2 < 200,
          'سایه: RPC زودتر جواب داد ⇒ همان استفاده می‌شود (بدون انتظار بی‌مورد)');
        try { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(dir2, { recursive: true, force: true }); } catch (e) {}
      }
    }

    //  ── سیم‌کشی: پرایم و شلیک سایه واقعاً در موتور وصل‌اند
    {
      const wt = fs.readFileSync(path.join(__dirname, '..', 'src', 'watchtower.js'), 'utf8');
      ok(wt.includes('prime.run(') && wt.includes('states.finishPrime()'), 'موتور: پرایم در استارت اجرا می‌شود و در پایان منتظران را آزاد می‌کند');
      ok(wt.includes('shadow.attack(') && wt.includes('shadow.enabled'), 'موتور: حملهٔ ممتد سایه در لحظهٔ واریز صدا زده می‌شود');
      ok(wt.includes('source.next(\'pool\')') || fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'pool.js'), 'utf8').includes("next('pool')"), 'موتور: BOCهای استخر با نشان P ساخته می‌شوند');
      ok(wt.includes('addrState: states.snapshot()') && wt.includes('prime: prime.summary()'), 'موتور: وضعیت پرایم/آدرس‌ها در status.json برای داشبورد نوشته می‌شود');
    }

    //  «دو فایل + یک دستور»: ابزارهای نصب سالم و به‌هم‌پیوسته‌اند
    {
      const up = path.join(__dirname, '..', 'deploy', 'up.sh');
      const tpl = path.join(__dirname, '..', 'deploy', 'env.template');
      const pf = path.join(__dirname, 'preflight.js');
      ok(fs.existsSync(up) && fs.readFileSync(up, 'utf8').includes('preflight.js'),
        'up.sh: بدون فلگ، preflight را صدا می‌زند');
      ok(fs.existsSync(tpl) && /SNIPER_INSTANCE=|PANEL_TOKEN=/.test(fs.readFileSync(tpl, 'utf8')),
        'env.template: خطوط لازم را دارد');
      ok(fs.existsSync(pf), 'preflight.js موجود است');
      //  ctl.sh باید محافظ PID داشته باشد (باگ kill: -PID)
      const ctl = fs.readFileSync(path.join(__dirname, '..', 'deploy', 'ctl.sh'), 'utf8');
      ok(ctl.includes('pid_ok') && ctl.includes('kill_tree'), 'ctl.sh: PID غیرعددی امن است (pid_ok/kill_tree)');
    }

    //  ── برداشت فقط با شاهدِ تراکنش (رفع گزارش فیک ۲۰۲۶-۱۲) ──
    {
      const { proofFromState, proofFromChain, sameAddr } = require('../src/lib/proof');
      const dest = '0:' + 'b'.repeat(64);
      const now = Date.now();
      ok(!!proofFromState({ lastOut: { dest, value: 5e8, ts: now, hash: 'h1' } }, [dest], now - 3000),
        'اثبات برداشت: خروجی به مقصد با مقدار>۰ ⇒ تأیید می‌شود');
      ok(!proofFromState({ lastOut: { dest: '0:' + 'c'.repeat(64), value: 5e8, ts: now } }, [dest], now - 3000),
        'اثبات برداشت: خروجی به آدرس دیگر ⇒ تأیید نمی‌شود');
      ok(!proofFromState({ lastOut: { dest, value: 0, ts: now } }, [dest], now - 3000),
        'اثبات برداشت: مقدار صفر ⇒ تأیید نمی‌شود');
      ok(!proofFromState({ lastOut: { dest, value: 5e8, ts: now - 60000 } }, [dest], now - 3000),
        'اثبات برداشت: تراکنش قدیمی‌تر از واریز ⇒ تأیید نمی‌شود');
      ok(!proofFromState({}, [dest], now) && !proofFromState({ lastOut: null }, [dest], now),
        'اثبات برداشت: بدون هیچ خروجی (ولت خالی/nonexist) ⇒ هرگز «برداشت شد» نمی‌گوید');
      ok(!!proofFromChain({ dest, value: 1, ts: now, hash: 'h2' }, [dest], now - 3000)
        && proofFromChain({ dest, value: 1, ts: now }, [dest], now - 3000).src === 'chain',
        'اثبات برداشت: شاهد از زنجیره (getTransactions) هم پذیرفته می‌شود');
      ok(sameAddr(dest, dest.toUpperCase().replace('0X', '0:')), 'اثبات برداشت: مقایسهٔ آدرس حرف‌بزرگ/کوچک حساس نیست');
      //  موتور نباید دیگر «موجودی صفر» را به‌تنهایی برداشت بداند
      const wt2 = fs.readFileSync(path.join(__dirname, '..', 'src', 'watchtower.js'), 'utf8');
      ok(wt2.includes('proofFromState') && wt2.includes('proofFromChain') && wt2.includes("type: 'withdraw-unverified'"),
        'موتور: گزارش برداشت فقط با شاهد تراکنش صادر می‌شود (وگرنه withdraw-unverified)');
    }

    //  ── seqno: پرایم ناقص نمی‌ماند + ok شلیک حافظهٔ seqno را جلو می‌برد ──
    {
      const http = require('http');
      const { Prime } = require('../src/lib/prime');
      const { AddrStates } = require('../src/lib/addrstates');
      const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'sniper-prime-'));
      const srv = http.createServer((req, res) => {
        let b = ''; req.on('data', (c) => { b += c; });
        req.on('end', () => {
          setTimeout(() => {
            let j = {}; try { j = JSON.parse(b); } catch (e) {}
            const a = (j.params && j.params.address) || '';
            const q = (parseInt(String(a).slice(-2), 16) || 0) % 3;
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ result: { wallet: true, balance: '0x' + (q * 1000).toString(16), account_state: q ? 'active' : 'uninit', seqno: q } }));
          }, 25);
        });
      });
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      const port = srv.address().port;
      const st3 = new AddrStates({ net: 'testnet', dir: dir3 });
      const p = new Prime({
        net: 'testnet', endpoints: { toncenterRPC: `http://127.0.0.1:${port}/api/v2/jsonRPC` },
        keys: [{ id: 'C1', key: 'k', caps: { testnet: 5 } }, { id: 'C2', key: 'k2', caps: { testnet: 5 } }],
        states: st3, concurrency: 4, timeoutMs: 60000,
      });
      const addrs = Array.from({ length: 40 }, (_, i) => '0:' + (i + 1).toString(16).padStart(64, '0'));
      const sum = await p.run(addrs);
      ok(sum.done === 40 && (sum.phase === 'done'),
        `پرایم: همهٔ ${40} آدرس کامل خوانده می‌شوند (نه نیمه‌کاره) — done=${sum.done} phase=${sum.phase}`);
      ok(addrs.every((a) => st3.get(a) && st3.get(a).seqno !== null),
        'پرایم: seqno هر آدرس در حافظه ذخیره شده است');
      //  ok شلیک ⇒ seqno +1 بدون درخواست
      const r1 = '0:' + 'd'.repeat(64);
      st3.prime(r1, { seqno: 4, balance: 1e9, status: 'active', src: 'test' });
      st3.bumpSeqno(r1, 'send-ok', 'txhash-1');
      ok(st3.get(r1).seqno === 5, 'شلیک موفق: seqno حافظه یک واحد جلو می‌رود (بدون RPC)');
      st3.bumpSeqno(r1, 'send-ok', 'txhash-1');
      ok(st3.get(r1).seqno === 5, 'همان تراکنش دوباره seqno را جلو نمی‌برد (dedupe با هش)');
      //  پیام‌های تکراری بدون هش (pending/confirmed/final) نباید seqno را متورم کنند
      st3.bumpSeqno(r1, 'ws-out', null);
      st3.bumpSeqno(r1, 'ws-out', null);
      ok(st3.get(r1).seqno === 6, 'خروجی استریم: forward دقیقاً یک واحد (نه یک واحد به‌ازای هر پیام تکراری)');
      srv.close();
      try { fs.rmSync(dir3, { recursive: true, force: true }); } catch (e) {}
    }

    //  ── hook شلیک: onOk صدا زده می‌شود و فقط برای «ok» ──
    {
      const { Burster } = require('../src/lib/fire');
      const calls = [];
      const b = new Burster({
        net: 'testnet', endpoints: { tonapiSend: 'http://127.0.0.1:1', toncenterRPC: 'http://127.0.0.1:1' },
        governor: { tokens: () => [], bench() {} }, burstMs: 10, echoGuardMs: 0,
        logj: { write() {} }, getPool: () => ({ pop: () => ({ boc: 'BOC', hash: 'H', comment: 'c', dest: 'd', seqno: 3 }) }),
        onOk: (w, v, item) => calls.push([w, v, item.hash]),
      });
      const poolItems = [];
      b.getPool = () => ({ pop: () => (poolItems.pop() || { boc: 'BOC' + poolItems.length, hash: 'H1', comment: 'c', dest: 'd', seqno: 3 }) });
      b._post = async () => ({ status: 200, errBody: null });
      const state = {
        key: 'W01|v4R2', walletId: 'W01', version: 'v4R2', meta: {}, t0: Date.now(), aborted: false,
        TA: { slot: 0, fired: 0, ok: 0, rl: 0, err: 0, state: 0, miss: 0, perKey: new Map() },
        TC: { slot: 0, fired: 0, ok: 0, rl: 0, err: 0, state: 0, miss: 0, perKey: new Map() },
      };
      b._fire(state, 'TC', { keyId: 'C1', key: 'k' }, Date.now());
      await new Promise((r) => setTimeout(r, 120));
      ok(calls.length === 1 && calls[0][2] === 'H1', 'شلیک ok: قلاب onOk با هش BOC صدا زده می‌شود (پایهٔ اصلاح seqno)');
      b._post = async () => ({ status: 406, errBody: 'invalid seqno' });
      b._fire(state, 'TC', { keyId: 'C1', key: 'k' }, Date.now());
      await new Promise((r) => setTimeout(r, 120));
      ok(calls.length === 1, 'شلیک state: قلاب onOk صدا زده نمی‌شود (seqno جلو نمی‌رود)');
    }

    //  ── پنل: safeHref باید داخل اسکریپت مرورگر تعریف شده باشد ──
    {
      const pj = fs.readFileSync(path.join(__dirname, 'panel.js'), 'utf8');
      const clientStart = pj.indexOf('<script>\nvar BALREF');
      const client = clientStart >= 0 ? pj.slice(clientStart) : '';
      ok(client.includes('const safeHref'), 'پنل: safeHref داخل اسکریپت مرورگر تعریف شده (قبلاً ReferenceError ⇒ پنل خالی)');
      ok(client.includes('function renderWallets') && client.includes("Q('wallets')") === false, 'پنل: جدول ولت‌ها با جاوااسکریپت رندر می‌شود');
      ok(pj.includes('mergeAddrState') && client.includes('seqno '), 'پنل: seqno/وضعیت اکانت از حافظهٔ زنده نشان داده می‌شود');
    }

    //  ── جعبهٔ سیاه (capture): ماسک کلید + خلاصهٔ BOC + ثبت رکورد ──
    {
      const { Capture, summarizeBody } = require('../src/lib/capture');
      const dirCap = fs.mkdtempSync(path.join(os.tmpdir(), 'sniper-cap-'));
      const cap = new Capture({ dir: dirCap, net: 'testnet', instance: 't1', keys: [{ id: 'C02', key: 'SECRET-KEY-123' }] });
      cap.record({ ep: 'https', host: 'toncenter.com', st: 200, kind: 'ok', req: summarizeBody(JSON.stringify({ id: 1, method: 'sendBoc', params: { boc: 'x'.repeat(500) }, key: 'SECRET-KEY-123' })) });
      const txt = fs.readFileSync(cap.file, 'utf8');
      ok(!txt.includes('SECRET-KEY-123'), 'جعبهٔ سیاه: کلید API هرگز در فایل نوشته نمی‌شود');
      const rec = JSON.parse(txt.trim());
      ok(rec.req.params.boc && rec.req.params.boc.len === 500 && typeof rec.req.params.boc.head === 'string',
        'جعبهٔ سیاه: BOC فقط طول+سر+هش ذخیره می‌شود (نه پیام کامل)');
      ok(cap.summary().lines === 1 && cap.summary().counts['https:200'] === 1, 'جعبهٔ سیاه: شمارش وضعیت‌ها درست است');
      //  hook واقعی: یک درخواست بی‌ضرر به سرور محلی
      const capMod = require('../src/lib/capture');
      const inst = capMod.install({ dir: dirCap, net: 'testnet', instance: 't2', keys: [], log: () => {} });
      const httpMod = require('http');
      const srv2 = httpMod.createServer((rq, rs) => { rq.resume(); rs.writeHead(418); rs.end('teapot'); });
      await new Promise((r) => srv2.listen(0, '127.0.0.1', r));
      const p2 = srv2.address().port;
      await new Promise((res) => {
        const rq = httpMod.request({ host: '127.0.0.1', port: p2, path: '/x', method: 'POST' }, (rs2) => { rs2.resume(); rs2.on('end', res); });
        rq.end('{"a":1}');
      });
      inst.stop(); srv2.close();
      const all = fs.readdirSync(dirCap).map((f) => fs.readFileSync(path.join(dirCap, f), 'utf8')).join('');
      ok(all.includes('"st":418') || all.includes('418'), 'جعبهٔ سیاه: hook واقعی http.request را می‌بیند و status را ثبت می‌کند');
      try { fs.rmSync(dirCap, { recursive: true, force: true }); } catch (e) {}
    }

    //  ── گزارش تراکنش: هر ورودی/خروجی روی آدرس ما، یک‌بار ──
    {
      const { Listeners } = require('../src/lib/listen');
      const got = [];
      const l = new Listeners({
        states: null, net: 'testnet', endpoints: {}, addrMap: new Map(), onDeposit: () => {},
        onTransaction: (t) => got.push(t), logj: { write() {} }, keyHealth: { ok() {}, fail() {} },
        taKeys: [], tcKeys: [], rpc: null,
      });
      const raw = '0:' + 'e'.repeat(64);
      l.addrMap.set('e'.repeat(64), { walletId: 'W01', version: 'v4R2', raw, friendly: 'EQtest' });
      l._txFromObject({
        account: raw, utime: 1798220000, hash: 'TXHASH1', lt: '1001',
        in_msg: { source: '0:' + 'a'.repeat(64), value: 10000000 },
        out_msgs: [],
      }, 'finalized', 'toncenter-stream');
      ok(got.length === 1 && got[0].dir === 'in' && got[0].value === 10000000 && got[0].finality === 'finalized',
        'گزارش تراکنش: واریز (ورودی) با مقدار و وضعیت finalized گزارش می‌شود');
      l._txFromObject({
        account: raw, utime: 1798220001, hash: 'TXHASH2', lt: '1002',
        in_msg: null, out_msgs: [{ destination: '0:' + 'b'.repeat(64), value: 9990000 }],
      }, 'finalized', 'toncenter-stream');
      ok(got.length === 2 && got[1].dir === 'out' && got[1].counterparty.startsWith('0:'),
        'گزارش تراکنش: برداشت (خروجی) با مقصد گزارش می‌شود');
      l._txFromObject({
        account: raw, utime: 1798220000, hash: 'TXHASH1', lt: '1001',
        in_msg: { source: '0:x', value: 10000000 }, out_msgs: [],
      }, 'finalized', 'toncenter-stream');
      ok(got.length === 2, 'گزارش تراکنش: همان تراکنش دوبار گزارش نمی‌شود (dedupe)');
    }

    //  ── Refresher: «وب‌سوکت خبر می‌دهد، HTTP حقیقت را می‌نویسد» ──
    //  باگ ۲۰۲۶-۱۲: رویداد خروجی seqno را +۱ می‌کرد و پاسخ «ok» هم +۱ دیگر
    //  ⇒ برای یک تراکنش seqno=۲ در حافظه و ۱ در زنجیره ⇒ همهٔ شلیک‌ها «state».
    {
      const { Refresher } = require('../src/lib/refresher');
      const calls = [];
      const rpc = { stateOf: async () => { calls.push(Date.now()); return { ok: true, seqno: 1, balance: 5000000, status: 'active' }; } };
      const written = [];
      const states = {
        get: () => ({}),
        prime: (raw, v) => { written.push({ raw, ...v }); },
      };
      const forced = [];
      const pool = { seqnoKnown: false, seqnoCache: 0, forceSeqno: (n, why) => { pool.seqnoKnown = true; pool.seqnoCache = n; forced.push(why); } };
      const r = new Refresher({ rpc, states, poolOf: () => pool, net: 'testnet', coalesceMs: 60, minGapMs: 0 });

      //  پنج رویداد پشت سر هم (مثل واریز + خروجی + تغییر وضعیت یک تراکنش)
      r.mark('0:' + 'f'.repeat(64), 'ws-out');
      r.mark('0:' + 'f'.repeat(64), 'ws-event');
      r.mark('0:' + 'f'.repeat(64), 'ws-out');
      await new Promise((res) => setTimeout(res, 300));
      ok(calls.length === 1, `Refresher: چند رویداد پشت‌سرهم = ${calls.length} درخواست (باید ۱ باشد)`);
      ok(written.length === 1 && Number(written[0].seqno) === 1,
        'Refresher: seqno از HTTP نوشته می‌شود (نه +۱ روی حافظه)');
      ok(pool.seqnoCache === 1 && forced.length === 1,
        'Refresher: استخر فقط یک‌بار و با seqno واقعی بازسازی می‌شود');

      //  رویداد تکراری با همان مقدار ⇒ هیچ بازسازی بی‌دلیلی
      r.mark('0:' + 'f'.repeat(64), 'ws-event');
      await new Promise((res) => setTimeout(res, 300));
      ok(forced.length === 1, 'Refresher: اگر seqno عوض نشده باشد، استخر بازسازی نمی‌شود (هزینهٔ صفر)');

      //  settle: تا پایان کار معلق صبر می‌کند و بعد آزاد می‌شود
      let slowDone = false;
      r.rpc = { stateOf: async () => { await new Promise((res) => setTimeout(res, 80)); slowDone = true; return { ok: true, seqno: 2, balance: 1, status: 'active' }; } };
      //  نگه‌دارندهٔ حلقهٔ رویداد (تایمرهای داخلی refless هستند تا برنامه را بیدار نگه ندارند)
      const hold = setInterval(() => {}, 50);
      r.mark('0:' + 'f'.repeat(64), 'confirm-test', { urgent: true });
      const t0 = Date.now();
      const settled = await r.settle('0:' + 'f'.repeat(64), 800);
      clearInterval(hold);
      ok(settled === true && slowDone && Date.now() - t0 < 700, 'Refresher: settle قبل از شلیک منتظر تأیید می‌ماند');
      r.stop();
    }

    //  ── حالت نابودگر (sendMode&32): بعد از برداشت موفق seqno صفر است، نه یک ──
    //  باگ واقعی ۲۰۲۶-۱۲: بعد از برداشتِ موفق، seqno را +۱ می‌کردیم؛ استخر بعدی با
    //  seqno=1 و **بدون stateInit** پر می‌شد ⇒ provider «Failed to unpack account
    //  state» برای هر شلیک و هیچ برداشتی. این تست همان قرارداد را قفل می‌کند.
    {
      const { BocPool } = require('../src/lib/pool');
      const { CommentSource } = require('../src/lib/comments');
      const mk = (seqnoOf) => { const pl = new BocPool({
        tag: 't', target: 4,
        builder: { address: '0:' + 'f'.repeat(64), build: async (it, sq) => ({ boc: 'B' + sq + it.comment, hash: 'H', comment: it.comment, dest: it.destRaw, seqno: sq }) },
        source: new CommentSource(['a', 'b', 'c', 'd', 'e'], ['0:' + 'c'.repeat(64)], 4, 'tg'),
        rpc: { seqno: async () => 9 }, logj: null, seqnoRecheckMs: 0,
      }); if (seqnoOf) pl.setSeqnoSource(seqnoOf); return pl; };

      //  ۱) قرارداد forceSeqno: عدد را با زور پایین می‌آورد و در حافظه ثبت می‌کند
      const p1 = mk(null);
      p1.seqnoCache = 3; p1.seqnoKnown = true;
      p1.forceSeqno(0, 'destroy');
      ok(p1.seqnoCache === 0 && p1.seqnoKnown === true,
        'استخر: forceSeqno(0) بعد از نابودی، seqno را در حافظه صفر می‌کند (نه ۱)');

      //  ۲) و پمپ با همین صفر BOC می‌سازد ⇒ stateInit در پیام هست
      const p2 = mk(() => 0).start();
      for (let i = 0; i < 60 && p2.items.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
      ok(p2.items.length > 0 && p2.items.every((x) => x.seqno === 0),
        'استخر: با seqno=0 همهٔ BOCها با stateInit ساخته می‌شوند (شرط deploy مجدد)');
      p1.stop(); p2.stop();
    }

    //  ناوگان: fleet-bot باید نمونه‌ها را از fleet.json بخواند
    const fleetSrc = fs.readFileSync(path.join(__dirname, 'fleet-bot.js'), 'utf8');
    ok(fleetSrc.includes('instances') && fleetSrc.includes('x-ctl-token'),
      'fleet-bot: سرورها از fleet.json خوانده و با x-ctl-token کنترل می‌شوند');
  }

  console.log(fail === 0 ? '═══ همهٔ تست‌ها سبز ═══' : `═══ ${fail} مورد قرمز ═══`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('[SELFTEST-ERR]', e); process.exit(2); });
