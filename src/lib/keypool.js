/**
 * lib/keypool.js — «سبد کلید» با سقف واقعی، انتخاب تصادفی و کیسهٔ توکن
 *
 * چرا: سقف هر کلید در config نوشته شده ولی هیچ‌جا **اجرا** نمی‌شد؛ نتیجه: در حالت عادی
 * (بدون هیچ رویدادی) صدها درخواست seqno روی Toncenter می‌رفت و به 429 می‌خورد.
 * قانون کاربر: هر درخواست باید روی کلیدها **پخش تصادفی** شود و سقف هر کلید رعایت شود،
 * تا وقتی چند سرور/چند نسخه از برنامه اجرا می‌شود هیچ کلیدی به سقف نخورد.
 *
 * سه سبد مستقل:
 *   • send  → کلیدهای TONAPI  (فقط و فقط ارسال BOC؛ خواندن ممنوع)
 *   • read  → کلیدهای Toncenter (همهٔ کارهای عادی: seqno، موجودی، جتونی، NFT، ابزار)
 *   • aux   → هر چیز دیگر (ابزارها/پنل/الرت) — همان کلیدهای read با اولویت پایین
 *
 * طرز کار هر کلید: Token Bucket با ظرفیت = cap (درخواست بر ثانیه) و پرشدگی پیوسته.
 *   take()  → اگر کلیدی توکن داشت، **تصادفی** یکی را برمی‌دارد؛ وگرنه کوتاه صبر می‌کند.
 *   penalty() → روی 429/403 کلید را برای چند ثانیه کنار می‌گذارد (بدون حذف).
 */
'use strict';

class Bucket {
  constructor(key, cap) {
    this.key = key;
    this.id = key.id;
    this.cap = Math.max(0.2, Number(cap) || 1);
    this.tokens = Math.min(1, this.cap);   // شروع «آرام» (بدون انفجار اولیهٔ cap)
    this.last = Date.now();
    this.coolUntil = 0;              // جریمهٔ 429
    this.ok = 0; this.err = 0;
  }
  refill(now) {
    const dt = (now - this.last) / 1000;
    if (dt <= 0) return;
    this.tokens = Math.min(this.cap, this.tokens + dt * this.cap);
    this.last = now;
  }
  available(now) {
    if (now < this.coolUntil) return 0;
    this.refill(now);
    return this.tokens;
  }
  spend(now) {
    this.refill(now);
    this.tokens = Math.max(0, this.tokens - 1);
  }
}

class KeyRing {
  /**
   * @param {Array<{id:string,key:string,caps?:object,net?:string}>} keys
   * @param {{net?:string, capDefault?:number, label?:string}} opts
   */
  constructor(keys, opts = {}) {
    this.label = opts.label || 'ring';
    this.net = opts.net || 'mainnet';
    const capDefault = opts.capDefault == null ? 1 : opts.capDefault;
    this.buckets = (keys || []).filter((k) => k && k.key).map((k) => {
      const cap = (k.caps && (k.caps[this.net] != null ? k.caps[this.net] : k.caps.mainnet)) || capDefault;
      return new Bucket(k, cap);
    });
    this.totalCap = this.buckets.reduce((a, b) => a + b.cap, 0);
  }

  get size() { return this.buckets.length; }

  /** یک کلید با توکن آزاد — تصادفی بین همهٔ آزادها (پخش بار بین سرورها/نسخه‌ها) */
  pick() {
    const now = Date.now();
    const free = this.buckets.filter((b) => b.available(now) >= 1);
    if (!free.length) return null;
    return free[(Math.random() * free.length) | 0];
  }

  /**
   * کلید بگیر؛ اگر هیچ کلیدی توکن نداشت، تا آزاد شدن کوتاه صبر می‌کند (پیش‌فرض ۳ ثانیه).
   * هرگز throw نمی‌کند — در بدترین حالت کلیدی با کمترین جریمه را می‌دهد.
   */
  async take(waitMs = 3000) {
    if (!this.buckets.length) return null;
    const t0 = Date.now();
    for (;;) {
      const b = this.pick();
      if (b) { b.spend(Date.now()); b.ok++; return b; }
      if (Date.now() - t0 >= waitMs) {
        // همه در جریمه یا خالی‌اند: زودترین آزادشدنی
        const now = Date.now();
        const soon = this.buckets.slice().sort((x, y) => x.coolUntil - y.coolUntil)[0];
        soon.refill(now);
        if (soon.tokens < 1) soon.tokens = 1;      // عبور اضطراری (بهتر از توقف کامل)
        soon.spend(now);
        return soon;
      }
      await new Promise((r) => setTimeout(r, 25 + Math.random() * 50));
    }
  }

  /** 429/403 ⇒ این کلید چند ثانیه کنار برود (باقی سبد کار می‌کند) */
  penalty(keyOrId, ms = 5000) {
    const id = keyOrId && keyOrId.id != null ? keyOrId.id : keyOrId;
    for (const b of this.buckets) if (b.id === id) { b.coolUntil = Date.now() + ms; b.err++; }
  }

  stats() {
    const now = Date.now();
    return this.buckets.map((b) => ({
      id: b.id, cap: +b.cap.toFixed(1), tokens: +b.available(now).toFixed(1),
      cooling: now < b.coolUntil ? Math.ceil((b.coolUntil - now) / 1000) : 0, ok: b.ok, err: b.err,
    }));
  }
}

module.exports = { KeyRing, Bucket };
