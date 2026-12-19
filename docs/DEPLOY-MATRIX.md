# راه‌های نصب — همهٔ پلتفرم‌ها، یک ریپو

تصمیم: **ریپوی واحد + چند «درب» نصب.** هر سرور/سرویسی که بگیری، یکی از این درها باز است.
هیچ‌کدام به «از قبل ساختن محیط در پنل اپ‌هوست» نیاز ندارد جز انتخاب خود سرویس.

| # | محیط | روش | فایل مسئول | پنل/`/healthz` |
|---|---|---|---|---|
| ۱ | VPS/Linux (root یا بدون root) | `bash deploy/install.sh --token … --chat …` | `deploy/install.sh` + `serve.sh` | ✅ پورت `PANEL_PORT` |
| ۲ | هر لینوکس با Docker | `docker compose up -d` | `docker-compose.yml` | ✅ `8899` |
| ۳ | Railway | Deploy از GitHub (Dockerfile) | `railway.json` + `Dockerfile` | ✅ `$PORT` |
| ۴ | Railway (بدون Docker/Nixpacks) | Build از GitHub | `nixpacks.toml` | ✅ `$PORT` |
| ۵ | Render | Blueprint | `render.yaml` | ✅ |
| ۶ | Fly.io | `fly launch` / `fly deploy` | `fly.toml` | ✅ |
| ۷ | Koyeb / Northflank / Zeabur / Coolify | Dockerfile یا Nixpacks | `Dockerfile` / `nixpacks.toml` | ✅ |
| ۸ | Heroku-مانند | Procfile | `Procfile` | ✅ |
| ۹ | Cloud Run / Container Apps | `gcloud run deploy --source .` | `Dockerfile` | ✅ (وب‌سوکت هم پشتیبانی می‌شود) |
| ۱۰ | Hugging Face Spaces (Docker) | Docker SDK | `Dockerfile` | ✅ (پلن رایگان می‌خوابد) |
| ۱۱ | Vercel / Netlify Functions | ❌ مناسب نیست | — | تابع سرورلس طولانی‌عمر نیست؛ سوکت و پروسهٔ دائمی لازم است |

---

## نکتهٔ کلیدی: `config.js` در گیت نیست

سیدها و کلیدها در `config.js` هستند و **عمداً** در گیت نیستند (`config.example.js` در گیت است).
هر پلتفرمی که فقط فایل‌های گیت را می‌بیند، بدون یک قدم اضافه با
`Cannot find module '../config'` می‌افتد — **این دلیل شکست اولین دیپلوی Railway بود**.

سه راه (به ترتیب اولویت):

```bash
# ۱) انتقال کانفیگ از سروری که دارد (base64 فشرده، ≈۲۵KB)
node tools/prepare-config.js --print-b64      # خروجی را در Variable بگذار:
#    SNIPER_CONFIG_B64 = <همان رشته>
#    (یا از فایل:  SNIPER_CONFIG_JSON = کل متن config.js)

# ۲) mount کردن فایل در Docker
#    docker-compose.yml  →  ./config.js:/app/config.js:ro

# ۳) هیچ‌کدام: برنامه با «صفر ولت» بالا می‌آید
#    پنل و /healthz کار می‌کنند، شلیک نه — برای تست سالم بودن دیپلوی
```

`tools/prepare-config.js` خودکار در `deploy/serve.sh`، `deploy/railway-entry.sh`
و `prestart` اجرا می‌شود؛ لازم نیست دستی صدا بزنی.

---

## ۱) VPS (روش اصلی، کامل‌ترین)

```bash
git clone -b arena/89d8054c-ton-sniper-dev https://github.com/arashalidadi/ton-sniper-dev.git ~/sniper
cd ~/sniper && bash deploy/install.sh --token <BOT> --chat <ID> --instance srv-1
```

پایان نصب: systemd (اگر root) یا `nohup` با `setsid`، پنل + واتچ‌تاور با `deploy/serve.sh`،
و **تست واقعی** `/healthz` و زنده‌بودن پروسه.

## ۲) Docker روی هر لینوکس

```bash
cp .env.example .env      # TG_BOT_TOKEN / TG_CHAT_ID / CTL_TOKEN / SNIPER_CONFIG_B64
docker compose up -d
docker compose logs -f
```

`restart: unless-stopped` + healthcheck + سقف `0.9 CPU / 768MB` (قابل تغییر).

## ۳) Railway (همان چیزی که قبلاً شکست خورد)

1. GitHub → New Project → Deploy from repo → شاخهٔ `arena/89d8054c-ton-sniper-dev`
2. Railway خودش `railway.json` را می‌خواند: builder=DOCKERFILE، `healthcheckPath=/healthz`، `restartPolicyType=ALWAYS`
3. Variables (Settings → Variables):

```
SNIPER_INSTANCE = railway-1
TG_BOT_TOKEN    = 123456:AAH…
TG_CHAT_ID      = 123456789
CTL_TOKEN       = <تصادفی ۲۴ کاراکتری>
SNIPER_DEST_MODE= single
SNIPER_CONFIG_B64 = <خروجی --print-b64>
NODE_OPTIONS    = --max-old-space-size=512
```

4. Deploy → Logs باید این‌ها را نشان دهد:

```
[config] config.js ساخته شد (SNIPER_CONFIG_B64)
[entry] panel pid=… (PORT=8899)
[entry] watchtower pid=… | RUN_MODE=watchtower
[READY] mainnet — گوش دادن روی … آدرس
```

> اگر `[config] ⚠ این سرور هنوز هیچ ولت واقعی ندارد` دیدی، یعنی `SNIPER_CONFIG_B64` نرسیده.
> اگر `healthcheck` شکست خورد، `/healthz` را در Logs ببین — نه کل اپ.

## ۴–۷) Render / Fly / Koyeb / Zeabur

- **Render**: New → Blueprint → همین ریپو (`render.yaml`). سکرت‌ها را در داشبورد (`sync: false`).
- **Fly**: `fly launch --no-deploy` (از `fly.toml` استفاده می‌کند) → `fly secrets set …` → `fly deploy`.
- **Koyeb/Northflank/Zeabur/Coolify**: نوع سرویس = Docker، پورت = `PORT`، health = `/healthz`،
  همان Variables بالا.
- **Cloud Run**: `gcloud run deploy sniper --source . --port 8899 --allow-unauthenticated` — وب‌سوکت پشتیبانی می‌شود،
  ولی «حداقل نمونه = ۱» بگذار وگرنه سرد می‌شود.

## ۸) بدون Docker (Nixpacks / Procfile)

`nixpacks.toml` و `Procfile` هر دو `bash deploy/serve.sh` را اجرا می‌کنند ⇒ پنل هم بالا می‌آید
(قبلاً فقط `src/watchtower.js` اجرا می‌شد و پنل خاموش می‌ماند).

---

## واقعیت سرورهای رایگان (بدون تعارف)

| سرویس | رایگانِ دائمی؟ | مشکل واقعی برای این پروژه |
|---|---|---|
| Railway | ❌ (ترایال/۳۰ روز، ایمیل معتبر) | مناسب تست؛ برای ۲۴/۷ پولی می‌شود |
| Render free | ⚠ خواب بعد ۱۵ دقیقه | با خواب، سوکت قطع و فرصت از دست می‌رود |
| Fly.io | ⚠ ترایال/کردیت | برای دائمی باید کارت بگذاری |
| Koyeb free | ⚠ ۱ سرویس کوچک | می‌خوابد؛ برای یک نمونهٔ کم‌مصرف قابل قبول |
| Oracle Cloud Always Free | ✅ (واقعاً دائمی) | ثبت‌نام سخت، ARM ۴ هسته/۲۴GB — بهترین رایگان |
| Hetzner CX22 | 💰 ~€۴/ماه | پایدارترین گزینه برای ۱۰ نمونه |
| Google Cloud Run | ⚠ سهمیهٔ ماهانه | سردشدن/سهمیه؛ باید min-instance بگذاری |
| HF Spaces (Docker) | ⚠ می‌خوابد | فقط دمو/تست |
| Vercel | ❌ | سرورلس؛ سوکت و پروسهٔ دائمی ندارد |

نتیجهٔ عملی: **یک VPS ارزان یا Oracle Always Free** برای نمونهٔ اصلی + چند نمونهٔ رایگان
(Koyeb/Render) برای پخش ولت‌ها؛ همه از یک بات ناوگان کنترل می‌شوند.

---

## تقسیم بار بین چند سرور

```bash
# سرور ۱: نیمی از ولت‌ها
bash deploy/install.sh --wallets W1,W2,…,W28 --instance srv-1 --port 8899
# سرور ۲: نیم دیگر + پورت دیگر
bash deploy/install.sh --wallets W29,…,W56 --instance srv-2 --port 8900
```

قواعدی که باید رعایت شود:
- هر ولت فقط روی **یک** سرور (دو نمونهٔ هم‌زمان روی یک ولت = شلیک تکراری/seqno خراب).
- کلیدهای API بین سرورها پخش شوند؛ کلیدهای «IP-limited» روی سرور با IP ثابت.
- `SNIPER_DEST_MODE=single` برای تست، `pool` فقط وقتی مطمئنی.

---

## چک‌لیست بعد از هر دیپلوی (۶۰ ثانیه)

```bash
curl -s https://<host>/healthz                 # {"ok":true,...}
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<host>/api/ctl  # باید 401 باشد
curl -s -H "x-ctl-token: <CTL_TOKEN>" -X POST -H 'content-type: application/json' \
     -d '{"action":"status"}' https://<host>/api/ctl | head -5
```

در تلگرام: `/status` (و پیام `🟢 بالا آمدم` بعد از دیپلوی).
