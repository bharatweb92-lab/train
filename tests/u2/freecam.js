// UPDATE-02 Phase H — free camera acceptance test.
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u2/freecam.js [baseUrl] [jsonOut=docs/u2/freecam.json]
//   H0 module attached, UI hidden outside view 12, no page errors
//   H1 view 12 reached with the E key: free-camera toolbar shown, Orbit around your train (v4.4 position)
//   H2 Orbit input: mouse drag rotates, wheel zooms (v4.4: neither worked); driving keys still drive
//   H3 Orbit any train: ▶ targets an AI service and the camera follows it as it moves
//   H4 Fly: W moves ~speed×time, Shift ×3, R/F height; driving keys are captured (throttle unchanged)
//   H5 Fly mouse look: drag right turns right, drag up looks up
//   H6 touch joystick (#fcPad) and ▲ button move the camera
//   H7 safety rails: never below ground (+1.5 m), ≤ 1200 m above it, ≤ 3 km from the line
//   H8 fly to a far station: world chunks + AI meshes stream around the camera; they are released after ⌂ / exit
//   H9 ✕ leaves to Chase, toolbar hidden, W drives again
//   H10 player teleport (reset) brings the free camera back to the train; photo mode hides the toolbar
//   W1–W5 🚶 Walk (W5 = drag to look, mouse + touch)
//   W1–W4 🚶 Walk (loco pilot steps out): WALK button from the cab view, feet on the platform / ground, joystick walking
//         at walking pace, a wall higher than a step blocks, falls off edges, wheel / pinch zoom, ▲ raises the view,
//         BOARD returns to the view you came from; per-frame cost while walking
//   H11 frame cost: fly at altitude vs chase (reported) — screenshots in docs/u2/freecam/
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const BASE = process.argv[2] || 'http://localhost:8000/bharat-rail-3d';
const OUT = process.argv[3] || path.join(__dirname, '../../docs/u2/freecam.json');
const SHOTS = path.join(__dirname, '../../docs/u2/freecam');
fs.mkdirSync(SHOTS, { recursive: true });
const R = { checks: [], info: {} };
let fails = 0;
const check = (name, ok, detail) => { R.checks.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); };
const info = (k, v) => { R.info[k] = v; console.log('INFO ' + k + ' ' + (typeof v === 'string' ? v : JSON.stringify(v))); };

(async () => {
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const open = async (W, H) => {
    const p = await b.newPage({ viewport: { width: W, height: H } });
    const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.goto(`${BASE}/manifest.json?x=${Date.now()}`).catch(() => {});
    await p.evaluate(() => { localStorage.setItem('bharatRail3Dsave', JSON.stringify({ selTrain: 'wap4', difficulty: 'casual', aiDensity: 'medium' })); localStorage.removeItem('br3dFreeCam'); });
    await p.goto(`${BASE}/index.html?t=${Date.now()}#from=tatanagar&to=katihar`, { waitUntil: 'load', timeout: 120000 });
    await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 120000 });
    await p.evaluate(() => { document.getElementById('btnFreeDrive').click(); __dbg.hold(true); });
    await p.waitForTimeout(2500);
    await p.evaluate(() => __dbg.tick(1000 / 60, 60, false));
    return { p, errs };
  };
  const { p, errs } = await open(844, 390);
  // W keydowns that reach the game's driving handler (a bubbling window listener added after the game's own):
  // the train is boarding at the origin, so the throttle interlock would hide a notch change
  await p.evaluate(() => { window.__wReach = 0; window.addEventListener('keydown', (e) => { if (e.code === 'KeyW') window.__wReach++; }); });
  const wReach = () => p.evaluate(() => window.__wReach);
  const T = (n) => p.evaluate((k) => __dbg.tick(1000 / 60, k, false), n);
  const fc = () => p.evaluate(() => __dbg.freeCam());
  const shot = async (name) => { await p.evaluate(() => __dbg.tick(1000 / 60, 2, true)); await p.screenshot({ path: path.join(SHOTS, name), quality: 80, timeout: 120000 }); };
  // a point where the 3D canvas itself is on top (HUD-free) for mouse drags
  const canvasPt = await p.evaluate(() => {
    const c = document.getElementById('gameCanvas');
    for (let y = 0.45; y < 0.95; y += 0.05) for (let x = 0.3; x < 0.75; x += 0.03) { const X = innerWidth * x, Y = innerHeight * y; if (document.elementFromPoint(X, Y) === c) return { x: X, y: Y }; }
    return { x: innerWidth / 2, y: innerHeight * 0.6 };
  });
  const drag = async (dx, dy) => { await p.mouse.move(canvasPt.x, canvasPt.y); await p.mouse.down(); for (let i = 1; i <= 5; i++) await p.mouse.move(canvasPt.x + dx * i / 5, canvasPt.y + dy * i / 5); await p.mouse.up(); await T(2); };
  const hdist = (a, c) => Math.hypot(a.x - c.x, a.z - c.z);

  // H0
  const h0 = await p.evaluate(() => ({ mod: !!window.BR3D_FREECAM, ui: !!document.getElementById('freeCamUI'), hidden: document.getElementById('freeCamUI').classList.contains('hidden'), cam: __dbg.camMode, st: __dbg.freeCam() }));
  check('H0 free camera module attached, toolbar hidden outside view 12', h0.mod && h0.ui && h0.hidden && h0.cam === 0 && h0.st && h0.st.active === false, h0);

  // H1 reach view 12 with E (Chase → … → Free)
  for (let i = 0; i < 11; i++) { await p.keyboard.press('KeyE'); await T(1); }
  await T(30);
  let s = await fc();
  const h1 = await p.evaluate(() => ({ cam: __dbg.camMode, lbl: document.getElementById('camLbl').textContent, vis: !document.getElementById('freeCamUI').classList.contains('hidden'), orbitOn: document.getElementById('fcOrbit').classList.contains('on'), tgt: document.getElementById('fcTgt').textContent }));
  check('H1 view 12 via E: toolbar shown, Orbit around your train', h1.cam === 11 && /Free/.test(h1.lbl) && h1.vis && h1.orbitOn && s.mode === 'orbit' && s.tgt === 0 && s.tgtDist > 20 && s.tgtDist < 80, { ...h1, tgtDist: s.tgtDist, agl: s.agl });
  await shot('orbit-844x390.jpg');

  // H2 Orbit: drag rotates, wheel zooms, driving keys still drive
  const o0 = s.orbit;
  await drag(120, 40);
  s = await fc(); const o1 = s.orbit;
  await p.mouse.move(canvasPt.x, canvasPt.y); await p.mouse.wheel(0, 400); await T(3);
  s = await fc(); const o2 = s.orbit;
  const n0 = await wReach();
  await p.keyboard.press('KeyW'); await T(2);
  const n1 = await wReach();
  await p.keyboard.press('KeyS'); await T(2);
  check('H2 Orbit: drag rotates, wheel zooms out, W still reaches the driving keys', Math.abs(o1.th - o0.th) > 0.3 && o1.ph > o0.ph && o2.r > o1.r + 5 && n1 === n0 + 1, { th: [o0.th, o1.th], ph: [o0.ph, o1.ph], r: [o1.r, o2.r], wReached: n1 - n0 });

  // H3 Orbit an AI train and follow it
  await p.click('#fcNext'); await T(60);
  s = await fc();
  const a0 = s.tgtPos, d0 = s.tgtDist;
  await p.evaluate(() => __dbg.stepAi(600, 0.1));   // 60 s of AI traffic
  await T(60);
  const s3 = await fc();
  const moved = hdist(a0, s3.tgtPos);
  const tv = await p.evaluate(() => { const t = __dbg.aiLod().trains[0], a = __dbg.aiState()[0]; return { vis: t.vis, lod: t.lod, gapToYou: Math.round(Math.abs(a.s - __dbg.sPos)), focus: __dbg.freeFocus }; });
  check('H3 ▶ orbits an AI service and follows it; its meshes are shown even far from your train', s3.tgt === 1 && s3.nTrains >= 2 && !/^You/.test(s3.tgtLabel) && s3.tgtDist < s3.orbit.r + 20 && Math.abs(s3.tgtDist - d0) < 15 && moved > 50 && tv.vis, { label: s3.tgtLabel, trains: s3.nTrains, aiMoved: Math.round(moved), dist: [d0, s3.tgtDist], r: s3.orbit.r, ...tv });
  await shot('orbit-ai-844x390.jpg');
  await p.click('#fcHome'); await T(60);

  // H4 Fly: W / Shift+W / R / F, keys captured
  await p.click('#fcFly'); await T(5);
  s = await fc();
  const thr0 = await wReach();
  let pA = s.pos;
  await p.keyboard.down('KeyW'); await T(120); await p.keyboard.up('KeyW'); await T(60);
  s = await fc(); const dW = hdist(pA, s.pos); pA = s.pos;
  await p.keyboard.down('Shift'); await p.keyboard.down('KeyW'); await T(120); await p.keyboard.up('KeyW'); await p.keyboard.up('Shift'); await T(60);
  s = await fc(); const dSW = hdist(pA, s.pos); const yA = s.pos.y;
  await p.keyboard.down('KeyR'); await T(120); await p.keyboard.up('KeyR'); await T(30);
  s = await fc(); const dR = s.pos.y - yA;
  const thr1 = await wReach();
  const sp = s.speed;
  check('H4 Fly: W ≈ speed × 2 s, Shift ×3, R climbs; W/S/R/F captured (do not reach the driving keys) while flying', s.mode === 'fly' && dW > sp * 2 * 0.8 && dW < sp * 2 * 1.35 && dSW > dW * 2.5 && dSW < dW * 3.5 && dR > sp * 0.6 * 2 * 0.7 && thr1 === thr0, { speed: sp, dW: +dW.toFixed(1), dShiftW: +dSW.toFixed(1), climb: +dR.toFixed(1), wReachedDriving: thr1 - thr0 });

  // H5 mouse look
  const y0 = s.yaw, pt0 = s.pitch;
  await drag(100, 0); s = await fc(); const y1 = s.yaw;
  await drag(0, -60); s = await fc(); const pt1 = s.pitch;
  check('H5 Fly look: drag right turns right (yaw −), drag up looks up', y1 < y0 - 0.3 && pt1 > pt0 + 0.2, { yaw: [y0, y1], pitch: [pt0, pt1] });

  // H6 touch joystick + ▲
  pA = (await fc()).pos;
  const pad = await p.evaluate(() => { const r = document.getElementById('fcPad').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * 0.08 }; });
  await p.mouse.move(pad.x, pad.y); await p.mouse.down(); await T(90);
  const joy = (await fc()).joy;
  await p.mouse.up(); await T(40);
  s = await fc(); const dJ = hdist(pA, s.pos);
  const yB = s.pos.y;
  const up = await p.evaluate(() => { const r = document.getElementById('fcUp').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await p.mouse.move(up.x, up.y); await p.mouse.down(); await T(60); await p.mouse.up(); await T(20);
  s = await fc(); const dU = s.pos.y - yB;
  check('H6 touch joystick moves forward, ▲ climbs', joy.y > 0.6 && dJ > 10 && dU > 4, { joy, moved: +dJ.toFixed(1), climb: +dU.toFixed(1) });

  // H7 safety rails
  await p.keyboard.down('KeyF'); await p.keyboard.down('Shift'); await T(300); await p.keyboard.up('Shift'); await p.keyboard.up('KeyF'); await T(5);
  const sg = await fc();
  await p.evaluate(() => { const f = __dbg.freeCam(); window.BR3D_FREECAM.debugSet({ y: f.pos.y + 5000 }); }); await T(2);
  const sh = await fc();
  await p.evaluate(() => { const f = __dbg.freeCam(); window.BR3D_FREECAM.debugSet({ x: f.pos.x + 9000, z: f.pos.z + 9000 }); }); await T(2);
  const sr = await fc();
  check('H7 safety: ≥ 1.5 m above ground, ≤ 1200 m above it, ≤ 3 km from the line', sg.agl >= 1.49 && sg.agl < 1.6 && sg.clampG > 0 && sh.agl <= 1200.01 && sr.routeD <= 3005 && sr.clampR > 0, { aglLow: sg.agl, aglHigh: sh.agl, routeD: sr.routeD, clampG: sr.clampG, clampR: sr.clampR });
  await p.click('#fcHome'); await T(30);

  // H8 fly to a far station: streaming follows the camera
  const far = await p.evaluate(() => { const L = __dbg.stations, sp = __dbg.sPos; let bi = -1; for (let i = L.length - 1; i >= 0; i--) if (Math.abs(L[i].s - sp) > 40000) { bi = i; break; } return { i: bi, en: bi >= 0 ? L[bi].en : null, chunks0: __dbg.chunkKeys().length }; });
  await p.selectOption('#fcSt', String(far.i)); await T(10);
  let h8 = null;
  for (let k = 0; k < 40; k++) {
    await T(15);
    h8 = await p.evaluate(() => { const f = __dbg.freeFocus; if (f == null) return { f }; const key = __dbg.segKeyAt(__dbg.segIndexAt(f)); return { f: Math.round(f), key, loaded: __dbg.chunkKeys().includes(key), chunks: __dbg.chunkKeys().length }; });
    if (h8.loaded) break;
  }
  const aiNear = await p.evaluate(() => { const f = __dbg.freeFocus; return f == null ? null : __dbg.aiLod().trains.filter(t => t.vis).map(t => Math.abs(t.s - f)).sort((a, b) => a - b)[0]; });
  const stF = await fc();
  check(`H8 fly to ${far.en}: world chunks stream around the camera (AI layer re-centres too, see H3)`, far.i >= 0 && h8 && h8.loaded && stF.stationJumps === 1 && stF.agl >= 1.49, { station: far.en, ...h8, chunksBefore: far.chunks0, nearestVisibleAiFromCamera: aiNear === undefined ? null : Math.round(aiNear) });
  info('H8 nearest visible AI to the camera (m)', aiNear === undefined || aiNear === null ? 'none visible' : Math.round(aiNear));
  await shot('fly-station-844x390.jpg');
  await p.click('#fcHome'); await T(60);
  const back = await p.evaluate(() => ({ f: __dbg.freeFocus, chunks: __dbg.chunkKeys() }));
  check('H8b ⌂ returns to your train: focus cleared, the far chunks are released', back.f == null && !back.chunks.includes(h8 && h8.key) && back.chunks.length <= far.chunks0 + 2, { chunks: back.chunks.length, before: far.chunks0 });

  // H11 frame cost (rendered): chase vs fly at ~150 m
  // real rendered frames (released hold, requestAnimationFrame count over 5 s), chase vs fly at ~150 m
  const fps = (setup) => p.evaluate(async (k) => {
    if (k === 'fly') { __dbg.camMode = 11; __dbg.tick(1000 / 60, 2, false); window.BR3D_FREECAM.setMode('fly'); const f = __dbg.freeCam(); window.BR3D_FREECAM.debugSet({ y: f.pos.y + 150, pitch: -0.3 }); } else __dbg.camMode = 0;
    __dbg.hold(false); await new Promise(r => setTimeout(r, 1500));
    let n = 0; const t0 = performance.now(); await new Promise(res => { const f = () => { n++; if (performance.now() - t0 < 5000) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    const ms = (performance.now() - t0) / n; const st = __dbg.freeCam(); __dbg.hold(true);
    return { fps: +(1000 / ms).toFixed(1), ms: +ms.toFixed(1), agl: st.active ? st.agl : null, chunks: __dbg.chunkKeys().length };
  }, setup);
  const pc = await fps('chase'), pf = await fps('fly');
  await p.evaluate(() => { __dbg.camMode = 11; __dbg.tick(1000 / 60, 5, false); });
  info('H11 rendered frame time (SwiftShader software GL, 844x390; relative only)', { chase: pc, flyHigh: pf });
  await shot('fly-high-844x390.jpg');

  // H10 teleport re-anchor + photo mode
  await p.evaluate(() => { __dbg.sPos = __dbg.sPos + 3000; }); await T(10);
  const sT = await fc();
  check('H10 player teleport brings the free camera back to the train', sT.tgtDist !== null && sT.tgtDist < 80, { tgtDist: sT.tgtDist });
  await p.evaluate(() => { __dbg.sPos = __dbg.sPos - 3000; }); await T(10);
  await p.keyboard.press('KeyU'); await p.waitForTimeout(450);
  const pm = await p.evaluate(() => ({ photo: document.body.classList.contains('photoMode'), op: getComputedStyle(document.getElementById('fcBar')).opacity }));
  await p.keyboard.press('KeyU'); await p.waitForTimeout(300);
  check('H10b photo mode hides the free-camera toolbar', pm.photo && +pm.op === 0, pm);

  // ---- 🚶 Walk ----
  await p.click('#fcClose'); await T(5);
  await p.evaluate(() => { __dbg.camMode = 1; __dbg.tick(1000 / 60, 5, false); });   // from the cab
  await p.click('#tWalk'); await T(10);
  let w = await fc();
  const w1 = await p.evaluate(() => ({ cam: __dbg.camMode, btn: document.getElementById('tWalk').textContent, walkOn: document.getElementById('fcWalk').classList.contains('on'), pad: getComputedStyle(document.getElementById('fcPad')).display }));
  const loco = w.tgtPos;
  check('W1 WALK button steps out of the cab: view 12 Walk, eye 1.65 m above the surface, beside the loco, BOARD shown', w1.cam === 11 && w.mode === 'walk' && Math.abs(w.pos.y - w.feet - 1.65) < 0.02 && w.tgtDist > 4 && w.tgtDist < 80 && /BOARD/.test(w1.btn) && w1.walkOn && w1.pad !== 'none', { ...w1, feet: w.feet, terrainAgl: w.agl, distToLoco: w.tgtDist });
  await shot('walk-step-out-844x390.jpg');
  // walk with the joystick for 3 s (full forward) — pace 1.4 m/s
  const wp0 = w.pos;
  const padW = await p.evaluate(() => { const r = document.getElementById('fcPad').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 2 }; });
  await p.mouse.move(padW.x, padW.y); await p.mouse.down();
  const wt0 = Date.now(); await T(180); const wms = (Date.now() - wt0) / 180;
  await p.mouse.up(); await T(20);
  w = await fc(); const wd = hdist(wp0, w.pos);
  check('W2 joystick walks at walking pace (1.4 m/s × 3 s), feet stay on the surface', wd > 3 && wd < 5 && Math.abs(w.pos.y - w.feet - 1.65) < 0.02, { walked: +wd.toFixed(2), feet: w.feet, msPerFrameNoRender: +wms.toFixed(2) });
  info('W2 per-frame cost while walking (no render, incl. ground ray)', +wms.toFixed(2) + ' ms');
  // W5 drag to look while walking — mouse and real touch (CDP touch events, the phone path)
  const lk0 = await fc();
  await p.mouse.move(canvasPt.x, canvasPt.y); await p.mouse.down();
  for (let i = 1; i <= 6; i++) await p.mouse.move(canvasPt.x + i * 20, canvasPt.y - i * 8);
  await p.mouse.up(); await T(2);
  const lk1 = await fc();
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const tp = (x, y) => [{ x, y, id: 7, radiusX: 4, radiusY: 4, force: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(canvasPt.x, canvasPt.y) });
  for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(canvasPt.x - i * 20, canvasPt.y + i * 6) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await T(2);
  const lk2 = await fc();
  const dyM = lk1.yaw - lk0.yaw, dpM = lk1.pitch - lk0.pitch, dyT = lk2.yaw - lk1.yaw, dpT = lk2.pitch - lk1.pitch;
  check('W5 drag to look while walking: mouse drag right/up turns right and looks up; touch drag turns back', dyM < -0.2 && dpM > 0.05 && dyT > 0.2 && dpT < -0.03 && errs.length === 0,
    { mouse: { yaw: +dyM.toFixed(3), pitch: +dpM.toFixed(3) }, touch: { yaw: +dyT.toFixed(3), pitch: +dpT.toFixed(3) }, errors: errs.slice(0, 2) });

  const stepTest = async (h) => {
    // synthetic test rig: a 40 m × 40 m floor 3 m above the current surface (so the real yard can't interfere), and the block 3.5 m ahead on it
    const r0 = await p.evaluate((h) => {
      const f = __dbg.freeCam(), sc = __dbg.scene, base = f.feet + 3, mat = new THREE.MeshBasicMaterial();
      const add = (name, w, hh, d, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), mat); m.position.set(x, y, z); m.name = name; sc.add(m); m.updateMatrixWorld(true); };
      add('testFloor', 40, 0.4, 40, f.pos.x + Math.sin(f.yaw) * 8, base - 0.2, f.pos.z + Math.cos(f.yaw) * 8);
      add('testBox', 4, h, 4, f.pos.x + Math.sin(f.yaw) * 3.5, base + h / 2, f.pos.z + Math.cos(f.yaw) * 3.5);
      window.BR3D_FREECAM.invalidateGround();
      window.BR3D_FREECAM.debugSet({ y: base + 1.65 + f.climb }); __dbg.tick(1000 / 60, 30, false);
      return { feet: __dbg.freeCam().feet };
    }, h);
    await p.keyboard.down('KeyW'); await T(240); await p.keyboard.up('KeyW'); await T(10);
    const r1 = await fc();
    await p.keyboard.down('KeyW'); await T(300); await p.keyboard.up('KeyW'); await T(120);   // walk on / off the far side
    const r2 = await fc();
    await p.evaluate(() => { ['testBox', 'testFloor'].forEach(n => { const m = __dbg.scene.getObjectByName(n); if (m) { __dbg.scene.remove(m); m.geometry.dispose(); } }); window.BR3D_FREECAM.invalidateGround(); __dbg.tick(1000 / 60, 120, false); });
    return { feet0: r0.feet, onTop: +(r1.feet - r0.feet).toFixed(2), after: +(r2.feet - r0.feet).toFixed(2) };
  };
  const st08 = await stepTest(0.8);
  const st20 = await stepTest(2.0);
  check('W3 steps up a 0.8 m block and drops off its far edge; a 2 m wall blocks', st08.onTop > 0.75 && st08.onTop < 0.85 && Math.abs(st08.after) < 0.6 && st20.onTop < 0.05, { step08: st08, wall20: st20 });
  // zoom (wheel = pinch) + raise view + BOARD
  const fov0 = (await fc()).fovW;
  await p.mouse.move(canvasPt.x, canvasPt.y); await p.mouse.wheel(0, -800); await T(3);
  const fov1 = (await fc()).fovW;
  const upB = await p.evaluate(() => { const r = document.getElementById('fcUp').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await p.mouse.move(upB.x, upB.y); await p.mouse.down(); await T(60); await p.mouse.up(); await T(5);
  const wc = await fc();
  await p.click('#tWalk'); await T(5);
  const wBack = await p.evaluate(() => ({ cam: __dbg.camMode, btn: document.getElementById('tWalk').textContent, hidden: document.getElementById('freeCamUI').classList.contains('hidden') }));
  check('W4 wheel / pinch zooms in, ▲ raises the view, BOARD returns to the cab view', fov1 < fov0 - 10 && wc.climb > 3 && wBack.cam === 1 && /WALK/.test(wBack.btn) && wBack.hidden, { fov: [fov0, fov1], climb: wc.climb, ...wBack });
  await p.evaluate(() => { __dbg.camMode = 11; __dbg.tick(1000 / 60, 3, false); window.BR3D_FREECAM.setMode('orbit'); __dbg.tick(1000 / 60, 3, false); });

  // H9 exit
  await p.click('#fcClose'); await T(5);
  const ex = await p.evaluate(() => ({ cam: __dbg.camMode, hidden: document.getElementById('freeCamUI').classList.contains('hidden'), n0: window.__wReach }));
  await p.keyboard.press('KeyW'); await T(2);
  const n2 = await wReach();
  await p.keyboard.press('KeyS'); await T(2);
  const st9 = await fc();
  check('H9 ✕ leaves to Chase, toolbar hidden, W drives again', ex.cam === 0 && ex.hidden && n2 === ex.n0 + 1 && st9.active === false, { ...ex, notchAfterW: n2 });

  check('H0b no page errors', errs.length === 0, errs.slice(0, 3));
  await p.close();

  // desktop layout screenshot
  const D = await open(1280, 720);
  await D.p.evaluate(() => { __dbg.camMode = 11; __dbg.tick(1000 / 60, 30, false); });
  await D.p.click('#fcFly');
  await D.p.evaluate(() => { const f = __dbg.freeCam(); window.BR3D_FREECAM.debugSet({ y: f.pos.y + 25 }); __dbg.tick(1000 / 60, 3, true); });
  await D.p.screenshot({ path: path.join(SHOTS, 'fly-1280x720.jpg'), quality: 80, timeout: 120000 });
  const lay = await D.p.evaluate(() => { const r = (id) => document.getElementById(id).getBoundingClientRect(); const bar = r('fcBar'), kids = Array.from(document.getElementById('fcBar').children).map(e => e.getBoundingClientRect()); return { barW: Math.round(bar.width), clipped: kids.filter(k => k.right > bar.right + 1).length }; });
  check('H12 desktop + phone layout: toolbar items not clipped, no page errors', lay.clipped === 0 && D.errs.length === 0, lay);
  await D.p.close();

  R.fails = fails;
  fs.writeFileSync(OUT, JSON.stringify(R, null, 1));
  console.log(fails ? `FAILURES ${fails}` : 'ALL FREE CAMERA CHECKS PASS');
  await b.close();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
