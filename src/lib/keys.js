/**
 * lib/keys.js — بودجه‌بندی کلیدها برای انفجار بدون 429
 *
 * منطق (اندازه‌گیری واقعی 2026-12-02 با پروب ۳ ثانیه‌ای): هر کلید یک «سطل توکن» دارد؛
 * در انفجار ۳ ثانیه‌ای فقط تا سقف cap درخواست در ثانیه بدون 429 می‌پذیرد.
 * این ماژول سقف‌ها را از config می‌خواند و هدف (۷۰rps TONAPI + ۳۰rps Toncenter) را
 * بین کلیدها «دقیق و بدون سرریز سقف هر کلید» تقسیم می‌کند:
 *   • جمع سقف‌ها ≥ هدف  → هدف دقیقاً توزیع می‌شود.
 *   • جمع سقف‌ها < هدف  → بیشینهٔ ممکن بدون 429 استفاده می‌شود (effective < target).
 * توزیعِ هر کلید فقط «مجموع مجاز در ثانیهٔ کلید» است؛ تقسیم بین انفجارهای هم‌زمان
 * با فرماندار (lib/governor.js) انجام می‌شود تا هیچ کلیدی هرگز از سقفش رد نشود.
 */
class KeyBudget {
  /**
   * @param entries [{id, key, cap}]  cap = درخواست مجاز در هر ثانیه
   * @param targetRps هدف کل (مثلاً 70)
   */
  constructor(entries, targetRps) {
    this.entries = (entries || []).filter((e) => e.cap > 0);
    this.targetRps = targetRps;
    this.totalCap = this.entries.reduce((s, e) => s + e.cap, 0);
    this.effectiveRps = Math.min(targetRps, this.totalCap);
    this.allocation = this._apportion();
    if (this.entries.length === 0 && targetRps > 0) throw new Error('هیچ کلید فعالی برای این شبکه نیست');
  }

  /** توزیع متناسب با سقف‌ها؛ سقف هر کلید هرگز رد نمی‌شود */
  _apportion() {
    const alloc = new Map();
    if (!this.entries.length) return alloc;
    const eff = this.effectiveRps;
    const sorted = [...this.entries].sort((a, b) => b.cap - a.cap);
    let remaining = eff;
    const shares = sorted.map((e) => ({ e, exact: (eff * e.cap) / this.totalCap }));
    for (const s of shares) {
      const base = Math.min(s.e.cap, Math.floor(s.exact));
      alloc.set(s.e.id, { key: s.e.key, n: base });
    }
    let assigned = [...alloc.values()].reduce((x, a) => x + a.n, 0);
    const rest = shares
      .map((s) => ({ id: s.e.id, frac: s.exact - Math.floor(s.exact), room: s.e.cap - alloc.get(s.e.id).n }))
      .sort((a, b) => b.frac - a.frac);
    while (assigned < remaining) {
      let progressed = false;
      for (const r of rest) {
        if (assigned >= remaining) break;
        const cur = alloc.get(r.id);
        if (cur && r.room > 0) { cur.n += 1; r.room -= 1; assigned++; progressed = true; }
      }
      if (!progressed) break;
    }
    return alloc;
  }

  describe() {
    return [...this.allocation.entries()].map(([id, a]) => `${id}:${a.n}/s`).join(' ');
  }
}

module.exports = { KeyBudget };
