/**
 * lib/capture.js — «جعبهٔ سیاه»: هر درخواست و هر پاسخ، در یک فایل
 *
 * چرا: من (دستیار) نمی‌توانم روی سرورِ تو برنامه را اجرا کنم، پس نمی‌بینم سرویس‌ها
 * دقیقاً چه جوابی می‌دهند. این ماژول همهٔ درخواست‌های خروجی به Toncenter/TONAPI را
 * با پاسخ کاملشان (و خطای شبکه) در `runtime/capture/capture-<net>-*.jsonl` می‌نویسد.
 * بعد با `node tools/capture-bundle.js` یک فایل تمیز و **ماسک‌شده** می‌سازی و
 * کامیت/پوش می‌کنی؛ من همان را می‌خوانم و دقیقاً می‌بینم چه چیزی رد شده و چرا.
 *
 * قواعد:
 *   • خاموش = صفر هزینه (هیچ hook ای نصب نمی‌شود).
 *   • کلیدها هرگز نوشته نمی‌شوند: مقدار کلید با «KEY:C02» جایگزین می‌شود.
 *   • BOC کامل ذخیره نمی‌شود (فقط طول + ۶۰ کاراکتر اول) — پیام امضاشده بی‌دلیل
 *     در گیت نمی‌نشیند، ولی طول/سرش برای تشخیص کافی است.
 *   • چرخش فایل در سقف حجم، تا دیسک پر نشود.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const HOST_OK = /(^|\.)(toncenter\.com|tonapi\.io|toncenter\.tech|ton-api\.io)$|^(127\.0\.0\.1|localhost)$/i;

const clip = (s, n) => {
  const t = String(s == null ? '' : s);
  return t.length > n ? t.slice(0, n) + `…(+${t.length - n})` : t;
};

/** BOC را خلاصه می‌کند: طول + سر + هش پایدار (برای تطبیق با لاگ fire) — بازگشتی */
function summarizeBody(body, depth = 0) {
  if (body == null) return null;
  const t = typeof body === 'string' ? body : String(body);
  if (!t) return null;
  let j = null;
  try { j = JSON.parse(t); } catch (e) { /* not json */ }
  if (!j || typeof j !== 'object') return clip(t, 600);
  const walk = (v, d) => {
    if (typeof v === 'string') {
      if (d >= 0 && v.length > 400) return clip(v, 400);
      return v;
    }
    if (Array.isArray(v)) return v.map((x) => walk(x, d + 1));
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, val] of Object.entries(v)) {
        if (k === 'boc' && typeof val === 'string') {
          out.boc = { len: val.length, head: val.slice(0, 60), sha1: require('crypto').createHash('sha1').update(val).digest('hex').slice(0, 10) };
        } else if (d < 4) out[k] = walk(val, d + 1);
        else out[k] = typeof val === 'string' ? clip(val, 120) : '[deep]';
      }
      return out;
    }
    return v;
  };
  return walk(j, depth);
}

class Capture {
  constructor({ dir, net, instance, maxBytes = 20 * 1024 * 1024, keys = [] }) {
    this.dir = dir;
    this.net = net || 'net';
    this.instance = instance || 'inst';
    this.maxBytes = maxBytes;
    this.keys = (keys || []).filter((k) => k && k.key);
    this.file = null;
    this.size = 0;
    this.bytes = 0;
    this.lines = 0;
    this.counts = {};
    this.skipped = 0;
    this.startedAt = Date.now();
    this._open();
  }

  _open() {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const name = `capture-${this.net}-${stamp}-${Math.random().toString(36).slice(2, 6)}.jsonl`;
    this.file = path.join(this.dir, name);
    try { fs.mkdirSync(this.dir, { recursive: true }); } catch (e) {}
    try { fs.writeFileSync(this.file, ''); } catch (e) { this.file = null; }
    this.size = 0;
  }

  mask(s) {
    let t = typeof s === 'string' ? s : String(s == null ? '' : s);
    for (const k of this.keys) {
      if (k.key && t.includes(k.key)) t = t.split(k.key).join('«KEY:' + (k.id || '?') + '»');
    }
    return t;
  }

  /** ثبت یک رکورد — هرگز throw نمی‌کند (لاگ نباید برنامه را بشکند) */
  record(rec) {
    try {
      if (!this.file) return;
      //  ماسک در آخرین مرحله هم اعمال می‌شود (defense in depth): هر فراخوانی که بدنهٔ خام
      //  بدهد، باز هم کلید داخل فایل نمی‌نشیند.
      const line = this.mask(JSON.stringify(rec)) + '\n';
      fs.appendFileSync(this.file, line);
      this.size += Buffer.byteLength(line);
      this.bytes += Buffer.byteLength(line);
      this.lines++;
      const k = rec.ep + ':' + (rec.st == null ? 'ERR' : rec.st);
      this.counts[k] = (this.counts[k] || 0) + 1;
      if (this.size > this.maxBytes) this._open();
    } catch (e) { this.skipped++; }
  }

  summary() {
    return { file: this.file, lines: this.lines, bytes: this.bytes, counts: this.counts, skipped: this.skipped, startedAt: this.startedAt };
  }
}

/**
 * همهٔ درخواست‌های http/https خروجی را hook می‌کند (axios هم از همین‌ها رد می‌شود).
 * @returns {{capture:Capture, stop:Function}}
 */
function install({ dir, net, instance, keys, maxBytes, log }) {
  const cap = new Capture({ dir, net, instance, keys, maxBytes });
  const orig = { http: http.request, https: https.request };
  const keyId = (headers) => {
    try {
      const h = headers || {};
      const raw = h['X-API-Key'] || h['x-api-key'] || String(h.authorization || h.Authorization || '').replace(/^Bearer\s+/i, '');
      const hit = cap.keys.find((k) => k.key === raw);
      return hit ? hit.id : (raw ? 'unknown' : null);
    } catch (e) { return null; }
  };

  const wrap = (mod, proto) => function patched(...args) {
    let urlStr = '', options = null, cb = null;
    for (const a of args) {
      if (typeof a === 'string' || a instanceof URL) urlStr = String(a);
      else if (typeof a === 'function') cb = a;
      else if (a && typeof a === 'object') options = a;
    }
    let host = '';
    try {
      const u = options && options.hostname ? { hostname: options.hostname, port: options.port } : new URL(urlStr);
      host = String(u.hostname || '');
    } catch (e) { host = String((options && options.host) || ''); }
    const target = host.replace(/^www\./, '');
    if (!HOST_OK.test(target)) return orig[proto].apply(mod, args);

    const req = orig[proto].apply(mod, args);
    const started = Date.now();
    const chunks = [];
    let sent = 0;
    const sendWrite = req.write.bind(req);
    const sendEnd = req.end.bind(req);
    req.write = (chunk, ...rest) => {
      try { if (chunk) { sent += Buffer.byteLength(chunk); if (chunks.length < 8) chunks.push(Buffer.from(chunk)); } } catch (e) {}
      return sendWrite(chunk, ...rest);
    };
    req.end = (chunk, ...rest) => {
      try { if (chunk && typeof chunk !== 'function') { sent += Buffer.byteLength(chunk); if (chunks.length < 8) chunks.push(Buffer.from(chunk)); } } catch (e) {}
      return sendEnd(chunk, ...rest);
    };

    let done = false;
    const finish = (rec) => {
      if (done) return;
      done = true;
      const reqBody = cap.mask(Buffer.concat(chunks).toString('utf8'));
      cap.record(Object.assign({
        t: started,
        net: cap.net,
        inst: cap.instance,
        ep: proto === 'https' ? 'https' : 'http',
        host: target,
        path: (() => { try { return new URL(urlStr || (options && options.path), 'http://x').pathname; } catch (e) { return options && options.path; } })(),
        m: (options && options.method) || 'GET',
        key: keyId(options && options.headers),
        reqBytes: sent,
        req: summarizeBody(reqBody),
        ms: Date.now() - started,
      }, rec));
    };

    req.on('response', (res) => {
      const parts = [];
      let got = 0;
      res.on('data', (d) => {
        got += d.length;
        if (got <= 8000) parts.push(Buffer.from(d));
      });
      res.on('end', () => {
        const body = cap.mask(Buffer.concat(parts).toString('utf8'));
        const st = res.statusCode;
        finish({
          st,
          resBytes: got,
          res: summarizeBody(body),
          e: st >= 300 ? clip(body.replace(/\s+/g, ' '), 300) : undefined,
          kind: st >= 200 && st < 300 ? 'ok' : st === 429 || st === 403 ? 'rl' : st === 406 || st === 500 ? 'state' : 'err',
        });
      });
      res.on('error', (e) => finish({ st: 0, err: String(e.code || e.message).slice(0, 120) }));
    });
    req.on('error', (e) => finish({ st: 0, err: String((e && (e.code || e.message)) || 'err').slice(0, 120) }));
    req.on('timeout', () => finish({ st: 0, err: 'timeout' }));
    if (cb) req.on('close', () => { setTimeout(() => finish({ st: 0, err: 'closed-no-response' }), 50); });
    return req;
  };

  http.request = wrap(http, 'http');
  https.request = wrap(https, 'https');
  //  http.get مسیر جدایی دارد و از request پچ‌شده رد نمی‌شود
  const origGet = http.get;
  http.get = function patchedGet(...a) { const r = http.request(...a); r.end(); return r; };
  if (log) log(`[CAPTURE] روشن — ${cap.file} (کلیدها ماسک می‌شوند)`);

  const stop = () => { http.request = orig.http; https.request = orig.https; http.get = origGet; };
  return { capture: cap, stop };
}

module.exports = { install, Capture, summarizeBody };
