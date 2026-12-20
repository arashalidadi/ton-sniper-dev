# پرامپت آماده برای مدل روی سرور (نصب + تست کامل روی W38)

> این فایل را همان‌طور که هست به مدلِ روی سرور بده. همه‌چیز داخلش هست: مسیر، دستورها،
> انتظارها، محدودیت‌های امنیتی و چیزی که باید گزارش کند.

---

## پرامپت (از این‌جا تا آخر را کپی کن)

تو روی یک سرور لینوکسی واقعی هستی و باید ریپوی `ton-sniper-dev` را نصب و **کامل تست** کنی.
هدف: ثابت کنی برنامه درست کار می‌کند — گوش‌دادن، ساخت BOC، شلیک/برداشت، پنل، لاگ و اعلان‌ها —
بدون دست‌زدن به هیچ ولت پروداکشنی به‌جز **W38** و **خزانه**.

### ۰) قواعد امنیتی (نقض نکن)

1. تنها ولتی که تست رویش انجام می‌شود: **W38**. هیچ ولت دیگری نه.
2. مقصد برداشت: همان چیزی که در `config.js` بخش `DEST` با `mode: 'single'` هست (خزانه). آن را عوض نکن.
3. مبالغ تست کوچک: هر واریز **۰٫۰۳ تا ۰٫۱ TON**. مجموع کل تست < ۱ TON.
4. `config.js` را از سرور فعلی/پروداکشن کپی کن و **هیچ سید/کلیدی را در لاگ، گیت یا چت چاپ نکن**.
   فقط از `/diag` استفاده کن (خودش ماسک می‌کند).
5. `SNIPER_DEST_MODE=single` بماند. `pool` ممنوع.

### ۱) نصب

```bash
# مسیر ریپو روی این سرور: پوشهٔ wallet
cd ~/wallet 2>/dev/null || mkdir -p ~/wallet && cd ~/wallet

# اگر ریپو نیست:
git clone -b arena/89d8054c-ton-sniper-dev https://github.com/arashalidadi/ton-sniper-dev.git ton-sniper-prod
cd ton-sniper-prod

# کانفیگ: از نسخهٔ موجود روی این سرور کپی کن (اگر هست)
#   cp ../config.js ./config.js   ← و chmod 600
# اگر سرور تازه است و فایل کانفیگ ندارد:
#   از سرور فعلی/محلی خروجی بگیر:  node tools/prepare-config.js --print-b64
#   و این‌جا:  SNIPER_CONFIG_B64='...' node tools/prepare-config.js

chmod 600 config.js

# نصب یک‌دستوری (بدون systemd هم کار می‌کند)
bash deploy/install.sh --token <BOT_TOKEN> --chat <CHAT_ID> \
  --instance test-w38 --dest single --wallets W38 --no-service
```

`--wallets W38` **الزامی** است: این نمونه فقط روی W38 گوش می‌دهد تا تست دقیق و بی‌خطر باشد.

### ۲) تأیید بالا آمدن (قبل از هر تست)

```bash
bash deploy/ctl.sh status        # باید: وضعیت سرویس active، کدِ کامیت، پنل: روشن
bash deploy/ctl.sh health        # {"ok":true,...}
bash deploy/ctl.sh logs 60       # باید «گوش دادن روی ۴ آدرس در ۱ ولت» و [READY] را ببینی
```

انتظار در لاگ:

```
کلیدهای WS: TONAPI=… | Toncenter=…
[WS] tonapi mempool: 4 آدرس در 1 اتصال (≤60 آدرس/اتصال، N کلید)
[WS] tonapi mempool وصل شد … کلید T?
[WS] toncenter streaming وصل شد … کلید C??
[WS] tonapi subscribe تأیید شد
[READY] mainnet — گوش دادن روی 4 آدرس در 1 ولت
```

اگر `subscribe رد شد` دیدی، دلیلش همان‌جا نوشته می‌شود (مثلاً سقف account) و کلید cooldown می‌شود؛
کد خودش اندازهٔ بخش را نصف می‌کند. در تلگرام `/ws` بزن و متن دقیق را گزارش کن.

### ۳) تست واریز → تشخیص → برداشت (هستهٔ کار)

خزانه TON دارد. برای هر نسخهٔ W38 یک واریز کوچک بزن. آدرس‌ها را از این‌ها بگیر:

```bash
node tools/derive-wallets.js W38        # جدول ۴ نسخه
```

برای هر نسخه (به ترتیب v4R2، v3R2، v3R1، v5R1):

1. **واریز:** از آدرس خزانه، به آدرس همان نسخه از W38 مقدار **۰٫۰۵ TON** بفرست (کامنت خالی).
2. **انتظار ≤ ۵ ثانیه:**
   - در تلگرام: `💰 واریز: W38/<نسخه> — 0.0500 TON` + لینک Tonviewer
   - در لاگ: `[HIT] … واریز از tonapi-mempool` یا `toncenter-stream`، سپس `[BURST]`
   - در تلگرام: `✅ W38/<نسخه> برداشت شد — تشخیص→تسویه <N>ms` + مقصد خزانه
3. **در پنل:**
   - `/events` → ردیف `deposit` با مبلغ و ردیف `withdrawn` با تأخیر
   - جدول ولت‌ها → موجودی W38 برمی‌گردد به ~۰ و لینک آدرس قابل کلیک است
   - `/ws` → همهٔ اتصال‌ها `open/subscribed`
4. اگر برداشت نشد:
   - `bash deploy/ctl.sh bundle` → فایل `runtime/diag-*.txt` بساز و **محتوایش** را گزارش کن
   - در پنل `/ws` را باز کن و دلیل هر اتصال را بنویس
   - `[MISS]`/`no-withdrawal`/`burst-summary` (TA/TC, ok, 429) را از لاگ بردار

### ۴) تست‌های تکمیلی (هر کدام با گزارش)

| تست | دستور | انتظار |
|---|---|---|
| سلامت پنل | `curl -s localhost:8899/healthz` | `{"ok":true,…}` |
| کنترل از راه دور | `curl -s -H "x-ctl-token: $CTL_TOKEN" -X POST -H 'content-type: application/json' -d '{"action":"status"}' localhost:8899/api/ctl` | متن وضعیت |
| ری‌استارت | `/restart` در تلگرام | پیام `🟢 بالا آمدم` + `/status` سالم |
| آپدیت | `/update` در تلگرام | `git pull` + `npm ci` + برگشت با کد جدید |
| کلیدها | `/ws` | شمارش کلید سالم/cooldown برای tonapi-ws و toncenter-ws |
| لاگ ۴۲۹ | `/status` و `logs/*.jsonl` grep `429` | اگر بود، کلید و زمانش را گزارش کن |
| بار | `node tools/bench-burst.js` (اگر بدون ضرر است) | اعداد p50/p95 شلیک |

### ۵) چیزی که باید برگردانی (گزارش نهایی)

1. خروجی `bash deploy/ctl.sh status`
2. محتوای کامل `runtime/diag-*.txt` (همان که `/diag` می‌فرستد)
3. جدول تست:

```
نسخه | واریز (TON) | تشخیص دیده شد؟ | زمان تشخیص | برداشت شد؟ | تأخیر ms | مقصد
v4R2 | 0.05        | بله/خیر       | …          | بله/خیر    | …        | …
```

4. خروجی `/ws` (متن) و اگر خطایی بود متن دقیق `lastReason`.
5. هر جایی که رفتار با انتظار بالا فرق داشت — با پیام خطای کامل، نه خلاصه.

### ۶) اگر چیزی شکست خورد، به ترتیب

```bash
bash deploy/ctl.sh status
bash deploy/ctl.sh health
bash deploy/ctl.sh logs 150
node tools/diag-bundle.js --print --lines 300 | head -80
node -e "const s=require('./logs/status.json');console.log(JSON.stringify({ws:s.wsDiag,keys:s.keyHealth},null,1))"
```

هیچ‌وقت `config.js` را چاپ نکن؛ `runtime/diag-*.txt` امن است (سکرت‌ها ماسک می‌شوند).

---

## راهنمای سریع برای صاحب پروژه (تو)

- اگر مدل گفت «واریز دیده نشد»: `/ws` را ببین. اگر `tonapi 0/1` بود یعنی اشتراک ممپول برقرار نشده و
  دلیلش در همان صفحه نوشته شده است. (برنامه با Toncenter و پولینگ پشتیبان هم کار می‌کند، ولی کندتر.)
- اگر گفت «۲ از ۳»: حالا باید دقیقاً بگوید کدام بخش، با کدام کلید، با چه کدی قطع شده.
- بعد از تست، `node tools/prepare-config.js --print-b64` از همان سرور بگیر و در نمونه‌های Railway
  به‌عنوان `SNIPER_CONFIG_B64` بگذار تا کانفیگ یکی باشد.
