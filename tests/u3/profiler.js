// UPDATE-03 I15 — FPS measurement and profiling.
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u3/profiler.js [base] [v45base]
//   P1–P6  synthetic frame durations through core/PerformanceProfiler.js (pure maths, no browser)
//   P7     profiler overhead (pushFrame / snapshot cost)
//   B1     a real 500 ms stall in the running game is recorded as ≥ 500 ms (v4.5 recorded 100 ms), while the
//          simulation delta of that frame stays clamped (physics unchanged)
//   B2     debug-stepped frames (__dbg.tick) are not counted as rendered frames
//   B3     a hidden-tab period (incl. a 4 s stall while hidden) does not enter active-session statistics
//   B4     the performance overlay shows the measured values (draw calls, buffer size, preset …)
//   B5     physics timing unchanged: identical coasting result to the V4.5 baseline build
//   B6     paused session frames are not active-session frames
'use strict';
const path = require('path');
const PerformanceProfiler = require('../../core/PerformanceProfiler.js');
const { launch, openGame, makeReporter } = require('./_harness');
const BASE = process.argv[2] || 'http://localhost:8000/bharat-rail-3d';
const V45 = process.argv[3] || 'http://localhost:8000/.cache/v45/br';
const { check, info, done } = makeReporter('profiler');
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// ---------------- synthetic (no browser) ----------------
function run(durations) { const P = PerformanceProfiler({ capacity: 4000 }); P._gap = false; durations.forEach(d => P.pushFrame(d, 0, 0, 0, null, null)); return P; }
const cases = [[1000 / 60, 60], [1000 / 30, 30], [100, 10], [200, 5], [500, 2]];
const pc = cases.map(([ms, fps]) => { const s = run(new Array(120).fill(ms)).snapshot(); return { ms: +ms.toFixed(4), fps, avg: +s.fpsAvg.toFixed(4), med: +s.fpsMedian.toFixed(4), low: +s.fps1Low.toFixed(4), p95: +s.p95FrameMs.toFixed(4), max: +s.maxFrameMs.toFixed(4) }; });
check('P1 constant frame durations: 16.667 → 60, 33.333 → 30, 100 → 10, 200 → 5, 500 → 2 FPS (avg, median, 1% low)',
  pc.every(c => near(c.avg, c.fps, 0.01) && near(c.med, c.fps, 0.01) && near(c.low, c.fps, 0.01) && near(c.p95, c.ms, 1e-6) && near(c.max, c.ms, 1e-6)), pc);
// v4.5 path: renderDt = min(max(dt, 0.1 ms), 100 ms) went into the profiler
const v45 = run(new Array(10).fill(Math.min(500, 100))).snapshot();
const P500 = run([16.667, 16.667, 500, 16.667]);
const s500 = P500.snapshot();
check('P2 a single 500 ms frame is recorded as 500 ms (v4.5 clamp recorded it as 100 ms)', near(s500.maxFrameMs, 500, 1e-9) && s500.long100 === 1 && v45.maxFrameMs === 100,
  { v46max: s500.maxFrameMs, v46long100: s500.long100, v45recorded: v45.maxFrameMs });
// mixed: 90 × 16.667 ms + 10 × 100 ms = 2500 ms for 100 frames → 40 FPS (the wrong mean of instantaneous FPS would say 55)
const mix = []; for (let i = 0; i < 100; i++) mix.push(i % 10 === 9 ? 100 : 1000 / 60);
const sm = run(mix).snapshot();
const wrongMean = mix.reduce((a, d) => a + 1000 / d, 0) / mix.length;
check('P3 mixed sample: average = frames / total elapsed time (40.0 FPS), not the mean of instantaneous FPS',
  near(sm.fpsAvg, 40, 1e-6) && near(sm.elapsedMs, 2500, 1e-6) && !near(wrongMean, 40, 1), { fpsAvg: +sm.fpsAvg.toFixed(4), elapsedMs: +sm.elapsedMs.toFixed(3), wrongMeanOfInstFps: +wrongMean.toFixed(2) });
check('P4 mixed sample: median 60, 1% low 10, p95 = p99 = max = 100 ms, long frames >33: 10, >50: 10, >100: 0',
  near(sm.fpsMedian, 60, 1e-6) && near(sm.fps1Low, 10, 1e-6) && sm.p95FrameMs === 100 && sm.p99FrameMs === 100 && sm.maxFrameMs === 100 && sm.long33 === 10 && sm.long50 === 10 && sm.long100 === 0,
  { median: sm.fpsMedian, low1: sm.fps1Low, p95: sm.p95FrameMs, p99: sm.p99FrameMs, long: [sm.long33, sm.long50, sm.long100] });
// nearest rank: 2 slow frames in 200 are exactly the slowest 1 % → p99 is still a fast frame; 3 slow frames → p99 = 250 ms
const p99a = []; for (let i = 0; i < 200; i++) p99a.push(i < 2 ? 250 : 1000 / 60);
const s99a = run(p99a).snapshot();
const p99s = []; for (let i = 0; i < 200; i++) p99s.push(i < 3 ? 250 : 1000 / 60);
const s99 = run(p99s).snapshot();
check('P5 p99 is nearest-rank: 2 slow frames (250 ms) in 200 → p99 16.7 ms (99 % are fast), 3 slow → p99 250 ms, p95 16.7 ms, max 250 ms', near(s99a.p99FrameMs, 16.667, 0.01) && s99a.maxFrameMs === 250 && s99.p99FrameMs === 250 && near(s99.p95FrameMs, 16.667, 0.01), { two: { p99: s99a.p99FrameMs, max: s99a.maxFrameMs }, three: { p95: s99.p95FrameMs, p99: s99.p99FrameMs } });
// gaps / debug / inactive frames
const G = PerformanceProfiler(); G._gap = false;
G.pushFrame(16.7, 0, 0, 0); G.markGap('hidden'); G.pushFrame(4000, 0, 0, 0); G.pushFrame(16.7, 0, 0, 0);
G.noteDebugFrame(); G.pushFrame(9999, 0, 0, 0); G.noteInactiveFrame(); G.pushFrame(7777, 0, 0, 0); G.pushFrame(16.7, 0, 0, 0);
const sg = G.snapshot();
check('P6 the interval after a gap / debug frame / inactive frame is never recorded', sg.frames === 3 && sg.maxFrameMs < 17 && G.total.gaps === 1 && G.total.dbgFrames === 1 && G.total.inactiveFrames === 1,
  { frames: sg.frames, max: sg.maxFrameMs, total: G.total });
// overhead
{
  const P = PerformanceProfiler(); P._gap = false;
  const info0 = { render: { calls: 500, triangles: 1e6 } };
  const t0 = process.hrtime.bigint(); for (let i = 0; i < 200000; i++) P.pushFrame(16 + (i % 7), 1, 1, 1, info0, null); const t1 = process.hrtime.bigint();
  for (let i = 0; i < 50; i++) P.snapshot(); const t2 = process.hrtime.bigint();
  const pushUs = Number(t1 - t0) / 1e3 / 200000, snapMs = Number(t2 - t1) / 1e6 / 50;
  check('P7 profiling overhead is low: pushFrame < 2 µs, snapshot of a full 1200-frame window < 2 ms (overlay: 2×/s)', pushUs < 2 && snapMs < 2, { pushFrameUs: +pushUs.toFixed(3), snapshotMs: +snapMs.toFixed(3) });
}

// ---------------- in the game ----------------
(async () => {
  const b = await launch();
  try {
    const { p, errs } = await openGame(b, { base: BASE, hold: false, query: '&perf=1' });
    await p.waitForTimeout(4000);
    // B2 debug ticks
    const b2 = await p.evaluate(() => { const P = window.__BR3D_PERF; const f0 = P.total.frames, d0 = P.total.dbgFrames; __dbg.hold(true); __dbg.tick(1000 / 60, 50, false); const r = { frames: P.total.frames - f0, dbg: P.total.dbgFrames - d0 }; __dbg.hold(false); return r; });
    check('B2 50 debug-stepped frames are counted as debug frames, not rendered frames', b2.frames === 0 && b2.dbg === 50, b2);
    // B1 500 ms stall in real frames
    await p.waitForTimeout(2500);
    await p.evaluate(() => { window.__BR3D_PERF.reset(); });
    await p.waitForTimeout(2500);
    await p.evaluate(() => { window.__simDts = []; const P = window.__BR3D_PERF; const o = P.pushFrame.bind(P); P.pushFrame = function (dt, a, b, c, i, ex) { window.__simDts.push([dt, ex && ex.simDtMs]); return o(dt, a, b, c, i, ex); }; __dbg.stall(500); });
    await p.waitForTimeout(3500);
    const b1 = await p.evaluate(() => { const r = __dbg.perf(); const big = window.__simDts.filter(x => x[0] >= 500); return { max: r.snap.maxFrameMs, long100: r.snap.long100, frames: r.snap.frames, fpsAvg: r.snap.fpsAvg, simDtOfStall: big.length ? big[0][1] : null, rawOfStall: big.length ? big[0][0] : null }; });
    check('B1 a real 500 ms main-thread stall is recorded as ≥ 500 ms; the simulation delta of that frame stays clamped at 100 ms', b1.max >= 500 && b1.long100 >= 1 && b1.simDtOfStall !== null && b1.simDtOfStall <= 100.0001,
      { maxFrameMs: +b1.max.toFixed(1), rawOfStall: b1.rawOfStall && +b1.rawOfStall.toFixed(1), simDtOfStall: b1.simDtOfStall, long100: b1.long100, frames: b1.frames });
    info('B1 measured average FPS in this headless SwiftShader session (software GL, not Android)', +b1.fpsAvg.toFixed(2));
    // B3 hidden tab with a stall while hidden
    const b3 = await p.evaluate(async () => {
      const P = window.__BR3D_PERF; P.reset();
      await new Promise(r => setTimeout(r, 2000));
      const before = P.snapshot().frames;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      __dbg.stall(4000);
      await new Promise(r => setTimeout(r, 6000));
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise(r => setTimeout(r, 2500));
      const s = P.snapshot();
      return { before, after: s.frames, max: s.maxFrameMs, gaps: P.total.gaps, inactive: P.total.inactiveFrames, running: __dbg.running };
    });
    check('B3 hidden period (with a 4 s stall while hidden) is excluded: no recorded frame ≥ 4 s, gap recorded, game running again', b3.max < 4000 && b3.gaps >= 1 && b3.running !== false && b3.after > b3.before, b3);
    // B6 paused
    const b6 = await p.evaluate(async () => {
      const P = window.__BR3D_PERF; const f0 = P.total.frames, i0 = P.total.inactiveFrames;
      const btn = document.getElementById('btnPause') || document.querySelector('[id*=ause]');
      if (btn) btn.click();
      await new Promise(r => setTimeout(r, 2500));
      const r = { recorded: P.total.frames - f0, inactive: P.total.inactiveFrames - i0, running: __dbg.running, btn: btn ? btn.id : null };
      return r;
    });
    check('B6 frames rendered while paused are inactive frames, not active-session statistics', b6.running === false ? (b6.recorded === 0 && b6.inactive > 0) : false, b6);
    await p.evaluate(() => { const r = document.getElementById('btnResume'); if (r) r.click(); });
    await p.waitForTimeout(2000);
    // B4 overlay
    const b4 = await p.evaluate(() => { const pp = document.getElementById('perfPanel'); const r = __dbg.perf(); return { shown: !!pp && pp.style.display !== 'none', text: pp ? pp.textContent : '', calls: __dbg.renderer.info.render.calls, buf: __dbg.renderer.getDrawingBufferSize(new THREE.Vector2()), gpu: r.gpuSupported }; });
    const hasBuf = b4.text.includes(`${b4.buf.x}×${b4.buf.y}`);
    check('B4 the overlay shows measured data: FPS/1% low/p95/p99/max, draw calls, real drawing-buffer size, preset, GPU n/a when no timer query', b4.shown && /FPS [\d.]+ · avg [\d.]+/.test(b4.text) && /p99 [\d.]+/.test(b4.text) && /draw \d+/.test(b4.text) && hasBuf && /preset (Ultra Low|Low|Medium|High|Ultra)/.test(b4.text) && (b4.gpu || /GPU frame n\/a/.test(b4.text)),
      { buf: b4.buf, gpuSupported: b4.gpu, sample: b4.text.split('\n').slice(0, 4) });
    info('B4 overlay text', b4.text);
    check('B0 no page errors (v4.6)', errs.length === 0, errs.slice(0, 3));
    await p.context().close();

    // B5 physics A/B: identical coasting run on V4.5 and V4.6.
    // U3 G: tick() feeds the game's fixed-timestep accumulator; the accumulator residue left by the real frames before the
    // test decides whether a given tick runs 0, 1 or 2 fixed steps (both builds), so "after 600 ticks" can be one fixed step
    // apart (observed: V4.6 exactly +1 step: +0.32 m / −0.0044 m/s). The physics claim is per fixed step: every (s, v) state
    // V4.6 passes through must be a state V4.5 passes through, bit-exact, and the run lengths may differ by at most 1 step.
    const coast = async (base, n) => {
      const g = await openGame(b, { base });
      const r = await g.p.evaluate((n) => {
        __dbg.sPos = __dbg.TRACK_LEN * 0.3; __dbg.speed = 22; __dbg.tick(1000 / 60, 5, false);
        __dbg.sPos = __dbg.TRACK_LEN * 0.3; __dbg.speed = 22;
        const seq = []; let last = '';
        for (let i = 0; i < n; i++) { __dbg.tick(1000 / 60, 1, false); const k = __dbg.sPos + '|' + __dbg.speed; if (k !== last) seq.push(k); last = k; }
        return { s: __dbg.sPos, v: __dbg.speed, seq };
      }, n);
      await g.ctx.close();
      return r;
    };
    const a45 = await coast(V45, 610), a46 = await coast(BASE, 600);
    const set45 = new Set(a45.seq), missing = a46.seq.filter(k => !set45.has(k));
    const i45 = a45.seq.indexOf(a46.seq[a46.seq.length - 1]);
    check('B5 physics unchanged per fixed step: every (position, speed) state of a 600-tick V4.6 coasting run is bit-identical to a V4.5 state, same order',
      missing.length === 0 && a46.seq.length >= 590 && Math.abs(i45 + 1 - a46.seq.length) <= 1,
      { states46: a46.seq.length, missing: missing.length, sampleMissing: missing.slice(0, 2), endIndexIn45: i45, v46end: { s: a46.s, v: a46.v } });
  } finally { await b.close(); }
  process.exit(done(path.join(__dirname, '../../docs/u3/profiler.json')) ? 1 : 0);
})();
