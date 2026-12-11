/**
 * probe-seqno.js — اثبات باگ seqno حساب uninit + تست شلیک با seqno=0
 *  • runGetMethod روی حساب uninit: exit_code=-13 ولی stack یک «عدد» کهنه (seqnoِ قبل از نابودی) دارد
 *  • کد فعلی exit_code را چک نمی‌کند ⇒ استخر با seqno کهنه پر می‌شود ⇒ همهٔ شلیک‌ها 406/500
 *  • اثبات نهایی: BOC با seqno=0 (stateInit دار) شلیک می‌کنیم — باید deploy+برداشت موفق باشد
 */
const axios = require('axios');
const cfg = require('/home/duna/wallet/ton-sniper-dev/config');
const { deriveAddresses, createBuilder } = require('/home/duna/wallet/ton-sniper-dev/src/lib/boc');

const NET = cfg.NETWORK;
const TC_RPC = cfg.endpoints.toncenterRPC;
const TA = cfg.endpoints.tonapiRest;
const tcKey = cfg.TONCENTER_KEYS.filter(k => k.net === 'both' || k.net === NET)[0].key;
const taKeys = cfg.TONAPI_KEYS.map(k => k.key);

async function runSeqno(raw) {
  const r = await axios.post(TC_RPC, { id: 1, jsonrpc: '2.0', method: 'runGetMethod', params: { address: raw, method: 'seqno', stack: [] } },
    { headers: { 'X-API-Key': tcKey, 'content-type': 'application/json' }, timeout: 12000, validateStatus: () => true });
  const d = r.data || {};
  const st = d.result && d.result.stack && d.result.stack[0] && d.result.stack[0][1];
  const hex = typeof st === 'string' ? st : (st && st.bytes) || '';
  return { http: r.status, exit: d.result && d.result.exit_code, stackRaw: JSON.stringify(d.result && d.result.stack || []).slice(0, 60), parsed: parseInt(hex, 16) || 0 };
}

(async () => {
  console.log('=== runGetMethod seqno روی حساب‌های مختلف ===');
  for (const w of cfg.WALLETS) {
    const d = await deriveAddresses({ mnemonic: w.mnemonic, net: NET });
    for (const v of ['v4R2', 'v3R2', 'v3R1', 'v5R1']) {
      const raw = d.addresses[v].raw;
      let ta = '';
      try {
        const r = await axios.get(`${TA}/blockchain/accounts/${raw}`, { headers: { authorization: 'Bearer ' + taKeys[0] }, timeout: 10000, validateStatus: () => true });
        ta = r.status === 404 ? 'nonexist' : `${r.data.status} bal=${(Number(r.data.balance || 0) / 1e9).toFixed(3)}`;
      } catch (e) { ta = 'err'; }
      const s = await runSeqno(raw);
      console.log(`${w.id}|${v}  TONAPI=${ta.padEnd(20)} runGet: exit=${String(s.exit).padEnd(5)} stack=${s.stackRaw.padEnd(24)} کدِفعلی=${s.parsed} ${(!s.exit && s.parsed) ? '' : (s.exit ? '← باگ: صفر باید باشد' : '← درست')}`);
    }
  }

  console.log('\n=== اثبات نهایی: شلیک BOC با seqno=0 روی W2|v4R2 (0.1 TON ماندهٔ کاربر) ===');
  const w2 = cfg.WALLETS.find(w => w.id === 'W2');
  const b = await createBuilder({ mnemonic: w2.mnemonic, version: 'v4R2', net: NET });
  const item = await b.build({ destRaw: cfg.DEST.single, comment: 'sniper test' }, 0);
  console.log(`BOC seqno=0 ساخته شد hash=${item.hash.slice(0, 20)}…`);
  const r1 = await axios.post(cfg.endpoints.tonapiSend, { boc: item.boc },
    { headers: { authorization: 'Bearer ' + taKeys[0], 'content-type': 'application/json' }, timeout: 15000, validateStatus: () => true });
  console.log(`TONAPI: HTTP ${r1.status} body=${JSON.stringify(r1.data).slice(0, 260)}`);
  if (r1.status >= 300) {
    const r2 = await axios.post(cfg.endpoints.toncenterRPC, { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc: item.boc } },
      { headers: { 'X-API-Key': tcKey, 'content-type': 'application/json' }, timeout: 15000, validateStatus: () => true });
    console.log(`Toncenter: HTTP ${r2.status} body=${JSON.stringify(r2.data).slice(0, 260)}`);
  }
  await new Promise(r => setTimeout(r, 6000));
  const r3 = await axios.get(`${TA}/blockchain/accounts/${item.seqno === 0 ? d2raw() : ''}`, { timeout: 10000, validateStatus: () => true }).catch(() => null);
  function d2raw() { return ''; }
  const d = await deriveAddresses({ mnemonic: w2.mnemonic, net: NET });
  const r4 = await axios.get(`${TA}/blockchain/accounts/${d.addresses.v4R2.raw}`, { headers: { authorization: 'Bearer ' + taKeys[0] }, timeout: 10000, validateStatus: () => true });
  console.log(`بعد از شلیک: status=${r4.data && r4.data.status} bal=${((Number(r4.data && r4.data.balance) || 0) / 1e9).toFixed(6)}`);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
