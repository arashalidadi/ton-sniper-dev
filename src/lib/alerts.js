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
    axios.post(`https://api.telegram.org/bot${this.cfg.tgToken}/sendMessage`, {
      chat_id: this.cfg.tgChatId,
      text,
    }, { httpsAgent: this.agent, timeout: 4000, validateStatus: () => true }).catch(() => {});
  }
}

module.exports = { Alerts };
