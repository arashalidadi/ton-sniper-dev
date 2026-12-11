/**
 * lib/comments.js — منبع سراسری (مقصد × کامنت انسانی) با یکتایی تضمین‌شدهٔ BOC
 *
 * طرح (پیشنهاد پذیرفته‌شدهٔ کاربر):
 *  • کامنت‌ها ۱-۳ کلمهٔ عادی شبیه انسان: «coffee»، «invoice 3»، «rent 2» …
 *  • مقصدها چرخشی بین آدرس‌های pool (در حالت single فقط یک آدرس).
 *  • ترکیب (مقصد × کامنت × فاصلهٔ نامرئی انتهایی) در طول یک «چرخه» هرگز تکرار نمی‌شود؛
 *    طول چرخه L = مقصدها × کامنت‌ها × نمک (۴ حالت فاصلهٔ نامرئی).
 *    شرط یکتایی داخل انفجار: L ≥ اندازهٔ استخر (≈ ۳۴۰) — اینجا خودکار برقرار می‌شود.
 *  • فاصلهٔ نامرئی انتهایی («coffee » در برابر «coffee») در اکسپلورر یکسان دیده می‌شود
 *    ولی هش BOC را عوض می‌کند — یکتایی حتی وقتی فقط یک مقصد داریم هم تضمین می‌شود.
 *  • شمارهٔ چرخه هرگز به عقب برنمی‌گردد؛ بین انفجارهای مختلف هم ترکیب‌ها جابه‌جا می‌شوند.
 *
 * هزینه در مسیر داغ: صفر — فقط محاسبهٔ اندیس.
 */
class CommentSource {
  /**
   * @param cfg      cfg.COMMENTS از config
   * @param destList آرایهٔ مقصدها (raw)؛ تک‌عضوی = حالت single
   * @param poolTarget اندازهٔ استخر BOC (برای تضمین یکتایی داخل یک انفجار)
   */
  constructor(cfg, destList, poolTarget) {
    this.dests = destList && destList.length ? destList : ['0:0000000000000000000000000000000000000000000000000000000000000000'];
    const base = (cfg && Array.isArray(cfg.phrases) ? cfg.phrases : ['payment']).filter((p) => typeof p === 'string' && p.length);
    const variants = Math.max(1, (cfg && cfg.variants) || 8);
    // گسترش: هر عبارت × پسوند عددی ۱..N («invoice 1» … «invoice 8»)
    const expanded = [];
    for (const p of base) {
      expanded.push(p);
      for (let v = 1; v <= variants; v++) expanded.push(`${p} ${v}`);
    }
    // حداقل اندازهٔ کامنت‌ها: چرخه باید ≥ استخر باشد
    const salt = Math.max(1, (cfg && cfg.saltSpaces) || 4);
    const needC = Math.max(50, Math.ceil(poolTarget / (this.dests.length * salt)));
    this.phrases = expanded.length >= needC ? expanded : expanded.concat(
      Array.from({ length: needC - expanded.length }, (_, i) => `payment ${i + 1}`),
    );
    this.salt = salt;
    this.counter = Math.floor(Math.random() * 1e6); // شروع تصادفی — الگوی ثابت بین ری‌استارت‌ها دیده نمی‌شود
    this.enabled = !cfg || cfg.enabled !== false;
    this.cycleLen = this.dests.length * this.phrases.length * this.salt;
  }

  /** آیتم بعدی: {destRaw, comment} — O(1) */
  next() {
    const i = this.counter++;
    const destRaw = this.dests[i % this.dests.length];
    if (!this.enabled) return { destRaw, comment: '' };
    const commentBase = this.phrases[Math.floor(i / this.dests.length) % this.phrases.length];
    // نمک فقط بعد از یک دورِ کاملِ (مقصد × کامنت) عوض می‌شود — با i % salt، دورهٔ تکرار
    // lcm(dests×phrases, salt) می‌شد و با لیست کامنت کوتاه، ترکیب تکراری در یک انفجار
    // دیده می‌شد (مثلاً ۱ مقصد × ۵۰ کامنت × ۴ نمک: تکرار در i=100). این‌گونه دوره = حاصل‌ضرب کامل.
    const pad = ' '.repeat(Math.floor(i / (this.dests.length * this.phrases.length)) % this.salt);
    return { destRaw, comment: commentBase + pad };
  }

  /** اطلاعات برای بنر استارتاپ */
  describe() {
    return `کامنت‌ها: ${this.phrases.length} عبارت × ${this.dests.length} مقصد × ${this.salt} نمک = چرخهٔ ${this.cycleLen.toLocaleString('en')} BOC یکتا`;
  }
}

module.exports = { CommentSource };
