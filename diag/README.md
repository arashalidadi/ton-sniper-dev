# diag/ — فایل‌های عیب‌یابی که من می‌خوانم

اینجا جای فایل‌های «جعبهٔ سیاه» است: خروجی `node tools/capture-bundle.js`.

روش کار (ساده):

```bash
# ۱) یک‌بار روشن کن (در سرور)
echo 'SNIPER_CAPTURE=1' >> .env
bash deploy/ctl.sh restart

# ۲) هر وقت خواستی من ببینم چه درخواست‌هایی رد و بدل شده:
node tools/capture-bundle.js
git add diag/*.jsonl && git commit -m "diag: capture" && git push

# ۳) خاموش‌کردن (اختیاری)
sed -i 's/^SNIPER_CAPTURE=1$/SNIPER_CAPTURE=0/' .env && bash deploy/ctl.sh restart
```

نکته‌ها:

* کلیدهای API در فایل با `«KEY:C02»` جایگزین می‌شوند — سکرت داخل گیت نمی‌رود.
* BOC کامل ذخیره نمی‌شود (فقط طول و ۶۰ کاراکتر اول + هش کوتاه).
* فایل‌های `diag/` را می‌شود پاک کرد؛ هر بار فایل تازه ساخته می‌شود.
