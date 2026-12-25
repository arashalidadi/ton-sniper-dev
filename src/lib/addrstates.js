/**
 * lib/addrstates.js — «حافظهٔ زندهٔ آدرس‌ها» (منبع یگانهٔ حقیقت برای seqno/موجودی/وضعیت)
 *
 * اصلِ کاری (خواستهٔ کاربر):
 *   ۱) لحظهٔ اجرا: **یک‌بار** همهٔ مشخصات هر آدرس پرسیده و این‌جا ثبت می‌شود
 *      (seqno، موجودی، وضعیت اکانت active/nonexist/uninit) — با کلیدهای کم‌مصرفِ مخصوص.
 *   ۲) بعد از آن: هیچ poll دوره‌ای وجود ندارد. هر تغییری از استریم Toncenter می‌آید
 *      (تراکنش ورودی/خروجی، تغییر seqno، تغییر موجودی) و همین‌جا به‌روز می‌شود.
 *   ۳) استخر BOC همیشه از همین حافظه seqno می‌گیرد ⇒ صفر درخواست در مسیر ساختن/شلیک.
 *
 * چرا «prime» لازم است و چرا force؟
 *   ترتیبِ «فقط بزرگ‌تر» برای به‌روزرسانی زندهٔ seqno درست است، ولی برای prime غلط:
 *   اگر اسنپ‌شاتِ قبلی seqno=5 داشته باشد و اکانت واقعاً نابود/ناموجود شده باشد
 *   (واقعیت seqno=0)، «فقط بزرگ‌تر» اجازهٔ اصلاح نمی‌داد و استخر با seqno کهنه پر می‌شد
 *   ⇒ همهٔ شلیک‌ها «state» می‌خوردند. پس prime همیشه force است و حقیقتِ زنجیره را می‌نویسد.
 *
 * چه چیزی نگه می‌دارد (به‌ازای هر آدرس، با کلید raw مثل `0:ab…`):
 *   seqno   آخرین seqno شناخته‌شده (برای استخر BOC)      seqnoAt  زمان آخرین تغییر
 *   balance آخرین موجودی (nano TON)                       balAt    زمان آخرین به‌روزرسانی
 *   status  'active' | 'uninit' | 'nonexist' | 'frozen' | null
 *   txAt    زمان آخرین تراکنش دیده‌شده                    seen     تعداد تراکنش‌های دیده‌شده
 *   primed  آیا از زنجیره prime شده (نه فقط اسنپ‌شات)
 *
 * فایل: runtime/addr-state-<net>.json  (debounce ۵ ثانیه، atomic write)
 * هیچ سیدی/کلیدی این‌جا نیست — فقط آدرس عمومی، موجودی، seqno و وضعیت.
 */
const fs = require('fs');
const path = require('path');

const EMPTY = () => ({ seqno: null, seqnoAt: 0, balance: null, balAt: 0, status: null, txAt: 0, seen: 0, primed: false, lastOut: null, lastIn: null });

class AddrStates {
  constructor({ net, dir, logj, persistMs = 5000 }) {
    this.net = net;
    this.file = path.join(dir, `addr-state-${net}.json`);
    this.logj = logj || null;
    this.persistMs = persistMs;
    this.map = new Map();          // raw -> state
    this._seqnoCbs = [];
    this._balCbs = [];
    this._txCbs = [];
    this._waiters = new Map();     // raw -> [{resolve, timer}]  منتظرِ اولین seqno
    this.primeFinished = false;    // پس از پایان prime، دیگر هیچ انتظاری معنا ندارد
    this._dirty = false;
    this._timer = null;
    this._load();
  }

  _load() {
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const [k, v] of Object.entries(j || {})) {
        if (!v || typeof v !== 'object') continue;
        this.map.set(k, {
          seqno: v.seqno ?? null, seqnoAt: v.seqnoAt || 0,
          balance: v.balance ?? null, balAt: v.balAt || 0,
          status: v.status || null, txAt: v.txAt || 0, seen: v.seen || 0,
          primed: false,   // اسنپ‌شات = «حدسِ قبلی»، نه حقیقتِ زنجیره
          lastOut: v.lastOut || null, lastIn: v.lastIn || null,
        });
      }
      if (this.map.size) console.log(`[STATE] ${this.map.size} آدرس از اسنپ‌شات قبلی بازیابی شد (prime جایگزینش می‌کند)`);
    } catch (e) { /* اولین اجرا */ }
  }

  get(raw) {
    return this.map.get(raw) || null;
  }

  ensure(raw) {
    let s = this.map.get(raw);
    if (!s) { s = EMPTY(); this.map.set(raw, s); }
    return s;
  }

  onSeqno(cb) { this._seqnoCbs.push(cb); }
  onBalance(cb) { this._balCbs.push(cb); }
  onTx(cb) { this._txCbs.push(cb); }

  /** seqno جدید برای یک آدرس (پیش‌فرض: فقط اگر بزرگ‌تر یا نامعلوم باشد) */
  setSeqno(raw, n, reason, opts) {
    const v = Number(n);
    if (!Number.isFinite(v) || v < 0) return false;
    const force = !!(opts && opts.force);
    const s = this.ensure(raw);
    if (!force && s.seqno !== null && v <= s.seqno) return false;
    if (s.seqno === v) return false;
    const from = s.seqno;
    s.seqno = v;
    s.seqnoAt = Date.now();
    this._touch();
    this._resolveWaiters(raw, v);
    if (this.logj) this.logj.write({ type: 'addr-seqno', net: this.net, addr: raw, from, to: v, reason, force: force || undefined, ts: s.seqnoAt });
    for (const cb of this._seqnoCbs) { try { cb(raw, v, { from, reason, force }); } catch (e) {} }
    return true;
  }

  /** «یک تراکنش از این آدرس خارج شد» ⇒ seqno یک واحد جلو (بدون درخواست شبکه) */
  bumpSeqno(raw, reason, txHash) {
    const s = this.ensure(raw);
    if (txHash) {
      if (s._lastTx === txHash) return false;   // همان تراکنش دوباره گزارش شد
      s._lastTx = txHash;
    } else {
      //  پیام‌های pending/confirmed/finalized یک تراکنش معمولاً هش همراه ندارند و
      //  پشت‌سرهم می‌آیند. بدون این پنجره، هر پیام یک واحد seqno را جلو می‌برد
      //  (باگ واقعی: seqno متورم ⇒ تمام شلیک‌ها state). یک ثانیه کافی است چون
      //  دو تراکنش واقعیِ پیاپی از یک ولت با فاصلهٔ کمتر از ۱ ثانیه عملاً رخ نمی‌دهد
      //  (هر تراکنش باید اول تأیید شود).
      const now = Date.now();
      if (s._lastBumpAt && now - s._lastBumpAt < 1000) return false;
      s._lastBumpAt = now;
    }
    const base = s.seqno === null ? 0 : s.seqno;
    return this.setSeqno(raw, base + 1, reason || 'ws-out');
  }

  setBalance(raw, nano, reason) {
    const v = Number(nano);
    if (!Number.isFinite(v) || v < 0) return false;
    const s = this.ensure(raw);
    const changed = s.balance === null || Math.abs(s.balance - v) > 1; // ۱ نانو اختلاف = نادیده
    s.balance = v;
    s.balAt = Date.now();
    this._touch();
    if (changed && this.logj) this.logj.write({ type: 'addr-balance', net: this.net, addr: raw, nano: v, reason: reason || 'ws', ts: s.balAt });
    if (changed) for (const cb of this._balCbs) { try { cb(raw, v, { reason }); } catch (e) {} }
    return changed;
  }

  /**
   * نوشتن «حقیقتِ زنجیره» در استارت — همه‌چیز با هم و همیشه (force).
   * seqno به‌تنهایی هم اگر بیاید (fallback) ارزش دارد، پس هر فیلد مستقل نوشته می‌شود.
   */
  prime(raw, { seqno, balance, status, src } = {}) {
    const s = this.ensure(raw);
    const before = { seqno: s.seqno, balance: s.balance, status: s.status };
    if (seqno !== undefined && seqno !== null && Number.isFinite(Number(seqno))) {
      this.setSeqno(raw, Number(seqno), 'prime:' + (src || 'boot'), { force: true });
    }
    if (balance !== undefined && balance !== null && Number.isFinite(Number(balance))) {
      this.setBalance(raw, Number(balance), 'prime:' + (src || 'boot'));
    }
    if (status) s.status = String(status);
    s.primed = true;
    s.primeAt = Date.now();
    this._touch();
    if (s.seqno !== null) this._resolveWaiters(raw, s.seqno);
    if (this.logj) {
      this.logj.write({
        type: 'addr-prime', net: this.net, addr: raw, src: src || 'boot', ts: s.primeAt,
        seqno: s.seqno, balance: s.balance, status: s.status,
        changed: (before.seqno !== s.seqno || before.balance !== s.balance || before.status !== s.status) || undefined,
      });
    }
    return s;
  }

  /**
   * منتظرِ seqno یک آدرس (prime در جریان است).
   * • اگر seqno معلوم باشد ⇐ فوری همان مقدار (هیچ انتظاری).
   * • وگرنه تا timeoutMs صبر می‌کند و در پایان null (⇒ فراخوان می‌تواند RPC بزند).
   *   timeoutMs=0 یعنی «صبر نکن» (prime خاموش است).
   */
  waitSeqno(raw, timeoutMs = 0) {
    const s = this.map.get(raw);
    if (s && s.seqno !== null && s.seqno !== undefined) return Promise.resolve(s.seqno);
    if (!timeoutMs || timeoutMs <= 0) return Promise.resolve(null);
    //  prime تمام شده و این آدرس seqno ندارد ⇒ صبر بی‌فایده است (استخر باید RPC بزند)
    if (this.primeFinished) return Promise.resolve(null);
    return new Promise((resolve) => {
      const arr = this._waiters.get(raw) || [];
      const w = { resolve: null, timer: null };
      w.timer = setTimeout(() => {
        const list = this._waiters.get(raw) || [];
        const i = list.indexOf(w);
        if (i >= 0) list.splice(i, 1);
        resolve(null);
      }, timeoutMs);
      if (w.timer.unref) w.timer.unref();
      w.resolve = (v) => { clearTimeout(w.timer); resolve(v); };
      arr.push(w);
      this._waiters.set(raw, arr);
    });
  }

  /** پایان prime (یا خاموش‌بودنش): دیگر هیچ waitSeqno ای منتظر نمی‌ماند */
  finishPrime() {
    this.primeFinished = true;
    this.abandonWaiters();
  }

  /** بعد از پایان prime: هر منتظرِ باقی‌مانده «نامعلوم» می‌شود تا استخرها قفل نکنند */
  abandonWaiters() {
    for (const [, arr] of this._waiters) {
      for (const w of arr) { try { w.resolve(null); } catch (e) {} }
    }
    this._waiters.clear();
  }

  _resolveWaiters(raw, v) {
    const arr = this._waiters.get(raw);
    if (!arr || !arr.length) return;
    this._waiters.delete(raw);
    for (const w of arr) { try { w.resolve(v); } catch (e) {} }
  }

  /** تراکنش دیده‌شده روی یک آدرس (برای شمارش/تشخیص/لاگ) */
  noteTx(raw, info) {
    const s = this.ensure(raw);
    s.txAt = Date.now();
    s.seen += 1;
    this._touch();
    for (const cb of this._txCbs) { try { cb(raw, info || {}); } catch (e) {} }
  }

  /**
   * ثبت یک پیام **خروجی** دیده‌شده در استریم (تراکنش از این آدرس به جایی).
   * چرا: گزارش «برداشت انجام شد» باید از استریم بیاید، نه از «موجودی صفر شد».
   *   اینجا فقط واقعیتِ دیده‌شده ذخیره می‌شود: مقصد، مقدار، زمان، هش.
   */
  noteOut(raw, o) {
    if (!o || !o.dest) return false;
    const s = this.ensure(raw);
    const rec = { dest: String(o.dest), value: Number(o.value || 0), ts: Number(o.ts || Date.now()), hash: o.hash ? String(o.hash) : null };
    s.lastOut = rec;
    this._touch();
    if (this.logj) this.logj.write({ type: 'addr-out', net: this.net, addr: raw, dest: rec.dest, value: rec.value, hash: rec.hash, ts: rec.ts });
    return true;
  }

  /** ثبت آخرین پیام ورودی (واریز) دیده‌شده در استریم */
  noteIn(raw, i) {
    if (!i) return false;
    const s = this.ensure(raw);
    s.lastIn = { from: i.from ? String(i.from) : null, value: Number(i.value || 0), ts: Number(i.ts || Date.now()), hash: i.hash ? String(i.hash) : null };
    this._touch();
    return true;
  }

  snapshot() {
    const out = {};
    for (const [k, v] of this.map) {
      out[k] = { seqno: v.seqno, balance: v.balance, status: v.status, primed: !!v.primed, at: Math.max(v.seqnoAt, v.balAt, v.txAt) };
      if (v.lastOut) out[k].out = v.lastOut;
    }
    return out;
  }

  /** آمار خلاصه برای پنل/لاگ: چند آدرس prime شده، چند اکانت زنده، چند seqno>0 */
  stats() {
    let primed = 0, active = 0, seqnoPos = 0, withBal = 0;
    for (const [, v] of this.map) {
      if (v.primed) primed++;
      if (v.status === 'active') active++;
      if (v.seqno !== null && v.seqno > 0) seqnoPos++;
      if (v.balance !== null && v.balance > 0) withBal++;
    }
    return { total: this.map.size, primed, active, seqnoPos, withBal };
  }

  _touch() {
    this._dirty = true;
    if (this._timer) return;
    this._timer = setTimeout(() => { this._timer = null; this.flush(); }, this.persistMs);
    if (this._timer.unref) this._timer.unref();
  }

  flush() {
    if (!this._dirty) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const obj = {};
      for (const [k, v] of this.map) obj[k] = { seqno: v.seqno, seqnoAt: v.seqnoAt, balance: v.balance, balAt: v.balAt, status: v.status, txAt: v.txAt, seen: v.seen, lastOut: v.lastOut || undefined, lastIn: v.lastIn || undefined };
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(obj));
      fs.renameSync(tmp, this.file);
      this._dirty = false;
    } catch (e) { /* پنل/دیسک — برنامه نباید بشکند */ }
  }

  stop() { this.flush(); }
}

module.exports = { AddrStates };
