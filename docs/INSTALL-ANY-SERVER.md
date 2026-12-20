# نصب روی هر سروری + کنترل کامل از تلگرام

هدف: روی هر سرور ارزان/رایگانی (VPS، Railway، Render، Fly، …) **یک دستور** بزنی و بعد
همه‌چیز از تلگرام: وضعیت، لینک پنل، ری‌استارت، آپدیت از گیت‌هاب، لاگ، روشن/خاموش‌کردن
پنجرهٔ زنده — بدون SSH.

اگر سرورت Docker دارد یا می‌خواهی روی Railway/Render/Fly دیپلوی کنی، جدول کامل:
👉 [DEPLOY-MATRIX.md](DEPLOY-MATRIX.md) — و برای عیب‌یابی از راه دور: [OBSERVABILITY.md](OBSERVABILITY.md)

---

## ۰) سرور خام Ubuntu (بدون Docker/Railway) — ۸ دستور

ریپو **خصوصی** است، پس کلون با اعتبار انجام می‌شود (Deploy Key یا PAT).

```bash
# ۱) ابزارهای پایه (اگر root نیستی، این‌ها معمولاً از قبل هستند)
sudo apt-get update && sudo apt-get install -y git curl ca-certificates

# ۲) Node 20 (بدون root هم می‌شود: nvm)
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs
node -v    # باید v18+ باشد

# ۳) کلید خواندنِ ریپو (روی سرور ساخته می‌شود، فقط read)
ssh-keygen -t ed25519 -C "sniper-$(hostname)" -f ~/.ssh/id_ed25519 -N ""
cat ~/.ssh/id_ed25519.pub
#   → GitHub → repo → Settings → Deploy keys → Add deploy key (بدون Write access)

# ۴) کلون
git clone --branch arena/89d8054c-ton-sniper-dev git@github.com:arashalidadi/ton-sniper-dev.git ~/sniper
cd ~/sniper

# ۵) ★ کانفیگ (در گیت نیست) — از سرور/لپ‌تاپِ دیگر:
#    scp config.js user@این-سرور:~/sniper/config.js
chmod 600 config.js
node tools/upgrade-config.js || true     # اگر کانفیگ قدیمی بود، env/PANEL/LISTEN اضافه می‌شود

# ۵٫۵) یا همهٔ مراحل ۵ و ۶ با یک دستور:
#   bash deploy/bootstrap.sh --secrets ~/sniper-secrets --dir "$PWD" --instance eu-1 --dest single

# ۶) نصب + .env + اجرای دائمی (بدون root: nohup؛ با root: systemd)
bash deploy/install.sh --token <TG_BOT_TOKEN> --chat <TG_CHAT_ID> --instance eu-1 --port 8899 --dest pool

# ۷) تست
node tools/selftest.js
curl -s localhost:8899/healthz

# ۸) تلگرام: /status  /ws  /events 5  /panel
```

> **بدون `config.js`** برنامه بالا می‌آید ولی «۰ ولت» است (پنل/healthz کار می‌کند، شلیکی نیست).
> راه جایگزین برای پلتفرم‌های بدون فایل‌سیستم: `SNIPER_CONFIG_B64` در Variables.
> جزئیات کامل `.env` و «کدام فایل روی کدام سرور»: 👉 [ENV.md](ENV.md)

---

## ۱) نصب یک‌دستوری

```bash
# روی سرور تازه (Ubuntu/Debian/Alpine — فقط node 18+ و git لازم است)
git clone --branch arena/89d8054c-ton-sniper-dev \
  https://github.com/arashalidadi/ton-sniper-dev.git ~/sniper
cd ~/sniper
bash deploy/install.sh --token 123456789:AAH... --chat 123456789 --instance srv-1
```

یا بدون کلون قبلی:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/arashalidadi/ton-sniper-dev/arena/89d8054c-ton-sniper-dev/deploy/install.sh) \
  --token 123456789:AAH... --chat 123456789 --instance srv-1
```

خروجی آخرش:

```
پنل:   http://<IP-سرور>:8899/?token=<TOKEN>
سلامت: http://<IP-سرور>:8899/healthz
لاگ:   tail -f ~/sniper/logs/stdout.log
✓ نصب تمام شد.
```

چه کرد: وابستگی‌ها، `.env` (توکن بات/چت/پورت/نام نمونه/`CTL_TOKEN`)، و اجرای دائمی
(systemd اگر root بود، وگرنه `nohup` + `deploy/run-nohup.sh`). در پایان **واقعاً تست می‌کند**
که `/healthz` جواب می‌دهد و واتچ‌تاور زنده است.

هر دو پروسهٔ لازم با هم بالا می‌آیند (`deploy/serve.sh`): **پنل** (پورت `PANEL_PORT`) و
**واتچ‌تاور**. اگر یکی بمیرد، ری‌استارت خودکار (systemd) یا `bash deploy/ctl.sh restart`
هر دو را با هم برمی‌گرداند.

### گزینه‌ها

| گزینه | پیش‌فرض | توضیح |
|---|---|---|
| `--dir` | `~/sniper` | محل نصب |
| `--token` / `--chat` | — | توکن بات و چت مجاز (`node tools/tg-setup.js TOKEN`) |
| `--instance` | `hostname-تاریخ` | نام این سرور در پیام‌ها |
| `--port` | `8899` | پورت پنل (`$PORT` هم پشتیبانی می‌شود) |
| `--dest` | `single` | `pool` فقط وقتی مطمئنی (مقصدهای پروداکشن) |
| `--wallets` | همه | مثلاً `--wallets W39,W40` |
| `--ctl-token` | تصادفی | توکن کنترل ناوگان (اجرای دوباره عوضش نمی‌کند) |
| `--panel-token` | مقدار `config.js` | توکن لینک پنل (`/?token=…`) |
| `--no-service` | — | فقط nohup (بدون systemd) |
| `--dry` | — | فقط نمایش، بدون تغییر |

> همیشه اول `--dest single` بگذار تا اولین برداشت‌ها به خزانه برگردد؛ بعد `pool`.

---

## ۲) دستورهای بات (بعد از نصب)

| دستور | کار |
|---|---|
| `/status` | WS، استخرها، heap، نرخ خواندن/ارسال، رقیب، کد در حال اجرا |
| `/panel` | لینک پنل + لینک سلامت (مستقیم در مرورگر باز می‌شود) |
| `/restart` | ری‌استارت سرویس (systemd یا nohup) |
| `/update` | `git pull` → `npm ci` → ری‌استارت؛ گزارش «قبل → بعد» |
| `/logs 50` | ۵۰ خط آخر لاگ |
| `/traffic on` / `/traffic off` | پنجرهٔ زندهٔ درخواست‌ها (بدون سربار در حالت خاموش) |
| `/pause W38` / `/resume W38` | توقف/ادامهٔ یک ولت |
| `/report` | گزارش روزانهٔ رقیب |
| `/help` | همهٔ دستورها |

بعد از هر `/restart` یا `/update`، برنامه پیام `🟢 بالا آمدم — <نام> | کد <sha>` می‌فرستد ⇒
مطمئن می‌شوی واقعاً برگشته.

---

## ۳) یک بات برای همهٔ سرورها (ناوگان)

اگر ۱۰ سرور داری، ۱۰ بات لازم نیست. روی **یک** ماشین (هرجا) این را اجرا کن:

```bash
cat > fleet.json <<'EOF'
{
  "botToken": "123456789:AAH...",
  "chatId": "123456789",
  "instances": [
    { "name": "eu-1", "url": "http://203.0.113.10:8899", "token": "ctl-secret-1" },
    { "name": "us-1", "url": "http://203.0.113.20:8899", "token": "ctl-secret-2" }
  ]
}
EOF
node tools/fleet-bot.js
```

روی هر سرور، توکن کنترل را در `.env` بگذار (`CTL_TOKEN=ctl-secret-1`) و ری‌استارت کن —
یا از اول با `--ctl-token ctl-secret-1` نصب کن (نصب‌کننده آن را چاپ می‌کند).
سپس در همان چت:

```
/list                 همهٔ سرورها + وضعیت
/st eu-1              جزئیات
/panel eu-1           لینک پنل
/restart eu-1
/update eu-1
/logs eu-1 60
/all status           وضعیت همه با هم
/all update           آپدیت همه
```

امنیت: بدون `x-ctl-token` درست، `/api/ctl` جواب ۴۰۱ می‌دهد (تست‌شده). پورت پنل را روی
اینترنت باز بگذار ولی `CTL_TOKEN` را طولانی و تصادفی انتخاب کن.

---

## ۴) آپدیت کردن برنامه (دو راه)

**از بات:** `/update` — همان `git pull` + `npm ci` + ری‌استارت، با گزارش.

**از SSH:**
```bash
cd ~/sniper && bash deploy/ctl.sh update
```

سایر دستورهای خط فرمان:
```bash
bash deploy/ctl.sh status     # همان چیزی که بات می‌گوید
bash deploy/ctl.sh panel
bash deploy/ctl.sh restart
bash deploy/ctl.sh stop
bash deploy/ctl.sh logs 100
bash deploy/ctl.sh health     # JSON سلامت روی پورت پنل
```

---

## ۵) سرورهای «رایگان» — نکته‌های واقعی

- **CPU/رم کم**: `POOL.maxPerPool` را کم کن (مثلاً ۱۲۰) یا ولت‌ها را با `--wallets` تقسیم کن؛
  `NODE_OPTIONS=--max-old-space-size=768` در `.env` هست.
- **IP مشترک/متغیر**: کلیدهای TONAPI که «IP-limited» هستند روی این سرورها محدود می‌شوند؛
  برای هر نمونه کلید Toncenter جدا بگذار (`SNIPER_TC_KEYS`).
- **سرورهای اپ‌هوست (Railway/Render)**: پورت را از `$PORT` می‌گیرند — پشتیبانی شده؛
  ولی فایل‌سیستم موقتی است ⇒ `fleet.json` و `.env` را در Variables همان سرویس بگذار.
- **systemd بدون root نیست**: با `--no-service` نصب کن؛ `run-nohup.sh` ری‌استارت دستی می‌دهد.
  برای ری‌استارت خودکار بعد از کرش: `while true; do bash deploy/run-nohup.sh; sleep 2; done` در `screen`/`tmux`.
- **چند نمونه روی یک سرور**: پورت جدا (`--port 8900`) و پوشهٔ جدا (`--dir ~/sniper-2`).

---

## ۶) چک‌لیست بعد از نصب

- [ ] `curl -s http://IP:8899/healthz` → `{"ok":true,...}`
- [ ] لینک پنل در مرورگر باز می‌شود
- [ ] در تلگرام `/status` جواب می‌دهد و `🟢 بالا آمدم` آمده
- [ ] `/restart` → پیام `🟢 بالا آمدم` دوباره می‌آید
- [ ] `/update` → اگر کد جدیدی نبود: «از قبل به‌روز بود»
- [ ] `/traffic on` → در پنل جدول درخواست‌ها پر می‌شود، `/traffic off` خاموشش می‌کند
- [ ] `bash deploy/ctl.sh status` → خطِ `پنل: PID … | روشن` را نشان می‌دهد

> این مسیر در سندباکس **واقعاً تست شد**: نصب از کلون تازه، `/healthz` سالم، `/api/ctl` بدون
> توکن ۴۰۱، و `/update` از چت ⇒ برنامه پایین آمد، `npm ci` و برگشت (PID جدید، همان commit).
