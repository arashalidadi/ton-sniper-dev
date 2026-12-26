/**
 * lib/alerts.js — اعلان اختیاری تلگرام (بدون کتابخانهٔ اضافه؛ مستقیم HTTPS؛ بی‌صدا در خطا)
 * در config بخش STABILITY.ALERTS فعال می‌شود؛ غیرفعال = صفر هزینه.
 */
const axios = require('axios');

class Alerts {
  constructor(cfg) {
    this.cfg = cfg || {};
    this.enabled = !!(this.cfg.enabled && this.cfg.tgToken && this.cfg.tgChatId);
    this.agent = null;
    if (this.enabled) this.agent = new (require('https').Agent)({ keepAlive: true });
  }

  /** هرگز پرتاب خطا نمی‌کند؛ هرگز مسیر داغ را معطل نمی‌کند (fire-and-forget) */
  send(text) {
    if (!this.enabled) return;
    if (process.env.TG_LOG) console.log('[TG] ' + String(text).replace(/\n/g, ' ⏎ '));
    const base = String(process.env.TG_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
    axios.post(`${base}/bot${this.cfg.tgToken}/sendMessage`, {
      chat_id: this.cfg.tgChatId,
      text,
    }, { httpsAgent: this.agent, timeout: 4000, validateStatus: () => true }).catch(() => {});
  }
}

module.exports = { Alerts };
