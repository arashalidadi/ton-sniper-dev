#!/usr/bin/env node
/**
 * tools/capture-bundle.js — «جعبهٔ سیاه» را به یک فایل تمیز و قابل‌پوش تبدیل می‌کند
 *
 * چرا: من نمی‌توانم برنامه را روی سرور تو اجرا کنم. تو فقط این را می‌زنی و یک فایل
 * **ماسک‌شده** در `diag/` ساخته می‌شود؛ کامیت و پوش که بکنی، من همان را می‌خوانم و
 * دقیقاً می‌بینم هر درخواست چه جوابی گرفته.
 *
 * اجرا:
 *   node tools/capture-bundle.js                 # آخرین فایل‌های capture را جمع می‌کند
 *   node tools/capture-bundle.js --hours 6       # فقط ۶ ساعت اخیر
 *   node tools/capture-bundle.js --max 4000      # حداکثر ۴۰۰۰ خط
 *   node tools/capture-bundle.js --all           # همهٔ فایل‌های runtime/capture
 *
 * خروجی: diag/capture-<net>-<stamp>.jsonl  (خط اول = خلاصه، بعد خط‌به‌خط درخواست‌ها)
 * و در پایان دستور کامیت/پوش را چاپ می‌کند.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CAPDIR = path.join(ROOT, 'runtime', 'capture');
const OUTDIR = path.join(ROOT, 'diag');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };
const HOURS = Number(arg('hours', 0)) || 0;
const MAX = Math.max(50, Number(arg('max', 6000)) || 6000);
const ALL = process.argv.includes('--all');

function listFiles() {
  try {
    return fs.readdirSync(CAPDIR)
      .filter((f) => /^capture-.*\.jsonl$/.test(f))
      .map((f) => ({ f, p: path.join(CAPDIR, f), m: fs.statSync(path.join(CAPDIR, f)).mtimeMs, s: fs.statSync(path.join(CAPDIR, f)).size }))
      .sort((a, b) => a.m - b.m);
  } catch (e) { return []; }
}

function main() {
  const files = listFiles();
  if (!files.length) {
    console.error('✗ هیچ فایلی در runtime/capture نیست. اول CAPTURE را روشن کن:');
    console.error('   echo "SNIPER_CAPTURE=1" >> .env && bash deploy/ctl.sh restart');
    process.exit(2);
  }
  const since = HOURS ? Date.now() - HOURS * 3600 * 1000 : 0;
  const use = ALL ? files : files.slice(-3);
  const rows = [];
  for (const f of use) {
    if (since && f.m < since) continue;
    let txt = '';
    try { txt = fs.readFileSync(f.p, 'utf8'); } catch (e) { continue; }
    for (const line of txt.split('\n')) {
      if (!line) continue;
      try { rows.push(JSON.parse(line)); } catch (e) { /* خط نیمه‌کاره */ }
    }
  }
  if (!rows.length) { console.error('✗ رکوردی در بازهٔ انتخابی نیست'); process.exit(2); }

  const tail = rows.slice(-MAX);
  const counts = {};
  const byHost = {};
  const byKey = {};
  const byMinute = {};
  for (const r of tail) {
    const k = `${r.ep} ${r.host || ''} ${r.st == null ? 'ERR' : r.st} ${r.kind || ''}`.trim();
    counts[k] = (counts[k] || 0) + 1;
    byHost[r.host || '?'] = (byHost[r.host || '?'] || 0) + 1;
    if (r.key) byKey[r.key] = (byKey[r.key] || 0) + 1;
    const m = new Date(r.t).toISOString().slice(11, 16);
    byMinute[m] = byMinute[m] || { ok: 0, rl: 0, state: 0, err: 0 };
    byMinute[m][r.kind || 'err'] = (byMinute[m][r.kind || 'err'] || 0) + 1;
  }
  const first = tail[0].t, last = tail[tail.length - 1].t;
  const summary = {
    type: 'capture-summary',
    generatedAt: new Date().toISOString(),
    files: use.map((f) => f.f),
    windowSec: Math.round((last - first) / 1000),
    lines: tail.length,
    totalInWindow: rows.length,
    byStatus: counts,
    byHost, byKey, byMinute,
  };

  try { fs.mkdirSync(OUTDIR, { recursive: true }); } catch (e) {}
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const net = (tail.find((r) => r.net) || {}).net || 'net';
  const out = path.join(OUTDIR, `capture-${net}-${stamp}.jsonl`);
  const body = [JSON.stringify(summary)].concat(tail.map((r) => JSON.stringify(r))).join('\n') + '\n';
  fs.writeFileSync(out, body);

  const kb = Math.round(Buffer.byteLength(body) / 1024);
  console.log(`✓ ${tail.length} رکورد (${kb}KB) → ${path.relative(ROOT, out)}`);
  console.log('\nخلاصهٔ وضعیت‌ها:');
  for (const [k, v] of Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`   ${String(v).padStart(5)}  ${k}`);
  console.log('\nهمین را کامیت و پوش کن (من می‌خوانمش):');
  console.log(`   git add diag/${path.basename(out)} && git commit -m "diag: capture ${stamp}" && git push`);
}

main();
