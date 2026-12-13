/**
 * lib/metrics.js — متریک‌های تمرکززدایی + تأخیر حلقهٔ رویداد + هشدار حافظه
 *
 * خواستهٔ پرامپت (§۴.۶): سنجه‌های زیر باید در /api/diag و پنل باشند و «همیشه»
 * بدون هزینه در مسیر داغ جمع شوند:
 *   pool_ready، pool_age_s، fire_latency_ms، http_in_hot_path (باید صفر)،
 *   read_rps، send_rps، 429_total، ws_gaps، heap_mb + هشدار «حافظه > ۳۰۰MB».
 *
 * قانون طلایی معماری: مسیر داغ نباید بیش از ۲ms حلقهٔ رویداد را مشغول کند.
 * برای اندازه‌گیری واقعی، تأخیر حلقهٔ رویداد با perf_hooks.monitorEventLoopDelay
 * نمونه‌برداری می‌شود (سربار ~صفر، خارج از مسیر داغ).
 */
'use strict';

let monitorEventLoopDelay = null;
try { ({ monitorEventLoopDelay } = require('perf_hooks')); } catch (e) { /* node قدیمی */ }

class Metrics {
  /**
   * @param {{heapWarnMb?:number, onHeapWarn?:Function, logj?:object}} opts
   */
  constructor(opts = {}) {
    this.heapWarnMb = Math.max(50, Number(opts.heapWarnMb) || 300);
    this.onHeapWarn = opts.onHeapWarn || null;
    this.logj = opts.logj || null;
    // شمارنده‌های تجمعی — فقط ++ در حافظه؛ هزینهٔ صفر
    this.counters = {
      total429: 0,          // مجموع 429های همهٔ مسیرها (پرامپت: 429_total)
      httpInHotPath: 0,     // باید همیشه صفر بماند؛ هر افزایش = نقض قانون طلایی
      wsGaps: 0,            // تعداد دفعات «هر دو/همهٔ کانال WS» مردند
      poolMiss: 0,          // شلیک‌هایی که استخر خالی بود
      competitorLoss: 0,    // دفعاتی که رقیب زودتر برداشت کرد
      bursts: 0,            // تعداد انفجارها
    };
    // نمونه‌های تأخیر شلیک (رویداد→شلیک) — حلقهٔ محدود، برای صدک‌ها
    this.fireLat = [];
    this.fireLatMax = 512;
    this._heapWarnedAt = 0;
    this._hist = null;
    try {
      if (monitorEventLoopDelay) {
        this._hist = monitorEventLoopDelay({ resolution: 20 });
        this._hist.enable();
      }
    } catch (e) { this._hist = null; }
  }

  bump(key, n = 1) { this.counters[key] = (this.counters[key] || 0) + n; }

  /** ثبت تأخیر مسیر داغ (ms) — از _fire صدا زده می‌شود؛ هزینهٔ میکروثانیه */
  fireLatency(ms) {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.fireLat.push(ms);
    if (this.fireLat.length > this.fireLatMax) this.fireLat.splice(0, this.fireLat.length - this.fireLatMax);
  }

  /** صدک‌های تأخیر شلیک + آمار حلقهٔ رویداد */
  latencyStats() {
    const a = this.fireLat.slice().sort((x, y) => x - y);
    const q = (p) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : null);
    return {
      n: a.length,
      minMs: a.length ? +a[0].toFixed(2) : null,
      p50Ms: q(0.5) != null ? +q(0.5).toFixed(2) : null,
      p95Ms: q(0.95) != null ? +q(0.95).toFixed(2) : null,
      maxMs: a.length ? +a[a.length - 1].toFixed(2) : null,
    };
  }

  eventLoopStats() {
    if (!this._hist) return null;
    const h = this._hist;
    const out = {
      p50Ms: +(h.percentile(50) / 1e6).toFixed(2),
      p99Ms: +(h.percentile(99) / 1e6).toFixed(2),
      maxMs: +(h.max / 1e6).toFixed(2),
    };
    h.reset();
    return out;
  }

  heap() {
    const m = process.memoryUsage();
    return { heapMb: Math.round(m.heapUsed / 1048576), rssMb: Math.round(m.rss / 1048576) };
  }

  /**
   * بررسی دوره‌ای حافظه — اگر از سقف گذشت و حداقل ۵ دقیقه از هشدار قبلی گذشته،
   * هشدار بده (نشت حافظه). هرگز استثنا پرتاب نمی‌کند.
   */
  checkHeap() {
    try {
      const { heapMb } = this.heap();
      const now = Date.now();
      if (heapMb > this.heapWarnMb && now - this._heapWarnedAt > 300000) {
        this._heapWarnedAt = now;
        if (this.logj) this.logj.write({ type: 'heap-warning', heapMb, limitMb: this.heapWarnMb, ts: now });
        if (this.onHeapWarn) this.onHeapWarn(heapMb);
      }
    } catch (e) { /* بی‌صدا */ }
  }

  /**
   * خروجی برای /api/diag و پنل — مقادیر زنده (پول‌ها/نرخ‌ها) از تابع بیرونی می‌آیند
   * تا این ماژول به ساختارهای واتچ‌تاور وابسته نباشد.
   * @param {{poolReady?:string, poolAgeS?:number, readRps?:number, sendRps?:number, wsAlive?:number, wsTarget?:number}} live
   */
  snapshot(live = {}) {
    const { heapMb, rssMb } = this.heap();
    return {
      ts: Date.now(),
      poolReady: live.poolReady ?? null,
      poolAgeS: live.poolAgeS ?? null,
      fireLatency: this.latencyStats(),
      eventLoop: this.eventLoopStats(),
      httpInHotPath: this.counters.httpInHotPath,   // قانون: باید 0 باشد
      readRps: live.readRps ?? null,
      sendRps: live.sendRps ?? null,
      total429: this.counters.total429,
      wsGaps: this.counters.wsGaps,
      poolMiss: this.counters.poolMiss,
      competitorLoss: this.counters.competitorLoss,
      bursts: this.counters.bursts,
      heapMb,
      rssMb,
      heapLimitMb: this.heapWarnMb,
    };
  }
}

module.exports = { Metrics };
