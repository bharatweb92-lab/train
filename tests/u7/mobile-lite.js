// UPDATE-07 (4.9.0) — mobile performance, clean HUD, AI LOD consistency.
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u7/mobile-lite.js [jsonOut] [shotDir]
//   L1  touch phone 785×393: clean HUD — only speed / levers / signal / icon buttons; details folded; no minimap
//   L2  (i) reveals station bar, clock, mission, stop card; second tap folds them; Cab Tools has Map; Map opens + draws
//   L3  mobile presets: pixel-ratio caps (Ultra ≤ 1.3, Ultra Low ≥ 0.72), shadow map ≤ 2048, cheaper PCF, 30 Hz shadows
//   L4  frame pacing: 90 Hz + 60 target = 60 fps (v4.8 gate: 45), 60 Hz + 30 = 30, 120 + 60 = 60, 144 + 90 ≈ 90
//   L5  AI: every far LOD is the baked near model — same materials and size for all 8 services (the coal-train swap)
//   L6  no performance toasts while the adaptive ladder works; mobile toasts carry no leading emoji
//   L7  render work: mobile Ultra vs desktop Ultra on the same 785×393 viewport (pixels, shadow map, frame time)
//   L8  desktop (no touch) keeps the full HUD + minimap; Map button is in Cab Tools there too; 0 page errors
'use strict';
const { launch, openGame, makeReporter, shot } = require('../u3/_harness');
const JSON_OUT = process.argv[2] || null, SHOTS = process.argv[3] || null;
const { check, info, done } = makeReporter('mobile-lite');
const vis = (p, id) => p.evaluate((i) => { const e = document.getElementById(i); if (!e) return false; const cs = getComputedStyle(e); const r = e.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0; }, id);
async function visMap(p, ids) { const o = {}; for (const i of ids) o[i] = await vis(p, i); return o; }

(async () => {
  const b = await launch();
  let errsAll = 0;
  try {
    // ---------------- phone ----------------
    const { p, errs, T } = await openGame(b, { W: 785, H: 393, touch: true });
    await p.evaluate(() => __dbg.setThr && __dbg.setThr(0.6));
    await T(400, false);
    await p.evaluate(() => __dbg.tick(1000 / 60, 8, true));
    const lite = await p.evaluate(() => __dbg.lite());
    const shown = await visMap(p, ['speedo', 'spdVal', 'drvCluster', 'sigBox', 'hudInfo', 'sysBtns', 'tHorn', 'tCam']);
    const hidden = await visMap(p, ['topbar', 'clockBox', 'missionBox', 'stopPanel', 'minimap', 'drvLine', 'camLbl', 'trainLbl']);
    const labels = await p.evaluate(() => [...document.querySelectorAll('.t-left .tbtn small, .lever .lv-lbl, .sigbox .lv-lbl')].filter(e => getComputedStyle(e).display !== 'none').length);
    check('L1 clean HUD on a touch phone: speed, levers, signal, (i), buttons on screen; station bar / clock / mission / stop card / minimap / drive line / camera + train labels folded; no button or lever captions',
      lite.on && Object.values(shown).every(Boolean) && Object.values(hidden).every(v => !v) && labels === 0, { on: lite.on, shown, hidden, captionsVisible: labels });
    if (SHOTS) await shot(p, SHOTS + '/lite-drive.jpg');

    const compositing = await p.evaluate(() => Object.fromEntries(['speedo', 'hudInfo', 'clockBox', 'missionBox', 'ntesModal'].map(id => {
      const el = document.getElementById(id); const cs = el && getComputedStyle(el);
      return [id, cs ? (cs.backdropFilter || cs.webkitBackdropFilter || 'none') : 'missing'];
    })));
    check('L1b Lite/touch HUD uses no backdrop-filter GPU passes on moving glass panels, the (i) button, or NTES overlay',
      Object.values(compositing).every(v => v === 'none'), compositing);

    await p.evaluate(() => document.getElementById('hudInfo').click());
    await p.evaluate(() => __dbg.tick(1000 / 60, 2, true));
    const peek = await visMap(p, ['topbar', 'clockBox', 'missionBox']);
    const noOverlap = await p.evaluate(() => { const a = document.getElementById('hudInfo').getBoundingClientRect(), t = document.getElementById('topbar').getBoundingClientRect(); return a.right <= t.left + 1; });
    if (SHOTS) await shot(p, SHOTS + '/lite-peek.jpg');
    await p.evaluate(() => document.getElementById('hudInfo').click());
    const folded = await visMap(p, ['topbar', 'clockBox', 'missionBox']);
    await p.evaluate(() => document.getElementById('btnMoreTools').click());
    const mapBtn = await vis(p, 'btnMapOpen');
    await p.evaluate(() => document.getElementById('btnMapOpen').click());
    const mapOpen = await p.evaluate(() => { const c = document.getElementById('bigMap'); if (c.classList.contains('hidden')) return { open: false }; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let lit = 0; for (let i = 0; i < d.length; i += 16) if (d[i] + d[i + 1] + d[i + 2] > 200) lit++; return { open: true, drawer: !document.getElementById('moreDrawer').classList.contains('hidden'), litPx: lit }; });
    if (SHOTS) { await p.evaluate(() => __dbg.tick(1000 / 60, 8, true)); await shot(p, SHOTS + '/lite-map.jpg'); }
    await p.evaluate(() => document.getElementById('bigMap').click());
    check('L2 (i) reveals station bar + clock + mission (beside the button), a second tap folds them; Cab Tools → Map opens the drawn route map and closes the sheet',
      Object.values(peek).every(Boolean) && noOverlap && Object.values(folded).every(v => !v) && mapBtn && mapOpen.open && !mapOpen.drawer && mapOpen.litPx > 50, { peek, noOverlap, folded, mapBtn, mapOpen });

    const presets = await p.evaluate(() => { const out = []; const btn = document.getElementById('btnSetGfx'); for (let k = 0; k < 5; k++) { const l = __dbg.lite(); out.push(l); if (btn) btn.click(); } return out; });
    // read the table directly: the button cycles; collect by name
    const byName = {}; presets.forEach(x => { byName[x.preset] = x; });
    const U = byName.Ultra, UL = byName['Ultra Low'];
    check('L3 mobile presets: Ultra pixel ratio ≤ 1.3 (v4.8: 2.5) with a ≤ 2048 map, Ultra Low ≥ 0.72 (v4.8: 0.55), no soft-PCF, every preset ≤ 1.3',
      U && UL && U.pr <= 1.3 && U.smap <= 2048 && UL.pr >= 0.72 && presets.every(x => !x.soft && x.pr <= 1.3), presets.map(x => ({ n: x.preset, pr: x.pr, smap: x.smap, soft: x.soft })));
    await p.evaluate(() => { const btn = document.getElementById('btnSetGfx'); for (let k = 0; k < 5 && __dbg.lite().gfx !== 2; k++) btn.click(); });

    const pace = await p.evaluate(() => ({ h90t60: __dbg.paceProbe(90, 60, 900), h60t30: __dbg.paceProbe(60, 30, 600), h120t60: __dbg.paceProbe(120, 60, 1200), h144t90: __dbg.paceProbe(144, 90, 1440), h90t45: __dbg.paceProbe(90, 45, 900) }));
    const old = (hz, tgt, n) => { let last = -1e9, r = 0; const fm = 1000 / tgt; for (let k = 0; k < n; k++) { const now = k * 1000 / hz; if (now - last < fm - 0.75) continue; last = now; r++; } return r * hz / n; };
    const near = (a, b) => Math.abs(a - b) <= 1.5;
    check('L4 vsync-locked pacing: 90 Hz + 60 target → 60 fps (old gate ' + old(90, 60, 900).toFixed(0) + '), 60+30 → 30, 120+60 → 60, 144+90 → 90, 90+45 → 45',
      near(pace.h90t60, 60) && near(pace.h60t30, 30) && near(pace.h120t60, 60) && near(pace.h144t90, 90) && near(pace.h90t45, 45) && near(old(90, 60, 900), 45), { pace, oldGate90_60: old(90, 60, 900) });
    info('L4 auto FPS target on this (60 Hz) display', lite.fpsTarget);

    const lod = await p.evaluate(() => __dbg.aiLodMatch());
    check('L5 AI far LOD is the baked near model for all 8 services: identical livery textures + lamps per vehicle, size within 0.3 m, fewer draw calls than near (v4.8: textured boxes → "turns into a coal train")',
      lod.length === 8 && lod.every(x => x.far && x.near && x.same && x.maxSizeDiff <= 0.3 && x.farDraws < x.nearDraws * 0.6), lod);
    info('L5 draw calls per rake far / near', lod.map(x => `${x.label}: ${x.farDraws}/${x.nearDraws}`));

    const toasts = await p.evaluate(() => { const seen = []; const el = document.getElementById('toast'); const mo = new MutationObserver(() => seen.push(el.textContent)); mo.observe(el, { childList: true, characterData: true, subtree: true });
      window.__u7seen = seen; return true; });
    await p.evaluate(() => { __dbg.hold(false); });
    await p.evaluate(() => { const st = performance.now(); return new Promise(r => { let n = 0; const f = () => { const t = performance.now(); while (performance.now() - t < 60) {} if (++n < 40) requestAnimationFrame(f); else r(); }; requestAnimationFrame(f); }); });
    const ts = await p.evaluate(() => ({ seen: window.__u7seen.slice(), deg: __dbg.lite() }));
    await p.evaluate(() => __dbg.hold(true));
    check('L6 adaptive ladder under a forced 60 ms/frame load shows no performance toasts; mobile toasts start without an emoji', !ts.seen.some(s => /perf|adaptive|fps/i.test(s)) && !ts.seen.some(s => /^\p{Extended_Pictographic}/u.test(s)) && toasts, { toasts: ts.seen.slice(0, 6) });
    errsAll += errs.length;
    info('phone page errors', errs.slice(0, 3));
    await p.context().close();

    // ---------------- render work: mobile Ultra vs desktop Ultra (same viewport, software GL) ----------------
    async function measure(touch, query) {
      const context = await b.newContext({ viewport: { width: 785, height: 393 }, deviceScaleFactor: 2.75, hasTouch: touch });
      const { p: q, errs: e2 } = await openGame(b, { context, query, save: { selTrain: 'wap4', difficulty: 'casual', gfx: 4, adaptive: false } });
      await q.evaluate(() => __dbg.tick(1000 / 60, 4, true));
      const r = await q.evaluate(() => { const c0 = document.getElementById('gameCanvas'); const gl = c0.getContext('webgl2') || c0.getContext('webgl'); gl.finish(); const t0 = performance.now(); for (let k = 0; k < 3; k++) { __dbg.tick(1000 / 60, 1, true); gl.finish(); } const ms = (performance.now() - t0) / 3; const l = __dbg.lite(); const c = document.getElementById('gameCanvas'); return { ms: +ms.toFixed(1), pr: l.pr, smap: l.smap, soft: l.soft, px: c.width * c.height, preset: l.preset }; });
      errsAll += e2.length; await q.context().close(); return r;
    }
    const mob = await measure(true, '&lite=1'), desk = await measure(false, '&lite=0');
    info('L7 software-GL frame time mobile / desktop Ultra (ms; noisy, informational)', [mob.ms, desk.ms]);
    check('L7 mobile Ultra renders ≤ 35% of the pixels of desktop Ultra with ≤ ¼ the shadow-map area (pixel-ratio cap 1.3 vs 2.5 on a 2.75× screen)', mob.preset === 'Ultra' && desk.preset === 'Ultra' && mob.px <= desk.px * 0.35 && mob.smap * mob.smap <= desk.smap * desk.smap / 4 && mob.pr <= 1.3 && desk.pr >= 2.4, { mobile: mob, desktop: desk, speedup: +(desk.ms / mob.ms).toFixed(2) });

    // ---------------- desktop ----------------
    const D = await openGame(b, { W: 1280, H: 720 });
    await D.p.evaluate(() => __dbg.tick(1000 / 60, 8, true));
    const dl = await D.p.evaluate(() => __dbg.lite());
    const dv = await visMap(D.p, ['topbar', 'minimap', 'speedo', 'drvLine']);
    await D.p.evaluate(() => document.getElementById('btnMoreTools').click());
    const dMap = await vis(D.p, 'btnMapOpen');
    const desktopBlur = await D.p.evaluate(() => getComputedStyle(document.getElementById('speedo')).backdropFilter);
    errsAll += D.errs.length;
    check('L8 desktop keeps the full HUD (station bar, minimap, drive line), glass visuals, and Map in Cab Tools; 0 page errors in every session',
      !dl.on && Object.values(dv).every(Boolean) && dMap && /blur\(/.test(desktopBlur) && errsAll === 0, { lite: dl.on, dv, dMap, desktopBlur, errsAll });
    await D.ctx.close();
  } catch (e) { check('suite ran without exceptions', false, String(e).slice(0, 400)); }
  await b.close();
  process.exit(done(JSON_OUT) ? 1 : 0);
})();
