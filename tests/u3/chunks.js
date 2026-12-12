/* UPDATE-03 I16 — browser tests for asynchronous / incremental scenery streaming (Playwright + SwiftShader).
 *   C1  boot: loading screen closes only when the chunks around the train are built; progress is measured, not faked
 *   C2  determinism: every streamed chunk (scheduler + workers) == the synchronous no-worker build, byte for byte
 *   C3  teleports: no frame blocks for a whole chunk any more (v4.5: one chunk per frame, up to 359 ms on force)
 *   C4  continuous driving (160 km/h and a 540 km/h stress run): the chunk under the train and the next one ahead are
 *       always built before the train arrives; per-frame chunk work stays near the 3 ms budget
 *   C5  revision token / cancellation: in-flight builds are cancelled, partial objects released (no leaks)
 *   C6  worker crash mid-session → main-thread fallback, identical chunks
 *   C7  build exception → one main-thread retry, chunk still built identically, game keeps running
 *   C8  bounded memory: resident chunks, field cache, no shared resource disposed
 *   C9  metrics exposed (task / max unit / completion / blocking / worker / upload)
 *   C10 ?noworkers=1 (no Worker support): same chunks, workers reported off
 * Ticks are awaited one by one so worker messages are delivered between frames, as in the real rAF loop.
 * Run: NODE_PATH=/tmp/pw/node_modules node tests/u3/chunks.js   (ONLY=C10 to run one block) */
'use strict';
const path = require('path');
const { launch, openGame, makeReporter, shot } = require('./_harness');
const ROOT = path.join(__dirname, '..', '..');
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const run = (id) => !ONLY || ONLY.indexOf(id) >= 0;
const R = makeReporter('u3-chunks'), info = R.info, done = R.done;
const check = (id, name, ok, detail) => R.check(id + ' ' + name, ok, detail);   // id + description, then the assertion

async function settle(p, maxTicks) {
  return p.evaluate(async (mx) => {
    let k = 0, maxTick = 0; const t0 = performance.now();
    do { const a = performance.now(); __dbg.tick(1000 / 60, 1, false); maxTick = Math.max(maxTick, performance.now() - a); k++; await new Promise(r => setTimeout(r, 0)); }
    while ((__BR3D_CHUNKS.pending || k < 2) && k < mx);
    return { ticks: k, wallMs: Math.round(performance.now() - t0), maxTickMs: +maxTick.toFixed(1), pending: __BR3D_CHUNKS.pending };
  }, maxTicks || 6000);
}
const hashAll = (p) => p.evaluate(() => __BR3D_CHUNKS.keys().map(k => { const a = __BR3D_CHUNKS.hash(k), b = __BR3D_CHUNKS.hashSync(k); return { k, a: a.hash, b: b.hash, verts: a.verts, inst: a.instances, eq: a.hash === b.hash && a.verts === b.verts && a.instances === b.instances }; }));

(async () => {
  const browser = await launch(['--js-flags=--expose-gc']);
  try {
    // ------------------------------------------------------------ C1 boot / loading screen
    const { p, errs } = await openGame(browser, { freeDrive: false, hash: '#from=tatanagar&to=patna' });
    if (run('C1')) {
      const samples = [];
      for (let i = 0; i < 400; i++) {
        const s = await p.evaluate(() => ({ done: document.getElementById('loadScreen').classList.contains('done'), closing: !!document.getElementById('loadScreen').dataset.closing,
          w: document.getElementById('lsFill').style.width, stage: (document.getElementById('lsStage') || {}).textContent || '', lp: __BR3D_CHUNKS.loadProgress() }));
        samples.push(s);
        if (s.closing) break;
        await p.waitForTimeout(250);
      }
      const last = samples[samples.length - 1];
      const widths = samples.map(s => parseFloat(s.w) || 0);
      const mono = widths.every((w, i) => i === 0 || w >= widths[i - 1] - 0.01);
      const st = await p.evaluate(() => __BR3D_CHUNKS.stats());
      check('C1a', 'loading screen closes only when the chunks around the train are built (not on the first frame)', last.closing && last.lp.ready && !st.loadTimedOut, { lp: last.lp, samples: samples.length });
      check('C1b', 'progress bar is measured and monotonic (82 % → 100 %) with a stage line', mono && widths.length >= 1 && /Building scenery around the train/.test(last.stage), { widths: widths.filter((w, i) => i % Math.ceil(widths.length / 8) === 0 || i === widths.length - 1), stage: last.stage });
      info('C1 boot', { blockingFrameMax: st.blocking.frameMax, loadingBudget: st.budgets.loading, built: st.built, workers: st.workers.map(w => w.name + ':' + w.available) });
    }
    await p.evaluate(() => { document.getElementById('btnFreeDrive').click(); __dbg.hold(true); });
    await p.waitForTimeout(1500);
    await settle(p);

    // ------------------------------------------------------------ C2 determinism
    if (run('C2')) {
      const H = await hashAll(p);
      check('C2a', 'streamed chunks (scheduler + workers) are byte-identical to the synchronous no-worker build', H.length >= 3 && H.every(h => h.eq), H);
      const legacy = await p.evaluate(() => { const k = __BR3D_CHUNKS.keys()[0]; const a = __dbg.chunkHash(k); __dbg.rebuildChunk(k); const b = __dbg.chunkHash(k); return { k, a, b }; });
      check('C2b', 'U2 fingerprint unchanged by a synchronous rebuild (__dbg.chunkHash / rebuildChunk)', legacy.a && legacy.a.h === legacy.b.h && legacy.a.n === legacy.b.n, legacy);
      const tw = await p.evaluate(() => __BR3D_CHUNKS.stats().terrain);
      check('C2c', 'terrain noise and normals really came from the workers', tw.noiseWorker + tw.noiseCache >= 3 && tw.normalsWorker >= 3, tw);
    }

    // ------------------------------------------------------------ C3 teleports
    let refRegs = null;
    if (run('C3') || run('C5')) {
      // C2's synchronous reference chunks are diagnostic-only allocations. Collect them
      // before measuring real streamed frames, just as the long-running leak harness does.
      await p.evaluate(async () => {
        if (typeof window.gc === 'function') { window.gc(); await new Promise(r => setTimeout(r, 0)); window.gc(); }
        __BR3D_CHUNKS.resetMetrics();
      });
      const tele = [];
      // 12 jumps (≈ 40 urgent frames) so the urgent-frame p95 is a percentile, not the single worst frame;
      // f=0.3 stays last (C5 uses that location as its reference)
      for (const f of [0.2, 0.4, 0.6, 0.8, 0.95, 0.07, 0.5, 0.88, 0.15, 0.7, 0.45, 0.3]) {
        await p.evaluate(f => { __dbg.sPos = __dbg.TRACK_LEN * f; __dbg.speed = 0; }, f);
        const r = await p.evaluate(async () => { const key = __BR3D_CHUNKS.keyAt(__dbg.sPos); let k = 0, maxTick = 0;
          while (!__BR3D_CHUNKS.built(key) && k < 4000) { const a = performance.now(); __dbg.tick(1000 / 60, 1, false); maxTick = Math.max(maxTick, performance.now() - a); k++; await new Promise(r => setTimeout(r, 0)); }
          return { key, ticksToReady: k, maxTickMs: +maxTick.toFixed(1) }; });
        const s = await settle(p);
        tele.push(Object.assign({ f }, r, { ticksToSettle: s.ticks, settleMaxTick: s.maxTickMs }));
      }
      const st = await p.evaluate(() => __BR3D_CHUNKS.stats());
      info('C3 teleports', tele);
      info('C3 metrics', { blocking: st.blocking, units: { avg: st.units.avg, p95: st.units.p95, p99: st.units.p99, max: st.units.max, maxKind: st.units.maxKind, over4ms: st.units.over4ms }, chunks: st.chunks, overBudgetFrames: st.overBudgetFrames, framesWithWork: st.framesWithWork });
      if (run('C3')) {
        check('C3a', 'no frame pays for a whole chunk: per-frame chunk work max < 25 ms (v4.5: 85–94 ms per chunk, 359 ms on teleport)', st.blocking.frameMax < 25, { frameMax: st.blocking.frameMax, p95: st.blocking.frameP95 });
        const D = st.byBudget.drive, U = st.byBudget.urgent;
        check('C3b', `per-frame chunk work p95 ≤ 5 ms in frames on the ${st.budgets.drive} ms driving budget (budget + one unit, with GC headroom)`, D.frames > 50 && D.p95 <= 5, { drive: D, all: st.blocking });
        check('C3e', `urgent frames (chunk under the train missing after a jump): p95 ≤ 14 ms (${st.budgets.urgent} ms urgent budget + one unit, with GC headroom), only while that chunk is missing`, U.frames <= 12 * 6 && (U.frames === 0 || U.p95 <= 14), { urgent: U, urgentFrames: st.urgentFrames });
        check('C3c', 'unit p99 ≤ 4 ms', st.units.p99 <= 4, { p95: st.units.p95, p99: st.units.p99, max: st.units.max });
        check('C3d', `chunk under the train becomes ready after every teleport within 12 frames (urgent budget ${st.budgets.urgent} ms; v4.5: same frame, 359 ms stall)`, tele.every(t => t.ticksToReady <= 12), tele.map(t => t.ticksToReady));
        info('C3 urgent', { urgentFrames: st.urgentFrames, budgets: st.budgets });
      }
      refRegs = await p.evaluate(() => __BR3D_CHUNKS.stats().regs);
    }

    // ------------------------------------------------------------ C5 revision / cancellation (at f=0.3, reference regs taken above)
    if (run('C5')) {
      const r = await p.evaluate(async () => {
        const before = __BR3D_CHUNKS.stats().chunks.cancelled;
        __dbg.sPos = __dbg.TRACK_LEN * 0.7;
        for (let i = 0; i < 4; i++) { __dbg.tick(1000 / 60, 1, false); await new Promise(r => setTimeout(r, 0)); }
        const inFlight = __BR3D_CHUNKS.pending;
        const poolBefore = __BR3D_CHUNKS.stats().bufferPool;
        const rev = __BR3D_CHUNKS.revision('test');
        const after = __BR3D_CHUNKS.stats();
        return { inFlight, rev, pendingAfter: after.pending, cancelled: after.chunks.cancelled - before,
          cachedBefore: poolBefore.geometryEntries, cachedAfter: after.bufferPool.geometryEntries,
          cachedBytesAfter: after.bufferPool.geometryBytes, purged: after.bufferPool.revisionPurges - poolBefore.revisionPurges };
      });
      check('C5a', 'revision bump cancels every in-flight build and disposes every old-revision cached terrain geometry', r.inFlight > 0 && r.pendingAfter === 0 && r.cancelled >= r.inFlight && r.cachedBefore > 0 && r.cachedAfter === 0 && r.cachedBytesAfter === 0 && r.purged === r.cachedBefore, r);
      await settle(p);
      await p.evaluate(() => { __dbg.sPos = __dbg.TRACK_LEN * 0.3; });
      await settle(p);
      const regs = await p.evaluate(() => __BR3D_CHUNKS.stats().regs);
      const orph = await p.evaluate(() => __BR3D_CHUNKS.orphans());
      check('C5b', 'after cancelled builds no registration is orphaned (tree instancing, distance culling, smoke); resident set may differ, so counts are reported only', orph.pending === 0 && orph.treeChunks === 0 && orph.distCull === 0 && orph.smoke === 0, { orphans: orph, refRegs, regs });
      const H = await hashAll(p);
      check('C5c', 'chunks rebuilt after the revision are identical to the synchronous build', H.every(h => h.eq), H.map(h => h.k + ':' + h.eq));
    }

    // ------------------------------------------------------------ C4 continuous driving
    if (run('C4')) {
      for (const [label, v, n, f0] of [['160 km/h', 44.4, 6000, 0.12], ['540 km/h stress', 150, 5000, 0.5]]) {
        // start 2 km before the end of the chunk at f0 so the run crosses chunk boundaries
        await p.evaluate(f => { const P = __BR3D_CHUNKS.plans().find(q => q.key === __BR3D_CHUNKS.keyAt(__dbg.TRACK_LEN * f)); __dbg.sPos = Math.max(P.sA, P.sB - 2000); __dbg.speed = 0; }, f0);
        await settle(p);
        await p.evaluate(() => __BR3D_CHUNKS.resetMetrics());
        const r = await p.evaluate(async ([v, n]) => {
          const s0 = __dbg.sPos; let missCur = 0, missAhead = 0, maxTick = 0, built = 0; const keys = new Set();
          const plans = __BR3D_CHUNKS.plans();
          for (let i = 0; i < n; i++) {
            __dbg.speed = v; __dbg.sPos = __dbg.sPos + v / 60;   // constant-speed drive (physics would brake for signals)
            const a = performance.now(); __dbg.tick(1000 / 60, 1, false); maxTick = Math.max(maxTick, performance.now() - a);
            const s = __dbg.sPos, k = __BR3D_CHUNKS.keyAt(s); keys.add(k);
            if (!__BR3D_CHUNKS.built(k)) missCur++;
            const pi = plans.findIndex(P => P.key === k), nx = plans[pi + 1];
            if (nx && nx.sA - s < 1500 && !__BR3D_CHUNKS.built(nx.key)) missAhead++;   // within 1.5 km of the next chunk
            await new Promise(r => setTimeout(r, 0));
          }
          const st = __BR3D_CHUNKS.stats();
          return { km: +((__dbg.sPos - s0) / 1000).toFixed(2), chunksCrossed: keys.size, missCur, missAhead, maxTickMs: +maxTick.toFixed(1), blocking: st.blocking, overBudget: st.overBudgetFrames, framesWithWork: st.framesWithWork, completed: st.chunks.completed, resident: st.built };
        }, [v, n]);
        info('C4 ' + label, r);
        check('C4 ' + label, `driving ${r.km} km across ${r.chunksCrossed} chunks: chunk under the train always built, next chunk built ≥1.5 km before arrival, per-frame chunk work max < 25 ms`, r.missCur === 0 && r.missAhead === 0 && r.blocking.frameMax < 25 && r.chunksCrossed >= 2, r);
      }
    }

    // ------------------------------------------------------------ C6 worker crash
    if (run('C6')) {
      const before = await p.evaluate(() => __BR3D_CHUNKS.stats().terrain);
      await p.evaluate(() => __BR3D_CHUNKS.failWorker());
      await p.waitForTimeout(500);
      await p.evaluate(() => { __dbg.speed = 0; __dbg.sPos = __dbg.TRACK_LEN * 0.07; });
      await settle(p);
      const st = await p.evaluate(() => __BR3D_CHUNKS.stats());
      const H = await hashAll(p);
      const tw = st.workers.find(w => w.name === 'terrain');
      check('C6', 'terrain worker crash → marked dead, noise computed on the main thread, chunks identical', !tw.available && st.terrain.noiseMain > before.noiseMain && H.every(h => h.eq) && st.pending === 0, { worker: { available: tw.available, deadReason: tw.deadReason }, noiseMain: st.terrain.noiseMain - before.noiseMain, eq: H.map(h => h.eq) });
    }

    // ------------------------------------------------------------ C7 build failure
    if (run('C7')) {
      const r = await p.evaluate(async () => {
        __dbg.speed = 0; __dbg.sPos = __dbg.TRACK_LEN * 0.85;
        const key = __BR3D_CHUNKS.keyAt(__dbg.sPos), builtBefore = __BR3D_CHUNKS.built(key);
        __BR3D_CHUNKS.failBuildOnce(key);
        const f0 = __BR3D_CHUNKS.stats().chunks;
        let k = 0; while ((__BR3D_CHUNKS.pending || k < 2) && k < 6000) { __dbg.tick(1000 / 60, 1, false); k++; await new Promise(r => setTimeout(r, 0)); }
        const f1 = __BR3D_CHUNKS.stats().chunks;
        const a = __BR3D_CHUNKS.hash(key), b = __BR3D_CHUNKS.hashSync(key);
        return { key, builtBefore, failures: f1.failures - f0.failures, retries: f1.retries - f0.retries, built: __BR3D_CHUNKS.built(key), eq: !!a && a.hash === b.hash, sPos: Math.round(__dbg.sPos) };
      });
      check('C7', 'build exception → logged, one main-thread retry, chunk built identically, loop keeps running', r.failures === 1 && r.retries === 1 && r.built && r.eq, r);
    }

    // ------------------------------------------------------------ C8 / C9 bounds + metrics
    if (run('C8') || run('C9')) {
      let st = await p.evaluate(() => __BR3D_CHUNKS.stats());
      if (run('C8') && st.bufferPool.geometryHits === 0) {
        // Standalone ONLY=C8: leave and return once to prove real streaming reuse,
        // rather than relying on an earlier block's synchronous reference builds.
        const s0 = await p.evaluate(() => __dbg.sPos);
        await p.evaluate(() => { __dbg.sPos = __dbg.TRACK_LEN * 0.62; __dbg.speed = 0; });
        await settle(p);
        await p.evaluate(s => { __dbg.sPos = s; }, s0);
        await settle(p);
        st = await p.evaluate(() => __BR3D_CHUNKS.stats());
      }
      const bp = st.bufferPool;
      check('C8', 'bounded: ≤ 9 resident chunks, field cache ≤ 12 entries / 8 MB, terrain geometry + temporary-buffer LRU within caps and reusing storage, no shared resource disposed', st.built <= 9 && st.resources.cache.entries <= 12 && st.resources.cache.bytes <= 8 * 1048576 && bp && bp.bytes <= bp.maxBytes && bp.geometryBytes <= bp.geometryMaxBytes && bp.geometryEntries <= bp.geometryMaxEntries && bp.hits > 0 && bp.geometryHits > 0 && st.resources.protectedSkips === 0,
        { built: st.built, cache: st.resources.cache, bufferPool: bp, protectedSkips: st.resources.protectedSkips, disposed: st.resources.disposed });
      const has = st.blocking && st.units && st.units.byKind && st.chunks.completionAvg != null && st.chunks.mainThreadAvg != null && st.workers.length === 2 && st.upload;
      check('C9', 'metrics: task/unit durations, max unit, completion time, blocking time, worker time, upload estimate', !!has, { units: { avg: st.units.avg, max: st.units.max }, completionAvg: st.chunks.completionAvg, mainThreadAvg: st.chunks.mainThreadAvg, workerMs: st.workers.map(w => w.name + ':' + w.workerMs), upload: st.upload });
      info('C9 stats', st);
      await p.evaluate(() => { __dbg.sPos = __dbg.TRACK_LEN * 0.3; });
      await settle(p);
      await p.evaluate(() => { __dbg.shotCam = { s: __dbg.TRACK_LEN * 0.3 - 60, off: 18, back: 0, h: 22, ls: __dbg.TRACK_LEN * 0.3 + 400, loff: 0, ly: 0 }; });
      await shot(p, path.join(ROOT, 'docs/u3/shots/i16-streamed.jpg'));
      await p.evaluate(() => { __dbg.shotCam = null; });
    }
    check('C-err', 'no page errors in the streaming session', errs.length === 0, errs.slice(0, 3));
    await p.context().close();

    // ------------------------------------------------------------ C10 no Worker support
    if (run('C10')) {
      const g = await openGame(browser, { query: '&noworkers=1', hash: '#from=tatanagar&to=patna' });
      await settle(g.p);
      const st = await g.p.evaluate(() => __BR3D_CHUNKS.stats());
      const H = await hashAll(g.p);
      check('C10', '?noworkers=1: workers off, chunks built on the main thread in units, identical to the sync build', st.workers.every(w => !w.available) && st.terrain.noiseMain >= 3 && st.terrain.noiseWorker === 0 && H.length >= 3 && H.every(h => h.eq) && g.errs.length === 0,
        { workers: st.workers.map(w => w.deadReason), terrain: st.terrain, eq: H.map(h => h.eq), errs: g.errs.slice(0, 2) });
      await g.ctx.close();
    }
  } catch (e) { check('FATAL', 'exception', false, String(e && e.stack || e).slice(0, 500)); }
  await browser.close();
  process.exit(done(path.join(ROOT, 'docs/u3/chunks.json')) ? 1 : 0);
})();
