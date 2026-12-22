/**
 * tools/check-state.js — وضعیت زنجیره‌ای همهٔ ولت‌ها و مقصدها
 *
 * اجرا: node tools/check-state.js [--net testnet|mainnet]
 * خروجی: جدول موجودی/وضعیت/seqno برای هر (ولت × نسخه) + خزانه + مقصدهای pool
 */
const cfg = require('../config');
const { deriveAddresses } = require('../src/lib/boc');
const { RpcPool } = require('../src/lib/rpc');

const NET = (process.argv.includes('--net') ? process.argv[process.argv.indexOf('--net') + 1] : cfg.NETWORK).toLowerCase();
const rpc = new RpcPool({
  net: NET,
  endpoints: cfg.ENDPOINTS[NET],
  tonapiKeys: cfg.TONAPI_KEYS.filter((k) => k.caps && k.caps[NET]).map((k) => ({ id: k.id, key: k.key, caps: k.caps })),
  toncenterKeys: cfg.TONCENTER_KEYS.filter((k) => k.net === 'both' || k.net === NET).map((k) => ({ id: k.id, key: k.key, caps: k.caps })),
});
const TON = 1e9;

function pad(s, n) { return String(s).padEnd(n); }

(async () => {
  console.log(`═══ وضعیت زنجیره — ${NET} ═══`);
  const fund = await deriveAddresses({ mnemonic: cfg.TREASURY.mnemonic, net: NET });
  try {
    const t = await rpc.accInfo(fund.addresses.v4R2.raw);
    console.log(`${pad('TREASURY', 10)} v4=${fund.addresses.v4R2.friendly}`);
    console.log(`           موجودی=${(t.balance / TON).toFixed(4)} TON وضعیت=${t.status}`);
  } catch (e) { console.log('خزانه: ' + String(e.message).slice(0, 80)); }

  for (const w of cfg.WALLETS) {
    const { addresses } = await deriveAddresses({ mnemonic: w.mnemonic, net: NET });
    const lock = w.listen.filter((v) => !w.fire.includes(v));
    console.log(`${pad(w.id + (w.words === 12 ? ' (۱۲ک)' : ''), 10)} listen=[${w.listen.join(',')}] fire=[${w.fire.join(',')}]${lock.length ? ' فقط‌گوش:' + lock.join(',') : ''}`);
    for (const v of ['v3R1', 'v3R2', 'v4R2', 'v5R1']) {
      try {
        const info = await rpc.accInfo(addresses[v].raw);
        const seq = info.status === 'active' ? await rpc.seqno(addresses[v].raw) : 0;
        console.log(`  ${pad(v, 6)} ${addresses[v].friendly}  موجودی=${(info.balance / TON).toFixed(4)}  وضعیت=${info.status}  seqno=${seq}`);
      } catch (e) {
        console.log(`  ${pad(v, 6)} ${addresses[v].friendly}  خطا: ${String(e.message).slice(0, 60)}`);
      }
    }
  }

  if (cfg.DEST.mode === 'pool' && cfg.DEST.pool.length) {
    console.log(`── مقصدهای pool (${cfg.DEST.pool.length}) ──`);
    let sum = 0;
    for (const d of cfg.DEST.pool) {
      try {
        const info = await rpc.accInfo(d);
        sum += info.balance;
        console.log(`  ${d.slice(0, 18)}…  موجودی=${(info.balance / TON).toFixed(4)}  وضعیت=${info.status}`);
      } catch (e) { console.log(`  ${d.slice(0, 18)}… خطا`); }
    }
    console.log(`  جمع موجودی مقصدها: ${(sum / TON).toFixed(4)} TON`);
  }
})();
