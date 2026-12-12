/* UPDATE-03 I16 — scenery parity with V4.5: the same chunk keys built by V4.5 (synchronous addChunkTerrain/buildWorldChunk)
 * and by V4.6 (incremental units + workers) must give the same U2 fingerprint (__dbg.chunkHash: geometry positions, index,
 * uv/colour attributes, instance matrices, child count). Requires the V4.5 baseline extracted at ~/.cache/v45/br.
 * Run: NODE_PATH=/tmp/pw/node_modules node tests/u3/chunks-v45-parity.js */
'use strict';
const path = require('path');
const { launch, openGame, makeReporter } = require('./_harness');
// P3 needs the test-only copies made by:  bash tools/u3/mk_parity_copies.sh
const R = makeReporter('u3-chunks-v45-parity');
const FR = [0.0, 0.3, 0.55, 0.8];
async function collect(browser, base, async, exact) {
  const g = await openGame(browser, { base, hash: '#from=tatanagar&to=patna' });
  const out = {};
  for (const f of FR) {
    const r = await g.p.evaluate(async ([f, async, exact]) => {
      __dbg.speed = 0; __dbg.sPos = __dbg.TRACK_LEN * f;
      for (let k = 0; k < 6000; k++) {
        __dbg.tick(1000 / 60, 1, false);
        if (async) { await new Promise(r => setTimeout(r, 0)); if (k > 2 && !window.__BR3D_CHUNKS.pending) break; }
        else if (k > 120) break;   // v4.5: one synchronous chunk per frame
      }
      const o = {}; for (const k of __dbg.chunkKeys()) { if (exact) o[k] = __dbg.exactParts(k); else { const h = __dbg.chunkHash(k); if (h) o[k] = h.h + '/' + h.n + '/' + h.kids; } }
      return o;
    }, [f, async, exact]);
    Object.assign(out, r);
  }
  const errs = g.errs.slice(); await g.ctx.close();
  return { out, errs };
}
(async () => {
  const browser = await launch();
  try {
    const a = await collect(browser, 'http://localhost:8000/.cache/v45/br', false);
    const b = await collect(browser, 'http://localhost:8000/bharat-rail-3d', true);
    const common = Object.keys(a.out).filter(k => k in b.out);
    const diff = common.filter(k => a.out[k] !== b.out[k]).map(k => ({ k, v45: a.out[k], v46: b.out[k] }));
    R.info('compared', { v45: Object.keys(a.out).length, v46: Object.keys(b.out).length, common: common.length });
    R.check('P1 every common chunk has the identical V4.5 fingerprint (terrain incl. portal band / index type / uv, water, vegetation, decor, bridges, tunnels)', common.length >= 8 && diff.length === 0, diff.length ? diff : common.map(k => k + '=' + b.out[k]));
    R.check('P2 no page errors in either build', a.errs.length === 0 && b.errs.length === 0, { v45: a.errs.slice(0, 2), v46: b.errs.slice(0, 2) });
    // P3: exact per-mesh digests (raw attribute bytes, attribute types/item sizes, index array type + bytes, world matrices,
    // instance matrices/colours, material types, draw groups, render order, visibility) — mesh by mesh, in scene order.
    const ea = await collect(browser, 'http://localhost:8000/.cache/parity/v45', false, true);
    const eb = await collect(browser, 'http://localhost:8000/.cache/parity/v46', true, true);
    const ek = Object.keys(ea.out).filter(k => k in eb.out); const bad = []; let meshes = 0, verts = 0; const kinds = {};
    for (const k of ek) {
      const A = ea.out[k], B = eb.out[k]; meshes += A.length;
      A.forEach(m => { verts += m.v; const t = m.d.split(' ').filter(x => /^index:/.test(x)).map(x => x.split('#')[0])[0] || 'non-indexed'; kinds[t] = (kinds[t] || 0) + 1; });
      if (A.length !== B.length) { bad.push({ k, meshes: [A.length, B.length] }); continue; }
      for (let i = 0; i < A.length; i++) if (A[i].h !== B[i].h || A[i].d !== B[i].d || A[i].ro !== B[i].ro || A[i].vis !== B[i].vis) { bad.push({ k, i, v45: A[i], v46: B[i] }); if (bad.length > 6) break; }
    }
    R.info('P3 coverage', { chunks: ek.length, meshes, verts, indexTypes: kinds });
    R.check('P3 every mesh of every common chunk is byte-identical to V4.5 (attributes, index type + bytes, uv, colour, normals, transforms, groups)', ek.length >= 8 && bad.length === 0 && ea.errs.length === 0 && eb.errs.length === 0, bad.length ? bad.slice(0, 6) : { chunks: ek.length, meshes });
  } catch (e) { R.check('FATAL', false, String(e && e.stack || e).slice(0, 400)); }
  await browser.close();
  process.exit(R.done(path.join(__dirname, '..', '..', 'docs/u3/chunks-v45-parity.json')) ? 1 : 0);
})();
