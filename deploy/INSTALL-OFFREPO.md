# INSTALL-OFFREPO — استقرار از ریپو روی سرور تازه (بدون کپی پوشهٔ dev)

الگوی درست برای توسعهٔ حرفه‌ای: **یک ریپو، چند clone** — هر محیط (dev/prod/سرور جدید) یک clone
تازه از همان ریپو دارد + `config.js` محلی خودش (gitignored، سکرت). هرگز پوشهٔ prod را بین
سرورها rsync نکنید؛ فقط `config.js` و `start.sh`/`stop.sh` منتقل می‌شود.

## ۱) سرور تازه (مثلاً sandbox دیتونا — Ubuntu بدون node/docker)

```bash
# ابزار پایه
apt-get update && apt-get install -y git curl

# Node LTS از tarball (بدون نیاز به xz)
V=$(curl -s https://nodejs.org/dist/index.json | grep -o '"version":"v22\.[0-9]*\.[0-9]*"' | head -1 | cut -d'"' -f4)
curl -fsSL "https://nodejs.org/dist/$V/node-$V-linux-x64.tar.gz" | tar -xz --strip-components=1 -C /usr/local
node -v && npm -v
```

## ۲) کد از ریپو (نه از پوشهٔ dev)

```bash
mkdir -p /opt/ton-sniper-production && cd /opt
# عمومی/توکن‌دار:
curl -fsSL -o tsniper.tar.gz https://github.com/arashalidadi/ton-sniper-dev/archive/refs/heads/main.tar.gz
# (ریپو خصوصی است؛ خطای 401/404 → از ماشین توسعه: git archive --format=tar.gz -o bundle.tgz HEAD و scp)
tar -xzf tsniper.tar.gz -C /opt/ton-sniper-production --strip-components=1
```

## ۳) config.js — فقط از بستهٔ ops (سکرت؛ هرگز در گیت/مرورگر)

```bash
# روی ماشین توسعه (یک‌بار):
mkdir -p ~/ton-sniper-ops
cp /home/duna/wallet/ton-sniper-secrets/config.prod.20261207T055951Z.js ~/ton-sniper-ops/config.js
cp /home/duna/wallet/ton-sniper-prod/{start.sh,stop.sh} ~/ton-sniper-ops/
cp /home/duna/wallet/ton-sniper-dev/deploy/INSTALL-OFFREPO.md ~/ton-sniper-ops/
chmod 600 ~/ton-sniper-ops/config.js
( cd ~/ton-sniper-ops && sha256sum config.js start.sh stop.sh INSTALL-OFFREPO.md > SHA256SUMS )
tar -czf /home/duna/wallet/ton-sniper-ops-$(date +%Y%m%d).tar.gz -C ~/ton-sniper-ops .
# انتقال: scp /home/duna/wallet/ton-sniper-ops-*.tar.gz root@SERVER:/root/

# روی سرور:
mkdir -p /opt/ton-sniper-production
tar -xzf /root/ton-sniper-ops-*.tar.gz -C /opt/ton-sniper-production
chmod 600 /opt/ton-sniper-production/config.js
( cd /opt/ton-sniper-production && sha256sum -c SHA256SUMS )
```

## ۴) نصب وابستگی‌ها و خودآزمایی (بدون شروع خودکار!)

```bash
export PATH=/usr/local/bin:$PATH
cd /opt/ton-sniper-production
npm ci --omit=dev --no-audit --no-fund
node -e "console.log('MODE =', require('./config').MODE)"   # باید production باشد
node tools/selftest.js          # بدون --live — چک config/آدرس/کامنت/بودجه
# شروع فقط با تأیید خودتان:
./start.sh                      # یا: nohup در سناریوهای بدون systemd (مانند sandbox)
```

## ۵) به‌روزرسانی نسخه روی هر محیط (git-only — «ذره‌ذره» ممنوع)

```bash
# توسعه: بعد از هر تغییر
git add -A && git commit -m "..." && git tag -a vX.Y.Z -m "release" && git push origin main vX.Y.Z

# هر محیط (config.js دست‌نخورده می‌ماند):
git fetch --tags
git reset --hard vX.Y.Z
npm ci --omit=dev --no-audit --no-fund
node tools/selftest.js
./stop.sh && ./start.sh
```

## قواعد طلایی

- `config.js` سکرت است: 600، خارج از گیت، فقط با scp/بستهٔ رمزی جابه‌جا شود.
- هرگز از `npx pnpm`/نسخهٔ ناسازگار مدیربسته استفاده نکنید؛ این پروژه npm با package-lock است.
- sandbox دیتونا دیسک موقت دارد — config و سیدها را پس از هر ری‌استارت sandbox دوباره منتقل کنید و نسخهٔ پشتیوان محلی داشته باشید.
- روی سرور دوم با کلیدهای مشترک TONAPI/Toncenter: سقف‌ها را بین سرورها تقسیم کنید تا 429 نشود (INSTALL.md §۶).

## ۵) به‌روزرسانی پروداکشن با تغییرات یک برنچ (بدون merge دردسر)

پروداکشن را با merge/cherry-pick دست نزنید؛ اسکریپت زیر **فقط فایل‌های تغییریافتهٔ** یک برنچ را
با پشتیبان‌گیری و چک سینتکس جای‌گزین می‌کند و `config.js` (سکرت) را هرگز لمس نمی‌کند:

```bash
# روی ماشین توسعه: برنچ را بیاورید
git -C /home/duna/wallet/ton-sniper-dev fetch origin
git -C /home/duna/wallet/ton-sniper-dev checkout arena/89d8054c-ton-sniper-dev
git -C /home/duna/wallet/ton-sniper-dev pull

# نمایش تغییرات (بدون نوشتن) — بعد اعمال + ری‌استارت
bash /home/duna/wallet/ton-sniper-dev/deploy/update-prod.sh --check
bash /home/duna/wallet/ton-sniper-dev/deploy/update-prod.sh --restart
```

- پیش‌فرض‌ها: `--prod /home/duna/wallet/ton-sniper-prod` و `--from /home/duna/wallet/ton-sniper-dev`.
- اگر پروداکشن خودش به origin دسترسی دارد: `bash deploy/update-prod.sh --restart` (برنچ را fetch می‌کند).
- پشتیبان هر اجرا: `logs/deploy-backups/<timestamp>/` — برگشت: `bash deploy/update-prod.sh --restore <timestamp>`.
- اگر در فایل‌ها خطای سینتکس باشد، همه‌چیز خودکار به نسخهٔ قبل برمی‌گردد (پروداکشن خراب نمی‌ماند).
- `config.js` دست نمی‌خورد؛ فقط مقادیر مؤثر `PANEL` را چاپ می‌کند (مثلاً بازهٔ جتون/NFT).
