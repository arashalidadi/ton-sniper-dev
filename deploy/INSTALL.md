# INSTALL.md — نصب روی هر سرور (به‌ویژه سرور دوم کم‌منبع: ۲GB رم / ۲ vCPU)

## ۱) پیش‌نیاز
```bash
# Node.js 18+ (روی سرور دونا: v22.23.4)
node --version
```

## ۲) گرفتن repo و نصب
```bash
# از گیت (توصیه‌شده):
git clone <REPO_URL> ton-sniper-prod
cd ton-sniper-prod
npm install --no-audit --no-fund

# یا کپی مستقیم از مسیر dev همین سرور:
#   rsync -a --exclude node_modules --exclude logs --exclude config.js \
#     /home/duna/wallet/ton-sniper-dev/ /home/duna/wallet/ton-sniper-prod/
#   cd /home/duna/wallet/ton-sniper-prod && npm install --no-audit --no-fund
```

## ۳) config
```bash
cp config.example.js config.js
nano config.js
```
در config.js بگذارید:
- `MODE: 'production'` (فقط مین‌نت)
- سیدهای ولت‌های اصلی در WALLETS_24 / WALLETS_12 (برای هر ولت listen/fire جدا)
- مقصد برداشت: یا `DEST.mode='pool'` با آدرس‌های ساخته‌شدهٔ `npm run gen`، یا single
- کلیدها: همان TONAPI_KEYS / TONCENTER_KEYS (اگر سرور دوم با همین کلیدها شلیک می‌کند،
  سقف‌ها را بین دو سرور تقسیم کنید — مثلاً هر سرور نصف کلیدها — تا 429 نشود)

## ۴) اجرا — دو راه
### راه اول (توصیه‌شده): systemd
```bash
sudo cp deploy/sniper.service /etc/systemd/system/sniper.service
sudo nano /etc/systemd/system/sniper.service   # مسیر WorkingDirectory را اصلاح کنید
sudo systemctl daemon-reload
sudo systemctl enable --now sniper
journalctl -u sniper -f          # لاگ زنده
systemctl status sniper          # وضعیت
```
با systemd: خروج برنامه یا ری‌استارت سرور → ظرف ۱ ثانیه خودش بالا می‌آید؛
حتی اگر شما خواب باشید گوش‌دادن قطع نمی‌شود.

### راه دوم: بدون sudo
```bash
./start.sh       # nohup + pid
./stop.sh
```

## ۵) بررسی سلامت
```bash
node tools/status.js              # ضربان status.json — اگر کهنه شود یعنی مشکل
node tools/state.js               # وضعیت زنجیره‌ای ولت‌ها
node tools/analyze-run.js mainnet # زمان‌بندی واریز→برداشت
```

## ۶) دو سرور هم‌زمان (سپر دوم)
- هر دو سرور همان ولت‌ها را گوش می‌دهند؛ هر دو شلیک می‌کنند؛ اولین پیام روی زنجیره
  برنده است و دومی بی‌اثر — بی‌ضرر.
- اما کلیدها مشترک‌اند: اگر هر دو سرور با همهٔ کلیدها شلیک کنند 429 می‌خورند.
  ⇒ در config هر سرور فقط بخشی از کلیدها (یا نصف سقف‌ها) بگذارید.
  مثال: سرور A: T3/T6/T5؛ سرور B: T4/T1/T7 + نصف کلیدهای Toncenter.

## ۷) گیت
- config.js و seeds-export-*.json در .gitignore‌اند و هرگز به گیت نمی‌روند.
- بعد از هر تغییر کد: `git add -A && git commit -m "..."` و به GitHub خصوصی push کنید.
- روی سرور دوم فقط `git pull` + `npm install`.
