# گیت‌هاب خصوصی + کپی روی چند اکانت (با همگام‌سازی)

هدف: کد **هیچ‌جا عمومی نشود**، روی اکانت‌های دیگرت هم یک نسخه داشته باشی، و تغییرات بین آن‌ها جابه‌جا شود — بدون فورکِ عمومی.

---

## ۰) اول: وضعیت را چک کن (۵ دقیقه)

```bash
# ریپو خصوصی است؟
gh repo view arashalidadi/ton-sniper-dev --json visibility,isFork,forkCount,parent -q '.visibility, .isFork, .forkCount'

# چه فورک‌هایی از آن ساخته شده (اگر فورک عمومی باشد، اسمش می‌آید)
gh api repos/arashalidadi/ton-sniper-dev/forks -q '.[] | "\(.full_name)  private=\(.private)"'
```

- فورکِ ریپوی **خصوصی** به‌طور پیش‌فرض **خصوصی** است؛ اگر ریپو را عمومی کرده بودی و فورک گرفتی، آن فورک هم عمومی می‌شود. فورک‌ها را حذف کردی ⇒ کار درست.
- اگر جایی از تاریخچه لو رفته (مثل همین `config.js` که در کامیت‌های قدیمی هست)، **حذف ریپو/فورک کافی نیست**؛ آن را از تاریخچه هم پاک کن (بند ۵).

---

## ۱) سه راهِ داشتن نسخه روی اکانت دیگر

| راه | خصوصی می‌ماند؟ | همگام‌سازی | مناسب برای |
|---|---|---|---|
| **فورک خصوصی** (GitHub → Fork) | ✅ بله، خودکار خصوصی می‌شود | `git pull upstream` یا `bash deploy/sync-fork.sh` | PR/مشارکت، تاریخچهٔ مشترک |
| **mirror push** (`git push --mirror`) | ✅ اگر ریپوی مقصد را **private** بسازی | دستی یا با یک remote دوم | «کپی کامل، همهٔ برنچ‌ها و تگ‌ها» |
| **Import repository** (github.com/new/import) | ✅ اگر private بزنی | ❌ یک‌باره است، بعدش باید remote عوض کنی | انتقال اولیه |

پیشنهاد من برای تو: **فورک خصوصی + یک remote دوم برای mirror**.

### الف) فورک خصوصی روی اکانت دوم
1. با اکانت دوم لاگین کن → `https://github.com/arashalidadi/ton-sniper-dev` → **Fork** → اکانت دوم را انتخاب کن.
2. چون ریپوی مبدأ خصوصی است، فورک هم خصوصی می‌شود. (اگر GitHub اجازهٔ فورک نداد، اکانت دوم را در Settings → Collaborators مبدأ اضافه کن، یا از راه mirror برو.)
3. روی ماشینت:

```bash
git remote add origin2 git@github.com:ACCOUNT2/ton-sniper-dev.git
git fetch origin2
git push -u origin2 arena/89d8054c-ton-sniper-dev
```

### ب) mirror کامل (همهٔ برنچ‌ها/تگ‌ها روی اکانت دوم)

```bash
# ۱) روی اکانت دوم یک ریپوی خالی و PRIVATE بساز (بدون README)
gh repo create ACCOUNT2/ton-sniper-dev --private --description "mirror"

# ۲) از کلون فعلی:
git push --mirror git@github.com:ACCOUNT2/ton-sniper-dev.git
```

### ج) همگام‌سازی همیشگی (push به هر دو با یک دستور)

```bash
# هر push هم به origin و هم به mirror برود:
git remote set-url --add --push origin git@github.com:arashalidadi/ton-sniper-dev.git
git remote set-url --add --push origin git@github.com:ACCOUNT2/ton-sniper-dev.git
git push origin arena/89d8054c-ton-sniper-dev     # هر دو آپدیت می‌شوند

# برگشت به حالت تک‌مقصدی:
git remote set-url --push origin git@github.com:arashalidadi/ton-sniper-dev.git
```

### د) گرفتن تغییرات از upstream (اگر روی اکانت دوم کار کردی)

```bash
git remote add upstream https://github.com/arashalidadi/ton-sniper-dev.git   # یک‌بار
git fetch upstream
git checkout arena/89d8054c-ton-sniper-dev
git merge --ff-only upstream/arena/89d8054c-ton-sniper-dev
git push                    # با remote چندمقصدی، هر دو اکانت آپدیت می‌شوند
```

یا ساده‌تر، همان اسکریپت آماده:

```bash
bash deploy/sync-fork.sh                 # upstream → شاخهٔ محلی → force-push به فورک
bash deploy/sync-fork.sh --also-main     # همان کد روی main فورک هم برود (برای Railway)
```

> ⚠ روی سرورِ تولید `sync-fork.sh` نزن اگر تغییر محلی داری؛ اسکریپت `reset --hard` می‌کند. برای آپدیت سرور از `bash deploy/ctl.sh update` یا `/update` در بات استفاده کن.

---

## ۲) چطور مطمئن شویم دیگر هیچ‌جا عمومی نمی‌شود

1. **visibility همهٔ نسخه‌ها:**
   ```bash
   gh repo view arashalidadi/ton-sniper-dev --json visibility -q .visibility   # باید private
   gh repo view ACCOUNT2/ton-sniper-dev --json visibility -q .visibility
   ```
2. **بدون هیچ فایل سکرت در گیت** (این ریپو الان: `config.js`, `.env` gitignore شده‌اند):
   ```bash
   git ls-files | grep -E '(^|/)(config\.js|\.env)$' || echo "پاک است ✓"
   git log --all --diff-filter=A --name-only --pretty=format: | sort -u | grep -E 'config\.js|\.env' 
   ```
3. **محافظ قبل از کامیت** (یک‌بار در کلون):
   ```bash
   cat > .git/hooks/pre-commit <<'EOF'
   #!/usr/bin/env bash
   if git diff --cached --name-only | grep -qE '(^|/)(config\.js|\.env)$'; then
     echo "✗ config.js / .env نباید کامیت شود" >&2; exit 1
   fi
   if git diff --cached | grep -qE 'TG_BOT_TOKEN=[0-9]{6,}:|mnemonic: *.[a-z]+ [a-z]+ [a-z]+'; then
     echo "✗ سکرت در تغییرات پیدا شد" >&2; exit 1
   fi
   EOF
   chmod +x .git/hooks/pre-commit
   ```
4. اگر حساب پولی Secret Protection داری: Settings → Code security → **Secret scanning + Push protection** را روشن کن.

---

## ۳) پاک‌کردن `config.js` از تاریخچه (اگر تصمیم گرفتی)

**اول کلیدها را روتیت کن** (TONAPI/Toncenter) و موجودی ولت‌های واقعی را جابه‌جا کن؛ پاک‌کردن تاریخچه سیدهای لو رفته را «ناشده» نمی‌کند.

```bash
# ابزار: pipx install git-filter-repo  (یا: brew install git-filter-repo)
git clone --mirror git@github.com:arashalidadi/ton-sniper-dev.git repo.git
cd repo.git
git filter-repo --invert-paths --path config.js --path .env
git push --force --all && git push --force --tags
```

بعد از آن:
- روی **همهٔ نسخه‌ها** (فورک/mirror) همین کار را تکرار کن یا فورک را حذف و از نو بساز؛
- هر کلون محلی را **از نو کلون** کن (نه `git pull`؛ تاریخچه عوض شده)؛
- روی هر سرور: `config.js` را از بکاپ برگردان (`git pull` آن را پاک نمی‌کند چون ignore است).

---

## ۴) نکته‌های عملی

- **Railway** فقط به ریپویی وصل می‌شود که دسترسی‌اش را داده باشی؛ می‌توانی روی اکانت دوم وصلش کنی و origin را همان نگه داری.
- **کلون خصوصی روی سرور** نیاز به اعتبار دارد: Deploy Key (Settings → Deploy keys، read-only) یا PAT با دسترسی `Contents: read`.
  ```bash
  git clone git@github.com:arashalidadi/ton-sniper-dev.git ~/sniper    # با SSH key سرور
  ```
- `.gitignore` این ریپو الان: `config.js`, `.env`, `.env.*` (`!.env.example`), `logs/`, `runtime/`, `seeds-export-*.json`, `secrets*.json`, `config.js.bak-*`.
- قبل از هر push عجیب: `git status --short | grep -E 'config\.js|\.env'` → باید خالی باشد.
