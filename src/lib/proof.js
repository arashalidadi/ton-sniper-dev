/**
 * lib/proof.js — «آیا واقعاً برداشت شد؟» — اثبات از تراکنش، نه از موجودی
 *
 * باگ واقعی ۲۰۲۶-۱۲ (گزارش کاربر: «بدون اینکه برداشتی انجام بشه بات گفت برداشت شد»):
 *   معیار موفقیت «موجودی ≤ گردوخاک» بود. برای ولت خالی، حساب nonexist/uninit، یا وقتی
 *   RPC موجودی ۰ برمی‌گرداند، این معیار **بی‌هیچ تراکنشی** درست می‌شد ⇒ پیام جعلیِ
 *   «✅ برداشت شد — مقصد …» می‌رفت.
 *
 * حالا معیار: یک پیام **خروجی** واقعی از همان آدرس به یکی از مقصدهای ما، با مقدار > ۰،
 * که زمانش بعد از لحظهٔ تشخیص باشد. منبع: حافظهٔ استریم (noteOut) یا یک درخواست
 * getTransactions — هر دو به همین تابع داده می‌شوند.
 *
 * هیچ‌جا throw نمی‌کند و هیچ درخواستی نمی‌زند (خالص و قابل تست).
 */
const { Address } = require('@ton/core');

/** هش آدرس (بخش بعد از «:») — raw و friendly هر دو پذیرفته می‌شوند */
function hashOf(a) {
  const t = String(a == null ? '' : a);
  if (t.includes(':')) return t.split(':')[1].toLowerCase();
  try { return Address.parse(t).hash.toString('hex'); } catch (e) { return t.toLowerCase(); }
}

/** دو آدرس یکسان‌اند؟ (raw/friendly/هر دو) */
function sameAddr(a, b) {
  const ha = hashOf(a), hb = hashOf(b);
  return !!ha && ha === hb;
}

/**
 * آیا شواهدی از برداشت به مقصد داریم؟
 * @param {object} st  رکورد حافظهٔ آدرس ({lastOut:{dest,value,ts,hash}})
 * @param {string[]} destRaws مقصدهای مجاز
 * @param {number} sinceMs حداقل زمان (ms) — معمولاً لحظهٔ تشخیص منهای حاشیه
 * @returns {null | {dest,value,ts,hash,src}}
 */
function proofFromState(st, destRaws, sinceMs) {
  const o = st && st.lastOut;
  if (!o || !o.dest) return null;
  const want = new Set((destRaws || []).filter(Boolean).map(hashOf));
  if (!want.has(hashOf(o.dest))) return null;
  if (!(Number(o.value || 0) > 0)) return null;
  if (Number(o.ts || 0) < Number(sinceMs || 0)) return null;
  return { dest: String(o.dest), value: Number(o.value), ts: Number(o.ts), hash: o.hash || null, src: 'stream' };
}

/** همان بررسی برای رکوردی که از زنجیره آمده ({dest,value,ts,hash}) */
function proofFromChain(rec, destRaws, sinceMs) {
  if (!rec || !rec.dest) return null;
  const want = new Set((destRaws || []).filter(Boolean).map(hashOf));
  if (!want.has(hashOf(rec.dest))) return null;
  if (!(Number(rec.value || 0) > 0)) return null;
  if (Number(rec.ts || 0) < Number(sinceMs || 0)) return null;
  return { dest: String(rec.dest), value: Number(rec.value), ts: Number(rec.ts), hash: rec.hash || null, src: 'chain' };
}

module.exports = { hashOf, sameAddr, proofFromState, proofFromChain };
