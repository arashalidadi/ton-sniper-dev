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
 * نکتهٔ مهم: وقتی استخر پر است هیچ درخواست الکی زده نمی‌شود (قبلاً پمپ هر ~۳۰۰ms seqno
 * می‌خواند و هزاران درخواست بی‌دلیل به تون‌سنتر می‌فرستاد). خواندن seqno فقط:
 *   • استخر پر نیست (در حال پر شدن)
 *   • هر seqnoRecheckMs (پیش‌فرض ۵۵ ثانیه — سقف سخت ۶۰ ثانیه) حتی وقتی استخر پر است:
 *     اگر seqno عوض شده باشد، BOCهای استخر بی‌اعتبار شده‌اند → خودکار rebuild
 *     (این همان «سکنو باید حداقل هر یک دقیقه خوانده شود» است؛ هزینه: ۱ درخواست در
 *     دقیقه به‌ازای هر استخر — نه بیشتر)
 *   • بازسازی دوره‌ای اکانت فعال (tickPeriodic، هر activeMs)
 * روی خطا هم عقب‌نشینی تصاعدی تا ۳۰ ثانیه — سیلِ تلاش ممنوع.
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
  constructor({ tag, target, builder, source, rpc, logj, onReady, activeMs, seqnoRecheckMs, bootJitterMs }) {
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
    // بازسازی دوره‌ای اکانت فعال — هماهنگ با اعتبار ۶۰۰ ثانیهٔ پیام‌ها (BOC_VALID_SEC در boc.js):
    // هر ۴۸۰ ثانیه؛ قبلاً ۴۰ ثانیه بود و چرخهٔ بی‌پایان بازسازی + هزاران درخواست می‌ساخت
    this.activeMs = activeMs || 480000;
    // بازخوانی دوره‌ای seqno (حتی وقتی استخر پر است) — سقف سخت ۶۰ ثانیه:
    // اگر seqno عوض شود، تمام BOCهای استخر با seqno کهنه‌اند و ارسال‌شان بی‌فایده است،
    // پس به‌جای انفجارِ هدررفته، استخر با seqno تازه بازسازی می‌شود.
    //  ۰ (یا false) = «بازخوانی دوره‌ای خاموش»: فقط rebuild رویدادی (پایان انفجار/تغییر وضعیت).
    //  در غیر این صورت بین ۵ ثانیه و ۶۰ ثانیه clamp می‌شود.
    const raw = seqnoRecheckMs === 0 || seqnoRecheckMs === false ? 0 : (Number(seqnoRecheckMs) || 55000);
    //  بازهٔ «بی‌کاری» استخرِ پر: قانون کاربر «seqno فقط یک‌بار در استارت».
    //  قبلاً ۵ ثانیه بود ⇒ ۱۱۴ استخر × ۱/۵s ≈ ۲۳ درخواست در ثانیه روی Toncenter بدون
    //  هیچ رویدادی (منبع اصلی 429). حالا پیش‌فرض ۵ دقیقه با جیتر تا هیچ‌وقت هم‌زمان نشوند.
    this.seqnoRecheckMs = raw === 0 ? 0 : Math.max(15000, Math.min(900000, raw));
    this.bootJitterMs = Math.max(0, Number(bootJitterMs) || 0);
    this.lastSeqnoAt = 0;
    this.errStreak = 0;        // عقب‌نشینی روی خطای پیاپی RPC
    this._refillPending = false;
    this._inPump = false;      // گارد: هرگز دو پمپ هم‌زمان (قبلاً pop/rebuild/timer پمپ‌ها را
                               // روی هم می‌انداختند ⇒ array از target بزرگ‌تر و رشد حافظه)
    this.hardCap = this.target + 20;
    this._readyWaiters = new Set();   // منتظرانِ «استخر به اندازهٔ کافی پر شد»
  }

  get size() { return this.items.length; }
  get ready() { return this.items.length >= this.target; }

  start() {
    this.pumping = true;
    this.lastRebuild = Date.now();
    //  پخش‌کردن «ساخت اولیهٔ استخرها» در زمان (خواستهٔ کاربر: هیچ‌چیز متمرکز نباشد)
    if (this.bootJitterMs > 0) setTimeout(() => { if (this.pumping) this._pump(); }, Math.random() * this.bootJitterMs).unref();
    else this._pump();
    return this;
  }

  stop() { this.pumping = false; }

  /** منبع seqno از بیرون (AddrStates): اگر مقدار تازه داشت، هیچ درخواستی زده نمی‌شود */
  setSeqnoSource(fn) { this.seqnoOf = fn; }

  async _readSeqno() {
    //  ۱) حافظهٔ زنده (prime استارت + استریم) — صفر درخواست.
    //  منبع می‌تواند Promise برگرداند (منتظرِ prime همان آدرس) — پمپ پس‌زمینه است،
    //  انتظارش هیچ اثری روی مسیر داغ ندارد و مانع سیلِ درخواست seqno در استارت می‌شود.
    try {
      if (typeof this.seqnoOf === 'function') {
        const v = await this.seqnoOf(this.builder.address);
        if (v !== null && v !== undefined && Number.isFinite(Number(v))) {
          this.seqnoCache = Number(v);
          this.lastSeqnoAt = Date.now();
          this.seqnoKnown = true;
          this.neverExpire = this.seqnoCache === 0;
          return this.seqnoCache;
        }
      }
    } catch (e) { /* می‌رویم سراغ RPC */ }
    return this._readSeqnoRpc();
  }

  async _readSeqnoRpc() {
    // cache کوتاه ۱ ثانیه‌ای تا پمپ‌های پرتکرار RPC مداوم نزنند
    if (this.seqnoKnown && Date.now() - this.lastSeqnoAt < 1000) return this.seqnoCache;
    const s = await this.rpc.seqno(this.builder.address);
    this.seqnoCache = s;
    this.lastSeqnoAt = Date.now();
    this.seqnoKnown = true;
    this.neverExpire = s === 0;
    return s;
  }

  /** پمپ پس‌زمینه: استخر را تا target پر نگه می‌دارد؛ کاملاً غیرمسدودکننده.
   *  وقتی استخر پر است، seqno فقط هر seqnoRecheckMs (۵۵ ثانیه، سقف ۶۰) یک‌بار خوانده
   *  می‌شود تا اگر عوض شده باشد استخر با seqno تازه بازسازی شود — هیچ درخواست الکی. */
  async _pump() {
    if (!this.pumping || this._inPump) return;   // پمپِ در حال اجرا خودش بعدی را زمان‌بندی می‌کند
    this._inPump = true;
    const full = this.items.length >= this.target;
    try {
      const staleSeqno = this.seqnoRecheckMs > 0 && Date.now() - this.lastSeqnoAt > this.seqnoRecheckMs;
      const needSeqno = !full || staleSeqno;
      if (needSeqno) {
        const prev = this.seqnoKnown ? this.seqnoCache : null;
        const s = await this._readSeqno();
        // استخر پر است ولی seqno عوض شده ⇒ BOCهای موجود با seqno کهنه‌اند:
        // بازسازی فوری (rebuild خودش پمپ تازه را زمان‌بندی می‌کند)
        if (full && prev !== null && s !== prev) {
          if (this.logj) this.logj.write({ type: 'seqno-changed', tag: this.tag, from: prev, to: s, ts: Date.now() });
          this.rebuild('seqno-changed');
          return;
        }
      }
      let builtInThisPass = 0;
      while (this.items.length < this.target && this.pumping && this.items.length < this.hardCap) {
        const { destRaw, comment } = this.source.next('pool');   // نشان P = BOC استخر (پیشوند اجرا)
        const item = await this.builder.build({ destRaw, comment }, this.seqnoCache);
        this.items.push(item);
        this.built++; builtInThisPass++;
        if (this._readyWaiters.size) for (const f of [...this._readyWaiters]) { try { f(); } catch (e) {} }
        if ((builtInThisPass & 3) === 0) await new Promise((r) => setImmediate(r)); // نفس
      }
      if (builtInThisPass > 0) this.onReady(this.tag, this.items.length, this.target);
      this.errStreak = 0;
    } catch (e) {
      this.errStreak = (this.errStreak || 0) + 1;
      if (this.logj) this.logj.write({ type: 'pool-error', tag: this.tag, err: String(e.message).slice(0, 140), ts: Date.now() });
    }
    // زمان‌بندی بعدی — سیلِ درخواست ممنوع:
    // مهم: عقب‌نشینی خطا اول می‌آید. قبلاً «در حال پر شدن» اول بود و وقتی RPC خطا می‌داد
    // (مثلاً 429)، پمپ هر ۳۰۰ms با خواندن seqno دوباره تلاش می‌کرد — ۱۵ استخر × ~۳
    // درخواست در ثانیه = سیل درخواست‌های بی‌دلیل که خودش 429 بعدی می‌ساخت (طوفان واقعی).
    let delay;
    if (this.errStreak) delay = Math.min(30000, 2000 * this.errStreak);   // عقب‌نشینی تصاعدی روی خطا
    else if (this.items.length < this.target) delay = 300;                // در حال پر شدن
    else if (this.neverExpire) delay = 900000;                            // پر + اکانت خاموش => کاملاً ساکت
    else delay = this.seqnoRecheckMs;                                     // پر + فعال => فقط هر seqnoRecheckMs
    //  جیتر: بدون آن ۱۱۴ استخر در لحظهٔ صفر هم‌زمان بیدار می‌شوند (موج انفجاری درخواست)
    delay = Math.round(delay * (0.85 + Math.random() * 0.3));
    this._inPump = false;
    if (this.pumping) setTimeout(() => this._pump(), delay).unref();
  }

  /** شلیک: یک BOC آماده بردار (بدون هیچ انتظار) — پرکردن دوباره در پس‌زمینه */
  pop() {
    const item = this.items.shift() || null;
    if (this.pumping && this.items.length < this.target && !this._refillPending) {
      this._refillPending = true;
      setTimeout(() => { this._refillPending = false; this._pump(); }, 100).unref();
    }
    return item;
  }

  /**
   * بازخوانی فوری seqno و — اگر عوض شده — بازسازی استخر با seqno تازه.
   * چرا: در انفجار، ۳۰۰ پیام با یک seqno می‌روند؛ اگر رقیب (یا کد قدیمی خودمان)
   * یک پیام را قبل از ما پذیرفته باشد، seqno جلو می‌رود و بقیهٔ پیام‌های ما «state»
   * می‌خورند. قبلاً تا ۵۵ ثانیه یا تا abort شدن ۳۰ پیام هیچ بازسازی‌ای نبود ⇒
   * کل پنجرهٔ مسابقه با BOCهای مرده تلف می‌شد. حالا اولین «state» یعنی:
   * خواندن فوری seqno + (اگر عوض شده) بازسازی سریع (۰٫۳۵ms/BOC ⇒ ۳۴۰ BOC ≈ ۱۲۰ms).
   */
  async refreshIfChanged(reason, opts) {
    if (this._refreshing) return false;
    this._refreshing = true;
    try {
      const prev = this.seqnoKnown ? this.seqnoCache : null;
      this.lastSeqnoAt = 0;              // cache ۱ ثانیه‌ای را دور بزن
      //  force = «حافظه را باور نکن، از زنجیره بخوان». لازم است وقتی provider پیام ما را
      //  با «seqno/state غلط» رد کرد: حافظه می‌گوید X، زنجیره می‌گوید Y، و فقط Y درست است.
      let s;
      if (opts && opts.force && this.rpc && typeof this.rpc.seqno === 'function') {
        try { s = await this.rpc.seqno(this.builder.address); } catch (e) { s = await this._readSeqno(); }
      } else {
        s = await this._readSeqno();
      }
      if (prev === null || s !== prev) {
        if (this.logj) this.logj.write({ type: 'seqno-refresh', tag: this.tag, from: prev, to: s, reason, ts: Date.now() });
        this.rebuild(reason);
        this._refreshing = false;
        return true;
      }
    } catch (e) { /* پمپ خودش عقب‌نشینی دارد */ }
    this._refreshing = false;
    return false;
  }

  /**
   * «چشم» خبر می‌دهد seqno عوض شده (مثلاً یک تراکنش خروجی از این ولت در استریم دیده شد)
   * ⇒ بدون هیچ درخواست شبکه‌ای، cache را جلو می‌بریم و استخر را بازسازی می‌کنیم.
   * فقط عدد بزرگ‌تر پذیرفته می‌شود (عقب‌رفتن = دادهٔ کهنه یا اشتباه).
   * فعلاً به Listeners وصل نشده؛ چون شکل دقیق payload استریم باید روی سرور تأیید شود.
   */
  hintSeqno(n, reason) {
    const v = Number(n);
    if (!Number.isFinite(v) || v < 0) return false;
    if (this.seqnoKnown && v <= this.seqnoCache) return false;
    const prev = this.seqnoKnown ? this.seqnoCache : null;
    this.seqnoCache = v;
    this.seqnoKnown = true;
    this.lastSeqnoAt = Date.now();
    this.neverExpire = v === 0;
    if (this.logj) this.logj.write({ type: 'seqno-hint', tag: this.tag, from: prev, to: v, reason, ts: Date.now() });
    this.rebuild(reason || 'ws-hint');
    return true;
  }

  /**
   * seqno تازه از استریم (بدون هیچ درخواست شبکه).
   * اگر استخر با seqno قدیمی پر شده باشد ⇒ بازسازی فوری. این همان «حافظهٔ زنده» است
   * که جای بازخوانی دوره‌ایِ seqno را می‌گیرد.
   */
  applySeqno(n, reason) {
    const v = Number(n);
    if (!Number.isFinite(v) || v < 0) return false;
    if (this.seqnoKnown && v <= this.seqnoCache) return false;
    const prev = this.seqnoKnown ? this.seqnoCache : null;
    this.seqnoCache = v;
    this.seqnoKnown = true;
    this.lastSeqnoAt = Date.now();
    this.neverExpire = v === 0;
    if (this.logj) this.logj.write({ type: 'seqno-ws', tag: this.tag, from: prev, to: v, reason: reason || 'ws', ts: Date.now() });
    this.rebuild(reason || 'ws-seqno');
    return true;
  }

  /**
   * seqno را با زور روی یک عدد می‌گذارد و بازمی‌سازد — بدون خواندن زنجیره.
   * لازم برای حالت نابودگر (sendMode&32): بعد از برداشت موفق، حساب نابود شده و seqno
   * «قطعاً» صفر است؛ اگر همان لحظه از زنجیره بخوانیم ممکن است هنوز ۱ برگردد و استخر
   * با BOC بی‌stateInit پر شود (همان باگ ۲۰۲۶-۱۲).
   */
  forceSeqno(n, reason) {
    const v = Number(n);
    if (!Number.isFinite(v) || v < 0) return false;
    const prev = this.seqnoKnown ? this.seqnoCache : null;
    //  عمداً rebuild() صدا نمی‌شود: آن seqnoKnown را false می‌کند و پمپ دوباره از زنجیره
    //  می‌خواند — همان چیزی که نباید بشود (زنجیره ممکن است هنوز ۱ بگوید).
    this.items.length = 0;
    this.lastRebuild = Date.now();
    this.seqnoCache = v;
    this.seqnoKnown = true;
    this.neverExpire = v === 0;
    this.lastSeqnoAt = Date.now();
    if (this.logj) this.logj.write({ type: 'seqno-force', tag: this.tag, from: prev, to: v, reason: reason || 'force', ts: Date.now() });
    this._pump();
    return true;
  }

  /**
   * تا پر شدنِ حداقلی استخر صبر کن (حداکثر ms). برای لحظه‌ای که seqno را تازه
   * تأیید کرده‌ایم و نمی‌خواهیم با استخرِ نیمه‌ساخته شلیک کنیم.
   */
  waitReady(minCount, ms = 250) {
    const need = Math.max(1, Math.min(Number(minCount) || this.target, this.target));
    if (this.items.length >= need) return Promise.resolve(true);
    return new Promise((resolve) => {
      let done = false;
      const check = () => {
        if (done) return;
        if (this.items.length >= need) { done = true; clearTimeout(t); this._readyWaiters.delete(check); resolve(true); }
      };
      const t = setTimeout(() => { if (done) return; done = true; this._readyWaiters.delete(check); resolve(false); }, ms);
      t.unref?.();
      this._readyWaiters.add(check);
    });
  }

  /** بازسازی کامل — بعد از پایان انفجار یا تغییر وضعیت اکانت */
  rebuild(reason) {
    this.lastRebuild = Date.now();
    this.items.length = 0;
    this.seqnoKnown = false; // پمپِ بعدی seqno تازه می‌خواند (مثلاً بعد از برداشت → 0)
    if (this.logj) this.logj.write({ type: 'pool-rebuild', tag: this.tag, reason, ts: Date.now() });
    this._pump();
  }

  /** بازسازی دوره‌ای فقط برای اکانت فعال (پیام‌های seqno>0 بعد از ۶۰۰ ثانیه منقضی می‌شوند) */
  tickPeriodic(now) {
    if (!this.pumping || this.neverExpire) return;
    if (now - this.lastRebuild > this.activeMs) this.rebuild('expiry-window');
  }
}

module.exports = { BocPool };
