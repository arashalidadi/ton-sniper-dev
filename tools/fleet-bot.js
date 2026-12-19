#!/usr/bin/env node
/**
 * tools/fleet-bot.js — «یک بات برای همهٔ سرورها»
 *
 * چرا: اگر روی ۱۰ سرور آزاد نصب می‌کنی، نمی‌خواهی ۱۰ بات و ۱۰ چت داشته باشی. این ابزار
 * یک بات تلگرام است که فقط روی یک ماشین (هرجا) اجرا می‌شود و از طریق HTTP با
 * `/api/ctl` هر نمونه حرف می‌زند؛ بقیهٔ سرورها فقط پنل روشن دارند.
 *
 * پیش‌نیاز: روی هر سرور `PANEL.ctlToken` ست شود (یا `CTL_TOKEN` در .env) و پورت پنل از بیرون
 * باز باشد. سپس `fleet.json` در همین پوشه:
 *
 * {
 *   "botToken": "123:AAH…",
 *   "chatId": "123456789",
 *   "instances": [
 *     { "name": "eu-1", "url": "http://203.0.113.10:8899", "token": "ctl-secret-1" },
 *     { "name": "us-1", "url": "http://203.0.113.20:8899", "token": "ctl-secret-2" }
 *   ]
 * }
 *
 * اجرا:
 *   node tools/fleet-bot.js                 # مسیر پیش‌فرض fleet.json
 *   FLEET_FILE=/etc/fleet.json node tools/fleet-bot.js
 *
 * دستورها (در همان چت مجاز):
 *   /list            همهٔ سرورها + وضعیت خلاصه
 *   /st <name>       جزئیات یک سرور
 *   /panel <name>    لینک پنل همان سرور
 *   /restart <name>  ری‌استارت
 *   /update <name>   آپدیت از گیت‌هاب + ری‌استارت
 *   /logs <name> [n]
*   /diag <name>     بستهٔ عیب‌یابی کامل (ماسک‌شده)
 *   /all status      وضعیت همه (یک‌جا)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');

const FILE = process.env.FLEET_FILE || path.join(__dirname, '..', 'fleet.json');
let cfg;
try { cfg = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) {
  console.error(`✗ fleet.json پیدا/خوانده نشد: ${FILE}\n  یک فایل مطابق نمونهٔ بالای همین اسکریپت بساز.`);
  process.exit(2);
}
const TOKEN = process.env.TG_BOT_TOKEN || cfg.botToken || '';
const CHAT = String(process.env.TG_CHAT_ID || cfg.chatId || '');
const API = (process.env.TG_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
const INSTANCES = Array.isArray(cfg.instances) ? cfg.instances : [];

if (!TOKEN || !CHAT) { console.error('✗ botToken/chatId لازم است (fleet.json یا env)'); process.exit(2); }
if (!INSTANCES.length) { console.error('✗ هیچ سروری در instances نیست'); process.exit(2); }

function api(method, payload) {
  return new Promise((resolve) => {
    const body = JSON.stringify(payload || {});
    const u = new URL(`${API}/bot${TOKEN}/${method}`);
    const lib = u.protocol === 'http:' ? http : https;
    const req = lib.request({
      hostname: u.hostname, port: u.port || (u.protocol === 'http:' ? 80 : 443), path: u.pathname,
      method: 'POST', timeout: 15000,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { resolve({ ok: false }); } });
    });
    req.on('error', () => resolve({ ok: false }));
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} resolve({ ok: false }); });
    req.end(body);
  });
}

const say = (text) => api('sendMessage', { chat_id: CHAT, text: String(text).slice(0, 4000), disable_web_page_preview: true });

function ctl(inst, action, arg) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(inst.url.replace(/\/+$/, '') + '/api/ctl'); } catch (e) { return resolve({ ok: false, error: 'url نامعتبر' }); }
    const lib = u.protocol === 'http:' ? http : https;
    const body = JSON.stringify(action === 'status' || action === 'panel' ? { action } : { action, arg });
    const req = lib.request({
      hostname: u.hostname, port: u.port || (u.protocol === 'http:' ? 80 : 443), path: u.pathname,
      method: 'POST', timeout: 20000,
      headers: {
        'content-type': 'application/json', 'content-length': Buffer.byteLength(body),
        'x-ctl-token': inst.token || '',
      },
    }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { resolve({ ok: false, raw: d.slice(0, 300) }); } });
    });
    req.on('error', (e) => resolve({ ok: false, error: String(e.code || e.message || e) }));
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} resolve({ ok: false, error: 'timeout' }); });
    req.end(body);
  });
}

const find = (name) => INSTANCES.find((i) => i.name.toLowerCase() === String(name || '').toLowerCase());

/** متن بستهٔ عیب‌یابی یک نمونه (panel: GET /api/diag) */
function fetchDiag(inst) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(inst.url.replace(/\/+$/, '') + '/api/diag.txt'); } catch (e) { return resolve({ ok: false, error: 'url نامعتبر' }); }
    const lib = u.protocol === 'http:' ? http : https;
    const req = lib.request({
      hostname: u.hostname, port: u.port || (u.protocol === 'http:' ? 80 : 443), path: u.pathname,
      method: 'GET', timeout: 45000, headers: { 'x-ctl-token': inst.token || '' },
    }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => resolve({ ok: res.statusCode === 200, text: d }));
    });
    req.on('error', (e) => resolve({ ok: false, error: String(e.code || e.message || e) }));
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} resolve({ ok: false, error: 'timeout' }); });
    req.end();
  });
}

async function handle(text) {
  const [cmdRaw, ...rest] = text.trim().split(/\s+/);
  const cmd = cmdRaw.replace(/^\//, '').split('@')[0].toLowerCase();
  const a1 = rest[0]; const a2 = rest[1];

  if (cmd === 'help' || cmd === 'start') {
    return ['دستورها:', '/list — همهٔ سرورها', '/st <name> — جزئیات', '/panel <name> — لینک پنل',
      '/restart <name>', '/update <name>', '/logs <name> [n]', '/all status'].join('\n');
  }
  if (cmd === 'list') {
    const rows = [];
    for (const i of INSTANCES) {
      const r = await ctl(i, 'status');
      const first = (r.out || r.error || '').split('\n').slice(0, 2).join(' | ');
      rows.push(`${r.ok ? '🟢' : '🔴'} ${i.name} — ${String(first).slice(0, 160)}`);
    }
    return rows.join('\n');
  }
  if (cmd === 'all') {
    const rows = [];
    for (const i of INSTANCES) {
      const r = await ctl(i, a1 === 'update' || a1 === 'restart' ? a1 : 'status');
      rows.push(`${r.ok ? '✅' : '⚠️'} ${i.name}: ${String(r.out || r.error || r.note || '').split('\n')[0].slice(0, 140)}`);
    }
    return rows.join('\n');
  }
  const inst = find(a1);
  if (!inst) return `سرور «${a1 || ''}» پیدا نشد. /list را بزن.`;
  if (cmd === 'st') { const r = await ctl(inst, 'status'); return `${r.ok ? '🟢' : '🔴'} ${inst.name}\n${r.out || r.error || ''}`; }
  if (cmd === 'panel') { const r = await ctl(inst, 'panel'); return `🖥 ${inst.name}\n${r.out || r.error || ''}`; }
  if (cmd === 'restart') { const r = await ctl(inst, 'restart'); return `🔁 ${inst.name}: ${r.note || r.out || r.error || 'ok'}`; }
  if (cmd === 'update') { const r = await ctl(inst, 'update'); return `⬆️ ${inst.name}: ${r.note || r.out || r.error || 'ok'}`; }
  if (cmd === 'diag') {
    const r = await fetchDiag(inst);
    if (!r.ok) return `⚠️ ${inst.name}: ${r.error || 'پاسخ نداد'}`;
    //  تلگرام سقف ۴۰۹۶ کاراکتر دارد: حداکثر ۳ تکه از بخش‌های مهم
    const text = String(r.text || '');
    const head = text.slice(0, 3600);
    const rest = text.slice(3600, 7200);
    if (rest) { await say(`🩺 ${inst.name} (۲/۲)\n${rest}`); }
    return `🩺 ${inst.name} (۱/۲)\n${head}`;
  }
  if (cmd === 'logs') { const r = await ctl(inst, 'logs', /^\d+$/.test(a2 || '') ? a2 : '40'); return `📜 ${inst.name}\n${(r.out || '').slice(-3500)}`; }
  return 'دستور ناشناخته — /help';
}

(async () => {
  console.log(`[fleet] ${INSTANCES.length} سرور | بات آماده است`);
  await say(`🚀 بات ناوگان بالا آمد — ${INSTANCES.length} سرور: ${INSTANCES.map((i) => i.name).join(', ')}\n/help`);
  let offset = 0;
  for (;;) {
    const r = await api('getUpdates', { offset, timeout: 25, limit: 10 });
    const ups = (r && r.result) || [];
    for (const u of ups) {
      offset = u.update_id + 1;
      const m = u.message;
      if (!m || typeof m.text !== 'string') continue;
      if (String(m.chat.id) !== CHAT) continue;
      if (!m.text.startsWith('/')) continue;
      try { const out = await handle(m.text); if (out) await say(out); } catch (e) { await say('⚠️ خطا: ' + e.message); }
    }
    if (!ups.length) await new Promise((res) => setTimeout(res, 800));
  }
})();
