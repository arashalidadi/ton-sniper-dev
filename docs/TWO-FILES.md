# فقط دو فایل، فقط یک دستور

خلاصهٔ همه‌چیز در سه خط:

```bash
git clone --branch arena/89d8054c-ton-sniper-dev <repo> app && cd app
# ۱) config.js را این‌جا بگذار   ۲) .env را این‌جا بگذار   (هر دو در همین سند آمده‌اند)
bash deploy/up.sh
```

`up.sh` خودش: وابستگی‌ها را نصب می‌کند، کانفیگ و `.env` را بررسی می‌کند، برنامه را بالا می‌آورد،
تا `/healthz` سبز شود صبر می‌کند و لینک پنل را چاپ می‌کند. **هیچ گزینه‌ای لازم نیست.**

| دستور | کار |
|---|---|
| `bash deploy/up.sh` | اجرا / ری‌استارت |
| `bash deploy/up.sh status` | وضعیت (پنل، واتچ‌تاور، ولت‌ها) |
| `bash deploy/up.sh stop` | توقف کامل (پنل + واتچ‌تاور، حتی پروسهٔ سرگردان) |
| `bash deploy/up.sh logs 50` | ۵۰ خط آخر لاگ |
| `bash deploy/up.sh fix-shard` | حذف `SNIPER_WALLETS` از `.env` (اجرای همهٔ ولت‌ها) |
| `bash deploy/up.sh reset-env` | ساخت `.env` از نو (بکاپ می‌گیرد) |
| `node tools/preflight.js` | گزارش «آیا درست تنظیم شده؟» |

> اسکریپت‌های قدیمی `./start.sh` و `./stop.sh` در پوشه‌های قبلی **مال نسخه‌های قدیمی‌اند** و با این نسخه
> کار نمی‌کنند (pid قدیمی). پاکشان کن: `rm -f start.sh stop.sh` و از `bash deploy/up.sh …` استفاده کن.

---

## فایل ۱/۲ — `config.js` (سکرت، در گیت نیست)

این فایل **همان چیزی است که داری**؛ نیازی به تغییر ندارد. ساختارش باید این باشد:

```js
const ALL_VERSIONS = ['v3R1', 'v3R2', 'v4R2', 'v5R1'];   // نسخه‌هایی که گوش داده می‌شوند
const WALLETS_24 = [ /* { id: 'W01', mnemonic: '...۲۴ کلمه...' }, ... */ ];
const WALLETS_12 = [ /* { id: 'W39', mnemonic: '...۱۲ کلمه...' }, ... */ ];
const TREASURY   = { id: 'TREASURY', mnemonic: '...', raw: '0:...' };
const DEST       = { mode: process.env.SNIPER_DEST_MODE || 'single', single: TREASURY.raw, pool: [ /* ۶۰ آدرس */ ] };
const TONAPI_KEYS = [ ... ], TONCENTER_KEYS = [ ... ];
module.exports = { /* ... */ WALLETS: [...WALLETS_24, ...WALLETS_12] /* ... */ };
```

چک‌های مهم (با `node tools/preflight.js` خودکار بررسی می‌شوند):

- `module.exports` باید `WALLETS` را بدهد (نه فقط `WALLETS_24`/`WALLETS_12`) — نسخه‌های جدید
  این خط را دارند: `WALLETS: [...WALLETS_24.map(…), ...WALLETS_12.map(…)]`.
- `TREASURY.raw` باید `0:` + ۶۴ کاراکتر هگز باشد.
- اگر `DEST.mode='pool'` است، `DEST.pool` نباید خالی باشد.
- عنوان «۵۶ ولت» یعنی ۳۹ ولت ۲۴ کلمه‌ای + ۱۷ ولت ۱۲ کلمه‌ای؛ پنل همین را نشان می‌دهد.

### چرا پنل «۳۸ ولت» نشان می‌داد؟
چون در `.env` قدیمی، خط `SNIPER_WALLETS` مانده بود (از نصب قبلی). آن متغیر عمداً ولت‌ها را
تقسیم می‌کند و برنامه فقط همان‌ها را می‌بیند. با کانفیگ ۵۶ ولتی و `.env` **بدون** آن خط،
پنل `۵۶ ولت` نشان می‌دهد (تست شد: `/api/status` → `wallets: 56` و لاگ: «پنل: 56 ولت شناخته شد»).

```bash
bash deploy/up.sh fix-shard     # حذف آن خط + راهنما برای اجرای دوباره
node tools/preflight.js         # باید بنویسد: ولت‌ها 56 و «اجرای واقعی» نباشد
```

---

## فایل ۲/۲ — `.env` (تنظیمات همین سرور)

**حداقلِ کافی (کپی کن و ۳ جا را عوض کن):**

```ini
SNIPER_INSTANCE=eu-1
SNIPER_MODE=production
SNIPER_DEST_MODE=pool
PANEL_PORT=8899
PANEL_TOKEN=یک-رشته-تصادفی-حداقل-۱۶-کاراکتر
TG_BOT_TOKEN=123456789:AA...
TG_CHAT_ID=7339707560
TG_POLL=1
CTL_TOKEN=یک-رشته-تصادفی-دیگر
```

توضیح هر خط:

| خط | معنی |
|---|---|
| `SNIPER_INSTANCE` | نام یکتای این سرور (در پیام‌های بات) |
| `SNIPER_MODE` | `production` = مین‌نت · `dev` = تست‌نت |
| `SNIPER_DEST_MODE` | `pool` = برداشت به مقصدهای config (پروداکشن) · `single` = همه به خزانه (تست) |
| `PANEL_PORT` | پورت پنل |
| `PANEL_TOKEN` | توکن لینک `/?token=…` (حداقل ۱۶ کاراکتر) |
| `TG_BOT_TOKEN` / `TG_CHAT_ID` / `TG_POLL` | بات و چت مجاز؛ خالی = بدون بات |
| `CTL_TOKEN` | برای `deploy/ctl.sh` و `/api/ctl` (ناوگان) |

**هیچ چیز دیگری لازم نیست.** `SNIPER_WALLETS`، `SNIPER_TA_KEYS`، `SNIPER_TC_KEYS` را **خالی بگذار**
(فقط وقتی چند سرور داری و می‌خواهی ولت/کلید تقسیم شود). اگر `.env` نباشد، `up.sh` از
`deploy/env.template` می‌سازد و `PANEL_TOKEN`/`CTL_TOKEN` تصادفی و `SNIPER_INSTANCE` = نام هاست می‌گذارد.

---

## چک‌لیست نصب روی سرور تازه (فقط همین)

```bash
# ۰) node 18+
node -v || (curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs)

# ۱) کد
git clone --branch arena/89d8054c-ton-sniper-dev git@github.com:arashalidadi/ton-sniper-dev.git app
cd app

# ۲) دو فایل
cp /path/to/config.js .        && chmod 600 config.js
cp /path/to/.env      .        && chmod 600 .env        # یا اجازه بده up.sh بسازد و بعد ویرایش کن

# ۳) بررسی (اگر قرمز شد، همان متن را بخوان — دقیقاً می‌گوید چه کم است)
node tools/preflight.js

# ۴) اجرا
bash deploy/up.sh
```

خروجی مورد انتظار در لاگ (`logs/stdout.log`) و پنل:

```
تقسیم بین سرورها (SNIPER_WALLETS): …        ← اگر این خط آمد، یعنی shard فعال است (نباید بیاید)
[READY] mainnet — گوش دادن روی N آدرس در 56 ولت
پنل: 56 ولت شناخته شد
```

---

## عیب‌یابی سریع همین سه علامت

| نشانه | علت | درمان |
|---|---|---|
| پنل «۳۸ ولت» / «ولتی تعریف نشده» | `SNIPER_WALLETS` در `.env` مانده یا `config.js` جای دیگری است | `bash deploy/up.sh fix-shard` بعد `bash deploy/up.sh` |
| `./stop.sh` کار نمی‌کند | اسکریپت قدیمی، pid قدیمی | `rm -f start.sh stop.sh` و `bash deploy/up.sh stop` |
| `/healthz` سبز ولی هیچ اعلانی نمی‌آید | `TG_BOT_TOKEN`/`TG_CHAT_ID` خالی | در `.env` پر کن → `bash deploy/up.sh` |
