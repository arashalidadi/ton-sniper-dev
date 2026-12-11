/**
 * ════════════════════════════════════════════════════════════════════════════════
 *  config.js — تنها جای تغییر تنظیمات برنامهٔ «تک‌تیرانداز» (ton-sniper)
 *  ─ همهٔ کلیدها، سیدها، سقف‌ها، انفجار، مقصدها، پایداری — فقط همین فایل.
 *  ─ در هیچ فایل دیگری از برنامه هیچ کلید یا عدد قابل‌تغییری هاردکد نشده است.
 *  ─ این فایل (config.js) در .gitignore است و هرگز به گیت نمی‌رود؛
 *    نسخهٔ بدون‌مقدارِ آن config.example.js است که در گیت می‌ماند.
 *
 *  ░ راهنمای تغییر ░
 *    • افزودن ولت ۲۴ کلمه‌ای  → یک خط به WALLETS_24
 *    • افزودن ولت ۱۲ کلمه‌ای  → یک خط به WALLETS_12
 *    • قفل بودن v5 یک ولت     → در همان ولت، 'v5R1' را از fire بردارید
 *      (گوش‌دادن می‌ماند ولی شلیک نمی‌کند — چون برداشت از ولت قفل‌شده ممکن نیست)
 *    • ولت خزانهٔ تست          → بخش TREASURY
 *    • مقصدهای برداشت         → بخش DEST (single برای تست، pool برای پروداکشن)
 *    • کلید TONAPI/Toncenter  → TONAPI_KEYS / TONCENTER_KEYS (با سقف واقعی cap)
 *    بعد از هر تغییر فقط ری‌استارت: ./stop.sh && ./start.sh
 * ════════════════════════════════════════════════════════════════════════════════
 */

// ─────────── ۱) حالت اجرا ───────────
//  'dev'        → فقط روی تست‌نت گوش می‌دهد (فاز توسعه/تست)
//  'production' → فقط روی مین‌نت گوش می‌دهد (پروداکشن؛ وقت صرف تست‌نت ممنوع)
//  متغیر محیطی SNIPER_MODE می‌تواند آن را موقتاً بازنویسی کند (برای تست).
const MODE = process.env.SNIPER_MODE || 'dev';
const NETWORK = MODE === 'production' ? 'mainnet' : 'testnet';

// ─────────── ۲) نسخه‌های ولت ───────────
const ALL_VERSIONS = ['v3R2', 'v4R2', 'v5R1'];

// ─────────── ۳) ولت‌های ۲۴ کلمه‌ای تحت نظارت ───────────
//  برای هر ولت مشخص می‌کنید:
//    listen → روی کدام نسخه‌ها گوش بدهد (واریز ببیند)
//    fire   → از کدام نسخه‌ها شلیک کند (برداشت بزند)
//  قاعدهٔ مهم: شلیک فقط از همان نسخه‌ای انجام می‌شود که واریز رویش آمده است
//  (پول روی آدرس v5 هست، از همان v5 برمی‌گردد — شلیک بین‌نسخه‌ای معنا ندارد).
//  مثال ولت v5 قفل‌شده (۲FA):  listen: ALL_VERSIONS, fire: ['v3R2', 'v4R2']
const WALLETS_24 = [
  { id: 'W1', mnemonic: '«۲۴ کلمهٔ سید را اینجا بگذارید»', listen: ALL_VERSIONS, fire: ALL_VERSIONS },
  // { id: 'W2', mnemonic: '...', listen: ALL_VERSIONS, fire: ALL_VERSIONS },
];

// ─────────── ۳ب) ولت‌های ۱۲ کلمه‌ای تحت نظارت ───────────
//  ساختار دقیقاً مثل بالا؛ برنامه خودش از طول سید می‌فهمد ۱۲ کلمه‌ای است.
const WALLETS_12 = [
  // { id: 'W5', mnemonic: '«۱۲ کلمهٔ سید»', listen: ALL_VERSIONS, fire: ALL_VERSIONS },
];

// ─────────── ۴) خزانهٔ تست (فقط ابزار تست) ───────────
//  در پروداکشن بی‌استفاده است؛ ابزار fund از آن به ولت‌های تستی پول می‌فرستد
//  و در حالت تست، مقصد برداشت‌ها هم همین است تا پول به خودش برگردد.
const TREASURY = {
  id: 'TREASURY',
  mnemonic: '«۲۴ کلمهٔ سید خزانهٔ تست»',
  raw: '0:«آدرس raw خزانه — فرم 0:hex»', // فرم friendly (UQ…/kQ…) ممنوع؛ bounce می‌شود
};

// ─────────── ۵) مقصد همهٔ برداشت‌ها ───────────
//  mode: 'single' → همهٔ برداشت‌ها به یک آدرس (تست — پول به خزانه برمی‌گردد)
//        'pool'   → چرخشی بین آدرس‌های pool (پروداکشن — ظاهر طبیعی برداشت‌ها)
//  آدرس باید RAW باشد ("0:hex").
const DEST = {
  mode: process.env.SNIPER_DEST_MODE || 'single',
  single: TREASURY.raw,
  pool: [
    // >>> DEST_POOL_ADDRESSES <<<  (ابزار gen-wallets آدرس‌ها را اینجا می‌گذارد)
  ],
};

// ─────────── ۶) کامنت‌های انسانی ───────────
//  هر برداشت یک کامنت کوتاه ۱-۳ کلمه‌ای می‌گیرد تا مثل واریزهای عادی انسان به نظر برسد.
//  یکتایی BOC تضمین‌شده است: ترکیب (آدرس مقصد × کامنت × فاصلهٔ نامرئی انتهایی) در هر
//  انفجار هرگز تکرار نمی‌شود؛ در اکسپلورر فقط متن عادی دیده می‌شود.
//  phrases را می‌توانید هر وقت خواستید عوض کنید — لیست پایهٔ انسانی.
const COMMENTS = {
  enabled: true,
  phrases: [
    'coffee', 'lunch', 'rent', 'taxi', 'ticket', 'invoice', 'gift', 'loan', 'books',
    'gas', 'tip', 'fee', 'cash', 'dinner', 'movie', 'gym', 'phone', 'internet',
    'water', 'power', 'grocery', 'pizza', 'snacks', 'tea', 'meds', 'clinic',
    'school', 'course', 'album', 'game', 'app', 'subscription', 'domain', 'hosting',
    'tools', 'parts', 'repair', 'delivery', 'shipping', 'postage', 'storage',
    'backup', 'license', 'deposit', 'topup', 'swap', 'refund', 'bonus', 'salary',
    'advance', 'payment', 'share', 'order', 'service', 'support', 'charity',
  ],
  variants: 8,     // هر عبارت با پسوند عددی ۱..۸ گسترش می‌یابد (invoice 1 … invoice 8)
  saltSpaces: 4,   // فاصلهٔ نامرئی انتهایی ۰..۳ برای تضمین یکتایی هش (در اکسپلورر دیده نمی‌شود)
};

// ─────────── ۷) کلیدهای TONAPI (انفجار) ───────────
//  caps = بیشترین «درخواست در ثانیه» که این کلید در انفجار ۳ ثانیه‌ای بدون 429 می‌فرستد
//  (اندازه‌گیری پروب واقعی؛ کلید جدید → یک خط با سقف واقعی‌اش اضافه کنید؛ کلید مرده → cap: 0)
const TONAPI_KEYS = [
  { id: 'T1', key: '«TONAPI-KEY»', caps: { mainnet: 2, testnet: 2 } },
  // { id: 'T3', key: '...', caps: { mainnet: 20, testnet: 16 } },
];

// ─────────── ۷ب) کلیدهای Toncenter (انفجار) ───────────
//  net: 'mainnet' | 'testnet' | 'both'  — کلید روی کدام شبکه کار می‌کند
const TONCENTER_KEYS = [
  { id: 'C01', key: '«toncenter-key-hex»', net: 'both', caps: { mainnet: 1, testnet: 1 } },
  // { id: 'C02', key: '...', net: 'both', caps: { mainnet: 1, testnet: 6 } },
];

// ─────────── ۸) کلیدهای WebSocket (گوش‌دادن) — با پشتیبان خودکار ───────────
const TONAPI_WS_KEYS = [
  '«TONAPI-KEY-1»',
  '«TONAPI-KEY-2»',
];
const TONCENTER_WS_KEYS = [
  '«toncenter-key-1»',
  '«toncenter-key-2»',
];

// ─────────── ۹) انفجار ───────────
//  هدف کاربر: در هر ثانیه ۷۰ به TONAPI + ۳۰ به Toncenter، به مدت ۳ ثانیه.
//  اگر دو واریز هم‌زمان بیاید، فرماندار (governor) سقف کلیدها را بین انفجارها
//  عادلانه تقسیم می‌کند تا هیچ کلیدی هرگز 429 نخورد؛ هیچ واریزی گم نمی‌شود.
//  abortAllState: اگر N شلیک اول همه «وضعیت‌ردشده» (406/500) بودند یعنی seqno
//  استخر کهنه است → انفجار زود بسته می‌شود، استخر با seqno تازه بازسازی و دوباره شلیک.
const BURST = {
  TA_RPS: 70,
  TC_RPS: 30,
  MS: 3000,
  abortAllState: { enabled: true, afterN: 30 },
};

// ─────────── ۱۰) پایداری و تحمل خطا ───────────
//  REFIRE: بعد از پایان هر انفجار موجودی ولت بررسی می‌شود؛ اگر بیشتر از گردِ
//  (dustTon) هنوز پول مانده (مثلاً اول اسپم ریخت بعد واریز واقعی، یا واریز دیر ثبت شد)
//  برنامه خودش تا max بار دیگر با seqno تازه شلیک می‌کند — هیچ پولی جا نمی‌ماند.
//  بدون هیچ قضاوتی دربارهٔ مقدار واریز (چون کارمزد شبکه متغیر است).
//  LISTEN.pollFallbackMs: اگر هر دو سوکت WS مرده بودند، پولینگ موجودی هر X میلی‌ثانیه.
//  HEALTH: وضعیت هر ۲ ثانیه در logs/status.json نوشته می‌شود (ضربان برنامه) و
//  اگر هر دو WS بیشتر از wsDeadWarnSec مرده بودند هشدار صادر می‌شود.
//  ALERTS: اختیاری — اعلان تلگرام (بدون کتابخانهٔ اضافه؛ مستقیم HTTPS).
const STABILITY = {
  REFIRE: { max: 3, dustTon: 0.005, delayMs: 300 },
  // pollFallbackPerAddrMs: فاصلهٔ پولینگ پشتیبان با «تعداد آدرس» بزرگ می‌شود
  // (فاصلهٔ واقعی = max(pollFallbackMs، تعداد آدرس × این عدد)) — با ۶۰ آدرس و
  // ۲۵۰ms => هر ۱۵ ثانیه یک دور کامل، نه ۲۰ درخواست در ثانیه. فقط وقتی هر دو WS
  // مرده‌اند اجرا می‌شود و هیچ‌وقت دو دور هم‌زمان روی هم نمی‌افتند.
  LISTEN: { pollFallbackMs: 3000, pollFallbackPerAddrMs: 250, echoGuardMs: 4000, dedupMs: 800 },
  OUTCOME: { maxMs: 20000, everyMs: 400 },
  KEY_COOLDOWN_MS: 1100,
  POOL: { margin: 40, activeMs: 40000 },
  HEALTH: { statusFileSec: 2, heartbeatSec: 30, wsDeadWarnSec: 45 },
  ALERTS: {
    enabled: false,
    tgToken: '«توکن بات تلگرام — اختیاری»',
    tgChatId: '«شناسهٔ چت — اختیاری»',
    onWin: false,     // اعلان برای هر برداشت موفق
    onRefire: true,   // اعلان برای شلیک مجدد (نشانهٔ پول مانده روی ولت)
    onFatal: true,
    onWsDead: true,
  },
};

// ─────────── ۱۱) پنل کنترل (پروسهٔ جدا؛ فقط فایل‌خوان؛ صفر اثر روی مسیر داغ) ───────────
//  اجرا: npm run panel   →  http://HOST:PORT/?token=…
//  host '0.0.0.0' یعنی از مرورگر بیرون سرور هم باز می‌شود؛ برای امنیت token الزامی است
//  (توکن دلخواه خودتان — مثل رمز). روی 127.0.0.1 بگذارید اگر فقط SSH tunnel می‌خواهید.
//  پولینگ موجودی، خودِ پنل است (نه برنامهٔ اصلی) و در لحظهٔ انفجار خودکار مکث می‌کند.
//  سه بازهٔ مستقل — چون TON دائم عوض می‌شود ولی جتون/NFT تقریباً هیچ‌وقت:
//    balanceRefreshSec: موجودی TON هر آدرس (پیش‌فرض ۶۰ ثانیه — عدد کوچک = درخواست زیاد)
//    jettonRefreshSec : فهرست جتون‌های هر آدرس (پیش‌فرض ۳۰۰ ثانیه = ۵ دقیقه)
//    nftRefreshSec    : فهرست NFTهای هر آدرس (پیش‌فرض ۹۰۰ ثانیه = ۱۵ دقیقه)
//  هر بخش در هر بار فقط «یک» درخواست است (/accounts، /accounts/{id}/jettons،
//  /accounts/{id}/nfts طبق داکیومنت TONAPI) و تعداد نوبت‌های هر تیک از همین بازه‌ها
//  محاسبه می‌شود؛ پس نرخ کل = تعداد آدرس × (۱/TON + ۱/جتون + ۱/NFT) و ثابت می‌ماند.
//    balanceMinGapMs : فاصلهٔ حداقلی بین دو درخواست پنل (پیش‌فرض ۲۵۰ms = حداکثر ۴/ثانیه)
//    balanceConcurrency: چند آدرس هم‌زمان خوانده شود (پیش‌فرض ۳)
//    balanceKeys     : شناسهٔ کلیدهای TONAPI برای پنل (خالی = همه)
//  دکمهٔ «بروزرسانی» در پنل همان لحظه همه‌چیز را تازه می‌کند بدون اینکه از این نرخ بگذرد.
const PANEL = {
  host: '0.0.0.0', port: 8899, token: '«یک توکن دلخواه بگذارید»',
  balanceRefreshSec: 60,        // TON
  jettonRefreshSec: 300,        // جتون — قبلاً با همان بازهٔ TON خوانده می‌شد (منبع درخواست زیاد)
  nftRefreshSec: 900,           // NFT
  balanceMinGapMs: 250,
  balanceConcurrency: 3,
  balanceKeys: [],
};

// ─────────── ۱۱ب) برداشت دستی توکن (جتون) و NFT از پنل ───────────
//  هیچ‌وقت خودکار نیست: فقط وقتی در پنل روی «برداشت» یک توکن/NFT می‌زنید، مأموریت
//  ساخته می‌شود؛ برنامه 10 BOC از پیش‌ساخته می‌سازد (مقصد × کامنت انسانی — عین
//  ساختار برداشت TON با payload انتقال جتون op 0xf8a7ea5 / NFT op 0x5fcc3d14) و
//  لحظهٔ واریز TON بعدی، موازی با شلیک اصلی شلیک می‌کند؛ با موفقیت خودش خاموش می‌شود.
//  شلیک اصلی TON هرگز خاموش نمی‌شود — دو مسیر مستقل‌اند.
//  کارمزد: sendMode 128 یعنی کل موجودی TON ولت پیام می‌شود؛ کارمزد واقعی از همان
//  پرداخت می‌شود و باقی به مقصد برمی‌گردد؛ forwardTon فقط حداقل استاندارد است
//  (0.0001 TON — همسان پیش‌فرض TON Keeper). مقدار ثابت «هزینه» لازم نیست.
//  sendKeys: شناسهٔ کلیدهای TONAPI سقف‌بالا برای ارسال برداشت توکن (خالی = همهٔ کلیدها).
const WITHDRAW = {
  enabled: true,
  poolSize: 10,            // تعداد BOC آماده برای هر مأموریت برداشت توکن
  sendGapMs: 80,           // فاصلهٔ ارسال BOCها در هر شلیک
  sendKeys: [],            // مثل ['T2','T3'] — کلیدهای سقف‌بالا؛ خالی = همه
  forwardTon: '0.0001',    // forward fee داخل بدنهٔ انتقال (همسان TON Keeper)
  valueTon: '0.05',        // مقدار اسمی پیام (با sendMode 128 بی‌اثر — کل موجودی می‌رود)
  minGasTon: 0.02,         // کمترین TON روی ولت برای شلیک فوری هنگام فعال‌سازی
  fireImmediatelyIfGas: true, // اگر همین حالا گاز روی ولت هست، همان لحظه شلیک کند
  checkDelayMs: 5000,      // بعد از شلیک، چند ms بعد نتیجه بررسی شود
  rebuildMs: 40000,        // بازسازی BOCهای کهنه مثل استخر اصلی
  maxAttempts: 15,         // سقف تلاش هر مأموریت (0 = بی‌نهایت؛ بعد از آن «ناکام» می‌شود)
};

// ─────────── ۱۲) endpointها (دست نزنید مگر سرویس عوض شود) ───────────
const ENDPOINTS = {
  mainnet: {
    tonapiSend: 'https://tonapi.io/v2/blockchain/message',
    tonapiWS: 'wss://tonapi.io/v2/websocket',
    tonapiRest: 'https://tonapi.io/v2',
    toncenterRPC: 'https://toncenter.com/api/v2/jsonRPC',
    toncenterWS: 'wss://toncenter.com/api/streaming/v2/ws',
  },
  testnet: {
    tonapiSend: 'https://testnet.tonapi.io/v2/blockchain/message',
    tonapiWS: null, // ممپول TONAPI روی تست‌نت فعال نیست (تست‌شده)
    tonapiRest: 'https://testnet.tonapi.io/v2',
    toncenterRPC: 'https://testnet.toncenter.com/api/v2/jsonRPC',
    toncenterWS: 'wss://testnet.toncenter.com/api/streaming/v2/ws',
  },
};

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
