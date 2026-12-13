/**
 * lib/traffic.js — «پنجرهٔ زندهٔ درخواست‌ها» (فقط متادیتا، فقط وقتی خودت روشن کنی)
 *
 * خواستهٔ کاربر: ببینم برنامه واقعاً چه درخواست‌هایی می‌فرستد و چه جوابی می‌گیرد —
 *   • بدون سنگین‌کردن برنامه،
 *   • بدون ذخیرهٔ دائمی (بدنهٔ درخواست/پاسخ هرگز نوشته نمی‌شود)،
 *   • در حالت عادی کاملاً خاموش (هزینهٔ صفر: فقط یک if).
 *
 * طرز کار:
 *   • خاموش/روشن با فایل پرچم `runtime/traffic.flag` (پنل آن را می‌سازد/پاک می‌کند)
 *     یا با `SNIPER_TRAFFIC=1` در محیط.
 *   • رخدادها در صف حافظه جمع می‌شوند و هر ۲۵۰ms یک‌جا به `runtime/traffic.jsonl`
 *     اضافه می‌شوند (نوشتن async ⇒ مسیر داغ بلاک نمی‌شود). فایل با سقف ۲MB
 *     خودش را خالی می‌کند و هیچ بدنه‌ای در آن نیست.
 *   • پنل همان فایل را می‌خواند و ۱۵۰ رخداد آخر + شمارش‌ها را نشان می‌دهد.
 *
 * فقط متادیتا: {t, src, ep, m (متد), p (مسیر), st (کد پاسخ), ms, b (بایت), e (خطا)}
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const RUNTIME = path.join(ROOT, 'runtime');
const FLAG = path.join(RUNTIME, 'traffic.flag');
const FILE = path.join(RUNTIME, 'traffic.jsonl');
const MAX_BYTES = 2 * 1024 * 1024;

/** مسیر را کوتاه و بی‌خطر می‌کند: هاست + path (query و آدرس کامل حذف) */
function normUrl(u) {
  try {
    const s = String(u || '');
    if (/^https?:\/\//i.test(s)) {
      const url = new URL(s);
      return url.hostname + (url.port ? ':' + url.port : '') + (url.pathname || '/');
    }
    return s.split('?')[0].replace(/\s+/g, '').slice(0, 120);
  } catch (e) { return String(u || '').slice(0, 80); }
}

class Traffic {
  /**
   * @param {{enabledByEnv?:boolean, onLog?:Function}} opts
   */
  constructor(opts = {}) {
    this.envOn = !!opts.enabledByEnv;
    this.on = this.envOn;
    this._q = [];
    this._flushTimer = null;
    this._bytes = 0;
    try { fs.mkdirSync(RUNTIME, { recursive: true }); } catch (e) {}
    try { this._bytes = fs.statSync(FILE).size; } catch (e) { this._bytes = 0; }
    //  هر ۳ ثانیه پرچم را چک می‌کند (هزینه: یک stat — ناچیز)
    this._tick = setInterval(() => this.refresh(), 3000);
    if (this._tick.unref) this._tick.unref();
  }

  /** همگام‌سازی با پرچم پنل */
  refresh() {
    if (this.envOn) { this.on = true; return; }
    let flag = false;
    try { flag = fs.existsSync(FLAG); } catch (e) { flag = false; }
    if (flag !== this.on) this.setEnabled(flag);
  }

  setEnabled(v) {
    this.on = !!v;
    if (!this.on) { try { this._q.length = 0; } catch (e) {} }
  }

  /** ثبت یک رخداد — در حالت خاموش فقط یک if */
  record(o) {
    if (!this.on || !o) return;
    this._q.push({
      t: Date.now(), src: o.src || 'engine', ep: o.ep || '?',
      m: String(o.m || 'POST').replace(/\s+/g, '').slice(0, 24), p: normUrl(o.p || o.url), st: o.st == null ? null : o.st,
      ms: o.ms == null ? null : Math.round(o.ms * 10) / 10, b: o.b || null, e: o.e || null,
    });
    if (this._q.length > 2000) this._q.splice(0, this._q.length - 2000);   // سقف حافظه
    if (!this._flushTimer) {
      this._flushTimer = setTimeout(() => this._flush(), 250);
      if (this._flushTimer.unref) this._flushTimer.unref();
    }
  }

  _flush() {
    this._flushTimer = null;
    if (!this._q.length) return;
    const buf = this._q.map((x) => JSON.stringify(x)).join('\n') + '\n';
    this._q.length = 0;
    this._bytes += Buffer.byteLength(buf);
    const truncate = this._bytes > MAX_BYTES;
    if (truncate) this._bytes = Buffer.byteLength(buf);
    fs.open(FILE, truncate ? 'w' : 'a', (err, fd) => {
      if (err) return;
      fs.write(fd, buf, () => fs.close(fd, () => {}));
    });
  }

  stop() {
    try { clearInterval(this._tick); } catch (e) {}
    try { if (this._flushTimer) clearTimeout(this._flushTimer); } catch (e) {}
    this._flush();
  }
}

/** پنل: ۱۵۰ رخداد آخر + شمارش‌ها (میانگین تأخیر و تعداد ۴۲۹ به تفکیک مسیر) */
function readTraffic(limit = 150) {
  const out = { enabled: false, file: FILE, events: [], stats: [], total: 0, ok: 0, rl: 0, err: 0 };
  try { out.enabled = fs.existsSync(FLAG) || process.env.SNIPER_TRAFFIC === '1'; } catch (e) {}
  let txt = '';
  try {
    const size = fs.statSync(FILE).size;
    const start = Math.max(0, size - 512 * 1024);
    const fd = fs.openSync(FILE, 'r');
    const len = size - start;
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, start);
    fs.closeSync(fd);
    txt = buf.toString('utf8');
    if (start > 0) txt = txt.slice(txt.indexOf('\n') + 1);   // خط نصفهٔ اول را دور بریز
  } catch (e) { return out; }
  const byPath = new Map();
  const lines = txt.split('\n');
  for (const line of lines) {
    if (!line) continue;
    let r;
    try { r = JSON.parse(line); } catch (e) { continue; }
    out.total++;
    if (r.st === 429 || r.st === 403) out.rl++;
    else if (r.st && r.st < 300) out.ok++;
    else out.err++;
    const k = `${r.ep} ${r.m} ${r.p}`;
    const s = byPath.get(k) || { key: k, n: 0, ok: 0, rl: 0, err: 0, msSum: 0, msN: 0 };
    s.n++;
    if (r.st === 429 || r.st === 403) s.rl++; else if (r.st && r.st < 300) s.ok++; else s.err++;
    if (r.ms) { s.msSum += r.ms; s.msN++; }
    byPath.set(k, s);
    out.events.push(r);
  }
  out.events = out.events.slice(-limit).reverse();
  out.stats = [...byPath.values()]
    .map((s) => ({ key: s.key, n: s.n, ok: s.ok, rl: s.rl, err: s.err, avgMs: s.msN ? +(s.msSum / s.msN).toFixed(1) : null }))
    .sort((a, b) => b.n - a.n).slice(0, 12);
  return out;
}

/** پنل: روشن/خاموش/پاک‌کردن */
function setTraffic(action) {
  try { fs.mkdirSync(RUNTIME, { recursive: true }); } catch (e) {}
  if (action === 'on') { fs.writeFileSync(FLAG, String(Date.now())); return { enabled: true }; }
  if (action === 'off') { try { fs.unlinkSync(FLAG); } catch (e) {} return { enabled: false }; }
  if (action === 'clear') { try { fs.writeFileSync(FILE, ''); } catch (e) {} return { cleared: true }; }
  return { enabled: fs.existsSync(FLAG) };
}

module.exports = { Traffic, readTraffic, setTraffic, normUrl, FILES: { FLAG, FILE, RUNTIME } };
