# تقلب‌نامهٔ گیت برای سرور (چند برنچ، چند clone)

هدف: هیچ‌وقت کارِ یک مدل/تغییر دیگر گم نشود و `config.js` سرور هم پاک نشود.

---

## ۱) دیدن همهٔ برنچ‌ها

```bash
git branch -vv                  # برنچ‌های محلی + کامیت آخر + upstream
git branch -a                   # محلی + ریموت (origin/...)
git ls-remote --heads origin    # هرچه روی گیت‌هاب هست، بدون fetch
git log --oneline --graph --all --decorate -25   # نمودار همهٔ برنچ‌ها
```
در VS Code: پایین-چپ (نام برنچ) را بزن → لیست کامل؛ یا `Ctrl+Shift+P` → `Git: Checkout to…`.

**نکتهٔ مهم:** `git fetch origin <branch>` فقط `FETCH_HEAD` می‌سازد و برنچِ ردیاب **نمی‌سازد**؛
برای دیدنش در `git branch -a` باید `git fetch origin --prune` بزنی.

---

## ۲) «staged» یعنی هیچ‌جا ذخیره نشده

`git status` که `Changes to be committed` نشان می‌دهد، یعنی فایل‌ها فقط در **index محلی** هستند —
نه در هیچ کامیتی، نه روی گیت‌هاب. اگر برنچ عوض کنی، همراهت می‌آیند و اگر `reset` کنی، می‌پرند.

بنابراین ترتیب درست همیشه این است: **کامیت → بعد سوییچ**.

---

## ۳) یک دستور، همه‌چیز (پیشنهادی)

```bash
cd ~/wallet/ton-sniper-prod
./deploy/switch-branch.sh            # → arena/89d8054c-ton-sniper-dev
# یا هر برنچ دیگر:
./deploy/switch-branch.sh other-model-wip
```
این اسکریپت:
1. از `config.js` بکاپ می‌گیرد: `~/ton-config.<تاریخ>.bak` (بیرون از ریپو)
2. هر تغییر ذخیره‌نشده را روی شاخهٔ `wip-<برنچ فعلی>-<تاریخ>` **کامیت** می‌کند (گم نمی‌شود)
3. `git fetch origin --prune` و رفتن روی برنچ هدف (اگر محلی واگرا بود، شاخهٔ تازه از origin می‌سازد)
4. `config.js` سرور را برمی‌گرداند و با `git update-index --skip-worktree` از دید git پنهانش می‌کند
5. `npm ci --omit=dev` + `./stop.sh` + `npm run selftest`

> اسکریپت خودش را اول به `/tmp` کپی می‌کند؛ چون سوییچ برنچ فایلِ untracked داخل ریپو را حذف می‌کند و اجرا نصفه می‌ماند.

### اگر دستی می‌خواهی
```bash
cp config.js ~/ton-config.$(date +%F-%H%M).bak      # ۱) بکاپ کانفیگ
git switch -c wip-$(git rev-parse --abbrev-ref HEAD)-$(date +%s)   # ۲) شاخهٔ WIP
git add -A && git commit -m "wip: تغییرات مدل قبلی"               # ۳) کامیت (ذخیره)
git push -u origin HEAD                                            # ۴) اختیاری: پوش
git switch main                                                    # ۵) برگرد
git fetch origin --prune
git switch -c arena/89d8054c-ton-sniper-dev origin/arena/89d8054c-ton-sniper-dev
cp ~/ton-config.*.bak config.js                                    # ۶) کانفیگ سرور
```

---

## ۴) خطر `config.js`

در برنچ توسعه، `config.js` **در گیت ترک می‌شود** (برای دیپلوی Railway) ولی در `main` ترک نمی‌شد.
یعنی موقع سوییچ، گیت می‌خواهد نسخهٔ خودش را بیاورد:

- اگر پیام داد `The following untracked working tree files would be overwritten by checkout: config.js`
  → اول `cp config.js ~/config.bak && mv config.js config.js.old` بعد سوییچ، بعد `cp ~/config.bak config.js`
- بعد از سوییچ، `git update-index --skip-worktree config.js` تا اشتباهی کامیت/ریورت نشود.
- برای برگرداندنش به حالت عادی: `git update-index --no-skip-worktree config.js`

---

## ۵) ادغام کارِ مدل دیگر در برنچ توسعه

هیچ‌وقت `git merge` کورکورانه نزن (فایل‌های `boc.js`, `fire.js`, `listen.js`, `pool.js`, `watchtower.js`
در برنچ توسعه بازنویسی شده‌اند). ترتیب:

```bash
git push -u origin other-model-wip        # تا از بیرون قابل بازبینی شود
git diff --stat main other-model-wip      # چه چیزی عوض شده
git diff main other-model-wip -- src/lib/boc.js
```
بعد تصمیم تک‌تک: اگر ایدهٔ خوبی بود، با دست روی برنچ توسعه پیاده می‌شود؛ نه با merge.

---

## ۶) کارهای روزمره

```bash
git status -sb                 # خیلی خلاصه
git log --oneline -5
git switch -                   # برگشت به برنچ قبلی
git stash list                 # اگر جایی stash کردی
git diff --staged              # دقیقاً چه چیزی کامیت می‌شود
```
