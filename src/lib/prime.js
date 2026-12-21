/**
 * lib/prime.js — «پرایم استارت»: یک‌بار همهٔ مشخصات هر آدرس را از زنجیره بخوان
 *
 * چرا این فایل وجود دارد (خواستهٔ صریح کاربر):
 *   تا امروز seqno هر آدرس فقط «اتفاقی» خوانده می‌شد: هر استخر موقع پر شدن یک درخواست
 *   می‌زد (۱۱۴ استخر ⇒ ۱۱۴ درخواست در استارت، هم‌زمان، روی همان کلیدها ⇒ ۴۲۹)،
 *   و موجودی هیچ‌جا خوانده نمی‌شد (پنل خالی می‌ماند و موجودی فقط اگر اتفاقی در استریم
 *   می‌آمد دیده می‌شد).
 *   حالا: **یک درخواست به‌ازای هر آدرس، فقط یک‌بار در استارت**، با کلیدهای کم‌مصرفِ
 *   مخصوص (config.PRIME.keys یا SNIPER_PRIME_KEYS) — و از آن به بعد هیچ poll ای نیست:
 *   هر تغییری از استریم Toncenter می‌آید (lib/addrstates.js).
 *
 * خروجی هر آدرس: { seqno, balance, status }  →  states.prime(raw, …)
 *   • getWalletInformation (Toncenter jsonRPC) هر سه را با **یک** درخواست می‌دهد.
 *   • اگر آن متد خطا داد (کانتrakt غیرولتی/سقف): getAddressInformation + runGetMethod
 *     (دو درخواست) — فقط برای همان آدرس.
 *   • خطا ⇒ آدرس «prime نشده» می‌ماند و استخر همان آدرس با مسیر RPC معمول seqno می‌گیرد
 *     (هیچ‌وقت صفرِ جعلی نوشته نمی‌شود).
 *
 * هیچ‌وقت throw نمی‌کند و هیچ‌وقت برنامه را نگه نمی‌دارد: با timeout کلی برمی‌گردد.
 */
const axios = require('axios');

const hexToNum = (h) => {
  try { return typeof h === 'string' ? Number(BigInt(h)) : Number(h || 0); } catch (e) { return 0; }
};

/** سطل توکن کوچک برای هر کلید (سقف واقعی همان کلید، پیش‌فرض ۱ درخواست بر ثانیه) */
class KeyBucket {
  constructor(k, cap) {
    this.id = k.id || '?';
    this.key = k.key;
    this.cap = Math.max(0.2, Number(cap) || 1);
    this.tokens = 1;
    this.last = Date.now();
    this.ok = 0;
    this.err = 0;
    this.coolUntil = 0;
  }
  refill(now) {
    const dt = (now - this.last) / 1000;
    if (dt <= 0) return;
    this.tokens = Math.min(this.cap, this.tokens + dt * this.cap);
    this.last = now;
  }
  ready(now) {
    if (now < this.coolUntil) return false;
    this.refill(now);
    return this.tokens >= 1;
  }
}

class Prime {
  /**
   * @param {{net:string, endpoints:object, keys:Array, states:object, logj:object,
   *          traffic:object, concurrency?:number, timeoutMs?:number}} opts
   */
  constructor({ net, endpoints, keys, states, logj, traffic, concurrency, timeoutMs }) {
    this.net = net;
    this.endpoints = endpoints;
    this.states = states;
    this.logj = logj || { write() {} };
    this.traffic = traffic || null;
    //  کلیدها: {id,key,caps} — سقفِ همان کلید روی همین شبکه رعایت می‌شود
    this.buckets = (keys || [])
      .filter((k) => k && k.key && String(k.key).trim() && !/«|KEY|توکن|قرار/.test(String(k.key)))
      .map((k) => new KeyBucket(k, (k.caps && (k.caps[net] != null ? k.caps[net] : k.caps.mainnet)) || 1));
    this.concurrency = Math.max(1, Math.min(16, Number(concurrency) || Math.min(8, Math.max(2, this.buckets.length * 2))));
    this.timeoutMs = Math.max(5000, Number(timeoutMs) || 90000);
    this.agent = new (require('https').Agent)({ keepAlive: true, maxSockets: this.concurrency + 2 });
    this.phase = 'idle';    // idle | running | done | timeout | off
    this.t0 = 0;
    this.ms = 0;
    this.done = 0;
    this.failed = 0;
    this.total = 0;
    this.bySrc = { walletInfo: 0, addrInfo: 0 };
    this._stopped = false;
  }

  summary() {
    return {
      phase: this.phase, done: this.done, failed: this.failed, total: this.total,
      ms: this.ms, concurrency: this.concurrency, keys: this.buckets.length,
      bySrc: this.bySrc,
    };
  }

  _log(o) { try { this.logj.write(o); } catch (e) {} }

  async _takeKey(waitMs = 4000) {
    const t0 = Date.now();
    for (;;) {
      const now = Date.now();
      const free = this.buckets.filter((b) => b.ready(now));
      if (free.length) {
        const b = free[(Math.random() * free.length) | 0];
        b.tokens = Math.max(0, b.tokens - 1);
        return b;
      }
      if (Date.now() - t0 > waitMs) {
        //  همه در جریمه/خالی: کم‌جریمه‌ترین را با عبور اضطراری می‌دهیم (پرایم نباید قفل کند)
        const soon = this.buckets.slice().sort((x, y) => x.coolUntil - y.coolUntil)[0];
        if (!soon) return null;
        soon.refill(now);
        soon.tokens = 1;
        soon.tokens -= 1;
        return soon;
      }
      await new Promise((r) => setTimeout(r, 25 + Math.random() * 40));
    }
  }

  async _rpc(b, method, params, tries = 2) {
    let lastErr = null;
    for (let t = 0; t < tries; t++) {
      const key = b || (await this._takeKey());
      if (!key) throw new Error('no-prime-key');
      const tr = this.traffic;
      const tRec = tr && tr.on ? { src: 'prime', ep: 'TC', m: method, p: this.endpoints.toncenterRPC, t0: Date.now() } : null;
      try {
        const r = await axios.post(this.endpoints.toncenterRPC, { id: 1, jsonrpc: '2.0', method, params }, {
          headers: { 'X-API-Key': key.key, 'content-type': 'application/json' },
          httpsAgent: this.agent, timeout: 12000, validateStatus: () => true,
        });
        if (r.status === 429 || r.status === 403) {
          key.coolUntil = Date.now() + 8000; key.err++;
          if (tRec) { tRec.st = r.status; tRec.ms = Date.now() - tRec.t0; tr.record(tRec); }
          lastErr = new Error('toncenter ' + r.status); continue;
        }
        if (tRec) { tRec.st = r.status; tRec.ms = Date.now() - tRec.t0; tr.record(tRec); }
        if (r.status >= 300) { lastErr = new Error('toncenter ' + r.status); continue; }
        if (r.data && r.data.error) { lastErr = new Error('rpc ' + (r.data.error.message || r.data.error.code)); continue; }
        if (r.data && r.data.result) { key.ok++; return r.data.result; }
        lastErr = new Error('rpc empty');
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('rpc failed');
  }

  /** یک آدرس: seqno + موجودی + وضعیت — با کمترین تعداد درخواست ممکن */
  async _one(raw) {
    const b = await this._takeKey();
    let seqno = null, balance = null, status = null;
    try {
      const r = await this._rpc(b, 'getWalletInformation', { address: raw }, 2);
      //  { wallet, balance(hex), account_state, seqno, wallet_id }
      balance = hexToNum(r.balance);
      status = r.account_state || (r.wallet ? 'active' : null);
      if (r.seqno !== undefined && r.seqno !== null) seqno = Number(r.seqno);
      this.bySrc.walletInfo++;
      if (seqno !== null) return { seqno, balance, status, src: 'walletInfo' };
    } catch (e) { /* می‌رویم سراغ مسیر دو درخواستی */ }
    try {
      const r2 = await this._rpc(null, 'getAddressInformation', { address: raw }, 2);
      if (r2) {
        balance = hexToNum(r2.balance);
        status = r2.state || status;
      }
      this.bySrc.addrInfo++;
    } catch (e) { /* فقط seqno می‌ماند */ }
    try {
      seqno = await this.seqnoViaRpc(raw);
    } catch (e) { /* نامعلوم می‌ماند */ }
    return { seqno, balance, status, src: 'addrInfo' };
  }

  /** همان قانون lib/rpc.seqno: exit_code != 0 (uninit/نابود) ⇒ ۰ */
  async seqnoViaRpc(raw) {
    const r = await this._rpc(null, 'runGetMethod', { address: raw, method: 'seqno', stack: [] }, 2);
    if (!r || !r.stack || !r.stack.length) return 0;
    if (r.exit_code !== 0) return 0;
    const cell = r.stack[0] && r.stack[0][1];
    if (cell === undefined || cell === null) return 0;
    const hex = typeof cell === 'string' ? cell : (cell.bytes || '');
    const v = parseInt(hex, 16);
    return Number.isFinite(v) ? v : 0;
  }

  /**
   * پرایم همهٔ آدرس‌ها. هرگز throw نمی‌کند.
   * @param {string[]} raws
   */
  async run(raws) {
    const list = [...new Set((raws || []).filter((a) => typeof a === 'string' && a.includes(':')))];
    this.total = list.length;
    if (!list.length) { this.phase = 'done'; return this.summary(); }
    if (!this.buckets.length) {
      this.phase = 'off';
      console.log('  ⚠ PRIME: هیچ کلید Toncenter برای پرایم نیست — seqno مثل قبل با RPC معمول خوانده می‌شود');
      return this.summary();
    }
    this.phase = 'running';
    this.t0 = Date.now();
    console.log(`[PRIME] شروع: ${list.length} آدرس | ${this.buckets.length} کلید (${this.buckets.map((b) => b.id).join(',')}) | هم‌زمانی ${this.concurrency} | سقف ${Math.round(this.timeoutMs / 1000)}s`);
    this._log({ type: 'prime-start', net: this.net, total: list.length, keys: this.buckets.map((b) => b.id), concurrency: this.concurrency, ts: this.t0 });

    let idx = 0;
    const timer = setTimeout(() => { this._stopped = true; }, this.timeoutMs);
    if (timer.unref) timer.unref();
    const worker = async () => {
      for (;;) {
        if (this._stopped) return;
        const i = idx++;
        if (i >= list.length) return;
        const raw = list[i];
        let got = null;
        try { got = await this._one(raw); } catch (e) { got = null; }
        if (got && (got.seqno !== null || got.balance !== null)) {
          try { this.states.prime(raw, got); } catch (e) { /* حافظه نباید بشکند */ }
          this.done++;
        } else {
          this.failed++;
        }
        if ((this.done + this.failed) % 25 === 0) {
          const el = Math.round((Date.now() - this.t0) / 1000);
          console.log(`[PRIME] ${this.done + this.failed}/${list.length} در ${el}s (ناموفق ${this.failed})`);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.concurrency, list.length) }, worker));
    clearTimeout(timer);
    this.ms = Date.now() - this.t0;
    this.phase = this._stopped ? 'timeout' : 'done';
    const st = this.states.stats();
    console.log(`[PRIME] ${this.phase === 'done' ? 'تمام شد' : 'با سقف زمان بسته شد'} — ${this.done}/${list.length} آدرس در ${this.ms}ms (ناموفق ${this.failed}) | زنده ${st.active} | seqno>0: ${st.seqnoPos} | موجودی‌دار ${st.withBal}`);
    this._log({ type: 'prime-done', net: this.net, phase: this.phase, ms: this.ms, done: this.done, failed: this.failed, total: list.length, stats: st, ts: Date.now() });
    return this.summary();
  }
}

module.exports = { Prime };
