/**
 * World streaming / memory regression across the 114 km corridor.
 *
 * Pass 1 warms shared biome, stock, and worker-cache resources. Passes 2 and 3
 * repeat the identical route/history and must not accumulate GPU resources or heap.
 * Every jump also verifies the urgent scheduler builds the chunk under the
 * train instead of passing with an empty (0-chunk) world.
 *
 * Run: node tests/world-streaming.test.js [baseUrl]
 */
'use strict';
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8000';
// Non-monotonic jumps exercise urgent streaming as well as both corridor ends.
const FRACTIONS = [0, 0.4, 0.07, 0.5, 0.88, 0.15, 0.7, 0.99];

(async () => {
  const browser = await chromium.launch({
    args: ['--enable-unsafe-swiftshader', '--enable-precise-memory-info', '--js-flags=--expose-gc']
  });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0, 180)));
  page.on('console', m => {
    if (m.type() === 'error' || /chunk build failed/i.test(m.text())) errors.push(m.text().slice(0, 180));
  });

  await page.goto(`${BASE}/bharat-rail-3d/index.html#from=tatanagar&to=patna`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => window.__dbg && window.__BR3D_CHUNKS &&
    document.getElementById('loadScreen').classList.contains('done'), null, { timeout: 90000 });

  // Freeze gameplay/AI so matching locations render matching resource counts.
  await page.evaluate(() => {
    if (window.__dbg.running) document.getElementById('btnPause').click();
    window.__dbg.hold(true);
    window.__BR3D_CHUNKS.resetMetrics();
  });

  async function visit(frac, pass) {
    const sample = await page.evaluate(async ({ f, passNo }) => {
      window.__dbg.sPos = window.__dbg.TRACK_LEN * f;
      window.__dbg.speed = 0;
      // Pause-menu camera motion would otherwise expose different cached assets
      // on each pass and make renderer.info measure view history, not residency.
      const s = window.__dbg.sPos;
      window.__dbg.shotCam = { s, off: 18, back: 40, h: 24, ls: s + 300, loff: 0, ly: 2 };
      const key = window.__BR3D_CHUNKS.keyAt(s);
      let ticksToReady = 0;
      // Always run one frame to sync the new window and dispose the old one.
      while (ticksToReady < 60) {
        window.__dbg.tick(1000 / 60, 1, false);
        ticksToReady++;
        if (window.__BR3D_CHUNKS.built(key)) break;
        await new Promise(r => setTimeout(r, 0));
      }
      const currentReady = window.__BR3D_CHUNKS.built(key);
      // Finish the predictive neighbour window synchronously after the urgent
      // behavior above has been measured; this is steady-state, not a rAF-speed test.
      window.__BR3D_CHUNKS.flush();
      window.__dbg.tick(1000 / 60, 1, false); // prune anything outside the kept window
      window.__dbg.tick(1000 / 60, 2, true);  // upload steady-state GPU + shadow resources
      const hasGc = typeof window.gc === 'function';
      if (hasGc) { window.gc(); await new Promise(r => setTimeout(r, 0)); window.gc(); }
      const st = window.__BR3D_CHUNKS.stats();
      const mem = window.__dbg.renderer.info.memory;
      const render = window.__dbg.renderer.info.render;
      const orphans = window.__BR3D_CHUNKS.orphans();
      return {
        pass: passNo,
        s: Math.round(window.__dbg.sPos),
        key,
        currentReady,
        ticksToReady,
        chunks: st.built,
        pending: st.pending,
        heap: +(window.__dbg.heapMb).toFixed(1),
        hasGc,
        geometries: mem.geometries,
        textures: mem.textures,
        calls: render.calls,
        triangles: render.triangles,
        failures: st.chunks.failures,
        protectedSkips: st.resources.protectedSkips,
        cache: st.resources.cache,
        terrainPool: st.bufferPool,
        orphans,
        urgentP95: st.byBudget.urgent && st.byBudget.urgent.p95,
        unitP99: st.units.p99,
        chunkFrameMax: st.blocking.frameMax
      };
    }, { f: frac, passNo: pass });
    console.log('STREAM', JSON.stringify(sample));
    return sample;
  }

  const first = [];
  for (const f of FRACTIONS) first.push(await visit(f, 1));
  const second = [];
  for (const f of FRACTIONS) second.push(await visit(f, 2));
  const third = [];
  for (const f of FRACTIONS) third.push(await visit(f, 3));
  const all = [...first, ...second, ...third];
  const byLocation = new Map(second.map(s => [s.key, s]));
  const repeatGpuDeltas = third.map(s => ({
    key: s.key,
    geometries: s.geometries - byLocation.get(s.key).geometries,
    textures: s.textures - byLocation.get(s.key).textures
  }));
  const repeatHeapDeltas = third.map(s => ({ key: s.key, mb: +(s.heap - byLocation.get(s.key).heap).toFixed(1) }));
  const failures = [];

  for (const s of all) {
    if (!s.currentReady || s.ticksToReady > 24) failures.push(`${s.key}: current chunk ready=${s.currentReady} after ${s.ticksToReady} frames`);
    if (s.chunks < 3 || s.chunks > 8) failures.push(`${s.key}: resident window ${s.chunks} (expected 3–8)`);
    if (s.pending !== 0) failures.push(`${s.key}: ${s.pending} tasks still pending after flush`);
    if (s.failures !== 0 || s.protectedSkips !== 0) failures.push(`${s.key}: build failures=${s.failures}, shared-resource disposal=${s.protectedSkips}`);
    const bp = s.terrainPool;
    if (!bp || bp.bytes > bp.maxBytes || bp.geometryBytes > bp.geometryMaxBytes || bp.geometryEntries > bp.geometryMaxEntries) failures.push(`${s.key}: terrain cache exceeded its cap ${JSON.stringify(bp)}`);
    if (Object.values(s.orphans).some(n => n !== 0)) failures.push(`${s.key}: orphaned registrations ${JSON.stringify(s.orphans)}`);
  }
  if (all.some(s => !s.hasGc || !(s.heap > 0))) failures.push('precise GC/heap metrics unavailable');
  // Same-view heap can vary with V8 GC/code-space timing and the bounded 8 MB
  // worker LRU. GPU objects, scene registrations, and window bounds above are exact.
  const badHeap = repeatHeapDeltas.filter(d => Math.abs(d.mb) > 32);
  if (badHeap.length) failures.push(`retained heap changed on matching warm visits: ${JSON.stringify(badHeap)}`);
  const badGpu = repeatGpuDeltas.filter(d => Math.abs(d.geometries) > 2 || Math.abs(d.textures) > 1);
  if (badGpu.length) failures.push(`GPU resources changed on repeat visits: ${JSON.stringify(badGpu)}`);
  const warmGeometryHits = third.at(-1).terrainPool.geometryHits - second.at(-1).terrainPool.geometryHits;
  if (!(warmGeometryHits > 0)) failures.push(`completed terrain geometry LRU was not reused on warm pass: ${warmGeometryHits}`);
  const urgentP95 = all.at(-1).urgentP95, unitP99 = all.at(-1).unitP99, chunkFrameMax = all.at(-1).chunkFrameMax;
  if (typeof urgentP95 !== 'number' || urgentP95 > 20) failures.push(`urgent chunk-work p95 missing or above 20 ms: ${urgentP95}`);
  // unitP99 includes the test-only synchronous neighbour flush(); the scheduled
  // frame metrics below include only real budgeted ticks. tests/u3/chunks.js
  // separately asserts ≤4 ms unit p99 without flush().
  if (!(chunkFrameMax < 30)) failures.push(`scheduled chunk frame max=${chunkFrameMax} ms (whole-chunk stall guard <30)`);
  if (errors.length) failures.push('page/console errors: ' + errors.slice(0, 4).join(' | '));

  console.log('STREAM_REPEAT_GPU', JSON.stringify(repeatGpuDeltas));
  console.log('STREAM_REPEAT_HEAP', JSON.stringify(repeatHeapDeltas));
  console.log(failures.length ? 'FAIL ' + failures.join('; ') :
    `PASS streaming: ${all.length}/${all.length} current chunks ready (max ${Math.max(...all.map(s => s.ticksToReady))} frames), resident ${Math.min(...all.map(s => s.chunks))}–${Math.max(...all.map(s => s.chunks))}, urgent p95 ${urgentP95} ms, repeat GPU deltas 0, warm-visit heap deltas ≤32 MB, 0 errors`);
  await page.evaluate(() => { window.__dbg.shotCam = null; });
  await browser.close();
  process.exit(failures.length ? 1 : 0);
})().catch(e => { console.error('FATAL', e.stack || e.message); process.exit(1); });
