# پرامپت «ردیابیِ زنده» — مدل روی سرور، لحظهٔ واریز را قاب بگیر

> هدف: بفهمیم در **ثانیه‌های اولِ یک واریز** برنامه دقیقاً چه درخواست‌هایی می‌فرستد، چه جوابی می‌گیرد،
> چند تا در ثانیهٔ اول می‌رود، کدام‌ها موفق/state/429 می‌شوند — و چرا برداشت انجام نشده.
> این متن را کامل به مدل بده (فقط `<…>` را پر کن).

```text
تو مهندسِ عیب‌یابی روی همین سرور هستی و برنامه همین حالا در حال اجراست. کاری که باید بکنی:
یک «ردیابیِ زنده» از لحظهٔ واریز بگیر و همه‌چیز را دقیق و عددی گزارش کن. کد را تغییر نده.

## قوانین
- هیچ سید/کلید/توکنی را چاپ نکن (در فایل‌ها هم ننویس). آدرس‌ها و هش تراکنش مشکلی ندارند.
- فرمان مخرب نزن. برنامه را با `bash deploy/up.sh stop` و `... up` کنترل کن (نه kill دستی بد).
- مقدار تست: هر ارسال ۰٫۰۱ TON روی ولت <W38> — سقف ۰٫۲ TON. اگر خزانه <۰٫۵ TON است توقف کن.

## مرحله ۰ — وضعیت قبل از تست
cd <~/wallet/ton-sniper-prod>
git log --oneline -1
bash deploy/up.sh status
node tools/preflight.js
curl -s -H "Cookie: sniper_token=$PANEL_TOKEN" localhost:<PORT>/api/diag.txt | head -60
curl -s -H "Cookie: sniper_token=$PANEL_TOKEN" localhost:<PORT>/dash > /tmp/dash-before.html   # داشبورد
tail -40 logs/stdout.log
⇒ در گزارش بنویس: نسخه، wsAlive/wsTarget، pools، تعداد ولت، و اگر /ws اتصال مرده دارد دلیلش.

## مرحله ۰ب — پرایم و شلیک سایه را هم ثبت کن
قبل از هر واریزی این‌ها را بگیر (همه بدون درخواست اضافه، فقط خواندن فایل):

```bash
# ۱) نتیجهٔ پرایم استارت: چند آدرس، چند درخواست، چند میلی‌ثانیه
grep -E '\[PRIME\]' logs/stdout.log | tail -5
node -e "const s=require('./logs/status.json'); console.log('prime',JSON.stringify(s.prime)); console.log('primed',JSON.stringify(s.primed)); console.log('shadow',JSON.stringify(s.shadow))"
# ۲) seqno و موجودی و وضعیت هر آدرس، همان‌طور که برنامه می‌بیند
node -e "const a=require('./runtime/addr-state-mainnet.json'); const r=Object.entries(a);
  console.log('آدرس | seqno | موجودی TON | وضعیت | prime');
  for(const [k,v] of r.slice(0,40)) console.log(k.slice(0,12)+'… | '+(v.seqno??'—')+' | '+((v.balance??0)/1e9).toFixed(4)+' | '+(v.status||'—')+' | '+(v.persisted===false?'snapshot':'prime'));
  console.log('تعداد آدرس‌ها:',r.length)"
```

و در جدول نهایی، برای هر واریز این دو ستون را هم بده:

| آدرس | seqno حافظه قبل از واریز | seqno ای که استخر داشت | seqno ای که شلیک سایه استفاده کرد |
|---|---|---|---|

اگر «seqno حافظه» و «seqno استخر» یکی نبود، یعنی استخر با seqno کهنه منتظر مانده —
این دقیقاً همان حالتی است که شلیک سایه پوشش می‌دهد.

## مرحله ۱ — قاب گرفتن (trace) روی واریز
۱) ترافیک و لاگ را روشن کن (فقط برای همین تست):
   echo 'SNIPER_TRAFFIC=1' >> .env        # یا: touch runtime/traffic.on   (اگر پرچم فایل است)
   bash deploy/up.sh                      # ری‌استارت با ترافیک روشن
   T0=$(date +%s)
۲) اندازه‌ی فایل‌ها را قبل از تست ثبت کن:
   wc -c runtime/traffic.jsonl logs/watchtower-mainnet.jsonl logs/stdout.log
۳) واریز تست (هر نسخه جداگانه، با ۳۰ ثانیه فاصله):
   node tools/fund-wallets.js --to <W38>.v4 --amount 0.01
   node tools/fund-wallets.js --to <W38>.v3 --amount 0.01
   wait 60
۴) بعد از هر ارسال، این‌ها را با timestamp استخراج کن:
   - خطوط ‎[HIT]‎ و ‎[FIRE]‎ و ‎[OK]/[state]/[429]‎ در logs/stdout.log
   - رخدادهای logs/watchtower-mainnet.jsonl با type در:
     deposit، burst-start، fire، burst-summary، burst-abort، refire، withdrawn، no-withdrawal،
     addr-seqno، seqno-ws، pool-error، seqno-changed،
     shadow-fire، shadow-summary، shadow-skip، prime-start، prime-done، addr-prime
   - خطوط runtime/traffic.jsonl (تک‌تک درخواست: endpoint، key، status، ms)

## مرحله ۲ — چیزی که باید عدد بدهی (مهم‌ترین بخش گزارش)
برای هر واریز، این جدول‌ها را بساز:

الف) «قاب زمانی» (ms نسبت به لحظهٔ deposit):
| رخداد | زمان (ms) | جزئیات |
|---|---|---|
| deposit (تشخیص) | 0 | منبع: tonapi-mempool یا toncenter-stream |
| اولین ارسال (اولین fire) | ? | کلید/endpoint |
| تعداد ارسال در ۱۰۰ms اول | ? | TA=? TC=? |
| تعداد ارسال در ۱۰۰۰ms اول | ? | TA=? TC=? |
| اولین ۲۰۰/OK | ? | چه کلیدی |
| اولین state (اگر بود) | ? | چه زمانی، چه کلیدی |
| تعداد 429 | ? | چه کلیدی |
| آخرین ارسال | ? | کل تعداد TA/TC |
| اولین ارسال شلیک سایه | ? | seqnoSrc=memory یا rpc |
| withdrawn / no-withdrawal | ? | latencyMs |

ب) «درخواست‌ها» — از traffic.jsonl، به‌ازای هر واریز:
| # | t (ms از deposit) | روش/endpoint | کلید | status | مدت (ms) | معنی |
(حداکثر ۶۰ ردیف اول را بیاور؛ بقیه را فقط تجمیع کن: چند تا، چند درصد موفق)

ج) seqno:
- برای همان آدرس (W38/v4R2) در runtime/addr-state-mainnet.json مقدار seqno چیست؟
- در logs: خطوط addr-seqno و seqno-ws را بیاور (from→to، دلیل).
- در status.json کلید poolStates برای همان tag: مقدار q (seqno استخر) و s/t.
- آیا در داخل BOCها seqno=0 دیده می‌شود؟ (اگر ابزار داری: node -e "…parsers…"؛ وگرنه از لاگ pool «seqno-ws» و q استفاده کن)

د) نتیجه: آیا پول به مقصد رسید؟ اگر نه:
- موجودی همان آدرس بعد از ۲ دقیقه چقدر است (از داشبورد/`addrState`)؟
- در Tonviewer (لینک آدرس) آخرین تراکنش چه زمانی بود؟ هش بده.
- اگر ‎no-withdrawal‎ ثبت شده، refires چند بود؟

## مرحله ۳ — بستهٔ گزارش
۱) node tools/diag-bundle.js            # → runtime/diag-<ts>.txt (سکرت‌ها ماسک می‌شوند)
۲) یک فایل متنی بساز: runtime/trace-report.txt با:
   - خلاصهٔ سه‌خطی
   - جدول‌های بند ۲ (الف/ب/ج/د) برای هر واریز
   - ۲۰ خط اول و آخر stdout در بازهٔ تست
   - ۳۰ ردیف اول traffic.jsonl همان بازه
۳) در پایان: SNIPER_TRAFFIC را از .env بردار و برنامه را ری‌استارت کن (تا CPU کم بماند).

## آنچه خودت باید نتیجه بگیری (نظر مهندسی)
- آیا در ثانیهٔ اول به تعداد کافی (≥۵۰) درخواست رفت؟ اگر نه، گلوگاه کجاست (governor/کلید/شبکه)؟
- آیا خطای state زیاد بود ⇒ seqno استخر کهنه بوده؟ چند درصد؟
- آیا 429 زیاد بود ⇒ کدام کلید/endpoint؟
- آیا «تشخیص» دیر بود (deposit تا اولین ارسال > ۵۰ms)?
- سه پیشنهاد مشخص بده (با عدد)، مثلاً «سهم Toncenter در شلیک از ۳۰٪ به ۵۰٪» یا
  «کلیدهای seqno را به ۲ کلید کم‌مصرف محدود کن».
```

---

## چه چیزی را از این گزارش می‌فهمیم

| اگر این را ببینیم | معنی | اقدام |
|---|---|---|
| `state` زیاد + `seqno` استخر ≠ seqno واقعی | BOCها با seqno کهنه ساخته شده‌اند | منبع seqno از `AddrStates` + بازسازی روی `addr-seqno` |
| ارسال‌ها در ثانیهٔ اول < ۲۰ | گلوگاه governor یا کلیدها | سهم/نرخ را بالا ببر یا کلید اضافه کن |
| `429` زیاد روی TONAPI | کلیدها اشباع | Toncenter بیشتر در ارسال، TONAPI فقط برای برداشت نهایی |
| deposit تا اولین ارسال > ۱۰۰ms | تشخیص دیر است (WS کند/پارس سنگین) | بررسی `wsDiag` و منبع تشخیص |
| `pool` خالی (`s=0`) وقتی واریز آمد | استخر پر نشده بود | `maxPerPool` کمتر یا `bootJitter` کمتر |
| `addrState` خالی برای آن آدرس | استریم Toncenter برای آن آدرس داده نمی‌دهد | شکل payload باید بررسی شود (این تست همان را نشان می‌دهد) |
