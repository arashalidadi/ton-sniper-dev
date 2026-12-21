/**
 * lib/shadow.js — «شلیک سایه»: در همان لحظهٔ شنیدن واریز، دسته را از نو بساز و موازی شلیک کن
 *
 * چرا این مسیر لازم است؟
 *   مسیر اصلی (استخر BOC) درست است و باید بماند: BOCها از پیش ساخته شده‌اند و لحظهٔ تشخیص
 *   فقط pop + POST است. ولی یک ریسک ذاتی دارد: BOCها با seqno ای ساخته شده‌اند که
 *   **قبل از** واریز خوانده شده. اگر دقیقاً قبل از واریز یک پیام از همین ولت پذیرفته شده
 *   باشد (رقبای دیگر، ری‌استارت قبلی، تراکنش خروجی) seqno جلو رفته و تمام استخر «state»
 *   می‌خورد تا بازسازی برسد — همان «چند تراکنش پشت‌هم» که کد قدیمی هم در آن ناکارآمد بود.
 *
 *   پس به‌موازات همان استخر، یک «شلیک سایه» هم انجام می‌شود:
 *     ۱) seqno همان آدرس از **حافظهٔ زنده** گرفته می‌شود (prime استارت + استریم؛ صفر درخواست)
 *     ۲) همان لحظه `count` تا BOC تازه ساخته می‌شود (پیش‌فرض ۱۰)
 *     ۳) همه **موازی** شلیک می‌شوند — با کلیدهای کم‌مصرفِ تعیین‌شده
 *   هیچ‌کدام از این‌ها مسیر اصلی را کند نمی‌کند (کار در microtask جدا؛ استخر اول می‌رود).
 *
 * تنظیمات (همه با env، بدون نیاز به تغییر config):
 *   SNIPER_SHADOW=0            خاموش کردن کامل
 *   SNIPER_SHADOW_COUNT=10     تعداد ارسال موازی در لحظهٔ تشخیص
 *   SNIPER_SHADOW_PROVIDERS=toncenter            یا tonapi یا toncenter,tonapi
 *   SNIPER_SHADOW_KEYS=C09,C10                   شناسهٔ کلیدها (پیش‌فرض: همهٔ کلیدهای Toncenter)
 *   SNIPER_SHADOW_TA_KEYS=T4                     اگر provider شامل tonapi است
 *   SNIPER_SHADOW_WAIT_MS=250                    حداکثر انتظار برای معلوم‌شدن seqno از حافظه
 */
const axios = require('axios');
const https = require('https');

class Shadow {
  /**
   * @param {{net:string, endpoints:object, tcKeys:Array, taKeys:Array, providers:string[],
   *          count:number, states:object, logj:object, traffic:object,
   *          getBuilder:Function, source:object, isFired:Function, onSent:Function,
   *          waitMs?:number}} opts
   */
  constructor(opts) {
    this.net = opts.net;
    this.endpoints = opts.endpoints;
    this.tcKeys = (opts.tcKeys || []).filter((k) => k && k.key);
    this.taKeys = (opts.taKeys || []).filter((k) => k && k.key);
    const prov = (opts.providers || ['toncenter']).map((p) => String(p).toLowerCase()).filter((p) => p === 'toncenter' || p === 'tonapi' || p === 'ta' || p === 'tc')
      .map((p) => (p === 'ta' ? 'tonapi' : p === 'tc' ? 'toncenter' : p));
    this.providers = prov.length ? [...new Set(prov)] : ['toncenter'];
    //  اگر provider درخواست‌شده کلید ندارد، خودکار حذف می‌شود (نه خطا)
    this.providers = this.providers.filter((p) => (p === 'toncenter' ? this.tcKeys.length : this.taKeys.length));
    this.count = Math.max(1, Math.min(100, Number(opts.count) || 10));
    this.states = opts.states;
    this.logj = opts.logj || { write() {} };
    this.traffic = opts.traffic || null;
    this.getBuilder = opts.getBuilder;
    this.source = opts.source;
    this.isFired = opts.isFired || (() => false);
    this.onSent = opts.onSent || (() => {});
    this.waitMs = Math.max(0, Number(opts.waitMs == null ? 250 : opts.waitMs));
    this.enabled = this.providers.length > 0;
    this.agent = new https.Agent({ keepAlive: true, maxSockets: Math.max(8, this.count * 2) });
    this._idx = { toncenter: 0, tonapi: 0 };
    this.total = 0;
    this.last = null;
    this.stats = { shots: 0, ok: 0, state: 0, rl: 0, err: 0, buildMs: 0, firstMs: 0, lastMs: 0 };
  }

  describe() {
    if (!this.enabled) return '  شلیک سایه: خاموش (کلیدی برای provider انتخاب‌شده نیست)';
    return `  شلیک سایه: ${this.count} ارسال موازی در لحظهٔ تشخیص — provider=${this.providers.join('+')}`
      + ` | کلیدها: TC=${this.tcKeys.length}${this.taKeys.length ? ` TA=${this.taKeys.length}` : ''}`;
  }

  summary() {
    const s = this.stats;
    return { enabled: this.enabled, count: this.count, providers: this.providers, total: this.total, shots: s.shots, ok: s.ok, state: s.state, rl: s.rl, err: s.err, last: this.last };
  }

  _key(ep) {
    const list = ep === 'toncenter' ? this.tcKeys : this.taKeys;
    if (!list.length) return null;
    //  چرخش نوبتی: هر شلیک کلید خودش را می‌گیرد (پخش بار، بدون انتظار)
    const i = (this._idx[ep]++) % list.length;
    return list[i];
  }

  /** seqno همان آدرس — اول حافظهٔ زنده، بعد (فقط اگر معلوم نبود) یک خواندن RPC کوتاه */
  async _seqno(raw, rpc) {
    try {
      const st = this.states && this.states.get(raw);
      if (st && st.seqno !== null && st.seqno !== undefined) return { seqno: st.seqno, src: 'memory' };
      const waited = this.states && typeof this.states.waitSeqno === 'function'
        ? await this.states.waitSeqno(raw, this.waitMs) : null;
      if (waited !== null && waited !== undefined) return { seqno: waited, src: 'prime' };
    } catch (e) { /* حافظه نباید مسیر را بشکند */ }
    if (rpc && typeof rpc.seqno === 'function') {
      try {
        const seqno = await Promise.race([rpc.seqno(raw), new Promise((r) => setTimeout(() => r(null), 900))]);
        if (seqno !== null) return { seqno, src: 'rpc' };
      } catch (e) { /* نامعلوم */ }
    }
    return { seqno: null, src: 'unknown' };
  }

  /**
   * شلیک سایهٔ یک واریز. هرگز throw نمی‌کند؛ هرگز مسیر اصلی را منتظر نمی‌گذارد.
   * @param {{walletId:string, version:string, raw:string, tDetect:number, source?:string, rpc?:object}} job
   */
  async fire(job) {
    if (!this.enabled) return null;
    const t0 = Date.now();
    const key = `${job.walletId}|${job.version}`;
    this.total++;
    try {
      const builder = await this.getBuilder(job.walletId, job.version);
      if (!builder) return null;
      const raw = job.raw || builder.address;
      const got = await this._seqno(raw, job.rpc);
      //  seqno نامعلوم ⇒ شلیک با صفر ممنوع (BOC اشتباه = اتلاف کلیدی که هیچ‌وقت پذیرفته نمی‌شود)
      if (got.seqno === null) {
        this.logj.write({ type: 'shadow-skip', net: this.net, walletId: job.walletId, version: job.version, reason: 'seqno-unknown', ts: Date.now() });
        return null;
      }
      const tSeq = Date.now();
      const items = [];
      const builds = [];
      for (let i = 0; i < this.count; i++) {
        const { destRaw, comment } = this.source.next();
        builds.push(
          builder.build({ destRaw, comment }, got.seqno)
            .then((it) => { if (!this.isFired(it.boc)) items.push(it); })
            .catch(() => {})
        );
      }
      await Promise.all(builds);
      const tBuilt = Date.now();
      this.stats.buildMs = tBuilt - t0;
      if (!items.length) return null;
      const out = { ok: 0, state: 0, rl: 0, err: 0, firstMs: null, sent: 0 };
      await Promise.all(items.map((it) => this._send(it, got.seqno, job, t0, out)));
      const ms = Date.now() - t0;
      this.stats.shots += out.sent;
      this.stats.ok += out.ok; this.stats.state += out.state; this.stats.rl += out.rl; this.stats.err += out.err;
      if (out.firstMs !== null) this.stats.firstMs = out.firstMs;
      this.stats.lastMs = ms;
      this.last = { at: Date.now(), key, seqno: got.seqno, seqnoSrc: got.src, sent: out.sent, ok: out.ok, state: out.state, rl: out.rl, err: out.err, firstMs: out.firstMs, ms };
      console.log(`[SHADOW] ${key} ${out.sent} شلیک موازی — seqno ${got.seqno} (${got.src}) | اولین ارسال ${out.firstMs === null ? '—' : out.firstMs + 'ms'} از تشخیص | ok ${out.ok} state ${out.state} 429 ${out.rl} err ${out.err} | کل ${ms}ms`);
      this.logj.write({ type: 'shadow-summary', net: this.net, walletId: job.walletId, version: job.version, seqno: got.seqno, seqnoSrc: got.src, tDetect: job.tDetect, seqnoMs: tSeq - t0, buildMs: tBuilt - tSeq, firstMs: out.firstMs, totalMs: ms, sent: out.sent, ok: out.ok, state: out.state, rl: out.rl, err: out.err, source: job.source, ts: Date.now() });
      return this.last;
    } catch (e) {
      this.logj.write({ type: 'shadow-error', net: this.net, walletId: job.walletId, version: job.version, err: String((e && e.message) || e).slice(0, 160), ts: Date.now() });
      return null;
    }
  }

  _send(item, seqno, job, tDetect, out) {
    const ep = this.providers[out.sent % this.providers.length];
    const k = this._key(ep);
    if (!k) { out.err++; return Promise.resolve(); }
    out.sent++;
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
        out[kind]++;
        if (out.firstMs === null) out.firstMs = msFromDetect;
        if (tRec) { tRec.st = r.status; tRec.ms = Date.now() - tRec.t0; tr.record(tRec); }
        this.logj.write({
          type: 'shadow-fire', net: this.net, walletId: job.walletId, version: job.version, ep,
          key: k.id, hash: item.hash, comment: item.comment, dest: item.dest, seqno,
          status: r.status, kind, msFromDetect, ms: Date.now() - t0, ts: Date.now(),
        });
      })
      .catch((e) => {
        out.err++;
        if (out.firstMs === null) out.firstMs = Date.now() - tDetect;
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
