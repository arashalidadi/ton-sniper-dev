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
 *  • پیشوندِ هر اجرا (runTag) + نشانِ مسیر: هر BOC در اکسپلورر می‌گوید از کدام اجرا و
 *    کدام مسیر آمده — «k7f3P coffee 2» یعنی استخرِ اجرای k7f3، «k7f3S 91827364» یعنی
 *    شلیک سایهٔ همان اجرا. برای دیدن «کدام اجرا/مسیر برنده شد» هیچ ابزار دیگری لازم نیست.
 *
 * هزینه در مسیر داغ: صفر — فقط محاسبهٔ اندیس.
 */
class CommentSource {
  /**
   * @param cfg      cfg.COMMENTS از config
   * @param destList آرایهٔ مقصدها (raw)؛ تک‌عضوی = حالت single
   * @param poolTarget اندازهٔ استخر BOC (برای تضمین یکتایی داخل یک انفجار)
   */
  constructor(cfg, destList, poolTarget, runTag) {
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
    // ---- حالت عددیِ تصادفی (شبیه کدهای قدیمی — هر BOC یک عدد تازه) ----
    this.style = (cfg && cfg.style) || 'words';
    this.digits = Math.max(4, Math.min(12, (cfg && cfg.digits) || 8));
    this.prefix = (cfg && typeof cfg.prefix === 'string') ? cfg.prefix : '';
    this._seen = new Set();          // یکتایی در پنجرهٔ اخیر (بدون رشد نامحدود)
    this._seenMax = Math.max(512, (poolTarget || 340) * 4);
    this._seenQueue = [];
    this._rndState = (Math.random() * 2 ** 32) >>> 0;   // xorshift — ارزان‌تر از Math.random در حلقه
    this.counter = Math.floor(Math.random() * 1e6); // شروع تصادفی — الگوی ثابت بین ری‌استارت‌ها دیده نمی‌شود
    this.enabled = !cfg || cfg.enabled !== false;
    this.cycleLen = this.dests.length * this.phrases.length * this.salt;
    // ---- پیشوند اجرا و نشانِ مسیر (خواستهٔ کاربر: از کامنت بفهمم سایه بود یا استخر، و کدام اجرا) ----
    //  runTag از بیرون (watchtower) می‌آید؛ اگر خالی باشد هیچ پیشوندی اضافه نمی‌شود (ابزارها)
    this.runTag = String(runTag || (cfg && cfg.runTag) || '').trim().replace(/\s+/g, '').slice(0, 12);
    const mk = (cfg && cfg.marks) || {};
    this.marks = {
      pool: String(mk.pool || 'P').slice(0, 2),
      shadow: String(mk.shadow || 'S').slice(0, 2),
    };
    //  جداکننده: بین پیشوند و متن کامنت؛ اگر runTag خالی است چیزی اضافه نمی‌شود
    this.sep = (cfg && typeof cfg.markSep === 'string') ? cfg.markSep : '-';
  }

  /** عدد تصادفیِ یکتا در پنجرهٔ اخیر (xorshift32 → عدد n رقمی) */
  _numeric() {
    const min = 10 ** (this.digits - 1);
    const span = 9 * min;
    for (let tries = 0; tries < 8; tries++) {
      let x = this._rndState;
      x ^= x << 13; x >>>= 0;
      x ^= x >>> 17;
      x ^= x << 5;  x >>>= 0;
      this._rndState = x;
      const n = min + (x % span);
      const c = this.prefix + String(n);
      if (this._seen.has(c)) continue;
      this._seen.add(c);
      this._seenQueue.push(c);
      if (this._seenQueue.length > this._seenMax) {
        const old = this._seenQueue.shift();
        this._seen.delete(old);
      }
      return c;
    }
    // در صورت برخورد پیاپی (تقریباً محال): پسوند ضدتصادم
    const c = this.prefix + String(min + (this.counter++ % span));
    this._seen.add(c); this._seenQueue.push(c);
    return c;
  }

  /**
   * آیتم بعدی: {destRaw, comment} — O(1)
   * @param {'pool'|'shadow'|null} kind  نشانِ مسیر؛ null = بدون پیشوند (ابزارها/تست‌ها)
   */
  next(kind) {
    const tag = kind && this.runTag ? this.runTag + (this.marks[kind] || '') + this.sep : '';
    const i = this.counter++;
    if (this.enabled && this.style === 'numeric') {
      const destRaw = this.dests[i % this.dests.length];
      return { destRaw, comment: tag + this._numeric() };
    }
    const destRaw = this.dests[i % this.dests.length];
    if (!this.enabled) return { destRaw, comment: '' };
    const commentBase = this.phrases[Math.floor(i / this.dests.length) % this.phrases.length];
    // نمک فقط بعد از یک دورِ کاملِ (مقصد × کامنت) عوض می‌شود — با i % salt، دورهٔ تکرار
    // lcm(dests×phrases, salt) می‌شد و با لیست کامنت کوتاه، ترکیب تکراری در یک انفجار
    // دیده می‌شد (مثلاً ۱ مقصد × ۵۰ کامنت × ۴ نمک: تکرار در i=100). این‌گونه دوره = حاصل‌ضرب کامل.
    const pad = ' '.repeat(Math.floor(i / (this.dests.length * this.phrases.length)) % this.salt);
    return { destRaw, comment: tag + commentBase + pad };
  }

  /** پیشوندِ همین اجرا (برای لاگ/پنل) — مثلاً `k7f3P-` و `k7f3S-` */
  tagInfo() {
    if (!this.runTag) return null;
    return {
      run: this.runTag,
      pool: this.runTag + this.marks.pool + this.sep,
      shadow: this.runTag + this.marks.shadow + this.sep,
    };
  }

  /** اطلاعات برای بنر استارتاپ */
  describe() {
    if (this.style === 'numeric') {
      return `کامنت‌ها: عددیِ تصادفی ${this.digits} رقمی (یکتا در پنجرهٔ ${this._seenMax}) × ${this.dests.length} مقصد = BOC یکتا`;
    }
    return `کامنت‌ها: ${this.phrases.length} عبارت × ${this.dests.length} مقصد × ${this.salt} نمک = چرخهٔ ${this.cycleLen.toLocaleString('en')} BOC یکتا`;
  }
}

module.exports = { CommentSource };
