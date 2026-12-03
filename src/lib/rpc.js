/**
 * lib/rpc.js — فراخوان‌های RPC با چرخش کلید و عبور از کلید خراب
 *  (همهٔ کاربردها خارج از مسیر داغ‌اند: seqno استخر، پولینگ پشتیبان، بررسی نتیجهٔ برداشت)
 *
 *  • accInfo(addr)  → TONAPI REST: {balance, status} با چرخش کلید TONAPI
 *  • seqno(addr)    → Toncenter runGetMethod با چرخش کلید Toncenter
 *  • sendBoc(boc)   → ارسال برای ابزارها (fund) با چرخش هر دو سرویس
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
  }

  // ---------- TONAPI REST ----------
  async accInfo(addr) {
    let lastErr = null;
    for (let t = 0; t < Math.max(1, this.taKeys.length); t++) {
      const key = this.taKeys[this.taIdx % Math.max(1, this.taKeys.length)];
      this.taIdx++;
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
      try {
        const r = await axios.post(this.endpoints.toncenterRPC, { id: 1, jsonrpc: '2.0', method, params }, {
          headers: { 'X-API-Key': key || '', 'content-type': 'application/json' },
          httpsAgent: this.agent,
          timeout: this.timeoutMs,
          validateStatus: () => true,
        });
        if (r.status === 429 || r.status === 403) { lastErr = new Error('toncenter ' + r.status); continue; }
        if (r.status >= 300) { lastErr = new Error('toncenter ' + r.status); continue; }
        if (r.data && r.data.error) { lastErr = new Error('toncenter rpc ' + (r.data.error.message || r.data.error.code)); continue; }
        return r.data.result;
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('toncenter unreachable');
  }

  /** seqno اکانت؛ اکانت نابود/ناموجود => 0 */
  async seqno(addr) {
    try {
      const res = await this._tc('runGetMethod', [{ address: addr, method: 'seqno', stack: [] }]);
      if (!res || !res.stack || !res.stack.length) return 0;
      const cell = res.stack[0] && res.stack[0][1];
      if (cell === undefined || cell === null) return 0;
      const hex = typeof cell === 'string' ? cell : (cell.bytes || '');
      const v = parseInt(hex, 16);
      return Number.isFinite(v) ? v : 0;
    } catch (e) { return 0; }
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
        // قالب درست jsonRPC: params آرایه است (params: [boc]) — باگ 500 نسخهٔ قبل همین بود
        const r = await axios.post(this.endpoints.toncenterRPC, { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: [boc] }, {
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
