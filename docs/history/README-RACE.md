# راهنمای اجرا — README-RACE.md

## پیش‌نیاز

- سرور: 2.26.0.137 (user: duna) — پروژه در `/home/duna/wallet/botrace/`
- Node.js v22 + پکیج‌های tonweb/tonweb-mnemonic/ws/axios از
  `/home/duna/wallet/tonapi/node_modules` (در start-race.sh با NODE_PATH ست می‌شود)
- برای تمیز بودن نتایج: `myapiD0.js` را قبل از تست رسمی موقتاً متوقف کنید
  (`ps aux | grep myapiD0` برای پیدا کردن pid)

## اجرای سریع

```bash
cd /home/duna/wallet/botrace
chmod +x start-race.sh stop-race.sh
./start-race.sh          # ۶ پروسه: bot1+bot2+referee روی mainnet و testnet
```

مشاهده زنده:

```bash
tail -f logs/bot1-mainnet.out     # ارسال مداوم ربات ۱ مین‌نت
tail -f logs/bot2-mainnet.out     # ربات ۲ (منتظر تشخیص واریز)
tail -f logs/referee-mainnet.out  # داور: DEPOSIT / WINNER
tail -f logs/race-mainnet.jsonl   # نتایج رسمی هر دور
```

توقف همه: `./stop-race.sh`

## تنظیمات (env یا config.js)

| متغیر | پیش‌فرض | توضیح |
|---|---|---|
| RACE_NETWORK | mainnet | mainnet / testnet |
| RACE_WALLET_INDEX | 0 | ولت هدف: 0..3 = ولت‌های تستی، 4 = ولت اول لیست myapiD0 |
| RACE_RECEIVER_INDEX | 0 | آدرس مقصد برداشت |
| BOT1_RPS | 20 | نرخ ارسال مداوم ربات ۱ |
| BOT2_BURST_RPS | 50 | نرخ انفجار ربات ۲ |
| BOT2_BURST_MS | 6000 | طول پنجره انفجار ربات ۲ |
| SEQNO_MS | 3000 | فاصله بروزرسانی seqno |
| BOT2_DEBUG | (خالی) | اگر 1 باشد لاگ کامل رویدادهای WS ربات ۲ |

مثال تست فشار Toncenter: `BOT1_RPS=80 ./start-race.sh` (چرخش وزنی خودش کلیدها را
تقسیم می‌کند؛ کلیدهای 429شده موقتاً کنار گذاشته می‌شوند.)

## تست محدودیت APIها (قبل از رقابت)

```bash
cd /home/duna/wallet/botrace
node test-api-limits.js both    # خروجی: logs/api-probe-*.json + docs/API-LIMITS.md
```

## تراکنش تست کاربر

### آدرس ولت‌های تستی (v4R2 — از mnemonicهای کد خود شما، استخراج‌شده در سرور)

| # | mnemonic (کلمه اول) | Mainnet | Testnet |
|---|---|---|---|
| 0 (هدف رقابت) | present absurd… | `UQAXxlD8zCGandBJRLFlb41HtkjneizXXCa0x-aGNT6MXp-f` | `EQAXxlD8zCGandBJRLFlb41HtkjneizXXCa0x-aGNT6MXsJa` |
| 1 | senior forum… | `UQBHpi3H_6TnfhOVleW0okWJmjtq0_Al_Npwr13J6nRNOWoZ` | `EQBHpi3H_6TnfhOVleW0okWJmjtq0_Al_Npwr13J6nRNOTfc` |
| 2 | mirror elephant… | `UQDagjhFCr4-wYGVSXs3IlBT5OjpdcWRFU4smiDDqFG4ui5S` | `EQDagjhFCr4-wYGVSXs3IlBT5OjpdcWRFU4smiDDqFG4unOX` |
| 3 | install expire… | `UQCbsZzJmPv_i9htupdVAcMB-kCD_pZBmaTp6kdeCz1z1lZq` | `EQCbsZzJmPv_i9htupdVAcMB-kCD_pZBmaTp6kdeCz1z1guv` |
| 4 (= ولت اول myapiD0) | peace mixture… | `UQDBrtQkE-N-QD2optKIvpT2kb3upCjjEWOJt58nvZ54ZQ8d` | `EQDBrtQkE-N-QD2optKIvpT2kb3upCjjEWOJt58nvZ54ZVLY` |

- **به ولت شماره 0 روی هر شبکه TON بفرستید** — هر دو ربات و داور روی همان ولت مسلح‌اند.
- مقصد برداشت = همان RAddress کد خودتان (در مین‌نت = ولت شماره 2، در تست‌نت = ولت شماره 3
  — یعنی پول بین ولت‌های خودتان جابه‌جا می‌شود، مثل کد اصلی‌تان).
- آدرس‌ها هنگام اجرا هم در خروجی کنسول هر ربات چاپ می‌شوند.

## خواندن نتایج

- هر دور: خط `WINNER=B1|B2` در `logs/referee-<net>.out` و رکورد کامل در
  `logs/race-<net>.jsonl`
- تحلیل سریع:
  ```bash
  grep -o '"winner":"B[12]"' logs/race-mainnet.jsonl | sort | uniq -c
  ```

## نکات

- لاگ هر درخواست در `logs/bot{1,2}-<net>.jsonl`: زمان، endpoint، کلید، comment، hash،
  status HTTP، مدت پاسخ. خلاصه ثانیه‌ای در کنسول هر ربات چاپ می‌شود.
- درخواست‌های قبل از واریز طبیعتاً شکست می‌خورند (موجودی صفر) — این بخشی از طراحی
  «ارسال مداوم» است؛ بر اساس وضعیت HTTP تفکیک می‌شوند.
- ربات ۲ ساکت است تا واریز تشخیص داده شود؛ بعد پنجره انفجار می‌شلیک.
