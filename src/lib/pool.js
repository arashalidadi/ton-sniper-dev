/**
 * lib/pool.js — استخر BOC از پیش‌ساخته به‌ازای هر (ولت × نسخه)
 *
 * چرا استخر؟ لحظهٔ تشخیص باید فقط «شلیک» باشد؛ ساخت BOC چند میلی‌ثانیه طول می‌کشد
 * که در مسیر داغ ممنوع است. قواعد انقضا (اثبات‌شده):
 *   • seqno=0 (اکانت نابود/ناموجود) → پیام هرگز منقضی نمی‌شود → استخر فقط یک‌بار ساخته می‌شود.
 *   • seqno>0 (اکانت فعال)          → پیام بعد از ~۶۰ ثانیه منقضی می‌شود → بازسازی دوره‌ای.
 * هر build بین هر BOC یک مکث واقعی (setImmediate) دارد تا حلقهٔ رویداد و تایمرهای
 * انفجار هرگز گرسنه نشوند.
 * seqno هرگز اینجا با درخواستِ مسیر داغ خوانده نمی‌شود — فقط در پمپ پس‌زمینه (rpc).
 */
class BocPool {
  /**
   * @param tag        مثل W1|v4R2
   * @param target     اندازهٔ هدف استخر
   * @param builder    از lib/boc (build({destRaw, comment}, seqno))
   * @param source     منبع (مقصد × کامنت) — CommentSource سراسری
   * @param rpc        RpcPool برای خواندن seqno
   * @param logj       لاگر
   * @param onReady    (tag, size, target)
   */
  constructor({ tag, target, builder, source, rpc, logj, onReady }) {
    this.tag = tag;
    this.target = target;
    this.builder = builder;
    this.source = source;
    this.rpc = rpc;
    this.logj = logj;
    this.onReady = onReady || (() => {});
    this.items = [];
    this.seqnoCache = 0;
    this.seqnoKnown = false;
    this.neverExpire = true;   // تا وقتی seqno>0 دیدیم false می‌شود
    this.pumping = false;
    this.built = 0;
    this.lastRebuild = 0;
    this.activeMs = 40000;
    this.lastSeqnoAt = 0;
  }

  get size() { return this.items.length; }
  get ready() { return this.items.length >= this.target; }

  start() {
    this.pumping = true;
    this.lastRebuild = Date.now();
    this._pump();
    return this;
  }

  stop() { this.pumping = false; }

  async _readSeqno() {
    // cache کوتاه ۱ ثانیه‌ای تا پمپ‌های پرتکرار RPC مداوم نزنند
    if (this.seqnoKnown && Date.now() - this.lastSeqnoAt < 1000) return this.seqnoCache;
    const s = await this.rpc.seqno(this.builder.address);
    this.seqnoCache = s;
    this.lastSeqnoAt = Date.now();
    this.seqnoKnown = true;
    this.neverExpire = s === 0;
    return s;
  }

  /** پمپ پس‌زمینه: استخر را تا target پر نگه می‌دارد؛ کاملاً غیرمسدودکننده */
  async _pump() {
    if (!this.pumping) return;
    try {
      await this._readSeqno();
      let builtInThisPass = 0;
      while (this.items.length < this.target && this.pumping) {
        const { destRaw, comment } = this.source.next();
        const item = await this.builder.build({ destRaw, comment }, this.seqnoCache);
        this.items.push(item);
        this.built++; builtInThisPass++;
        if ((builtInThisPass & 3) === 0) await new Promise((r) => setImmediate(r)); // نفس
      }
      if (builtInThisPass > 0) this.onReady(this.tag, this.items.length, this.target);
    } catch (e) {
      if (this.logj) this.logj.write({ type: 'pool-error', tag: this.tag, err: String(e.message).slice(0, 140), ts: Date.now() });
    }
    if (this.pumping) setTimeout(() => this._pump(), 300).unref();
  }

  /** شلیک: یک BOC آماده بردار (بدون هیچ انتظار) */
  pop() { return this.items.shift() || null; }

  /** بازسازی کامل — بعد از پایان انفجار یا تغییر وضعیت اکانت */
  rebuild(reason) {
    this.lastRebuild = Date.now();
    this.items.length = 0;
    this.seqnoKnown = false; // پمپِ بعدی seqno تازه می‌خواند (مثلاً بعد از برداشت → 0)
    if (this.logj) this.logj.write({ type: 'pool-rebuild', tag: this.tag, reason, ts: Date.now() });
    this._pump();
  }

  /** بازسازی دوره‌ای فقط برای اکانت فعال (پیام‌های seqno>0 منقضی می‌شوند) */
  tickPeriodic(now) {
    if (!this.pumping || this.neverExpire) return;
    if (now - this.lastRebuild > this.activeMs) this.rebuild('expiry-60s');
  }
}

module.exports = { BocPool };
