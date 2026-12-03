/**
 * lib/log.js — لاگ JSONL غیرمسدودکننده (فقط صف‌نویسی؛ هیچ انتظاری در مسیر داغ)
 */
const fs = require('fs');
const path = require('path');

function createJsonl(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const stream = fs.createWriteStream(file, { flags: 'a' });
  return {
    write(obj) {
      try { stream.write(JSON.stringify(obj) + '\n'); } catch (e) { /* هیچ‌گاه مسیر داغ را نشکن */ }
    },
    close() { try { stream.end(); } catch (e) {} },
  };
}

/** گزارش تک‌خطی برای کنسول؛ در TTY یک خط بازنویسی می‌شود، در فایل هر ۱۰ ثانیه یک خط */
function createStatusLine(net, getState) {
  const isTTY = process.stdout.isTTY;
  let lastFileLine = 0;
  return () => {
    const s = getState();
    const line = `[${net}] ws=${s.ws} pools=${s.pools} burst=${s.burst && s.burst !== 'idle' ? 'FIRING(' + s.burst + ')' : 'idle'} ev=${s.events}`;
    if (isTTY) {
      process.stdout.write('\r' + line.padEnd(110));
    } else {
      const now = Date.now();
      if (now - lastFileLine > 10000) { lastFileLine = now; console.log(line); }
    }
  };
}

module.exports = { createJsonl, createStatusLine };
