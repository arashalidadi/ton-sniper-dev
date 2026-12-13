/**
 * lib/competitor.js — «یادگیری از شکست»: ثبت و گزارش دفعاتی که رقیب زودتر برداشت کرد
 *
 * پرامپت §۴.۳: وقتی استریم نشان می‌دهد تراکنش خروجی از ولت ما با یک پیام دیگر
 * (نه مال ما) رفت، ثبت کن: {ولت، زمان، تأخیر ما، تأخیر رقیب، اندازهٔ پیام رقیب}.
 * گزارش روزانه: چند درصد مسابقه‌ها باختیم، میانگین تأخیر رقیب، الگوی ساعتی.
 *
 * منطق تشخیص (بدون حدسِ شکل پیام — محافظه‌کارانه):
 *  • شنونده (استریم) تراکنش خروجی از آدرس ولت ما می‌بیند و آن پیام در «اکوی شلیک‌های
 *    خودمان» نیست ⇒ این یک برداشت خارجی است ⇒ رقیب (یا کد قدیمی) برده است.
 *  • «تصمیم خودکار» در لایهٔ بالاتر (پول) انجام می‌شود: بازسازی فوری استخر با سکانس تازه.
 *  • اینجا فقط ثبت، شمارش و گزارش می‌دهیم — هزینهٔ صفر، خارج از مسیر داغ.
 *
 * نکته: تا وقتی شکل دقیق پیام استریم روی سرور تأیید نشود (نمونهٔ اسنایپر کپچر)،
 * تشخیص تراکنش خروجی از استریم ممکن است کامل نباشد؛ این ماژول طوری نوشته شده که
 * با هر ورودیِ ناقص هم کار کند و هرگز استثنا ندهد.
 */
'use strict';

class CompetitorTracker {
  /**
   * @param {{logj?:object, onLoss?:Function, maxRecords?:number}} opts
   *   onLoss(record) → برای اعلان تلگرام «رقیب برد» صدا زده می‌شود.
   */
  constructor(opts = {}) {
    this.logj = opts.logj || null;
    this.onLoss = opts.onLoss || null;
    this.maxRecords = Math.max(50, Number(opts.maxRecords) || 500);
    this.records = [];            // نمونه‌های اخیر (حلقهٔ محدود)
    this.day = this._newDay();
    this._dayKey = this._todayKey();
  }

  _todayKey() { return new Date().toISOString().slice(0, 10); }
  _newDay() { return { losses: 0, wins: 0, theirLatSum: 0, theirLatN: 0, byHour: new Array(24).fill(0) }; }

  /** چرخش روزانهٔ شمارنده‌ها */
  _rollDay() {
    const k = this._todayKey();
    if (k !== this._dayKey) {
      this._dayKey = k;
      this.day = this._newDay();
    }
  }

  /**
   * ثبت یک برد رقیب.
   * @param {{walletId:string, version:string, ts?:number, ourLatencyMs?:number, theirLatencyMs?:number, theirBocSize?:number, source?:string}} r
   */
  recordLoss(r) {
    this._rollDay();
    const rec = {
      walletId: r.walletId,
      version: r.version,
      ts: r.ts || Date.now(),
      ourLatencyMs: Number.isFinite(r.ourLatencyMs) ? r.ourLatencyMs : null,
      theirLatencyMs: Number.isFinite(r.theirLatencyMs) ? r.theirLatencyMs : null,
      theirBocSize: Number.isFinite(r.theirBocSize) ? r.theirBocSize : null,
      source: r.source || 'استریم',
    };
    this.records.push(rec);
    if (this.records.length > this.maxRecords) this.records.shift();
    this.day.losses++;
    if (rec.theirLatencyMs != null) { this.day.theirLatSum += rec.theirLatencyMs; this.day.theirLatN++; }
    this.day.byHour[new Date(rec.ts).getHours()]++;
    if (this.logj) this.logj.write({ type: 'رقیب برد', ...rec });
    if (this.onLoss) { try { this.onLoss(rec); } catch (e) {} }
    return rec;
  }

  /** ثبت یک برد خودمان (برای درصد باخت) */
  recordWin(walletId, version) {
    this._rollDay();
    this.day.wins++;
    if (this.logj) this.logj.write({ type: 'win', walletId, version, ts: Date.now() });
  }

  /** گزارش روزانه — درصد باخت، میانگین تأخیر رقیب، الگوی ساعتی */
  dailyReport() {
    this._rollDay();
    const d = this.day;
    const total = d.losses + d.wins;
    const lossPct = total ? +((100 * d.losses) / total).toFixed(1) : 0;
    const avgTheirLat = d.theirLatN ? +(d.theirLatSum / d.theirLatN).toFixed(1) : null;
    const busy = d.byHour
      .map((n, h) => ({ h, n }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)
      .slice(0, 5);
    return {
      day: this._dayKey,
      losses: d.losses,
      wins: d.wins,
      lossPct,
      avgTheirLatencyMs: avgTheirLat,
      busiestHours: busy.map((x) => `${x.h}:00(${x.n})`),
      recent: this.records.slice(-10),
    };
  }

  summary() {
    const r = this.dailyReport();
    return { day: r.day, losses: r.losses, wins: r.wins, lossPct: r.lossPct, avgTheirLatencyMs: r.avgTheirLatencyMs };
  }
}

module.exports = { CompetitorTracker };
