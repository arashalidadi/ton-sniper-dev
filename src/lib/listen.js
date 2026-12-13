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

class Listeners {
  constructor(opts) {
    this.net = opts.net;
    this.endpoints = opts.endpoints;
    this.addrMap = opts.addrMap;       // hash -> {walletId, version, raw, friendly}
    this.onDeposit = opts.onDeposit;   // ({walletId, version, source, detail}) => {}
    this.logj = opts.logj;
    this.taKeys = opts.taKeys;
    this.tcKeys = opts.tcKeys;
    this.rpc = opts.rpc;               // RpcPool برای پولینگ پشتیبان
    this.pollFallbackMs = opts.pollFallbackMs;
    this.pollBatch = opts.pollBatch || 12;         // چند آدرس در هر تیک (بقیه در تیک‌های بعد)
    this.pollSpacingMs = opts.pollSpacingMs === undefined ? 60 : Number(opts.pollSpacingMs);
    this._pollIdx = 0;
    this.echoGuardMs = opts.echoGuardMs;
    this.dedupMs = opts.dedupMs;
    this.isFired = opts.isFired;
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
    this.wsTarget = (this.endpoints.tonapiWS ? 1 : 0) + (this.endpoints.toncenterWS ? 1 : 0);
  }

  start() {
    if (this.endpoints.tonapiWS) this._connectTa(0);
    if (this.endpoints.toncenterWS) this._connectTcAll();
    this.pollTimer = setInterval(() => this._pollTick(), this.pollFallbackMs);
    this.pollTimer.unref();
  }

  stop() {
    this.stopped = true;
    try { if (this._capStream) this._capStream.end(); } catch (e) {}
    if (this.pollTimer) clearInterval(this.pollTimer);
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
  _connectTa(keyPos) {
    if (this.stopped) return;
    const key = this.taKeys[keyPos % this.taKeys.length];
    const ws = new WebSocket(this.endpoints.tonapiWS, { headers: { Authorization: 'Bearer ' + key } });
    this._taWs = ws;
    let opened = false;
    ws.on('open', () => {
      opened = true;
      this.taBackoff = 2000;
      this.wsAlive++;
      console.log(`[WS] tonapi mempool وصل شد (${this.net})`);
      ws.send(JSON.stringify({
        id: 1, jsonrpc: '2.0', method: 'subscribe_mempool',
        // قالب رسمی TONAPI: یک رشتهٔ واحد «accounts=a,b,c» داخل آرایه — نه آدرس‌های خام.
        // آدرس خام => پاسخ «failed to process params» (نه error) و اتصال بیکار=>قطع.
        params: ['accounts=' + this._rawList().join(',')],
      }));
      this._pingTa = setInterval(() => { try { ws.ping(); } catch (e) {} }, 20000);
    });
    ws.on('message', (data) => {
      this.msgCount++;
      this.lastMsgAt = Date.now();
      this._capture('tonapi', data);
      let msg = null;
      try { msg = JSON.parse(data.toString()); } catch (e) { return; }
      if (!msg || msg.error) {
        console.log(`[WS] tonapi error: ${JSON.stringify(msg).slice(0, 160)}`);
        return;
      }
      // پاسخ subscribe با result حاوی «failed» یعنی اشتراک برقرار نشده (نه خطای پروتکل).
      // بدون این چک، اتصال «وصل» به‌نظر می‌رسد ولی هیچ رویدادی نمی‌آید.
      if (msg.id === 1) {
        if (typeof msg.result === 'string' && /fail|error|invalid/i.test(msg.result)) {
          console.log(`[WS] tonapi subscribe رد شد: ${msg.result.slice(0, 160)} — اتصال بسته و با کلید بعدی تلاش می‌شود`);
          ws.close();
        } else {
          console.log(`[WS] tonapi subscribe تأیید شد: ${String(msg.result).slice(0, 80)}`);
        }
        return;
      }
      if (msg.operation) return;
      if (msg.method !== 'mempool_message' || !msg.params) return;
      this._handleTa(msg.params);
    });
    ws.on('error', () => { try { ws.close(); } catch (e) {} });
    ws.on('close', (code, reason) => {
      if (this._pingTa) clearInterval(this._pingTa);
      if (opened) this.wsAlive = Math.max(0, this.wsAlive - 1);
      this.lastWsDeadAt = Date.now();
      if (this.stopped) return;
      const next = (keyPos + 1) % this.taKeys.length;
      this.taBackoff = Math.min(this.taBackoff * 2, 30000);
      console.log(`[WS] tonapi قطع شد (code=${code}${reason && reason.length ? ' reason=' + String(reason).slice(0, 120) : ''}) — اتصال با کلید پشتیبان #${next} تا ${this.taBackoff}ms`);
      setTimeout(() => this._connectTa(next), this.taBackoff);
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
  //  محدودیت واقعی provider: حداکثر ~۱۰۰ آدرس در هر subscribe
  //  (خطای دیده‌شده: address limit exceeded: current 0 + new 111 > max 100).
  //  راه‌حل: آدرس‌ها به بخش‌های ≤۱۰۰ تایی تقسیم می‌شوند؛ هر بخش یک اتصال مستقل با
  //  کلید بعدی (چرخش کلیدها) — پس ۱۱۱ آدرس روی ۲ اتصال/۲ کلید پخش می‌شود و هیچ
  //  بخشی از سقف رد نمی‌شود. اگر provider سقف کمتری داشته باشد، خطا را می‌فهمیم،
  //  اندازهٔ بخش را نصف می‌کنیم و همه را دوباره وصل می‌کنیم (خودترمیم، بدون حلقهٔ بی‌پایان).
  _tcChunks() {
    const raw = this._rawList();
    const size = Math.max(10, Math.min(100, Number(this.tcMaxAddrs) || 100));
    const out = [];
    for (let i = 0; i < raw.length; i += size) out.push(raw.slice(i, i + size));
    return out;
  }

  _tcKeyFor(idx) {
    const keys = this.tcKeys && this.tcKeys.length ? this.tcKeys : [''];
    return keys[idx % keys.length];
  }

  _connectTcAll() {
    if (this.stopped || !this.endpoints.toncenterWS) return;
    this._tcRestarting = true;
    for (const ws of this._tcSockets || []) { try { ws.close(); } catch (e) {} }
    this._tcSockets = [];
    const chunks = this._tcChunks();
    this._tcChunkCount = chunks.length;
    this.wsTarget = (this.endpoints.tonapiWS ? 1 : 0) + chunks.length;
    chunks.forEach((addrs, i) => this._connectTcChunk(addrs, i));
    if (chunks.length > 1) {
      console.log(`[WS] toncenter: ${this._rawList().length} آدرس در ${chunks.length} اتصال (≤${Math.max(10, Math.min(100, Number(this.tcMaxAddrs) || 100))} آدرس/اتصال، چرخش ${Math.max(1, (this.tcKeys || []).length)} کلید)`);
    }
    setTimeout(() => { this._tcRestarting = false; }, 1200).unref();
  }

  _connectTcChunk(addrs, idx, keyPos) {
    if (this.stopped || !addrs || !addrs.length) return;
    const pos = keyPos === undefined ? idx : keyPos;
    const key = this._tcKeyFor(pos);
    const ws = new WebSocket(this.endpoints.toncenterWS, { headers: { 'X-API-Key': key } });
    this._tcWs = ws;                       // سازگاری با کدهای قبلی (stop/health)
    this._tcSockets = this._tcSockets || [];
    this._tcSockets[idx] = ws;
    let opened = false;
    ws.on('open', () => {
      opened = true;
      this.tcBackoff = 2000;
      this.wsAlive++;
      console.log(`[WS] toncenter streaming وصل شد (${this.net}) — بخش ${idx + 1}/${this._tcChunkCount || 1} (${addrs.length} آدرس)`);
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
      this._capture('toncenter', data);
      let msg = null;
      try { msg = JSON.parse(data.toString()); } catch (e) { return; }
      if (!msg) return;
      if (msg.error) {
        const err = JSON.stringify(msg).slice(0, 160);
        console.log(`[WS] toncenter error (بخش ${idx + 1}، ${addrs.length} آدرس): ${err}`);
        if (/address/i.test(err) && /limit/i.test(err)) {
          const cur = Math.max(10, Math.min(100, Number(this.tcMaxAddrs) || 100));
          const next = Math.max(10, Math.floor(addrs.length / 2));
          if (next < cur) {
            this.tcMaxAddrs = next;
            console.log(`[WS] سقف آدرس Toncenter کمتر از تصور بود — از این پس ${next} آدرس در هر اتصال`);
            clearTimeout(this._tcReconnectAll);
            this._tcReconnectAll = setTimeout(() => this._connectTcAll(), 600);
          }
        }
        return;
      }
      if (msg.id === 'c' + idx || msg.operation) return;
      this._handleTc(msg);
    });
    ws.on('error', () => { try { ws.close(); } catch (e) {} });
    ws.on('close', (code, reason) => {
      if (ws._ping) clearInterval(ws._ping);
      if (opened) this.wsAlive = Math.max(0, this.wsAlive - 1);
      this.lastWsDeadAt = Date.now();
      if (this.stopped || this._tcRestarting) return;
      const keys = this.tcKeys && this.tcKeys.length ? this.tcKeys.length : 1;
      const next = (pos + 1) % keys;
      this.tcBackoff = Math.min(this.tcBackoff * 2, 30000);
      console.log(`[WS] toncenter بخش ${idx + 1} قطع شد (code=${code}${reason && reason.length ? ' reason=' + String(reason).slice(0, 100) : ''}) — اتصال مجدد تا ${this.tcBackoff}ms`);
      setTimeout(() => {
        if (!this.stopped && !this._tcRestarting) this._connectTcChunk(addrs, idx, next);
      }, this.tcBackoff).unref();
    });
  }

  /** جستجوی شکل واریز: in_msg به ولت ما، value>0، بدون out_msgs */
  _handleTc(obj) { this._tcWalk(obj, 0); }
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
