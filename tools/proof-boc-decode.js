/** proof-boc-decode.js — دیکود بایت‌سطح مقصد داخل BOC شلیک + دیکود آدرس کاربر */
const cfg = require('../config');
const { createBuilder } = require('../src/lib/boc');
const { CommentSource } = require('../src/lib/comments');
const TonWeb = require('tonweb');

function cellsBfs(bocBase64) {
  return TonWeb.boc.Cell.fromBoc(Buffer.from(bocBase64, 'base64').toString('hex'));
}
/** پیدا کردن سلول پیام داخلی (int_msg_info$0 → بیت۰=۰) و خواندن مقصد در دو چیدمان احتمالی */
function decodeInternalDest(bocBase64) {
  const roots = cellsBfs(bocBase64);
  const out = [];
  const walk = (cell, path) => {
    const bits = cell.bits;
    if (process.env.DBG) console.log('cell', path, 'bits:', bits.length, 'refs:', cell.refs.length, 'b0..3:', bits.get(0), bits.get(1), bits.get(2), bits.get(3));
    if (bits.length >= 300 && !bits.get(0)) { // بیت۰=۰ یعنی int_msg_info$0 — get() بولین برمی‌گرداند
      // چیدمان A: src کامل addr_std (تا بیت 270) → dest tag 271,272 hash 282..537
      // چیدمان B: src addr_none (2 بیت) → dest tag 6,7 hash 17..272
      for (const [name, off] of [['A(src-full)', 282], ['B(src-none)', 17], ['C', 274], ['D', 286]]) {
        const bytes = [];
        let ok = true;
        for (let b = 0; b < 32 && ok; b++) {
          let v = 0;
          for (let j = 0; j < 8; j++) {
            if (off + b * 8 + j >= bits.length) { ok = false; break; }
            v = (v << 1) | bits.get(off + b * 8 + j);
          }
          if (ok) bytes.push(v);
        }
        if (ok) out.push({ path, layout: name, hash: Buffer.from(bytes).toString('hex') });
      }
    }
    cell.refs.forEach((r, i) => walk(r, path + '>' + i));
  };
  roots.forEach((r, i) => walk(r, 'root' + i));
  return out;
}

(async () => {
  const raw = cfg.TREASURY.raw;
  const userAddr = 'UQBj9RQ2QlEQWVXml309T9jKf0gFKm_UnxvWXcUUiEQFVIHX';
  const oldAddr = '0QBj9RQ2QlEQWVXml309T9jKf0gFKm_UnxvWXcUUiEQFVDpd';
  const h = (s) => new TonWeb.Address(s).toString(false, false, false).split(':')[1].toLowerCase();
  console.log('=== یکی‌بودن سه فرم آدرس خزانه ===');
  console.log('config TREASURY.raw :', h(raw));
  console.log('UQBj9RQ2… (شما الان) :', h(userAddr), '| یکی؟', h(userAddr) === h(raw));
  console.log('0QBj9RQ2… (فرم قدیمی) :', h(oldAddr), '| یکی؟', h(oldAddr) === h(raw));

  const destList = [cfg.DEST.single];
  const source = new CommentSource(cfg.COMMENTS, destList, 340);
  for (const v of ['v4R2', 'v5R1']) {
    const b = await createBuilder({ mnemonic: cfg.WALLETS[0].mnemonic, version: v, net: 'mainnet' });
    const s = source.next();
    const item = await b.build({ destRaw: s.destRaw, comment: s.comment }, 1);
    const want = s.destRaw.split(':')[1].toLowerCase();
    const found = decodeInternalDest(item.boc);
    const hit = found.find((f) => f.hash === want);
    console.log(`=== BOC ${v} === مقصد واقعی داخل بایت‌ها:`, hit ? hit.hash + ' (چیدمان ' + hit.layout + ')' : 'پیدا نشد: ' + JSON.stringify(found));
    console.log('    با TREASURY یکی است؟', hit ? 'true ✓' : 'false');
  }
})().catch((e) => { console.log('ERR', e); process.exit(1); });
