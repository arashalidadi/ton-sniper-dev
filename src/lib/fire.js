/**
 * lib/fire.js — شلیک انفجاری: «ضرب‌آهنگ فرماندار + درین ۱ms جبرانی»
 *
 * قواعد (اثبات‌شده با لاگ):
 *  • شلیک با ضرب‌آهنگ یکنواخت پیش می‌رود؛ هر ۱ms درین هرچه وقتش رسیده فوراً می‌فرستد؛
 *    اگر حلقهٔ رویداد عقب افتاد، تیک بعدی جبران می‌کند ⇒ تعداد نهایی دقیق.
 *  • توکن هر شلیک از فرماندار گرفته می‌شود ⇒ با چند انفجار هم‌زمان، سقف کلیدها
 *    عادلانه تقسیم می‌شود و هیچ 429ی در کار نیست.
 *  • باگ Toncenter (اصلاح واقعی 2026-12-04 با تست مستقیم): قالب jsonRPC — params باید
 *    «شیء» باشد: params:{boc:...}. نسخهٔ قبل به‌اشتباه آرایه params:[boc] را «درست» می‌دانست
 *    و پاسخ 422 «params must contain an object» می‌گرفت؛ یعنی همهٔ شلیک‌های TC از دست می‌رفت.
 *  • 429/403 ⇒ کلید تا cooldown کنار می‌رود (فرماندار)؛ هیچ شلیکی به کلید بنچ‌شده نمی‌رود.
 *  • abortAllState: اگر N شلیک اول همه «وضعیت‌ردشده» بود (seqno کهنه) → انفجار زود بسته
 *    می‌شود تا بودجهٔ کلیدها هدر نرود؛ استخر تازه و مسیر refire کار ادامه را می‌دهد.
 * مسیر داغ فقط: pop استخر → take توکن → axios fire-and-forget. هیچ انتظاری نیست.
 */
const axios = require('axios');
const http = require('http');
const https = require('https');


/** exitcode را از بدنهٔ 406/500 بیرون می‌کشد — برای تشخیص دقیق (33=seqno، 34=subwallet، 35=امضا/انقضا، -13=موجودی) */
function exitCodeOf(body) {
  const m = /exit[_ ]?code\s*[=:]\s*(-?\d+)/i.exec(String(body || ''));
  return m ? Number(m[1]) : null;
}

class Burster {
  constructor(opts) {
    this.net = opts.net;
    this.endpoints = opts.endpoints;
    this.governor = opts.governor;          // Governor
    this.burstMs = opts.burstMs;
    this.echoGuardMs = opts.echoGuardMs;
    this.abortAllState = opts.abortAllState || { enabled: false, afterN: 30 };
    //  فرانت‌لود: به‌جای پخش سهم هر ثانیه روی ۱۰۰۰ms (که اولین ۱۰۰ پیام را به ~۱٫۴ ثانیه
    //  می‌کشید)، بخشی از سهمِ همان ثانیه بی‌درنگ و بقیه در یک پنجرهٔ کوتاه ارسال می‌شود.
    //  فرماندار همچنان سقف «در ثانیه» ی کلیدها را رعایت می‌کند ⇒ ۴۲۹ نمی‌شود؛ فقط
    //  توزیع زمانی عوض می‌شود. frac=1 ⇒ همه در همان چند میلی‌ثانیه.
    this.frontloadFrac = opts.frontloadFrac === undefined ? 0.5 : Math.max(0, Math.min(1, Number(opts.frontloadFrac)));
    this.spreadMs = Math.max(0, Number(opts.spreadMs === undefined ? 120 : opts.spreadMs));
    //  پیش‌گرم سوکت: با GET سبک روی TONAPI (‎/v2/status‎) انجام می‌شود، نه POST بدنهٔ خالی
    //  روی مسیر ارسال. قبلاً POST {} به /blockchain/message می‌رفت و TONAPI با خطای
    //  «boc» پاسخ می‌داد — همان خطایی که کاربر در حالت عادی می‌دید (بی‌ضرر ولی costful).
    this.traffic = opts.traffic || null;      // پنجرهٔ زنده (اختیاری، خاموش = هزینهٔ صفر)
    this.warmTaPath = opts.warmTaPath === undefined ? '/v2/status' : String(opts.warmTaPath);
    this.warmTc = !!opts.warmTc;            // پیش‌گرم Toncenter لازم نیست (مسیر داغ TA است)
    this.getPool = opts.getPool;            // (walletId, version) => BocPool
    //  هنگام «ok»: seqno همان آدرس در حافظهٔ زنده یک واحد جلو می‌رود (بدون هیچ درخواست).
    //  باگ واقعی ۲۰۲۶-۱۲: این کار انجام نمی‌شد؛ حافظه seqno کهنه می‌ماند، استخر با seqno
    //  قدیمی بازسازی می‌شد و همهٔ شلیک‌های بعدی «state» می‌خوردند.
    this.onOk = opts.onOk || null;
    //  sendMode & 32 (destroyIfZero) ⇒ پیامِ موفق، حساب را نابود می‌کند و seqno دوباره صفر
    //  می‌شود. اگر این را ندانیم، seqno حافظه یک واحد جلو می‌ماند و پیام بعدی برای حسابِ
    //  ناموجود بدون stateInit ساخته می‌شود ⇒ «Failed to unpack account state» (باگ ۲۰۲۶-۱۲).
    this.destroyMode = ((Number(opts.sendMode) || 0) & 32) !== 0;
    this.logj = opts.logj;
    this.onBurstEnd = opts.onBurstEnd || (() => {});
    //  ── سوکت‌ها: اندازه‌گیری محلی نشان داد که اگر استخر سوکت سرد باشد و ۱۰۰ درخواست
    //  هم‌زمان بروند، Node مجبور می‌شود ~۱۰۰ handshake TLS بسازد؛ همان حلقهٔ رویدادی که
    //  باید پیام اول را بفرستد مشغول می‌شود و «اولین پیام» تا ۱۰۰ms عقب می‌افتد.
    //  پس: سقف سوکت محدود (تا صف روی سوکت‌های گرم بنشیند، نه handshake تازه) + پیش‌گرم
    //  دوره‌ای، تا هیچ‌وقت سوکس سرد نداشته باشیم.
    const maxSockets = Math.max(4, Number(opts.maxSockets) || 32);
    const agentOpts = {
      keepAlive: true,
      maxSockets,
      maxFreeSockets: maxSockets,
      keepAliveMsecs: 20000,
      scheduling: 'lifo',
      timeout: 30000,
    };
    this.agents = { TA: new https.Agent(agentOpts), TC: new https.Agent(agentOpts) };
    //  برای تست/bench محلی که endpointها http هستند (در پروداکشن همیشه https است)
    this.httpAgents = { TA: new http.Agent(agentOpts), TC: new http.Agent(agentOpts) };
    this.maxSockets = maxSockets;
    this.warmStats = { rounds: 0, opened: 0, lastAt: 0 };
    this.active = new Map();      // walletId|version -> state
    this.lastBurstAt = new Map();
    this.fired = new Map();       // boc -> ts (اکو خودمان)
    this.secStats = new Map();
    this.totalMiss = 0;
    this.events = 0;
  }

  // ---------- پیش‌گرم سوکت‌ها (بدون هیچ درخواست سنگین) ----------
  /**
   * n سوکتِ keep-alive به هر endpoint باز می‌کند. هدف فقط «باز بودن اتصال TLS» است؛
   * پاسخ مهم نیست (HEAD به ریشهٔ همان host:port). یک‌بار در استارت و بعد هر ~۲۰ ثانیه،
   * تا provider اتصال بی‌استفاده را نبندد.
   */
  async warmup(n = 0) {
    const want = n || Math.min(8, Math.floor(this.maxSockets / 4));
    const jobs = [];
    for (let i = 0; i < want; i++) {
      jobs.push(this._warmOne('TA'));
      if (this.warmTc) jobs.push(this._warmOne('TC'));
    }
    const done = await Promise.all(jobs);
    this.warmStats.rounds++;
    this.warmStats.lastAt = Date.now();
    this.warmStats.opened = done.filter(Boolean).length;
    return this.warmStats.opened;
  }

  _warmOne(ep) {
    return new Promise((resolve) => {
      let url;
      try { url = new URL(ep === 'TA' ? this.endpoints.tonapiSend : this.endpoints.toncenterRPC); } catch (e) { return resolve(false); }
      const isHttp = url.protocol === 'http:';
      const lib = isHttp ? require('http') : require('https');
      //  نکتهٔ اندازه‌گیری‌شده: HEAD سوکت را در freeSockets نگه نمی‌دارد (انتهای پاسخ
      //  سوکت را آزاد نمی‌کند)، ولی POST همان مسیرِ واقعیِ شلیک، سوکت را گرم و قابل‌استفاده
      //  نگه می‌دارد. بدنه عمداً خالی است؛ پاسخ مهم نیست، «باز ماندن اتصال TLS» مهم است.
      const useGet = ep === 'TA' && !!this.warmTaPath;
      const body = useGet ? null : '{}';
      const headers = useGet ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) };
      const go = (getMode) => new Promise((done) => {
        const g = getMode && !!this.warmTaPath;
        const b2 = g ? null : '{}';
        const req = lib.request({
          hostname: url.hostname, port: url.port || (isHttp ? 80 : 443),
          path: g ? this.warmTaPath : (url.pathname || '/'),
          method: g ? 'GET' : 'POST',
          agent: isHttp ? this.httpAgents[ep] : this.agents[ep], timeout: 8000,
          headers: g ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(b2) },
        }, (res) => { res.resume(); res.on('end', () => done(res.statusCode)); });
        req.on('error', () => done(0));
        req.on('timeout', () => { try { req.destroy(); } catch (e) {} done(0); });
        req.end(b2 || undefined);
      });
      (async () => {
        //  ۱) مسیر سبک و بی‌خطا (GET /v2/status). ۲) اگر آن مسیر نبود (۴۰۴/۴۰۵)، همان
        //  POST بدنهٔ خالی قبلی — تا در هر حال سوکت گرم شود (خطا فقط در لاگ provider می‌ماند).
        const code = await go(true);
        if (code >= 200 && code < 300) return resolve(true);
        const code2 = await go(false);
        return resolve(code2 >= 200 && code2 < 300);
      })();
      return;
    });
  }

  // ---------- اکوی خود ----------
  isFired(boc) { return this.fired.has(boc); }
  registerFired(boc) {
    this.fired.set(boc, Date.now());
    if (this.fired.size > 40000) {
      const cutoff = Date.now() - 90000;
      for (const [b, t] of this.fired) { if (t < cutoff) this.fired.delete(b); else break; }
    }
  }
  burstRecently(key) {
    const t = this.lastBurstAt.get(key) || 0;
    return (Date.now() - t) < this.echoGuardMs;
  }
  isBursting(key) { return this.active.has(key); }

  // ---------- شروع انفجار ----------
  burst(walletId, version, meta) {
    const key = walletId + '|' + version;
    if (this.active.has(key)) return false;
    const t0 = Date.now();
    const state = {
      key, walletId, version, meta, t0,
      TA: { slot: t0, fired: 0, ok: 0, rl: 0, err: 0, state: 0, miss: 0, perKey: new Map() },
      TC: { slot: t0, fired: 0, ok: 0, rl: 0, err: 0, state: 0, miss: 0, perKey: new Map() },
      aborted: false,
      plannedApprox: { TA: this.governor.share('TA') * Math.ceil(this.burstMs / 1000), TC: this.governor.share('TC') * Math.ceil(this.burstMs / 1000) },
      drain: null, endTimer: null,
    };
    this.governor.join(key);
    state.drain = setInterval(() => this._drain(state), 1);
    state.endTimer = setTimeout(() => this._endBurst(state), this.burstMs);
    this.active.set(key, state);
    this.lastBurstAt.set(key, t0);
    this.logj.write({ type: 'burst-start', net: this.net, walletId, version, key, started: t0, planned: state.plannedApprox, meta, ts: t0 });
    //  هم‌زمان با شلیکِ اولین BOCهای آماده، seqno را تازه می‌کنیم: اگر بین ساخت استخر
    //  و این لحظه یک پیام از همین ولت پذیرفته شده باشد (رقیب/کد قدیمی/واریز قبلی)،
    //  استخر با seqno تازه در ~۱۵۰ms بازسازی می‌شود و بقیهٔ پنجرهٔ انفجار تلف نمی‌شود.
    const pool0 = this.getPool(walletId, version);
    if (pool0 && typeof pool0.refreshIfChanged === 'function') pool0.refreshIfChanged('burst-start');
    console.log(`[FIRE] ${key} شلیک! سهم: TA=${state.plannedApprox.TA} TC=${state.plannedApprox.TC} طی ${this.burstMs}ms (${meta && meta.source})`);
    return true;
  }

  // ---------- درین: قلب دقت ----------
  _drain(state) {
    const now = Date.now();
    this._drainEp(state, 'TA', now);
    this._drainEp(state, 'TC', now);
  }
  _drainEp(state, ep, now) {
    const st = state[ep];
    const tEnd = state.t0 + this.burstMs;
    //  سهم این ثانیه از فرماندار؛ frac آن بی‌درنگ می‌رود و بقیه در spreadMs پخش می‌شود.
    const share = Math.max(1, this.governor.share(ep));
    const fast = Math.min(share, Math.round(share * this.frontloadFrac));
    const rest = Math.max(0, share - fast);
    const gap = rest > 0 ? Math.max(1, Math.round(this.spreadMs / rest)) : 0;
    const sec = Math.floor(now / 1000);
    if (st.sec !== sec) {
      st.sec = sec;
      st.inSec = 0;
      if (st.slot < now) st.slot = now;          // عقب‌افتادگیِ ثانیهٔ قبل را جبران نکن
    }
    let guard = 0;
    while (st.slot <= now && st.slot < tEnd && guard++ < 600) {
      if (state.aborted) return;
      //  سهم این ثانیه هرگز از خودش بیشتر نمی‌شود — حتی اگر حلقه از مرز ثانیه رد شود
      //  (قبلاً در مرز ثانیه، دو سهم پشت سر هم در یک تیک خرج می‌شد: ۲× سقف کلید).
      if (st.inSec >= share) break;
      const token = this.governor.take(ep, state.key);
      if (!token) { st.slot += 4; continue; }    // سهم/سقف این ثانیه پر است
      this._fire(state, ep, token, st.slot);
      st.inSec = (st.inSec || 0) + 1;
      st.slot += st.inSec <= fast ? 0 : gap;     // ۰ = همان تیک، پشت سر هم
    }
  }

  /**
   * ارسال خامِ BOC روی همان agent (بدون axios).
   * اندازه‌گیری: در مسیر داغ، لایهٔ axios بین `_fire` و `https.request` ~۴ms هزینه
   * داشت (Promise/interceptor). این تابع مستقیم می‌نویسد ⇒ ~۰٫۱ms.
   * خروجی: Promise<{status, err}> — هرگز reject نمی‌شود (مسیر داغ نباید استثنا بدهد).
   */
  _post(ep, urlStr, bodyStr, headers) {
    //  پنجرهٔ زنده: در حالت خاموش این دو خط هزینه‌ای ندارند (یک if + null)
    const tr = this.traffic;
    const tRec = tr && tr.on ? { ep, m: 'POST', p: urlStr, b: Buffer.byteLength(bodyStr), t0: Date.now() } : null;
    return new Promise((resolve) => {
      let url;
      try { url = new URL(urlStr); } catch (e) { return resolve({ status: 0, err: 'bad-url' }); }
      const isHttp = url.protocol === 'http:';
      const lib = isHttp ? http : https;
      const req = lib.request({
        hostname: url.hostname,
        port: url.port || (isHttp ? 80 : 443),
        path: url.pathname + (url.search || ''),
        method: 'POST',
        agent: isHttp ? this.httpAgents[ep] : this.agents[ep],
        headers: { ...headers, 'content-length': Buffer.byteLength(bodyStr) },
        timeout: 8000,
      }, (res) => {
        //  پنجرهٔ زنده: متنِ خطای provider (حداکثر ۲۰۰ کاراکتر) هم نگه داشته می‌شود —
        //  بدون آن «۴۰۶» و «۵۰۰» از هم قابل تفکیک نبودند و علت رد شدن پیام معلوم نمی‌شد.
        //  در حالت خاموش (tRec=null) فقط res.resume() ⇒ هزینهٔ صفر.
        let eb = '';
        //  بدنهٔ خطا همیشه خوانده می‌شود (فقط status >= 300، حداکثر ۶۰۰ کاراکتر).
        //  چرا ۶۰۰ و نه ۲۰۰: بدنهٔ واقعی provider این شکل است
        //    «... rejected by transaction <64hex>:\nexitcode=33, steps=0, gas_used=0»
        //  و با برش ۲۰۰ کاراکتری، خودِ exitcode بیرون می‌افتاد (اندازه‌گیری روی کپچر مین‌نت).
        if (res.statusCode >= 300) {
          res.setEncoding('utf8');
          res.on('data', (c) => { if (eb.length < 600) eb += c; });
        } else {
          res.resume();
        }
        res.on('end', () => {
          if (tRec) {
            tRec.st = res.statusCode; tRec.ms = Date.now() - tRec.t0;
            if (eb) tRec.e = eb.slice(0, 200).replace(/\s+/g, ' ');
            tr.record(tRec);
          }
          resolve({ status: res.statusCode, errBody: eb ? eb.slice(0, 600) : null });
        });
      });
      req.on('error', (e) => {
        if (tRec) { tRec.ms = Date.now() - tRec.t0; tRec.e = String(e.code || e.message || e); tr.record(tRec); }
        resolve({ status: 0, err: String(e.code || e.message || e) });
      });
      req.on('timeout', () => {
        if (tRec) { tRec.ms = Date.now() - tRec.t0; tRec.e = 'timeout'; tr.record(tRec); }
        try { req.destroy(); } catch (e) {} resolve({ status: 0, err: 'timeout' });
      });
      req.end(bodyStr);
    });
  }

  // ---------- یک شلیک ----------
  _fire(state, ep, token, plannedT) {
    const st = state[ep];
    const pool = this.getPool(state.walletId, state.version);
    const item = pool && pool.pop();
    st.fired++;
    this.events++;
    st.perKey.set(token.keyId, (st.perKey.get(token.keyId) || 0) + 1);
    if (!item) {
      st.miss++; this.totalMiss++;
      if (this.totalMiss % 50 === 1) console.log(`[FIRE] استخر ${state.walletId}/${state.version} خالی است — پمپ در حال پرکردن (#${this.totalMiss})`);
      return;
    }
    this.registerFired(item.boc);
    const t0 = Date.now();
    const isTA = ep === 'TA';
    const url = isTA ? this.endpoints.tonapiSend : this.endpoints.toncenterRPC;
    const body = isTA
      ? { boc: item.boc }
      // قالب درست jsonRPC: params «شیء» است — آرایه [boc] پاسخ 422 می‌دهد (تست واقعی 2026-12-04)
      : { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc: item.boc } };
    const headers = isTA
      ? { authorization: 'Bearer ' + token.key, 'content-type': 'application/json' }
      : { 'X-API-Key': token.key, 'content-type': 'application/json' };
    this._post(ep, url, JSON.stringify(body), headers)
      .then((r) => {
        const ms = Date.now() - t0;
        const kind = (r.status >= 200 && r.status < 300) ? 'ok'
          : (r.status === 429 || r.status === 403) ? 'rl'
          : (r.status === 406 || r.status === 500) ? 'state' : 'err';
        if (kind === 'ok') {
          st.ok++;
          try { if (this.onOk) this.onOk(state.walletId, state.version, item); } catch (e) {}
          this._requestSeqnoRefresh(state, 'ok');
        }
        else if (kind === 'rl') { st.rl++; this.governor.bench(ep, token.keyId); this._stat(ep, 'rl'); this._logFire(state, ep, token.keyId, item, r.status, 'rl', ms, plannedT, t0, r.errBody); return; }
        else if (kind === 'state') {
          st.state++;
          //  چه کدی زنجیره برگرداند؟ (33=seqno کهنه، 34=subwallet، 35=امضا/انقضا، -13=موجودی)
          const ec = exitCodeOf(r.errBody);
          if (ec !== null) {
            st.ec = st.ec || new Map();
            st.ec.set(ec, (st.ec.get(ec) || 0) + 1);
            state.lastExit = ec;
          }
          //  زنجیره پیام را رد کرد ⇒ حافظهٔ seqno را باور نکن؛ از زنجیره بخوان و بازسازی کن
          const p2 = this.getPool(state.walletId, state.version);
          if (p2 && typeof p2.refreshIfChanged === 'function') p2.refreshIfChanged('fire-state', { force: true });
          this._requestSeqnoRefresh(state, 'state');
        }
        else st.err++;
        this._stat(ep, kind);
        this._logFire(state, ep, token.keyId, item, r.status, kind, ms, plannedT, t0, r.errBody);
        this._maybeAbort(state);
      })
      .catch((er) => {
        const status = er.response ? er.response.status : 0;
        if (status === 429 || status === 403) this.governor.bench(ep, token.keyId);
        st.err++;
        this._stat(ep, 'err');
        this._logFire(state, ep, token.keyId, item, status, 'err', Date.now() - t0, plannedT, t0, String(er.message || er).slice(0, 120));
        this._maybeAbort(state);
      });
  }

  /** اگر seqno کهنه باشد، شبکه «state» می‌دهد؛ فوراً seqno تازه می‌خوانیم و استخر را
   *  بازسازی می‌کنیم (حداکثر هر ۳۰۰ms، تا خودش سیل درخواست نشود). */
  _requestSeqnoRefresh(state, why) {
    const now = Date.now();
    if (state._lastRefreshAt && now - state._lastRefreshAt < 300) return;
    state._lastRefreshAt = now;
    const pool = this.getPool(state.walletId, state.version);
    if (pool && typeof pool.refreshIfChanged === 'function') pool.refreshIfChanged('fire-' + why);
  }

  _logFire(state, ep, keyId, item, status, kind, ms, plannedT, sendT, err) {
    this.logj.write({
      type: 'fire', net: this.net, walletId: state.walletId, version: state.version, ep, key: keyId,
      hash: item.hash, comment: item.comment, dest: item.dest, status, kind, ms, seqno: item.seqno, plannedT,
      sendT: sendT || null, sentT: Date.now(), ts: Date.now(),
      ...(err ? { err } : {}),
    });
  }

  /** اگر N شلیک اول همه وضعیت‌ردشده بود (seqno کهنه) → انفجار زود بسته می‌شود */
  _maybeAbort(state) {
    if (!this.abortAllState.enabled || state.aborted) return;
    for (const ep of ['TA', 'TC']) {
      const st = state[ep];
      if (st.fired >= this.abortAllState.afterN && st.ok === 0 && st.state >= this.abortAllState.afterN) {
        state.aborted = true;
        console.log(`[FIRE] ${state.key} همهٔ ${st.fired} شلیک اول ${ep} وضعیت‌ردشده — seqno کهنه؛ قطع زودهنگام + شلیک مجدد با seqno تازه`);
        this.logj.write({ type: 'burst-abort', net: this.net, key: state.key, ep, afterN: st.fired, ts: Date.now() });
        this._endBurst(state);
        return;
      }
    }
  }

  // ---------- پایان انفجار ----------
  _endBurst(state) {
    if (!this.active.has(state.key)) return;
    clearInterval(state.drain);
    clearTimeout(state.endTimer);
    this.governor.leave(state.key);
    this.active.delete(state.key);
    const summary = {
      type: 'burst-summary', net: this.net, key: state.key,
      started: state.t0, ended: Date.now(), durationMs: Date.now() - state.t0,
      aborted: !!state.aborted,
      planned: state.plannedApprox,
      fired: { TA: state.TA.fired, TC: state.TC.fired },
      ok: { TA: state.TA.ok, TC: state.TC.ok },
      rl: { TA: state.TA.rl, TC: state.TC.rl },
      state: { TA: state.TA.state, TC: state.TC.state },
      miss: { TA: state.TA.miss, TC: state.TC.miss },
      err: { TA: state.TA.err, TC: state.TC.err },
      //  نگاشت exitcode → تعداد (کلید رشته‌ای تا در JSON درست بیاید)
      exit: {
        TA: Object.fromEntries(state.TA.ec || new Map()),
        TC: Object.fromEntries(state.TC.ec || new Map()),
      },
      perKey: { TA: Object.fromEntries(state.TA.perKey), TC: Object.fromEntries(state.TC.perKey) },
      ts: Date.now(),
    };
    this.logj.write(summary);
    const ecAll = {};
    for (const side of ['TA', 'TC']) for (const [k, v] of Object.entries(summary.exit[side])) ecAll[k] = (ecAll[k] || 0) + v;
    const ecTxt = Object.keys(ecAll).length
      ? ' | exit ' + Object.entries(ecAll).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).join(' ')
      : '';
    console.log(`[FIRE-END] ${state.key} TA=${summary.fired.TA} TC=${summary.fired.TC} | ok ${summary.ok.TA}+${summary.ok.TC} | 429 ${summary.rl.TA}+${summary.rl.TC} | state ${summary.state.TA}+${summary.state.TC} | استخرخالی ${summary.miss.TA + summary.miss.TC}${ecTxt}${state.aborted ? ' | قطع زودهنگام' : ''}`);
    this.onBurstEnd(state.key, state);
  }

  // ---------- آمار ثانیه‌ای ----------
  _stat(ep, kind) {
    const sec = Math.floor(Date.now() / 1000);
    const s = this.secStats.get(sec) || { sent: 0, ok: 0, rl: 0, state: 0, err: 0, TA: 0, TC: 0 };
    s.sent++; s[ep]++;
    if (kind === 'ok') s.ok++; else if (kind === 'rl') s.rl++; else if (kind === 'state') s.state++; else s.err++;
    this.secStats.set(sec, s);
    if (this.secStats.size > 30) {
      const cutoff = Math.floor(Date.now() / 1000) - 15;
      for (const k of this.secStats.keys()) if (k < cutoff) this.secStats.delete(k);
    }
  }
  lastSecond() {
    const sec = Math.floor(Date.now() / 1000) - 1;
    return this.secStats.get(sec) || null;
  }

  shutdown() {
    try { for (const k of Object.keys(this.agents)) this.agents[k].destroy(); } catch (e) {}
    for (const [, s] of this.active) { clearInterval(s.drain); clearTimeout(s.endTimer); }
    this.active.clear();
    for (const a of Object.values(this.agents)) a.destroy();
  }
}

module.exports = { Burster };
