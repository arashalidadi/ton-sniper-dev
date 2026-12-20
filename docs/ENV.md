# متغیرهای محیطی و «چه فایلی روی کدام سرور لازم است»

> این سند جوابِ دو سؤال همیشگی است: **در `.env` چه بگذارم؟** و **آیا باید `config.js` را هم روی سرور آپلود کنم یا فقط `.env` کافی است؟**
> فایل نمونه: [`.env.example`](../.env.example) — ساخت خودکار: `bash deploy/install.sh …`

---

## ۱) جواب کوتاه: `.env` تنها کافی **نیست**

| فایل | چه دارد | در گیت؟ | روی هر سرور لازم است؟ |
|---|---|---|---|
| کد (`src/`, `tools/`, `deploy/`) | منطق برنامه | ✅ بله | با `git clone` می‌آید |
| `config.js` | **ولت‌ها + سیدها، خزانه، کلیدهای TONAPI/Toncenter، مقصدهای pool** | ❌ **نه** (gitignore) | **بله** — بدون آن هیچ ولتی شناخته نمی‌شود |
| `.env` | هویت این نمونه، توکن بات، پورت پنل، `CTL_TOKEN`، حالت مقصد، تقسیم ولت/کلید | ❌ نه (gitignore) | **بله** (اگر خالی باشد، برنامه با پیش‌فرض‌ها بالا می‌آید ولی بات/پنل شخصی‌سازی نشده) |
| `logs/`, `runtime/` | لاگ و pid | ❌ نه | خودکار ساخته می‌شوند |

پس روی سرور تازه: **کد را کلون کن → `config.js` را بگذار → `.env` را بساز → `bash deploy/ctl.sh restart`**.

سه راه گذاشتنِ `config.js` روی سرور تازه:

```bash
# ۱) کپی با scp از سرور/لپ‌تاپی که فایل را دارد
scp config.js user@SERVER:~/sniper/config.js && chmod 600 ~/sniper/config.js

# ۲) از داخل خود ریپو (روی سروری که کانفیگ دارد): رشتهٔ gzip+base64
node tools/prepare-config.js --print-b64        # خروجی را در .env بگذار:
# SNIPER_CONFIG_B64=H4sIA...
# روی سرور مقصد: bash deploy/install.sh …  یا  node tools/prepare-config.js

# ۳) از داشبورد پلتفرم (Railway/Render/Fly): فایل را نگذار، همان SNIPER_CONFIG_B64 را
#    در Variables بگذار (پلتفرم‌ها فایل‌سیستم دائمی ندارند)
```

> ⚠ `config.js` یعنی **همهٔ کلیدهای کیف پول**. هرگز آن را در گیت، تلگرام، یا چتِ مدل نگذار. فقط `scp`/`SNIPER_CONFIG_B64` در متغیرهای پلتفرم.

### کانفیگ قدیمی داری؟
کانفیگ‌های قبل از این نسخه `.env` را نمی‌خواندند (خط `loadDotEnv` نداشتند) و `PANEL`/`LISTEN` نداشتند. یک دستور ارتقا می‌دهد، **بدون دست‌زدن به سید/کلید/خزانه/مقصد**:

```bash
cd ~/sniper && node tools/upgrade-config.js           # بکاپ خودکار: config.js.bak-<ts>
node tools/upgrade-config.js --dry                    # فقط نشان بده چه می‌کند
```

---

## ۲) `.env` مرجع (نمونهٔ واقعی یک سرور)

```ini
SNIPER_INSTANCE=eu-1          # نامی که در پیام‌های بات و /status دیده می‌شود
SNIPER_MODE=production        # production=مین‌نت | dev=تست‌نت
SNIPER_DEST_MODE=pool         # single=همه به خزانه (تست) | pool=مقصدهای واقعی
TG_BOT_TOKEN=123456:AA…       # بات همین سرور (یک بات برای یک نمونه)
TG_CHAT_ID=7339707560         # چت مجاز (فقط همین چت دستور می‌گیرد)
TG_POLL=1                     # ۱=بات به تلگرام وصل شود
PANEL_PORT=8899
PANEL_TOKEN=…                 # خالی = همان مقدار داخل config.js
CTL_TOKEN=…                   # برای «بات ناوگان»: deploy/ctl.sh و /api/ctl
```

### همهٔ متغیرها (به‌ترتیب اهمیت)

| متغیر | پیش‌فرض | کار |
|---|---|---|
| `SNIPER_INSTANCE` | نام هاست | برچسب این نمونه در پیام‌ها/`/status` |
| `SNIPER_MODE` | `production` | `dev` ⇒ تست‌نت (آدرس‌های testnet.tonviewer)، `production` ⇒ مین‌نت |
| `SNIPER_DEST_MODE` | `single` | `single` = همهٔ برداشت‌ها به `TREASURY` · `pool` = `DEST.pool` در کانفیگ |
| `TG_BOT_TOKEN` / `TG_CHAT_ID` / `TG_POLL` | — / — / `1` | بات و چت مجاز؛ `TG_POLL=0` بات را خاموش می‌کند |
| `TG_NOTIFY_BOOT` | `0` | پیام «بالا آمدم» بعد از هر استارت |
| `PANEL_PORT` / `PORT` | `8899` | پورت پنل (روی Railway از `PORT` استفاده می‌شود) |
| `PANEL_TOKEN` | مقدار `config.js` | توکن لینک `/?token=…` |
| `CTL_TOKEN` | خالی | کنترل از راه دور (بات ناوگان، `/api/ctl`)؛ بدون آن، `ctl` کار نمی‌کند |
| `SNIPER_WALLETS` | خالی = همه | تقسیم ولت‌ها بین چند سرور: `W01,W02,W38` |
| `SNIPER_TA_KEYS` / `SNIPER_TC_KEYS` | خالی = همه | تقسیم کلیدها بین سرورها (پخش بار) |
| `SNIPER_TA_MAX_ACCOUNTS` | `60` | سقف account در هر `subscribe_mempool` (کد خودش روی خطای limit نصف می‌کند) |
| `SNIPER_TONAPI_WS` / `SNIPER_TONCENTER_WS` | از `config.js` | override آدرس وب‌سوکت (برای mock/پروکسی) |
| `SNIPER_TRAFFIC` / `SNIPER_TRACE` | خاموش | پنجرهٔ زندهٔ درخواست‌ها / لاگ کامل — **CPU بیشتر** |
| `NODE_OPTIONS` | — | `--max-old-space-size=768` روی سرورهای ۱GB |
| `SNIPER_CONFIG_B64` | — | کانفیگ کامل به‌صورت gzip+base64 (برای پلتفرم‌های بدون فایل‌سیستم) |
| `TIMEOUT`, `FLEET_FILE`, `GIT_COMMIT`… | — | ابزارها/ناوگان؛ به `.env` دست نزن |

---

## ۳) یک بات، چند سرور؟

هر نمونه یک بات و یک چت دارد (`TG_BOT_TOKEN` + `TG_CHAT_ID`). برای دیدن همهٔ سرورها از یک‌جا:
**بات ناوگان** (`tools/fleet-bot.js`) + `deploy/fleet.json` (سرورها و `CTL_TOKEN` هر کدام) → دستور `/fleet`.
جزئیات: [MULTI-INSTANCE.md](MULTI-INSTANCE.md).

---

## ۴) چک‌لیست بعد از ساختن `.env`

```bash
cd ~/sniper
node -e "require('./src/lib/env').loadDotEnv('.env'); const c=require('./config');
console.log('نمونه:',process.env.SNIPER_INSTANCE,'| ولت:',c.WALLETS.length,'| مقصد:',c.DEST.mode,'| کلید:',c.TONAPI_KEYS.length,c.TONCENTER_KEYS.length)"
node tools/selftest.js          # باید «همهٔ تست‌ها سبز» بدهد
bash deploy/ctl.sh restart
curl -s localhost:8899/healthz  # {"ok":true,...}
```

در تلگرام: `/status` · `/ws` · `/events 5` · `/panel`

اگر `config.js` را بعد از بالا آمدن گذاشتی، **ری‌استارت لازم است** (`bash deploy/ctl.sh restart`) چون کانفیگ یک‌بار موقع بوت خوانده می‌شود.
