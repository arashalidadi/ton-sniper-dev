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

class RpcPool {
  constructor({ net, endpoints, tonapiKeys, toncenterKeys, timeoutMs }) {
    this.net = net;
    this.endpoints = endpoints;
    this.taKeys = (tonapiKeys || []).filter(Boolean);
    this.tcKeys = (toncenterKeys || []).filter(Boolean);
    this.taIdx = 0;
    this.tcIdx = 0;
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

  // ---------- TONAPI REST ----------
  async accInfo(addr, tries) {
    const max = tries || Math.max(1, this.taKeys.length);
    let lastErr = null;
    for (let t = 0; t < max; t++) {
      const key = this.taKeys[this.taIdx % Math.max(1, this.taKeys.length)];
      this.taIdx++;
      this._bump('ta');
      try {
        const r = await axios.get(`${this.endpoints.tonapiRest}/blockchain/accounts/${addr}`, {
          headers: key ? { authorization: 'Bearer ' + key } : {},
          httpsAgent: this.agent,
          timeout: this.timeoutMs,
          validateStatus: () => true,
        });
        if (r.status === 404) return { balance: 0, status: 'nonexist' };
        if (r.status === 429 || r.status === 403) { lastErr = new Error('tonapi ' + r.status); continue; }
        if (r.status >= 300) { lastErr = new Error('tonapi ' + r.status); continue; }
        return { balance: Number(r.data.balance || 0), status: r.data.status || 'unknown' };
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('tonapi unreachable');
  }

  // ---------- Toncenter JSON-RPC ----------
  async _tc(method, params) {
    let lastErr = null;
    for (let t = 0; t < Math.max(1, this.tcKeys.length); t++) {
      const key = this.tcKeys[this.tcIdx % Math.max(1, this.tcKeys.length)];
      this.tcIdx++;
      this._bump('tc');
      try {
        const r = await axios.post(this.endpoints.toncenterRPC, { id: 1, jsonrpc: '2.0', method, params }, {
          headers: { 'X-API-Key': key || '', 'content-type': 'application/json' },
          httpsAgent: this.agent,
          timeout: this.timeoutMs,
          validateStatus: () => true,
        });
        if (r.status === 429 || r.status === 403) { lastErr = new Error('toncenter ' + r.status); continue; }
        if (r.status >= 300) { lastErr = new Error('toncenter ' + r.status + ' ' + String((r.data && r.data.error) || '').slice(0, 60)); continue; }
        if (r.data && r.data.error) { lastErr = new Error('toncenter rpc ' + (r.data.error.message || r.data.error.code)); continue; }
        return r.data.result;
      } catch (e) { lastErr = e; }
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
    for (let t = 0; t < Math.max(1, this.taKeys.length); t++) {
      const key = this.taKeys[this.taIdx % Math.max(1, this.taKeys.length)];
      this.taIdx++;
      try {
        const r = await axios.post(this.endpoints.tonapiSend, { boc }, {
          headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
          httpsAgent: this.agent, timeout: 15000, validateStatus: () => true,
        });
        if (r.status >= 200 && r.status < 300) return 'tonapi';
        if (r.status === 429 || r.status === 403) continue;
      } catch (e) { /* next */ }
    }
    for (let t = 0; t < Math.max(1, this.tcKeys.length); t++) {
      const key = this.tcKeys[this.tcIdx % Math.max(1, this.tcKeys.length)];
      this.tcIdx++;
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
}

module.exports = { RpcPool };
