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
const crypto = require('crypto');

// ---------- امضای بومی (OpenSSL) به‌جای tweetnaclِ جاوااسکریپت ----------
// اندازه‌گیری: هر امضای ed25519 با tweetnacl ≈ ۵٫۶ms، با OpenSSL ≈ ۰٫۰۵ms (۱۰۰×).
// چون هر BOC یک امضای تازه لازم دارد، این تنها گلوگاه واقعی «پر شدن استخر» بود:
// ۱۱۱ استخر × ۳۴۰ BOC با ۵٫۶ms ≈ ۳۵ دقیقه CPU ⇒ هیچ استخری ready نمی‌شد (pools=0/…) و
// همهٔ شلیک‌ها «استخر خالی» می‌خوردند؛ ضمناً فشار GC کانتینر ۱GB را OOM می‌کرد.
// امنیت: اگر امضای بومی بایت‌به‌بایت با tweetnacl یکی نباشد، بی‌سروصدا به tweetnacl برمی‌گردیم.
const ED_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const _edKeys = new Map();
function _edPrivate(sk) {
  const id = Buffer.from(sk).toString('hex');
  if (_edKeys.has(id)) return _edKeys.get(id);
  let out = null;
  try {
    out = crypto.createPrivateKey({ key: Buffer.concat([ED_PKCS8, Buffer.from(sk.slice(0, 32))]), format: 'der', type: 'pkcs8' });
  } catch (e) { out = null; }
  _edKeys.set(id, out);
  return out;
}
let _nativeSign = null; // null = امتحان‌نشده | true = فعال | false = غیرفعال
function installNativeSign(secretKey) {
  if (_nativeSign !== null) return _nativeSign;
  try {
    const nacl = require('tweetnacl');
    const orig = nacl.sign.detached;
    const patched = function (msg, sk) {
      if (!sk || sk.length !== 64) return orig(msg, sk);
      const key = _edPrivate(sk);
      if (!key) return orig(msg, sk);
      return crypto.sign(null, Buffer.from(msg), key);
    };
    const probe = Buffer.from('ton-sniper native-sign probe');
    const a = Buffer.from(orig(probe, secretKey));
    const b = Buffer.from(patched(probe, secretKey));
    if (a.length !== b.length || !a.equals(b)) { _nativeSign = false; console.log('  ⚠ امضای بومی تأیید نشد — tweetnacl می‌ماند'); return false; }
    nacl.sign.detached = patched;   // TonWeb دقیقاً همین شیء را صدا می‌زند
    _nativeSign = true;
    console.log('  ✓ امضای بومی ed25519 فعال (≈۱۰۰× سریع‌تر از tweetnacl)');
  } catch (e) { _nativeSign = false; }
  return _nativeSign;
}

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
async function createBuilder({ mnemonic, version, net, nativeSign, sendMode }) {
  const key = await keyPairOf(mnemonic);
  if (nativeSign !== false) installNativeSign(key.secretKey);
  // ۱۶۲ = ۱۲۸ (کل موجودی) + ۳۲ (نابودی حساب صفر) + ۲ (نادیده‌گرفتن خطای فاز اکشن).
  // بیت ۲ همان چیزی است که کدهای قدیمیِ کاربر داشتند و باعث می‌شود تراکنش حتی وقتی
  // مقصد پیام را برنمی‌گرداند/خطا می‌دهد، موفق باشد. اگر تنظیم نشده باشد، ۱۶۰ می‌ماند.
  const SEND_MODE = Number.isFinite(sendMode) ? sendMode : 128 + 32;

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
        sendMode: SEND_MODE,
        expireAt: Math.floor(Date.now() / 1e3) + BOC_VALID_SEC, // اعتبار طولانی — استخر پر می‌ماند
      });
      const query = await q.getQuery();
      return {
        // رشتهٔ «تخت» (Buffer) — نه cons-string؛ اندازه‌گیری: هر BOC به‌جای ~۴۲KB
        // فقط ~۲KB حافظه می‌گیرد. با ۱۱۱ استخر × چندهزار BOC همین یک خط تفاوتِ
        // OOM شدن و نشدنِ کانتینر ۱GB است.
        boc: Buffer.from(await query.toBoc(false)).toString('base64'),
        hash: Buffer.from(await query.hash()).toString('hex'),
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
        sendMode: SEND_MODE,
        messages: [internal({ to: Address.parseRaw(destRaw), value: toNano('0.01'), bounce: false, body: comment })],
      });
      // پیام external با stateInit وقتی اکانت هنوز دیپلوی نشده (seqno=0)
      const ext = external({ to: wallet.address, init: seqno === 0 ? wallet.init : null, body });
      const cell = beginCell().store(storeMessage(ext)).endCell();
      return {
        boc: Buffer.from(cell.toBoc()).toString('base64'),
        hash: Buffer.from(cell.hash()).toString('hex'),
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

module.exports = { installNativeSign, TONWEB_VERSIONS, createBuilder, deriveAddresses, keyPairOf, addressHash, TON };
