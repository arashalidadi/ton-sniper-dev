#!/usr/bin/env node
/**
 * tools/tg-setup.js — «چت‌آیدی» را خودکار پیدا می‌کند و بلوک تنظیمات آماده می‌دهد
 *
 * چرا: تنها مرحلهٔ گنگِ راه‌اندازی بات، پیدا کردن TG_CHAT_ID است. این ابزار:
 *   ۱) توکن را تست می‌کند (getMe) → نام بات را چاپ می‌کند
 *   ۲) وبهوک را پاک می‌کند (اگر ست باشد getUpdates خطای 409 می‌دهد)
 *   ۳) تا ۹۰ ثانیه پیام‌های تازه را می‌خواند؛ هر چتی که پیام بدهد را با id نشان می‌دهد
 *   ۴) بلوک آمادهٔ متغیرهای محیطی (برای Railway/VPS) را چاپ می‌کند
 *   ۵) با `--send` یک پیام تست به همان چت می‌فرستد
 *
 * اجرا:
 *   node tools/tg-setup.js 123456789:AAH...            # پیدا کردن چت‌آیدی
 *   node tools/tg-setup.js --token 123:AAH --wait 60   # ۶۰ ثانیه صبر
 *   node tools/tg-setup.js --token 123:AAH --send      # پیدا کن + پیام تست بفرست
 *   TG_BOT_TOKEN=123:AAH node tools/tg-setup.js
 *
 * تست آفلاین (سندباکس): TG_API_BASE=http://127.0.0.1:PORT node tools/tg-setup.js --token x:y
 */
'use strict';

const https = require('https');
const http = require('http');

const args = process.argv.slice(2);
const val = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const has = (n) => args.includes('--' + n);
const TOKEN = val('token', process.env.TG_BOT_TOKEN || '') || (args[0] && args[0].includes(':') ? args[0] : '');
const BASE = (process.env.TG_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
const WAIT_S = Number(val('wait', 90));
const SEND = has('send');

if (!TOKEN || !TOKEN.includes(':')) {
  console.error('❌ توکن بات لازم است. مثال: node tools/tg-setup.js 123456789:AAH...');
  console.error('   (توکن را از @BotFather → /newbot یا /mybots می‌گیری)');
  process.exit(1);
}

/** یک فراخوانی سادهٔ Bot API (GET) — بدون کتابخانهٔ اضافه */
function api(method, params = {}) {
  const qs = Object.entries(params).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const base = new URL(`${BASE}/bot${TOKEN}/${method}${qs ? '?' + qs : ''}`);
  const lib = base.protocol === 'http:' ? http : https;
  return new Promise((resolve) => {
    const req = lib.request({
      hostname: base.hostname, port: base.port || (base.protocol === 'http:' ? 80 : 443),
      path: base.pathname + base.search, method: 'GET', timeout: 20000,
    }, (res) => {
      let b = '';
      res.on('data', (c) => { b += c; });
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { resolve({ ok: false, description: b.slice(0, 200) }); } });
    });
    req.on('error', (e) => resolve({ ok: false, description: String(e.code || e.message || e) }));
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} resolve({ ok: false, description: 'timeout' }); });
    req.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log('─'.repeat(64));
  // ۱) توکن سالم است؟
  const me = await api('getMe');
  if (!me.ok) {
    console.error('❌ توکن کار نکرد:', me.description || 'خطای نامشخص');
    console.error('   • مطمئن شو کل توکن را کپی کرده‌ای (شامل عدد:حروف)');
    console.error('   • اگر توکن را جایی منتشر کردی، در BotFather: /revoke');
    process.exit(2);
  }
  console.log(`✅ بات: @${me.result.username}  (${me.result.first_name})`);

  // ۲) وبهوک باید خالی باشد وگرنه getUpdates خطای 409 می‌دهد
  const wh = await api('getWebhookInfo');
  const whUrl = wh.ok && wh.result && wh.result.url ? wh.result.url : '';
  if (whUrl) {
    console.log(`⚠️ وبهوک ست است (${whUrl}) — پاکش می‌کنم تا پیام‌ها را ببینم …`);
    const del = await api('deleteWebhook', { drop_pending_updates: 'false' });
    console.log(del.ok ? '   ✓ وبهوک پاک شد' : `   ✗ نشد: ${del.description}`);
  }

  // ۳) پیام‌ها را بخوان
  console.log('─'.repeat(64));
  console.log(`حالا در تلگرام به @${me.result.username} پیام بده (هر متنی، مثلاً "سلام").`);
  if (SEND) console.log('یا در یک گروه/کانال که بات را اضافه کرده‌ای یک پیام بفرست.');
  console.log(`تا ${WAIT_S} ثانیه گوش می‌دهم … (Ctrl+C برای توقف)`);
  console.log('─'.repeat(64));

  const seen = new Map();      // id → {type, name}
  let offset = 0;
  const t0 = Date.now();
  while ((Date.now() - t0) / 1000 < WAIT_S) {
    const up = await api('getUpdates', { offset: String(offset), timeout: '10', allowed_updates: '["message","channel_post","my_chat_member"]' });
    if (!up.ok) {
      console.log('⚠️ getUpdates:', up.description);
      if (String(up.description || '').includes('409')) {
        await api('deleteWebhook', { drop_pending_updates: 'true' });
        console.log('   ↳ وبهوک پاک شد، دوباره تلاش می‌کنم …');
      }
      await sleep(2000);
      continue;
    }
    for (const u of up.result || []) {
      offset = Math.max(offset, (u.update_id || 0) + 1);
      const m = u.message || u.channel_post || u.my_chat_member || u.edited_message;
      if (!m || !m.chat) continue;
      const c = m.chat;
      if (seen.has(c.id)) continue;
      const name = c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || '';
      seen.set(c.id, { type: c.type, name, username: c.username });
      console.log(`📥 چت پیدا شد →  id=${c.id}  نوع=${c.type}  ${name ? '«' + name + '»' : ''}${c.username ? ' @' + c.username : ''}`);
    }
    if (seen.size) break;
  }

  if (!seen.size) {
    console.log('\n❌ هیچ پیامی نیامد. سه علت رایج:');
    console.log('   ۱) پیام را قبل از اجرای این ابزار فرستادی و offset جلو رفته — دوباره پیام بده و ابزار را دوباره اجرا کن');
    console.log('   ۲) بات را در گروه/کانال اضافه نکرده‌ای یا در کانال ادمین نیست');
    console.log('   ۳) توکن مال بات دیگری است');
    process.exit(3);
  }

  // ۴) بلوک آماده
  const rows = [...seen.entries()];
  const [chatId, info] = rows[0];
  console.log('\n' + '═'.repeat(64));
  console.log('این‌ها را در Railway → Variables (یا env سرور) بگذار:');
  console.log('─'.repeat(64));
  console.log(`TG_BOT_TOKEN=${TOKEN}`);
  console.log(`TG_CHAT_ID=${chatId}`);
  console.log('SNIPER_INSTANCE=eu-1        # هر نمونه یک نام');
  console.log('TG_POLL=1                   # فقط اگر دستور دوطرفه (/status …) می‌خواهی');
  console.log('─'.repeat(64));
  if (rows.length > 1) {
    console.log('چت‌های دیگر (اگر خواستی):');
    rows.slice(1).forEach(([id, i]) => console.log(`  TG_CHAT_ID=${id}   (${i.type} ${i.name})`));
  }
  console.log(`نکته: برای «گروه» چت‌آیدی منفی است (مثل ${chatId < 0 ? chatId : '-1001234567890'}) — همین را بگذار.`);

  // ۵) پیام تست
  if (SEND) {
    const r = await api('sendMessage', { chat_id: String(chatId), text: '✅ تست از ton-sniper — اتصال بات درست است.' });
    console.log(r.ok ? '\n✅ پیام تست فرستاده شد — تلگرام را ببین.' : `\n❌ پیام تست نرفت: ${r.description}`);
  }
  console.log('═'.repeat(64));
  process.exit(0);
})();
