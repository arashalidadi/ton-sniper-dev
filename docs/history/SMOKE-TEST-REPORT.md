# گزارش تست دود (SMOKE-TEST) — تأیید کامل چرخه رقابت

تاریخ: 2026-11-21 — شبکه: testnet

## سناریو

1. ربات ۱ تست‌نت موقتاً متوقف شد (تا ربات ۲ فرصت برنده شدن داشته باشد)
2. 0.05 TON از ولت تستی #3 (`EQCbsZzJmPv_i9htupdVAcMB-kCD_pZBmaTp6kdeCz1z1guv` — دارای
   4.018 TON) به ولت هدف رقابت #0 (`EQAXxlD8zCGandBJRLFlb41HtkjneizXXCa0x-aGNT6MXsJa`)
   ارسال شد (comment: SMOKE-1795221355698، seqno فرستنده 76، sendBoc در 155ms پذیرفته شد)
3. ربات ۱ بعد از اتمام تست دوباره راه‌اندازی شد

## نتیجه — تمام زنجیره کار کرد

| مرحله | زمان (ms epoch) | توضیح |
|---|---|---|
| ارسال واریز (sendBoc OK) | 1795221355698 | 0.05 TON به ولت #0 |
| **تشخیص ربات ۲** (استریمینگ Toncenter، pending) | 1795221355845 | trigger فقط ~150ms بعد از پاسخ sendBoc |
| شروع انفجار ربات ۲ | 1795221355845 | 50 rps برای 6000ms |
| پذیرش درخواست‌ها (200) | حین انفجار | sent=175، ok=28، state=129، rl429=18 |
| **درخواست برنده ارسال شد** | 1795221356612 | comment `B2-TA-4605-649793` از endpoint TA با کلید T5 |
| واریز توسط داور ثبت شد | 1795221356809 | 50000000 nano (polling 400ms + تأخیر ایندکس TONAPI) |
| **برداشت موفق ثبت شد** | 1795221357610 | `WINNER=B2 (comment-match)` |

رکورد رسمی در `logs/race-testnet.jsonl`:

```json
{"type":"withdrawal","net":"testnet","t_detected":1795221357610,"tx_utime":1795221356,
 "tx_hash":"c24e2044c20350ecb1fb333b29f2a52ae2ef7e4f48b3b971fd8a818b2dc66c7e",
 "tx_success":true,"in_msg_hash":"7d9e6393...",
 "winner":"B2","comment":"B2-TA-4605-649793","send_ts":1795221356612,
 "ep":"TA","key":"T5","how":"comment-match","send_status":200,
 "latency_detect_ms":998,"deposit_to_withdraw_ms":801,"value":"49081931"}
```

مبلغ برداشت‌شده: 0.04908 TON (0.05 منهای کارمزد شبکه).

## نکات تایید‌شده در این تست

- تشخیص واریز ربات ۲ از رویداد pending استریمینگ Toncenter کار می‌کند (قبل از نهایی شدن!)
- ساخت BOC با comment یکتا + پذیرش API + اجرا — همه سالم
- attribution داور با comment دقیقاً درخواست برنده را پیدا می‌کند (send_ts + endpoint + کلید)
- رویدادهای `trace_invalidated` = درخواست‌های متمایز دیگر ربات که در رقابت seqno باختند
  (اثبات زنده پاسخ سوال ۱ کاربر: BOCهای متفاوت جدا پردازش می‌شوند ولی فقط اولین اجرا می‌شود)

## وضعیت پس از تست

- هر ۶ پروسه فعال: bot1/bot2/referee × mainnet/testnet
- ربات ۱ تست‌نت دوباره راه‌اندازی شد و fire-hose ادامه دارد
- سیستم **آماده تست‌های رسمی کاربر** است
