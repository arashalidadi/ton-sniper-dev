/**
 * lib/health.js — ضربان برنامه: status.json + نظارت سلامت + هشدارها
 *
 * • هر statusFileSec ثانیه وضعیت در logs/status.json نوشته می‌شود (نوشتن اتمیک:
 *   فایل موقت + rename). اگر این فایل مدت‌ها به‌روز نشود یعنی برنامه مشکل دارد —
 *   همین ضربان پاسخ نگرانی کاربر است: «برنامه بسته شده و من خبر ندارم».
 * • اگر هر دو سوکت WS بیشتر از wsDeadWarnSec مرده بودند → هشدار + اعلان
 *   (پولینگ پشتیبان در همین حین واریز را از دست نمی‌دهد).
 * • heartbeat هر heartbeatSec ثانیه یک خط در jsonl — برای مونیتورینگ بیرونی.
 *
 * هزینه: هر کار در تایمر پس‌زمینه؛ هیچ ردی در مسیر داغ نیست (پاسخ به اصل
 * «هیچ ویژگی‌ای حتی ۱ms نباید به گوش‌دادن/شلیک اضافه کند»).
 */
class Health {
  constructor({ cfg, net, mode, logj, listeners, getState, alerts }) {
    this.cfg = cfg.STABILITY.HEALTH;
    this.net = net;
    this.mode = mode;
    this.logj = logj;
    this.listeners = listeners;
    this.getState = getState;
    this.alerts = alerts;
    this.startedAt = Date.now();
    this.statusFile = require('path').join(__dirname, '..', '..', 'logs', 'status.json');
    this.lastAlertWsDead = 0;
    this.timers = [];
  }

  start() {
    this.timers.push(setInterval(() => this._writeStatus(), Math.max(1, this.cfg.statusFileSec) * 1000).unref());
    this.timers.push(setInterval(() => this._check(), 5000).unref());
    this.timers.push(setInterval(() => {
      this.logj.write({ type: 'heartbeat', net: this.net, ts: Date.now(), wsAlive: this.listeners.wsAlive, events: this.listeners.events });
    }, Math.max(10, this.cfg.heartbeatSec) * 1000).unref());
    this._writeStatus();
  }

  stop() { for (const t of this.timers) clearInterval(t); }

  _writeStatus() {
    try {
      const s = this.getState();
      const payload = {
        ts: Date.now(),
        net: this.net,
        mode: this.mode,
        pid: process.pid,
        startedAt: this.startedAt,
        uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
        wsAlive: this.listeners.wsAlive,
        wsTarget: this.listeners.wsTarget,
        wsMsgCount: this.listeners.msgCount,
        lastWsMsgAt: this.listeners.lastMsgAt,
        events: this.listeners.events,
        lastEventAt: this.listeners.lastMsgAt,
        // حافظه: بعد از رفع باگ cons-string و امضای بومی، heap پایدار ~۳۰–۵۰MB است.
        // اگر روزی از ~۳۰۰MB گذشت یعنی جایی رشدِ کنترل‌نشده داریم (هشدار در لاگ).
        commit: require('./version').GIT_SHA,
        heapMB: Math.round(process.memoryUsage().heapUsed / 1048576),
        rssMB: Math.round(process.memoryUsage().rss / 1048576),
        ...s,
        version: '3.1.1',
      };
      const tmp = this.statusFile + '.tmp';
      require('fs').writeFileSync(tmp, JSON.stringify(payload));
      require('fs').renameSync(tmp, this.statusFile);
    } catch (e) { /* هرگز مسیر اصلی را نشکن */ }
  }

  _check() {
    const dead = this.listeners.wsAlive === 0;
    const since = this.listeners.lastWsDeadAt || this.startedAt;
    if (dead && Date.now() - since > this.cfg.wsDeadWarnSec * 1000 && Date.now() - this.lastAlertWsDead > this.cfg.wsDeadWarnSec * 1000) {
      this.lastAlertWsDead = Date.now();
      console.log(`[HEALTH] هشدار: هر دو کانال WS مرده‌اند — پولینگ پشتیبان فعال است (${this.net})`);
      this.logj.write({ type: 'ws-dead-warning', net: this.net, ts: Date.now(), since, fallback: 'poll' });
      if (this.cfg.ALERTS && this.cfg.ALERTS.onWsDead) {
        this.alerts.send(`⚠️ ton-sniper ${this.net}: هر دو WS مرده‌اند؛ پولینگ پشتیبان فعال. ${new Date().toISOString()}`);
      }
    }
  }
}

module.exports = { Health };
