/**
 * Reproducible performance benchmarks (A–I) for Bharat Rail 3D.
 * Usage: node tests/benchmark.js [baseUrl] [label] [sampleMs]
 * Writes /tmp/pw/bench_<label>.json and prints a summary table.
 * Conditions are identical between runs; differences are real changes.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = process.argv[2] || 'http://localhost:8000';
const LABEL = process.argv[3] || 'run';
const SAMPLE_MS = parseInt(process.argv[4] || '20000', 10);

const JR = 'tatanagar-ranchi';
const JRL = 'tatanagar-patna';
const SCENARIOS = [
  { id: 'A', name: 'Countryside baseline', journey: JR, cam: 1, pos: '(D)=>(D.chandil+D.muri)/2' },
  { id: 'B', name: 'Forest corridor', journey: JR, cam: 1, pos: '(D)=>(D.salgajhari != null ? D.salgajhari - 600 : D.govindpur)' },   // U3: Chakradharpur is not on tatanagar-ranchi (B was NaN in every earlier report)
  { id: 'C', name: 'Industrial region', journey: JR, cam: 1, pos: '(D)=>D.adityapur+1200' },
  { id: 'D', name: 'Large station (exterior)', journey: JR, cam: 7, pos: '(D)=>D.tatanagar-30' },
  { id: 'E', name: 'Night journey', journey: JR, cam: 1, pos: '(D)=>(D.chandil+D.muri)/2', theme: /moon|night|mid/i },
  { id: 'F', name: 'Heavy monsoon', journey: JR, cam: 1, pos: '(D)=>(D.chandil+D.muri)/2', theme: /monsoon/i },
  { id: 'H', name: 'Busy junction + AI', journey: JRL, cam: 7, pos: '(D)=>D.gaya-30' },
  { id: 'I', name: 'Passenger interior (cab)', journey: JR, cam: 1, pos: '(D)=>D.tatanagar-30' }
];

async function bootJourney(page, journey) {
  await page.goto(`${BASE}/bharat-rail-3d/index.html${journey ? '#from=' + journey.split('-').join('&to=') : ''}`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__dbg && window.__dbg.running, null, { timeout: 150000 }).catch(() => {});
  await page.waitForTimeout(8000);
}

const MEASURE = (ms) => `async () => {
  const d = window.__dbg, P = window.__BR3D_PERF;
  if (!P) return { error: 'no profiler' };
  P.reset();
  await new Promise(r => setTimeout(r, ${ms}));
  const s = P.snapshot(), info = d.renderer.info;
  return {
    frames: s.frames,
    fpsAvg: s.fpsAvg && +s.fpsAvg.toFixed(2), fpsMedian: s.fpsMedian && +s.fpsMedian.toFixed(2),
    fps1Low: s.fps1Low && +s.fps1Low.toFixed(2), p95FrameMs: s.p95FrameMs && +s.p95FrameMs.toFixed(1),
    p99FrameMs: s.p99FrameMs != null ? +s.p99FrameMs.toFixed(1) : null, maxFrameMs: s.maxFrameMs != null ? +s.maxFrameMs.toFixed(1) : null,
    long50: s.long50 != null ? s.long50 : null, long100: s.long100 != null ? s.long100 : null,
    simMs: s.simMs && +s.simMs.toFixed(2), visMs: s.visMs && +s.visMs.toFixed(2), submitMs: s.renderMs && +s.renderMs.toFixed(2),
    calls: info.render.calls, tris: info.render.triangles,
    geo: info.memory.geometries, tex: info.memory.textures,
    programs: info.programs ? info.programs.length : null,
    chunks: d.chunkCount, ai: d.aiCount,
    heapMb: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null
  };
}`;

// UPDATE-03 I15: a scenario is only VALID when the game really initialised, the route exists, the position is
// finite and inside the route, the requested camera is active, the scene has world chunks and frames are being
// rendered. Invalid scenarios are reported as invalid (never silently averaged into the results).
async function validate(page, sc, setup) {
  return page.evaluate(async ([sc, setup]) => {
    const d = window.__dbg, bad = [];
    if (!d) return { valid: false, reasons: ['__dbg missing (game not initialised)'] };
    if (!d.stations || d.stations.length < 2) bad.push('route has no stations');
    if (!(d.TRACK_LEN > 0) || !isFinite(d.TRACK_LEN)) bad.push('route length invalid');
    if (!isFinite(setup.s) || !isFinite(d.sPos) || d.sPos < 0 || d.sPos > d.TRACK_LEN) bad.push('scenario position not finite / outside the route: ' + setup.s);
    if (sc.cam != null && d.camMode !== sc.cam) bad.push('camera ' + d.camMode + ' active, ' + sc.cam + ' requested');
    if (!(d.chunkCount > 0)) bad.push('no world chunks loaded');
    const ls = document.getElementById('loadScreen'); if (ls && !ls.classList.contains('done')) bad.push('loading screen still visible');
    if (!window.THREE || !d.renderer) bad.push('renderer missing');
    const f0 = d.renderer.info.render.frame; await new Promise(r => setTimeout(r, 3000));
    if (!(d.renderer.info.render.frame > f0)) bad.push('rendering not active (no frames in 3 s)');
    return { valid: !bad.length, reasons: bad };
  }, [sc, setup]);
}

(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  const results = {};
  const errors = [];

  const ONLY = process.env.BENCH_ONLY || '';   // optional: e.g. BENCH_ONLY=G (repeat a single scenario); default runs all
  for (const sc of SCENARIOS) {
    if (ONLY && !ONLY.includes(sc.id)) continue;
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('pageerror', e => errors.push(sc.id + ': ' + e.message.slice(0, 120)));
    try {
      await bootJourney(page, sc.journey);
      const setup = await page.evaluate((sc) => {
        const d = window.__dbg;
        const D = {};
        d.stations.forEach(st => { D[st.id] = st.s; });
        const s = eval(sc.pos)(D);
        d.sPos = s; d.speed = 0;
        if (sc.theme) {
          const idx = window.__data.IR_THEMES.findIndex(t => sc.theme.test(t.name));
          if (idx >= 0) d.applyTheme(idx);
        }
        d.camMode = sc.cam;
        return { s: Math.round(s), theme: sc.theme ? 'applied' : null, cam: sc.cam };
      }, sc);
      await page.waitForTimeout(12000);
      // U3 I16: scenery streams asynchronously with a per-frame budget; at SwiftShader frame rates (~1 fps) the first
      // chunk under the train can take longer than the fixed 12 s - wait for it (max 90 s) and record the wait.
      setup.chunkWaitMs = await page.evaluate(async () => { const t0 = performance.now(); while (!(window.__dbg.chunkCount > 0) && performance.now() - t0 < 90000) await new Promise(r => setTimeout(r, 500)); return Math.round(performance.now() - t0); });
      const v = await validate(page, sc, setup);
      const m = await page.evaluate(`(${MEASURE(SAMPLE_MS)})()`);
      if (!(m.frames > 0)) { v.valid = false; v.reasons.push('no rendered frames measured'); }
      results[sc.id] = { name: sc.name, ...setup, ...m, valid: v.valid, invalidReasons: v.reasons };
      if (!v.valid) console.log(`${sc.id} INVALID: ${v.reasons.join('; ')}`);
      console.log(`${sc.id} ${sc.name}: fps ${m.fpsAvg} · p95 ${m.p95FrameMs}ms · sim ${m.simMs}ms · vis ${m.visMs}ms · submit ${m.submitMs}ms · draw ${m.calls} · tris ${m.tris} · chunks ${m.chunks} · heap ${m.heapMb}`);
    } catch (e) {
      results[sc.id] = { name: sc.name, error: String(e).slice(0, 200) };
      console.log(`${sc.id} FAILED: ${e}`);
    }
    await page.close();
  }

  // G: streaming benchmark (tatanagar→patna, teleport sequence, chunk-gen + heap)
  if (!ONLY || ONLY.includes('G')) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('pageerror', e => errors.push('G: ' + e.message.slice(0, 120)));
    try {
      await bootJourney(page, JRL);
      const m = await page.evaluate(`(async () => {
        const d = window.__dbg, P = window.__BR3D_PERF;
        P.chunkGenMs = 0; P.chunkGenCount = 0; P.reset();
        const heap0 = performance.memory.usedJSHeapSize / 1048576;
        const TL = d.TRACK_LEN;
        for (const f of [0.02, 0.2, 0.4, 0.6, 0.8, 0.95]) { d.sPos = TL * f; d.speed = 0; await new Promise(r => setTimeout(r, 9000)); }
        const heap1 = performance.memory.usedJSHeapSize / 1048576;
        const s = P.snapshot(), info = d.renderer.info;
        return { chunkGenAvgMs: P.chunkGenCount ? +(P.chunkGenMs / P.chunkGenCount).toFixed(1) : null, chunkGenCount: P.chunkGenCount,
          heap0: +heap0.toFixed(1), heap1: +heap1.toFixed(1), fpsAvg: s.fpsAvg && +s.fpsAvg.toFixed(2), p95FrameMs: s.p95FrameMs && +s.p95FrameMs.toFixed(1),
          calls: info.render.calls, chunks: d.chunkCount };
      })()`);
      const gv = []; if (!(m.chunkGenCount > 0)) gv.push('no chunks generated'); if (!(m.chunks > 0)) gv.push('no chunks loaded');
      results.G = { name: 'Long regional journey (streaming)', ...m, valid: !gv.length, invalidReasons: gv };
      console.log(`G streaming: chunkGen ${m.chunkGenAvgMs}ms×${m.chunkGenCount} · heap ${m.heap0}→${m.heap1} · fps ${m.fpsAvg} · p95 ${m.p95FrameMs}`);
    } catch (e) {
      results.G = { name: 'Streaming', error: String(e).slice(0, 200) };
      console.log('G FAILED', e);
    }
    await page.close();
  }

  await browser.close();
  fs.writeFileSync(`/tmp/pw/bench_${LABEL}.json`, JSON.stringify({ label: LABEL, base: BASE, sampleMs: SAMPLE_MS, viewport: '1280x720', renderer: 'headless chromium (SwiftShader software GL)', results, errors }, null, 2));
  console.log(`\nsaved /tmp/pw/bench_${LABEL}.json · errors: ${errors.length}${errors.length ? ' · ' + errors.slice(0, 4).join(' | ') : ''}`);
})();
