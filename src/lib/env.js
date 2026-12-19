/**
 * lib/env.js — خواندن سادهٔ فایل `.env` (بدون وابستگی)
 *
 * چرا: نصب‌کننده (`deploy/install.sh`) تنظیمات هر سرور (توکن بات، پورت پنل، نام نمونه…) را
 * در `.env` می‌نویسد؛ ولی Node خودش آن را نمی‌خواند. این‌جا یک خوانندهٔ کوچک داریم:
 *   • فقط کلیدهایی که در محیط تعریف نشده‌اند پر می‌شوند (env واقعی همیشه اولویت دارد)
 *   • پشتیبانی از کامنت، خط خالی، نقل‌قول، و `export KEY=VALUE`
 *   • هیچ خطایی نمی‌دهد (نبودِ فایل = بی‌اثر)
 */
'use strict';

const fs = require('fs');
const path = require('path');

function parse(text) {
  const out = {};
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

function loadDotEnv(file) {
  const f = file || path.join(__dirname, '..', '..', '.env');
  let text = '';
  try { text = fs.readFileSync(f, 'utf8'); } catch (e) { return {}; }
  const vars = parse(text);
  for (const [k, v] of Object.entries(vars)) {
    if (process.env[k] === undefined || process.env[k] === '') process.env[k] = v;
  }
  return vars;
}

module.exports = { loadDotEnv, parse };
