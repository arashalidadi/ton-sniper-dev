/**
 * lib/boc.js — سازندهٔ BOC برای هر (ولت × نسخه): v3R1/v3R2/v4R2 با tonweb، v5R1 با @ton/ton
 *
 * یافته‌های اثبات‌شدهٔ پروژه (لاگ + اجرای زنجیره‌ای):
 *  • سید ۱۲ یا ۲۴ کلمه‌ای فقط در «استخراج کلید» نقش دارد؛ ۱۲ کلمه‌ای با مسیر استاندارد
 *    BIP39 (@ton/crypto) و ۲۴ کلمه‌ای با الگوریتم TON (tonweb-mnemonic) — کلید حاصل
 *    با ولت‌های واقعی (Tonkeeper) یکسان است؛ W5 (۱۲ک) روی مین‌نت سه نسخه را کامل برداشت.
 *  • v5R1: walletId = networkGlobalId XOR context — دقیقاً مطابق规格 رسمی @ton/ton 15.1.0
 *    (پروانه: networkGlobalId مین‌نت −۲۳۹، تست‌نت −۳). W5/v5 روی مین‌نت برداشت شد ⇒ صحت.
 *  • seqno=0 (اکانت نابود/ناموجود): پیام stateInit دارد => هرگز منقضی نمی‌شود؛
 *    همان پیام هم‌زمان deploy + برداشت است.
 *  • seqno>0: پیام تا BOC_VALID_SEC (۶۰۰ ثانیه) اعتبار دارد → بازسازی دوره‌ای هر activeMs
 *    (۴۸۰ ثانیه — از config STABILITY.POOL.activeMs).
 *  • sendMode 128+32 (160): کل موجودی می‌رود و اکانت نابود می‌شود (مدل ولت همیشه‌خالی).
 *  • مقصد باید RAW باشد ("0:hex") تا bounce نشود.
 *  • کامنت و مقصد از «منبع» (source) هر بار تازه گرفته می‌شوند — نه در ساخت builder ثابت‌اند.
 */
const TonWeb = require('tonweb');
const { mnemonicToKeyPair } = require('tonweb-mnemonic');
const { mnemonicToPrivateKey } = require('@ton/crypto');
const { WalletContractV5R1 } = require('@ton/ton');
const { external, beginCell, storeMessage, internal, Address, toNano } = require('@ton/core');

const TON = 1e9;

/**
 * عمر پیام‌های استخر (ثانیه): پیام seqno>0 بعد از این مدت منقضی می‌شود.
 * قبلاً ۶۰ ثانیه بود و استخرها مجبور بودند هر ۴۰ ثانیه «همه» BOCها را دور بریزند
 * و از نو بسازند (۱۵ استخر × ۳۰۱ BOC ≈ ۶۰ ثانیه CPUِ خالص در هر موج — غیرممکن؛
 * استخرها هیچ‌وقت پر نمی‌شدند و چرخهٔ بی‌پایان بازسازی راه می‌افتاد).
 * حالا ۶۰۰ ثانیه اعتبار دارد و بازسازی هر ۴۸۰ ثانیه — CPU: ~۱۲٪ یک هسته.
 * روی اسنیپ اثری ندارد: شلیک لحظهٔ واریز است؛ اعتبارِ بیشتر فقط یعنی استخرِ آمادهٔ بیشتر.
 */
const BOC_VALID_SEC = 600;

/**
 * نسخه‌هایی که با tonweb ساخته می‌شوند (همان خانوادهٔ WalletV3/V4).
 * v3R1 هم پشتیبانی می‌شود: ساختار پیام/امضا یکسان است و فقط نسخهٔ قرارداد فرق دارد؛
 * TonWeb آن را در wallet.all.v3R1 دارد. (v3R1 قدیمی‌تر است و کارمزد/رفتارش مثل v3R2 است)
 */
const TONWEB_VERSIONS = ['v3R1', 'v3R2', 'v4R2'];

/** کلید از سید ۱۲/۲۴ کلمه‌ای — هر دو با الگوریتم استاندارد اکوسیستم TON */
async function keyPairOf(mnemonic) {
  const words = mnemonic.trim().split(/\s+/);
  if (words.length === 12) {
    const kp = await mnemonicToPrivateKey(words); // @ton/crypto — سید ۱۲ کلمه‌ای (BIP39)
    return { publicKey: Buffer.from(kp.publicKey), secretKey: Buffer.from(kp.secretKey) };
  }
  const kp = await mnemonicToKeyPair(words); // tonweb-mnemonic — سید ۲۴ کلمه‌ای (TON)
  return { publicKey: Buffer.from(kp.publicKey), secretKey: Buffer.from(kp.secretKey) };
}

/** آدرس همهٔ نسخه‌های پشتیبانی‌شده از یک سید — خروجی: {v3R1, v3R2, v4R2, v5R1} هرکدام {raw, friendly} */
async function deriveAddresses({ mnemonic, net }) {
  const key = await keyPairOf(mnemonic);
  const rpc = net === 'testnet'
    ? 'https://testnet.toncenter.com/api/v2/jsonRPC'
    : 'https://toncenter.com/api/v2/jsonRPC';
  const tw = new TonWeb(new TonWeb.HttpProvider(rpc, { apiKey: '-' }));
  const out = {};
  for (const v of TONWEB_VERSIONS) {
    const w = new (tw.wallet.all[v])(tw.provider, { publicKey: key.publicKey });
    const a = await w.getAddress();
    out[v] = { raw: a.toString(false, false, false), friendly: a.toString(true, true, net === 'testnet') };
  }
  const globalId = net === 'testnet' ? -3 : -239;
  const w5 = WalletContractV5R1.create({ workchain: 0, publicKey: key.publicKey, walletId: { networkGlobalId: globalId } });
  out.v5R1 = {
    raw: w5.address.toRawString(),
    friendly: w5.address.toString({ testOnly: net === 'testnet', bounceable: true, urlSafe: true }),
  };
  return { key, addresses: out };
}

/**
 * سازندهٔ BOC برای یک (ولت × نسخه). هر فراخوانی build یک BOC یکتا می‌سازد:
 * (مقصد × کامنت × فاصلهٔ نامرئی) از منبع سراسری می‌آید و با seqno ترکیب می‌شود.
 */
async function createBuilder({ mnemonic, version, net }) {
  const key = await keyPairOf(mnemonic);

  if (TONWEB_VERSIONS.includes(version)) {
    const rpc = net === 'testnet'
      ? 'https://testnet.toncenter.com/api/v2/jsonRPC'
      : 'https://toncenter.com/api/v2/jsonRPC';
    const tw = new TonWeb(new TonWeb.HttpProvider(rpc, { apiKey: '-' }));
    const wallet = new (tw.wallet.all[version])(tw.provider, { publicKey: key.publicKey });
    const address = await wallet.getAddress();
    async function build({ destRaw, comment }, seqno) {
      const q = wallet.methods.transfer({
        secretKey: key.secretKey,
        toAddress: destRaw,
        amount: toNano('0.01'), // با sendMode=160 بی‌اثر است؛ کل موجودی می‌رود
        seqno,
        payload: comment,
        sendMode: 128 + 32,
        expireAt: Math.floor(Date.now() / 1e3) + BOC_VALID_SEC, // اعتبار طولانی — استخر پر می‌ماند
      });
      const query = await q.getQuery();
      return {
        boc: TonWeb.utils.bytesToBase64(await query.toBoc(false)),
        hash: TonWeb.utils.bytesToHex(await query.hash()),
        comment,
        dest: destRaw,
        seqno,
      };
    }
    return { version, address: address.toString(false, false, false), build };
  }

  if (version === 'v5R1') {
    const globalId = net === 'testnet' ? -3 : -239;
    const wallet = WalletContractV5R1.create({ workchain: 0, publicKey: key.publicKey, walletId: { networkGlobalId: globalId } });
    async function build({ destRaw, comment }, seqno) {
      const body = wallet.createTransfer({
        seqno,
        timeout: Math.floor(Date.now() / 1e3) + BOC_VALID_SEC, // اعتبار ۶۰۰ ثانیه مثل v3/v4
        secretKey: key.secretKey,
        sendMode: 128 + 32,
        messages: [internal({ to: Address.parseRaw(destRaw), value: toNano('0.01'), bounce: false, body: comment })],
      });
      // پیام external با stateInit وقتی اکانت هنوز دیپلوی نشده (seqno=0)
      const ext = external({ to: wallet.address, init: seqno === 0 ? wallet.init : null, body });
      const cell = beginCell().store(storeMessage(ext)).endCell();
      return {
        boc: cell.toBoc().toString('base64'),
        hash: cell.hash().toString('hex'),
        comment,
        dest: destRaw,
        seqno,
      };
    }
    return { version, address: wallet.address.toRawString(), build };
  }

  throw new Error('نسخهٔ پشتیبانی‌نشده: ' + version);
}

/** هش ۲۵۶بیتی آدرس از هر فرمتی — مقایسهٔ قطعی */
function addressHash(str) {
  const a = new TonWeb.Address(str);
  return a.toString(false, false, false).split(':')[1].toLowerCase();
}

module.exports = { TONWEB_VERSIONS, createBuilder, deriveAddresses, keyPairOf, addressHash, TON };
