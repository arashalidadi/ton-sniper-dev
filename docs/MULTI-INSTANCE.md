# چند نمونه / چند سرور — و راه‌اندازی روی Railway

این فایل جواب سه سؤال تکرارشده است:
1. چرا توکن Railway در Secrets «وجود ندارد» و اکشن دیپلوی اجرا نمی‌شود؟
2. فورک قبلی از دست رفت؛ از صفر چطور؟
3. چطور چند «محیط شبیه Railway» داشته باشیم و کلیدها را بینشان پخش کنیم؟

---

## ۱) سه نوع توکن Railway (ریشهٔ مشکل)

| پیشوند توکن | نوع | کجا ساخته می‌شود | برای چه |
|---|---|---|---|
| `rlwy_proj_…` | **Project Token** | Project → Settings → Tokens | فقط همان پروژه؛ برای `railway up` در CI |
| `rlwy_…` (بدون proj) | Account/Team Token | Account Settings → Tokens | دسترسی وسیع‌تر، CLI |
| `RAILWAY_TOKEN` در Secrets | همان رشته | GitHub → Settings → Secrets → Actions | خوانده‌شده توسط workflow |

علت «در Secrets وجود ندارد / دیپلوی نمی‌شود» در عمل یکی از این‌هاست:
- سکرت در **ریپوی اشتباه** ثبت شده (فورک/اکانت دیگر) — Actions همان ریپویی را می‌خواند که workflow در آن است.
- سکرت در **Environment** ثبت شده، نه **Repository secret** (یا برعکس: workflow از `environment:` استفاده می‌کند).
- توکن Project Token است ولی workflow می‌خواهد **سرویس** را حدس بزند؛ باید `RAILWAY_SERVICE` هم ست شود.
- توکن منقضی/revoke شده یا پروژه حذف شده.
- نام سکرت با workflow نمی‌خواند (`RAILWAY_TOKEN` در برابر `RAILWAY_API_TOKEN`).

**تست سریع بدون گیت‌هاب:**
```bash
RAILWAY_TOKEN=rlwy_proj_xxx railway up --service ton-sniper --detach
```
اگر این کار کرد، توکن سالم است و مشکل فقط سمت Secrets/workflow است.

> ⚠ هر توکنی که در چت/اسکرین‌شات آمده را **revoke** کن و یکی تازه بساز.

---

## ۲) سکرت‌های لازم برای دیپلوی خودکار

Repository → Settings → Secrets and variables → **Actions**:

| نام | مقدار |
|---|---|
| `RAILWAY_TOKEN` | `rlwy_proj_…` |
| `RAILWAY_SERVICE` | نام سرویس در Railway (مثلاً `ton-sniper`) |
| (اختیاری) `RAILWAY_ENVIRONMENT` | `production` |

بعد Actions → workflow «railway» → Run workflow. اگر لاگ گفت `RAILWAY_TOKEN تنظیم نشده`، یعنی همان سکرت در دسترس آن job نیست.

**نکتهٔ مهم:** Railway می‌تواند بدون GitHub هم دیپلوی کند (از CLI یا از Docker image). برای این پروژه ساده‌ترین راه پایدار: `railway up` از روی سرور، یا VPS + Docker (بخش ۴).

---

## ۳) فورک از دست رفته — از صفر

```bash
# روی اکانت گیت‌هابی که برنچ توسعه رویش است، فورک بگیر (UI → Fork)
git clone https://github.com/<account>/ton-sniper-dev.git
cd ton-sniper-dev
git switch -c arena/89d8054c-ton-sniper-dev origin/arena/89d8054c-ton-sniper-dev
npm ci --omit=dev && npm run selftest
```
سپس در Railway: New Project → Deploy from GitHub repo → همان فورک.
اگر می‌خواهی همیشه با upstream هم‌گام بماند: `./deploy/sync-fork.sh` (یا `--also-main`).

> فورک‌های خصوصی که دو بار پاک شوند، commit history را از دست می‌دهند ولی **برنچ روی upstream** سالم می‌ماند — پس همیشه از upstream فورک بگیر، نه از فورک قبلی.

---

## ۴) چند نمونه، بدون دردسر (ترتیب پیشنهادی)

| گزینه | مناسب برای | نکته |
|---|---|---|
| **VPS + Docker** (`docker compose` با چند سرویس) | چند نمونه، کنترل کامل، هزینه کم | IP سرور ثابت است (کلیدهای «IP-limited» TONAPI اینجا معنا دارند) |
| Railway (چند سرویس در یک پروژه) | راه‌اندازی سریع | هر سرویس Variables جدا؛ فقط `PORT` را خودش می‌دهد |
| Render / Fly.io | جایگزین Railway | همان مدل env؛ Fly برای چند منطقه خوب است |
| Vercel | ❌ | برای این برنامه (پروسهٔ همیشه‌بیدار + WebSocket) مناسب نیست |

### تقسیم کلیدها بین نمونه‌ها (مهم)
```bash
# نمونهٔ ۱
SNIPER_INSTANCE=eu-1  SNIPER_KEYS=T6,T4     SNIPER_TC_KEYS=C01,C02
# نمونهٔ ۲
SNIPER_INSTANCE=us-1  SNIPER_KEYS=T5        SNIPER_TC_KEYS=C03,C04,C05
```
- `SNIPER_KEYS`/`SNIPER_TC_KEYS` = شناسهٔ کلیدهای همان نمونه (بقیه دست‌نخورده می‌مانند).
- `KEY_POLICY.readRps` را بین نمونه‌ها تقسیم کن (۲ نمونه ⇒ `readRps: 2`).
- `SNIPER_WALLETS=W01,W02` (یا `SNIPER_WALLETS=W38`) برای تقسیم ولت‌ها.
- بات تلگرام و `SNIPER_INSTANCE` هر نمونه جدا ⇒ می‌دانی کدام پیام از کدام سرور است.

### نمونه‌سازی روی یک VPS
```bash
# docker-compose.yml (خلاصه)
services:
  sniper-eu1:
    build: .
    env_file: .env.eu1          # TG_BOT_TOKEN، SNIPER_INSTANCE، SNIPER_KEYS، …
    ports: ["8899:8899"]
    restart: unless-stopped
  sniper-us1:
    build: .
    env_file: .env.us1
    ports: ["8900:8899"]
```
`config.js` را در image بگذار (همان کانفیگ پروداکشن) و تفاوت‌ها را با env بده.

---

## ۵) اکانت‌های ایمیلی موقت (هشدار)

Railway/Render با ایمیل موقت (temp mail) اکانت را **سسپند** می‌کنند (همان چیزی که دیدی).
اگر چند محیط می‌خواهی: ایمیل دامنهٔ خودت (catch-all) یا یک VPS با چند نمونه — نه اکانت‌های temp-mail.

---

## ۶) چک‌لیست هر نمونهٔ جدید

- [ ] `SNIPER_INSTANCE` یکتا
- [ ] کلیدها و `readRps` تقسیم‌شده (بدون اشتراک کامل)
- [ ] `SNIPER_WALLETS` مشخص (کدام ولت‌ها روی این نمونه گوش می‌دهند)
- [ ] بات تلگرام همان نمونه
- [ ] `curl -s $URL/healthz` جواب ۲۰۰ بدهد و `?token=` پنل باز شود
- [ ] `SNIPER_DEST_MODE=single` برای تست اول؛ بعد `pool`
