# نتایج تست محدودیت API (apiLimits)

تاریخ: 2026-11-21T13:47:33.169Z — burst=12 req با فاصله 40ms

> نکته: اگر myapiD0.js هنگام تست در حال اجرا بوده، کلیدهای مشترک آلوده‌اند و عدد واقعی بعد از توقف آن دقیق می‌شود.

| network | key | ok | 429 | 403 | err | avg ms | verdict |
|---|---|---|---|---|---|---|---|
| mainnet | T1 | 10 | 2 | 0 | 0 | 147 | PARTIAL (some 429) declared=1rps |
| mainnet | T3 | 12 | 0 | 0 | 0 | 124 | OK (>=12 rps ok) declared=10rps |
| mainnet | T4 | 12 | 0 | 0 | 0 | 249 | OK (>=12 rps ok) declared=10rps |
| mainnet | T5 | 12 | 0 | 0 | 0 | 133 | OK (>=12 rps ok) declared=10rps |
| mainnet | T6 | 12 | 0 | 0 | 0 | 124 | OK (>=12 rps ok) declared=10rps |
| mainnet | T7 | 10 | 2 | 0 | 0 | 124 | PARTIAL (some 429) declared=1rps |
| mainnet | C01 | 12 | 0 | 0 | 0 | 157 | OK (>=12 rps ok)  |
| mainnet | C02 | 12 | 0 | 0 | 0 | 187 | OK (>=12 rps ok)  |
| mainnet | C03 | 12 | 0 | 0 | 0 | 154 | OK (>=12 rps ok)  |
| mainnet | C04 | 12 | 0 | 0 | 0 | 141 | OK (>=12 rps ok)  |
| mainnet | C05 | 12 | 0 | 0 | 0 | 579 | OK (>=12 rps ok)  |
| mainnet | C06 | 12 | 0 | 0 | 0 | 157 | OK (>=12 rps ok)  |
| mainnet | C07 | 12 | 0 | 0 | 0 | 146 | OK (>=12 rps ok)  |
| mainnet | C08 | 12 | 0 | 0 | 0 | 151 | OK (>=12 rps ok)  |
| mainnet | C09 | 12 | 0 | 0 | 0 | 142 | OK (>=12 rps ok)  |
| mainnet | C10 | 12 | 0 | 0 | 0 | 166 | OK (>=12 rps ok)  |
| mainnet | C11 | 12 | 0 | 0 | 0 | 146 | OK (>=12 rps ok)  |
| mainnet | C12 | 12 | 0 | 0 | 0 | 167 | OK (>=12 rps ok)  |
| mainnet | C13 | 12 | 0 | 0 | 0 | 134 | OK (>=12 rps ok)  |
| mainnet | C14 | 12 | 0 | 0 | 0 | 171 | OK (>=12 rps ok)  |
| mainnet | C15 | 12 | 0 | 0 | 0 | 161 | OK (>=12 rps ok)  |
| mainnet | C16 | 12 | 0 | 0 | 0 | 164 | OK (>=12 rps ok)  |
| mainnet | C17 | 12 | 0 | 0 | 0 | 598 | OK (>=12 rps ok)  |
| mainnet | C18 | 12 | 0 | 0 | 0 | 143 | OK (>=12 rps ok)  |
| mainnet | C19 | 12 | 0 | 0 | 0 | 194 | OK (>=12 rps ok)  |
| mainnet | C20 | 12 | 0 | 0 | 0 | 596 | OK (>=12 rps ok)  |
| mainnet | C21 | 12 | 0 | 0 | 0 | 173 | OK (>=12 rps ok)  |
| mainnet | C22 | 12 | 0 | 0 | 0 | 140 | OK (>=12 rps ok)  |
| mainnet | C23 | 12 | 0 | 0 | 0 | 172 | OK (>=12 rps ok)  |
| mainnet | C24 | 12 | 0 | 0 | 0 | 171 | OK (>=12 rps ok)  |
| mainnet | C25 | 12 | 0 | 0 | 0 | 161 | OK (>=12 rps ok)  |
| mainnet | C26 | 12 | 0 | 0 | 0 | 169 | OK (>=12 rps ok)  |
| mainnet | C27 | 12 | 0 | 0 | 0 | 594 | OK (>=12 rps ok)  |
| mainnet | C28 | 12 | 0 | 0 | 0 | 145 | OK (>=12 rps ok)  |
| mainnet | C29 | 12 | 0 | 0 | 0 | 167 | OK (>=12 rps ok)  |
| mainnet | C30 | 12 | 0 | 0 | 0 | 146 | OK (>=12 rps ok)  |
| mainnet | C31 | 12 | 0 | 0 | 0 | 196 | OK (>=12 rps ok)  |
| mainnet | C32 | 12 | 0 | 0 | 0 | 156 | OK (>=12 rps ok)  |
| mainnet | MW-mytonwallet | 12 | 0 | 0 | 0 | 220 | OK (>=12 rps ok) mobile-app headers |
| mainnet | XW-xtonwallet | 0 | 0 | 0 | 12 | 163 | OK (>=12 rps ok) jsonRPC liveness |
| mainnet | TH-tonhub | 0 | 0 | 0 | 12 | 150 | OK (>=12 rps ok) jsonRPC liveness |
| testnet | T1 | 10 | 2 | 0 | 0 | 156 | PARTIAL (some 429) declared=1rps |
| testnet | T3 | 12 | 0 | 0 | 0 | 136 | OK (>=12 rps ok) declared=10rps |
| testnet | T4 | 12 | 0 | 0 | 0 | 167 | OK (>=12 rps ok) declared=10rps |
| testnet | T5 | 12 | 0 | 0 | 0 | 152 | OK (>=12 rps ok) declared=10rps |
| testnet | T6 | 12 | 0 | 0 | 0 | 157 | OK (>=12 rps ok) declared=10rps |
| testnet | T7 | 10 | 2 | 0 | 0 | 176 | PARTIAL (some 429) declared=1rps |
| testnet | C02 | 12 | 0 | 0 | 0 | 230 | OK (>=12 rps ok)  |
| testnet | C25 | 12 | 0 | 0 | 0 | 239 | OK (>=12 rps ok)  |
| testnet | C29 | 12 | 0 | 0 | 0 | 228 | OK (>=12 rps ok)  |
| testnet | C30 | 12 | 0 | 0 | 0 | 213 | OK (>=12 rps ok)  |
| testnet | C32 | 12 | 0 | 0 | 0 | 244 | OK (>=12 rps ok)  |
