/**
 * lib/listen.js — گوش‌دادن لحظه‌ای روی همهٔ آدرس‌ها با دو کانال + پشتیبان
 *
 * کانال ۱: ممپول TONAPI (فقط مین‌نت) — mempool_message با boc و involved_accounts
 * کانال ۲: استریمینگ Toncenter (هر دو شبکه) — تراکنش‌های pending روی آدرس‌های ما
 *           (in_msg به ولت ما + value>0 + بدون out_msgs = واریز؛ تراکنش خودِ ما
 *            out_msgs دارد => اکوی خودمان، نادیده)
 * پشتیبان: پولینگ موجودی (rpc با چرخش کلید) وقتی هیچ WS زنده نیست.
 * مسیر داغ: ۰) boc رشتهٔ خودمان؟ اکو → نادیده  ۱) involved_accounts با Set → فوری
 *           ۲) فقط در حالت مبهم پارس سریع مقصد (~۲ms)
 * تکرار رویداد همان واریز (اسپم ممپول) در پنجرهٔ DEDUP_MS فقط یک‌بار لاگ/شمارش می‌شود.
 * شمارش‌های سلامت: msgCount/lastMsgAt/lastWsDeadAt برای health.js — هزینهٔ صفر.
 */
const WebSocket = require('ws');
const { parseDepositDest, addressHash } = require('./boc-fast');
const { KeyHealth, normalizeKeys } = require('./keyhealth');

class Listeners {
  constructor(opts) {
    this.net = opts.net;
    this.endpoints = opts.endpoints;
    this.addrMap = opts.addrMap;       // hash -> {walletId, version, raw, friendly}
    this.onDeposit = opts.onDeposit;   // ({walletId, version, source, detail}) => {}
    //  گزارش هر تراکنش دیده‌شده روی آدرس‌های ما (ورودی/خروجی) — zero-request
    this.onTransaction = opts.onTransaction || null;
    this._txSeen = new Set();          // کلید دیده‌شده: raw|hash|lt|dir
    this.logj = opts.logj;
    //  کلیدها: رشته یا {id,key} — شناسه برای نمایش در پنل/`/ws` لازم است
    this.taKeys = normalizeKeys(opts.taKeys);
    this.tcKeys = normalizeKeys(opts.tcKeys);
    this.kh = opts.keyHealth || new KeyHealth({ log: (m) => console.log(m) });
    //  سقف account در هر subscribe ممپول (provider محدودیت دارد؛ قابل override با env)
    this.taMaxAccounts = Number(opts.taMaxAccounts || process.env.SNIPER_TA_MAX_ACCOUNTS) || 60;
    this._taSockets = [];
    this._taDiag = [];
    this._tcDiag = [];
    this.rpc = opts.rpc;               // RpcPool برای پولینگ پشتیبان
    this.pollFallbackMs = opts.pollFallbackMs;
    this.pollBatch = opts.pollBatch || 12;         // چند آدرس در هر تیک (بقیه در تیک‌های بعد)
    this.pollSpacingMs = opts.pollSpacingMs === undefined ? 60 : Number(opts.pollSpacingMs);
    this._pollIdx = 0;
    this.echoGuardMs = opts.echoGuardMs;
    this.dedupMs = opts.dedupMs;
    this.isFired = opts.isFired;
    this.states = opts.states || null;   // AddrStates: حافظهٔ زنده (seqno/موجودی) از استریم
    this.wsAlive = 0;
    this.events = 0;
    this.msgCount = 0;
    this.lastMsgAt = 0;
    this.lastWsDeadAt = 0;
    this.taIdx = 0;
    this.tcIdx = 0;
    this.pollTimer = null;
    this.lastBalances = new Map();
    this.lastHit = new Map();          // walletId|version -> ts (dedup)
    this.dedupSkipped = 0;
    this.stopped = false;
    this.taBackoff = 2000;
    this.tcBackoff = 2000;
    this.tcMaxAddrs = Number(opts.tcMaxAddrs) || 100;   // سقف آدرس در هر subscribe (provider: ۱۰۰)
    //  ضبط نمونهٔ خام استریم (فقط با SNIPER_CAPTURE=1): برای اینکه «شکل دقیق payload»
    //  تأیید شود و بتوان seqno را بدون هیچ درخواستی از رویدادها نگه داشت.
    //  پیش‌فرض خاموش؛ حداکثر ۳۰۰ پیام × ۲۰KB در logs/ws-sample.jsonl.
    this.capture = String(process.env.SNIPER_CAPTURE || '') === '1';
    this._capN = 0;
    this._capStream = null;
    if (this.capture) {
      try {
        const fs = require('fs');
        const path = require('path');
        const dir = path.join(__dirname, '..', '..', 'logs');
        fs.mkdirSync(dir, { recursive: true });
        this._capStream = fs.createWriteStream(path.join(dir, 'ws-sample.jsonl'), { flags: 'a' });
        this._capStream.on('error', () => { this._capStream = null; });
        console.log('[CAPTURE] نمونهٔ خام استریم در logs/ws-sample.jsonl ذخیره می‌شود (حداکثر ۳۰۰ پیام)');
      } catch (e) { this._capStream = null; }
    }
    this._tcSockets = [];
    this._tcChunkCount = 0;
    this._tcRestarting = false;
    this.wsTarget = 0;   // بعد از شکستن آدرس‌ها به بخش‌ها در _recountTarget محاسبه می‌شود
  }

  start() {
    if (this.endpoints.tonapiWS) this._connectTaAll();
    if (this.endpoints.toncenterWS) this._connectTcAll();
    this.pollTimer = setInterval(() => this._pollTick(), this.pollFallbackMs);
    this.pollTimer.unref();
  }

  stop() {
    this.stopped = true;
    try { if (this._capStream) this._capStream.end(); } catch (e) {}
    if (this.pollTimer) clearInterval(this.pollTimer);
    for (const ws of this._taSockets || []) { try { ws.close(); } catch (e) {} }
    try { if (this._taWs) this._taWs.close(); } catch (e) {}
    for (const ws of this._tcSockets || []) { try { ws.close(); } catch (e) {} }
    try { if (this._tcWs) this._tcWs.close(); } catch (e) {}
  }

  /** ذخیرهٔ خام یک پیام استریم (فقط وقتی SNIPER_CAPTURE=1) */
  _capture(ep, data) {
    if (!this._capStream || this._capN >= 300) return;
    this._capN++;
    try {
      this._capStream.write(JSON.stringify({ ep, ts: Date.now(), n: this._capN, raw: String(data).slice(0, 20000) }) + '\n');
    } catch (e) { /* بی‌اثر */ }
  }

  // ================= کانال ۱: ممپول TONAPI =================
  //  آدرس‌ها به بخش‌های کوچک شکسته می‌شوند (سقف provider روی تعداد account در یک subscribe).
  //  هر اتصال کلیدِ «سالم» خودش را **تصادفی** می‌گیرد ⇒ نمونه‌های مختلف سرورها روی کلیدهای
  //  مختلف پخش می‌شوند و کلیدی که جواب نمی‌دهد با cooldown کنار می‌رود (lib/keyhealth.js).
  _taChunksAddrs() {
    const raw = this._rawList();
    const size = Math.max(5, Math.min(500, Number(this.taMaxAccounts) || 60));
    const out = [];
    for (let i = 0; i < raw.length; i += size) out.push(raw.slice(i, i + size));
    return out;
  }

  _recountTarget() {
    const ta = this.endpoints.tonapiWS ? (this._taChunkCount || 0) : 0;
    const tc = this.endpoints.toncenterWS ? (this._tcChunkCount || 0) : 0;
    this.wsTarget = ta + tc;
  }

  _connectTaAll() {
    if (this.stopped || !this.endpoints.tonapiWS) return;
    this._taRestarting = true;
    for (const ws of this._taSockets || []) { try { ws.close(); } catch (e) {} }
    this._taSockets = [];
    this._taDiag = [];
    const chunks = this._taChunksAddrs();
    this._taChunkCount = chunks.length;
    this._recountTarget();
    chunks.forEach((addrs, i) => this._connectTaChunk(addrs, i));
    if (chunks.length) {
      console.log(`[WS] tonapi mempool: ${this._rawList().length} آدرس در ${chunks.length} اتصال (≤${Math.max(5, Math.min(500, Number(this.taMaxAccounts) || 60))} آدرس/اتصال، ${this.taKeys.length} کلید)`);
    }
    setTimeout(() => { this._taRestarting = false; }, 1200).unref();
  }

  _connectTaChunk(addrs, idx) {
    if (this.stopped || !addrs || !addrs.length) return;
    const pick = this.kh.pick('tonapi-ws', this.taKeys);
    if (!pick) { console.log('[WS] tonapi: هیچ کلید TONAPI برای WS موجود نیست'); return; }
    const ws = new WebSocket(this.endpoints.tonapiWS, { headers: { Authorization: 'Bearer ' + pick.key } });
    if (!this._taSockets) this._taSockets = [];
    if (!this._taDiag) this._taDiag = [];
    this._taSockets[idx] = ws;
    this._taWs = this._taSockets[0];                  // سازگاری با کدهای قبلی (stop/health)
    const d = (this._taDiag[idx] = this._taDiag[idx] || { chunk: idx + 1, addrs: addrs.length, keyId: pick.id, state: 'connecting', lastCode: null, lastReason: '', lastMsgAt: 0, connectedAt: 0, connects: 0 });
    d.keyId = pick.id; d.state = 'connecting'; d.connects++;
    let opened = false;
    ws.on('open', () => {
      opened = true;
      d.state = 'open'; d.connectedAt = Date.now();
      this.taBackoff = 2000;
      this.wsAlive++;
      this.kh.ok('tonapi-ws', pick.id);
      console.log(`[WS] tonapi mempool وصل شد (${this.net}) — بخش ${idx + 1}/${this._taChunkCount || 1}، ${addrs.length} آدرس، کلید ${pick.id}`);
      ws.send(JSON.stringify({
        id: 1, jsonrpc: '2.0', method: 'subscribe_mempool',
        // قالب رسمی TONAPI: یک رشتهٔ واحد «accounts=a,b,c» داخل آرایه — نه آدرس‌های خام.
        params: ['accounts=' + addrs.join(',')],
      }));
      ws._ping = setInterval(() => { try { ws.ping(); } catch (e) {} }, 20000);
      if (ws._ping.unref) ws._ping.unref();
    });
    ws.on('message', (data) => {
      this.msgCount++;
      this.lastMsgAt = Date.now();
      d.lastMsgAt = this.lastMsgAt;
      this._capture('tonapi', data);
      let msg = null;
      try { msg = JSON.parse(data.toString()); } catch (e) { return; }
      if (!msg) return;
      if (msg.error) {
        const err = JSON.stringify(msg).slice(0, 160);
        d.lastReason = err; d.state = 'error';
        this.kh.fail('tonapi-ws', pick.id, err);
        console.log(`[WS] tonapi error (کلید ${pick.id}): ${err}`);
        return;
      }
      // پاسخ subscribe با result حاوی «fail» یعنی اشتراک برقرار نشده (نه خطای پروتکل).
      if (msg.id === 1) {
        const res = String(msg.result === undefined ? '' : msg.result);
        if (/fail|error|invalid|limit|too many/i.test(res)) {
          d.state = 'sub-rejected'; d.lastReason = res.slice(0, 160);
          this.kh.fail('tonapi-ws', pick.id, 'subscribe: ' + res.slice(0, 120));
          console.log(`[WS] tonapi subscribe رد شد (کلید ${pick.id}): ${res.slice(0, 160)} — کلید cooldown شد`);
          //  اگر سقف آدرس بود، بخش‌ها را کوچک‌تر کن (تا ۱۰) و دوباره پخش کن
          if (/limit|too many|max/i.test(res) && addrs.length > 10) {
            const next = Math.max(10, Math.floor(addrs.length / 2));
            this.taMaxAccounts = Math.min(Number(this.taMaxAccounts) || next, next);
            console.log(`[WS] سقف account در نظر گرفته شد — از این پس ${this.taMaxAccounts} آدرس در هر اتصال`);
            clearTimeout(this._taReconnectAll);
            this._taReconnectAll = setTimeout(() => this._connectTaAll(), 800).unref();
            return;
          }
          ws.close();
          return;
        }
        d.state = 'subscribed';
        console.log(`[WS] tonapi subscribe تأیید شد (کلید ${pick.id}، ${addrs.length} آدرس)`);
        return;
      }
      if (msg.operation) return;
      if (msg.method !== 'mempool_message' || !msg.params) return;
      this._handleTa(msg.params);
    });
    ws.on('error', (e) => {
      d.state = 'error';
      d.lastReason = String((e && (e.code || e.message)) || 'error').slice(0, 120);
      try { ws.close(); } catch (err) {}
    });
    ws.on('close', (code, reason) => {
      if (ws._ping) clearInterval(ws._ping);
      if (opened) this.wsAlive = Math.max(0, this.wsAlive - 1);
      this.lastWsDeadAt = Date.now();
      d.lastCode = code; d.state = 'closed';
      if (reason && String(reason).length) d.lastReason = String(reason).slice(0, 120);
      if (this.stopped || this._taRestarting) return;
      if (code && code !== 1000) this.kh.fail('tonapi-ws', pick.id, `close ${code} ${String(reason || '').slice(0, 80)}`.trim());
      this.taBackoff = Math.min((this.taBackoff || 2000) * 2, 30000);
      setTimeout(() => {
        if (!this.stopped && !this._taRestarting) this._connectTaChunk(addrs, idx);
      }, this.taBackoff).unref();
    });
  }

  _rawList() {
    if (this._rawListCache) return this._rawListCache;
    this._rawListCache = [...new Set([...this.addrMap.values()].map((x) => x.raw))];
    return this._rawListCache;
  }

  _handleTa(params) {
    const boc = params.boc;
    if (!boc) return;
    if (this.isFired(boc)) return;               // اکوی شلیک خودمان — ۰ms
    const accs = params.involved_accounts;
    if (Array.isArray(accs) && accs.length) {
      let hit = null;
      for (const a of accs) {
        const m = this.addrMap.get(this._norm(a));
        if (m) { hit = m; break; }
      }
      if (hit) return this._deposit(hit, 'tonapi-mempool', { via: 'involved_accounts' });
      return;
    }
    parseDepositDest(boc).then((dest) => {
      if (!dest) return;
      const m = this.addrMap.get(dest);
      if (m) this._deposit(m, 'tonapi-mempool', { via: 'parsed' });
    }).catch(() => {});
  }

  // ================= کانال ۲: استریمینگ Toncenter =================
  //  محدودیت واقعی provider: ~۱۰۰ آدرس در هر subscribe. آدرس‌ها به بخش‌های ≤۱۰۰ تایی
  //  شکسته می‌شوند و هر بخش با یک کلیدِ سالمِ **تصادفی** وصل می‌شود.
  _tcChunks() {
    const raw = this._rawList();
    const size = Math.max(10, Math.min(100, Number(this.tcMaxAddrs) || 100));
    const out = [];
    for (let i = 0; i < raw.length; i += size) out.push(raw.slice(i, i + size));
    return out;
  }

  _connectTcAll() {
    if (this.stopped || !this.endpoints.toncenterWS) return;
    this._tcRestarting = true;
    for (const ws of this._tcSockets || []) { try { ws.close(); } catch (e) {} }
    this._tcSockets = [];
    this._tcDiag = [];
    const chunks = this._tcChunks();
    this._tcChunkCount = chunks.length;
    this._recountTarget();
    chunks.forEach((addrs, i) => this._connectTcChunk(addrs, i));
    if (chunks.length > 1) {
      console.log(`[WS] toncenter: ${this._rawList().length} آدرس در ${chunks.length} اتصال (≤${Math.max(10, Math.min(100, Number(this.tcMaxAddrs) || 100))} آدرس/اتصال، ${this.tcKeys.length} کلید)`);
    }
    setTimeout(() => { this._tcRestarting = false; }, 1200).unref();
  }

  _connectTcChunk(addrs, idx) {
    if (this.stopped || !addrs || !addrs.length) return;
    const pick = this.kh.pick('toncenter-ws', this.tcKeys);
    if (!pick) { console.log('[WS] toncenter: هیچ کلید Toncenter موجود نیست'); return; }
    const ws = new WebSocket(this.endpoints.toncenterWS, { headers: { 'X-API-Key': pick.key } });
    this._tcWs = ws;                       // سازگاری با کدهای قبلی (stop/health)
    this._tcSockets = this._tcSockets || [];
    this._tcSockets[idx] = ws;
    if (!this._tcDiag) this._tcDiag = [];
    const d = (this._tcDiag[idx] = this._tcDiag[idx] || { chunk: idx + 1, addrs: addrs.length, keyId: pick.id, state: 'connecting', lastCode: null, lastReason: '', lastMsgAt: 0, connectedAt: 0, connects: 0 });
    d.keyId = pick.id; d.state = 'connecting'; d.connects++;
    let opened = false;
    ws.on('open', () => {
      opened = true;
      d.state = 'open'; d.connectedAt = Date.now();
      this.tcBackoff = 2000;
      this.wsAlive++;
      this.kh.ok('toncenter-ws', pick.id);
      console.log(`[WS] toncenter streaming وصل شد (${this.net}) — بخش ${idx + 1}/${this._tcChunkCount || 1} (${addrs.length} آدرس، کلید ${pick.id})`);
      ws.send(JSON.stringify({
        operation: 'subscribe',
        types: ['transactions'],
        addresses: addrs,
        min_finality: 'pending',
        include_address_book: false,
        include_metadata: false,
        id: 'c' + idx,
      }));
      ws._ping = setInterval(() => { try { ws.ping(); } catch (e) {} }, 20000);
      if (ws._ping.unref) ws._ping.unref();
    });
    ws.on('message', (data) => {
      this.msgCount++;
      this.lastMsgAt = Date.now();
      d.lastMsgAt = this.lastMsgAt;
      this._capture('toncenter', data);
      let msg = null;
      try { msg = JSON.parse(data.toString()); } catch (e) { return; }
      if (!msg) return;
      if (msg.error) {
        const err = JSON.stringify(msg).slice(0, 160);
        d.lastReason = err; d.state = 'error';
        this.kh.fail('toncenter-ws', pick.id, err);
        console.log(`[WS] toncenter error (بخش ${idx + 1}، کلید ${pick.id}، ${addrs.length} آدرس): ${err}`);
        if (/address/i.test(err) && /limit/i.test(err)) {
          const cur = Math.max(10, Math.min(100, Number(this.tcMaxAddrs) || 100));
          const next = Math.max(10, Math.floor(addrs.length / 2));
          if (next < cur) {
            this.tcMaxAddrs = next;
            console.log(`[WS] سقف آدرس Toncenter کمتر از تصور بود — از این پس ${next} آدرس در هر اتصال`);
            clearTimeout(this._tcReconnectAll);
            this._tcReconnectAll = setTimeout(() => this._connectTcAll(), 600).unref();
          }
        }
        return;
      }
      if (msg.id === 'c' + idx || msg.operation) return;
      this._handleTc(msg);
    });
    ws.on('error', (e) => {
      d.state = 'error';
      d.lastReason = String((e && (e.code || e.message)) || 'error').slice(0, 120);
      try { ws.close(); } catch (err) {}
    });
    ws.on('close', (code, reason) => {
      if (ws._ping) clearInterval(ws._ping);
      if (opened) this.wsAlive = Math.max(0, this.wsAlive - 1);
      this.lastWsDeadAt = Date.now();
      d.lastCode = code; d.state = 'closed';
      if (reason && String(reason).length) d.lastReason = String(reason).slice(0, 120);
      if (this.stopped || this._tcRestarting) return;
      if (code && code !== 1000) this.kh.fail('toncenter-ws', pick.id, `close ${code} ${String(reason || '').slice(0, 80)}`.trim());
      this.tcBackoff = Math.min((this.tcBackoff || 2000) * 2, 30000);
      setTimeout(() => {
        if (!this.stopped && !this._tcRestarting) this._connectTcChunk(addrs, idx);
      }, this.tcBackoff).unref();
    });
  }

  /** خلاصهٔ سلامت کانال‌ها برای status.json / پنل / /ws */
  diag() {
    const ch = (list, target) => {
      const conns = (list || []).filter(Boolean).map((d) => ({
        chunk: d.chunk, addrs: d.addrs, keyId: d.keyId, state: d.state,
        lastCode: d.lastCode, lastReason: d.lastReason,
        msgAgoSec: d.lastMsgAt ? Math.round((Date.now() - d.lastMsgAt) / 1000) : null,
        upSec: d.connectedAt ? Math.round((Date.now() - d.connectedAt) / 1000) : null,
        connects: d.connects,
      }));
      return { target, alive: conns.filter((c) => c.state === 'open' || c.state === 'subscribed').length, conns };
    };
    return {
      ts: Date.now(),
      target: this.wsTarget,
      alive: this.wsAlive,
      tonapi: ch(this._taDiag, this.endpoints.tonapiWS ? (this._taChunkCount || 0) : 0),
      toncenter: ch(this._tcDiag, this.endpoints.toncenterWS ? (this._tcChunkCount || 0) : 0),
      msgAgoSec: this.lastMsgAt ? Math.round((Date.now() - this.lastMsgAt) / 1000) : null,
      events: this.events,
    };
  }

  /**
   * استخراج «وضعیت آدرس» از هر پیام استریم (بدون درخواست شبکه):
   *   • اگر آبجکت seqno/balance داشته باشد ⇒ همان مقدار
   *   • اگر تراکنشی با out_msgs برای آدرسی باشد که ما می‌شناسیم ⇒ seqno+1 (پیام ما/رقیب)
   * این تابع هیچ‌وقت throw نمی‌کند؛ فقط در صورت وجود this.states کار می‌کند.
   */
  _absorb(obj, depth) {
    if (!this.states || !obj || typeof obj !== 'object' || depth > 6) return;
    const rawOf = (x) => {
      if (!x) return null;
      let a = x;
      if (typeof x === 'object') a = x.address || x.account || x.src || x.source || null;
      if (typeof a !== 'string') return null;
      if (!a.includes(':') && !/^[A-Za-z0-9_-]{40,}$/.test(a)) return null;
      const h = this._norm(a);
      return this.addrMap.has(h) ? h : null;
    };
    // (الف) seqno/balance مستقیم روی آبجکت
    const self = rawOf(obj.address || obj.account || obj.src);
    //  دادهٔ داخل رویداد فقط «خبر» است، نه حقیقت: seqno از آن استنتاج/نوشته نمی‌شود.
    //  هر رویداد آدرس را کثیف می‌کند و Refresher با یک درخواست کل وضعیت را می‌نویسد.
    if (self && typeof this.onAddrEvent === 'function') this.onAddrEvent(self, 'ws-event');
    // (ب) تراکنشِ خروجی از یکی از آدرس‌های ما ⇒ seqno+1 + ثبت «کجا رفت»
    //  هش تراکنش ممکن است در پیام pending نباشد؛ در آن حالت lt را به‌عنوان شناسه
    //  می‌گیریم تا همان تراکنش دوباره seqno را جلو نبرد (باگ: با hash=null هر پیام
    //  تکراری یک واحد اضافه می‌کرد ⇒ seqno متورم و همهٔ شلیک‌ها «state»).
    const outs = obj.out_msgs || obj.outMessages;
    if (self && Array.isArray(outs) && outs.length) {
      const hash = obj.hash || obj.transaction_id || obj.tx_hash || obj.lt || (obj.transaction_id && obj.transaction_id.lt) || null;
      //  قبلاً این‌جا seqno+۱ می‌شد و fire.js هم بعد از «ok» یک +۱ دیگر می‌زد ⇒
      //  برای یک تراکنش دو تا جلو می‌رفت (باگ sendMode=128). حالا فقط خبر می‌دهیم.
      if (typeof this.onAddrEvent === 'function') this.onAddrEvent(self, 'ws-out');
      this.states.noteTx(self, { out: outs.length });
      try {
        for (const om of outs) {
          const dest = om && (om.destination || om.dest || (om.destination_address) || null);
          const val = om && (om.value !== undefined ? om.value : (om.msg_data && om.msg_data.value));
          if (dest && typeof this.states.noteOut === 'function') {
            this.states.noteOut(self, { dest, value: val, ts: obj.utime ? Number(obj.utime) * 1000 : Date.now(), hash });
          }
        }
      } catch (e) { /* حافظه نباید بشکند */ }
    }
    // (ج) پیام ورودی به یکی از آدرس‌های ما (واریز) ⇒ ثبت برای گزارش‌های بعدی
    if (self && !Array.isArray(outs) || (self && Array.isArray(outs) && outs.length === 0)) {
      const im = obj.in_msg || obj.inMessage;
      if (im && typeof im === 'object' && typeof this.states.noteIn === 'function') {
        try { this.states.noteIn(self, { from: im.source || im.src, value: im.value, ts: obj.utime ? Number(obj.utime) * 1000 : Date.now(), hash: obj.hash }); } catch (e) {}
      }
    }
    for (const k of Object.keys(obj)) {
      if (k === 'in_msg' || k === 'out_msgs' || k === 'inMessage' || k === 'outMessages') continue;
      const child = obj[k];
      if (child && typeof child === 'object') this._absorb(child, depth + 1);
    }
  }

  /**
   * گزارش یک تراکنش دیده‌شده روی آدرس‌های ما.
   * خواستهٔ کاربر: «هر تراکنشی که روی یک آدرس فاینالیز می‌شود باید گزارش شود —
   * هم ورودی هم برداشت» — نه اینکه فقط واریز گزارش شود یا چیزی از موجودی حدس زده شود.
   * اینجا فقط واقعیتِ پیامِ استریم گزارش می‌شود (بدون هیچ درخواست).
   */
  _txReport(raw, info) {
    if (!this.onTransaction) return;
    const m = this.addrMap.get(raw);
    if (!m) return;
    const key = [raw, info.hash || '', info.lt || '', info.dir || '', info.finality || ''].join('|');
    if (this._txSeen.has(key)) return;
    if (this._txSeen.size > 5000) this._txSeen.clear();
    this._txSeen.add(key);
    try {
      this.onTransaction({
        walletId: m.walletId, version: m.version, raw,
        dir: info.dir, value: Number(info.value || 0),
        counterparty: info.counterparty || null,
        hash: info.hash || null, lt: info.lt || null,
        finality: info.finality || 'unknown',
        ts: info.ts || Date.now(), source: info.source || 'stream',
        comment: info.comment || null,
      });
    } catch (e) { /* گزارش نباید مسیر داغ را بشکند */ }
  }

  /** یک تراکنش از استریم: ورودی/خروجی + مقدار + طرف مقابل + وضعیت نهایی‌شدن */
  _txFromObject(obj, finality, source) {
    if (!obj || typeof obj !== 'object') return;
    const accRaw = obj.account || obj.address || obj.acc;
    const self = accRaw ? this._norm(accRaw) : null;
    const known = self && this.addrMap.has(self) ? self : null;
    const inMsg = obj.in_msg || obj.inMessage;
    const outs = obj.out_msgs || obj.outMessages;
    const hash = obj.hash || (obj.transaction_id && obj.transaction_id.hash) || null;
    const lt = obj.lt || (obj.transaction_id && obj.transaction_id.lt) || null;
    const ts = obj.utime ? Number(obj.utime) * 1000 : Date.now();
    if (known) {
      if (inMsg && typeof inMsg === 'object' && Number(inMsg.value || 0) > 0) {
        this._txReport(known, {
          dir: 'in', value: Number(inMsg.value), counterparty: inMsg.source || inMsg.src || null,
          hash, lt, finality, ts, source, comment: inMsg.message || null,
        });
      }
      if (Array.isArray(outs)) {
        for (const om of outs) {
          if (!om) continue;
          this._txReport(known, {
            dir: 'out', value: Number(om.value || 0), counterparty: om.destination || om.dest || null,
            hash, lt, finality, ts, source, comment: om.message || null,
          });
        }
      }
    }
    for (const om of (Array.isArray(outs) ? outs : [])) {
      const destRaw = om && (om.destination || om.dest);
      const dKnown = destRaw ? this._norm(destRaw) : null;
      if (dKnown && this.addrMap.has(dKnown) && !known) {
        this._txReport(dKnown, {
          dir: 'in', value: Number(om.value || 0), counterparty: accRaw || null,
          hash, lt, finality, ts, source, comment: om.message || null,
        });
      }
    }
  }

  /** جستجوی شکل واریز: in_msg به ولت ما، value>0، بدون out_msgs */
  _handleTc(obj) {
    this._tcWalk(obj, 0); this._absorb(obj, 0);
    //  گزارش تراکنش‌ها (اگر خواسته شده باشد) — برای هر شکل پیامی که می‌رسد
    try {
      const fin = obj.finality || obj.finality_status || (obj.data && obj.data.finality) || 'unknown';
      const src = 'toncenter-stream';
      const list = Array.isArray(obj.data) ? obj.data : (obj.transactions || null);
      if (Array.isArray(list)) for (const tx of list) this._txFromObject(tx, tx.finality || fin, src);
      else this._txFromObject(obj, fin, src);
    } catch (e) { /* مسیر داغ */ }
  }
  _tcWalk(obj, depth) {
    if (!obj || typeof obj !== 'object' || depth > 6) return;
    const inMsg = obj.in_msg || obj.inMessage;
    const outMsgs = obj.out_msgs || obj.outMessages;
    if (inMsg && typeof inMsg === 'object') {
      const raw = this._norm(inMsg.destination || inMsg.dest);
      const m = this.addrMap.get(raw);
      const v = Number(inMsg.value || (inMsg.msg_data && inMsg.msg_data.value) || 0);
      const noOut = !outMsgs || (Array.isArray(outMsgs) && outMsgs.length === 0);
      if (m && v > 0 && noOut) return this._deposit(m, 'toncenter-stream', { value: v });
    }
    for (const k of Object.keys(obj)) {
      if (k === 'in_msg' || k === 'out_msgs' || k === 'inMessage' || k === 'outMessages') continue;
      const child = obj[k];
      if (child && typeof child === 'object') this._tcWalk(child, depth + 1);
    }
  }

  // ================= پشتیبان: پولینگ وقتی WS مرده =================
  // ملاحظه: این مسیر با کلیدهای TONAPI می‌خواند؛ اگر سرویس اشباع باشد، چرخش روی همهٔ
  // کلیدها در هر تیک => سیلِ 429. پس: هر تیک فقط «یک» تلاش برای هر آدرس + عقب‌نشینی
  // تصاعدی تا ۶۰ ثانیه روی خطا — پولینگ پشتیبان هرگز خودش تبدیل به سیل نمی‌شود.
  async _pollTick() {
    if (this.stopped || this.wsAlive > 0) return;
    const now = Date.now();
    if (now < (this._nextPollAt || 0)) return; // در حال عقب‌نشینی — صبر
    const all = [...this.addrMap.values()];
    if (!all.length) return;
    //  ── اندازه‌گیری ۲۰۲۶-۱۲-۱۲ (سندباکس): با ۱۱۴ آدرس، هر تیک پولینگ **۱۱۴ درخواست**
    //  پشت‌سرهم می‌فرستاد (۳۸/s) و Toncenter بیدرنگ 429 می‌داد. حالا هر تیک فقط یک «برش»
    //  می‌فرستد و با فاصلهٔ تصادفی، پس یک دور کامل در چند تیک پخش می‌شود.
    const batch = Math.max(1, Number(this.pollBatch) || 12);
    let fails = 0, tried = 0;
    for (let i = 0; i < batch && !this.stopped; i++) {
      const a = all[this._pollIdx % all.length];
      this._pollIdx = (this._pollIdx + 1) % all.length;
      tried++;
      try {
        const info = await this.rpc.accInfo(a.raw, 1); // یک تلاش با کلید سبد — نه همهٔ کلیدها
        const bal = info.balance;
        if (!this.lastBalances.has(a.raw)) { this.lastBalances.set(a.raw, bal); continue; }
        const prev = this.lastBalances.get(a.raw);
        this.lastBalances.set(a.raw, bal);
        if (bal - prev > 0.001e9) this._deposit(a, 'poll-fallback', { delta: bal - prev });
      } catch (e) { fails++; }
      if (this.pollSpacingMs) await new Promise((r) => setTimeout(r, this.pollSpacingMs * (0.5 + Math.random())));
    }
    // عقب‌نشینی فقط وقتی **همهٔ** برش شکست خورد (شبکه/کلید قطع) — نه یک 429 تکی
    this._backoff = fails && fails === tried
      ? Math.min(60000, Math.max(6000, (this._backoff || 6000) * 2))
      : 0;
    this._nextPollAt = Date.now() + this._backoff;
  }

  // ================= مشترک =================
  _deposit(hit, source, detail) {
    this.events++;
    const k = hit.walletId + '|' + hit.version;
    const now = Date.now();
    const last = this.lastHit.get(k) || 0;
    if (now - last < this.dedupMs) {
      this.dedupSkipped++;
      return; // تکرار همان واریز — فقط شمرده می‌شود، انفجار تکراری و لاگ اسپم ممنوع
    }
    this.lastHit.set(k, now);
    this.logj.write({ type: 'deposit', net: this.net, walletId: hit.walletId, version: hit.version, source, ts: now, detail, dedupSkipped: this.dedupSkipped });
    if (this.dedupSkipped > 0) {
      console.log(`[HIT] ${this.net} ${hit.walletId}/${hit.version} واریز از ${source} (+${this.dedupSkipped} رویداد تکراری نادیده)`);
      this.dedupSkipped = 0;
    } else {
      console.log(`[HIT] ${this.net} ${hit.walletId}/${hit.version} واریز از ${source} ${JSON.stringify(detail || {})}`);
    }
    this.onDeposit({ walletId: hit.walletId, version: hit.version, source, detail });
  }

  _norm(d) {
    let s = d;
    if (d && typeof d === 'object' && d.address) s = d.address;
    if (typeof s !== 'string') return String(s);
    s = s.trim();
    if (s.includes(':')) return s.split(':')[1].toLowerCase();
    try { return addressHash(s); } catch (e) { return s.toLowerCase(); }
  }
}

module.exports = { Listeners };
