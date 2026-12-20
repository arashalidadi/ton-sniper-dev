/**
 * lib/keyhealth.js — سلامتِ کلیدها و انتخاب «تصادفی از بین کلیدهای سالم»
 *
 * چرا: کلیدهای API همه یکسان نیستند. بعضی به ممپول/استریم وصل می‌شوند، بعضی نه؛ بعضی
 * IP-limited هستند و از یک سرور جواب می‌دهند، بعضی سقف پایین دارند. رفتار قبلی «به ترتیب
 * ثابت برو جلو» باعث می‌شد همهٔ نمونه‌ها روی کلید اول جمع شوند و کلید خراب هم دائم
 * امتحان شود (همان «۲ از ۳ قرمز» روی Railway).
 *
 * کاری که این ماژول می‌کند:
 *   • برای هر کانال (tonapi-ws / toncenter-ws / tonapi-rest / toncenter-rest) ثبت می‌کند
 *     کدام کلید کار کرد و کدام نه، با دلیلِ آخرین خطا و زمان.
 *   • کلیدِ خطادار «cooldown» می‌شود (تصاعدی: ۳۰s → ۲m → ۵m → ۱۰m؛ بعد دوباره امتحان).
 *   • انتخاب کلید **تصادفی** از بین کلیدهای سالم است ⇒ هر نمونه (سرور) با کلید متفاوتی
 *     بالا می‌آید و بار بین کلیدها/سرورها پخش می‌شود.
 *   • اگر هیچ کلید سالمی نماند، تصادفی از بین همه انتخاب می‌کند (به‌جای توقف کامل).
 *   • وضعیت در logs/key-health.json ذخیره می‌شود (فقط شناسه‌ها — هرگز خود کلید).
 *
 * هزینه: صفر در مسیر داغ؛ فقط روی open/error/close سوکت‌ها صدا زده می‌شود.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_FILE = path.join(__dirname, '..', '..', 'logs', 'key-health.json');

/** نرمال‌سازی: رشته یا {id,key} → [{id,key}] (بدون سکرت در شناسه) */
function normalizeKeys(list) {
  const out = [];
  for (const item of list || []) {
    if (!item) continue;
    if (typeof item === 'string') out.push({ id: 'K' + String(item).slice(0, 4), key: item });
    else if (item.key) out.push({ id: String(item.id || 'K' + String(item.key).slice(0, 4)), key: item.key });
  }
  return out;
}

class KeyHealth {
  constructor(opts = {}) {
    this.file = opts.file || DEFAULT_FILE;
    this.log = opts.log || ((m) => console.log(m));
    this.baseCooldownMs = opts.baseCooldownMs || 30000;
    this.maxCooldownMs = opts.maxCooldownMs || 600000;
    /** @type {Object<string, Object<string, {ok:number,fail:number,lastErr:string,lastErrAt:number,lastOkAt:number,cooldownUntil:number,fails:number}>>} */
    this.state = {};
    this._saveTimer = null;
    this._load();
  }

  _load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (raw && raw.state && typeof raw.state === 'object') this.state = raw.state;
    } catch (e) { /* اولین اجرا */ }
  }

  /** نوشتن فوری روی دیسک (اتمیک). */
  flush() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ ts: Date.now(), state: this.state }, null, 1));
      fs.renameSync(tmp, this.file);
      return true;
    } catch (e) { return false; }
  }

  _saveSoon() {
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.flush();
    }, 1500);
    if (this._saveTimer.unref) this._saveTimer.unref();
  }

  _slot(channel, id) {
    const ch = (this.state[channel] = this.state[channel] || {});
    ch[id] = ch[id] || { ok: 0, fail: 0, lastErr: '', lastErrAt: 0, lastOkAt: 0, cooldownUntil: 0, fails: 0 };
    return ch[id];
  }

  /** آیا این کلید در این کانال «سالم» است؟ */
  healthy(channel, id) {
    const s = this._slot(channel, id);
    return !(s.cooldownUntil && s.cooldownUntil > Date.now());
  }

  /** کلیدهای سالمِ این کانال (به ترتیب تصادفی) */
  healthyKeys(channel, keys) {
    const norm = normalizeKeys(keys);
    const ok = norm.filter((k) => this.healthy(channel, k.id));
    const pool = ok.length ? ok : norm;
    for (let i = pool.length - 1; i > 0; i--) {   // Fisher–Yates
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool;
  }

  /** انتخاب تصادفی یک کلید؛ اگر همه در cooldown باشند، تصادفی از همه */
  pick(channel, keys) {
    const pool = this.healthyKeys(channel, keys);
    if (!pool.length) return null;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  ok(channel, id) {
    const s = this._slot(channel, id);
    s.ok++;
    s.fails = 0;
    s.lastOkAt = Date.now();
    s.cooldownUntil = 0;
    this._saveSoon();
  }

  /** ثبت خطا + cooldown تصاعدی. reason کوتاه و بدون سکرت. */
  fail(channel, id, reason) {
    const s = this._slot(channel, id);
    s.fail++;
    s.fails = (s.fails || 0) + 1;
    s.lastErr = String(reason || '').slice(0, 160);
    s.lastErrAt = Date.now();
    const cd = Math.min(this.maxCooldownMs, this.baseCooldownMs * Math.pow(2, Math.min(5, s.fails - 1)));
    //  اگر کلید تا حالا هیچ‌وقت موفق نشده، cooldown کوتاه‌تر است تا زیاد از دست نرود
    s.cooldownUntil = Date.now() + (s.ok === 0 ? Math.min(cd, 60000) : cd);
    this._saveSoon();
  }

  /** خلاصهٔ بدون سکرت برای status.json / پنل / /ws */
  summary() {
    const out = { ts: Date.now(), channels: {} };
    for (const [channel, keys] of Object.entries(this.state)) {
      const rows = [];
      for (const [id, s] of Object.entries(keys)) {
        rows.push({
          id,
          healthy: !(s.cooldownUntil && s.cooldownUntil > Date.now()),
          ok: s.ok,
          fail: s.fail,
          lastErr: s.lastErr || '',
          lastErrAgoSec: s.lastErrAt ? Math.round((Date.now() - s.lastErrAt) / 1000) : null,
          lastOkAgoSec: s.lastOkAt ? Math.round((Date.now() - s.lastOkAt) / 1000) : null,
        });
      }
      rows.sort((a, b) => (a.healthy === b.healthy ? a.id.localeCompare(b.id) : a.healthy ? -1 : 1));
      out.channels[channel] = rows;
    }
    return out;
  }

  /** یک خط خلاصه برای لاگ/اعلان */
  brief(channel) {
    const rows = this.summary().channels[channel] || [];
    if (!rows.length) return `${channel}: —`;
    return `${channel}: ` + rows.map((r) => `${r.id}${r.healthy ? '✓' : '✗'}`).join(' ');
  }
}

module.exports = { KeyHealth, normalizeKeys };
