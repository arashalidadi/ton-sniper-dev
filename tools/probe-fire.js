/**
 * probe-fire.js — تشخیص زندهٔ زنجیرهٔ شلیک (روی سرور، با node_modules خود ریپو)
 *  ۱) آدرس هر (ولت×نسخه) — تطبیق با آدرس گزارش کاربر
 *  ۲) seqno/balance زندهٔ هر ولت از دو سرویس (TONAPI + Toncenter REST/jsonRPC)
 *  ۳) تست قالب jsonRPC: runGetMethod با params آرایه و شیء — کدام خطا می‌دهد؟
 *  ۴) ساخت BOC تازه برای واریز ماندهٔ کاربر + شلیک «تکی» از هر دو سرویس با نمایش بدنهٔ پاسخ
 */
const axios = require('axios');
const cfg = require('/home/duna/wallet/ton-sniper-dev/config');
const { deriveAddresses, createBuilder } = require('/home/duna/wallet/ton-sniper-dev/src/lib/boc');

const NET = cfg.NETWORK;
const TC_RPC = NET === 'testnet' ? 'https://testnet.toncenter.com/api/v2/jsonRPC' : 'https://toncenter.com/api/v2/jsonRPC';
const TC_REST = NET === 'testnet' ? 'https://testnet.toncenter.com/api/v2' : 'https://toncenter.com/api/v2';
const TA = NET === 'testnet' ? 'https://testnet.tonapi.io/v2' : 'https://tonapi.io/v2';
const tcKey = cfg.TONCENTER_KEYS.filter(k => k.net === 'both' || k.net === NET)[0].key;
const taKeys = cfg.TONAPI_KEYS.map(k => k.key);

const USER_ADDR = '0QBHpi3H_6TnfhOVleW0okWJmjtq0_Al_Npwr13J6nRNOdGT';

(async () => {
  // ---------- ۱) آدرس‌ها ----------
  console.log('=== 1) آدرس‌ها ===');
  const info = [];
  for (const w of cfg.WALLETS) {
    const d = await deriveAddresses({ mnemonic: w.mnemonic, net: NET });
    for (const [v, a] of Object.entries(d.addresses)) {
      const match = a.friendly === USER_ADDR || a.friendly.replace(/-/g, '_') === USER_ADDR ? ' << آدرس گزارش کاربر' : '';
      console.log(`${w.id}|${v}  ${a.friendly}${match}`);
      info.push({ id: `${w.id}|${v}`, raw: a.raw, friendly: a.friendly });
    }
  }

  // ---------- ۲) وضعیت زندهٔ همهٔ آدرس‌ها ----------
  console.log('\n=== 2) seqno/balance زنده (TONAPI) ===');
  for (const it of info) {
    let s = '';
    for (const key of taKeys) {
      try {
        const r = await axios.get(`${TA}/blockchain/accounts/${it.raw}`, {
          headers: { authorization: 'Bearer ' + key }, timeout: 12000, validateStatus: () => true });
        if (r.status === 200) {
          const b = (Number(r.data.balance || 0) / 1e9).toFixed(4);
          s = `balance=${b} status=${r.data.status}`;
          break;
        }
        s = `HTTP ${r.status}`;
      } catch (e) { s = 'ERR ' + e.message.slice(0, 40); }
    }
    console.log(`${it.id.padEnd(9)} ${s}`);
  }

  // ---------- ۳) قالب jsonRPC ----------
  console.log('\n=== 3) قالب params در Toncenter jsonRPC (runGetMethod seqno روی W2|v4R2) ===');
  const target = info.find(i => i.id === 'W2|v4R2');
  const bodyArr = { id: 1, jsonrpc: '2.0', method: 'runGetMethod', params: [target.raw, 'seqno', []] };
  const bodyObj = { id: 1, jsonrpc: '2.0', method: 'runGetMethod', params: { address: target.raw, method: 'seqno', stack: [] } };
  for (const [label, body] of [['آرایه', bodyArr], ['شیء', bodyObj]]) {
    try {
      const r = await axios.post(TC_RPC, body, { headers: { 'X-API-Key': tcKey, 'content-type': 'application/json' }, timeout: 12000, validateStatus: () => true });
      console.log(`params ${label}: HTTP ${r.status} body=${JSON.stringify(r.data).slice(0, 220)}`);
    } catch (e) { console.log(`params ${label}: ERR ${e.message}`); }
  }

  // ---------- ۴) وضعیت زندهٔ هدف ----------
  console.log('\n=== 4) وضعیت زندهٔ W2|v4R2 ===');
  let seqno = 0, balance = 0;
  const r1 = await axios.post(TC_RPC, bodyObj, { headers: { 'X-API-Key': tcKey, 'content-type': 'application/json' }, timeout: 12000, validateStatus: () => true });
  try {
    const cell = r1.data.result.stack[0][1];
    seqno = parseInt(typeof cell === 'string' ? cell : cell.bytes, 16);
  } catch (e) { console.log('seqno parse fail:', JSON.stringify(r1.data).slice(0, 200)); }
  console.log(`seqno=${seqno}`);
  const r2 = await axios.get(`${TA}/blockchain/accounts/${target.raw}`, { headers: { authorization: 'Bearer ' + taKeys[0] }, timeout: 12000, validateStatus: () => true });
  balance = Number(r2.data.balance || 0);
  console.log(`balance=${(balance / 1e9).toFixed(6)} TON status=${r2.data.status}`);

  if (balance <= 1000000) { console.log('موجودی کم است — شلیک تست معنا ندارد. پایان.'); return; }

  // ---------- ۵) شلیک تکی BOC تازه ----------
  console.log('\n=== 5) شلیک تکی BOC تازه (sendMode 160 → خزانه) ===');
  const builder = await createBuilder({ mnemonic: cfg.WALLETS.find(w => w.id === 'W2').mnemonic, version: 'v4R2', net: NET });
  const destRaw = cfg.DEST.single;
  const b = await builder.build({ destRaw, comment: 'probe test' }, seqno);
  console.log(`BOC ساخته شد — seqno=${b.seqno} hash=${b.hash.slice(0, 16)}… len=${b.boc.length}`);
  console.log(`— TONAPI send …`);
  const rs1 = await axios.post(cfg.endpoints.tonapiSend, { boc: b.boc },
    { headers: { authorization: 'Bearer ' + taKeys[0], 'content-type': 'application/json' }, timeout: 15000, validateStatus: () => true });
  console.log(`TONAPI: HTTP ${rs1.status} body=${JSON.stringify(rs1.data).slice(0, 300)}`);
  if (rs1.status >= 300) {
    console.log('— Toncenter sendBoc (params شیء) …');
    const rs2 = await axios.post(cfg.endpoints.toncenterRPC, { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc: b.boc } },
      { headers: { 'X-API-Key': tcKey, 'content-type': 'application/json' }, timeout: 15000, validateStatus: () => true });
    console.log(`Toncenter: HTTP ${rs2.status} body=${JSON.stringify(rs2.data).slice(0, 300)}`);
    if (rs2.status >= 300) {
      console.log('— Toncenter sendBoc (params آرایه) …');
      const rs3 = await axios.post(cfg.endpoints.toncenterRPC, { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: [b.boc] },
        { headers: { 'X-API-Key': tcKey, 'content-type': 'application/json' }, timeout: 15000, validateStatus: () => true });
      console.log(`Toncenter(آرایه): HTTP ${rs3.status} body=${JSON.stringify(rs3.data).slice(0, 300)}`);
    }
  }
  console.log('\n=== پایان — ۵ ثانیه بعد موجودی را دوباره می‌گیریم ===');
  await new Promise(r => setTimeout(r, 5000));
  const r3 = await axios.get(`${TA}/blockchain/accounts/${target.raw}`, { headers: { authorization: 'Bearer ' + taKeys[0] }, timeout: 12000, validateStatus: () => true });
  console.log(`balance now=${(Number(r3.data.balance || 0) / 1e9).toFixed(6)} TON`);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
