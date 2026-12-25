# MEMORY — همهٔ خواسته‌ها، تصمیم‌ها و وضعیت پروژه

> **هر مدل/توسعه‌دهنده‌ای که روی این ریپو کار می‌کند، اول این فایل را بخواند.** اینجا همهٔ خواسته‌های کاربر، تصمیم‌های فنی و وضعیت هر مورد ثبت شده است؛ لازم نیست کاربر دوباره توضیح دهد.
> آخرین به‌روزرسانی: ۲۰۲۶‑۱۲‑۱۲ — برنچ: `arena/89d8054c-ton-sniper-dev`.

---

## ۰) قانون‌های ثابت (هیچ‌وقت نقض نشوند)

1. **پروداکشن روی مین‌نت** (`MODE=production` → `NETWORK=mainnet`).
2. **`main` دست نخورد**؛ همهٔ کارها روی `arena/89d8054c-ton-sniper-dev`.
3. **v5R1 نه گوش می‌دهد نه شلیک می‌کند** برای این ولت‌ها — ولی باید per-wallet قابل انتخاب باشد.
4. **هر BOC باید یکتا باشد** (مقصد × کامنت) — شبکه BOC تکراری را رد می‌کند.
5. **فقط مسیر اصلی برداشت TON**؛ جتون/NFT با `WITHDRAW.enabled:false` خاموش (کدش بماند).
6. **سید هرگز در لاگ/چت چاپ نشود**؛ `config.js` در ریپوی خصوصی کامیت شده مجاز است.
7. **تغییرات افزایشی**: هر تغییر باید `tools/selftest.js` سبز بگذارد و مسیر داغ را نشکند.
8. **هیچ انتظار شبکه‌ای در مسیر «شنیدن → اولین شلیک» نیست** (قانون طلایی).
9. پنل باید روی Railway/سرور با `$PORT` و توکن در URL در دسترس باشد.
10. **سیاست کلیدها** (جزئیات: `docs/KEY-POLICY.md`): TONAPI فقط ارسال BOC؛ همهٔ خواندن‌ها
    (seqno، موجودی، جتونی، NFT، پنل) از Toncenter. انتخاب کلید **تصادفی** با سقف واقعی هر کلید
    (کیسهٔ توکن) و سقف کلی خواندن — چون برنامه روی چند سرور/چند نمونه اجرا می‌شود.
11. سقف هر کلید باید **اندازه‌گیری** شود (`node tools/key-audit.js`)، نه حدس از config.
12. هیچ‌چیز متمرکز نباشد: ساخت BOC، پولینگ، و همهٔ تایمرها **جیتر** و **پخش‌شده**.
13. `sendMode = 162` (۱۲۸+۳۲+۲)، امضای بومی OpenSSL، کامنت عددیِ تصادفی — این سه، رفتارِ برندهٔ کدهای قدیمیِ کاربر است.

---

## ۱) خواسته‌ها و وضعیت

| # | خواستهٔ کاربر | وضعیت |
|---|---|---|
| ۱ | برداشت لحظه‌ای از واریز، روی ۳۷ ولت (الان ۳۸) | ✅ |
| ۲ | نسخه‌ها: v3R1 + v3R2 + v4R2 (v5R1 فقط برای ولت‌های تست) | ✅ ۵۶ ولت / ۱۸۶ استخر |
| ۳ | هر BOC یکتا (مقصد چرخشی ۶۰ آدرس × کامنت) | ✅ |
| ۴ | کامنت شبیه کد قدیمی: **عدد تصادفی متفاوت در هر BOC** | ✅ (`COMMENTS.style:'numeric'`, ۸ رقم) |
| ۵ | `sendMode 162` مثل کد قدیمی | ✅ (`BURST.sendMode`) |
| ۶ | سرعت: آماده‌بودن گلوله‌ها، شلیک در چند میلی‌ثانیه | ✅ `_fire` ۰٫۹۶ms، نوشتن ۱٫۴۵ms (اندازه‌گیری‌شده) |
| ۷ | «۱۰۰ درخواست در ۵ms» | ⚠️ ریاضیاتی ناممکن با سقف ۱۰۰/s؛ معیار واقعی «اولین پیام معتبر» است (§۵) |
| ۸ | ارسال مداوم از پنل با نرخ دلخواه برای یک ولت | ✅ بخش «🔁 ارسال مداوم» + `/api/stream` |
| ۹ | اطمینان از اینکه واقعاً همان تعداد در ثانیه ارسال می‌شود | ✅ `tools/verify-rate.js` (اندازه‌گیری مستقل از شمارندهٔ خودِ برنامه) |
| ۱۰ | Toncenter: سقف ۱۰۰ آدرس در هر subscribe | ✅ بخش‌بندی خودکار + چرخش کلید + خودترمیمی |
| ۱۱ | seqno دست نخورد (۰ تا وقتی رقیب برداشته) | ✅ فقط استارت + بازسازی رویدادی؛ بدون polling |
| ۱۲ | seqno از روی استریم (بدون درخواست) | ⏳ `pool.hintSeqno()` آماده؛ منتظر نمونهٔ payload واقعی (`SNIPER_CAPTURE=1`) |
| ۱۳ | تست برداشت روی W38 (خالی و فعال) | ⏳ آماده؛ روی سرور اجرا شود (`docs/ARCHITECTURE.md` §۹) |
| ۱۴ | خزانه = `jacket water … thrive` (v4R2) و حالت single برای تست | ✅ |
| ۱۵ | مقصدها: ۶۰ آدرس چرخشی برای پروداکشن | ✅ (`DEST.pool`؛ با `SNIPER_DEST_MODE=pool`) |
| ۱۶ | داکیومنت کامل + فایل memory | ✅ `MEMORY.md` (همین) + `docs/ARCHITECTURE.md` + `docs/ANALYSIS.md` + `docs/COMPARISON.md` |
| ۱۷ | ریلوی: تمپلیت بدون نیاز به گیت‌هاب | ✅ (تمپلیت از پروژه ساخته می‌شود؛ `docs/RAILWAY.md`) |
| ۱۸ | سینک فورک | ✅ `deploy/sync-fork.sh` (+ `--also-main`) |
| ۱۹ | دیدن درخواست‌ها با HTTP Toolkit | ⏳ مسیر: `NODE_OPTIONS=--require …` (توضیح در §۷) |
| ۲۰ | اجرای پروداکشن روی سرور با همهٔ ولت‌ها | ✅ دستورها در §۶ |
| ۲۱ | سقف کلیدها دقیق تشخیص داده شود (نه حدس) | ✅ `tools/key-audit.js` + `docs/KEY-POLICY.md` |
| ۲۲ | توزیع تصادفی کارها روی کلیدها + سقف واقعی | ✅ `src/lib/keypool.js` (سبد+توکن) در `rpc.js` |
| ۲۳ | TONAPI فقط ارسال، خواندن با Toncenter | ✅ `readRing`/`sendRing`؛ `accInfo` به `getAddressInformation` منتقل شد |
| ۲۴ | هیچ کاری متمرکز در یک لحظه نباشد | ✅ جیتر استخرها/پولینگ + دروازهٔ نرخ |
| ۲۵ | بات تلگرام برای هر نمونه + الارم/تصمیم | ✅ `src/lib/tgbot.js` + بخش `TG` در config؛ رویدادها: قطع WS>30s، شلیک همه‌شکست، ۴۲۹ پیاپی، برد/باخت، کرش، توقف؛ دستورهای `/status /pause /resume /report` |
| ۲۶ | زمین بازی تست‌نت با هزاران سناریو + رقیب قلابی | ⏳ ابزارها آماده (`tools/testnet/` هنوز لازم است)؛ تست‌ها فقط روی سرور ممکن‌اند |
| ۲۷ | یادگیری از برد رقیب | ✅ `src/lib/competitor.js` — ثبت برد/باخت، درصد، میانگین تأخیر رقیب، الگوی ساعتی؛ در `/api/diag` و بات تلگرام |
| ۲۸ | متریک‌ها و رصد (§۴.۶) | ✅ `src/lib/metrics.js` — pool_ready/pool_age_s/fire_latency صدک‌ها/حلقهٔ رویداد/429 کل/heap + هشدار >۳۰۰MB؛ در status.json و `/api/diag` |

---

## ۲) معماری در سه خط

```
چشم  = WS ممپول TONAPI + استریم Toncenter (بخش‌بندی ≤۱۰۰ آدرس)   → فقط می‌بیند
مغز   = وضعیت/seqno/استخر BOC                                    → تصمیم، بدون انتظار شبکه
دست   = _fire: https.request خام روی سوکتِ گرم                    → ~۱ms
```
جزئیات: `docs/ARCHITECTURE.md`.

---

## ۳) تصمیم‌های فنی و دلیلشان

| تصمیم | دلیل (اندازه‌گیری‌شده) |
|---|---|
| امضای ed25519 با OpenSSL به‌جای tweetnacl | ۵٫۶ms → ۰٫۰۳ms؛ بدون آن ۱۱۱ استخر هرگز پر نمی‌شد (`pools=0`) |
| رشتهٔ تخت (Buffer) برای BOC | ۴۲KB → ۱٫۱KB برای هر BOC؛ OOM در ۴۱۴ ثانیه رفع شد |
| حذف axios از مسیر داغ | `https.request` از ۴٫۷ms به ۱٫۲ms |
| سقف ۳۲ سوکت + پیش‌گرم POST هر ۲۰s | با سوکت سرد، فوران ۱۰۰تایی ~۱۰۰ handshake می‌ساخت و پیام اول تا ۱۰۰ms عقب می‌افتاد |
| فرانت‌لود سهم ثانیه (۰٫۵ فوری، بقیه در ۱۲۰ms) | قبلاً سهم هر ثانیه روی ۱۰۰۰ms پخش می‌شد |
| بازسازی seqno در شروع انفجار و روی اولین `state`/`ok` | ۲۴۵ از ۳۰۳ پیام در دیاگ واقعی `state` خوردند = پیام مرده |
| کامنت عددی تصادفی | مثل کدهای قدیمی؛ BOC کوچک‌تر، یکتا با Set چرخشی |
| `sendMode 162` | بیت ۲ = نادیده‌گرفتن خطای فاز اکشن (از کد قدیمی) |
| آدرس مقصد به‌صورت raw (`0:hex`) | همان بایت‌های friendly است؛ در مسیر تشخیص بدون decode/CRC مقایسه می‌شود |
| آدرس‌ها بخش‌بندی ≤۱۰۰ | خطای واقعی provider: `address limit exceeded: 111 > 100` |

---

## ۴) اعداد کلیدی (برای مقایسهٔ آینده)

| سنجه | مقدار |
|---|---|
| ساخت ۳۴۰ BOC | **۱۵۰–۲۰۰ms** |
| `_fire` از رویداد | **۰٫۹۶ms** |
| نوشتن روی سوکت | **۱٫۴۵ms** |
| حافظهٔ هر BOC | ۱٫۱KB |
| heap پایدار (۱۱۴ استخر × ۳۴۰) | ~۴۵–۶۰MB |
| نرخ ارسال (سنجش مستقل) | ۵/s → ۵٫۰۰ ، ۲۰/s → ۲۰٫۰۰ 💯 |
| سقف واقعی با `T6,T4` | ۲۹/s (governor درست clamp می‌کند) |
| سقف Toncenter با `C01,C02` | ۲/s (هر کلید ۱/s — برای نرخ بالاتر کلید بیشتر لازم است) |
| پنل: ۱۰/s برای ۶ ثانیه | **۵۴ درخواست** رسیده به provider |
| درخواست‌های حالت بی‌کاری (قبل) | ۱۱۴ استخر × seqno هر ۵s ≈ **۲۳/ثانیه** + با WS قطع **۳۸/ثانیه** |
| درخواست‌های حالت بی‌کاری (بعد) | seqno هر ۳۰۰s با جیتر ⇒ **۰٫۴/ثانیه**؛ پولینگ برشی ≤۴/ثانیه؛ دروازهٔ خواندن ۵/ثانیه |
| سبد کلید | سقف هر کلید اجرا می‌شود (تست: ۵/ثانیه با ۲ کلید، ۷۰ شلیک در ۲ ثانیه با سقف) |

---

## ۵) چرا «۱۰۰ در ۵ میلی‌ثانیه» معیار نیست

- ۱۰۰ درخواست در ۵ms = **۲۰٬۰۰۰ rps**؛ سقف کلیدهای فعلی ۷۰+۳۰ = **۱۰۰/s**.
- مهم‌تر: آن ۱۰۰ پیام **همان seqno** را دارند؛ شبکه فقط **یکی** را می‌پذیرد.
- معیار درست: **اولین پیام معتبر** با کمترین تأخیر (الان ~۱٫۵ms تا سوکت + RTT) و **بازسازی ۱۵۰ms** اگر seqno کهنه بود.

---

## ۶) دستورهای عملیاتی

### گرفتن برنچ روی سرور (روش درست — یک دستور)
```bash
cd ~/wallet/ton-sniper-prod
./deploy/switch-branch.sh          # بکاپ config + کامیت WIP + سوییچ + npm ci + selftest
```
تقلب‌نامهٔ کامل (`git branch -a`, «staged یعنی هیچ‌جا ذخیره نشده»، خطر overwrite شدن `config.js`): `deploy/GIT-CHEATSHEET.md`

### گرفتن برنچ روی سرور (دستی)
```bash
cd ~/wallet/ton-sniper-prod
git add -A && git commit -m "wip: تغییرات مدل قبلی روی main"   # ذخیرهٔ کار مدل قبلی
git fetch origin +refs/heads/arena/89d8054c-ton-sniper-dev:refs/remotes/origin/arena/89d8054c-ton-sniper-dev
git checkout -b arena/89d8054c-ton-sniper-dev origin/arena/89d8054c-ton-sniper-dev
npm ci --omit=dev && ./stop.sh && npm run selftest
```

### اجرای پروداکشن با همهٔ ولت‌ها و مقصدهای چرخشی
```bash
SNIPER_DEST_MODE=pool ./start.sh          # همهٔ ۳۸ ولت، ۱۱۴ آدرس، ۶۰ مقصد
tail -f logs/stdout.log
node tools/status.js
```

### تست W38
```bash
SNIPER_WALLETS=W38 SNIPER_DEST_MODE=single ./start.sh
```

### سنجش سقف واقعی کلیدها (روی سرور)
```bash
node tools/key-audit.js                 # پله‌پله تا اولین ۴۲۹؛ خروجی = caps واقعی
node tools/key-audit.js --tc C01,C02
```

### سنجش نرخ (بدون شبکه)
```bash
node tools/verify-rate.js 20 10        # ۲۰/s برای ۱۰ ثانیه (TONAPI)
node tools/verify-rate.js 20 10 both   # هر دو سرویس
node tools/bench-burst.js              # رگبار: _fire/https.request/رسیدن
```

### پیدا کردن چت‌آیدی تلگرام
```bash
node tools/tg-setup.js 123456789:AAH...      # تست توکن + پیدا کردن چت‌آیدی + بلوک آمادهٔ env
node tools/tg-setup.js --token 123:AAH --wait 90 --send
```

### ضبط نمونهٔ استریم (برای اتصال seqno)
```bash
SNIPER_CAPTURE=1 SNIPER_WALLETS=W38 ./start.sh   # یک واریز → ۳۰s صبر → ./stop.sh
head -c 4000 logs/ws-sample.jsonl
```

---

## ۷) HTTP Toolkit (دیدن درخواست‌ها)

برنامه از `https.request` خام استفاده می‌کند (نه axios)، پس **پروکسی محیطی کار نمی‌کند**؛
راه درست «Node.js interception» خود HTTP Toolkit است که `http/https` را hook می‌کند:

```bash
# مسیر فایل intercept را HTTP Toolkit خودش نشان می‌دهد
NODE_OPTIONS="--require /path/to/http-toolkit-intercept.js" ./start.sh
# یا فقط ابزار ارسال مداوم:
NODE_OPTIONS="--require /path/to/http-toolkit-intercept.js" \
  node tools/stream.js --wallet W38 --version v4R2 --rate 5 --ep tonapi --keys T6,T4
```
نکته: مقدار `Authorization`/`X-API-Key` در ابزار دیده می‌شود — اسکرین‌شات عمومی نگیر.

---

## ۸) ابهام‌ها/کارهای باز

> **پرامپت آمادهٔ مدل قوی‌تر:** `docs/PROMPT-FOR-STRONGER-MODEL.md` (شامل مرزها، تست‌نت، معیار پذیرش)

1. **نمونهٔ payload استریم** → اتصال `hintSeqno` (حذف آخرین درخواست seqno).
2. **بازبینی تغییرات مدل قبلی روی `main`** (فایل‌های `docs/STAGES.md`, `src/lib/burn.js`, `Dockerfile`, …) — نیاز به push همان `main` تا diff دیده شود.
3. **تست W38** (سناریو A و B).
4. تصمیم دربارهٔ بالا بردن سقف کلید (کاربر گفت فعلاً نه).

---

## ۸الف) ولت‌های تست (۱۸ ولت)
۱۷ ولت ۱۲ کلمه‌ای (`W39…W55`) + یک ۲۴ کلمه‌ای (`W56`)، همه روی **هر چهار نسخه**
(`v3R1·v3R2·v4R2·v5R1`) با `poolTarget: 120`. جدول آدرس‌ها: `docs/TEST-WALLETS.md`.
⚠ این سیدها **عمومی**اند (وکتورهای تست BIP39) — روی مین‌نت پول واقعی نفرست.
ابزارها: `tools/derive-wallets.js` و `tools/config-add-test-wallets.js` (تزریق به config سرور).

## ۸ب) پنجرهٔ زندهٔ درخواست‌ها
پنل → «🔎 پنجرهٔ زندهٔ درخواست‌ها» → روشن/خاموش. متادیتا در `runtime/traffic.jsonl` (سقف ۲MB،
بدون بدنه، بدون ذخیرهٔ دائمی). خاموش = هیچ نوشتنی، هیچ سرباری. جزئیات: `docs/OBSERVABILITY.md` §۶.

## ۸ج) نصب روی هر سرور + کنترل از تلگرام

- `deploy/install.sh`: نصب idempotent — node≥18، کلون/ff، `npm ci --omit=dev`، نوشتن `.env` (600)،
  systemd اگر root بود وگرنه `deploy/run-nohup.sh` (pid در `runtime/pid`)، چاپ لینک پنل/سلامت.
  گزینه‌ها: `--dir --repo --branch --token --chat --instance --port --dest --wallets --no-service --dry`.
- `deploy/ctl.sh <status|panel|restart|update|logs N|health>`: مغز کنترل؛ بات و پنل همین را صدا می‌زنند.
  `update` = `git fetch` + `merge --ff-only` + `npm ci` + `config-add-test-wallets` + ری‌استارت.
- `.env` (در گیت نیست، ۶۰۰): `SNIPER_INSTANCE TG_BOT_TOKEN TG_CHAT_ID TG_POLL PANEL_PORT PANEL_TOKEN CTL_TOKEN SNIPER_DEST_MODE SNIPER_WALLETS NODE_OPTIONS`.
  `src/lib/env.js` می‌خواند و **هرگز env موجود را بازنویسی نمی‌کند**.
- `config.js`: `PANEL.port` از `PANEL_PORT`/`PORT`، `PANEL.token` از `PANEL_TOKEN`، `PANEL.ctlToken` از `CTL_TOKEN`.
- بات هر نمونه (`src/watchtower.js` → `tg.onCommand`): `/status /panel /restart /update /logs /traffic /pause /resume /report /help /id`
  و پیام `🟢 بالا آمدم` بعد از هر استارت (تأیید موفقیت ری‌استارت از راه دور).
  ری‌استارت/آپدیت با `spawn(detached)` اجرا می‌شود تا پروسهٔ فعلی خودش را نکشد.
- پنل: `GET /api/ctl` (تشخیص instance/commit) و `POST /api/ctl` با `{action,arg}` و هدر `x-ctl-token`؛ بدون توکن ۴۰۱.
- ناوگان: `tools/fleet-bot.js` + `fleet.json` (`botToken`,`chatId`,`instances[{name,url,token}]`) →
  `/list /st /panel /restart /update /logs /all status|update`. یک بات، همهٔ سرورها.
- تست آفلاین بات: `TG_API_BASE=http://127.0.0.1:<mock>` (در `tgbot.js` پشتیبانی شد؛ agent فقط برای https).
- `deploy/serve.sh`: پنل (پس‌زمینه، `runtime/panel.pid`) + واتچ‌تاور (پیش‌زمینه) با trap برای بستن پنل.
  **باگ کشف‌شده:** نصب اولیه فقط واتچ‌تاور را بالا می‌آورد و پنل (⇒ `/healthz` و `/api/ctl`) خاموش می‌ماند؛
  الان nohup با `setsid` اجرا می‌شود (PID=PGID) و `ctl.sh restart/stop` با `kill -- -PID` هر دو را می‌بندد.
- **باگ npm:** اسکریپت `package.json` به نام `install` یک lifecycle hook است ⇒ `npm ci` بی‌پایان
  (`code 217`). اسمش `setup` شد + محافظ `npm_lifecycle_event` در `install.sh`.
- تست‌شده end-to-end (سندباکس): نصب از کلون تازه → `.env` ۶۰۰ → پنل `PID … روشن` → `/healthz {"ok":true}`
  → `/api/ctl` بدون توکن ۴۰۱ → `/restart` (nohup) → `/update` از چت (پایین آمد، `npm ci`، برگشت با PID جدید)
  → اجرای دوبارهٔ نصب: کد جدید گرفته شد، `CTL_TOKEN` حفظ شد و **خودش ری‌استارت کرد** (وگرنه کد قدیمی می‌ماند).
- ‏Railway دیگر لازم نیست؛ نصب هیچ پیش‌نیاز اپ‌هوست ندارد.


## ۸د) درب‌های نصب (DEPLOY MATRIX) — یک ریپو، همه‌جا

- **علت شکست اولین دیپلوی Railway:** `config.js` در گیت نیست (سکرت) ⇒ در کلون تازه
  `Cannot find module '../config'`. حل: `tools/prepare-config.js`
  (ترتیب: موجود → `SNIPER_CONFIG_B64` (gzip+base64) → `SNIPER_CONFIG_JSON` → کپی `config.example.js`
  با حذف ولت‌های نمونه ⇒ بالا آمدن با **۰ ولت**). خودکار در `serve.sh`، `railway-entry.sh`، `prestart`.
- `prepare-config --print-b64` ≈ ۲۴–۲۵KB برای کانفیگ ۴۳KB (زیر سقف ۳۲KB متغیرهای پلتفرم).
- فایل‌های درب: `Dockerfile` (کاربر non-root، HEALTHCHECK با fetch، CMD=railway-entry)،
  `docker-compose.yml` (volume برای config/logs/runtime، سقف 0.9CPU/768MB)، `railway.json`،
  `render.yaml`، `fly.toml`، `nixpacks.toml`، `Procfile`، `.env.example`.
- `npm start` = `bash deploy/serve.sh` (قبلاً فقط watchtower ⇒ پنل خاموش). `prestart` = prepare-config.
- **باگ TDZ پنل:** با «۰ ولت» حلقهٔ IIFE هیچ `await`ی ندارد ⇒ `balances.version` قبل از
  `const balances` و `polling` قبل از `let polling` ⇒ ReferenceError و کرش پنل. رفع:
  تعریف `balances` بالاتر + `setImmediate(() => pollTick())`. یک تست CI هم برای همین اضافه شد.
- **باگ خروج بی‌صدا:** همهٔ تایمرها `.unref()` بودند؛ اگر همهٔ سوکت‌ها قطع می‌شدند پروسه با کد ۰
  خارج می‌شد. رفع: `setInterval(() => {}, 30000)` ارجاع‌دار.
- `/api/diag` از قبل وجود داشت (توکن پنل)؛ حالا `x-ctl-token` را هم می‌پذیرد و
  `/api/diag.txt` (متن کامل ماسک‌شده) اضافه شد.
- CI: `.github/workflows/ci.yml` = selftest (18/20/22) + syntax + **docker build/run/healthz** +
  ۰-ولت + ۴۰۱ بودن `/api/ctl`. **نتیجهٔ واقعی روی GitHub: همه سبز** (`e32b9e6`) — یعنی مسیر
  دیپلوی Docker/Railway از داخل CI هم ثابت شد.
- `.github/workflows/railway.yml` (از قبل بود): بدون `RAILWAY_TOKEN` هر push **قرمز** می‌شد
  (شکست‌های واقعی CI را می‌پوشاند) ⇒ حالا فقط notice می‌دهد و رد می‌شود.
- تست ۰-ولت در CI باید *داخل ایمیج* اجرا شود (job بیرونی `npm ci` ندارد).

## ۸ه) دیده‌بانی و عیب‌یابی از راه دور

- `tools/diag-bundle.js` → `runtime/diag-*.txt`: هویت/پلتفرم/نسخه‌ها، منابع، `ctl status`،
  `/healthz`، `status.json`، شکل config (بدون مقدار)، env ماسک‌شده، لاگ‌ها، خطوط خطا، نمونهٔ WS.
- ماسک: `***BOT_TOKEN***`، `***HEX64***`، `token=***`، `TOKEN|KEY|SECRET…=***`، خطوط «mnemonic/سید».
  عمداً فقط خطوط حاوی کلمهٔ سید ماسک می‌شوند (نسخهٔ اول همهٔ جمله‌های ۱۲+ کلمه‌ای را نابود می‌کرد).
- تلگرام: `/diag` → `sendDocument` (multipart دستی در `tgbot.js`) + fallback متنی؛
  ناوگان: `/diag <name>` از `/api/diag.txt` (۲ تکه تا سقف ۴۰۹۶ کاراکتر).
- اندازه‌گیری واقعی (سندباکس): ۱ ولت → peak 102MB / heap 20MB / ~6٪ یک هسته؛
  ۵۶ ولت (۱۸۶ استخر) → peak 131MB / heap 34MB / ~۵۰٪ یک هسته **فقط در گرم‌کردن استخر**.
  جزئیات و جدول تنظیم: `docs/RESOURCE-BUDGET.md`.

## ۸و) پخش‌سازی منابع (خلاصهٔ کد)

`src/lib/pool.js`: یک BOC در هر چرخه + `setImmediate` بین ساخت‌ها، پمپ ۳۰۰ms با جیتر ±۱۵٪
هنگام پر شدن و ~۵۵s وقتی پر است، جیتر شروع هر استخر، عقب‌نشینی تصاعدی روی خطا (سقف ۳۰s)،
خواندن seqno فقط در پمپ. بدون worker_threads — روی ۰.۵ هسته هم امن است.


## ۸ط) انتخاب کلید WS + پایش تحدیدشده (درخواست کاربر — «۲ از ۳ قرمز»)

**گفتهٔ کاربر (خلاصهٔ عین):** چهار نسخه روی Railway نصب است؛ اتصال وب‌سوکت ۲ از ۳ قرمز و درست نمی‌شود.
کلیدهایی که به WS جواب می‌دهند باید مشخص شوند و از بین همان‌ها **تصادفی** انتخاب شود (برای TONAPI و
Toncenter). محدودیت کلیدها دو نوع است: IP-limited (از یک IP محدود، از IP دیگر نه) یا سقف پایین/بالا.
کمترین سقف Toncenter ۱۰ است؛ بعضی کلیدها cap=1 دارند (باید دید آیا اجازهٔ اتصال به ممپول دارند و اگر
بله فقط یک اتصال). دو کلید TONAPI ظاهراً «IP-limited ولی بدون سقف»اند. همهٔ این‌ها باید مستند شود.

**ریشهٔ واقعی «۲ از ۳»:** همهٔ ۱۸۶ آدرس در **یک** `subscribe_mempool` فرستاده می‌شد
(`accounts=a,b,c,…`). اگر provider به‌خاطر تعداد account رد کند، اتصال «وصل» می‌شود ولی اشتراک برقرار
نیست ⇒ شمارنده ۲/۳ می‌ماند و دلیلش هیچ‌جا دیده نمی‌شد.

**پیاده‌سازی:**
- `src/lib/keyhealth.js`: ثبت ok/fail هر کلید به‌ازای کانال (`tonapi-ws`, `toncenter-ws`, …)،
  cooldown تصاعدی (30s→10m، برای کلیدی که هرگز موفق نشده حداکثر 60s)، انتخاب **تصادفی** از بین سالم‌ها،
  fallback تصادفی از همه، ذخیره در `logs/key-health.json` (فقط شناسه — هرگز کلید).
- `src/lib/listen.js`: بخش‌بندی `subscribe_mempool` (`LISTEN.taMaxAccounts`/`SNIPER_TA_MAX_ACCOUNTS`،
  پیش‌فرض ۶۰) و Toncenter (`tcMaxAddrs`, ۱۰۰)؛ هر اتصال کلید سالمِ تصادفی؛ خطای limit ⇒ نصف کردن
  خودکار اندازهٔ بخش (تا ۱۰)؛ `wsTarget` = تعداد کل بخش‌ها؛ `diag()` با دلیل هر اتصال.
- `status.json` حالا `wsTarget`, `wsDiag`, `keyHealth` دارد؛ `node tools/selftest.js` سبز.
- watchtower: کلیدهای WS از **همهٔ** کلیدهای TONAPI/Toncenter ساخته می‌شوند (TORAPI_WS_KEYS فقط
  «اولویت اول» است)، پایش WS هر ۱۵s: ناقص>۶۰s ⇒ اعلان با دلیل هر اتصال؛ بازیابی ⇒ اعلان؛
  دستورهای بات `/ws` و `/events N`.

**تست‌های واقعی (سندباکس، mock WS):**
- mock `wss://…/ta` + `/tc` ⇒ `subscribe` تأیید، انتخاب تصادفی کلید (T6, C29)، واریزِ ۵ TON روی
  W39/v4R2 تشخیص داده شد و پیام `💰 واریز … testnet.tonviewer.com/…` ارسال شد.
- کلید «بد» (subscribe رد) ⇒ `T7: fail=1, lastErr="subscribe: failed to process params: too many accounts"`،
  cooldown ۳۰s، انتخاب‌های بعدی T7 را برنداشتند.
- بخش‌بندی: ۱۸۶ آدرس ⇒ `38 اتصال tonapi (≤5)` + `2 اتصال toncenter` (با `SNIPER_TA_MAX_ACCOUNTS=5`).

## ۸ی) پنل: لینک اکسپلورر + صفحه‌های جدید

- آدرس هر ولت در جدول پنل حالا **لینک کامل** به Tonviewer است (mainnet/testnet) و در تب جدید باز می‌شود.
- `GET /ws` — جدول هر اتصال WS (بخش/کلید/state/کد قطع/دلیل/آدرس‌ها/مدت) + سلامت کلیدها.
- `GET /events` — آخرین رویدادها با مبلغ و لینک Tonviewer (تست شد: deposit 5.0000 TON + withdrawn 412ms).
- نوار لینک در بالای پنل: رویدادها / سلامت WS / healthz.
- «پنل چیزی نشان نمی‌دهد» ⇒ سه علت مستندشده: لاگ شبکهٔ دیگر (`watchtower-mainnet.jsonl` vs testnet)،
  رویداد ثبت‌نشده (WS قطع/ولت در این نمونه نیست)، پنل نمونهٔ دیگر.

## ۸ک) اعلان‌های رویداد (درخواست کاربر)

واریز (`💰` با مبلغ در صورت وجود + لینک)، برداشت موفق (`✅` + مقصد + لینک)، شکست (`⚠️` + لینک + خلاصهٔ رقیب)،
شلیک مجدد، ۴۲۹، WS ناقص/بازیابی. پیام‌ها از بات همان نمونه می‌آیند؛ مسیر داغ دست نمی‌خورد.

## ۸ل) وضعیت فعلی پروژه (برای ادامهٔ کار)

- شاخهٔ کار: `arena/89d8054c-ton-sniper-dev`؛ `config.js` این ریپو روی `mode=production` (mainnet) تنظیم است
  و ۵۶ ولت دارد؛ **W38 ولت تستِ کاربر** است (بین ولت‌ها) و خزانه TON دارد.
- روی Railway چهار نمونه نصب است؛ هر نمونه پنل/بات خودش را دارد؛ هدف نهایی: بات ناوگان + نصب روی
  سرور لینوکسی واقعی کاربر (مسیر ریپو روی سرور: پوشهٔ wallet).
- مدل توسعه‌دهنده به سرور SSH ندارد ⇒ چرخهٔ عیب‌یابی: `/diag` (فایل ماسک‌شده) + `/ws` + `/events` + CI.

## ۹) محدودیت‌های محیط توسعه (سندباکس Arena)

- دسترسی شبکه فقط به GitHub/npm/PyPI؛ **TON در دسترس نیست** (`code=1006`).
- Railway API از سندباکس قابل دسترسی نیست؛ دیپلوی/لاگ فقط از سمت کاربر.
- `node_modules` بین نوبت‌ها حفظ نمی‌شود ⇒ هر بار `npm ci`.
- پس: منطق/بودجه/ساخت BOC/نرخ/رگبار **آفلاین تست می‌شود**؛ RTT و ۴۲۹ واقعی فقط روی سرور.

---

## ۸م) کانفیگ/‌env و نصب روی سرور خام (این دور)

- **`config.js` در گیت نیست** (gitignore). روی هر سرور لازم است؛ `.env` جای آن را نمی‌گیرد.
  سه راه: `scp`، `node tools/prepare-config.js --print-b64` → `SNIPER_CONFIG_B64`، یا داشبورد پلتفرم.
- `tools/upgrade-config.js` (جدید): کانفیگ قدیمی را سازگار می‌کند — `loadDotEnv`، `PANEL` از env، `LISTEN`.
  idempotent، بکاپ می‌سازد، به ولت/کلید/خزانه دست نمی‌زند. تست: کانفیگ ۳۸ ولتی کاربر → selftest سبز.
- `.env` واقعی ساخته شد (۶۰۰): `SNIPER_INSTANCE=eu-1`, `SNIPER_MODE=production`, `SNIPER_DEST_MODE=pool`,
  `TG_BOT_TOKEN`/`TG_CHAT_ID`/`TG_POLL=1`, `PANEL_PORT=8899`, `CTL_TOKEN` تصادفی.
- **`.env` قبلاً در `.gitignore` نبود** — اضافه شد (`.env`, `.env.*`, `!.env.example`) + هوک pre-commit در مستند.
- `deploy/install.sh`: مرحلهٔ ۳٫۵ «کانفیگ» (اگر `config.js` نبود، `prepare-config` + هشدار صریح)،
  و `.env` دیگر بازنویسی نمی‌شود: بکاپ + ادغام (کلیدهای سفارشی مثل `SNIPER_WALLETS`/`SNIPER_MODE` حفظ).
  تست ادغام مستقل انجام شد.
- مستندهای جدید: `docs/ENV.md`، `docs/GITHUB-PRIVATE.md` (فورک خصوصی/mirror/همگام‌سازی/purge تاریخچه)،
  `docs/PROMPT-GLM-TEST.md` (پرامپت تست کامل برای مدل روی سرور: W38 + خزانه، ≤0.01 TON هر ارسال، سقف ۰٫۲، `DEST single`)،
  و `docs/INSTALL-ANY-SERVER.md` §۰ «سرور خام Ubuntu در ۸ دستور».
- کانفیگ آپلودی کاربر = **۳۸ ولت (W01–W38)**؛ کانفیگ داخل ریپو = ۵۶ ولت (W39–W56 تستی). هر دو با کد امروز کار می‌کنند.

## ۸ن) پرامپت «نصب + پروداکشن + تست» (آخرین دور)

- `docs/PROMPT-RUN-PRODUCTION.md` (جدید): سه بخش — الف) سه فایل روی سرور (`~/sniper-secrets/`: config.js،
  PANEL_TOKEN، GITHUB_TOKEN اختیاری) ب) پرامپت کپی-پیست با قوانین سخت (فقط ولت تست W39→W38، ۰٫۰۱ TON هر ارسال،
  سقف ۰٫۲، `--dest single` در پنجرهٔ تست، بدون تغییر کد/سید) ج) چک‌لیست پنل برای خودِ کاربر.
- `deploy/install.sh`: گزینهٔ جدید `--panel-token` (توکن پنل را از فایل بدهد، نه از config).
- پاسخ به سؤال «فقط .env کافی است؟»: نه — `config.js` روی هر سرور لازم است؛ .env فقط هویت/توکن/پورت/مقصد.

## ۸س) bootstrap و اجرای دستی روی سرور کاربر

- `deploy/bootstrap.sh` (جدید): کلون/به‌روزرسانی برنچ + کپی `config.js` از پوشهٔ سکرت (۶۰۰، بکاپ) +
  `upgrade-config` در صورت قدیمی بودن + خواندن `PANEL_TOKEN` از فایل + اجرای `install.sh` +
  تأیید `/healthz`. تست واقعی در سندباکس: کلون→نصب→اجرا→healthz سبز→stop (پورت 18999).
- `install.sh`: `--panel-token` و `--mode` (production|dev) اضافه شد؛ `.env` همیشه `SNIPER_MODE` دارد.
- مسیر کاربر: `~/wallet` با `sniper-secrets/` داخلش ⇒ کلون در `~/wallet/app`، `--secrets ~/wallet/sniper-secrets`.

## ۸ت) «دو فایل + یک دستور» (این دور)

- **علت «۳۸ ولت در پنل»**: `SNIPER_WALLETS` در `.env` قدیمی مانده بود ⇒ پنل/واتچ‌تاور فیلتر می‌کنند.
  با `.env` بدون آن خط: `/api/status` → `wallets: 56` و لاگ «پنل: 56 ولت شناخته شد» (تست شد با کانفیگ خود کاربر).
- `tools/preflight.js` (جدید): گزارش خوانا (شبکه/ولت‌ها/۲۴-۱۲ کلمه/خزانه/مقصد/کلیدها/.env/بات/shard) با کد خروج ۱ روی مانع.
- `deploy/up.sh` (جدید): بدون هیچ فلگ — بررسی دو فایل، ساخت `.env` از `deploy/env.template` (توکن‌های تصادفی)،
  `npm ci`، preflight، اجرا/ری‌استارت (systemd یا nohup)، انتظار `/healthz`، چاپ لینک پنل.
  دستورهای `status|stop|logs|panel|reset-env|fix-shard` هم دارد.
- `deploy/env.template` (جدید): ۹ خط کافی با توضیح؛ بقیه کامنت.
- `deploy/ctl.sh`: `pid_ok`/`kill_tree`/`alive` — PID غیرعددی دیگر `kill: -PID` نمی‌دهد؛ `stop` پروسه‌های
  سرگردانِ همین پوشه را (با `/proc/PID/cwd`) هم می‌بندد و نتیجه را تأیید می‌کند.
- `deploy/install.sh`: `--reset-env`، گزارش کلیدهای حفظ‌شدهٔ `.env` + هشدار `SNIPER_WALLETS`، محافظ PID.
- `deploy/serve.sh`: پورت صریح env بر `.env` اولویت دارد (`PANEL_PORT=9000 bash deploy/up.sh`) و پنل سرگردان را می‌بندد.
- `docs/TWO-FILES.md`: شکل دقیق دو فایل + چک‌لیست ۴ مرحله‌ای + جدول عیب‌یابی (۳۸ ولت / stop.sh / بدون اعلان).

## ۸چ) استخر/seqno/کلیدها/پنل (این دور)

- سؤال‌های کاربر و جواب‌ها در `docs/HOW-IT-WORKS.md` ثبت شد: ۱۸۶ استخر = `Σ(نسخه‌های شلیکی)`,
  هدف ۳۴۰ BOC، ساخت با jitter و `setImmediate` هر ۴ BOC ⇒ ۲۵–۶۰s CPU پخش‌شده.
- seqno: در ساخت استخر یک‌بار از **Toncenter** خوانده می‌شود (صفر جعلی ممنوع)؛ محرک‌های بازسازی:
  `state`/`ok` در ارسال (Throttle ۳۰۰ms)، پایان انفجار، بازخوانی ۵۵s، بازسازی ۴۸۰s، `hintSeqno`.
  دو واریز ۱–۲ ثانیه‌ای: پنجرهٔ تلف ۰٫۳–۰٫۵s؛ «نردبان seqno» پیشنهاد شده ولی پیاده نشده.
- سیاست کلید (تأییدشده در کد): TONAPI = وب‌سوکت ممپول + ارسال BOC؛ Toncenter = seqno/موجودی/خواندن‌ها.
- `src/watchtower.js`: کلیدهای WS = `TONAPI_WS_KEYS` + بقیهٔ `TONAPI_KEYS` (Set، بدون تکرار).
- `tools/panel.js`: موجودی TON از **Toncenter** (`getAddressBalance`، چرخش ۳۲ کلید، fallback TONAPI)؛
  توکن/NFT هر ۳۰ دقیقه و ≤۸ آدرس در تیک (`PANEL.balanceTokenSec`, `balanceTokenPerTick`)؛
  `SNIPER_BALANCE_SEC` برای override؛ `/events` انواع ready/seqno-changed/ws-* را هم نشان می‌دهد و
  اگر خالی بود «چرا» را می‌نویسد (فایل نیست / فقط رویداد غیرمهم + توزیع نوع‌ها).
- تست سندباکس: `/api/status` → `wallets: 56`؛ `/events` با رویداد مصنوعی رندر شد؛ حالت خالی hint داد؛
  `SNIPER_BALANCE_SEC=300` در لاگ پنل «هر 300s» شد.

## ۸ح) اصل «درخواست فقط در بوت» + حافظهٔ زندهٔ آدرس‌ها (این دور)

- `src/lib/addrstates.js` (جدید): نگه‌داشتن seqno/balance/tx هر آدرس از استریم، ذخیره در
  `runtime/addr-state-<net>.json` (debounce ۵s، atomic)، رویدادهای `onSeqno/onBalance/onTx`.
- `listen.js`: `_absorb()` روی هر پیام Toncenter/TONAPI — `seqno`/`balance` مستقیم، و هر تراکنشِ
  خروجی از آدرس ما ⇒ `bumpSeqno(+1)` با dedupe روی هش تراکنش.
- `pool.js`: `applySeqno(n)` — seqno تازه از استریم، بازسازی فوری BOC بدون REST.
- `watchtower.js`: `AddrStates` ساخته و به Listeners داده می‌شود؛ map `raw→pool` و
  `states.onSeqno → pool.applySeqno`؛ `seqnoRecheckMs=0` وقتی `endpoints.toncenterWS` هست؛
  `status.json` حالا `addrState` و `addrKnown` دارد.
- `tools/panel.js`: `mergeAddrState(status)` — موجودی/seqno از استریم (نشان ⚡) بدون REST؛
  REST فقط اسکن اولیه/آدرس بی‌داده. تست: status مصنوعی ⇒ پنل `balance` و `seqno 12` را نشان داد.
- selftest: ۵ بررسی جدید AddrStates (ثبت/تکرار/‎+1/dedupe/اسنپ‌شات).
- `docs/PROMPT-FULL-AUTONOMY.md` (جدید): پرامپت کامل برای مدل روی سرور (نصب→اجرا→تست→گزارش) با قوانین سختِ سکرت/خرج و مرحلهٔ تأیید «درخواست فقط در بوت».

## ۸خ) داشبورد + ردیابی زنده + حساسیتِ «شنیدن→شلیک» (این دور)

- **اصلِ کار برنامه (به گفتهٔ کاربر، هزاربار تکرار شده)**: برای هر آدرس با دقت روی ممپول TONAPI
  و استریم Toncenter گوش بده؛ لحظه‌ای که واریز شنیده شد، **همان لحظه** تعداد زیاد BOC (≈۱۰۰) شلیک کن
  (۷۰ TONAPI + ۳۰ Toncenter) — این باید تقریباً همیشه ببرد. پس هر چیزی که این زنجیره را کند/خراب کند
  (seqno کهنه، کلید اشباع، استخر خالی، تشخیص دیر) بحرانی است.
- BOCها باید با **seqno واقعی همان آدرس** ساخته شوند؛ seqno=0 فقط برای اکانتِ دیپلوی‌نشده.
  حالا منبع seqno اول از `AddrStates` (استریم) است و فقط اگر نبود RPC.
- `tools/panel.js`: صفحهٔ جدید **`/dash`** (سرور-ساید، بدون وابستگی به JS): کارت‌های خلاصه +
  جدول هر (ولت×نسخه) با آدرس کامل کلیک‌پذیر (Tonviewer)، دکمهٔ کپی، موجودی، seqno، وضعیت استخر،
  آخرین فعالیت، جستجو، و رفرش خودکار ۱۰ ثانیه‌ای. لینکش در نوار بالای پنل.
- `src/watchtower.js`: `poolStates` در status.json (s/t/q/r برای هر tag) و `setSeqnoSource`
  برای هر استخر (seqno از حافظهٔ زنده، بدون RPC).
- `src/lib/pool.js`: `setSeqnoSource()` + `_readSeqno()` اول از حافظه، بعد RPC.
- `docs/PROMPT-LIVE-TRACE.md` (جدید): پرامپت «قاب گرفتن» لحظهٔ واریز — روشن‌کردن `SNIPER_TRAFFIC=1`،
  جداول قاب زمانی (ms از deposit)، درخواست/جواب هر کلید، وضعیت seqno استخر، و بستهٔ diag.
- تست: `/dash` با status مصنوعی → ۲۰۰، ۱۰۹KB، W01×۳ نسخه، موجودی 1.5000، استخر 340/340، 186/186.

## ۸د) پرایم استارت + شلیک سایه + پاسخِ «درخواست‌های پس‌زمینه» (این دور)

خواستهٔ کاربر: «اصل سادهٔ برنامه فقط باید برای یک آدرس به بهترین شکل اتفاق بیفتد.» سه چیز کم بود و اضافه شد:

**۱) پرایم استارت (`src/lib/prime.js`)** — تا امروز seqno هر آدرس «اتفاقی» خوانده می‌شد
(هر استخر موقع پر شدن یک درخواست) و موج ۴۲۹ می‌ساخت؛ موجودی هم هیچ‌جا خوانده نمی‌شد
(پنل خالی). حالا: یک `getWalletInformation` به‌ازای هر آدرس (seqno+موجودی+وضعیت با **یک**
درخواست)، فقط در استارت، با کلیدهای کم‌مصرف (`SNIPER_PRIME_KEYS`). فال‌بک برای آدرس خطادار:
`getAddressInformation` + `runGetMethod`. `AddrStates.prime()` **force** است تا اسنپ‌شات کهنه
(seqno=5 در حالی که اکانت نابود است ⇒ ۰) اصلاح شود — همان باگی که شلیک‌ها را `state` می‌کرد.

**۲) seqno فقط از حافظه** — `BocPool.setSeqnoSource` حالا Promise هم می‌پذیرد: پمپ منتظرِ
prime همان آدرس می‌ماند (`states.waitSeqno`)، و بعد از پایان prime بقیه با `abandonWaiters`
آزاد می‌شوند و مسیر RPC معمول می‌آید. نتیجهٔ تست هارنس (۴ آدرس): `getWalletInformation=4`
کل استارت، صفر درخواست seqno از استخرها، استخرها ۴/۴ با `q=0`.

**۳) شلیک سایه (`src/lib/shadow.js`)** — در همان لحظهٔ شنیدن، به‌موازات استخر، `count`
(پیش‌فرض ۱۰) BOC تازه با seqno **حافظهٔ زنده** ساخته و موازی شلیک می‌شود (Toncenter،
قابل تغییر با env). اگر seqno نامعلوم باشد هیچ ارسالی نمی‌کند. `[SHADOW]` در لاگ،
`shadow-summary` در jsonl، و `shadow` در status.json.

**پاسخ به سؤال همیشگی «این درخواست‌های پس‌زمینه چیست؟»** → `docs/STATE-SEQNO.md`:
جدول کامل هر منبع درخواست، پیش‌فرض، و چطور خاموش/کم شود. خلاصه: با WS وصل، seqno
دوره‌ای **صفر** درخواست است؛ عددی که دیده می‌شود معمولاً poll fallback (WS مرده) یا
settle بعد از انفجار است.

**درس مهم:** «صفر به‌عنوان حدس» ممنوع — صفر فقط از `exit_code != 0` یا seqno واقعی ۰.
و seqno هر آدرس هرگز از آدرس دیگر گرفته نمی‌شود.

## ۸ذ) شلیک سایهٔ ممتد + پیشوند کامنت هر اجرا (این دور)

خواستهٔ کاربر: شلیک سایه **هیچ دخالتی** در استخر/تعدادش نکند، ولی به‌محض شنیدن یک جریان
**ممتد** باشد: «۱۰ BOC تازه + ۱۰ ارسال موازی»، بعد بی‌مکث دوباره ۱۰ و ۱۰ — تا پایان پنجره
(پیش‌فرض ۲ ثانیه، قابل تغییر به ۱/۳ ثانیه). با همهٔ کلیدهای provider (تصادفی، بدون تکرار
داخل یک دور) چون با چند اجرا ۲ کلید به سقف می‌خورند.

پیاده‌سازی (`src/lib/shadow.js`):
- `attack(job)` حلقهٔ دوره‌ای: هر دور seqno را از حافظه دوباره می‌خواند، `count` BOC با
  کامنت یکتا می‌سازد، همه را هم‌زمان شلیک می‌کند، و بین دورها فقط `roundGapMs = 1000*count/rps`
  صبر می‌کند. `fire()` (یک دور) برای تست/ابزار باقی ماند.
- `rps = 0` ⇒ خودکار = ۸۰٪ ظرفیت واقعی کلیدهای انتخاب‌شده (هرگز بیشتر از سقف کلیدها)؛
  عدد دستی هم clamp می‌شود. `maxTotal` محافظ کل ارسال هر واریز.
- ۴۲۹ ⇒ آن کلید ۸ ثانیه از چرخش خارج می‌شود (بقیه ادامه می‌دهند).
- اندازه‌گیری هارنس (count=10، ۳۰ کلید): ۱s ⇒ ۵۰ ارسال/۰٫۶s CPU؛ ۲s ⇒ ۹۰ ارسال/۰٫۸s CPU؛
  RSS ثابت ۱۲۲MB. مسیر اصلی همان‌جا ۱۲۰ ارسال با ok کامل — یعنی دخالتی نداشت.

پیشوند کامنت (`src/lib/comments.js`): `CommentSource(cfg, dests, target, runTag)` + `next('pool'|'shadow')`
⇒ `k7f3P-…` برای استخر و `k7f3S-…` برای سایه؛ `runTag` تصادفی هر اجرا (`SNIPER_RUN_TAG` دستی).
`source.tagInfo()` در لاگ استارت، status.json (`runTag`) و `/dash` دیده می‌شود.

درس: «موازی» یعنی مسیر دوم نه از بودجهٔ فرماندار استخر بخورد و نه منتظر آن بماند؛ و هر
ارسال سایه باید با `onSent → burster.registerFired` در اکوی خودی ثبت شود تا واریزِ خودمان
دوباره شلیک راه نیندازد.

## ۸ر) نتیجهٔ تست رقیب واقعی روی تست‌نت (۲۰۲۶-۱۲، کاربر)

سناریو: ولت W38 نسخهٔ **v4R2**، تست‌نت، رقیب = `rivals/rival1.js` با ۱۰ کلید Toncenter.

| نرخ رقیب | نتیجه |
|---|---|
| ۱۰ درخواست در ثانیه (ممتد) | **برنامهٔ ما همیشه برد** |
| ۳۰ درخواست در ثانیه (ممتد) | **برنامهٔ ما ۴ بار از ۵ باخت**، فقط ۱ برد |

برداشت فنی (برای دور بعدی، فعلاً تغییری اعمال نشده):
- رقیب با ۳۰/s همان کلیدهای Toncenter را اشباع می‌کند؛ سهم TC برنامه (BURST.TC_RPS=30)
  با ۴۲۹ خورده می‌شود و مزیت «استخر از پیش‌ساخته» فقط در **مسیر TONAPI** می‌ماند.
- آستانهٔ شکست بین ۱۰ و ۳۰/s است. سه فرضیهٔ قابل تست:
  ۱) جداکردن کلیدهای رقیب از کلیدهای برنامه (تست منصفانه، نه اشباع مشترک)
  ۲) بالا بردن سهم TONAPI/فرانت‌لود در انفجار (TA_RPS، frontloadFrac)
  ۳) بستن زودهنگام انفجار بعد از اولین ok برای آزادکردن کلیدها برای واریز بعدی
- کاربر خودش گفت فعلاً تغییری ندهم؛ فقط ثبت شود.

## ۸ح) دور اصلاح ۲۰۲۶-۱۲ (پس از اجرای پروداکشن کاربر) — چه چیزی و چرا

گزارش کاربر: «تا ولت ۳۵ درست، بعدش هیچ» + «پنل کلاً از کار افتاده» + «بات برداشت فیک گفت»
+ «سایه را خاموش کن».

| # | باگ | ریشه | اصلاح | شاهد |
|---|---|---|---|---|
| ۱ | seqno/موجودی فقط تا ~۳۵ ولت | `Prime.run` با `setTimeout(90s)` نیمه‌کاره می‌بست؛ `failed=0` یعنی بی‌صدا | stall-watchdog + سقف متناسب + ۳ پاس + `runtime/prime-unprimed.json` + لاگ `✅/⚠` | آزمون: ۸۵/۲۶۴ → ۲۶۴/۲۶۴ |
| ۲ | شلیک‌های `state` با seqno کهنه | هیچ‌کس بعد از پاسخ ok، seqno را جلو نمی‌برد | `Burster.onOk` → `states.bumpSeqno(raw,'send-ok',hash)` | تست: onOk فقط روی 200 |
| ۳ | seqno متورم از پیام‌های تکراری WS | `bumpSeqno(..., null)` برای هر pending/confirmed/final | پنجرهٔ dedupe ۱ ثانیه‌ای وقتی هش نیست | تست: دو پیام بی‌هش = +۱ |
| ۴ | «برداشت شد» جعلی | معیار = «موجودی ≤ DUST» | `lib/proof.js`: خروجی واقعی به DEST از استریم یا `getTransactions`؛ وگرنه `withdraw-unverified` | ۷ تست اثبات |
| ۵ | پنل خالی/دکمه‌های مرده | `safeHref` فقط در کد سرور بود، در مرورگر ReferenceError ⇒ کل tick می‌ترکید | تعریف `safeHref` داخل اسکریپت مرورگر | jsdom: قبل «خطا…», بعد ۴ ردیف ولت |
| ۶ | پنل seqno/وضعیت را نشان نمی‌داد | `mergeAddrState` فقط موجودی را merge می‌کرد | افزودن `accStatus` + نمایش seqno/active | تست پنل |
| ۷ | سایه روشن بود و کار را پیچیده می‌کرد | پیش‌فرض `enabled:true` | پیش‌فرض خاموش (`SNIPER_SHADOW=1` برای روشن) | — |
| ۸ | اخطار «مقصد تکیِ خزانهٔ تست» | متن هشدار | حذف شد (به‌خواستهٔ کاربر) | — |

باز است (طبق درخواست کاربر، دست نزدم): یکی‌کردن پنل و داشبورد، و بازبینی اینکه وب‌سوکت
Toncenter واقعاً `pending` می‌دهد یا نه (سند: `docs/STATE-SEQNO.md`).

## ۸ط) تحلیل traffic.jsonl کاربر (Google Drive، ۴۸۴ رکورد، ~۴۵ ثانیه)

منبع: یکی از اجراهای تست‌نت (W38/v4R2، واریز ۰٫۰۱ TON، یک اسپم شلیک).

| وضعیت | تعداد | معنی |
|---|---|---|
| TA POST 406 | 196 | `lite server error -701: cannot apply external message … Failed to unpack account state` |
| TC POST بدون status | 164 | هرگز پاسخ نگرفت (تایم‌اوت/ریست) |
| shadow TC 500 | 49 | `LITE_SERVER_UNKNOWN: … inbound external message rejected` |
| TA 200 | 27 | پذیرفته |
| TC 200 | 1 | پذیرفته |
| timeout / ECONNRESET | 93 / 93 | خطای شبکه |

نتیجه‌گیری‌ها:
- **فلود 406 طبیعی است، نه باگ:** برای ولت `uninit` اولین کپیِ BOC (دارای stateInit) حساب را
  دیپلوی می‌کند و بقیهٔ کپی‌های همان BOC با -701 رد می‌شوند. یعنی ۳۰ ارسال = ۱ موفق + ۲۹ رد.
  عیب اصلی این است که «۳۰ کپی یکسان» ارزش افزوده ندارد؛ ارزش در BOCهای متفاوت/مسیرهای
  متفاوت است (که استخر انجام می‌دهد).
- **مشکل واقعی: لایهٔ شبکه.** ۹۳ تایم‌اوت + ۹۳ ECONNRESET + ۱۶۴ پاسخ‌نگرفته = درهم‌ریختگی
  سوکت‌ها زیر بار. فرضیه: تعداد in-flight از ظرفیت agent/provider بیشتر می‌شود و درخواست‌ها
  در صف ۳۰ ثانیه‌ای می‌مانند. اصلاح بعدی: سقف in-flight، keepAlive با maxSockets متناسب،
  و تایم‌اوت کوتاه‌تر برای شلیک (مثلاً ۴-۶ ثانیه) تا صف پشت سرش آزاد شود.
- پنل همان‌ها را «قرمز» نشان می‌داد؛ حالا با `CAPTURE` می‌شود دقیقاً دید کدام مسیر/کلید.

## ۸ی) دو قابلیت جدید (به‌درخواست کاربر ۲۰۲۶-۱۲)

1. **جعبهٔ سیاه** (`src/lib/capture.js`): hook روی `http/https.request` (axios هم از همین
   رد می‌شود) → هر درخواست/پاسخ در `runtime/capture/*.jsonl`؛ کلیدها ماسک، BOC خلاصه.
   `node tools/capture-bundle.js` → `diag/capture-*.jsonl` (خط اول = خلاصهٔ وضعیت‌ها) و
   چاپ دستور کامیت/پوش. پنل هم `/capture` دارد.
2. **گزارش هر تراکنش** (`onTransaction` در `listen.js`): هر تراکنش دیده‌شده روی آدرس‌های ما
   (ورودی/خروجی، با pending/confirmed/finalized) → لاگ `type:"tx"` + پیام تلگرام
   (`TXREPORT.tg`, `SNIPER_TXREPORT_TG=0` برای خاموشی). dedupe با `raw|hash|lt|dir`.
3. تسویهٔ برداشت بازنویسی شد: شاهد از حافظهٔ استریم در هر تیک بررسی می‌شود (نه فقط وقتی
   موجودی صفر شود) + نگاه زنجیره‌ای هر ۲٬۵ ثانیه + `gone` (۴۰۴) به‌عنوان «حساب نابود شد».

## ۸ی) ۲۰۲۶-۱۲-۱۱ — ریشهٔ باگ «سومین واریز روی v4» (کپچر مین‌نت) و اثباتش با شبیه‌ساز

**علت قطعی:** `sendMode=162` شامل بیت ۳۲ (destroy) است. پیامِ **موفق** حساب را نابود
می‌کند و seqno به **صفر** برمی‌گردد. کد قبلی بعد از هر پاسخ 2xx، seqno را `+۱` می‌کرد.
نتیجه: واریز بعدی روی همان آدرس با `seqno=1` و **بدون `stateInit`** ساخته می‌شد و
provider برای هر شلیک `Failed to unpack account state` می‌داد؛ دقیقاً الگوی کپچر:
۴۴۰ بار ۴۰۶ unpack + ۲۷۰ بار exitcode… روی یک حساب (F9F87AE3…).

**اثبات (داخل سندباکس، بدون تست‌نت):** یک «زنجیرهٔ تقلبی» (`hx/sim.js`، خارج از گیت)
با قوانین واقعی: حساب uninit + پیام بدون init ⇒ ۴۰۶ unpack؛ seqno بدنه ≠ زنجیره ⇒
۴۰۶ exitcode=33؛ `mode&32` ⇒ نابودی و seqno=0. خودِ برنامه (`src/watchtower.js`)
روی آن اجرا شد، سناریوی کاربر (v4R2 → v3R2 → v4R2):

| حالت | نتیجه |
|---|---|
| کد قبل (۹۳c872f) | ۲/۳ — واریز سوم: `ok 0`، همه `state`، هیچ برداشتی |
| کد بعد | ۳/۳ — هر سه واریز در ۰٫۵–۱ ثانیه برداشته شد، حساب به seqno=0 برمی‌گردد |

**تغییرها:** `fire.js` → `destroyMode = sendMode&32`، استخراج `exitcode` از بدنه
(برش ۶۰۰ کاراکتری، قبلاً exitcode بیرون می‌افتاد)، بدنهٔ خطا حتی بدون txreport.
`watchtower.js` → بعد از ok در حالت نابودگر: `setSeqno(0, force)` +
`forceSeqno(0)` + پنجرهٔ ۱۵ ثانیه‌ای «هیچ seqno بالاتری باور نشود». `pool.js` →
`refreshIfChanged(reason,{force})` و `forceSeqno(n)`. سایه فقط با `SNIPER_SHADOW=1`.
