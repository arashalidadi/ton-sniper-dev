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
    // فاصلهٔ پولینگ پشتیبان متناسب با «تعداد آدرس»: هر آدرس یک accInfo می‌گیرد،
    // پس با N آدرس و فاصلهٔ ۳ ثانیه، بار واقعی N/3 درخواست بر ثانیه بود (سیل).
    // حالا فاصله = max(pollFallbackMs, N × pollFallbackPerAddrMs).
    this.pollFallbackPerAddrMs = opts.pollFallbackPerAddrMs || 0;
    this._polling = false;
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
    this.wsTarget = (this.endpoints.tonapiWS ? 1 : 0) + (this.endpoints.toncenterWS ? 1 : 0);
  }

  start() {
    if (this.endpoints.tonapiWS) this._connectTa(0);
    if (this.endpoints.toncenterWS) this._connectTc(0);
    const nAddr = this.addrMap.size;
    const eff = Math.max(this.pollFallbackMs || 3000, Math.ceil(nAddr * this.pollFallbackPerAddrMs));
    this.pollIntervalMs = eff;
    if (eff > (this.pollFallbackMs || 0)) {
      console.log(`[POLL] پولینگ پشتیبان: ${nAddr} آدرس × ${this.pollFallbackPerAddrMs}ms => هر ${eff}ms یک دور کامل (نه هر ${this.pollFallbackMs}ms)`);
    }
    this.pollTimer = setInterval(() => this._pollTick(), eff);
    this.pollTimer.unref();
  }

  stop() {
    this.stopped = true;
    if (this.pollTimer) clearInterval(this.pollTimer);
    try { if (this._taWs) this._taWs.close(); } catch (e) {}
    try { if (this._tcWs) this._tcWs.close(); } catch (e) {}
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
  _connectTc(keyPos) {
    if (this.stopped) return;
    const key = this.tcKeys[keyPos % this.tcKeys.length];
    const ws = new WebSocket(this.endpoints.toncenterWS, { headers: { 'X-API-Key': key } });
    this._tcWs = ws;
    let opened = false;
    ws.on('open', () => {
      opened = true;
      this.tcBackoff = 2000;
      this.wsAlive++;
      console.log(`[WS] toncenter streaming وصل شد (${this.net})`);
      ws.send(JSON.stringify({
        operation: 'subscribe',
        types: ['transactions'],
        addresses: this._rawList(),
        min_finality: 'pending',
        include_address_book: false,
        include_metadata: false,
        id: '1',
      }));
      this._pingTc = setInterval(() => { try { ws.ping(); } catch (e) {} }, 20000);
    });
    ws.on('message', (data) => {
      this.msgCount++;
      this.lastMsgAt = Date.now();
      let msg = null;
      try { msg = JSON.parse(data.toString()); } catch (e) { return; }
      if (!msg || msg.error) {
        console.log(`[WS] toncenter error: ${JSON.stringify(msg).slice(0, 160)}`);
        return;
      }
      if (msg.id === '1' || msg.operation) return;
      this._handleTc(msg);
    });
    ws.on('error', () => { try { ws.close(); } catch (e) {} });
    ws.on('close', (code, reason) => {
      if (this._pingTc) clearInterval(this._pingTc);
      if (opened) this.wsAlive = Math.max(0, this.wsAlive - 1);
      this.lastWsDeadAt = Date.now();
      if (this.stopped) return;
      const next = (keyPos + 1) % this.tcKeys.length;
      this.tcBackoff = Math.min(this.tcBackoff * 2, 30000);
      console.log(`[WS] toncenter قطع شد (code=${code}${reason && reason.length ? ' reason=' + String(reason).slice(0, 120) : ''}) — اتصال با کلید پشتیبان #${next} تا ${this.tcBackoff}ms`);
      setTimeout(() => this._connectTc(next), this.tcBackoff);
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
    // قفلِ تک‌دوره: setInterval منتظر تابع async نمی‌ماند؛ اگر یک دور طول بکشد
    // (مثلاً ۶۰ آدرس × ~۲۰۰ms = ۱۲ ثانیه) دورِ بعدی هم‌زمان شروع می‌شد و روی هم
    // می‌افتاد => چند برابر درخواست. با این قفل هیچ‌وقت دو دور هم‌زمان نیست.
    if (this._polling) return;
    const now = Date.now();
    if (now < (this._nextPollAt || 0)) return; // در حال عقب‌نشینی — صبر
    this._polling = true;
    try {
      let fails = 0;
      for (const a of this.addrMap.values()) {
        if (this.stopped) return;
        try {
          const info = await this.rpc.accInfo(a.raw, 1); // یک تلاش با کلید نوبتی — نه همهٔ کلیدها
          const bal = info.balance;
          if (!this.lastBalances.has(a.raw)) { this.lastBalances.set(a.raw, bal); continue; }
          const prev = this.lastBalances.get(a.raw);
          this.lastBalances.set(a.raw, bal);
          if (bal - prev > 0.001e9) this._deposit(a, 'poll-fallback', { delta: bal - prev });
        } catch (e) { fails++; }
      }
      // شکست پیاپی (429/شبکه) => عقب‌نشینی تصاعدی؛ موفقیت => ریتم عادی
      this._backoff = fails ? Math.min(60000, Math.max(6000, (this._backoff || 6000) * 2)) : 0;
      this._nextPollAt = Date.now() + this._backoff;
    } finally {
      this._polling = false;
    }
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
