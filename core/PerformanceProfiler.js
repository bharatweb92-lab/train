/**
 * PerformanceProfiler — real frame metrics for Bharat Rail 3D.
 *
 * Measures (never invents; unavailable values are reported as null / "n/a"):
 *  - rendered-frame intervals over a rolling window, taken from the GENUINE, UNCLAMPED time between two
 *    rendered frames (UPDATE-03 I15 — v4.5 pushed the simulation delta, clamped to 100 ms, so a 500 ms
 *    stall was recorded as 100 ms and FPS looked better than it was)
 *  - average FPS = rendered frames / elapsed measured time (not an average of instantaneous FPS values)
 *  - median FPS, 1 % low FPS, p95 / p99 / max frame time, long-frame counts (> 33.3 / 50 / 100 ms)
 *  - CPU simulation update vs visual update vs render-SUBMISSION duration (JavaScript time; this is not GPU time)
 *  - GPU frame time only when EXT_disjoint_timer_query(_webgl2) is present and a query actually resolved
 *  - renderer.info draw calls / triangles / geometries / textures / programs, drawing-buffer size,
 *    graphics preset, adaptive resolution state, chunks, AI trains, chunk-scheduler statistics
 *  - JS heap (performance.memory, Chromium only) — labelled as JS heap, never as device memory
 *
 * Gaps: the first interval after a suspension (hidden tab, pause / menu, builder open, debug stepping)
 * is not a rendered-frame interval of the active session, so it is never recorded (markGap()).
 * Debug-stepped frames (__dbg.tick) are counted separately and never enter the statistics.
 *
 * The overlay is OFF for ordinary players; it is toggled from Settings ("Performance Panel") or ?perf=1.
 */
'use strict';

function PerformanceProfiler(opts) {
  opts = opts || {};
  const CAP = opts.capacity || 1200;              // rolling window (~20 s at 60 Hz)
  const frames = new Float64Array(CAP * 4);       // [interval, sim, vis, render] per rendered frame
  const extraBuf = new Float64Array(CAP * 2);     // [drawCalls, triangles]
  let head = 0, count = 0;
  const LONG = [33.333, 50, 100];

  const api = {
    overlayEnabled: false,
    chunkGenMs: 0,          // accumulated world-chunk generation time (main thread, all work units)
    chunkGenCount: 0,
    bootGenMs: 0,           // initial world generation duration
    gpuSupported: false,    // true only if a timer-query extension exists
    gpuMs: null,            // last RESOLVED GPU frame time (ms), null until a query resolved
    gpuSamples: 0,
    lastExtras: null,
    lastInfo: null,
    lastRawMs: null,        // last rendered-frame interval (unclamped)
    lastRafMs: null,        // last requestAnimationFrame callback interval (includes limiter-skipped callbacks)
    lastSimDtMs: null,      // clamped simulation delta used by the game for that frame
    // totals since reset (not limited by the rolling window)
    total: { frames: 0, timeMs: 0, long33: 0, long50: 0, long100: 0, maxMs: 0, gaps: 0, dbgFrames: 0, inactiveFrames: 0 },
    _gap: true,

    reset() {
      head = 0; count = 0; api._gap = true;
      api.total = { frames: 0, timeMs: 0, long33: 0, long50: 0, long100: 0, maxMs: 0, gaps: 0, dbgFrames: 0, inactiveFrames: 0 };
    },
    /** The next interval spans a suspension and must not be recorded. */
    markGap(reason) { if (!api._gap) api.total.gaps++; api._gap = true; api.gapReason = reason || 'gap'; },
    noteDebugFrame() { api.total.dbgFrames++; api._gap = true; },
    noteInactiveFrame() { api.total.inactiveFrames++; api._gap = true; },

    /**
     * Record one RENDERED frame. dtMs = genuine interval since the previous rendered frame (unclamped).
     * sim/vis/render = CPU durations in ms. info = renderer.info. Returns false when the frame was not recorded.
     */
    pushFrame(dtMs, simMs, visMs, renderMs, info, extras) {
      api.lastInfo = info || null;
      api.lastExtras = extras || null;
      if (api._gap || !(dtMs > 0) || !isFinite(dtMs)) { api._gap = false; return false; }
      const i = head * 4;
      frames[i] = dtMs; frames[i + 1] = simMs; frames[i + 2] = visMs; frames[i + 3] = renderMs;
      const j = head * 2;
      extraBuf[j] = info ? info.render.calls : 0;
      extraBuf[j + 1] = info ? info.render.triangles : 0;
      head = (head + 1) % CAP;
      if (count < CAP) count++;
      const T = api.total;
      T.frames++; T.timeMs += dtMs;
      if (dtMs > LONG[0]) T.long33++;
      if (dtMs > LONG[1]) T.long50++;
      if (dtMs > LONG[2]) T.long100++;
      if (dtMs > T.maxMs) T.maxMs = dtMs;
      api.lastRawMs = dtMs;
      return true;
    },

    addChunkGen(ms) { api.chunkGenMs += ms; api.chunkGenCount++; },

    /** Aggregated statistics over the rolling window (active, rendered frames only). */
    snapshot() {
      const n = count;
      if (!n) {
        return { frames: 0, elapsedMs: 0, fpsAvg: null, fpsNow: null, fpsMedian: null, fps1Low: null, p95FrameMs: null, p99FrameMs: null, maxFrameMs: null,
          avgFrameMs: null, long33: 0, long50: 0, long100: 0, simMs: null, visMs: null, renderMs: null, drawCalls: null, triangles: null };
      }
      const dts = new Float64Array(n);
      let simS = 0, visS = 0, renS = 0, calls = 0, tris = 0, sumDt = 0, l33 = 0, l50 = 0, l100 = 0, mx = 0;
      for (let k = 0; k < n; k++) {
        const slot = (head - n + k + CAP) % CAP, idx = slot * 4, e = slot * 2;
        const d = frames[idx];
        dts[k] = d; sumDt += d;
        simS += frames[idx + 1]; visS += frames[idx + 2]; renS += frames[idx + 3];
        calls += extraBuf[e]; tris += extraBuf[e + 1];
        if (d > LONG[0]) l33++;
        if (d > LONG[1]) l50++;
        if (d > LONG[2]) l100++;
        if (d > mx) mx = d;
      }
      // current FPS: the most recent ~1 s of rendered frames
      let nowN = 0, nowT = 0;
      for (let k = n - 1; k >= 0 && nowT < 1000; k--) { nowT += dts[k]; nowN++; }
      const sorted = Float64Array.from(dts).sort();
      // nearest-rank percentile (never interpolates a slow frame away)
      const pct = (p) => sorted[Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1))];
      // 1 % low = frames / time over the slowest 1 % of frames
      const worstN = Math.max(1, Math.ceil(n * 0.01));
      let worstSum = 0;
      for (let k = n - worstN; k < n; k++) worstSum += sorted[k];
      const medianDt = n % 2 ? sorted[(n - 1) >> 1] : (sorted[n / 2] + sorted[n / 2 - 1]) / 2;
      return {
        frames: n,
        elapsedMs: sumDt,
        fpsAvg: 1000 * n / sumDt,                 // rendered frames / elapsed time
        fpsNow: nowT > 0 ? 1000 * nowN / nowT : null,
        fpsMedian: medianDt > 0 ? 1000 / medianDt : null,
        fps1Low: worstSum > 0 ? 1000 * worstN / worstSum : null,
        p95FrameMs: pct(0.95), p99FrameMs: pct(0.99), maxFrameMs: mx,
        avgFrameMs: sumDt / n,
        long33: l33, long50: l50, long100: l100,
        simMs: simS / n, visMs: visS / n, renderMs: renS / n,
        drawCalls: calls / n, triangles: tris / n
      };
    },

    // ---- GPU timing: only with a real timer-query extension; results arrive asynchronously ----
    attachGl(gl) {
      try {
        api._gl = gl;
        const isGl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
        api._tq = isGl2 ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : gl.getExtension('EXT_disjoint_timer_query');
        api._gl2 = isGl2;
        api.gpuSupported = !!api._tq;
      } catch (e) { api.gpuSupported = false; }
      api._pending = []; api._gpuTick = 0;
    },
    gpuBegin() {
      if (!api.gpuSupported || api._active || (api._gpuTick++ % 30) !== 0 || api._pending.length > 3) return;
      const gl = api._gl, ext = api._tq;
      const q = api._gl2 ? gl.createQuery() : ext.createQueryEXT();
      if (api._gl2) gl.beginQuery(ext.TIME_ELAPSED_EXT, q); else ext.beginQueryEXT(ext.TIME_ELAPSED_EXT, q);
      api._active = q;
    },
    gpuEnd() {
      if (!api._active) return;
      const gl = api._gl, ext = api._tq;
      if (api._gl2) gl.endQuery(ext.TIME_ELAPSED_EXT); else ext.endQueryEXT(ext.TIME_ELAPSED_EXT);
      api._pending.push(api._active); api._active = null;
      // poll older queries (never blocks)
      for (let k = api._pending.length - 1; k >= 0; k--) {
        const q = api._pending[k];
        const avail = api._gl2 ? gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE) : ext.getQueryObjectEXT(q, ext.QUERY_RESULT_AVAILABLE_EXT);
        const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
        if (avail || disjoint) {
          if (avail && !disjoint) {
            const ns = api._gl2 ? gl.getQueryParameter(q, gl.QUERY_RESULT) : ext.getQueryObjectEXT(q, ext.QUERY_RESULT_EXT);
            api.gpuMs = ns / 1e6; api.gpuSamples++;
          }
          if (api._gl2) gl.deleteQuery(q); else ext.deleteQueryEXT(q);
          api._pending.splice(k, 1);
        }
      }
    },

    /** Multi-line text for the in-game overlay. 'n/a' for anything not measured. */
    format() {
      const s = api.snapshot();
      const e = api.lastExtras || {};
      const info = api.lastInfo || {};
      const heap = (typeof performance !== 'undefined' && performance.memory && performance.memory.usedJSHeapSize)
        ? Math.round(performance.memory.usedJSHeapSize / 1048576) + ' MB' : 'n/a';
      const f = (v, d) => (v == null || !isFinite(v)) ? 'n/a' : v.toFixed(d == null ? 1 : d);
      const cs = e.chunkSched || null;
      return [
        `FPS ${f(s.fpsNow, 1)} · avg ${f(s.fpsAvg, 1)} · med ${f(s.fpsMedian, 0)} · 1% low ${f(s.fps1Low, 0)}`,
        `frame ${f(s.avgFrameMs, 1)} ms · p95 ${f(s.p95FrameMs, 1)} · p99 ${f(s.p99FrameMs, 1)} · max ${f(s.maxFrameMs, 0)} ms`,
        `long frames >33 ${s.long33} · >50 ${s.long50} · >100 ${s.long100} (of ${s.frames}) · raw ${f(api.lastRawMs, 1)} ms`,
        `CPU sim ${f(s.simMs, 2)} · vis ${f(s.visMs, 2)} · submit ${f(s.renderMs, 2)} ms (CPU, not GPU)`,
        `GPU frame ${api.gpuSupported ? (api.gpuMs == null ? 'pending' : f(api.gpuMs, 2) + ' ms') : 'n/a (no timer query)'}`,
        `draw ${s.drawCalls == null ? 'n/a' : Math.round(s.drawCalls)} · tris ${s.triangles == null ? 'n/a' : Math.round(s.triangles / 1000) + 'k'} · geo ${info.memory ? info.memory.geometries : 'n/a'} · tex ${info.memory ? info.memory.textures : 'n/a'}`,
        `chunks ${e.chunks != null ? e.chunks : 'n/a'}/${e.plans != null ? e.plans : '—'} · AI visible ${e.aiVisible != null ? e.aiVisible + '/' + e.aiTotal : 'n/a'}`,
        `res ${e.bufW ? e.bufW + '×' + e.bufH : 'n/a'} · preset ${e.preset || 'n/a'} · scale ${f(e.resScale, 2)} · degrade L${e.degrade != null ? e.degrade : '?'}`,
        cs ? `chunk tasks ${cs.queued} queued · unit avg ${f(cs.unitAvgMs, 2)} max ${f(cs.unitMaxMs, 1)} ms · block/frame max ${f(cs.frameMaxMs, 1)} ms · ${cs.workers || 'no workers'}` : 'chunk tasks n/a',
        `JS heap ${heap} (not device memory)`
      ].join('\n');
    }
  };
  return api;
}

if (typeof window !== 'undefined') window.PerformanceProfiler = PerformanceProfiler;
if (typeof module !== 'undefined' && module.exports) module.exports = PerformanceProfiler;
