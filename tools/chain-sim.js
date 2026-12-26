#!/usr/bin/env node
/**
 * tools/chain-sim.js — «زنجیرهٔ تقلبی» برای اجرای واقعی برنامه بدون شبکهٔ TON
 *
 * چرا: تست دقیق منطق seqno روی تست‌نت کند و غیرقابل‌تکرار است. این‌جا فقط *قوانین*
 * زنجیره پیاده شده و خودِ برنامه (src/watchtower.js) روی آن اجرا می‌شود:
 *   • حساب ناموجود + پیام بدون stateInit        ⇒ 406 «Failed to unpack account state»
 *   • حساب ناموجود + پیام با stateInit          ⇒ deploy با seqno=0 (seqno بدنه باید 0 باشد)
 *   • حساب فعال: seqno بدنه ≠ seqno زنجیره      ⇒ 406 با exitcode=33
 *   • sendMode 162 (=128+32+2) بعد از موفقیت    ⇒ حساب نابود می‌شود، seqno=0
 *   • sendMode 128 بعد از موفقیت                ⇒ کل موجودی می‌رود، حساب زنده، seqno+1
 *   • موجودی کمتر از ۰٫۰۰۰۵ TON                ⇒ 406 با exitcode=-13 (gas نیست)
 *
 * اجرا:  node tools/chain-sim.js            (پیش‌فرض 162)
 *        SIM_MODE=128 SIM_PORT=19101 node tools/chain-sim.js
 *
 * این فایل بخشی از مسیر اجرای برنامه نیست؛ فقط ابزار تست است.
 */
'use strict';
const http = require('http');
const { WebSocketServer } = require('ws');
const { Address, Cell, loadMessage, loadMessageRelaxed } = require('@ton/core');

const PORT = Number(process.env.SIM_PORT || 19100);
const MODE = process.env.SIM_MODE ? Number(process.env.SIM_MODE) : 162;
const state = new Map();   // hex(بدون 0:) -> {deployed, balance, seqno, outs:[]}
const sockets = new Set();
const rejects = [];
const reqlog = [];
let msgSeq = 0;

/** آدرس friendly یا raw را به raw نرمال می‌کند */
function norm(a) {
  try {
    if (a == null) return '';
    if (typeof a === 'string') return Address.parse(a).toRawString();
    if (typeof a.toRawString === 'function') return a.toRawString();
    return String(a);
  } catch (e) { return String(a); }
}
const key = (a) => norm(a).replace(/^0:/, '').toLowerCase();
const hex = (h) => String(h).toLowerCase();

function acc(a) {
  const k = key(a);
  if (!state.has(k)) state.set(k, { deployed: false, balance: 0, seqno: 0, outs: [] });
  return state.get(k);
}
function reject(code, why) {
  rejects.push({ code, why: String(why).slice(0, 140) });
  if (rejects.length > 40) rejects.shift();
}
function publish(tx) {
  const payload = JSON.stringify({ type: 'transactions', finality: 'finalized', data: [tx] });
  for (const ws of sockets) { try { ws.send(payload); } catch (e) {} }
}

/** واریز به آدرس (بدون deploy — مثل یک internal message ساده) */
function deposit(raw, ton) {
  const a = acc(raw);
  a.balance += Math.round(ton * 1e9);
  publish({
    account: '0:' + key(raw), utime: Math.floor(Date.now() / 1000),
    hash: 'dep' + (++msgSeq), lt: String(1000 + msgSeq),
    in_msg: { source: '0:' + 'a'.repeat(64), destination: '0:' + key(raw), value: Math.round(ton * 1e9) },
    out_msgs: [],
  });
  return a;
}

/** پردازش sendBoc با قوانین بالا */
function sendBoc(bocB64) {
  let msg;
  try { msg = loadMessage(Cell.fromBase64(bocB64).beginParse()); }
  catch (e) { reject(500, 'bad boc: ' + e.message); return { status: 500, body: { ok: false, error: 'bad boc: ' + e.message } }; }
  const dest = msg.info.dest ? norm(msg.info.dest) : null;
  if (!dest) { reject(400, 'no dest: ' + msg.info.type); return { status: 400, body: { ok: false, error: 'no dest' } }; }
  const a = acc(dest);

  //  چیدمان بدنهٔ کیف‌پول: signature(512) | wallet_id(32) | valid_until(32) | seqno(32) | ref(msg)
  let bodySeqno = null, outDest = null, outValue = 0;
  try {
    const ds = msg.body.beginParse();
    ds.skip(512); ds.loadUint(32); ds.loadUint(32);
    bodySeqno = ds.loadUint(32);
    if (ds.remainingBits > 0 && ds.remainingRefs > 0) {
      const inner = loadMessageRelaxed(ds.loadRef().beginParse());
      outDest = inner.info.dest ? norm(inner.info.dest) : null;
      outValue = Number(inner.info.value.coins || 0n);
    }
  } catch (e) { /* شاید فقط deploy */ }
  const hasInit = !!msg.init;

  if (a.balance < 500000) {
    reject(406, 'no-funds bal=' + a.balance + ' ' + key(dest));
    return { status: 406, body: { error: `lite server error, code -701: cannot apply external message to current state : inbound external message rejected by transaction ${key(dest).toUpperCase()}:\nexitcode=-13, steps=0, gas_used=0` } };
  }
  if (!a.deployed && !hasInit) {
    reject(406, 'no-init ' + key(dest) + ' bal=' + a.balance + ' seqno_in_body=' + bodySeqno);
    return { status: 406, body: { error: 'lite server error, code 0: cannot apply external message to current state : Failed to unpack account state' } };
  }
  if (!a.deployed && hasInit) {
    if (bodySeqno !== 0) {
      reject(406, 'init-but-seqno=' + bodySeqno + ' ' + key(dest));
      return { status: 406, body: { error: `lite server error, code 0: cannot apply external message to current state : inbound external message rejected by transaction ${key(dest).toUpperCase()}:\nexitcode=33, steps=0, gas_used=0` } };
    }
    a.deployed = true; a.seqno = 0;
  } else if (bodySeqno !== a.seqno) {
    reject(406, 'stale seqno body=' + bodySeqno + ' chain=' + a.seqno + ' ' + key(dest));
    return { status: 406, body: { error: `lite server error, code -701: cannot apply external message to current state : inbound external message rejected by transaction ${key(dest).toUpperCase()}:\nexitcode=33, steps=0, gas_used=0` } };
  }

  a.seqno += 1;
  if (outDest) {
    const d = acc(outDest);
    const send = (MODE & 128) ? a.balance : Math.min(outValue, a.balance);
    d.balance += send;
    a.balance -= send;
    a.outs.push({ dest: outDest, value: send, ts: Date.now(), hash: 'tx' + (++msgSeq) });
  }
  //  ۱۶۲ ⇒ نابودی حساب؛ ۱۲۸ ⇒ حساب زنده می‌ماند و seqno جلو می‌رود
  if (MODE & 32) { a.deployed = false; a.seqno = 0; a.balance = 0; }

  publish({
    account: '0:' + key(dest), utime: Math.floor(Date.now() / 1000),
    hash: 'tx' + (++msgSeq), lt: String(2000 + msgSeq),
    in_msg: null,
    out_msgs: a.outs.slice(-1).map((o) => ({ destination: o.dest, value: o.value })),
  });
  return { status: 200, body: { ok: true, result: { '@type': 'ok' } } };
}

const server = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => {
    const url = req.url.split('?')[0];
    reqlog.push({ m: req.method, url, len: b.length });
    if (reqlog.length > 80) reqlog.shift();
    const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

    if (url === '/api/v2/jsonRPC') {
      let j = {}; try { j = JSON.parse(b || '{}'); } catch (e) {}
      const p = j.params || {};
      reqlog.push({ rpc: j.method, addr: p.address, bocLen: String(p.boc || '').length });
      if (j.method === 'sendBoc') { const r = sendBoc(p.boc); return json(r.status, r.body); }
      if (j.method === 'runGetMethod') {
        const a = acc(p.address);
        if (!a.deployed) return json(200, { ok: true, result: { exit_code: -13, stack: [] } });
        return json(200, { ok: true, result: { exit_code: 0, stack: [['num', '0x' + a.seqno.toString(16)]] } });
      }
      if (j.method === 'getWalletInformation' || j.method === 'getAddressInformation') {
        const a = acc(p.address);
        return json(200, { ok: true, result: {
          wallet: a.deployed, balance: '0x' + a.balance.toString(16),
          account_state: a.deployed ? 'active' : (a.balance > 0 ? 'uninit' : 'nonexist'),
          seqno: a.deployed ? a.seqno : 0, wallet_id: 698983191, wallet_type: 'wallet v4 r2',
        } });
      }
      return json(200, { ok: false, error: 'unknown method ' + j.method });
    }
    if (url === '/v2/blockchain/message') { const r = sendBoc((JSON.parse(b || '{}')).boc); return json(r.status, r.body); }
    if (url === '/api/v2/getTransactions') {
      const q = new URLSearchParams(req.url.split('?')[1] || '');
      const a = acc(q.get('address') || '');
      const txs = a.outs.map((o, i) => ({
        utime: Math.floor(o.ts / 1000), transaction_id: { hash: o.hash, lt: String(i) },
        out_msgs: [{ destination: '0:' + key(o.dest), value: String(o.value) }],
      }));
      return json(200, { ok: true, result: txs });
    }
    const m = /^\/v2\/accounts\/(.+)$/.exec(url);
    if (m) {
      const a = acc(decodeURIComponent(m[1]));
      if (!a.deployed && a.balance === 0) return json(404, { error: 'entity not found' });
      return json(200, { balance: String(a.balance), status: a.deployed ? 'active' : 'uninit' });
    }
    if (url === '/__log') return json(200, { mode: MODE, rejects, reqlog });
    if (url === '/__state') {
      const out = {};
      for (const [k, v] of state) out[k] = { deployed: v.deployed, balance: v.balance, seqno: v.seqno, outs: v.outs.length };
      return json(200, out);
    }
    if (url === '/__rival') {
      //  شبیه‌سازی «رقیب برد»: موجودی به یک آدرس غریبه می‌رود و تراکنش خروجی منتشر می‌شود
      const q = new URLSearchParams(req.url.split('?')[1] || '');
      const a = acc(q.get('addr'));
      const to = q.get('to') || ('0:' + 'ee'.repeat(32));
      const val = a.balance;
      a.balance = 0;
      a.deployed = false;
      a.seqno = 0;
      a.outs.push({ dest: to, value: val, ts: Date.now(), hash: 'rv' + (++msgSeq) });
      publish({
        account: '0:' + key(q.get('addr')), utime: Math.floor(Date.now() / 1000),
        hash: 'rv' + (++msgSeq), lt: String(3000 + msgSeq), in_msg: null,
        out_msgs: [{ destination: to, value: val }],
      });
      return json(200, { ok: true, to, value: val });
    }
    if (url === '/__deposit') {
      const q = new URLSearchParams(req.url.split('?')[1] || '');
      const a = deposit(q.get('addr'), Number(q.get('ton') || 0.01));
      //  drain=1 ⇒ همان لحظه «رقیب» موجودی را به یک آدرس غریبه می‌برد (سناریوی باخت)
      if (q.get('drain')) {
        const to = q.get('to') || ('0:' + 'ee'.repeat(32));
        const val = a.balance;
        a.balance = 0; a.deployed = false; a.seqno = 0;
        a.outs.push({ dest: to, value: val, ts: Date.now(), hash: 'rv' + (++msgSeq) });
        publish({
          account: '0:' + key(q.get('addr')), utime: Math.floor(Date.now() / 1000),
          hash: 'rv' + (++msgSeq), lt: String(3000 + msgSeq), in_msg: null,
          out_msgs: [{ destination: to, value: val }],
        });
      }
      return json(200, { ok: true, deployed: a.deployed, balance: a.balance, seqno: a.seqno });
    }
    if (url === '/healthz' || url === '/v2/status') return json(200, { ok: true });
    return json(404, { error: 'not found ' + url });
  });
});

const wss = new WebSocketServer({ server, path: '/streaming' });
wss.on('connection', (ws) => {
  sockets.add(ws);
  ws.on('message', (m) => {
    let j = null; try { j = JSON.parse(String(m)); } catch (e) {}
    if (j && j.operation === 'subscribe') ws.send(JSON.stringify({ id: j.id, ok: true, type: 'subscribed' }));
  });
  ws.on('close', () => sockets.delete(ws));
  ws.on('error', () => sockets.delete(ws));
});

server.listen(PORT, '0.0.0.0', () => console.log(`SIM up on ${PORT} mode=${MODE} (jsonRPC + tonapi + ws /streaming)`));
module.exports = { deposit, acc, state, port: PORT };
