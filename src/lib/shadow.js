/**
 * lib/shadow.js — «شلیک سایه»: در همان لحظهٔ شنیدن، دسته‌سازیِ تازه و شلیکِ ممتد موازی
 *
 * چرا این مسیر لازم است؟
 *   مسیر اصلی (استخر BOC) درست است و باید بماند: BOCها از پیش ساخته شده‌اند و لحظهٔ تشخیص
 *   فقط pop + POST است. ولی یک ریسک ذاتی دارد: BOCها با seqno ای ساخته شده‌اند که
 *   **قبل از** واریز خوانده شده. اگر دقیقاً قبل از واریز یک پیام از همین ولت پذیرفته شده
 *   باشد (رقیب، ری‌استارت قبلی، تراکنش خروجی) seqno جلو رفته و تمام استخر «state» می‌خورد
 *   تا بازسازی برسد — همان «چند تراکنش پشت‌هم» که کد قدیمی هم در آن ناکارآمد بود.
 *
 *   پس به‌موازاتِ استخر — و **کاملاً بی‌دخالت در آن** — یک جریان مستقل هم اجرا می‌شود:
 *     ۱) به محض شنیدن: seqno همان آدرس از حافظهٔ زنده (صفر درخواست، هرگز seqno آدرس دیگر)
 *     ۲) `count` (پیش‌فرض ۱۰) BOC تازه با کامنت‌های یکتا ساخته می‌شود
 *     ۳) هر ده‌تا **هم‌زمان** شلیک می‌شوند، هر کدام با یک کلید **تصادفیِ متفاوت** از همهٔ
 *        کلیدهای providerِ انتخاب‌شده (پخش کامل بار ⇒ با چند اجرای هم‌زمان هم سقف نمی‌خورد)
 *     ۴) بی‌مکث دور بعدی: ۱۰ BOC تازه، ۱۰ ارسال موازی — تا پایان پنجرهٔ `windowMs`
 *   بین دورها فقط به‌اندازهٔ سقف نرخ (`rps`) فاصله می‌گذارد تا ۴۲۹ نسازد.
 *
 * پیشوند کامنت (خواستهٔ کاربر): هر اجرا یک `runTag` دارد و هر BOC نشانِ مسیر می‌گیرد:
 *   `k7f3P-…` = BOC استخر، `k7f3S-…` = BOC شلیک سایه. از اکسپلورر می‌شود دید کدام اجرا
 *   و کدام مسیر برنده شده — بدون هیچ ابزار دیگری.
 *
 * تنظیمات (همه با env، بدون دست‌زدن به config):
 *   SNIPER_SHADOW=0               خاموش
 *   SNIPER_SHADOW_COUNT=10        تعداد BOC در هر دور (همه موازی)
 *   SNIPER_SHADOW_WINDOW_MS=2000  طول پنجرهٔ ممتد (۲۰۰۰ | ۱۰۰۰ | ۳۰۰۰ …)
 *   SNIPER_SHADOW_RPS=50          سقف ارسال در ثانیه (پیش‌فرض ۵۰ ⇒ در ۲s حداکثر ۱۰۰)
 *   SNIPER_SHADOW_MAX=400         سقف کل ارسال هر واریز (محافظ)
 *   SNIPER_SHADOW_PROVIDERS=toncenter      یا tonapi یا toncenter,tonapi
 *   SNIPER_SHADOW_KEYS=C01,C02    محدودکردن کلیدهای Toncenter (خالی = همه)
 *   SNIPER_SHADOW_TA_KEYS=T1,T2   محدودکردن کلیدهای TONAPI (خالی = همه)
 *   SNIPER_SHADOW_WAIT_MS=250     حداکثر انتظار برای seqno از حافظه
 *   SNIPER_SHADOW_VERBOSE=1       چاپ یک خط برای هر دور
 */
const axios = require('axios');
const https = require('https');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Shadow {
  /**
   * @param {{net:string, endpoints:object, tcKeys:Array, taKeys:Array, providers:string[],
   *          count:number, windowMs?:number, rps?:number, maxTotal?:number, states:object,
   *          logj:object, traffic:object, getBuilder:Function, source:object,
   *          isFired:Function, onSent:Function, waitMs?:number, verbose?:boolean, tagInfo?:object}} opts
   */
  constructor(opts) {
    this.net = opts.net;
    this.endpoints = opts.endpoints;
    this.tcKeys = (opts.tcKeys || []).filter((k) => k && k.key);
    this.taKeys = (opts.taKeys || []).filter((k) => k && k.key);
    const prov = (opts.providers || ['toncenter'])
      .map((p) => String(p).toLowerCase())
      .map((p) => (p === 'ta' ? 'tonapi' : p === 'tc' ? 'toncenter' : p))
      .filter((p) => p === 'toncenter' || p === 'tonapi');
    //  provider ای که کلید ندارد خودکار حذف می‌شود (نه خطا)
    this.providers = [...new Set(prov)].filter((p) => (p === 'toncenter' ? this.tcKeys.length : this.taKeys.length));
    this.count = Math.max(1, Math.min(100, Number(opts.count) || 10));
    this.windowMs = opts.windowMs === undefined ? 2000 : Math.max(0, Math.min(30000, Number(opts.windowMs) || 0));
    //  سقف نرخ: پیش‌فرض «خودکار از سقف واقعی کلیدها» تا هیچ‌وقت ۴۲۹ نسازیم.
    //  رقیب اصلی همین کلیدها را در مسیر استخر هم استفاده می‌کند؛ پس هرگز بیشتر از
    //  ۸۰٪ ظرفیت کلیدها ارسال نمی‌شود (مگر عدد صریح پایین‌تری بدهی).
    const capOf = (k) => {
      const c = k && (k.cap != null ? k.cap : (k.caps && (k.caps[this.net] != null ? k.caps[this.net] : k.caps.mainnet)));
      return Math.max(1, Number(c) || 1);
    };
    const sel = this.providers.includes('toncenter') ? this.tcKeys : [];
    const selTa = this.providers.includes('tonapi') ? this.taKeys : [];
    this.capacity = +((sel.reduce((a, k) => a + capOf(k), 0)) + (selTa.reduce((a, k) => a + capOf(k), 0))).toFixed(1);
    const autoRps = Math.max(10, Math.round(this.capacity * 0.8));
    const want = Number(opts.rps);
    this.rps = (!want || want <= 0) ? autoRps : Math.min(want, Math.max(10, Math.round(this.capacity)));
    this.rpsAuto = !want || want <= 0;
    this.maxTotal = Math.max(this.count, Math.min(5000, Number(opts.maxTotal) || 400));
    this.states = opts.states;
    this.logj = opts.logj || { write() {} };
    this.traffic = opts.traffic || null;
    this.getBuilder = opts.getBuilder;
    this.source = opts.source;
    this.isFired = opts.isFired || (() => false);
    this.onSent = opts.onSent || (() => {});
    this.waitMs = Math.max(0, Number(opts.waitMs == null ? 250 : opts.waitMs));
    this.verbose = !!opts.verbose;
    this.tagInfo = opts.tagInfo || null;
    this.enabled = this.providers.length > 0;
    this.agent = new https.Agent({ keepAlive: true, maxSockets: Math.max(16, this.count * 3) });
    this._queue = { toncenter: [], tonapi: [] };
    this._cool = new Map();        // keyId -> تا این زمان در چرخش نیست (۴۲۹)
    this._active = new Set();      // key (ولت|نسخه) که همین حالا در حال حمله است
    this.total = 0;                // چند واریز شلیک سایه گرفت
    this.last = null;
    this.stats = { rounds: 0, shots: 0, ok: 0, state: 0, rl: 0, err: 0, firstMs: 0, lastMs: 0, maxRoundMs: 0 };
  }

  describe() {
    if (!this.enabled) return '  شلیک سایه: خاموش (کلیدی برای provider انتخاب‌شده نیست)';
    const keys = this.providers.includes('toncenter') ? this.tcKeys.length : 0;
    const ta = this.providers.includes('tonapi') ? this.taKeys.length : 0;
    const tag = this.tagInfo ? ` | پیشوند سایه: ${this.tagInfo.shadow}…` : '';
    return `  شلیک سایه: هر دور ${this.count} BOC تازه، همه موازی — پنجرهٔ ${this.windowMs}ms، سقف ${this.rps}/s${this.rpsAuto ? ' (خودکار)' : ''} از ظرفیت ${this.capacity}/s`
      + ` | provider=${this.providers.join('+')} | کلیدها: TC=${keys}${ta ? ` TA=${ta}` : ''}${tag}`;
  }

  summary() {
    const s = this.stats;
    return {
      enabled: this.enabled, count: this.count, windowMs: this.windowMs, rps: this.rps, capacity: this.capacity,
      providers: this.providers, total: this.total, rounds: s.rounds, shots: s.shots,
      ok: s.ok, state: s.state, rl: s.rl, err: s.err, last: this.last,
      tag: this.tagInfo ? this.tagInfo.shadow : null,
    };
  }

  // ---------- انتخاب کلید: همهٔ کلیدهای provider، تصادفی و بدون تکرار داخل یک دور ----------
  _refill(ep) {
    const list = ep === 'toncenter' ? this.tcKeys : this.taKeys;
    const now = Date.now();
    const healthy = list.filter((k) => !(this._cool.get(k.id) > now));
    const arr = (healthy.length ? healthy : list).slice();
    for (let i = arr.length - 1; i > 0; i--) {          // Fisher–Yates
      const j = (Math.random() * (i + 1)) | 0;
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    this._queue[ep] = arr;
  }

  _nextKey(ep) {
    if (!this._queue[ep].length) this._refill(ep);
    return this._queue[ep].pop() || null;
  }

  /**
   * seqno همان آدرس — **بدون هیچ انتظار پشت‌سرهم**:
   *   ۰) حافظهٔ زنده (prime استارت + استریم) ⇒ صفر میلی‌ثانیه
   *   ۱) اگر معلوم نبود و وضعیت اکانت از prime معلوم است (nonexist/uninit) ⇒ seqno قطعاً ۰
   *      (این «حدس» نیست: اکانت ناموجود seqno ندارد؛ حقیقتِ زنجیره است)
   *   ۲) وگرنه: انتظارِ prime و خواندن RPC **هم‌زمان** مسابقه می‌دهند — هر کدام اول رسید
   * چرا: در تست W38 اولین ارسال سایه ۲۲۹–۳۴۴ms بعد از تشخیص بود؛ ۲۵۰ms آن، انتظارِ
   * سریالِ prime و بعد RPC بود. حالا بدترین حالت ≈ کندترینِ این دو، نه مجموعشان.
   */
  async _seqno(raw, rpc) {
    try {
      const st = this.states && this.states.get(raw);
      if (st && st.seqno !== null && st.seqno !== undefined) return { seqno: st.seqno, src: 'memory' };
      //  وضعیت معلوم ولی seqno نامعلوم: nonexist/uninit ⇒ seqno=0 (بدون هیچ درخواست)
      if (st && (st.status === 'nonexist' || st.status === 'uninit') && st.primed) {
        return { seqno: 0, src: 'status' };
      }
    } catch (e) { /* حافظه نباید مسیر را بشکند */ }
    const asWin = (p, src) => Promise.resolve(p).then(
      (v) => (v === null || v === undefined) ? new Promise(() => {}) : { seqno: v, src },
      () => new Promise(() => {}),
    );
    const waitP = (this.states && typeof this.states.waitSeqno === 'function')
      ? this.states.waitSeqno(raw, this.waitMs) : Promise.resolve(null);
    const rpcP = (rpc && typeof rpc.seqno === 'function')
      ? Promise.race([rpc.seqno(raw), new Promise((r) => setTimeout(() => r(null), 1200))])
      : Promise.resolve(null);
    const res = await Promise.race([
      asWin(waitP, 'prime'),
      asWin(rpcP, 'rpc'),
      new Promise((r) => setTimeout(() => r(null), 1500)),
    ]);
    if (res && res.seqno !== null && res.seqno !== undefined) return res;
    return { seqno: null, src: 'unknown' };
  }

  /** seqno لحظه‌ای از حافظه (هر دور دوباره خوانده می‌شود؛ WS ممکن است جلو برده باشد) */
  _memSeqno(raw) {
    try {
      const st = this.states && this.states.get(raw);
      if (st && st.seqno !== null && st.seqno !== undefined) return st.seqno;
    } catch (e) { /* */ }
    return null;
  }

  /** یک دور: n BOC تازه (کامنت یکتا با نشان سایه) */
  async _buildBatch(builder, seqno, n) {
    const items = [];
    const jobs = [];
    for (let i = 0; i < n; i++) {
      const { destRaw, comment } = this.source.next('shadow');
      jobs.push(builder.build({ destRaw, comment }, seqno)
        .then((it) => { if (!this.isFired(it.boc)) items.push(it); })
        .catch(() => {}));
    }
    await Promise.all(jobs);
    return items;
  }

  /**
   * شلیک سایهٔ پیوسته برای یک واریز. هرگز throw نمی‌کند؛ هرگز مسیر استخر را منتظر نمی‌گذارد.
   * @param {{walletId:string, version:string, raw:string, tDetect:number, source?:string, rpc?:object}} job
   */
  async attack(job) {
    if (!this.enabled) return null;
    const key = `${job.walletId}|${job.version}`;
    if (this._active.has(key)) return null;          // یک حمله برای هر (ولت×نسخه) در هر لحظه
    this._active.add(key);
    const tStart = Date.now();
    const tot = { rounds: 0, sent: 0, ok: 0, state: 0, rl: 0, err: 0, firstMs: null, maxRoundMs: 0, seqnos: new Set() };
    try {
      const builder = await this.getBuilder(job.walletId, job.version);
      if (!builder) return null;
      const raw = job.raw || builder.address;
      const got = await this._seqno(raw, job.rpc);
      //  seqno نامعلوم ⇒ شلیک با صفرِ حدسی ممنوع (BOC اشتباه = اتلاف بی‌فایده)
      if (got.seqno === null) {
        this.logj.write({ type: 'shadow-skip', net: this.net, walletId: job.walletId, version: job.version, reason: 'seqno-unknown', ts: Date.now() });
        return null;
      }
      const tDetect = job.tDetect || tStart;
      const deadline = tDetect + this.windowMs;
      const roundGapMs = this.count > 0 ? Math.round((1000 * this.count) / this.rps) : 0;
      const pending = [];
      let seqno = got.seqno;
      while (Date.now() < deadline && tot.sent < this.maxTotal) {
        const tRound = Date.now();
        const live = this._memSeqno(raw);
        if (live !== null) seqno = live;              // تازه‌ترین seqno حافظه، هر دور
        const n = Math.min(this.count, this.maxTotal - tot.sent);
        let items = await this._buildBatch(builder, seqno, n);
        if (!items.length) break;
        tot.rounds++;
        tot.seqnos.add(seqno);
        for (let i = 0; i < items.length; i++) {
          const ep = this.providers[(i + tot.rounds) % this.providers.length];
          const k = this._nextKey(ep);
          if (!k) { tot.err++; continue; }
          tot.sent++;
          pending.push(this._send(items[i], seqno, job, tDetect, tot, k, ep));
        }
        const spent = Date.now() - tRound;
        if (spent > tot.maxRoundMs) tot.maxRoundMs = spent;
        if (this.verbose) console.log(`[SHADOW] ${key} دور ${tot.rounds}: ${items.length} ارسال موازی (${spent}ms) seqno=${seqno}`);
        //  فاصلهٔ بین دورها فقط برای رعایت سقف نرخ؛ اگر پنجره تمام شد، دیگر صبر نکن
        const wait = Math.max(0, roundGapMs - spent);
        if (wait > 0 && Date.now() + wait < deadline) await sleep(wait);
        else await new Promise((r) => setImmediate(r));
      }
      await Promise.allSettled(pending);
      const ms = Date.now() - tStart;
      this.stats.rounds += tot.rounds; this.stats.shots += tot.sent;
      this.stats.ok += tot.ok; this.stats.state += tot.state; this.stats.rl += tot.rl; this.stats.err += tot.err;
      if (tot.firstMs !== null) this.stats.firstMs = tot.firstMs;
      this.stats.lastMs = ms;
      if (tot.maxRoundMs > this.stats.maxRoundMs) this.stats.maxRoundMs = tot.maxRoundMs;
      this.total++;
      this.last = {
        at: Date.now(), key, seqno, seqnoSrc: got.src, rounds: tot.rounds, sent: tot.sent,
        ok: tot.ok, state: tot.state, rl: tot.rl, err: tot.err, firstMs: tot.firstMs,
        windowMs: this.windowMs, ms, tag: this.tagInfo ? this.tagInfo.shadow : null,
      };
      console.log(`[SHADOW] ${key} ${tot.rounds} دور × ${this.count} = ${tot.sent} ارسال در ${ms}ms`
        + ` (پنجره ${this.windowMs}ms) | اولین ارسال ${tot.firstMs === null ? '—' : tot.firstMs + 'ms'} از تشخیص`
        + ` | ok ${tot.ok} state ${tot.state} 429 ${tot.rl} err ${tot.err} | seqno ${[...tot.seqnos].join('/')} (${got.src})`
        + `${this.tagInfo ? ' | پیشوند ' + this.tagInfo.shadow : ''}`);
      this.logj.write({
        type: 'shadow-summary', net: this.net, walletId: job.walletId, version: job.version,
        seqno, seqnoSrc: got.src, seqnos: [...tot.seqnos], tDetect, rounds: tot.rounds, sent: tot.sent,
        ok: tot.ok, state: tot.state, rl: tot.rl, err: tot.err, firstMs: tot.firstMs,
        windowMs: this.windowMs, count: this.count, rps: this.rps, providers: this.providers,
        totalMs: ms, source: job.source, tag: this.tagInfo ? this.tagInfo.shadow : null, ts: Date.now(),
      });
      return this.last;
    } catch (e) {
      this.logj.write({ type: 'shadow-error', net: this.net, walletId: job.walletId, version: job.version, err: String((e && e.message) || e).slice(0, 160), ts: Date.now() });
      return null;
    } finally {
      this._active.delete(key);
    }
  }

  /** یک دور تنها (برای تست/ابزار) — همان مسیر حمله با پنجرهٔ صفر */
  async fire(job) {
    if (!this.enabled) return null;
    const builder = await this.getBuilder(job.walletId, job.version);
    if (!builder) return null;
    const raw = job.raw || builder.address;
    const got = await this._seqno(raw, job.rpc);
    if (got.seqno === null) return null;
    const tDetect = job.tDetect || Date.now();
    const tot = { rounds: 1, sent: 0, ok: 0, state: 0, rl: 0, err: 0, firstMs: null, maxRoundMs: 0, seqnos: new Set([got.seqno]) };
    const items = await this._buildBatch(builder, got.seqno, this.count);
    const pending = items.map((it, i) => {
      const ep = this.providers[i % this.providers.length];
      const k = this._nextKey(ep);
      if (!k) return null;
      tot.sent++;
      return this._send(it, got.seqno, job, tDetect, tot, k, ep);
    }).filter(Boolean);
    await Promise.allSettled(pending);
    this.stats.shots += tot.sent; this.stats.ok += tot.ok; this.stats.state += tot.state;
    this.stats.rl += tot.rl; this.stats.err += tot.err;
    this.total++;
    const ms = Date.now() - tDetect;
    this.last = { at: Date.now(), key: `${job.walletId}|${job.version}`, seqno: got.seqno, seqnoSrc: got.src, rounds: 1, sent: tot.sent, ok: tot.ok, state: tot.state, rl: tot.rl, err: tot.err, firstMs: tot.firstMs, ms };
    this.logj.write({
      type: 'shadow-summary', net: this.net, walletId: job.walletId, version: job.version,
      seqno: got.seqno, seqnoSrc: got.src, seqnos: [got.seqno], tDetect, rounds: 1, sent: tot.sent,
      ok: tot.ok, state: tot.state, rl: tot.rl, err: tot.err, firstMs: tot.firstMs,
      windowMs: 0, count: this.count, rps: this.rps, providers: this.providers,
      totalMs: ms, source: job.source, mode: 'single-batch', tag: this.tagInfo ? this.tagInfo.shadow : null, ts: Date.now(),
    });
    return this.last;
  }

  _send(item, seqno, job, tDetect, tot, k, ep) {
    const t0 = Date.now();
    const isTA = ep === 'tonapi';
    const url = isTA ? this.endpoints.tonapiSend : this.endpoints.toncenterRPC;
    const body = isTA
      ? { boc: item.boc }
      : { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc: item.boc } };
    const headers = isTA
      ? { authorization: 'Bearer ' + k.key, 'content-type': 'application/json' }
      : { 'X-API-Key': k.key, 'content-type': 'application/json' };
    const tr = this.traffic;
    const tRec = tr && tr.on ? { src: 'shadow', ep: isTA ? 'TA' : 'TC', m: 'sendBoc', p: url, t0 } : null;
    try { this.onSent(item.boc); } catch (e) { /* اکوی خودمان */ }
    return axios.post(url, body, { headers, httpsAgent: this.agent, timeout: 8000, validateStatus: () => true })
      .then((r) => {
        const msFromDetect = Date.now() - tDetect;
        const kind = (r.status >= 200 && r.status < 300) ? 'ok'
          : (r.status === 429 || r.status === 403) ? 'rl'
          : (r.status === 406 || r.status === 500) ? 'state' : 'err';
        tot[kind]++;
        const errBody = kind === 'ok' ? null : (() => {
          try { return JSON.stringify(r.data || '').slice(0, 200); } catch (e) { return null; }
        })();
        if (kind === 'rl') this._cool.set(k.id, Date.now() + 8000);
        if (tot.firstMs === null) tot.firstMs = msFromDetect;
        if (tRec) { tRec.st = r.status; tRec.ms = Date.now() - tRec.t0; if (errBody) tRec.e = errBody; tr.record(tRec); }
        this.logj.write({
          type: 'shadow-fire', net: this.net, walletId: job.walletId, version: job.version, ep,
          key: k.id, hash: item.hash, comment: item.comment, dest: item.dest, seqno,
          status: r.status, kind, msFromDetect, ms: Date.now() - t0, ts: Date.now(),
          ...(errBody ? { err: errBody } : {}),
        });
      })
      .catch((e) => {
        tot.err++;
        if (tot.firstMs === null) tot.firstMs = Date.now() - tDetect;
        if (tRec) { tRec.ms = Date.now() - tRec.t0; tRec.e = String((e && e.code) || (e && e.message) || e).slice(0, 60); tr.record(tRec); }
        this.logj.write({
          type: 'shadow-fire', net: this.net, walletId: job.walletId, version: job.version, ep,
          key: k.id, hash: item.hash, seqno, status: 0, kind: 'err',
          err: String((e && e.code) || (e && e.message) || e).slice(0, 120), msFromDetect: Date.now() - tDetect, ts: Date.now(),
        });
      });
  }

  shutdown() { try { this.agent.destroy(); } catch (e) { /* بی‌اثر */ } }
}

module.exports = { Shadow };
