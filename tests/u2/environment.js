/**
 * UPDATE-02 I07 — environment tests (data + live browser).
 * Usage: NODE_PATH=/tmp/pw/node_modules node tests/u2/environment.js [baseUrl]   (baseUrl default http://localhost:8000/bharat-rail-3d)
 * Writes docs/u2/environment.json. Exit code 1 on any FAIL.
 *
 *  D1  env data valid; validator rejects corrupted data (negative cases)
 *  W1  water audit: no exposed channel edge, no unbridged line-over-water, no dry centre (all 0)
 *  W2  bridges exist only at planned water; every planned river has a bridge type; no ocean
 *  W3  route rivers from terrain-reference are realised (count) and Kosi stays a major river
 *  P1  trees / clusters / landmarks are never in water and sit on the authoritative ground (after a drive)
 *  T1  tunnels / cuttings: relief audit openBad 0 (no open-air clipping)
 *  R1  determinism: chunk fingerprint identical after unload/reload, camera change, weather change, gfx preset change
 *  R2  determinism on the REVERSED journey (katihar -> tatanagar), compared in world space:
 *      R2a env features (rivers, streams, ponds, relief sites, planned bridges) identical
 *      R2b terrain height identical outside the formation corridor (|l| > 45 m) on 3 stretches
 *      R2c environment layer per chunk: rivers/ponds/valley meshes identical; landmark (decor) placements identical
 *          slot-for-slot, and every slot that differs is explained by the journey-relative railway layout (the
 *          other journey's candidate is blocked by a yard / corridor there — ENV.railBlocked)
 *      R2i INFO (not pass/fail): full-chunk fingerprints. The railway layout is journey-relative (second main line
 *          MAIN_DN = -5.2 m on the travel-left, U1 design), so track, ballast, bridge decks and the formation
 *          corridor legitimately differ; recorded so the limitation is visible, documented in UPDATE-02-REPORT.
 *  R3  coarse ground is never below water inside a river (no "floating" water) — sampled per feature
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const BASE = process.argv[2] || 'http://localhost:8000/bharat-rail-3d';
const ROOT = path.join(__dirname, '..', '..');
const res = []; let fails = 0;
const check = (id, name, ok, detail) => { res.push({ id, name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`); if (!ok) fails++; };

// ---------------- D1 (node) ----------------
{
  const { validateEnv } = require(path.join(ROOT, 'core/u2/env-validate.js'));
  const D = f => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', f), 'utf8'));
  const net = D('game-network.json');
  const env = () => ({ regions: D('regions.json'), envProfiles: D('environment-profiles.json'), terrainRef: D('terrain-reference.json'), landmarks: D('landmark-themes.json'), sceneryAssets: D('scenery-assets.json') });
  const ok = validateEnv(env(), net);
  const neg = [];
  { const e = env(); e.envProfiles.profiles[1].id = e.envProfiles.profiles[0].id; neg.push(['duplicate profile id', validateEnv(e, net).length > 0]); }
  { const e = env(); e.envProfiles.profiles[0].landmarks.push('lm.nope'); neg.push(['unknown landmark ref', validateEnv(e, net).length > 0]); }
  { const e = env(); e.terrainRef.rivers[0].edge = ['tatanagar', 'katihar']; neg.push(['river on a non-edge', validateEnv(e, net).length > 0]); }
  { const e = env(); e.envProfiles.profiles[0].water.ocean = true; neg.push(['ocean rejected', validateEnv(e, net).length > 0]); }
  { const e = env(); e.sceneryAssets.assets[0].source = 'glb'; e.sceneryAssets.assets[0].file = 'https://x/y.glb'; neg.push(['hotlinked asset rejected', validateEnv(e, net).length > 0]); }
  { const e = env(); e.envProfiles.profiles = e.envProfiles.profiles.filter(p => p.bio !== 'farm'); neg.push(['missing biome profile', validateEnv(e, net).length > 0]); }
  check('D1', 'environment data valid + validator rejects corrupted data', ok.length === 0 && neg.every(n => n[1]), { problems: ok.slice(0, 3), negatives: neg });
}

async function boot(b, from, to, extra) {
  const p = await b.newPage({ viewport: { width: 960, height: 540 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 200)); });
  await p.goto(`${BASE}/index.html?t=${Date.now()}${extra || ''}#from=${from}&to=${to}`, { waitUntil: 'load', timeout: 120000 });
  await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 150000 });
  await p.evaluate(() => document.getElementById('btnFreeDrive').click());
  await p.waitForTimeout(2500);
  await p.evaluate(() => __dbg.hold(true));
  return { p, errs };
}
// UPDATE-03 I16: chunks stream asynchronously (worker results need the event loop, which a synchronous tick loop blocks);
// this test expects the window built synchronously as in V4.5, so the queued chunks are flushed (no-op on V4.5).
const goto = (p, s, n) => p.evaluate(([s, n]) => { __dbg.sPos = s; __dbg.speed = 0; __dbg.tick(1000 / 60, n || 90, false); if (window.__BR3D_CHUNKS) { __BR3D_CHUNKS.flush(); __dbg.tick(1000 / 60, 1, false); } return __dbg.chunkKeys(); }, [s, n]);

(async () => {
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const { p, errs } = await boot(b, 'tatanagar', 'katihar');

  const A = await p.evaluate(() => __dbg.envAudit());
  check('W1', 'water audit: edgeExposed / unbridged / centreDry all 0', A.edgeExposed === 0 && A.unbridged === 0 && A.centreDry === 0, { edgeSamples: A.edgeSamples, edgeExposed: A.edgeExposed, unbridged: A.unbridged, centreDry: A.centreDry, rivers: A.rivers, ponds: A.ponds });

  const W = await p.evaluate(() => {
    const E = __dbg.env(), plans = __dbg.segPlanInfo();
    const planned = plans.reduce((n, q) => n + q.bridges.length, 0);
    const rivers = E.features.filter(f => f.kind !== 'pond');
    const types = {}; rivers.forEach(f => { types[f.bridgeType] = (types[f.bridgeType] || 0) + 1; });
    const ocean = (window.BR3D_U2_DATA.envProfiles.profiles || []).some(pp => pp.water && pp.water.ocean);
    return { planned, rivers: rivers.length, bridgeCount: __dbg.bridgeCount, types, allTyped: rivers.every(f => !!f.bridgeType), ocean,
      named: rivers.filter(f => f.id.indexOf('riv.') === 0).map(f => ({ id: f.id, cls: f.cls, s: Math.round(f.s), type: f.bridgeType })) };
  });
  check('W2', 'bridges only at planned water, every river crossing bridged & typed, no ocean', W.planned === W.rivers && W.allTyped && !W.ocean && Object.keys(W.types).length >= 3, { planned: W.planned, rivers: W.rivers, types: W.types });
  const kosi = W.named.find(n => n.id === 'riv.kosi');
  check('W3', 'route rivers realised (>=9 of 10 on tatanagar→katihar), Kosi major truss', W.named.length >= 9 && kosi && kosi.cls === 'major' && kosi.type === 'bridge_truss', W.named);

  // drive the line in 2.4 km hops (all chunks generated + streamed), collect placement / tunnel data
  const L = await p.evaluate(() => __dbg.TRACK_LEN);
  let place = { trees: 0, wetTrees: 0, logged: 0, wetLogged: 0, yErr: 0, chunks: 0 }, visited = 0;
  for (let s = 600; s < L - 600; s += 2400) {
    await goto(p, s, 6);
    const q = await p.evaluate(() => __dbg.envPlacement());
    place.trees += q.trees; place.wetTrees += q.wetTrees; place.logged += q.logged; place.wetLogged += q.wetLogged; place.yErr += q.yErr; place.chunks = Math.max(place.chunks, q.chunks); visited++;
    if (q.wetTrees && !place.worst) place.worst = q.worst;
  }
  check('P1', 'no trees / clusters / landmarks in water; clusters on authoritative ground', place.wetTrees === 0 && place.wetLogged === 0 && place.yErr === 0, { visited, ...place });

  const T = await p.evaluate(() => __dbg.reliefAudit());
  check('T1', 'tunnels & cuttings: no open-air clipping (relief audit)', T.openBad === 0 && T.tunnels >= 1, { tunnels: T.tunnels, cuts: T.cuts, openBad: T.openBad, boreCoverMin: T.boreCoverMin });

  // R3: inside every river channel the coarse ground is below the water surface (no water hovering over land)
  const R3 = await p.evaluate(() => {
    const E = __dbg.env(); let n = 0, bad = 0, worst = null;
    E.features.forEach(F => {
      if (F.kind === 'pond') return;
      for (let t = -F.Ln * 0.8; t <= F.Lp * 0.8; t += 60) {
        const x = F.cx + F.ax * t, z = F.cz + F.az * t; const w = E.waterAt(x, z); if (w === null) continue;
        n++; const g = E.coarseRefAt ? E.coarseLower(x, z, E.coarseRefAt(x, z)) : null;
        if (g !== null && g > w + 0.05) { bad++; worst = { id: F.id, t, g, w }; }
      }
    });
    return { n, bad, worst };
  });
  check('R3', 'coarse ground stays below river water (no floating water)', R3.n > 50 && R3.bad === 0, R3);

  // R1 determinism under unload/reload, camera, weather and graphics preset
  const KEYS = ['adityapur~tatanagar', 'patliputra~sonpur', 'khagaria~naugachia'];
  const SAT = { 'adityapur~tatanagar': 3765, 'patliputra~sonpur': 130573, 'khagaria~naugachia': 206268 };
  const r1 = {};
  for (const k of KEYS) {
    await goto(p, SAT[k], 10);
    const h0 = await p.evaluate(k => __dbg.chunkHash(k), k);
    await goto(p, SAT[k] > 100000 ? 20000 : 150000, 10);           // far away: chunk disposed
    const gone = await p.evaluate(k => __dbg.chunkKeys().indexOf(k) < 0, k);
    await goto(p, SAT[k], 10);
    const h1 = await p.evaluate(k => __dbg.chunkHash(k), k);
    const h2 = await p.evaluate(k => { __dbg.camMode = 11; __dbg.tick(1000 / 60, 5, false); __dbg.camMode = 4; __dbg.tick(1000 / 60, 5, false); __dbg.rebuildChunk(k); return __dbg.chunkHash(k); }, k);
    const h3 = await p.evaluate(k => { const th = __dbg.THEMES.findIndex(t => /monsoon/i.test(t.name)); __dbg.applyTheme(th >= 0 ? th : 3); __dbg.tick(1000 / 60, 5, false); __dbg.rebuildChunk(k); return __dbg.chunkHash(k); }, k);
    const h4 = await p.evaluate(k => { const sv = __dbg.save.gfx; __dbg.save.gfx = 0; __dbg.rebuildChunk(k); const h = __dbg.chunkHash(k); __dbg.save.gfx = sv; __dbg.rebuildChunk(k); return h; }, k);
    const e0 = await p.evaluate(k => ({ env: __dbg.chunkHash(k, 'env'), water: __dbg.chunkHash(k, 'water'), decor: __dbg.chunkDecor(k) }), k);
    r1[k] = { env: e0.env, water: e0.water, decor: e0.decor, h0: h0 && h0.h, n: h0 && h0.n, reloaded: gone, same: [h1, h2, h3, h4].map(h => !!h && !!h0 && h.h === h0.h && h.n === h0.n) };
  }
  check('R1', 'chunk content identical after reload / camera / weather / gfx preset', Object.values(r1).every(v => v.reloaded && v.same.every(Boolean) && v.n > 100), Object.fromEntries(Object.entries(r1).map(([k, v]) => [k, { h0: v.h0, n: v.n, envN: v.env && v.env.n, decor: (v.decor || []).length, reloaded: v.reloaded, same: v.same }])));
  const errs1 = errs.slice();
  await p.close();

  // R2 reversed journey
  const featSnap = (pg) => pg.evaluate(() => {
    const E = __dbg.env(), L = __dbg.TRACK_LEN;
    return { L, feats: E.features.map(f => ({ id: f.id, kind: f.kind, x: Math.round(f.x != null ? f.x : f.cx), z: Math.round(f.z != null ? f.z : f.cz), t: f.bridgeType || '' })).sort((a, b) => a.id < b.id ? -1 : 1),
      relief: __dbg.relief().map(r => ({ kind: r.kind, sc: r.sc, A: r.A, H: r.H, lc: r.lc })) };
  });
  const p2 = (await boot(b, 'tatanagar', 'katihar')).p;
  const F0 = await featSnap(p2);
  const STRETCH = [[450, 6477], [38400, 69200], [128000, 136000]];
  const terr = (pg, rev) => pg.evaluate(([ST, rev]) => { const L = __dbg.TRACK_LEN, out = [];
    ST.forEach(([a, c]) => { for (let s = a; s <= c; s += 50) for (let l = -400; l <= 400; l += 10) { if (Math.abs(l) <= 45) continue; out.push(__dbg.fineY(rev ? L - s : s, rev ? -l : l)); } });
    return out; }, [STRETCH, rev]);
  const T0 = await terr(p2, false);
  const rv = await boot(b, 'katihar', 'tatanagar');
  const F1 = await featSnap(rv.p);
  const T1 = await terr(rv.p, true);
  // R2a
  const fk = (f) => f.id + '@' + f.x + ',' + f.z + ':' + f.t;
  const s1 = new Set(F1.feats.map(fk)), s0 = new Set(F0.feats.map(fk));
  const onlyF = F0.feats.filter(f => !s1.has(fk(f))).map(fk), onlyR = F1.feats.filter(f => !s0.has(fk(f))).map(fk);
  const near = (x, y) => x.kind === y.kind && Math.abs(x.sc - y.sc) <= 2 && Math.abs(x.A - y.A) <= 1 && Math.abs(x.H - y.H) <= 0.11 && (x.lc === undefined || Math.abs(x.lc + y.lc) <= 1);
  const relR = F1.relief.map(r => Object.assign({}, r, { sc: Math.round(F0.L - r.sc) }));
  const relOnlyF = F0.relief.filter(x => !relR.some(y => near(x, y))), relOnlyR = relR.filter(y => !F0.relief.some(x => near(x, y)));
  check('R2a', 'reversed journey: rivers, streams, ponds, relief sites and planned bridges identical in world space',
    F0.feats.length > 50 && !onlyF.length && !onlyR.length && F0.relief.length === F1.relief.length && !relOnlyF.length && !relOnlyR.length,
    { features: F0.feats.length, onlyFwd: onlyF.slice(0, 5), onlyRev: onlyR.slice(0, 5), relief: [F0.relief.length, F1.relief.length], reliefOnlyFwd: relOnlyF.slice(0, 3), reliefOnlyRev: relOnlyR.slice(0, 3) });
  // R2b
  let tBad = 0, tWorst = 0; T0.forEach((y, i) => { const d = Math.abs(y - T1[i]); if (d > 0.01) tBad++; tWorst = Math.max(tWorst, d); });
  check('R2b', 'reversed journey: terrain height identical outside the formation corridor (|l|>45 m)', T0.length > 10000 && T0.length === T1.length && tBad === 0, { samples: T0.length, bad: tBad, worst: +tWorst.toFixed(3) });
  // R2c + R2i
  const r2 = {};
  const Lr = F1.L;
  for (const k of KEYS) {
    const sRev = await rv.p.evaluate(k => { const q = __dbg.segPlanInfo().find(x => x.key === k); return q ? (q.sA + q.sB) / 2 : null; }, k);
    if (sRev === null) { r2[k] = { missing: true }; continue; }
    await goto(rv.p, sRev, 10);
    const h = await rv.p.evaluate(k => ({ all: __dbg.chunkHash(k), env: __dbg.chunkHash(k, 'env'), water: __dbg.chunkHash(k, 'water'), decor: __dbg.chunkDecor(k) }), k);
    // decor in the forward journey's frame
    const dF = r1[k].decor || [], dR = (h.decor || []).map(d => Object.assign({}, d, { s: Lr - d.s, off: -d.off }));
    const sk = d => d.kind + '#' + d.slot, same = (a, b) => Math.abs(a.s - b.s) < 0.5 && Math.abs(a.off - b.off) < 0.5 && a.seed === b.seed;
    const mF = new Map(dF.map(d => [sk(d), d])), mR = new Map(dR.map(d => [sk(d), d]));
    const diffs = [];
    new Set([...mF.keys(), ...mR.keys()]).forEach(key => { const a = mF.get(key), b = mR.get(key); if (a && b && same(a, b)) return; diffs.push({ key, fwd: a || null, rev: b || null }); });
    let unexplained = 0; const ex = [];
    for (const d of diffs) {
      // fwd item must be blocked on the reversed journey, or the rev item blocked on the forward journey
      const aBlk = d.fwd ? await rv.p.evaluate(([s, o, hl, hw]) => __dbg.railBlocked(s, o, hl, hw), [Lr - d.fwd.s, -d.fwd.off, d.fwd.hl, d.fwd.hw]) : false;
      const bBlk = d.rev ? await p2.evaluate(([s, o, hl, hw]) => __dbg.railBlocked(s, o, hl, hw), [d.rev.s, d.rev.off, d.rev.hl, d.rev.hw]) : false;
      const ok = aBlk || bBlk; if (!ok) unexplained++;
      ex.push({ slot: d.key, fwd: d.fwd && [Math.round(d.fwd.s), Math.round(d.fwd.off)], rev: d.rev && [Math.round(d.rev.s), Math.round(d.rev.off)], fwdBlockedOnRev: aBlk, revBlockedOnFwd: bBlk });
    }
    const waterSame = !!h.water && !!r1[k].water && h.water.h === r1[k].water.h && h.water.n === r1[k].water.n;
    const envSame = !!h.env && !!r1[k].env && h.env.h === r1[k].env.h && h.env.n === r1[k].env.n;
    r2[k] = { waterSame, water: h.water && h.water.n, envSame, decor: [dF.length, dR.length], slotDiffs: ex, unexplained,
      full: { fwd: [r1[k].h0, r1[k].n], rev: h.all && [h.all.h, h.all.n], same: !!h.all && h.all.h === r1[k].h0 && h.all.n === r1[k].n } };
  }
  await p2.close();
  const Arev = await rv.p.evaluate(() => __dbg.envAudit());
  check('R2c', 'reversed journey: water/valley meshes identical; landmark slots identical or explained by the journey-relative railway layout; reversed water audit clean',
    Object.values(r2).every(v => v.waterSame && v.unexplained === 0 && v.decor[0] > 0) && Arev.edgeExposed === 0 && Arev.unbridged === 0 && Arev.centreDry === 0,
    { chunks: Object.fromEntries(Object.entries(r2).map(([k, v]) => [k, { waterSame: v.waterSame, waterVerts: v.water, envLayerIdentical: v.envSame, decor: v.decor, slotDiffs: v.slotDiffs, unexplained: v.unexplained }])), audit: { e: Arev.edgeExposed, u: Arev.unbridged, c: Arev.centreDry } });
  const info = Object.fromEntries(Object.entries(r2).map(([k, v]) => [k, v.full]));
  res.push({ id: 'R2i', name: 'INFO full-chunk fingerprint on the reversed journey (railway layout is journey-relative — documented limitation)', ok: null, info: true, detail: info });
  console.log('INFO R2i full-chunk (track layout journey-relative) — ' + JSON.stringify(info));
  const errsAll = errs1.concat(rv.errs);
  check('E0', 'no page errors', errsAll.length === 0, errsAll.slice(0, 4));
  await b.close();
  fs.writeFileSync(path.join(ROOT, 'docs/u2/environment.json'), JSON.stringify({ base: BASE, when: new Date().toISOString(), renderer: 'headless chromium SwiftShader', results: res }, null, 1));
  console.log(fails ? `\n${fails} FAIL` : '\nALL ENVIRONMENT TESTS PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
