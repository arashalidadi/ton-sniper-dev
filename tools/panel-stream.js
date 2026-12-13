/**
 * tools/panel-stream.js — مدیریت «ارسال مداوم» از داخل پنل
 *
 * چرا پروسهٔ فرزند؟  پنل طبق طراحی فقط «خواننده» است و هیچ چیزی در مسیر داغ
 * (watchtower) تغییر نمی‌دهد. برای ارسال مداوم، پنل یک پروسهٔ جدا
 * (`tools/stream.js`) را با همان آرگومان‌های خط فرمان بالا می‌آورد، stdout را
 * در حافظه و در `logs/stream-<wallet>-<ver>.log` نگه می‌دارد و با SIGTERM خاموشش می‌کند.
 *
 * محدودیت‌ها: حداکثر ۳ جریان هم‌زمان (هر ولت×نسخه یک جریان) — برای این‌که یک کلیک
 * اشتباه، کل سقف کلیدها را نخورد. خروج غیرمنتظرهٔ پروسه هم لاگ می‌شود.
 */
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const MAX_STREAMS = 3;
const MAX_LINES = 120;

function createStreamManager({ root, logDir, cfg, traffic }) {
  const runs = new Map(); // key -> record
  try { fs.mkdirSync(logDir, { recursive: true }); } catch (e) { /* بی‌اثر */ }

  const keyOf = (w, v) => `${w}|${v}`;
  const walletById = (id) => (cfg.WALLETS || []).find((w) => w.id === id);

  function record(run, line) {
    run.lines.push(line);
    if (run.lines.length > MAX_LINES) run.lines.shift();
    run.lastAt = Date.now();
    try { if (run.fh) run.fh.write(line + '\n'); } catch (e) { /* لاگ دیسک اختیاری */ }
  }

  function start(opts) {
    const wallet = String(opts.wallet || '');
    const version = String(opts.version || '');
    const w = walletById(wallet);
    if (!w) return { ok: false, error: `ولت «${wallet}» در config نیست` };
    if (!w.listen.includes(version)) return { ok: false, error: `${wallet} روی ${version} گوش نمی‌دهد (اول listen)` };
    if (!w.fire.includes(version)) return { ok: false, error: `${wallet} از ${version} شلیک نمی‌کند (اول fire)` };
    const key = keyOf(wallet, version);
    if (runs.has(key) && runs.get(key).alive) return { ok: false, error: `برای ${key} یک جریان فعال است` };
    if ([...runs.values()].filter((r) => r.alive).length >= MAX_STREAMS) return { ok: false, error: `حداکثر ${MAX_STREAMS} جریان هم‌زمان` };

    const rate = Math.max(1, Math.min(500, Number(opts.rate) || 20));
    const mode = String(opts.mode || 'chain') === 'load' ? 'load' : 'chain';
    const ep = ['tonapi', 'toncenter', 'both'].includes(String(opts.ep)) ? String(opts.ep) : 'tonapi';
    const args = ['tools/stream.js', '--wallet', wallet, '--version', version, '--rate', String(rate), '--mode', mode, '--ep', ep];
    if (opts.destIndex !== undefined && opts.destIndex !== '' && opts.destIndex !== null) {
      const i = Number(opts.destIndex);
      if (Number.isInteger(i) && i >= 0) args.push('--dest-index', String(i));
    }
    const cleanIds = (v) => String(v || '').split(',').map((x) => x.trim().toUpperCase()).filter((x) => /^[TC]\d+$/.test(x));
    if (Number.isInteger(Number(opts.seqno)) && Number(opts.seqno) >= 0) args.push('--seqno', String(Number(opts.seqno)));
    const keys = cleanIds(opts.keys);
    if (keys.length) args.push('--keys', keys.join(','));
    const tcKeys = cleanIds(opts.tcKeys).filter((x) => x.startsWith('C'));
    if (tcKeys.length) args.push('--tc-keys', tcKeys.join(','));
    if (Number(opts.taRate) > 0) args.push('--ta-rate', String(Number(opts.taRate)));
    if (Number(opts.tcRate) > 0) args.push('--tc-rate', String(Number(opts.tcRate)));

    const logPath = path.join(logDir, `stream-${wallet}-${version}.log`);
    let fh = null;
    try {
      fh = fs.createWriteStream(logPath, { flags: 'a' });
      fh.on('error', () => { fh = null; });           // نبودِ پوشه/دیسکِ پر نباید پنل را بیندازد
    } catch (e) { fh = null; }

    //  SNIPER_TRACE همیشه روشن است؛ ولی «پنجرهٔ زنده» فقط وقتی ضبط می‌کند که خودت روشنش کنی
    const proc = spawn(process.execPath, args, { cwd: root, env: { ...process.env, SNIPER_TRACE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    const run = {
      key, wallet, version, pid: proc.pid, args, startedAt: Date.now(), lastAt: Date.now(),
      alive: true, exitCode: null, lines: [], fh, rate, mode, ep, logPath,
    };
    runs.set(key, run);
    record(run, `# شروع ${new Date().toISOString()} | node ${args.join(' ')}`);
    const onData = (buf) => String(buf).split(/\r?\n/).filter((l) => l.length).forEach((l) => {
      if (l.startsWith('[TRACE] ')) {
        //  متادیتای درخواست جریان ارسال مداوم → پنجرهٔ زنده (فقط وقتی روشن است)
        if (traffic && traffic.on) {
          try {
            const t = JSON.parse(l.slice(8));
            traffic.record({ src: 'stream', ep: t.ep, m: 'sendBoc', p: (t.ep === 'TA' ? cfg.endpoints.tonapiSend : cfg.endpoints.toncenterRPC), st: t.st, ms: t.ms, b: 0, e: t.e || null });
          } catch (e) { /* */ }
        }
        return;                        // در لاگ/تیل پنل دیده نشود (ضد شلوغی)
      }
      record(run, l);
    });
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', (code, sig) => {
      run.alive = false; run.exitCode = code === null ? -1 : code;
      record(run, `# پایان (code=${code} sig=${sig || '-'})`);
      try { if (fh) fh.end(); } catch (e) { /* */ }
    });
    proc.on('error', (e) => { run.alive = false; record(run, '# خطای اجرا: ' + String(e.message || e)); });
    return { ok: true, key, pid: proc.pid, args };
  }

  function stop(key) {
    const run = runs.get(String(key));
    if (!run) return { ok: false, error: 'جریان پیدا نشد' };
    if (!run.alive) { runs.delete(String(key)); return { ok: true, removed: true } };
    try { process.kill(run.pid, 'SIGTERM'); } catch (e) { /* */ }
    record(run, '# درخواست توقف (SIGTERM)');
    setTimeout(() => { try { if (run.alive) process.kill(run.pid, 'SIGKILL'); } catch (e) { /* */ } }, 3000).unref();
    return { ok: true, key: String(key) };
  }

  function stopAll() { for (const k of runs.keys()) stop(k); }

  function status() {
    return [...runs.values()].map((r) => ({
      key: r.key, wallet: r.wallet, version: r.version, pid: r.pid, alive: r.alive,
      exitCode: r.exitCode, upSec: Math.round((Date.now() - r.startedAt) / 1000),
      idleSec: Math.round((Date.now() - r.lastAt) / 1000),
      rate: r.rate, mode: r.mode, ep: r.ep, args: r.args.join(' '),
      tail: r.lines.slice(-4),
    }));
  }

  return { start, stop, stopAll, status };
}

module.exports = { createStreamManager };
