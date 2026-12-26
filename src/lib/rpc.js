/**
 * lib/rpc.js — فراخوان‌های RPC با چرخش کلید و عبور از کلید خراب
 *  (همهٔ کاربردها خارج از مسیر داغ‌اند: seqno استخر، پولینگ پشتیبان، بررسی نتیجهٔ برداشت)
 *
 *  • قالب jsonRPC تون‌سنتر — اثبات‌شده با تست واقعی (2026-12-04، testnet):
 *      runGetMethod → params: {address, method, stack}   «شیء» — نه آرایه!
 *      sendBoc      → params: {boc}                      «شیء» — نه آرایه!
 *    params آرایه‌ای پاسخ 422 «params must contain an object» می‌دهد (همان خطای گزارش کاربر).
 *    منبع مرجع: HttpProvider تون‌وب (کد قدیمیِ خود کاربر) دقیقاً همین قالبِ شیء را می‌فرستد.
 *  • accInfo(addr, tries?) → TONAPI REST: {balance, status} با چرخش کلید TONAPI
 *    tries=1 برای پولینگ پشتیبان (یک تلاش به‌ازای هر تیک — نه چرخش روی همهٔ کلیدها).
 *  • seqno(addr) → Toncenter runGetMethod؛ خطای شبکه => throw (صفرِ جعلی ممنوع —
 *    استخر هرگز با seqno اشتباه پر نمی‌شود).
 *  • sendBoc(boc) → ارسال برای ابزارها (fund) با چرخش هر دو سرویس.
 *  • شمارندهٔ نرخ پس‌زمینه (rates) برای نمایش در پنل — فقط شمارش در حافظه، هزینهٔ صفر.
 */
const axios = require('axios');
const https = require('https');
const { KeyRing } = require('./keypool');

class RpcPool {
  constructor({ net, endpoints, tonapiKeys, toncenterKeys, timeoutMs, allowTaReads, readRps }) {
    this.net = net;
    this.endpoints = endpoints;
    //  نرمال‌سازی: ورودی ممکن است آرایهٔ رشته یا آرایهٔ {id,key,caps} باشد.
    //  (باگ واقعی که در بازبینی پیدا شد: اگر رشته بود، `bucket.key.key` می‌شد undefined
    //   و همهٔ درخواست‌های Toncenter بدون هدر کلید می‌رفتند ⇒ ۴۰۳/۴۲۹.)
    const normKeys = (arr) => (arr || []).filter(Boolean).map((k, i) => (
      typeof k === 'string' ? { id: 'K' + (i + 1), key: k, caps: {} } : k
    ));
    this.taKeys = normKeys(tonapiKeys);
    this.tcKeys = normKeys(toncenterKeys);
    this.taIdx = 0;
    this.tcIdx = 0;
    //  سبد کلید با سقف واقعی و انتخاب تصادفی:
    //    sendRing → TONAPI (فقط ارسال BOC)      readRing → Toncenter (همهٔ کارهای عادی)
    this.sendRing = new KeyRing(this.taKeys, { net, capDefault: 5, label: 'send' });
    this.readRing = new KeyRing(this.tcKeys, { net, capDefault: 1, label: 'read' });
    this.traffic = null;                  // پنجرهٔ زنده (watchtower وصل می‌کند)
    this.allowTaReads = !!allowTaReads;   // پیش‌فرض: نه — قانون «TONAPI فقط ارسال»
    //  سقف **کلی** خواندن (فارغ از تعداد کلید): بدون این، ۱۱۴ استخر در استارت هم‌زمان
    //  seqno می‌خوانند و حتی با کلیدهای زیاد هم موج انفجاری ساخته می‌شود.
    const rps = Math.max(1, Number(readRps) || 5);
    this._readGate = { tokens: rps, cap: rps, last: Date.now() };
    this.timeoutMs = timeoutMs || 10000;
    this.agent = new https.Agent({ keepAlive: true, maxSockets: 16 });
    this._sec = new Map(); // sec -> {ta, tc} — نرخ درخواست‌های پس‌زمینه برای پنل
  }

  _bump(tag) {
    const s = Math.floor(Date.now() / 1000);
    const r = this._sec.get(s) || { ta: 0, tc: 0 };
    r[tag]++;
    this._sec.set(s, r);
    if (this._sec.size > 60) {
      const cutoff = s - 45;
      for (const k of this._sec.keys()) if (k < cutoff) this._sec.delete(k);
    }
  }

  /** میانگین ۱۰ ثانیهٔ اخیر: {ta, tc} درخواست پس‌زمینه بر ثانیه */
  rates() {
    const now = Math.floor(Date.now() / 1000);
    let ta = 0, tc = 0, n = 0;
    for (let i = now - 9; i <= now; i++) {
      const r = this._sec.get(i);
      if (r) { ta += r.ta; tc += r.tc; n++; }
    }
    n = n || 1;
    return { ta: +(ta / n).toFixed(1), tc: +(tc / n).toFixed(1) };
  }

  // ---------- موجودی/وضعیت حساب ----------
  /**
   * قانون کلیدها (خواستهٔ صریح کاربر): **TONAPI فقط برای ارسال BOC**.
   * همهٔ خواندن‌ها — از جمله همین accInfo که پولینگ پشتیبان هر ۳ ثانیه صدا می‌زند —
   * از Toncenter می‌رود تا کلیدهای ارزشمند TONAPI مصرف نشوند.
   * getAddressInformation → {balance: hex, state: 'active'|'uninit'|'frozen'|'nonexist'}
   */
  async accInfo(addr, tries) {
    const max = tries || 2;
    let lastErr = null;
    for (let t = 0; t < max; t++) {
      try {
        const res = await this._tc('getAddressInformation', { address: addr });
        const hex = res && (res.balance || '0x0');
        const balance = typeof hex === 'string' ? Number(BigInt(hex)) : Number(hex || 0);
        return { balance, status: (res && res.state) || 'unknown' };
      } catch (e) { lastErr = e; }
    }
    if (this.allowTaReads && this.taKeys.length) {   // فقط اگر صریحاً اجازه داده شود
      return this._accInfoTa(addr, tries);
    }
    throw lastErr || new Error('toncenter unreachable');
  }

  /** مسیر قدیمی TONAPI — خاموش by default (فقط برای دیاگ) */
  async _accInfoTa(addr, tries) {
    const max = tries || Math.max(1, this.taKeys.length);
    let lastErr = null;
    for (let t = 0; t < max; t++) {
      const b = await this.sendRing.take(500);
      const key = b && b.key && b.key.key;
      this._bump('ta');
      try {
        const r = await axios.get(`${this.endpoints.tonapiRest}/blockchain/accounts/${addr}`, {
          headers: key ? { authorization: 'Bearer ' + key } : {},
          httpsAgent: this.agent,
          timeout: this.timeoutMs,
          validateStatus: () => true,
        });
        if (r.status === 404) return { balance: 0, status: 'nonexist' };
        if (r.status === 429 || r.status === 403) { this.sendRing.penalty(b, 5000); lastErr = new Error('tonapi ' + r.status); continue; }
        if (r.status >= 300) { lastErr = new Error('tonapi ' + r.status); continue; }
        return { balance: Number(r.data.balance || 0), status: r.data.status || 'unknown' };
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('tonapi unreachable');
  }

  // ---------- Toncenter JSON-RPC ----------
  /** دروازهٔ نرخ کلی خواندن — صف می‌کند، 429 نمی‌سازد */
  async _gateRead() {
    const g = this._readGate;
    const t0 = Date.now();
    for (;;) {
      const now = Date.now();
      const dt = (now - g.last) / 1000;
      if (dt > 0) { g.tokens = Math.min(g.cap, g.tokens + dt * g.cap); g.last = now; }
      if (g.tokens >= 1) { g.tokens -= 1; return; }
      if (now - t0 > 15000) { g.tokens = 0; g.last = now; return; }   // عبور اضطراری
      await new Promise((r) => setTimeout(r, 20 + Math.random() * 30));
    }
  }

  async _tc(method, params) {
    await this._gateRead();
    const tr = this.traffic;
    const tRec = tr && tr.on ? { src: 'engine', ep: 'TC', m: method, p: this.endpoints.toncenterRPC, t0: Date.now() } : null;
    let lastErr = null;
    for (let t = 0; t < Math.max(1, this.readRing.size); t++) {
      const bucket = await this.readRing.take(3000);
      const key = bucket ? bucket.key.key : (this.tcKeys[0] && this.tcKeys[0].key);
      this._bump('tc');
      try {
        const r = await axios.post(this.endpoints.toncenterRPC, { id: 1, jsonrpc: '2.0', method, params }, {
          headers: { 'X-API-Key': key || '', 'content-type': 'application/json' },
          httpsAgent: this.agent,
          timeout: this.timeoutMs,
          validateStatus: () => true,
        });
        if (r.status === 429 || r.status === 403) { this.readRing.penalty(bucket, 8000); lastErr = new Error('toncenter ' + r.status); continue; }
        if (r.status >= 300) { lastErr = new Error('toncenter ' + r.status + ' ' + String((r.data && r.data.error) || '').slice(0, 60)); continue; }
        if (r.data && r.data.error) { lastErr = new Error('toncenter rpc ' + (r.data.error.message || r.data.error.code)); continue; }
        if (bucket) bucket.key._lastOk = Date.now();
        if (tRec) { tRec.st = r.status; tRec.ms = Date.now() - tRec.t0; tr.record(tRec); }
        return r.data.result;
      } catch (e) {
        lastErr = e;
        if (tRec) { tRec.st = 0; tRec.e = String(e.code || e.message || e).slice(0, 60); tRec.ms = Date.now() - tRec.t0; tr.record(tRec); }
      }
    }
    throw lastErr || new Error('toncenter unreachable');
  }

  /**
   * seqno اکانت؛ اکانت نابود/ناموجود/راه‌اندازی‌نشده (uninit) => 0.
   * اثبات‌شده با تست واقعی (2026-12-05، testnet): روی حساب uninit/نابود، runGetMethod
   * با exit_code=-13 برمی‌گردد ولی stack یک «عددِ آشغال» ثابت (0x14c97) دارد که نه seqno است
   * و نه هیچ معنایی دارد. اگر همان عدد خوانده می‌شد (باگ واقعی که شلیک‌ها را 406/500 کرد)،
   * استخر با seqno غلط پر می‌شد و هیچ شلیکی پذیرفته نمی‌شد. پس قانون:
   *   • exit_code != 0  → حساب فعال نیست → seqno=0 (پیام با stateInit — همزمان deploy+برداشت)
   *   • stack خالی      → seqno=0
   * خطای شبکه/سرویس => throw — صفرِ جعلی از خطا هرگز برنمی‌گردد (BOC اشتباه ساخته نشود).
   */
  /**
   * «کل وضعیت آدرس با یک درخواست» — همان چیزی که بعد از هر رویداد لازم است.
   * getWalletInformation هم seqno می‌دهد هم موجودی هم account_state (یک رفت‌وبرگشت).
   * اگر آدرس کیف‌پول شناخته‌شده نباشد (account_state=nonexist/uninit یا wallet=false)
   * seqno معتبراً صفر است و درخواست دوم لازم نیست.
   */
  async stateOf(addr) {
    try {
      const res = await this._tc('getWalletInformation', { address: addr });
      const hex = res && (res.balance || '0x0');
      const balance = typeof hex === 'string' ? Number(BigInt(hex)) : Number(hex || 0);
      const status = (res && res.account_state) || 'unknown';
      let seqno = res && res.seqno !== undefined && res.seqno !== null ? Number(res.seqno) : null;
      if (seqno === null && (status === 'uninit' || status === 'nonexist' || !res || res.wallet === false)) seqno = 0;
      if (seqno === null) seqno = await this.seqno(addr);   // فقط اگر Toncenter شماره نداد
      return { ok: true, seqno, balance, status, walletType: (res && res.wallet_type) || null, src: 'getWalletInformation' };
    } catch (e) {
      return { ok: false, err: String((e && e.message) || e) };
    }
  }

  async seqno(addr) {
    // قالب درست: params شیء است — آرایه پاسخ 422 «params must contain an object» می‌دهد
    const res = await this._tc('runGetMethod', { address: addr, method: 'seqno', stack: [] });
    if (!res || !res.stack || !res.stack.length) return 0;
    if (res.exit_code !== 0) return 0; // uninit/نابود — عدد stack در این حالت آشغال است، نه seqno
    const cell = res.stack[0] && res.stack[0][1];
    if (cell === undefined || cell === null) return 0;
    const hex = typeof cell === 'string' ? cell : (cell.bytes || '');
    const v = parseInt(hex, 16);
    return Number.isFinite(v) ? v : 0;
  }

  /** ارسال BOC برای ابزارها — اول TONAPI بعد Toncenter؛ هر کدام با چرخش کلید */
  async sendBoc(boc) {
    const taErr = null;
    for (let t = 0; t < Math.max(1, this.sendRing.size); t++) {
      const bucket = await this.sendRing.take(1000);
      const key = bucket ? bucket.key.key : (this.taKeys[0] && this.taKeys[0].key);
      try {
        const r = await axios.post(this.endpoints.tonapiSend, { boc }, {
          headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
          httpsAgent: this.agent, timeout: 15000, validateStatus: () => true,
        });
        if (r.status >= 200 && r.status < 300) return 'tonapi';
        if (r.status === 429 || r.status === 403) { this.sendRing.penalty(bucket, 5000); continue; }
      } catch (e) { /* next */ }
    }
    for (let t = 0; t < Math.max(1, this.readRing.size); t++) {
      const bucket = await this.readRing.take(1000);
      const key = bucket ? bucket.key.key : (this.tcKeys[0] && this.tcKeys[0].key);
      try {
        // قالب درست jsonRPC: params شیء {boc} — آرایه 422 می‌دهد (تست واقعی 2026-12-04)
        const r = await axios.post(this.endpoints.toncenterRPC, { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc } }, {
          headers: { 'X-API-Key': key || '', 'content-type': 'application/json' },
          httpsAgent: this.agent, timeout: 15000, validateStatus: () => true,
        });
        if (r.status >= 200 && r.status < 300 && !(r.data && r.data.error)) return 'toncenter';
      } catch (e) { /* next */ }
    }
    throw taErr || new Error('هیچ سرویسی BOC را نپذیرفت');
  }
  /**
   * آخرین پیام **خروجی** یک آدرس به یکی از مقصدهای ما، بعد از sinceMs.
   * چرا لازم است: گزارش «برداشت انجام شد» قبلاً فقط از «موجودی صفر شد» استنتاج می‌شد
   * و در نتیجه پیام فیک می‌داد (بدون هیچ تراکنشی). حالا تأیید از زنجیره می‌آید:
   *   getTransactions (REST تون‌سنتر) → out_msgs[] → destination/value/utime
   * فقط یک درخواست، فقط در لحظهٔ تسویه (خارج از مسیر داغ). خطا ⇒ null (هرگز «برد» جعلی).
   * @param {string} addr raw
   * @param {string[]} destRaws مقصدهای مجاز (raw)
   * @param {number} sinceMs حداقل زمان تراکنش (ms)
   */
  /**
   * آخرین پیام **خروجی** یک آدرس، بدون فیلتر مقصد — برای تشخیص «رقیب برد»:
   * اگر خروجی به یکی از مقصدهای ما نرفت، همان آدرسِ مقصدِ واقعی را برمی‌گردانیم
   * تا در گزارش تلگرام با لینک نشان داده شود. یک درخواست، فقط هنگام تسویه.
   */
  async lastOutAny(addr, sinceMs) {
    const base = String(this.endpoints.toncenterRPC || '').replace(/jsonRPC\/?$/, '');
    if (!base) return null;
    for (let t = 0; t < Math.max(1, Math.min(3, this.readRing.size)); t++) {
      const bucket = await this.readRing.take(1000);
      const key = bucket ? bucket.key.key : (this.tcKeys[0] && this.tcKeys[0].key);
      try {
        const r = await axios.get(base + 'getTransactions', {
          params: { address: addr, limit: 20 },
          headers: { 'X-API-Key': key || '', 'content-type': 'application/json' },
          httpsAgent: this.agent, timeout: 10000, validateStatus: () => true,
        });
        if (r.status === 429 || r.status === 403) { this.readRing.penalty(bucket, 4000); continue; }
        if (r.status >= 300) continue;
        const rows = (r.data && r.data.result) || [];
        let best = null;
        for (const tx of rows) {
          const ts = Number(tx.utime || 0) * 1000;
          if (!ts || ts < Number(sinceMs || 0) - 3000) continue;
          for (const om of (tx.out_msgs || [])) {
            if (!om || !om.destination) continue;
            const v = Number(om.value || 0);
            if (v <= 0) continue;
            const cand = { dest: String(om.destination), value: v, ts, hash: tx.transaction_id ? String(tx.transaction_id.hash || '') : null };
            if (!best || cand.ts > best.ts) best = cand;
          }
        }
        return best;
      } catch (e) { /* تلاش بعدی */ }
    }
    return null;
  }

  async lastOutTo(addr, destRaws, sinceMs) {
    const hashOf = (a) => {
      const t = String(a == null ? '' : a);
      if (t.includes(':')) return t.split(':')[1].toLowerCase();
      try { return require('@ton/core').Address.parse(t).hash.toString('hex'); } catch (e) { return t.toLowerCase(); }
    };
    const want = new Set((destRaws || []).map(hashOf));
    if (!want.size) return null;
    const base = String(this.endpoints.toncenterRPC || '').replace(/jsonRPC\/?$/, '');
    if (!base) return null;
    for (let t = 0; t < Math.max(1, Math.min(3, this.readRing.size)); t++) {
      const bucket = await this.readRing.take(1000);
      const key = bucket ? bucket.key.key : (this.tcKeys[0] && this.tcKeys[0].key);
      try {
        const r = await axios.get(base + 'getTransactions', {
          params: { address: addr, limit: 20 },
          headers: { 'X-API-Key': key || '', 'content-type': 'application/json' },
          httpsAgent: this.agent, timeout: 10000, validateStatus: () => true,
        });
        if (r.status === 429 || r.status === 403) { this.readRing.penalty(bucket, 4000); continue; }
        if (r.status >= 300) continue;
        const rows = (r.data && r.data.result) || [];
        for (const tx of rows) {
          const ts = Number(tx.utime || 0) * 1000;
          if (!ts || ts < Number(sinceMs || 0) - 3000) continue;
          for (const om of (tx.out_msgs || [])) {
            if (om && om.destination && want.has(hashOf(om.destination)) && Number(om.value || 0) > 0) {
              return { dest: String(om.destination), value: Number(om.value || 0), ts, hash: tx.transaction_id ? String(tx.transaction_id.hash || '') : null };
            }
          }
        }
        return null;
      } catch (e) { /* تلاش بعدی */ }
    }
    return null;
  }
}

module.exports = { RpcPool };
