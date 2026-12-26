/**
 * lib/refresher.js — «وب‌سوکت فقط خبَر می‌دهد؛ حقیقت با HTTP می‌آید»
 *
 * چرا: سه راه برای فهمیدن seqno وجود داشت و همه با هم اشتباه می‌شدند:
 *   ۱) prime در استارت (درست، ولی فقط یک‌بار)
 *   ۲) استنتاج از رویداد استریم: «خروجی دیدم ⇒ seqno+۱» (شکننده)
 *   ۳) پاسخ «موفق» خودِ شلیک ⇒ +۱  (همان تراکنش را دو بار می‌شمرد)
 * نتیجه: بعد از یک برداشت با sendMode=128، حافظه seqno=۲ می‌شد در حالی که زنجیره ۱
 * بود ⇒ همهٔ BOCهای بعدی «state» می‌خوردند و پول روی آدرس می‌ماند.
 *
 * قاعدهٔ تازه (خواستهٔ کاربر، مدل «event-sourced refresh»):
 *   • هر رویداد روی یک آدرس (واریز، خروجی، تغییر وضعیت) فقط آدرس را «کثیف» می‌کند.
 *   • بعد از یک پنجرهٔ تجمیع (~۰٫۸s) **یک** درخواست HTTP می‌رود و کل وضعیت آدرس
 *     (seqno + موجودی + status) با همان تابعِ prime نوشته می‌شود.
 *   • اگر وسط درخواست رویداد تازه‌ای آمد، بعد از تمام‌شدن یک‌بار دیگر.
 *   • استخر BOC فقط وقتی seqno واقعاً عوض شده بازسازی می‌شود (بی‌کارِ اضافه نداریم).
 *   • قبل از شلیک، اگر آدرس «کثیف» است (تغییری دیده شده و هنوز تأیید نشده) یک‌بار
 *     منتظر می‌مانیم تا همان درخواست تمام شود — نه یک درخواست اضافه، نه حدس.
 *
 * هیچ polling دوره‌ای وجود ندارد: تایمر فقط وقتی جابه‌جایی هست.
 */

class Refresher {
  constructor({ rpc, states, poolOf, logj, net, coalesceMs = 800, minGapMs = 120, retries = 3, timeoutMs = 4000, enabled = true, urgent = true }) {
    this.enabled = enabled !== false;
    this.urgentEnabled = urgent !== false;   // مسیر فوری (بعد از ok) — فقط برای تست خاموش می‌شود
    this.rpc = rpc;
    this.states = states;
    this.poolOf = poolOf || (() => null);
    this.logj = logj || null;
    this.net = net || '';
    this.coalesceMs = clampCoalesce(coalesceMs);
    this.minGapMs = minGapMs;
    this.retries = retries;
    this.timeoutMs = timeoutMs;
    this.jobs = new Map();     // raw -> { dirty, running, waiters[], attempts, lastAt, lastWhy }
    this.queue = [];           // صف سراسری برای فاصلهٔ حداقل بین درخواست‌ها
    this.stats = { marks: 0, requests: 0, applied: 0, changed: 0, errors: 0, skipped: 0 };
    this.confirmed = new Map();   // raw -> زمان آخرین تأییدِ موفق
    this.stopped = false;
  }

  /**
   * یک رویداد روی آدرس دیده شد — آدرس را کثیف کن.
   * opts.urgent: بدون پنجرهٔ تجمیع (وقتی *می‌دانیم* یک تراکنش خودمان پذیرفته شد و
   * seqno عوض شده؛ تأخیر ۸۰۰ms این‌جا بی‌معنی است و می‌تواند واریز بعدی را دیر کند).
   */
  mark(raw, why, opts) {
    if (!raw || this.stopped || !this.enabled) return false;
    this.stats.marks++;
    let job = this.jobs.get(raw);
    if (job) {
      job.dirty = true;
      job.why = why || job.why;
      return true;
    }
    job = { dirty: true, running: false, waiters: [], attempts: 0, lastAt: 0, why: why || 'event' };
    this.jobs.set(raw, job);
    const delay = (opts && opts.urgent && this.urgentEnabled) ? 0 : this.coalesceMs;
    const t = setTimeout(() => this._run(raw, job), delay);
    t.unref?.();
    return true;
  }

  /**
   * «همین حالا تأیید کن» — یک درخواست، بدون تجمیع، و نتیجه هم برمی‌گردد.
   * برای لحظه‌ای که مطمئن نیستیم حافظه با زنجیره می‌خواند (مثلاً همهٔ شلیک‌ها state
   * خوردند). اگر همین الان یک refresh در جریان باشد، منتظر همان می‌مانیم.
   */
  async confirm(raw, waitMs = 1200) {
    const running = this.jobs.get(raw);
    if (running && running.running) { await this.settle(raw, waitMs); }
    const res = await this._throttled(() => this.rpc.stateOf(raw));
    if (!res || !res.ok) { this.stats.errors++; return null; }
    this.stats.requests++;
    this._apply(raw, res, 'confirm');
    this.confirmed.set(raw, Date.now());
    return { seqno: res.seqno, balance: res.balance, status: res.status };
  }

  /** آیا برای این آدرس تغییری هست که هنوز تأیید نشده؟ */
  isDirty(raw) {
    const j = this.jobs.get(raw);
    return !!(j && (j.dirty || j.running));
  }

  /**
   * اگر این آدرس «کثیف» است، تا پایانِ همان درخواست صبر کن (حداکثر timeoutMs).
   * مسیر داغ: وقتی چیزی معلق نیست، این تابع در همان تیک برمی‌گردد (هیچ انتظاری).
   */
  async settle(raw, waitMs = 450) {
    const job = this.jobs.get(raw);
    if (!job || (!job.dirty && !job.running)) return true;
    if (job.running && job.startedAt && Date.now() - job.startedAt > this.timeoutMs) return false;
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
      const timer = setTimeout(() => finish(false), waitMs);
      timer.unref?.();
      job.waiters.push(() => finish(true));
    });
  }

  /** اجرای یک job (با تجمیع و «اگر وسطش رویداد آمد، دوباره») */
  async _run(raw, job) {
    if (job.running) return;
    job.running = true;
    job.startedAt = Date.now();
    try {
      let guard = 0;
      do {
        job.dirty = false;
        const res = await this._throttled(() => this.rpc.stateOf(raw));
        if (!res || !res.ok) {
          this.stats.errors++;
          job.attempts++;
          if (job.attempts <= this.retries) {
            job.dirty = true;                       // دوباره، با فاصلهٔ بیشتر
            await this._sleep(this.coalesceMs * job.attempts);
          } else {
            if (this.logj) this.logj.write({ type: 'refresh-fail', net: this.net, addr: raw, err: String(res && res.err || 'unknown'), ts: Date.now() });
            job.dirty = false;
          }
        } else {
          this.stats.requests++;
          job.attempts = 0;
          this._apply(raw, res, job.why);
        }
      } while (job.dirty && ++guard < 6);
    } catch (e) {
      this.stats.errors++;
      if (this.logj) this.logj.write({ type: 'refresh-err', net: this.net, addr: raw, err: String(e.message || e), ts: Date.now() });
    } finally {
      job.running = false;
      job.lastAt = Date.now();
      if (job.attempts === 0) this.confirmed.set(raw, job.lastAt);
      const waiters = job.waiters.splice(0);
      for (const w of waiters) { try { w(); } catch (e) {} }
      if (!job.dirty) this.jobs.delete(raw);
    }
  }

  /** نوشتن حقیقتِ زنجیره در حافظهٔ زنده + بازسازی استخر فقط در صورت تغییر */
  _apply(raw, st, why) {
    const pool = this.poolOf(raw);
    const prev = this.states.get(raw) || {};
    const seqno = st.seqno !== null && st.seqno !== undefined ? Number(st.seqno) : null;
    this.states.prime(raw, { seqno: seqno === null ? undefined : seqno, balance: st.balance, status: st.status, src: 'refresh:' + (why || 'event') });
    this.stats.applied++;
    const changed = (prev.seqno !== undefined && seqno !== null && prev.seqno !== seqno)
      || ((prev.status || null) !== (st.status || null));
    if (changed) this.stats.changed++;
    if (pool && seqno !== null) {
      //  فقط وقتی استخر با seqno دیگری پر شده باشد بازسازی می‌کنیم (هزینهٔ صفر در حالت عادی)
      if (!pool.seqnoKnown || pool.seqnoCache !== seqno) {
        if (typeof pool.forceSeqno === 'function') pool.forceSeqno(seqno, 'refresh');
        else if (typeof pool.applySeqno === 'function') pool.applySeqno(seqno, 'refresh');
      }
    }
    if (this.logj) this.logj.write({
      type: 'refresh', net: this.net, addr: raw, seqno, balance: st.balance, status: st.status,
      why: why || 'event', changed: changed || undefined, ts: Date.now(),
    });
  }

  /** فاصلهٔ حداقل بین درخواست‌ها (کل صف، نه هر آدرس) */
  _throttled(fn) {
    return new Promise((resolve) => {
      const exec = async () => {
        const now = Date.now();
        const wait = Math.max(0, (this._nextAt || 0) - now);
        this._nextAt = now + wait + this.minGapMs;
        if (wait) await this._sleep(wait);
        try { resolve(await fn()); } catch (e) { resolve({ ok: false, err: String(e.message || e) }); }
      };
      exec();
    });
  }

  _sleep(ms) { return new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); }); }

  summary() { return { ...this.stats, pending: this.jobs.size }; }

  stop() {
    this.stopped = true;
    for (const job of this.jobs.values()) { const w = job.waiters.splice(0); for (const f of w) { try { f(); } catch (e) {} } }
    this.jobs.clear();
  }
}

/** محافظ: coalesceMs معتبر باشد */
function clampCoalesce(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return 800;
  return Math.min(5000, n);
}

module.exports = { Refresher };
