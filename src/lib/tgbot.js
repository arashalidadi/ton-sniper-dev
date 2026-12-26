/**
 * lib/tgbot.js — بات تلگرام هر نمونه (instance): اعلان + دستورهای دوطرفه (اختیاری)
 *
 * پرامپت §۴.۲: هر اجرا یک بات و یک chat_id دارد (در config بخش `TG`) و این رخدادها
 * پیام می‌گیرند:
 *   قطع WS > 30s | 429 پیاپی | کلید بنچ‌شده | شکست شلیک (همه «وضعیت») |
 *   برد رقیب | موجودی بحرانی | استخر خالی | کرش/ری‌استارت | توقف دستی
 * و دستورهای دوطرفه (اختیاری): /استاتوس /توقف /ادامه /شلیک تست
 *
 * طراحی:
 *  • بدون کتابخانهٔ اضافه — مستقیم به api.telegram.org با ماژول بومی `fetch`/https.
 *  • فایر-اند-فورگت و بی‌صدا در خطا: هرگز مسیر داغ را معطل یا کرش نمی‌کند.
 *  • کنترل نرخ داخلی: تلگرام برای هر چت ~۱ پیام در ثانیه می‌پذیرد؛ صف ساده
 *    با حداقل فاصلهٔ ۱.۱ ثانیه + ادغام پیام‌های هم‌نوع پشت‌سرهم (جلوگیری از اسپم).
 *  • دستورهای ورودی فقط وقتی فعال است که `pollCommands` روشن باشد؛ با آفست
 *    پیمایش می‌شود و هرگز پیامی را دوباره پردازش نمی‌کند.
 *  • هیچ رازی (توکن، سید، کلید) هرگز در لاگ چاپ نمی‌شود.
 */
'use strict';

const https = require('https');

class TgBot {
  /**
   * @param {{botToken?:string, chatId?:string, instanceId?:string, enabled?:boolean, pollCommands?:boolean, minGapMs?:number}} cfg
   * @param {{logj?:object}} deps
   */
  constructor(cfg, deps = {}) {
    const c = cfg || {};
    this.botToken = c.botToken || c.tgToken || '';
    this.chatId = c.chatId || c.tgChatId || '';
    this.instanceId = c.instanceId || '';
    this.enabled = !!(c.enabled !== false && this.botToken && this.chatId);
    this.pollCommands = !!c.pollCommands;
    this.minGapMs = Math.max(350, Number(c.minGapMs) || 1100);
    //  آدرس API تلگرام — برای تست آفلاین (mock) قابل تغییر است
    this.apiBase = String(c.apiBase || process.env.TG_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
    this.logj = deps.logj || null;
    this.agent = this.enabled ? new https.Agent({ keepAlive: true, maxSockets: 2 }) : null;
    this._queue = [];
    this._lastSendAt = 0;
    this._draining = false;
    this._offset = 0;
    this._pollTimer = null;
    this._handlers = new Map();   // name -> fn(args, msg)
    this._stopped = false;
  }

  /** ثبت دستور ورودی؛ مثال: /استاتوس → handler('استاتوس') */
  onCommand(name, fn) {
    if (typeof fn === 'function') this._handlers.set(String(name).toLowerCase(), fn);
    return this;
  }

  /** شروع پلینگ دستورهای ورودی (فقط اگر فعال باشد) */
  start() {
    if (!this.enabled || !this.pollCommands) return this;
    this._pollTimer = setInterval(() => { this._poll().catch(() => {}); }, 5000);
    if (this._pollTimer.unref) this._pollTimer.unref();
    return this;
  }

  stop() {
    this._stopped = true;
    if (this._pollTimer) clearInterval(this._pollTimer);
    try { if (this.agent) this.agent.destroy(); } catch (e) {}
  }

  /**
   * ارسال پیام — فایر-اند-فورگت؛ هرگز استثنا نمی‌دهد.
   * اگر در ۵ ثانیهٔ اخیر پیام هم‌متن رفته باشد، تکرار نمی‌شود (ضد اسپم).
   */
  send(text) {
    if (process.env.TG_LOG && text) console.log('[TG] ' + String(text).slice(0, 4000).replace(/\n/g, ' ⏎ '));
    if (!this.enabled || !text) return;
    const t = String(text).slice(0, 4000);
    const now = Date.now();
    if (this._lastText === t && now - (this._lastTextAt || 0) < 5000) return;
    this._lastText = t;
    this._lastTextAt = now;
    this._queue.push(t);
    if (this._queue.length > 40) this._queue.shift();   // هرگز صف بی‌نهایت نشود
    this._drain();
  }

  async _drain() {
    if (this._draining || this._stopped) return;
    this._draining = true;
    try {
      while (this._queue.length && !this._stopped) {
        const wait = this._minGapMs - (Date.now() - this._lastSendAt);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        const text = this._queue.shift();
        if (text === undefined) break;
        await this._post('sendMessage', { chat_id: this.chatId, text });
        this._lastSendAt = Date.now();
      }
    } catch (e) { /* بی‌صدا — اعلان نباید برنامه را بکشد */ }
    this._draining = false;
  }

  /** فراخوانی خام API تلگرام — بدون کتابخانهٔ اضافه */
  _post(method, payload) {
    return new Promise((resolve) => {
      const body = JSON.stringify(payload);
      const u = new URL(`${this.apiBase}/bot${this.botToken}/${method}`);
      const isHttp = u.protocol === 'http:';
      const lib = isHttp ? require('http') : https;
      const req = lib.request({
        hostname: u.hostname,
        port: u.port || (isHttp ? 80 : 443),
        path: u.pathname,
        method: 'POST',
        //  agent فقط برای https ساخته شده؛ با آدرس http (mock تست) نباید پاس داده شود
        agent: isHttp ? undefined : this.agent,
        timeout: 6000,
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      }, (res) => {
        let data = '';
        res.on('data', (d) => { data += d; });
        res.on('end', () => resolve({ status: res.statusCode, body: data }));
      });
      req.on('error', () => resolve({ status: 0, err: true }));
      req.on('timeout', () => { try { req.destroy(); } catch (e) {} resolve({ status: 0, err: true }); });
      req.end(body);
    });
  }

  /** پلینگ دستورهای ورودی */
  /**
   *  فرستادن فایل در چت (multipart/form-data) — برای /diag و بستهٔ عیب‌یابی.
   *  بدون وابستگی: بدنه دستی ساخته می‌شود.
   *  @returns {Promise<{ok:boolean}>}
   */
  sendDocument(filePath, caption = '') {
    return new Promise((resolve) => {
      let buf;
      try { buf = require('fs').readFileSync(filePath); } catch (e) { return resolve({ ok: false, error: 'file' }); }
      if (buf.length > 45 * 1024 * 1024) return resolve({ ok: false, error: 'too-big' });
      const boundary = '----tgbot' + Math.random().toString(16).slice(2);
      const name = require('path').basename(filePath);
      const head = Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n${this.chatId}\r\n` +
        (caption ? `--${boundary}\r\nContent-Disposition: form-data; name="caption"\r\n\r\n${caption}\r\n` : '') +
        `--${boundary}\r\nContent-Disposition: form-data; name="document"; filename="${name}"\r\n` +
        'Content-Type: text/plain; charset=utf-8\r\n\r\n');
      const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
      const body = Buffer.concat([head, buf, tail]);
      const u = new URL(`${this.apiBase}/bot${this.botToken}/sendDocument`);
      const isHttp = u.protocol === 'http:';
      const lib = isHttp ? require('http') : https;
      const req = lib.request({
        hostname: u.hostname, port: u.port || (isHttp ? 80 : 443), path: u.pathname, method: 'POST',
        agent: isHttp ? undefined : this.agent, timeout: 30000,
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': body.length },
      }, (res) => {
        let d = ''; res.on('data', (c) => { d += c; });
        res.on('end', () => { let j = {}; try { j = JSON.parse(d); } catch (e) {} resolve({ ok: !!j.ok, status: res.statusCode }); });
      });
      req.on('error', () => resolve({ ok: false, error: 'net' }));
      req.on('timeout', () => { try { req.destroy(); } catch (e) {} resolve({ ok: false, error: 'timeout' }); });
      req.end(body);
    });
  }

  async _poll() {
    if (!this.enabled || this._stopped) return;
    const r = await this._post('getUpdates', { offset: this._offset, timeout: 1, limit: 10 });
    if (!r || r.status !== 200 || !r.body) return;
    let parsed = null;
    try { parsed = JSON.parse(r.body); } catch (e) { return; }
    const updates = (parsed && parsed.result) || [];
    for (const u of updates) {
      this._offset = u.update_id + 1;
      const msg = u.message;
      if (!msg || typeof msg.text !== 'string') continue;
      if (String(msg.chat.id) !== String(this.chatId)) continue;   // فقط چت مجاز
      const text = msg.text.trim();
      if (!text.startsWith('/')) continue;
      const [cmdRaw, ...rest] = text.split(/\s+/);
      const name = cmdRaw.slice(1).split('@')[0].toLowerCase();
      const fn = this._handlers.get(name);
      if (!fn) continue;
      try {
        const out = await fn(rest, msg);
        if (out) this.send(out);
      } catch (e) {
        this.send(`⚠️ خطا در اجرای دستور /${name}`);
      }
      if (this.logj) this.logj.write({ type: 'tg-command', cmd: name, ts: Date.now() });
    }
  }

  /** پیشوند نمونه — وقتی چند نمونه روی چند سرور است، معلوم باشد پیام از کجاست */
  tag(text) {
    return this.instanceId ? `[${this.instanceId}] ${text}` : text;
  }
}

module.exports = { TgBot };
