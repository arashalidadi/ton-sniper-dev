/**
 * lib/addrstates.js — «حافظهٔ زندهٔ آدرس‌ها»
 *
 * اصلِ کاری (خواستهٔ کاربر): درخواستِ شبکه فقط هنگامِ اجرا/ری‌استارت.
 * از آن به بعد، هر چیزی که برای هر آدرس اتفاق می‌افتد (واریز، برداشت، تغییر seqno،
 * تغییر موجودی) از استریم Toncenter/TONAPI گرفته و همین‌جا نگه داشته می‌شود.
 *
 * چه چیزی نگه می‌دارد (به‌ازای هر آدرس، با کلید raw مثل `0:ab…`):
 *   seqno      آخرین seqno شناخته‌شده (برای استخر BOC)
 *   seqnoAt    زمان آخرین تغییر seqno
 *   balance    آخرین موجودی (nano TON) — از WS یا از اسکنِ بوت
 *   balAt      زمان آخرین به‌روزرسانی موجودی
 *   txAt       زمان آخرین تراکنش دیده‌شده
 *   seen       تعداد تراکنش‌های دیده‌شده (تشخیصی)
 *
 * چرا فایل؟ اگر برنامه ری‌استارت شود، مقدارهای قبلی «حدسِ اولیه» هستند؛ بوت همچنان
 * seqno را از زنجیره می‌خواند، ولی این‌ها برای پنل (نمایش فوری) و لاگ مفیدند.
 *   runtime/addr-state-<net>.json   (debounce ۵ ثانیه، atomic write)
 *
 * هیچ سیدی/کلیدی این‌جا نیست — فقط آدرس عمومی، موجودی و seqno.
 */
const fs = require('fs');
const path = require('path');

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
    this._dirty = false;
    this._timer = null;
    this._load();
  }

  _load() {
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const [k, v] of Object.entries(j || {})) {
        if (!v || typeof v !== 'object') continue;
        this.map.set(k, { seqno: v.seqno ?? null, seqnoAt: v.seqnoAt || 0, balance: v.balance ?? null, balAt: v.balAt || 0, txAt: v.txAt || 0, seen: v.seen || 0 });
      }
      if (this.map.size) console.log(`[STATE] ${this.map.size} آدرس از اسنپ‌شات قبلی بازیابی شد`);
    } catch (e) { /* اولین اجرا */ }
  }

  get(raw) {
    return this.map.get(raw) || null;
  }

  ensure(raw) {
    let s = this.map.get(raw);
    if (!s) { s = { seqno: null, seqnoAt: 0, balance: null, balAt: 0, txAt: 0, seen: 0 }; this.map.set(raw, s); }
    return s;
  }

  onSeqno(cb) { this._seqnoCbs.push(cb); }
  onBalance(cb) { this._balCbs.push(cb); }
  onTx(cb) { this._txCbs.push(cb); }

  /** seqno جدید برای یک آدرس (فقط اگر بزرگ‌تر یا نامعلوم باشد) */
  setSeqno(raw, n, reason) {
    const v = Number(n);
    if (!Number.isFinite(v) || v < 0) return false;
    const s = this.ensure(raw);
    if (s.seqno !== null && v <= s.seqno) return false;
    const from = s.seqno;
    s.seqno = v;
    s.seqnoAt = Date.now();
    this._touch();
    if (this.logj) this.logj.write({ type: 'addr-seqno', net: this.net, addr: raw, from, to: v, reason, ts: s.seqnoAt });
    for (const cb of this._seqnoCbs) { try { cb(raw, v, { from, reason }); } catch (e) {} }
    return true;
  }

  /** «یک تراکنش از این آدرس خارج شد» ⇒ seqno یک واحد جلو (بدون درخواست شبکه) */
  bumpSeqno(raw, reason, txHash) {
    const s = this.ensure(raw);
    if (txHash) {
      if (s._lastTx === txHash) return false;   // همان تراکنش دوباره گزارش شد
      s._lastTx = txHash;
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

  /** تراکنش دیده‌شده روی یک آدرس (برای شمارش/تشخیص/لاگ) */
  noteTx(raw, info) {
    const s = this.ensure(raw);
    s.txAt = Date.now();
    s.seen += 1;
    this._touch();
    for (const cb of this._txCbs) { try { cb(raw, info || {}); } catch (e) {} }
  }

  snapshot() {
    const out = {};
    for (const [k, v] of this.map) out[k] = { seqno: v.seqno, balance: v.balance, at: Math.max(v.seqnoAt, v.balAt, v.txAt) };
    return out;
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
      for (const [k, v] of this.map) obj[k] = { seqno: v.seqno, seqnoAt: v.seqnoAt, balance: v.balance, balAt: v.balAt, txAt: v.txAt, seen: v.seen };
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(obj));
      fs.renameSync(tmp, this.file);
      this._dirty = false;
    } catch (e) { /* پنل/دیسک — برنامه نباید بشکند */ }
  }

  stop() { this.flush(); }
}

module.exports = { AddrStates };
