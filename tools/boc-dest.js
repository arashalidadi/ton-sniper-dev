/**
 * tools/boc-dest.js — برداشت هشِ مقصد از یک BOC واقعی (فقط برای اثبات/ابزار، نه مسیر داغ)
 *
 * چرا این فایل؟ src/lib/boc-fast.js#parseDepositDest مخصوص «پیام external-in ممپول»
 * است (آفست‌های ثابت) و روی BOC ساخته‌شده توسط wallet روش کار نمی‌کند و null می‌دهد.
 * اینجا کل درخت BOC پیمایش می‌شود و از هر سلولِ int_msg_info (بیت صفر = ۰) هر چهار
 * چیدمانِ ممکنِ آدرس مقصد خوانده و به‌عنوان «نامزد» برگردانده می‌شود؛ اگر هشِ مقصدِ
 * موردانتظار در این مجموعه باشد، یعنی مقصد واقعاً داخل بایت‌های BOC امضاشده است.
 */
const TonWeb = require('tonweb');

/** @returns {Set<string>} هش‌های ۶۴hex نامزدِ مقصد */
function destHashesIn(bocBase64) {
  const hex = Buffer.from(bocBase64, 'base64').toString('hex');
  const roots = TonWeb.boc.Cell.fromBoc(hex);
  const out = new Set();
  const walk = (cell) => {
    const bits = cell.bits;
    // int_msg_info$0 → بیت ۰ صفر است (get بولین برمی‌گرداند)
    if (bits.length >= 300 && !bits.get(0)) {
      for (const off of [282, 17, 274, 286]) {
        let ok = true;
        const bytes = [];
        for (let b = 0; b < 32 && ok; b++) {
          let v = 0;
          for (let j = 0; j < 8; j++) {
            if (off + b * 8 + j >= bits.length) { ok = false; break; }
            v = (v << 1) | bits.get(off + b * 8 + j);
          }
          if (ok) bytes.push(v);
        }
        if (ok) out.add(Buffer.from(bytes).toString('hex'));
      }
    }
    cell.refs.forEach(walk);
  };
  roots.forEach(walk);
  return out;
}

/** هش ۶۴hex یک آدرس RAW یا friendly */
function hashOf(addr) {
  return new TonWeb.Address(addr).toString(false, false, false).split(':')[1].toLowerCase();
}

/** فرم friendly با پرچم bounceable/non-bounceable درست */
function friendly(addr, bounceable = true) {
  return new TonWeb.Address(addr).toString(true, true, bounceable).replace(/\./g, '');
}

module.exports = { destHashesIn, hashOf, friendly };
