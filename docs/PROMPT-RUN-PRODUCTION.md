# پرامپت «نصب + اجرای پروداکشن + تست کامل» برای مدلِ روی سرور

> این فایل دو بخش دارد:
> **الف)** چه چیزی را خودت (انسان) روی سرور بگذار — ۳ فایل.
> **ب)** پرامپتی که کپی می‌کنی و به مدل می‌دهی.
> **ج)** چه چیزی را در پایان خودت در پنل چک کن.

---

## الف) قبل از دادن پرامپت: ۳ فایل را روی سرور بگذار

```bash
# ۱) پوشهٔ سکرت (بیرون از ریپو)
mkdir -p ~/sniper-secrets && chmod 700 ~/sniper-secrets

# ۲) کانفیگ واقعی (از لپ‌تاپ/سرور قبلی)
scp config.js user@SERVER:~/sniper-secrets/config.js
chmod 600 ~/sniper-secrets/config.js

# ۳) توکن پنل (یک رشتهٔ دلخواه و طولانی)
echo 'my-panel-token-CHANGE-ME' > ~/sniper-secrets/PANEL_TOKEN && chmod 600 ~/sniper-secrets/PANEL_TOKEN

# ۴) (اختیاری) توکن گیت‌هاب برای کلونِ ریپوی خصوصی — اگر Deploy Key نداری
echo 'ghp_xxx' > ~/sniper-secrets/GITHUB_TOKEN && chmod 600 ~/sniper-secrets/GITHUB_TOKEN
```

### راه سریع‌تر (یک دستور، بدون پرامپت)

اگر خودت دستی می‌خواهی انجامش بدهی، بعد از گذاشتن سه فایل بالا:

```bash
cd ~/wallet                                   # پوشه‌ای که sniper-secrets داخلش است
git clone --branch arena/89d8054c-ton-sniper-dev \
  git@github.com:arashalidadi/ton-sniper-dev.git app
cd app
bash deploy/bootstrap.sh --secrets ~/wallet/sniper-secrets --dir "$PWD" \
  --instance eu-1 --port 8899 --dest single
```

`bootstrap.sh` خودش: کد را می‌گیرد/به‌روز می‌کند → `config.js` را از پوشهٔ سکرت کپی و `600` می‌کند →
اگر کانفیگ قدیمی بود `upgrade-config` می‌زند → `PANEL_TOKEN` را از فایل می‌خواند → `install.sh` را
با آن اجرا می‌کند → تا `/healthz` سبز شود صبر می‌کند و آدرس پنل را چاپ می‌کند.
گزینه‌های دیگر: `--mode dev|production` (شبکه)، `--token/--chat` (بات)، `--wallets W01,W02`، `--dry`.

> اگر پوشهٔ سکرت جای دیگری است (`~/wallet/sniper-secrets`، `/opt/secrets`…)، همان مسیر را به `--secrets` بده؛
> مهم این است که **بیرون از ریپو** باشد.

| فایل | لازم؟ | چرا |
|---|---|---|
| `config.js` | **بله** | ولت‌ها/سیدها/خزانه/کلیدها — در گیت نیست |
| `PANEL_TOKEN` | بله (یا از config) | توکن لینک پنل؛ در `.env` می‌نشیند |
| `GITHUB_TOKEN` | فقط اگر Deploy Key نداری | ریپو خصوصی است |

> ⚠ این پوشه را در `~/sniper` (ریپو) نگذار؛ بیرون بماند تا `git clean`/`reset` به آن دست نزند.

---

## ب) پرامپت (کپی کن، فقط `<…>`ها را پر کن)

```text
تو مدیرِ سرور و مهندس تست هستی. کار: نصبِ برنامهٔ «تک‌تیک TON» از ریپوی خصوصی روی همین
سرور، اجرا در حالت پروداکشن روی همهٔ ولت‌ها، سپس تستِ کاملِ برنامه و پنل با
«ولت خزانه» و «ولت تست <W39>»، و گزارشِ دقیقِ هر مشکل همراه با علت.

╔══════════════ قوانینِ سخت (نقض = توقف کل کار) ══════════════╗
۱) سکرت‌ها: هیچ سید، کلید API، توکن بات یا توکن پنل را در خروجی/فایل گزارش/چت چاپ نکن.
   فقط شناسه بده (W39/v4R2، کلید T2، «پنل: توکن تنظیم شد»).
۲) کانفیگ را دست نزن: هیچ سید/ولت/کلید/خزانه/مقصدی را در config.js تغییر نده. فقط .env می‌سازی.
۳) روی هیچ ولت غیر از ولت تست <W39> تراکنشِ تست نفرست. هیچ‌وقت به آدرس بیرونی پول نفرست.
۴) سقف خرجِ تست: هر ارسال ۰٫۰۱ TON و در کل حداکثر ۰٫۲ TON. اگر خزانه کمتر از ۰٫۵ TON
   داشت، قبل از شروع تست توقف کن و گزارش بده.
۵) کد را تغییر نده، کامیت نکن، push نکن، برنچ عوض نکن. (اگر باگ پیدا کردی فقط گزارش بده.)
۶) فرمان مخرب نزن: rm -rf، git reset --hard، پاک‌کردن logs/، kill -9 روی همهٔ nodeها،
   باز کردن پورت بدون توکن.
۷) اگر مرحله‌ای شکست خورد: همان‌جا بایست، علت + شاهد (خط لاگ) را ثبت کن، حدس نزن و
   مرحلهٔ بعد نرو.
╚══════════════════════════════════════════════════════════════╝

## ورودی‌های تو (از قبل گذاشته شده‌اند)
- کانفیگ:        ~/sniper-secrets/config.js
- توکن پنل:      ~/sniper-secrets/PANEL_TOKEN
- توکن گیت‌هاب:  ~/sniper-secrets/GITHUB_TOKEN   (اگر نبود، Deploy Key باید نصب باشد)
- توکن بات تلگرام و chat id: <در فایل ~/sniper-secrets/TG نوشته شده | مستقیم این‌جا بنویس>
- ولت تست: <W39>        (اگر W39 در کانفیگ نبود، از W38 استفاده کن و در گزارش بنویس کدام را بردی)
- پوشهٔ نصب: ~/sniper   |   برنچ: arena/89d8054c-ton-sniper-dev
- مخزن: github.com/arashalidadi/ton-sniper-dev  (خصوصی)

## مرحله ۱ — پیش‌نیازها
node -v  (باید 18+؛ ترجیحاً 20)  |  git --version
اگر نبود (با sudo):
  sudo apt-get update && sudo apt-get install -y git curl ca-certificates
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs
اگر sudo نداری: nvm نصب کن (curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash && nvm install 20)
خروجی نسخه‌ها را در گزارش بنویس.

## مرحله ۲ — گرفتن کد (ریپوی خصوصی)
اگر Deploy Key نصب است:
  git clone --branch arena/89d8054c-ton-sniper-dev git@github.com:arashalidadi/ton-sniper-dev.git ~/sniper
وگرنه با توکن (هرگز توکن را چاپ نکن):
  T=$(cat ~/sniper-secrets/GITHUB_TOKEN)
  git clone --branch arena/89d8054c-ton-sniper-dev https://x-access-token:$T@github.com/arashalidadi/ton-sniper-dev.git ~/sniper
  git -C ~/sniper remote set-url origin https://github.com/arashalidadi/ton-sniper-dev.git   # توکن در remote نماند
تأیید: git -C ~/sniper log --oneline -1  (هش را در گزارش بنویس)

## مرحله ۳ — کانفیگ
cp ~/sniper-secrets/config.js ~/sniper/config.js && chmod 600 ~/sniper/config.js
اگر خروجی این دستور خالی بود، کانفیگ قدیمی است و باید ارتقا یابد:
  grep -c loadDotEnv ~/sniper/config.js
  ⇒ اگر ۰ بود: cd ~/sniper && node tools/upgrade-config.js   (بکاپ خودکار می‌سازد؛ ولت/کلید دست نمی‌خورد)
تأیید (بدون چاپ سید):
  cd ~/sniper && node -e "const c=require('./config');console.log('wallets',c.WALLETS.length,'| dest',c.DEST.mode,'| keys',c.TONAPI_KEYS.length,c.TONCENTER_KEYS.length)"
  ⇒ تعداد ولت‌ها باید با انتظارِ کاربر جور باشد و شبکه mainnet باشد. اگر صفر بود، توقف و گزارش.
  ⇒ وجود ولت تست: node -e "const c=require('./config');console.log(c.WALLETS.map(w=>w.id).join(','))" | tr ',' '\n' | grep -x <W39>

## مرحله ۴ — .env و نصب (بدون لو دادن توکن در لاگ شل)
*راه کوتاه:* `bash deploy/bootstrap.sh --secrets <پوشهٔ سکرت> --dir <پوشهٔ برنامه> --instance … --port … --dest single`
(همهٔ مراحل ۳ و ۴ و ۵ را خودش انجام می‌دهد). راه دستی:
cd ~/sniper
bash deploy/install.sh \
  --dir ~/sniper --branch arena/89d8054c-ton-sniper-dev \
  --token "$(cat ~/sniper-secrets/TG_TOKEN)" --chat "$(cat ~/sniper-secrets/TG_CHAT)" \
  --instance <eu-1> --port <8899> --dest single --panel-token "$(cat ~/sniper-secrets/PANEL_TOKEN)"
* `--dest single` را عمداً می‌گذاریم: در پنجرهٔ تست، هر برداشت به «خزانه» برمی‌گردد و پول به
  مقصدهای واقعی پروداکشن نمی‌رود. بعد از تست، طبق مرحله ۸ به pool برمی‌گردان (اگر کاربر خواست).
* اگر install.sh نبود/خطا داد: npm ci --omit=dev && bash deploy/serve.sh در پس‌زمینه (nohup)
  و .env را دستی بساز (SNIPER_INSTANCE, SNIPER_MODE=production, SNIPER_DEST_MODE=single,
  TG_BOT_TOKEN, TG_CHAT_ID, TG_POLL=1, PANEL_PORT, PANEL_TOKEN, CTL_TOKEN=تصادفی).
تأیید: .env باید ۶۰۰ باشد (ls -l ~/sniper/.env)

## مرحله ۵ — بالا آمدن و تأییدِ اولیه
node tools/selftest.js                       → باید «همهٔ تست‌ها سبز»
bash deploy/ctl.sh status                    → پنل و واتچ‌تاور هر دو زنده
curl -s localhost:<8899>/healthz             → {"ok":true,...}
curl -s -H "Cookie: sniper_token=$(cat ~/sniper-secrets/PANEL_TOKEN)" localhost:<8899>/api/diag.txt | head -40
لاگ: tail -30 ~/sniper/logs/stdout.log
  باید ببینی: «تقسیم بین سرورها … N/56 ولت» (N=همه)، «گوش دادن روی X آدرس در N ولت»
  و «[READY] mainnet». اگر «۰ ولت» یا READY نیامد ⇒ توقف و گزارش با ۲۰ خط لاگ.

## مرحله ۶ — عکسِ وضعیت (baseline)
۱) پنل: صفحهٔ اصلی، /ws، /events?n=20، /api/diag.txt — کد ۲۰۰ و محتوای معنی‌دار؟
۲) /ws: «زنده: X از Y» + برای هر کانال (tonapi/toncenter): state، کلید، دلیلِ قطعی.
   هر اتصالِ مرده را با دلیلش نقل کن. اگر «دلیل» خالی بود، همان را باگ بدان و گزارش کن.
۳) /events: اگر رویدادی هست، ستون‌ها (نوع/زمان/ولت/نسخه/مبلغ/آدرس) کامل است؟
۴) بات: /status و /ws در تلگرام جواب می‌دهند؟ (اگر نه، chat id یا توکن مشکل دارد)

## مرحله ۷ — تست عملکردی با خزانه → ولت تست
برای هر نسخه‌ای که ولت تست دارد (v3R1/v3R2/v4R2/v5R1):
  a) آدرس‌ها را ببین (بدون سید): node -e "…deriveAddresses…" یا از پنل/`/events`
  b) شارژ: node tools/fund-wallets.js --to <W39>.all --amount 0.01
     (اگر آرگومان‌ها متفاوت بود، هدر فایل را بخوان؛ مقصد باید فقط همان ولت تست باشد)
  c) تا ۹۰ ثانیه در لاگ دنبال کن: [HIT] mainnet <W39>/<ver> واریز از <منبع>
  d) برداشت: «✅ برداشت شد — <ms>ms» و رسیدن مبلغ به خزانه (کاهش موجودی تست، افزایش خزانه)
  e) اعلان تلگرام: «💰 واریز …» با مبلغ و لینک Tonviewer (لینک باید mainnet باشد نه testnet)
  f) /events: ردیف deposit و withdrawn با همان مبلغ و لینک درست
  g) زمان‌ها را ثبت کن: تشخیص (ms) و برداشت (ms)
نکته: اگر برای نسخه‌ای آدرس/ولت نبود، رد کن و در گزارش با علت بنویس (باگ نیست، پوشش ناقص است).
در هر ارسال اگر خطای ارسال دیدی (seqno/429/timeout)، متن دقیق خطا را بیاور.

## مرحله ۸ — پایداری، منابع، بازگردانی
۱) ۱۵ دقیقه بگذار بگذرد؛ هر ۲ دقیقه /healthz و /ws را چک کن (۸ نمونه) و تغییر وضعیت WS را با زمان ثبت کن.
۲) منابع: ps -o pid,rss,%cpu,etime,cmd -C node ؛ مجموع RSS (هدف < 500MB) و load average.
۳) ری‌استارت: bash deploy/ctl.sh restart → چند ثانیه تا /healthz ok؟ بات و WS خودکار برگشتند؟
۴) اسکن خطا: grep -inE "error|unhandled|ECONN|429|timeout|reject" ~/sniper/logs/*.log | tail -40
   هر خطای تکرارشونده با تعداد و اولین/آخرین زمان.
۵) بازگردانی: اگر کاربر «مقصد پروداکشن» می‌خواهد، SNIPER_DEST_MODE=pool در .env → restart،
   و تأیید کن که مقصدها دیگر خزانه نیستند. اگر نمی‌دانی، مقدار را به single برگردان و در گزارش بنویس.
۶) در پایان: /healthz ok و برنامه در حال اجرا بماند (این سرور باید پروداکشن بماند).

## خروجی نهایی (فارسی، بدون سکرت)
۱) سه خط خلاصه: نصب شد؟ بالا آمد؟ چند واریز تست موفق؟ چند مشکل؟
۲) جدول تست‌ها: | # | تست | نتیجه ✅/⚠️/❌ | شاهد (خط لاگ/کد HTTP) | علت | پیشنهاد |
۳) جدول واریزها: نسخه | مبلغ | tx hash | تشخیص ms | برداشت ms | مقصد
۴) بخش «مشکلات» به ترتیب شدت: چه شد، چرا (فایل:خط اگر ریشه در کد است)، اثر، راه‌حل
۵) وضعیت WS: زنده/هدف + دلیل هر اتصال مرده
۶) منابع: RSS/CPU/تعداد اتصال/درخواست در دقیقه
۷) «چه چیزی را تست نکردم و چرا»
۸) فایل‌های تغییر‌یافته توسط تو (باید فقط .env و logs باشد)
```

---

## ج) بعد از اجرا، خودت این‌ها را چک کن

| جا | چه باید ببینی |
|---|---|
| `http://IP:8899/?token=<PANEL_TOKEN>` | داشبورد با جدول ولت‌ها و لینک Tonviewer |
| `/ws` | «زنده: X از Y» — اگر X<Y، همان‌جا **دلیل** هر اتصال نوشته شده |
| `/events` | واریزها/برداشت‌های تست با مبلغ و لینک |
| `/healthz` | `{"ok":true,...}` |
| تلگرام | `💰 واریز` ، `✅ برداشت شد — …ms` ، `🟠 WS ناقص` (اگر بود) |
| `bash deploy/ctl.sh status` | پنل + واتچ‌تاور هر دو زنده |
| `tail -f ~/sniper/logs/stdout.log` | `[READY] mainnet` و `[HIT]` هنگام تست |

> اگر پورت ۸۸۹۹ از بیرون بسته است: `ssh -L 8899:localhost:8899 user@SERVER` و بعد در مرورگر `http://localhost:8899/?token=…`
> (پورت را برای همه باز نکن؛ پنل فقط توکن دارد، نه TLS.)
