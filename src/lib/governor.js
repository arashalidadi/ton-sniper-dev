/**
 * lib/governor.js — فرماندار سراسری نرخ: تقسیم عادلانهٔ سقف کلیدها بین انفجارهای هم‌زمان
 *
 * مسئله: دو واریز هم‌زمان (دو ولت یا دو آدرس یک ولت) → دو انفجار هم‌زمان.
 * اگر هر انفجار مستقیم ۷۰+۳۰ بزند، سقف کلیدها ×۲ می‌شود → رگبار 429.
 * راه‌حل: یک صندوق توکن سراسری؛ هر انفجار در هر ثانیه فقط سهم خودش را برمی‌دارد:
 *   سهمِ هر انفجار = floor(effective / تعداد انفجارهای فعال)  (حداقل 1rps)
 *   و برای هر کلید: مجموع برداشتِ همهٔ انفجارها در هر ثانیه ≤ سقف همان کلید.
 * با پیوستن/رفتن انفجارها، سهم‌ها از ثانیهٔ بعد بازتقسیم می‌شوند — بدون توقف.
 * کلید 429خورده تا cooldown کنار می‌رود؛ برداشت‌هایش بین کلیدهای زندهٔ کم‌فشار پخش می‌شود.
 *
 * هزینه در مسیر داغ: چند lookup در Map — میکروثانیه؛ هیچ انتظار شبکه‌ای در این لایه نیست.
 */
class Governor {
  /**
   * @param taBudget KeyBudget برای TONAPI
   * @param tcBudget KeyBudget برای Toncenter
   * @param cooldownMs مدت کناررفتن کلید بعد از 429/403
   */
  constructor({ taBudget, tcBudget, cooldownMs }) {
    this.budgets = { TA: taBudget, TC: tcBudget };
    this.cooldownMs = cooldownMs || 1100;
    this.bursts = new Set();            // شناسهٔ انفجارهای فعال
    this.sec = 0;                       // ثانیهٔ جاری (شمارش توکن‌ها)
    this.usedKey = { TA: new Map(), TC: new Map() };   // ep -> keyId -> count (در این ثانیه)
    this.usedBurst = { TA: new Map(), TC: new Map() }; // ep -> burstId -> count (در این ثانیه)
    this.benchUntil = new Map();        // ep:keyId -> تا کِی ممنوع
    this.stats = { benched: 0 };
  }

  join(burstId) { this.bursts.add(burstId); }
  leave(burstId) { this.bursts.delete(burstId); }

  /** سهم هر انفجار در این لحظه (درخواست در ثانیه) */
  share(ep) {
    const eff = this.budgets[ep].effectiveRps;
    const n = Math.max(1, this.bursts.size);
    return Math.max(1, Math.floor(eff / n));
  }

  _tick() {
    const s = Math.floor(Date.now() / 1000);
    if (s !== this.sec) {
      this.sec = s;
      this.usedKey.TA.clear(); this.usedKey.TC.clear();
      this.usedBurst.TA.clear(); this.usedBurst.TC.clear();
    }
  }

  _benched(ep, keyId) {
    return (this.benchUntil.get(ep + ':' + keyId) || 0) > Date.now();
  }

  /** کلید 429/403 خورد → تا cooldown کنار می‌رود */
  bench(ep, keyId) {
    this.benchUntil.set(ep + ':' + keyId, Date.now() + this.cooldownMs);
    this.stats.benched++;
  }

  /**
   * برداشتن یک توکن شلیک برای انفجار burstId روی ep.
   * خروجی {keyId, key} یا null (سهم این انفجار پر است یا کلید زنده‌ای نیست).
   */
  take(ep, burstId) {
    this._tick();
    const st = this.usedBurst[ep];
    const share = this.share(ep);
    const taken = st.get(burstId) || 0;
    if (taken >= share) return null;
    const usedK = this.usedKey[ep];
    const alloc = this.budgets[ep].allocation;
    let best = null;
    for (const [keyId, a] of alloc) {
      if (this._benched(ep, keyId)) continue;
      const used = usedK.get(keyId) || 0;
      if (used >= a.n) continue;              // سقف این کلید در این ثانیه پر شده
      const load = used / a.n;                // کم‌بارترین کلید (وزنی)
      if (!best || load < best.load) best = { keyId, key: a.key, load };
    }
    if (!best) return null;                   // همهٔ سقف‌های این ثانیه پر است — صبر تا ثانیهٔ بعد
    st.set(burstId, taken + 1);
    usedK.set(best.keyId, (usedK.get(best.keyId) || 0) + 1);
    return { keyId: best.keyId, key: best.key };
  }
}

module.exports = { Governor };
