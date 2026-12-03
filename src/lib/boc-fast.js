/**
 * lib/boc-fast.js — پارس فوق‌سریع مقصدِ پیام داخلی از BOC (مسیر مبهم ممپول)
 * پیام external (اکوی خود ربات) بیت صفرش ۱ است => null => نادیده.
 * این کد همان منطق اثبات‌شدهٔ V1 است — فقط جدا شده تا وابستگی سبک بماند.
 */
const TonWeb = require('tonweb');

async function parseDepositDest(bocBase64) {
  try {
    const cells = TonWeb.boc.Cell.fromBoc(bocBase64);
    if (!cells || !cells.length) return null;
    const root = cells[0];
    if (!root.refs.length) return null;
    const order = root.refs[root.refs.length - 1];
    if (!order.refs.length) return null;
    const msg = order.refs[0];
    const bits = msg.bits;
    if (bits.length < 300) return null;
    if (bits.get(0) !== 0) return null; // external => اکوی خودمان
    const srcTag = (bits.get(4) ? 2 : 0) | (bits.get(5) ? 1 : 0);
    if (srcTag !== 2) return null;
    const dTag = (bits.get(275) ? 2 : 0) | (bits.get(276) ? 1 : 0);
    if (dTag !== 2) return null;
    const bytes = new Uint8Array(32);
    for (let b = 0; b < 32; b++) {
      let v = 0;
      for (let j = 0; j < 8; j++) v = (v << 1) | bits.get(286 + b * 8 + j);
      bytes[b] = v;
    }
    return TonWeb.utils.bytesToHex(bytes);
  } catch (e) { return null; }
}

function addressHash(str) {
  const a = new TonWeb.Address(str);
  return a.toString(false, false, false).split(':')[1].toLowerCase();
}

module.exports = { parseDepositDest, addressHash };
