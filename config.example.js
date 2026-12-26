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
//  v3R1 هم پشتیبانی می‌شود (همان خانوادهٔ v3R2؛ ساخت BOC/گوش‌دادن/شلیک مثل بقیه)
const ALL_VERSIONS = ['v3R1', 'v3R2', 'v4R2', 'v5R1'];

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
  LISTEN: { pollFallbackMs: 3000, echoGuardMs: 4000, dedupMs: 800, tcMaxAddrs: 100 },
  //  REFRESH: «وب‌سوکت فقط خبر می‌دهد» — هر رویداد روی یک آدرس، یک درخواست
  //  getWalletInformation می‌فرستد و seqno + موجودی + status را با هم می‌نویسد.
  //    coalesceMs: پنجرهٔ تجمیع (چند رویداد پشت‌سرهم = یک درخواست)
  //    minGapMs  : فاصلهٔ حداقل بین دو درخواست refresh (محافظت از rate limit)
  REFRESH: { enabled: true, coalesceMs: 800, minGapMs: 120 },
  OUTCOME: { maxMs: 20000, everyMs: 400 },
  KEY_COOLDOWN_MS: 1100,
  //  POOL.activeMs      → هر چند ثانیه استخر BOC اکانتِ فعال کامل بازسازی شود
  //                       (باید کمتر از اعتبار پیام = ۶۰۰ ثانیه بماند؛ ۴۰۰۰۰ = ۴۰ ثانیه)
  //                       ⚠ روی سرور کم‌منبع (Railway/۱ هسته) ۴۸۰۰۰۰ بگذارید: با ۷۴ استخر،
  //                       ۴۰ ثانیه یعنی ~۵ هسته CPU فقط برای بازسازی، ۴۸۰ ثانیه یعنی ~۰.۴
  //  POOL.seqnoRecheckMs→ هر چند ثانیه seqno دوباره خوانده شود حتی وقتی استخر پر است؛
  //                       اگر عوض شده باشد استخر فوراً بازسازی می‌شود. سقف سخت: ۶۰۰۰۰.
  //                       مقدار کمتر = تازه‌تر ولی چند درخواست بیشتر در دقیقه (۱ به‌ازای هر استخر).
  //  nativeSign: امضای ed25519 با OpenSSL (۵٫۶ms → ۰٫۰۳ms؛ با اثبات بایت‌به‌بایت در استارت)
  //  maxPerPool: سقف BOC هر استخر
  POOL: { margin: 40, activeMs: 480000, seqnoRecheckMs: 55000, nativeSign: true, maxPerPool: 340 },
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

// ─────────── ۱۰ب) پرایم استارت: همهٔ مشخصات هر آدرس، یک‌بار ───────────
//  اصل کاری: لحظهٔ اجرا یک‌بار seqno + موجودی + وضعیت هر آدرس پرسیده و در
//  runtime/addr-state-<net>.json نگه داشته می‌شود. بعد از آن **هیچ poll ای** نیست:
//  هر تغییری (واریز، برداشت، تغییر seqno) از استریم Toncenter می‌آید.
//  keys: شناسهٔ کلیدهای کم‌مصرف‌مخصوصِ همین کار (env: SNIPER_PRIME_KEYS=C09,C10).
//        خالی = همهٔ کلیدهای Toncenter. با ۱۰ کلید و ۱۸۶ آدرس ≈ ۲۰ ثانیه در بوت.
//  concurrency: 0 = خودکار (۲× تعداد کلید، حداکثر ۸)
//  برای خاموش‌کردن: SNIPER_PRIME=0 (آن‌وقت seqno مثل قبل تک‌تک با RPC خوانده می‌شود)
const PRIME = { enabled: true, keys: [], concurrency: 0, timeoutMs: 90000 };

// ─────────── ۱۰ج) شلیک سایه: جریانِ موازیِ ممتد در پنجرهٔ پس از شنیدن ───────────
//  مسیر اصلی (استخر BOC) هیچ تغییری نمی‌کند و شلیک سایه **هیچ دخالتی** در تعداد/کارش ندارد.
//  این مسیر فقط به‌موازاتش: به محض شنیدن، `count` BOC تازه با seqno حافظهٔ زنده می‌سازد،
//  همه را هم‌زمان با کلیدهای تصادفیِ متفاوت (همهٔ کلیدهای provider) می‌فرستد، و بی‌مکث
//  دور بعد را می‌سازد و می‌فرستد — تا پایان `windowMs`.
//    count      تعداد BOC هر دور، همه موازی (env: SNIPER_SHADOW_COUNT)
//    windowMs   طول پنجرهٔ ممتد: ۲۰۰۰ پیش‌فرض؛ ۱۰۰۰ یا ۳۰۰۰ هم مجاز (env: SNIPER_SHADOW_WINDOW_MS)
//    rps        سقف ارسال در ثانیه؛ فاصلهٔ دورها از همین حساب می‌شود (env: SNIPER_SHADOW_RPS)
//               ۰ = «خودکار»: ۸۰٪ ظرفیت واقعی کلیدهای انتخاب‌شده (هرگز ۴۲۹ نمی‌سازد).
//               مثال: ۳۲ کلید × ۱rps ⇒ خودکار ≈ ۲۵/s؛ با count=10 هر ۴۰۰ms یک بستهٔ ۱۰تایی.
//               مثال دستی: count=10 و rps=50 ⇒ هر ۲۰۰ms یک بسته، در ۲ ثانیه ۱۰۰ ارسال.
//    maxTotal   سقف کل ارسال هر واریز — محافظ منابع (env: SNIPER_SHADOW_MAX)
//    providers  'toncenter' | 'tonapi' | هر دو — با هر provider، **همهٔ** کلیدهایش استفاده می‌شود
//    keys/taKeys محدودکردن کلیدها (خالی = همه) — env: SNIPER_SHADOW_KEYS / SNIPER_SHADOW_TA_KEYS
//    waitMs     حداکثر انتظار برای seqno از حافظه (۸۰ms؛ خواندن RPC هم‌زمان با آن مسابقه می‌دهد)
//    verbose    یک خط لاگ برای هر دور (env: SNIPER_SHADOW_VERBOSE=1)
//  روشن‌کردن: SNIPER_SHADOW=1 (پیش‌فرض ۲۰۲۶-۱۲: **خاموش** — به‌خواستهٔ کاربر)
const SHADOW = {
  enabled: false,
  count: 10,
  windowMs: 2000,
  rps: 0,
  maxTotal: 400,
  providers: ['toncenter'],
  keys: [],
  taKeys: [],
  waitMs: 80,
  verbose: false,
};

// ─────────── ۱۱) پنل کنترل (پروسهٔ جدا؛ فقط فایل‌خوان؛ صفر اثر روی مسیر داغ) ───────────
//  اجرا: npm run panel   →  http://HOST:PORT/?token=…
//  host '0.0.0.0' یعنی از مرورگر بیرون سرور هم باز می‌شود؛ برای امنیت token الزامی است
//  (توکن دلخواه خودتان — مثل رمز). روی 127.0.0.1 بگذارید اگر فقط SSH tunnel می‌خواهید.
//  balanceRefreshSec/balanceSlices/balanceKeys = پولینگ موجودی جتون/NFT خود پنل است
//  (نه برنامهٔ اصلی) و در لحظهٔ انفجارِ برنامهٔ اصلی خودکار مکث می‌کند.
//  پورت/توکن از env هم قابل override است (لازم برای Railway/Render/Fly و نصب چندنمونه‌ای):
//    PANEL_PORT / PORT → پورت پنل،  PANEL_TOKEN → توکن لینک،  CTL_TOKEN → توکن کنترل ناوگان (/api/ctl)
const PANEL = {
  host: '0.0.0.0',
  port: Number(process.env.PANEL_PORT || process.env.PORT || 8899),
  token: process.env.PANEL_TOKEN || '«یک توکن دلخواه بگذارید»',
  ctlToken: process.env.CTL_TOKEN || '',
  balanceRefreshSec: 15,
  balanceSlices: 3,
  balanceKeys: [],
};

// ─────────── ۱۱پ) بات تلگرام هر نمونه (پرامپت §۴.۲) ───────────
//  هر اجرا (instance) یک بات و یک چت جدا دارد تا چند سرور پیام‌هایشان قاطی نشود.
//  رخدادها: قطع WS>30s، شلیکِ همه‌شکست، برد رقیب/باخت، برداشت موفق، کرش، توقف دستی.
//  دستورهای ورودی (اختیاری، فقط اگر pollCommands: true):
//    /status  /pause W38|v4R2  /resume W38|v4R2  /report
const TG = {
  enabled: false,                       // true + توکن/چت = فعال
  botToken: '«توکن بات — برای هر نمونه یک بات جدا»',
  chatId: '«شناسهٔ چت خصوصی»',
  instanceId: 'vps-1',                  // نام این نمونه در پیام‌ها
  pollCommands: false,                  // دستورهای دوطرفه از تلگرام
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

// ─────────── ۱۲ب) جعبهٔ سیاه (Capture) — برای عیب‌یابیِ من روی سرورِ تو ───────────
//  هر درخواست خروجی به Toncenter/TONAPI + پاسخ کاملش در runtime/capture/*.jsonl نوشته
//  می‌شود. کلیدها ماسک می‌شوند و BOC فقط «طول + سر» ذخیره می‌شود.
//    روشن:  SNIPER_CAPTURE=1   (یا enabled: true)
//    گرفتن فایل برای من:  node tools/capture-bundle.js
//    سپس:  git add diag/*.jsonl && git commit -m "diag: capture" && git push
//  خاموش = هیچ hook ای نصب نمی‌شود (صفر هزینه). پیش‌فرض: خاموش.
const CAPTURE = {
  enabled: false,
  maxMb: 20,          // چرخش فایل در این حجم
};

// ─────────── ۱۲ج) گزارش هر تراکنش روی آدرس‌های ما ───────────
//  هر تراکنشِ دیده‌شده در استریم (ورودی/خروجی، هر وضعیت pending/confirmed/finalized)
//  در لاگ به‌عنوان type:"tx" ثبت می‌شود و (اگر tg=true) در تلگرام هم می‌آید.
//  کاملاً از استریم — بدون هیچ درخواست REST.
const TXREPORT = {
  enabled: true,
  tg: true,           // ارسال به تلگرام
  minTon: 0,          // فقط تراکنش‌های بزرگ‌تر از این مقدار (TON) گزارش شوند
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
  BURST, STABILITY, PRIME, SHADOW, PANEL, TG, WITHDRAW, ENDPOINTS, CAPTURE, TXREPORT,
  endpoints: ENDPOINTS[NETWORK],
  WALLETS: [
    ...WALLETS_24.map((w) => ({ ...w, words: 24, listen: w.listen || ALL_VERSIONS, fire: (w.fire === undefined ? ALL_VERSIONS : w.fire) })),
    ...WALLETS_12.map((w) => ({ ...w, words: 12, listen: w.listen || ALL_VERSIONS, fire: (w.fire === undefined ? ALL_VERSIONS : w.fire) })),
  ],
};
