# ولت‌های تست (۱۲ و ۲۴ کلمه‌ای) — آدرس‌ها روی هر چهار نسخه

> ⚠️ **هشدار امنیتی مهم:** این سیدها **عمومی و شناخته‌شده‌اند** (وکتورهای تست BIP39 و مونرو).
> هر کسی در دنیا با همین کلمه‌ها می‌تواند این ولت‌ها را باز کند و موجودی‌شان را بردارد.
> **هرگز روی مین‌نت پول واقعی به این آدرس‌ها نفرست.** فقط تست‌نت یا شبیه‌سازی با مبالغ آزمایشی.

## چه چیزی اضافه شد

- ۱۷ ولت ۱۲ کلمه‌ای → شناسه‌های `W39` … `W55`
- ۱ ولت ۲۴ کلمه‌ای (abandon×23 + art) → `W56`
- همه روی **هر چهار نسخه** `v3R1 · v3R2 · v4R2 · v5R1` هم گوش می‌دهند و هم شلیک می‌کنند
  (`listen: TEST_VERSIONS` / `fire: TEST_VERSIONS` در config)
- `poolTarget: 120` برای این ولت‌ها (به‌جای ۳۴۰) ⇒ حافظه/CPU کمتر؛ با یک خط قابل تغییر است
- جمع: **۵۶ ولت / ۱۸۶ استخر** (۳۸ ولت قبلی × ۳ نسخه + ۱۸ ولت تست × ۴ نسخه)

## آدرس‌ها (مین‌نت — روی تست‌نت همان با فلگ testOnly)

| id | کلمات | v3R1 | v3R2 | v4R2 | v5R1 |
|---|---|---|---|---|---|
| W39 | 12 | `UQAxM8OENKT66vBZb4GiBUaYeZozEn99w3cWlovHzMf-QdBK` | `UQChtm4bXf1zYRBdQNDjyL1Go2jbVQC6Xd_Os4T_g-KaL_CM` | `UQBuVfeIXD-R8aYsm8P9PT5s-CEdO83Oy90Ppccw3mlJQykE` | `EQB7AYokWhW5owAtTyOiTa6SwiD8siHeNHo1oLULKWCqfUU3` |
| W40 | 12 | `UQAv1oXRqpu9XccttnD9VloC_uUV537rEYaB2crapJrLsul-` | `UQCFZVvAGwShtlkKX-_el4Jdm0HcY0M1YMzcBpIw9Cp2_ntO` | `UQAEFgachcbDOeH_tq7M93tW70K1qoAbyOEDWOoFlTur7mvi` | `EQCFnIOAxttOcw-zGR81D8WLI6Ohsam4EtS3-CmgpfgEPKVb` |
| W41 | 12 | `UQB6qHIOtROJzZiK8OZuAfqNkAusotMSqy_5UIEAr08e7rpN` | `UQBfltYRe7_CUgNjMN_63DQbu9h--wMas8eD-NY9oO2Kr1Ua` | `UQBj31CODtKZCVYsLfpR-JlefEZnixstZJQE-c3kBOPs25DO` | `EQDSdGDrURlyit6txVqK8PJWC4KNzGFsF9raSD8LWTsWa9nf` |
| W42 | 12 | `UQAwGg4ffdMlGWtn5Kna-pWv08G4av7YMKFq08POwcfxaDyl` | `UQAYuOsv5OTBr7cX0GVFvQrsfY5RLboYnSnlWT32_Ro3se39` | `UQBUrq0zrLscCM5gr56GqYlos8GlB_b4Q_CmNCTvI0Pl5_Rl` | `EQDBGP2gt1nErQ_DEmtH6qkJW3Adk-EtlUOltPuRRQ_bJT0o` |
| W43 | 12 | `UQBxUNG621-jWHP9medQv7zo_8qk_yVNI27IoNz_yGeh58fj` | `UQB2yAvGsCsTGSQ51y0H0BnNWZNopCBe4MUQQgdlgOxiziIY` | `UQBkrFC-m3Cdli6XVu5_eDmGPChQjnwgSSgzlCXV0ANpHGQB` | `EQAbJuL0KbUpxAb38OXstiWX7Saf8ZH2Wa2dhjregYMD5uYE` |
| W44 | 12 | `UQCW3iXgdcUUoekhW9GRjOOemOyos6mDZJPgkcELxkx7Q3dR` | `UQDETuc9rrSJW83Y5H8DKYulbEsaIGVUNPDxsXQ4ZNaqGB4E` | `UQC-UdqQ66NWBZO-TGQ3YBfis8kz37HNFju2aKWBNESTSb44` | `EQDn2BIs2YQ9eg5YqbfoQ935CKyRYoo7SU_frF0IsFwtkThs` |
| W45 | 12 | `UQChVRSs_kXL9zGq8zP1XJZ320hOkSv8x3QFBsFSGZdEavna` | `UQCz4IAfb73y7HDEQrX8kOxHqNmWSf-L6oIO4fWfwb6odllJ` | `UQDcHohkRTaJeRdIqk6M9mE4D_EnsMVe7rUTAJUfnO13-G8J` | `EQDNCXZo67PmaJo1Wxi2X5UGfsAMP7mvU_nRUkVNYR40_Bun` |
| W46 | 12 | `UQCz8jpiVoyE41szD2CwP3eGPGUPFm3Rd9kB2FoEG7Gc3q2u` | `UQCl3D_7d76fODn807rN9Xe8I9obvjOmp_y4j3dLdOxGHjEZ` | `UQBI8W-AduBY4RuAL1oJWycAUAeC5pV6RACjRHw7VNONGRLg` | `EQBPfUqx4_x3VJlK_-BMKXAw_-T-hDxI961Pk8GrLMZuSwBe` |
| W47 | 12 | `UQD5Iqk9iUNAcxFhvinD8YyOieitdxL3Otj8a_niUpSZ-Ysi` | `UQAjjWLRaHXvYiyK8F1todnOzQLsbnbgDf4LQsZ75_MgK7XC` | `UQBNEUhT66WQp-la3eXZ37jdxgVxBEqZJ1Hx9kYwlh5DZny1` | `EQAfXlqrN48knrvqox9e4dT1zsNRoGcbvF_fNQ-yvB3EbWJm` |
| W48 | 12 | `UQCWX87bKbvqqDbZDo2QKnPR_3HXHT-zgVn1tCaReMNEAEUv` | `UQBD54j5GBN7vjk_whsWDhyuYqYlIcZ49NVAv1rybRlGdsuW` | `UQDULRVk62oilVy4RazCq-mBhzVKOlTsmpj6mkVO_Zja_1Iu` | `EQAKw8wjbPOkd6X3wvPKqDBiFaPB6PLR-ZRwNQ4KsP5MF_ST` |
| W49 | 12 | `UQDcHWmspaj3-s_xLIEL0SyQtnOOca7xU-MCOCUfd6uYm7bT` | `UQCOLFaKCUSf6mRXRK8U_eajc_hYsdIxHLyMZ-WJy7N-G6J1` | `UQA1_EMnuGwibugfzunQ7txwxElFLP02LcDC_RcWRnH8ZqVp` | `EQCLF7euiydWKCaw4Zg9-1YHA_w_hPU0fNn_vrJA3__S5fqk` |
| W50 | 12 | `UQCS6sgr_GzMZG_vucwWMpizMYs0LyvrPFo-Dv6Eh7KuGBst` | `UQA8c1YZbiOIpRZeYe4N7qsKs3e6_gKhczYxGGXM89SybICV` | `UQAiKKbl8abJuGCaKPcQQ1bRX75esHbB_5gc-mL9p4SU0DJ7` | `EQDTg1oliZCQcC4pFVStMh4m9mbO_3YwpZ9IKoEz7VRrSM3j` |
| W51 | 12 | `UQDk97YD_01fqemi9VcFw5z645cKilt3859N5W9U5MZpBoom` | `UQCB0qEqhmXw_a4BOXzW7uab28qsLIvQBpVqh6pOh0tm4HLe` | `UQAIFeqbruzn-Jm3VnwEZ6Mf7aXBuxlVkT3TinOfvMseHWHz` | `EQDh468YJed-FjM11w025kvmfhJsEbQZhAkbmlq8p_bTBO0H` |
| W52 | 12 | `UQBlcRBu8UJUxyrtXDuALmzz6d_v_mRRmi_o9sbdJ445v6tB` | `UQDidrVCcp0gUw04h2jWT3yvPVghvfSNN6_9UuJGqVYlNkww` | `UQANIAfPnYfowfJ8CwnhbkBVl2F3iAlVb-PkulvSyOk3fVU7` | `EQAG-LLIIdUhfZX8soZ-Kf0SkBdipEWU9ch4ZQbTHc1SryWS` |
| W53 | 12 | `UQD5qDqxSwY5ap-Ed1k67sfVuuLwFiM8A3ZNb6eact112iL7` | `UQDaVIa3_XDCwbQLir4EZ70C2x1MTQmvMjI0-9qUVnLeCUVr` | `UQBrK9Uk7Z6O22gaN6UEe0PSChuVXMsyMhm0YVKc3BRd0uWC` | `EQDdeAiImWMiprrCcnl3PCJnLEp80qvjOurMb0qjzTFXdjFU` |
| W54 | 12 | `UQB6GyxSbVs0uB0ui7_1c4eian2nFyPcjZoCr8jXYKlzi9oy` | `UQBxnS4pjXOtJTjmdEMgEOr7PH2kB0krkZQPc9bhvCGE-TUH` | `UQCluJshXsoB7dASRWMAy6uOWfJEStrJOoHJj5SrEDeCKx2q` | `EQCZ4jBX2lqRo2LGxlHia_AwfDccaa9tQG-XCjWdrQ5r54EP` |
| W55 | 12 | `UQBaVybzU5Mk8O_OdJZ9ceDRaqfl-452JkxnLe9uX31D_Dac` | `UQAXroN3UvMN9lpVu9PeReN4_sxJK7AXWH6HUbRpF-j-GQVe` | `UQDpQzVSPfp7gHUtcyNsRP8gHMO7aE4xkVySatipRi7IjnvV` | `EQCFaWalckLZ8wTmnauKwsYSY-m6qE84ytA_MNTSRyDhc-rs` |
| W56 | 24 | `UQCTCZZHhxEvAF7PH0BmdklwRyVgQdY5mr5xbFeTc56KS6pL` | `UQBe7tWm4hN1XRVYgbqqXNhOS-lnMFTegMBbkPJr5hpTCayQ` | `UQCcvLLL49qGEr7yDK7mRAnGWxdpe13pEJiNG2z3aAIjhZ3n` | `EQBMe4Uy8xsQfJbL62kft4YzCWj0YLxcmJTWvkwRKLuWAfaB` |

نسخهٔ خام JSON: با `node tools/derive-wallets.js W39,W56` بگیر (یا `docs/` را ببین).

## طرز استفاده در تست

```bash
# فقط ولت‌های تست روی مین‌نت (پول واقعی نفرست!)
SNIPER_WALLETS=W39,W40,W56 SNIPER_DEST_MODE=single ./start.sh

# روی تست‌نت (توصیه‌شده) — خزانهٔ تست‌نت را از config عوض کن
SNIPER_NET=testnet SNIPER_WALLETS=W39 SNIPER_DEST_MODE=single ./start.sh
```

- **مقصد** برای تست: `DEST.mode='single'` (خزانه) — نه `pool` که آدرس‌های پروداکشن است.
- برای ساختن سناریوی «رقیب»، از همین ولت‌ها استفاده کن: با یک اسکریپت جدا از خزانه به W39 بفرست
  و ببین برنامه چقدر سریع BOC می‌فرستد.
- اگر پول واقعی روی مین‌نت به این آدرس‌ها فرستادی، **بلافاصله** آن را برگردان؛ امن نیست.
