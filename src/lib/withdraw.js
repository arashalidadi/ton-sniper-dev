/**
 * lib/withdraw.js — برداشت «دستی» توکن (جتون) و NFT با تصمیم کاربر از پنل
 *
 * فلسفهٔ طراحی (طبق دستور کاربر):
 *  • هیچ‌وقت خودکار نیست — فقط وقتی کاربر در پنل روی «برداشت» یک توکن/NFT می‌زند
 *    مأموریت ساخته می‌شود (فایل فرمان از runtime/cmd خوانده می‌شود).
 *  • کاملاً جدا از شلیک اصلی TON: همان گوش‌دادن مشترک استفاده می‌شود (هیچ سوکت
 *    جدیدی باز نمی‌شود) ولی شلیکِ برداشت توکن مسیر کد مستقل خودش را دارد؛
 *    خرابی/توقف این ماژول هیچ اثری روی گوش‌دادن و شلیک TON ندارد.
 *  • لحظهٔ واریز TON روی همان آدرسِ نسخه‌ای که توکن در آن است، در همان لحظه و
 *    موازی با انفجار اصلی، BOCهای برداشت توکن هم شلیک می‌شوند (10 BOC از پیش‌ساخته).
 *  • باکس‌ها عین ساختار برداشت TON هستند (مقصد × کامنت انسانی × sendMode 162) با
 *    یک تفاوت: payload بدنهٔ انتقال جتون (op 0xf8a7ea5) یا NFT (op 0x5fcc3d14) است
 *    که با tonweb ساخته می‌شود — الگوی اثبات‌شدهٔ کدهای قبلی خود کاربر.
 *  • کارمزد: sendMode 128 یعنی کل موجودی TON ولت پیام می‌شود؛ کارمزد واقعی از همان
 *    جا پرداخت و باقی‌مانده به responseAddress (مقصد) برمی‌گردد — پس مقدار ثابت
 *    «هزینه» لازم نیست؛ فقط forwardTon داخل بدنه باید حداقلِ استاندارد باشد
 *    (0.0001 TON — همسان پیش‌فرض TON Keeper).
 *  • ارسال با کلیدهای TONAPI سقف‌بالا (config: WITHDRAW.sendKeys)؛ حجم فقط
 *    poolSize درخواست است — هیچ رقابتی با بودجهٔ انفجار اصلی ندارد.
 *  • بعد از شلیک، نتیجه بررسی می‌شود (موجودی جتون‌ولت / مالکیت NFT)؛ موفق =>
 *    مأموریت خودکار خاموش می‌شود. ناموفق => مسلح می‌ماند تا در واریز بعدی دوباره
 *    شلیک کند (طبق خواستهٔ کاربر: لازم نیست از بار اول موفق شود).
 *  • مأموریت‌های مسلح در runtime/withdraw-jobs.json ذخیره می‌شوند — ری‌استارت
 *    سرور یا برنامه، مأموریت را فراموش نمی‌کند.
 *
 * هزینه در مسیر داغ: فقط یک Map.get در onInflow — عملاً صفر.
 */
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const https = require('https');
const TonWeb = require('tonweb');
const { keyPairOf, TON } = require('./boc');
const { Address, beginCell, storeMessage, internal, external, toNano } = require('@ton/core');
const { WalletContractV5R1 } = require('@ton/ton');

const ROOT = path.join(__dirname, '..', '..');
const RUNTIME = path.join(ROOT, 'runtime');
const CMDDIR = path.join(RUNTIME, 'cmd');
const STATEFILE = path.join(RUNTIME, 'withdraw-jobs.json');

const OP_JETTON_TRANSFER = 0xf8a7ea5;
const OP_NFT_TRANSFER = 0x5fcc3d14;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** سل کامنت متنی (پیشوند op=0) — هم برای tonweb هم برای v5 */
function commentCellTonWeb(text) {
  if (!text) return null;
  const c = new TonWeb.boc.Cell();
  c.bits.writeUint(0, 32);
  c.bits.writeString(text);
  return c;
}
function commentCellTonCore(text) {
  if (!text) return null;
  return beginCell().storeUint(0, 32).storeStringTail(text).endCell();
}

/** بدنهٔ انتقال جتون — طبق TEP-74:
 *  transfer#0f8a7ea5 query_id:uint64 amount:(VarUInteger 16) destination:MsgAddress
 *    response_destination:MsgAddress custom_payload:(Maybe ^Cell)
 *    forward_ton_amount:(VarUInteger 16) forward_payload:(Either Cell ^Cell)
 *  نکته: بیت custom_payload باید همیشه نوشته شود (0 = ندارد)؛ جا افتادنش کل بدنه را شیفت می‌دهد. */
function jettonBodyTonWeb({ queryId, amount, toAddr, respAddr, forwardTon, comment }) {
  const b = new TonWeb.boc.Cell();
  b.bits.writeUint(OP_JETTON_TRANSFER, 32);
  b.bits.writeUint(queryId, 64);
  b.bits.writeCoins(amount);
  b.bits.writeAddress(new TonWeb.utils.Address(toAddr));
  b.bits.writeAddress(new TonWeb.utils.Address(respAddr));
  b.bits.writeBit(0);                 // custom_payload: None
  b.bits.writeCoins(forwardTon);
  const cc = commentCellTonWeb(comment);
  if (cc) { b.bits.writeBit(1); b.refs.push(cc); } else { b.bits.writeBit(0); } // forward_payload: ^Cell | empty
  return b;
}

/** بدنهٔ انتقال جتون با @ton/core (مسیر v5) */
function jettonBodyTonCore({ queryId, amount, toAddr, respAddr, forwardTon, comment }) {
  return beginCell()
    .storeUint(OP_JETTON_TRANSFER, 32)
    .storeUint(queryId, 64)
    .storeCoins(amount)
    .storeAddress(Address.parseRaw(toAddr))
    .storeAddress(Address.parseRaw(respAddr))
    .storeBit(0)                       // custom_payload: None
    .storeCoins(forwardTon)
    .storeMaybeRef(commentCellTonCore(comment)) // forward_payload
    .endCell();
}

/** بدنهٔ انتقال NFT (tonweb) — طبق TEP-62:
 *  transfer#5fcc3d14 query_id:uint64 new_owner:MsgAddress response_destination:MsgAddress
 *    custom_payload:(Maybe ^Cell) forward_amount:(VarUInteger 16) forward_payload:(Either Cell ^Cell) */
function nftBodyTonWeb({ queryId, newOwner, respAddr, forwardTon, comment }) {
  const b = new TonWeb.boc.Cell();
  b.bits.writeUint(OP_NFT_TRANSFER, 32);
  b.bits.writeUint(queryId, 64);
  b.bits.writeAddress(new TonWeb.utils.Address(newOwner));
  b.bits.writeAddress(new TonWeb.utils.Address(respAddr));
  b.bits.writeBit(0);                 // custom_payload: None
  b.bits.writeCoins(forwardTon);
  const cc = commentCellTonWeb(comment);
  if (cc) { b.bits.writeBit(1); b.refs.push(cc); } else { b.bits.writeBit(0); } // forward_payload
  return b;
}

/** بدنهٔ انتقال NFT با @ton/core (مسیر v5) */
function nftBodyTonCore({ queryId, newOwner, respAddr, forwardTon, comment }) {
  return beginCell()
    .storeUint(OP_NFT_TRANSFER, 32)
    .storeUint(queryId, 64)
    .storeAddress(Address.parseRaw(newOwner))
    .storeAddress(Address.parseRaw(respAddr))
    .storeBit(0)                       // custom_payload: None
    .storeCoins(forwardTon)
    .storeMaybeRef(commentCellTonCore(comment)) // forward_payload
    .endCell();
}

class WithdrawManager {
  /**
   * @param opts.cfg        کل config
   * @param opts.net        'mainnet'|'testnet'
   * @param opts.endpoints  endpoints شبکه
   * @param opts.walletById Map walletId -> wallet config
   * @param opts.addrMap    Map hash -> {walletId, version, raw, friendly}
   * @param opts.source     CommentSource مشترک (مقصد × کامنت)
   * @param opts.rpc        RpcPool (seqno / accInfo)
   * @param opts.burster    Burster برای ثبت اکوی خودی (isFired)
   * @param opts.logj       لاگر jsonl
   * @param opts.alerts     Alerts
   */
  constructor(opts) {
    this.cfgW = Object.assign({
      enabled: true, poolSize: 10, sendGapMs: 80, sendKeys: [],
      forwardTon: '0.0001', valueTon: '0.05', minGasTon: 0.02,
      fireImmediatelyIfGas: true, checkDelayMs: 5000, rebuildMs: 40000, maxAttempts: 15,
    }, (opts.cfg && opts.cfg.WITHDRAW) || {});
    this.net = opts.net;
    this.endpoints = opts.endpoints;
    this.walletById = opts.walletById;
    this.addrMap = opts.addrMap;
    this.source = opts.source;
    this.rpc = opts.rpc;
    this.burster = opts.burster;
    this.logj = opts.logj;
    this.alerts = opts.alerts;
    this.jobs = new Map();          // id -> job
    this.history = [];              // آخرین مأموریت‌های تمام‌شده
    this._firing = new Set();       // مأموریت‌های در حال شلیک
    this.keys = [];                 // کلیدهای ارسال برداشت (از TONAPI_KEYS بر اساس sendKeys)
    this.keyIdx = 0;
    this.agent = new https.Agent({ keepAlive: true, maxSockets: 16 });
    this.restIdx = 0;               // چرخش کلید برای REST بررسی نتیجه
    this.restKeys = [];             // کلیدهای TONAPI برای REST
    this.walletCache = new Map();   // walletId -> {keyPair, wallets: Map(version -> {tw wallet | v5 contract, addressRaw})}
    this.qid = Date.now() % 2147483647;
    this.persistTimer = null;
    this.stopped = false;
    this.rebuilding = new Set();
  }

  start() {
    if (!this.cfgW.enabled) {
      console.log('  برداشت توکن/NFT: غیرفعال (config WITHDRAW.enabled=false)');
      return;
    }
    fs.mkdirSync(CMDDIR, { recursive: true });
    this._loadPersisted();
    this.cmdTimer = setInterval(() => this._pollCmds(), 1000).unref();
    this.tickTimer = setInterval(() => this._tick(), 5000).unref();
    console.log(`  برداشت توکن/NFT: فعال — ${this.cfgW.poolSize} BOC برای هر مأموریت، ارسال با کلید [${this.keys.map((k) => k.id).join(',') || 'همهٔ TONAPI'}] — فرمان از پنل`);
    this._persist();
  }

  stop() {
    this.stopped = true;
    if (this.cmdTimer) clearInterval(this.cmdTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
    this._persist();
  }

  // ---------- کلیدها ----------
  /** کلیدهای TONAPI برای ارسال (sendKeys بر اساس id) و REST */
  setKeyPools({ tonapiKeys }) {
    // tonapiKeys = [{id, key, caps}] از config
    const want = (this.cfgW.sendKeys || []).map((s) => String(s).toUpperCase());
    let chosen = want.length
      ? tonapiKeys.filter((k) => want.includes(String(k.id).toUpperCase()))
      : tonapiKeys.slice();
    if (!chosen.length) chosen = tonapiKeys.slice();
    this.keys = chosen.map((k) => ({ id: k.id, key: k.key }));
    this.restKeys = tonapiKeys.map((k) => k.key).filter(Boolean);
  }

  // ---------- پایداری مأموریت‌ها ----------
  _persist() {
    try {
      fs.mkdirSync(RUNTIME, { recursive: true });
      const active = [...this.jobs.values()].map((j) => this._jobPublic(j, true));
      const payload = { ts: Date.now(), active, history: this.history.slice(-10) };
      const tmp = STATEFILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(payload));
      fs.renameSync(tmp, STATEFILE);
    } catch (e) { /* هرگز مسیر اصلی را نشکن */ }
  }

  _loadPersisted() {
    try {
      if (!fs.existsSync(STATEFILE)) return;
      const data = JSON.parse(fs.readFileSync(STATEFILE, 'utf8'));
      this.history = Array.isArray(data.history) ? data.history : [];
      for (const j of (data.active || [])) {
        if (['done', 'cancelled', 'failed', 'error'].includes(j.state)) {
          this.history.push(j);
          continue;
        }
        // مأموریت ناتمام — دوباره مسلح می‌شود (BOCها با seqno تازه ساخته می‌شوند)
        const job = this._reviveJob(j);
        if (job) this.jobs.set(job.id, job);
      }
      if (this.jobs.size) console.log(`  برداشت توکن: ${this.jobs.size} مأموریت مسلح از اجرای قبل بازیابی شد`);
    } catch (e) { /* فایل خراب => از صفر */ }
  }

  _reviveJob(j) {
    const w = this.walletById.get(j.walletId);
    if (!w) return null;
    return { ...j, bocs: [], builtAt: 0, state: 'arming', _revived: true };
  }

  // ---------- فرمان‌ها از پنل ----------
  _pollCmds() {
    if (this.stopped) return;
    let files = [];
    try { files = fs.readdirSync(CMDDIR).filter((f) => f.endsWith('.json')); } catch (e) { return; }
    for (const f of files) {
      const p = path.join(CMDDIR, f);
      try {
        const cmd = JSON.parse(fs.readFileSync(p, 'utf8'));
        fs.unlinkSync(p);
        this._onCmd(cmd).catch(() => {});
      } catch (e) {
        try { fs.renameSync(p, p + '.err'); } catch (_) { try { fs.unlinkSync(p); } catch (__) {} }
      }
    }
  }

  async _onCmd(cmd) {
    if (!cmd || typeof cmd !== 'object') return;
    if (cmd.action === 'cancel') return this._cancel(cmd.jobId);
    if (cmd.action === 'arm') return this._arm(cmd);
    this.logj.write({ type: 'withdraw-cmd-unknown', net: this.net, cmd: String(JSON.stringify(cmd)).slice(0, 120), ts: Date.now() });
  }

  _cancel(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) return;
    job.state = 'cancelled';
    job.finishedAt = Date.now();
    this.jobs.delete(jobId);
    this.history.push(this._jobPublic(job, true));
    this.logj.write({ type: 'withdraw-cancelled', net: this.net, jobId, walletId: job.walletId, version: job.version, asset: job.symbol || job.name, ts: Date.now() });
    console.log(`[WDR] مأموریت ${jobId} لغو شد (${job.walletId}/${job.version})`);
    this._persist();
  }

  /** فعال‌سازی مأموریت: از پنل — {walletId, version, kind, master|nft, jettonWallet, symbol, name, decimals} */
  async _arm(cmd) {
    const w = this.walletById.get(cmd.walletId);
    if (!w) return this._armFail(cmd, 'ولت پیدا نشد');
    const version = String(cmd.version || '');
    if (!w.listen.includes(version)) return this._armFail(cmd, `نسخهٔ ${version} در لیست گوش‌دادن این ولت نیست`);
    const kind = cmd.kind === 'nft' ? 'nft' : 'jetton';
    if (kind === 'jetton' && !cmd.jettonWallet) return this._armFail(cmd, 'آدرس جتون‌ولت مالک لازم است');
    if (kind === 'nft' && !cmd.nft) return this._armFail(cmd, 'آدرس NFT لازم است');
    const acc = [...this.addrMap.values()].find((a) => a.walletId === cmd.walletId && a.version === version);
    if (!acc) return this._armFail(cmd, 'آدرس نسخه در نقشهٔ گوش‌دادن نیست');

    // اگر برای همین هدف مأموریت فعال هست، همان را نگه می‌داریم (فشار دوباره = بی‌اثر)
    for (const [, j] of this.jobs) {
      if (j.walletId === cmd.walletId && j.version === version && j.kind === kind
        && (kind === 'nft' ? j.nft === cmd.nft : j.master === cmd.master)) {
        return; // از قبل مسلح است
      }
    }

    const job = {
      id: 'wd-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e4),
      walletId: cmd.walletId, version, kind,
      master: cmd.master || null,          // آدرس جتون‌ماسـتر
      jettonWallet: cmd.jettonWallet ? String(cmd.jettonWallet) : null, // جتون‌ولت مالک (فرم raw یا friendly)
      nft: cmd.nft || null,                // آدرس NFT item
      symbol: cmd.symbol || null, name: cmd.name || null, decimals: Number(cmd.decimals || 0),
      ownerFriendly: acc.friendly, ownerRaw: acc.raw,
      amount: 0, balanceAtArm: Number(cmd.balance || 0),
      state: 'arming', createdAt: Date.now(), attempts: 0,
      bocs: [], builtAt: 0, seqno: null, neverExpire: false,
      lastFiredAt: 0, lastError: null, firedOk: 0, firedRl: 0, firedErr: 0, balanceNow: null,
    };
    // آدرس جتون‌ولت باید raw باشد برای ساخت پیام
    if (job.jettonWallet) job.jettonWallet = this._toRaw(job.jettonWallet);
    if (job.nft) job.nft = this._toRaw(job.nft);
    if (job.master) job.master = String(job.master);
    this.jobs.set(job.id, job);
    this.logj.write({ type: 'withdraw-arm', net: this.net, jobId: job.id, walletId: job.walletId, version, kind, asset: job.symbol || job.name, ts: Date.now() });
    console.log(`[WDR] مأموریت ${job.id} ساخته شد: ${job.kind === 'jetton' ? job.symbol : job.name} روی ${job.walletId}/${version} — ساخت ${this.cfgW.poolSize} BOC...`);
    this._persist();
    await this._buildBocs(job);
  }

  _armFail(cmd, why) {
    this.logj.write({ type: 'withdraw-arm-rejected', net: this.net, cmd: String(JSON.stringify(cmd)).slice(0, 160), why, ts: Date.now() });
    console.log(`[WDR] فعال‌سازی رد شد: ${why}`);
  }

  _toRaw(a) {
    try {
      if (typeof a === 'string' && a.includes(':') && a.split(':')[0] === '0') return a.toLowerCase();
      return new TonWeb.utils.Address(String(a)).toString(false, false, false);
    } catch (e) { return String(a); }
  }

  // ---------- ساخت BOCها ----------
  _walletCtx(walletId, version) {
    let ctx = this.walletCache.get(walletId + '|' + version);
    if (ctx) return ctx;
    ctx = this._buildWalletCtx(walletId, version);
    this.walletCache.set(walletId + '|' + version, ctx);
    return ctx;
  }

  async _buildWalletCtx(walletId, version) {
    const w = this.walletById.get(walletId);
    const key = await keyPairOf(w.mnemonic);
    if (version === 'v3R2' || version === 'v4R2') {
      const rpcUrl = this.net === 'testnet' ? 'https://testnet.toncenter.com/api/v2/jsonRPC' : 'https://toncenter.com/api/v2/jsonRPC';
      const tw = new TonWeb(new TonWeb.HttpProvider(rpcUrl, { apiKey: '-' }));
      const wallet = new (tw.wallet.all[version])(tw.provider, { publicKey: key.publicKey });
      const address = await wallet.getAddress();
      return { keyPair: key, kind: 'tonweb', tw, wallet, addressRaw: address.toString(false, false, false) };
    }
    if (version === 'v5R1') {
      const globalId = this.net === 'testnet' ? -3 : -239;
      const wallet = WalletContractV5R1.create({ workchain: 0, publicKey: key.publicKey, walletId: { networkGlobalId: globalId } });
      return { keyPair: key, kind: 'toncore', wallet, addressRaw: wallet.address.toRawString() };
    }
    throw new Error('نسخهٔ پشتیبانی‌نشده: ' + version);
  }

  _nextQueryId() { this.qid = (this.qid + 1) % 2147483647; return this.qid; }

  async _buildBocs(job) {
    if (this.rebuilding.has(job.id)) return;
    this.rebuilding.add(job.id);
    try {
      const ctx = await this._walletCtx(job.walletId, job.version);
      if (!ctx) throw new Error('ساخت زمینهٔ ولت ناموفق');
      // مقدار تازهٔ توکن از زنجیره (یک فراخوان REST — خارج از مسیر داغ)
      if (job.kind === 'jetton') {
        const jb = await this._jettonBal(job.jettonWallet);
        job.amount = jb.bal;
        if (!job.amount) throw new Error('موجودی جتون صفر است — برداشت معنا ندارد');
      }
      const seqno = await this.rpc.seqno(ctx.addressRaw);
      job.seqno = seqno;
      job.neverExpire = seqno === 0;
      const forwardTon = TonWeb.utils.toNano(this.cfgW.forwardTon);
      const acc = await this.rpc.accInfo(ctx.addressRaw);
      const walletTon = Math.max(0, Number(acc.balance || 0));
      if (walletTon < Math.round(this.cfgW.minGasTon * TON)) {
        throw new Error(`گاز ولت کم است (${(walletTon / TON).toFixed(5)} TON < ${this.cfgW.minGasTon}) — با واریز بعدی تلاش می‌شود`);
      }
      // sendMode: ولتِ تازه‌ساخته (seqno=0 / nonexist) => 128+32+2 (کل موجودی + destroy)
      // ولتِ فعال => 3 (کارمزد جدا از مقدار؛ استاندارد TON Keeper).
      const sendMode = seqno === 0 ? 128 + 32 + 2 : 3;
      const valueTon = seqno === 0 ? BigInt(walletTon) : toNano(this.cfgW.valueTon);
      const bocs = [];
      for (let i = 0; i < this.cfgW.poolSize; i++) {
        const { destRaw, comment } = this.source.next();
        const queryId = this._nextQueryId();
        let item;
        if (ctx.kind === 'tonweb') {
          const body = job.kind === 'jetton'
            ? jettonBodyTonWeb({ queryId, amount: job.amount, toAddr: destRaw, respAddr: destRaw, forwardTon, comment }) // مقدار خام توکن — نه toNano (toNano ×۱e9 غلط می‌کرد)
            : nftBodyTonWeb({ queryId, newOwner: destRaw, respAddr: destRaw, forwardTon, comment });
          const q = ctx.wallet.methods.transfer({
            secretKey: ctx.keyPair.secretKey,
            toAddress: job.kind === 'jetton' ? job.jettonWallet : job.nft,
            amount: valueTon,
            seqno,
            payload: body,
            sendMode,
          });
          const query = await q.getQuery();
          item = { boc: TonWeb.utils.bytesToBase64(await query.toBoc(false)), hash: TonWeb.utils.bytesToHex(await query.hash()), dest: destRaw, comment, seqno };
        } else {
          const body = job.kind === 'jetton'
            ? jettonBodyTonCore({ queryId, amount: job.amount, toAddr: destRaw, respAddr: destRaw, forwardTon: Number(forwardTon.toString()), comment })
            : nftBodyTonCore({ queryId, newOwner: destRaw, respAddr: destRaw, forwardTon: Number(forwardTon.toString()), comment });
          const transfer = ctx.wallet.createTransfer({
            seqno,
            timeout: Math.floor(Date.now() / 1e3) + 60,
            secretKey: ctx.keyPair.secretKey,
            sendMode,
            messages: [internal({
              to: Address.parseRaw(job.kind === 'jetton' ? job.jettonWallet : job.nft),
              value: valueTon, // کل موجودی ولت (nanoton bigint) — با sendMode 128 هماهنگ
              bounce: false, body,
            })],
          });
          const ext = external({ to: ctx.wallet.address, init: seqno === 0 ? ctx.wallet.init : null, body: transfer });
          const cell = beginCell().store(storeMessage(ext)).endCell();
          item = { boc: cell.toBoc().toString('base64'), hash: cell.hash().toString('hex'), dest: destRaw, comment, seqno };
        }
        bocs.push(item);
        if ((i & 3) === 3) await sleep(0); // نفس — حلقهٔ رویداد گرسنه نشود
      }
      job.bocs = bocs;
      job.builtAt = Date.now();
      job.state = 'armed';
      job.lastError = null;
      this.logj.write({ type: 'withdraw-armed', net: this.net, jobId: job.id, walletId: job.walletId, version: job.version, kind: job.kind, asset: job.symbol || job.name, amount: job.amount, bocs: bocs.length, seqno, ts: Date.now() });
      console.log(`[WDR] ${bocs.length} BOC برداشت آماده شد برای ${job.walletId}/${job.version} (${job.kind === 'jetton' ? job.symbol : job.name}) — مسلح، منتظر واریز`);
      this._persist();
      // شلیک فوری اگر همین حالا گاز (TON) روی ولت هست
      // نکته: همان accInfo بالا دوباره استفاده می‌شود — درخواست تکراری ممنوع
      // (ctx.addressRaw همان job.ownerRaw است؛ هر بازسازی ۴۰ثانیه‌ای قبلاً یک درخواست اضافه می‌زد).
      if (this.cfgW.fireImmediatelyIfGas && !this._firing.has(job.id)) {
        if (walletTon > Math.round(this.cfgW.minGasTon * TON)) {
          console.log(`[WDR] گاز موجود است (${(walletTon / TON).toFixed(4)} TON) — شلیک فوری مأموریت ${job.id}`);
          this._fireJob(job, 'arm-gas').catch(() => {});
        }
      }
    } catch (e) {
      job.buildFails = (job.buildFails || 0) + 1;
      job.state = 'error';
      job.lastError = String(e.message || e).slice(0, 200);
      this.logj.write({ type: 'withdraw-build-error', net: this.net, jobId: job.id, err: job.lastError, fails: job.buildFails, ts: Date.now() });
      console.log(`[WDR] خطای ساخت مأموریت ${job.id}: ${job.lastError} — ${job.buildFails < 5 ? 'دوباره تلاش می‌شود' : 'نیازمند بررسی/فعال‌سازی دوباره از پنل'}`);
      this._persist();
    } finally {
      this.rebuilding.delete(job.id);
    }
  }

  // ---------- شلیک ----------

  /** لحظهٔ واریز — از watchtower.onDeposit صدا زده می‌شود؛ هزینه: یک Map.get */
  onInflow(walletId, version) {
    if (!this.cfgW.enabled || this.stopped) return;
    for (const [, job] of this.jobs) {
      if (job.walletId === walletId && job.version === version && job.state === 'armed') {
        this._fireJob(job, 'inflow').catch(() => {});
        return; // یک مأموریت برای هر (ولت×نسخه)
      }
    }
  }

  async _fireJob(job, trigger) {
    if (this._firing.has(job.id)) return;
    if (!job.bocs || !job.bocs.length) { this._buildBocs(job).catch(() => {}); return; }
    this._firing.add(job.id);
    job.state = 'firing';
    job.attempts++;
    job.lastFiredAt = Date.now();
    this._persist();
    console.log(`[WDR-FIRE] شلیک برداشت ${job.kind === 'jetton' ? job.symbol : job.name} از ${job.walletId}/${job.version} — ${job.bocs.length} BOC (تلاش #${job.attempts}, محرک=${trigger})`);
    this.logj.write({ type: 'withdraw-fire', net: this.net, jobId: job.id, walletId: job.walletId, version: job.version, kind: job.kind, asset: job.symbol || job.name, trigger, attempts: job.attempts, bocs: job.bocs.length, ts: Date.now() });
    if (this.alerts) this.alerts.send(`🎯 برداشت ${job.kind === 'jetton' ? job.symbol : job.name} از ${job.walletId}/${job.version} شلیک شد (${this.net})`);
    for (let i = 0; i < job.bocs.length; i++) {
      if (this.stopped || job.state === 'cancelled') break;
      const b = job.bocs[i];
      if (this.burster) this.burster.registerFired(b.boc); // اکوی خودی => گوش‌دادن نادیده می‌گیرد
      const key = this.keys.length ? this.keys[i % this.keys.length] : null;
      this._send(b, key, job);
      await sleep(Math.max(10, this.cfgW.sendGapMs));
    }
    job.state = 'checking';
    this._persist();
    setTimeout(() => this._verify(job).catch(() => { job.state = 'armed'; job.builtAt = 0; this._persist(); }), Math.max(1500, this.cfgW.checkDelayMs)).unref();
    this._firing.delete(job.id);
  }

  _send(item, key, job) {
    const headers = { 'content-type': 'application/json' };
    if (key && key.key) headers.authorization = 'Bearer ' + key.key;
    const t0 = Date.now();
    axios.post(this.endpoints.tonapiSend, { boc: item.boc }, {
      headers, httpsAgent: this.agent, timeout: 8000, validateStatus: () => true,
    }).then((r) => {
      const kind = (r.status >= 200 && r.status < 300) ? 'ok' : (r.status === 429 || r.status === 403) ? 'rl' : 'err';
      if (kind === 'ok') job.firedOk++; else if (kind === 'rl') job.firedRl++; else job.firedErr++;
      this.logj.write({ type: 'wfire', net: this.net, jobId: job.id, walletId: job.walletId, version: job.version, keyId: key ? key.id : '-', hash: item.hash, dest: item.dest, comment: item.comment, status: r.status, kind, ms: Date.now() - t0, seqno: item.seqno, ts: Date.now() });
      if (kind !== 'ok') console.log(`[WDR] ارسال ${job.id} #${item.seqno} => ${r.status} (${kind})`);
    }).catch((e) => {
      job.firedErr++;
      this.logj.write({ type: 'wfire', net: this.net, jobId: job.id, keyId: key ? key.id : '-', hash: item.hash, status: 0, kind: 'err', err: String(e.message || e).slice(0, 120), ts: Date.now() });
    });
  }

  // ---------- بررسی نتیجه ----------
  async _verify(job) {
    if (this.stopped || job.state !== 'checking') return;
    try {
      let done = false;
      if (job.kind === 'jetton') {
        const jb = await this._jettonBal(job.jettonWallet);
        job.balanceNow = jb.bal;
        done = jb.bal < job.amount; // کل موجودی رفت => موفق (صفر یا کمتر از مقدارِ لحظهٔ شلیک)
      } else {
        const info = await this._tonapiGet('/nfts/' + job.nft, true);
        if (info.notFound) { done = true; job.balanceNow = 'NFT یافت نشد (احتمالاً منتقل/سوخته)'; }
        else {
          const owner = info && info.owner && info.owner.address ? String(info.owner.address) : null;
          const ownRaw = owner ? this._toRaw(owner) : null;
          job.balanceNow = ownRaw || owner || 'unknown';
          done = !ownRaw || ownRaw.toLowerCase() !== String(job.ownerRaw).toLowerCase();
        }
      }
      if (done) {
        job.state = 'done';
        job.finishedAt = Date.now();
        this.jobs.delete(job.id);
        this.history.push(this._jobPublic(job, true));
        this.logj.write({ type: 'withdraw-done', net: this.net, jobId: job.id, walletId: job.walletId, version: job.version, kind: job.kind, asset: job.symbol || job.name, attempts: job.attempts, ts: Date.now() });
        console.log(`[WDR-DONE] ✅ برداشت ${job.kind === 'jetton' ? job.symbol : job.name} از ${job.walletId}/${job.version} موفق شد — مأموریت خاموش شد`);
        if (this.alerts) this.alerts.send(`✅ برداشت ${job.kind === 'jetton' ? job.symbol : job.name} از ${job.walletId}/${job.version} موفق (${this.net})`);
      } else {
        const max = this.cfgW.maxAttempts;
        if (max > 0 && job.attempts >= max) {
          job.state = 'failed';
          job.finishedAt = Date.now();
          this.jobs.delete(job.id);
          this.history.push(this._jobPublic(job, true));
          console.log(`[WDR] مأموریت ${job.id} بعد از ${job.attempts} تلاش ناکام ماند — متوقف (قابل فعال‌سازی دوباره از پنل)`);
          this.logj.write({ type: 'withdraw-failed', net: this.net, jobId: job.id, walletId: job.walletId, version: job.version, asset: job.symbol || job.name, attempts: job.attempts, ts: Date.now() });
        } else {
          job.state = 'armed';
          job.builtAt = 0; // BOCها با seqno تازه بازسازی می‌شوند (مخصوصاً بعد از نابودی اکانت)
          console.log(`[WDR] برداشت ${job.id} این بار موفق نشد — مسلح می‌ماند تا واریز بعدی (تلاش #${job.attempts}/${max > 0 ? max : '∞'})`);
          this.logj.write({ type: 'withdraw-retry-armed', net: this.net, jobId: job.id, walletId: job.walletId, version: job.version, asset: job.symbol || job.name, attempts: job.attempts, balanceNow: job.balanceNow, ts: Date.now() });
        }
      }
      this._persist();
    } catch (e) {
      job.state = 'armed';
      job.builtAt = 0;
      job.lastError = String(e.message || e).slice(0, 160);
      this._persist();
    }
  }

  // ---------- بازسازی دوره‌ای BOCهای کهنه ----------
  _tick() {
    if (this.stopped) return;
    const now = Date.now();
    for (const [, job] of this.jobs) {
      if (this.rebuilding.has(job.id) || this._firing.has(job.id)) continue;
      if (job.state === 'error' && (job.buildFails || 0) < 5) {
        // خطای گذرا (شبکه/RPC) — بعد از ۱۵ ثانیه دوباره تلاش می‌شود
        if (now - (job.lastBuildErrAt || 0) > 15000) {
          job.lastBuildErrAt = now;
          this._buildBocs(job).catch(() => {});
        }
        continue;
      }
      if (job.state !== 'armed') continue;
      if (!job.neverExpire && job.builtAt && now - job.builtAt > this.cfgW.rebuildMs) {
        this._buildBocs(job).catch(() => {});
      } else if (!job.builtAt) {
        this._buildBocs(job).catch(() => {});
      }
    }
  }

  // ---------- REST با چرخش کلید ----------
  /** موجودی جتون‌ولت (واحد خام توکن):
   *  ۱) TONAPI /accounts/{jettonWallet} → فیلد balance برای قرارداد جتون‌ولت = موجودی توکن
   *     (اثبات‌شده روی جتون‌ولت واقعی: 19797758 در حالی که get_wallet_data exit_code=-13 داد).
   *  ۲) پشتیبان: TEP-74 get_wallet_data با runGetMethod (فقط اگر exit_code===0 — عدد stack در
   *     exit_code غیرصفر آشغال است، همان درس باگ seqno). */
  async _jettonBal(addr) {
    try {
      const info = await this._tonapiGet('/accounts/' + addr);
      if (info && !info.notFound && Number(info.balance || 0) > 0) return { bal: Number(info.balance), via: 'tonapi' };
    } catch (e) { /* پشتیبان */ }
    const res = await this.rpc._tc('runGetMethod', { address: addr, method: 'get_wallet_data', stack: [] });
    if (!res || res.exit_code !== 0) return { bal: 0, via: 'toncenter' };
    const cell = res.stack && res.stack[0] && res.stack[0][1];
    const hex = typeof cell === 'string' ? cell : (cell && (cell.bytes || cell.hex)) || '0x0';
    let n = 0;
    try { n = Number(BigInt(String(hex).startsWith('0x') ? String(hex) : '0x' + String(hex))); } catch (_) { n = 0; }
    return { bal: n, via: 'toncenter' };
  }

  async _tonapiGet(pathname, allowNotFound) {
    let lastErr = null;
    for (let t = 0; t < Math.max(1, this.restKeys.length); t++) {
      const key = this.restKeys[this.restIdx % Math.max(1, this.restKeys.length)];
      this.restIdx++;
      try {
        const r = await axios.get(this.endpoints.tonapiRest + pathname, {
          headers: key ? { authorization: 'Bearer ' + key } : {},
          httpsAgent: this.agent, timeout: 6000, validateStatus: () => true,
        });
        if (r.status === 404 && allowNotFound) return { notFound: true };
        if (r.status === 404) return { balance: 0 };
        if (r.status === 429 || r.status === 403 || r.status >= 300) { lastErr = new Error('tonapi ' + r.status); continue; }
        return r.data;
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('tonapi unreachable');
  }

  // ---------- نمای پنل ----------
  _jobPublic(j, full) {
    const base = {
      id: j.id, walletId: j.walletId, version: j.version, kind: j.kind,
      asset: j.kind === 'jetton' ? (j.symbol || 'جتون') : (j.name || 'NFT'),
      symbol: j.symbol || null, name: j.name || null,
      state: j.state, attempts: j.attempts || 0,
      amount: j.amount || 0, balanceAtArm: j.balanceAtArm || 0,
      createdAt: j.createdAt, finishedAt: j.finishedAt || null,
      lastFiredAt: j.lastFiredAt || null, lastError: j.lastError || null,
      ownerFriendly: j.ownerFriendly || null,
      balanceNow: j.balanceNow !== undefined && j.balanceNow !== null ? j.balanceNow : null,
      firedOk: j.firedOk || 0, firedRl: j.firedRl || 0, firedErr: j.firedErr || 0,
    };
    if (full) { base.master = j.master; base.jettonWallet = j.jettonWallet; base.nft = j.nft; base.decimals = j.decimals; }
    return base;
  }

  summary() {
    const active = [...this.jobs.values()].map((j) => this._jobPublic(j, false));
    return {
      enabled: !!this.cfgW.enabled,
      activeCount: active.length,
      jobs: active,
      history: this.history.slice(-10),
    };
  }
}

module.exports = { WithdrawManager };
