# جعبهٔ سیاه (Capture) — «چرا این درخواست رد شد؟» بدون دسترسی به سرور

من نمی‌توانم برنامه را روی سرورِ تو اجرا کنم، پس نمی‌بینم Toncenter/TONAPI دقیقاً چه
جوابی می‌دهند. این قابلیت همان را حل می‌کند: هر درخواست خروجی و پاسخ کاملش در یک فایل
نوشته می‌شود، تو یک فایل تمیز می‌سازی و کامیت/پوش می‌کنی، من می‌خوانم و بر اساس
**جواب‌های واقعی** برنامه را توسعه می‌دهم. حدس و گمان حذف می‌شود.

## روشن‌کردن (یک‌بار)

```bash
cd /root/ton-sniper
echo 'SNIPER_CAPTURE=1' >> .env
bash deploy/ctl.sh restart
# یا در config.js:  CAPTURE = { enabled: true, maxMb: 20 }
```

خاموش = هیچ hook ای نصب نمی‌شود (صفر هزینه). روشن = یک فایل JSONL در
`runtime/capture/capture-<net>-<زمان>-<rand>.jsonl` (چرخش در ۲۰MB).

## گرفتن فایل برای من (هر وقت لازم شد)

```bash
node tools/capture-bundle.js                 # ۶۰۰۰ خط آخر
node tools/capture-bundle.js --hours 2       # فقط ۲ ساعت اخیر
node tools/capture-bundle.js --all --max 20000
git add diag/*.jsonl && git commit -m "diag: capture" && git push
```

فایل در `diag/` ساخته می‌شود و **خط اولش خلاصه** است:

```json
{"type":"capture-summary","byStatus":{"https testnet.toncenter.com 406 state":181,...},
 "byKey":{"C02":42},"byMinute":{"18:32":{"ok":3,"state":31,"err":2}}}
```

## هر خط چه دارد؟

```json
{"t":1798223740908,"host":"testnet.toncenter.com","path":"/api/v2/jsonRPC","m":"POST",
 "key":"C02","st":406,"kind":"state","ms":236,"reqBytes":312,
 "req":{"jsonrpc":"2.0","method":"sendBoc","params":{"boc":{"len":412,"head":"te6cc…","sha1":"ab12cd34ef"}}},
 "res":{...},"e":"lite server error, code -701: …"}
```

* `kind`: `ok` | `rl` (429/403) | `state` (406/500 — پیام پذیرفته نشد) | `err` (شبکه/تایم‌اوت)
* `ms`: زمان پاسخ (تایم‌اوت‌ها ۳۰۰۰۰ ثبت می‌شوند → یعنی سوکت جواب نداد)
* `key`: شناسهٔ کلید (نه خودِ کلید)
* BOC کامل ذخیره نمی‌شود؛ فقط `len` + ۶۰ کاراکتر اول + `sha1` کوتاه (برای تطبیق با `fire` در لاگ)

## چه چیزی لو نمی‌رود؟

* کلیدهای API با `«KEY:C02»` جایگزین می‌شوند (در نوشتن و دوباره در مرحلهٔ ثبت).
* سیدها/مnemonic هیچ‌جا در مسیر درخواست نیست، پس در فایل هم نیست.
* BOC امضاشده کامل ذخیره نمی‌شود.

## از پنل هم می‌شود

پنل → 🕵️ **جعبهٔ سیاه (capture)** → همان فایل خام را می‌دهد (برای نگاه سریع).
برای فرستادن به من همان `tools/capture-bundle.js` را بزن (خلاصه‌دار و کوچک‌تر).

## تست‌های هدفمند (اختیاری)

هر ابزاری که خودش درخواست می‌زند (مثل `tools/probe-seqno.js`) هم زیر همین hook می‌رود؛
پس اگر چیزی را خواستی تست کنم، بگو کدام ابزار را اجرا کن و درخواست/پاسخش در همین فایل می‌آید:

```bash
SNIPER_CAPTURE=1 node tools/probe-seqno.js W38 v4R2
node tools/capture-bundle.js --hours 1
```
