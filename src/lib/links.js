/**
 * lib/links.js — ساخت لینک‌های قابل‌کلیک (TONviewer) که **واقعاً** باز می‌شوند
 *
 * باگ ۲۰۲۶-۱۲-۲۶: هش تراکنش از استریم به‌صورت base64 استاندارد می‌آید و شامل
 * `+` `/` `=` است. اگر همان رشته مستقیم در URL برود، مرورگر `/` را جداکننده می‌بیند
 * و `+` را فاصله ⇒ صفحهٔ «تراکنش پیدا نشد». TONviewer هش را به شکل **base64url**
 * (بدون padding) می‌خواهد.
 *
 * قاعده: هر ورودی (base64 یا hex یا base64url) → ۳۲ بایت → base64url.
 */
const { Address } = require('@ton/core');

/** هش تراکنش (base64/hex/base64url) → رشتهٔ base64url بدون padding */
function b64url(hash) {
  const h = String(hash == null ? '' : hash).trim();
  if (!h) return '';
  try {
    if (/^[0-9a-fA-F]{64}$/.test(h)) return Buffer.from(h, 'hex').toString('base64url');
    //  base64url → base64 استاندارد، بعد دیکد
    let b = h.replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    const buf = Buffer.from(b, 'base64');
    if (buf.length === 32) return buf.toString('base64url');
    //  طول عجیب: همان نرمال‌سازی متنی
    return h.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  } catch (e) {
    return h.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }
}

/** لینک تراکنش در TONviewer */
function txLink(net, hash) {
  const v = b64url(hash);
  if (!v) return '';
  return `https://${net === 'mainnet' ? '' : 'testnet.'}tonviewer.com/transaction/${v}`;
}

/** آدرس raw/friendly → friendly قابل‌کلیک (bounceable، همان شبکه) */
function friendly(net, addr) {
  const a = String(addr == null ? '' : addr).trim();
  if (!a) return '';
  try { return Address.parse(a).toString({ bounceable: true, testOnly: net !== 'mainnet' }); } catch (e) { return a; }
}

/** لینک آدرس در TONviewer */
function addrLink(net, addr) {
  const f = friendly(net, addr);
  if (!f) return '';
  return `https://${net === 'mainnet' ? '' : 'testnet.'}tonviewer.com/${f}`;
}

/** کوتاه‌شده برای متن لاگ */
function short(addr, n = 8) {
  const a = String(addr == null ? '' : addr);
  if (a.length <= n * 2 + 1) return a;
  return `${a.slice(0, n)}…${a.slice(-4)}`;
}

module.exports = { b64url, txLink, addrLink, friendly, short };
