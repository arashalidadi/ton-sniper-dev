/**
 * tools/fund-wallets.js — خزانهٔ تست → شارژ آدرس‌های ولت‌های تحت نظارت (ابزار تست)
 *
 * اجرا:
 *   node tools/fund-wallets.js --to W1.v4 --amount 0.02            # یک آدرس
 *   node tools/fund-wallets.js --to all.v4 --amount 0.02           # v4 همهٔ ولت‌ها
 *   node tools/fund-wallets.js --to all.v5 --amount 0.02           # v5 همهٔ ولت‌ها (حتی ۱۲ کلمه‌ای)
 *   node tools/fund-wallets.js --to all.all --amount 0.02          # هر سه نسخه همهٔ ولت‌ها
 *   node tools/fund-wallets.js --to W5.v5,W1.v4 --amount 0.02      # ترکیبی
 *   node tools/fund-wallets.js --to RAW:0:abc... --amount 0.02     # آدرس خام دلخواه
 *   اختیاری: --net testnet|mainnet (پیش‌فرض از MODE در config)
 *
 * هر ارسال در logs/fund-log.jsonl ثبت می‌شود (برای ابزار analyze-run).
 * ارسال با چرخش کلید و endpoint چرخشی (RpcPool)؛ در تست‌نت تا ۳ تلاش با seqno تازه.
 */
const fs = require('fs');
const path = require('path');
const TonWeb = require('tonweb');
const cfg = require('../config');
const { deriveAddresses } = require('../src/lib/boc');
const { RpcPool } = require('../src/lib/rpc');

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : def;
}

const NET = (arg('--net', cfg.NETWORK)).toLowerCase();
const AMOUNT = arg('--amount', '0.02');
const TO = arg('--to', 'all.v4');
const EXPLORER = NET === 'testnet'
  ? (h) => `https://testnet.tonscan.org/tx/${h}`
  : (h) => `https://tonscan.org/tx/${h}`;

const logj = (() => {
  const f = path.join(__dirname, '..', 'logs', 'fund-log.jsonl');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const s = fs.createWriteStream(f, { flags: 'a' });
  return { write: (o) => { try { s.write(JSON.stringify(o) + '\n'); } catch (e) {} } };
})();

const rpc = new RpcPool({
  net: NET,
  endpoints: cfg.ENDPOINTS[NET],
  tonapiKeys: cfg.TONAPI_KEYS.filter((k) => k.caps && k.caps[NET]).map((k) => ({ id: k.id, key: k.key, caps: k.caps })),
  toncenterKeys: cfg.TONCENTER_KEYS.filter((k) => k.net === 'both' || k.net === NET).map((k) => ({ id: k.id, key: k.key, caps: k.caps })),
});

(async () => {
  const tw = new TonWeb(new TonWeb.HttpProvider(cfg.ENDPOINTS[NET].toncenterRPC, {}));
  const fund = await deriveAddresses({ mnemonic: cfg.TREASURY.mnemonic, net: NET });
  const fw = new (tw.wallet.all['v4R2'])(tw.provider, { publicKey: fund.key.publicKey });
  const fAddr = (await fw.getAddress()).toString(false, false, false);
  const { mnemonicToKeyPair } = require('tonweb-mnemonic');
  const fk = await mnemonicToKeyPair(cfg.TREASURY.mnemonic.split(' '));

  const info = await rpc.accInfo(fAddr);
  const bal = info.balance / 1e9;
  console.log(`خزانه ${fAddr} — موجودی ${bal.toFixed(4)} TON (شبکهٔ ${NET})`);
  if (bal < parseFloat(AMOUNT) * 1.1) { console.log('✗ موجودی خزانه کافی نیست'); process.exit(1); }

  // انتخاب مقصدها
  const targets = [];
  if (TO.startsWith('RAW:')) {
    targets.push({ walletId: 'RAW', version: 'x', raw: TO.slice(4), friendly: TO.slice(4) });
  } else {
    const [who, ver] = TO.split('.');
    for (const w of cfg.WALLETS) {
      if (who !== 'all' && who.toUpperCase() !== w.id.toUpperCase()) continue;
      const { addresses } = await deriveAddresses({ mnemonic: w.mnemonic, net: NET });
      const vers = ver === 'all' ? ['v3R1', 'v3R2', 'v4R2', 'v5R1'] : [ver === 'v3' ? 'v3R2' : ver === 'v3r1' ? 'v3R1' : ver === 'v4' ? 'v4R2' : 'v5R1'];
      for (const v of vers) targets.push({ walletId: w.id, version: v, raw: addresses[v].raw, friendly: addresses[v].friendly });
    }
  }
  if (!targets.length) { console.log('✗ مقصدی پیدا نشد'); process.exit(1); }
  console.log(`شارژ ${targets.length} آدرس با ${AMOUNT} TON هرکدام...`);

  const value = TonWeb.utils.toNano(AMOUNT);

  async function seqnoOf() { return rpc.seqno(fAddr); }

  /** صبر برای ثبت تراکنش: seqno خزانه باید افزایش یابد */
  async function waitSeqno(before, timeoutMs) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      await new Promise((r) => setTimeout(r, 1500));
      const s = await seqnoOf();
      if (s > before) return s;
    }
    return null;
  }

  /** ارسال با تلاش مجدد و endpoint چرخشی؛ تست‌نت گاهی پیام را بی‌صدا می‌اندازد */
  async function sendWithRetry(t) {
    let sentTs = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      const seq = await seqnoOf();
      const comment = `fund-${t.walletId}-${t.version}-${Date.now()}-${attempt}`;
      const q = fw.methods.transfer({
        secretKey: fk.secretKey,
        toAddress: t.raw,
        amount: value,
        seqno: seq,
        payload: comment,
        sendMode: 3,
      });
      const query = await q.getQuery();
      const boc = TonWeb.utils.bytesToBase64(await query.toBoc(false));
      const hash = TonWeb.utils.bytesToHex(await query.hash());
      sentTs = Date.now();
      try {
        await rpc.sendBoc(boc);
      } catch (e) {
        console.log(`   تلاش ${attempt + 1}: ارسال خطا داد — ${String((e && (e.message || e)) || e).slice(0, 100)}`);
        continue;
      }
      const ok = await waitSeqno(seq, 40000);
      if (ok !== null) return { hash, comment, sentTs };
      console.log(`   تلاش ${attempt + 1}: پیام ثبت نشد (شاید انقضا شد) — تلاش بعدی با seqno تازه`);
    }
    return null;
  }

  for (const t of targets) {
    try {
      const res = await sendWithRetry(t);
      if (!res) { console.log(`✗ ${t.walletId}/${t.version}: بعد از ۳ تلاش ثبت نشد`); continue; }
      logj.write({ type: 'fund', net: NET, ts: res.sentTs || Date.now(), to: t.walletId + '.' + t.version, raw: t.raw, amount: AMOUNT, hash: res.hash, comment: res.comment });
      console.log(`✓ ${t.walletId}/${t.version} → ${AMOUNT} TON  hash=${res.hash.slice(0, 16)}…  ${EXPLORER(res.hash)}`);
    } catch (e) {
      console.log(`✗ ${t.walletId}/${t.version}: ${String((e && (e.message || e)) || e).slice(0, 120)}`);
    }
  }
  const after = await rpc.accInfo(fAddr);
  console.log(`تمام شد. موجودی خزانه: ${(after.balance / 1e9).toFixed(4)} TON`);
})();
