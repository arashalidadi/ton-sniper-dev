# دیپلوی روی Railway (و هر سرور دیگری) — با Docker

هدف: **همان مخزن، همان کد، همان `config.js`**؛ تفاوت سرورها فقط با چند متغیر محیطی.
پنل روی دامنهٔ Railway بالا می‌آید و همه‌چیز از Logs قابل دیدن است.

---

## ۰) چه چیزی در مخزن آماده شده

| فایل | کار |
|---|---|
| `Dockerfile` | تصویر پروداکشن (`node:22-slim`، `npm ci --omit=dev`، پوشه‌های `logs/runtime`) |
| `deploy/railway-entry.sh` | نقطهٔ ورود: `watchtower` در فورگراند + `panel` روی `$PORT` (بدون nohup) |
| `railway.json` | بیلد از Dockerfile، healthcheck روی `/healthz`، ری‌استارت `ALWAYS` |
| `.dockerignore` | `node_modules`، `logs`، `runtime`، بکاپ‌ها، `.git` وارد ایمیج نمی‌شوند |
| `.github/workflows/railway.yml` | (اختیاری) هر push → `railway up` با `RAILWAY_TOKEN` |
| `config.js` | کانفیگ کامل، **کامیت‌شده** (مخزن خصوصی) — بدون آن خطای `Cannot find module '../config'` |

---

## ۱) راه سریع (Integration خود Railway — پیشنهادی)

1. ریپو را در اکانت گیت‌هاب **Fork** کن (یا همین ریپو را وصل کن).
2. Railway → **New Project** → **Deploy from GitHub repo** → ریپوی خودت را انتخاب کن.
3. در سرویس: **Settings → Source → Branch** را روی
   `arena/89d8054c-ton-sniper-dev` بگذار (همان برنچی که توسعه رویش انجام می‌شود).
4. **Settings → Networking → Generate Domain** → یک دامنهٔ `https://…` می‌گیری.
   پنل همان‌جاست: `https://<domain>/?token=<PANEL.token از config>`
5. تمام. هر `git push` روی آن برنچ → بیلد خودکار → ری‌استارت.

> healthcheck روی `/healthz` است (بدون توکن، سبک). اگر جواب نداد یعنی پنل/پروسه بالا نیامده.

## ۲) راه CLI/Action (بدون Integration)

```bash
# یک‌بار روی ماشین خودت
npm i -g @railway/cli
railway login                       # یا RAILWAY_TOKEN=… railway up
railway link                        # انتخاب پروژه/سرویس/محیط
railway up --service ton-sniper     # همین پوشه را بیلد و دیپلوی می‌کند
```
برای خودکارسازی: `RAILWAY_TOKEN` را در GitHub → Settings → Secrets بگذار؛
workflow `.github/workflows/railway.yml` بقیه را انجام می‌دهد.

---

## ۳) متغیرهای محیطی (Variables)

| متغیر | پیش‌فرض | کار |
|---|---|---|
| `PORT` | پلتفرم می‌دهد | پنل روی همین پورت گوش می‌دهد (در `tools/panel.js` استفاده می‌شود) |
| `SNIPER_MODE` | `production` (در Dockerfile) | `production`=مین‌نت، `dev`=تست‌نت |
| `SNIPER_WALLETS` | (همه) | **تقسیم بین چند سرور**: `W01,W02,W03` — این نمونه فقط همین‌ها را گوش می‌دهد/شلیک می‌کند |
| `PANEL_OFF` | `0` | `1` = پنل اجرا نشود |
| `RUN_MODE` | `watchtower` | `stream` = اجرای ابزار تست `tools/stream.js` |
| `STREAM_ARGS` | — | آرگومان‌های stream، مثل `--wallet W01 --version v4R2 --rate 100 --secs 0` |

نمونه برای سه سرور (سه سرویس روی همان پروژه یا سه اکانت):

```
سرور ۱:  SNIPER_WALLETS=W01,W02,…,W13
سرور ۲:  SNIPER_WALLETS=W14,…,W25
سرور ۳:  SNIPER_WALLETS=W26,…,W37
```

- هر ولت فقط در **یک** سرور باشد (دو نمونه روی یک ولت = شلیک تکراری و دوبل‌شدن درخواست‌ها).
- کلیدهای TONAPI/Toncenter در `config.js` مشترک‌اند؛ اگر چند سرور با هم شلیک کنند،
  سقف کلیدها بین سرورها **تقسیم نمی‌شود** ⇒ برای چند سرور، یا کلیدها را بین configها
  پخش کن (هر سرور کلید خودش) یا شلیک هم‌زمان چند سرور را انتظار نداشته باش.

---

## ۴) منابع: واقعیت تلخ سرورهای کوچک

پارامترهای سنگین و راه‌حل:

| پارامتر | اثر روی CPU | پیشنهاد برای Railway |
|---|---|---|
| `STABILITY.POOL.activeMs` | با ۷۴ استخر (۳۷ ولت × ۲ نسخه): `40000` ≈ **۵ هسته**، `480000` ≈ **۰.۴ هسته** | `480000` |
| تعداد ولت در هر نمونه | خطی | `SNIPER_WALLETS` را تقسیم کن |
| `tools/stream.js` (حالت `chain`) | هر ۱۰۰ پیام/ثانیه ≈ ۰.۵ هسته (v3R1/v3R2) تا ۱ هسته (v4R2) | برای تست: `--mode load` یا `--rate 20` |
| `BURST.TA_RPS/TC_RPS` | فقط لحظهٔ واریز | دست نزن |

قاعدهٔ سرانگشتی: **۱ هسته ↔ ۳۰۰ BOC v4R2 در دقیقه** برای بازسازی استخر.
اگر پلن Railway یک هسته است، یا `activeMs` را بالا ببر یا ولت‌ها را بین چند سرویس پخش کن.

---

## ۵) دیدن نتیجه (Logs و پنل)

- **Deploy Logs** در Railway = همان stdout برنامه: بنر، `[READY]`، `[HIT]`، `[FIRE]`، `[SEC]`.
- پنل: `https://<domain>/?token=…` — وضعیت WS، استخر BOC، لاگ زنده، برداشت دستی (غیرفعال).
- `/healthz` → `{"ok":true,"ws":1,...}` (اگر `ws:0` بود یعنی هر دو سوکت مرده‌اند → پولینگ پشتیبان).

## ۶) ابزار تست بار روی همان ایمیج

```bash
# یک سرویس جدا (یا همین سرویس با RUN_MODE=stream) — ۱۰۰ درخواست در ثانیه به یک مقصد
RUN_MODE=stream STREAM_ARGS="--wallet W01 --version v3R2 --dest-index 0 --rate 100 --secs 60"
```
خروجی: `[SEC] sent=100 ok=… 429=… state=… | built=… reservoir=… | cpu≈…% rss=…MB`
- `--mode chain` (پیش‌فرض): هر BOC با seqno بعدی → تراکنش واقعی (نیاز به موجودی/گاز).
- `--mode load`: BOCها یک‌بار ساخته و چرخشی فرستاده می‌شوند → تقریباً صفر CPU (تست نرخ/شبکه).

> ⚠ اگر `watchtower` هم روشن باشد، هر دو از یک سقف کلیدها مصرف می‌کنند؛ برای تست دقیق
> `PANEL_OFF`/سرویس جدا یا اول `./stop.sh` روی VPS.
