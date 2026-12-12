// UPDATE-02 Phase H — Free camera (view 12 "Free").
//
// v4.4 "Free" was an orbit around the player's loco whose drag / zoom listeners were bound to
// getElementById('canvas') — an element that does not exist (the canvas is #gameCanvas) — so it
// could not be moved at all. This module replaces it with two sub-modes:
//   🎯 Orbit  — circle any train (yours or an AI service): drag = rotate, wheel / pinch = zoom.
//               Driving keys keep working (watch your own train from outside while you drive).
//   ✈️ Fly    — a detached drone camera: WASD / arrows move, R / F (or ▲ ▼) height, Shift = fast,
//               drag = look, wheel / pinch = dolly, on-screen joystick for touch, speed levels,
//               jump to any station. While flying, W A S D R F and the arrows steer the camera
//               (the on-screen throttle / brake levers still drive the train).
// Safety rails: never below the ground (terrain + relief + river channels), at most 1200 m above
// it and at most 3 km from the line (beyond that the world is unbuilt coarse ground). The game
// streams world chunks and AI meshes around the camera when it is far from the player's train.
//
// The game owns the scene and calls attach(api) once and update(dt, sNow) every frame in view 12.
(function () {
  'use strict';
  const SPEEDS = [5, 15, 40, 110];                 // m/s per speed level (Shift ×3)
  const SPEED_LBL = ['🐢', '🚶', '🚗', '🚁'];
  // 🚶 Walk (the loco pilot steps out): walk / jog / run / sprint, Shift ×2
  const WSPEEDS = [1.4, 3, 6, 12], WSPEED_LBL = ['🚶', '🏃', '🏃‍♂️', '⚡'];
  const EYE = 1.65, STEP = 1.05, GRAV = 9.8, FOV_W = 60, FOV_MIN = 18, FOV_MAX = 80, CLIMB_MAX = 30;
  const MAX_AGL = 1200, MIN_AGL = 1.5, MAX_ROUTE_D = 3000, FOCUS_FAR = 1200;
  const LS = 'br3dFreeCam';

  const ST = {
    api: null, active: false, mode: 'orbit', enters: 0,
    pos: null, vel: null, yaw: 0, pitch: -0.2,
    orbit: { th: 2.3, ph: 0.34, r: 40 },
    tgt: 0, tgtLabel: '', blend: 0, blendFrom: null,
    speedIdx: 1, invertY: false, sens: 1,
    keys: Object.create(null), shift: false, joy: { x: 0, y: 0 }, alt: 0, dolly: 0,
    focusS: null, focusAcc: 9, lastS: null,
    clampG: 0, clampR: 0, agl: 0, routeD: 0, stationJumps: 0,
    ptrs: new Map(), pinchD: 0, ui: null, hintT: 0,
    feet: 0, vy: 0, climb: 0, fovW: FOV_W, wSpeedIdx: 0, prevCam: 0, walkSteps: 0, rayAcc: 9, rayY: null, rayHits: 0
  };
  let V3, tmpP, tmpT, tmpQ;

  function loadPrefs() {
    try { const o = JSON.parse(localStorage.getItem(LS) || '{}') || {}; if (o.speedIdx >= 0 && o.speedIdx < SPEEDS.length) ST.speedIdx = o.speedIdx | 0; ST.invertY = !!o.invertY; if (o.sens > 0.2 && o.sens < 3) ST.sens = +o.sens; } catch (e) { /* private mode */ }
  }
  function savePrefs() { try { localStorage.setItem(LS, JSON.stringify({ speedIdx: ST.speedIdx, invertY: ST.invertY, sens: ST.sens })); } catch (e) { /* ignore */ } }

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const $ = (id) => document.getElementById(id);

  // ---------------------------------------------------------------- walking surface
  let _ray = null, _rayO = null, _rayD = null;
  const _cand = [];
  function isVehicle(o) { while (o) { if (o.userData && (o.userData.stockId || o.userData.wheels)) return true; o = o.parent; } return false; }
  function visibleChain(o) { while (o) { if (!o.visible) return false; o = o.parent; } return true; }
  // highest mesh surface under (x, z) that is no higher than `top` (null if none within 40 m below)
  function surfaceBelow(x, z, top) {
    const api = ST.api; if (!api.scene) return null;
    const T3 = api.THREE;
    if (!_ray) { _ray = new T3.Raycaster(); _rayO = new V3(); _rayD = new V3(0, -1, 0); }
    _rayO.set(x, top, z); _ray.set(_rayO, _rayD); _ray.far = 40; _ray.camera = api.camera;
    // candidate meshes are cached around the walker (rebuilt every 8 m or 1.5 s)
    const now = performance.now();
    if (!(_candAt && Math.hypot(x - _candAt.x, z - _candAt.z) < 8 && now - _candAt.t < 1500)) {
      _candAt = { x, z, t: now };
      buildCandidates(x, z);
    }
    let best = null;
    for (let i = 0; i < _cand.length; i++) {
      const o = _cand[i];
      if (!o.parent || !visibleChain(o)) continue;
      const g = o.geometry; tmpP.copy(g.boundingSphere.center).applyMatrix4(o.matrixWorld);
      const r = g.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis();
      const dx = tmpP.x - x, dz = tmpP.z - z;
      if (dx * dx + dz * dz > (r + 0.5) * (r + 0.5) || tmpP.y - r > top) continue;
      const hits = _ray.intersectObject(o, false);
      for (let h = 0; h < hits.length; h++) if (hits[h].point.y <= top && (best === null || hits[h].point.y > best)) { best = hits[h].point.y; break; }
    }
    ST.rayHits++;
    return best;
  }
  let _candAt = null;
  function buildCandidates(x, z) {
    const api = ST.api;
    _cand.length = 0;
    api.scene.traverse(o => {
      if (!o.isMesh || !o.geometry || o.material === undefined) return;
      const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
      if (!g.boundingSphere) return;
      tmpP.copy(g.boundingSphere.center).applyMatrix4(o.matrixWorld);
      const sc = o.matrixWorld.getMaxScaleOnAxis(), r = g.boundingSphere.radius * sc;
      if (o.isInstancedMesh) return;   // instanced trees / clutter / people: not walkable
      // route-wide merged meshes (rails, ballast, wires, coarse ground) and the terrain are handled analytically
      if (r > 2000 || o.name === 'fineTerrain') return;
      const dx = tmpP.x - x, dz = tmpP.z - z;
      if (dx * dx + dz * dz > (r + 12) * (r + 12)) return;
      if (isVehicle(o)) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!m || (m.transparent && m.opacity < 0.5) || o.isLine || o.isPoints) return;
      _cand.push(o);
    });
  }
  function walkGround(x, z, feet) {
    let t = ST.api.groundY(x, z);
    if (ST.api.trackBedY) { const b = ST.api.trackBedY(x, z); if (b !== null && b > t && b <= feet + STEP) t = b; }
    const m = surfaceBelow(x, z, feet + STEP);
    return m !== null && m > t ? m : t;
  }

  // ---------------------------------------------------------------- targets
  function trains() { return ST.api ? ST.api.trains() : []; }
  function targetPose(i, P, T) { return ST.api.trainPose(i, P, T); }
  function setTarget(i, quiet) {
    const L = trains(); if (!L.length) return;
    ST.tgt = ((i % L.length) + L.length) % L.length;
    ST.tgtLabel = L[ST.tgt].label;
    if (ST.mode === 'orbit' && ST.pos) { ST.blendFrom = ST.pos.clone(); ST.blend = 0; }
    if (ST.mode === 'fly') lookAtTarget();
    if (!quiet) ST.api.msg((ST.mode === 'orbit' ? '🎯 Orbit: ' : '👀 Looking at ') + ST.tgtLabel);
    refreshUi();
  }
  function lookAtTarget() {
    if (!targetPose(ST.tgt, tmpP, tmpT)) return;
    const dx = tmpP.x - ST.pos.x, dy = tmpP.y + 2 - ST.pos.y, dz = tmpP.z - ST.pos.z;
    ST.yaw = Math.atan2(dx, dz); ST.pitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -1.45, 1.45);
  }

  // ---------------------------------------------------------------- modes
  function enter() {
    ST.enters++; ST.active = true;
    if (!ST.pos) { ST.pos = new V3(); ST.vel = new V3(); }
    ST.vel.set(0, 0, 0); ST.keys = Object.create(null); ST.joy.x = ST.joy.y = 0; ST.alt = 0; ST.dolly = 0;
    ST.tgt = 0; ST.tgtLabel = (trains()[0] || {}).label || 'Your train';
    ST.orbit.th = 2.3; ST.orbit.ph = 0.34; ST.orbit.r = 40; ST.blend = 1;
    anchorBehindPlayer();
    ST.hintT = 7; refreshUi();
  }
  // a start pose behind and above your train, looking at it
  function anchorBehindPlayer() {
    if (!targetPose(0, tmpP, tmpT)) return;
    ST.pos.set(tmpP.x - tmpT.x * 38 + tmpT.z * 10, tmpP.y + 13, tmpP.z - tmpT.z * 38 - tmpT.x * 10);
    lookAtTarget();
  }
  function setMode(m) {
    if (m !== 'orbit' && m !== 'fly' && m !== 'walk') return;
    if (m === ST.mode) return;
    const was = ST.mode;
    ST.mode = m; ST.keys = Object.create(null); ST.vel.set(0, 0, 0);
    if (m === 'walk') {
      // step down to the ground where the camera is (from Orbit / Fly) — or beside the cab if far up
      if (was === 'orbit' || ST.pos.y - ST.api.groundY(ST.pos.x, ST.pos.z) > 60) stepOutOfCab();
      else { ST.feet = walkGround(ST.pos.x, ST.pos.z, ST.pos.y); ST.vy = 0; ST.climb = 0; }
      ST.fovW = FOV_W; ST.hintT = 7; refreshUi();
      ST.api.msg('🚶 Walk: you stepped out of the train');
      return;
    }
    if (m === 'fly') {
      // continue from where the orbit camera is, looking at its target
      lookAtTarget();
    } else {
      // orbit the current target from the current direction
      if (targetPose(ST.tgt, tmpP, tmpT)) {
        const dx = ST.pos.x - tmpP.x, dz = ST.pos.z - tmpP.z, dy = ST.pos.y - tmpP.y - 9;
        ST.orbit.th = Math.atan2(dz, dx);
        ST.orbit.r = clamp(Math.hypot(dx, dz, dy), 10, 400);
        ST.orbit.ph = clamp(Math.asin(clamp(dy / ST.orbit.r, -1, 1)), 0.03, 1.4);
        ST.blendFrom = ST.pos.clone(); ST.blend = 0;
      }
    }
    ST.hintT = 6; refreshUi();
    ST.api.msg(m === 'fly' ? '✈️ Free camera: Fly' : '🎯 Free camera: Orbit');
  }
  // the loco pilot climbs down beside the cab — on the platform side if there is one — and looks back at the loco
  function stepOutOfCab() {
    if (!targetPose(0, tmpP, tmpT)) return;
    const lx = tmpP.x, ly = tmpP.y, lz = tmpP.z, hx = tmpT.x, hz = tmpT.z;
    const AHEAD = 12, SIDE = 4.2;   // in front of the loco's nose, clear of the track, on the platform side if there is one
    const at = (sd, side, ahead) => [lx + hz * sd * side + hx * ahead, lz - hx * sd * side + hz * ahead];
    let bestSide = 1, bestY = -1e9;
    [1, -1].forEach(sd => {
      const [x, z] = at(sd, SIDE, 0);
      const g = walkGround(x, z, ly + 1.2);
      if (g > bestY + 0.3) { bestY = g; bestSide = sd; }
    });
    let [x, z] = at(bestSide, SIDE, AHEAD);
    ST.feet = walkGround(x, z, ly + 1.2);
    if (ST.feet < bestY - 0.3) { [x, z] = at(bestSide, SIDE, 2); ST.feet = walkGround(x, z, ly + 1.2); }   // platform ends ahead: stay level with the cab
    ST.vy = 0; ST.climb = 0; ST.rayY = null;
    ST.pos.set(x, ST.feet + EYE, z);
    const dx = lx - x, dz = lz - z;
    ST.yaw = Math.atan2(dx, dz); ST.pitch = Math.atan2(ly + 2.0 - ST.pos.y, Math.hypot(dx, dz));
    ST.vel.set(0, 0, 0); ST.walkSteps++;
  }
  // 🚶 button: step out (from any view) / climb back in (to the view you came from)
  function toggleWalk() {
    const api = ST.api;
    if (ST.active && ST.mode === 'walk') { api.setCam(ST.prevCam === 11 ? 0 : ST.prevCam); api.msg('🚆 Back in the cab'); return; }
    ST.prevCam = api.getCam();
    if (api.getCam() !== 11) { api.setCam(11); if (!ST.active) enter(); }
    if (ST.mode === 'walk') { stepOutOfCab(); refreshUi(); api.msg('🚶 Walk: you stepped out of the train'); }
    else setMode('walk');
  }
  function goStation(i) {
    const L = ST.api.stations(); const st = L[i]; if (!st) return;
    if (ST.mode !== 'fly') setMode('fly');
    ST.api.trackPose(st.s, -32, tmpP, tmpT);
    ST.pos.set(tmpP.x - tmpT.x * 70, tmpP.y + 16, tmpP.z - tmpT.z * 70);
    ST.api.trackPose(st.s, 0, tmpQ, null);
    const dx = tmpQ.x - ST.pos.x, dy = tmpQ.y + 2 - ST.pos.y, dz = tmpQ.z - ST.pos.z;
    ST.yaw = Math.atan2(dx, dz); ST.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    ST.vel.set(0, 0, 0); ST.stationJumps++; ST.focusAcc = 9;
    ST.api.msg('📍 ' + st.en);
  }

  // ---------------------------------------------------------------- per-frame update
  function update(dt, sNow) {
    if (!ST.api) return false;
    if (!ST.active) enter();
    dt = clamp(dt || 0, 0, 0.1);
    // the player teleported (reset / new route): bring the camera back to the train
    if (ST.lastS !== null && Math.abs(sNow - ST.lastS) > 600) { anchorBehindPlayer(); if (ST.mode === 'orbit') ST.tgt = 0; ST.blend = 1; }
    ST.lastS = sNow;
    const cam = ST.api.camera;
    if (ST.mode === 'fly') flyStep(dt); else if (ST.mode === 'walk') walkStep(dt); else orbitStep(dt);
    safety(ST.mode !== 'orbit' || ST.tgt !== 0);
    cam.position.copy(ST.pos);
    if (ST.mode !== 'orbit') {
      const cp = Math.cos(ST.pitch);
      cam.lookAt(ST.pos.x + Math.sin(ST.yaw) * cp, ST.pos.y + Math.sin(ST.pitch), ST.pos.z + Math.cos(ST.yaw) * cp);
    } else {
      cam.lookAt(tmpQ);   // orbit look point (set by orbitStep)
    }
    const fov = ST.mode === 'walk' ? ST.fovW : 55 * ST.api.fovMul();
    if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); }
    // streaming focus for the game (route s near the camera, only when far from your train)
    ST.focusAcc += dt;
    if (ST.focusAcc > 0.25) {
      ST.focusAcc = 0;
      let f = null;
      if (ST.mode !== 'orbit') { const r = ST.api.routeNearest(ST.pos.x, ST.pos.z); ST.routeD = r.d; f = r.s; }
      else if (ST.tgt !== 0) { const t = trains()[ST.tgt]; f = t ? t.s : null; }
      if (f !== null && Math.abs(f - sNow) < FOCUS_FAR) f = null;
      ST.focusS = f; ST.api.setFocus(f);
    }
    if (ST.hintT > 0) { ST.hintT -= dt; if (ST.hintT <= 0 && ST.ui) ST.ui.hint.classList.add('fc-fade'); }
    return true;
  }
  function flyStep(dt) {
    const K = ST.keys;
    let f = (K.KeyW || K.ArrowUp ? 1 : 0) - (K.KeyS || K.ArrowDown ? 1 : 0) + ST.joy.y;
    let s = (K.KeyD || K.ArrowRight ? 1 : 0) - (K.KeyA || K.ArrowLeft ? 1 : 0) + ST.joy.x;
    let u = (K.KeyR || K.PageUp ? 1 : 0) - (K.KeyF || K.PageDown ? 1 : 0) + ST.alt;
    f = clamp(f, -1, 1); s = clamp(s, -1, 1); u = clamp(u, -1, 1);
    const sp = SPEEDS[ST.speedIdx] * (ST.shift ? 3 : 1);
    // drone-style: forward / strafe in the horizontal plane, height separately
    const sy = Math.sin(ST.yaw), cy = Math.cos(ST.yaw);
    const wx = (sy * f - cy * s) * sp, wz = (cy * f + sy * s) * sp, wy = u * sp * 0.6;
    const k = 1 - Math.exp(-dt * 6);
    ST.vel.x += (wx - ST.vel.x) * k; ST.vel.y += (wy - ST.vel.y) * k; ST.vel.z += (wz - ST.vel.z) * k;
    ST.pos.x += ST.vel.x * dt; ST.pos.y += ST.vel.y * dt; ST.pos.z += ST.vel.z * dt;
    if (ST.dolly) {   // wheel / pinch: move along the view direction
      const cp = Math.cos(ST.pitch), d = ST.dolly;
      ST.pos.x += Math.sin(ST.yaw) * cp * d; ST.pos.y += Math.sin(ST.pitch) * d; ST.pos.z += Math.cos(ST.yaw) * cp * d;
      ST.dolly = 0;
    }
  }
  // walking: horizontal move at walking pace, feet on the real surface (step up ≤ 1 m, fall off edges),
  // ▲ ▼ / R F raise or lower the view (0–30 m, e.g. to look over a train), wheel / pinch = zoom (field of view)
  function walkStep(dt) {
    const K = ST.keys;
    let f = (K.KeyW || K.ArrowUp ? 1 : 0) - (K.KeyS || K.ArrowDown ? 1 : 0) + ST.joy.y;
    let s = (K.KeyD || K.ArrowRight ? 1 : 0) - (K.KeyA || K.ArrowLeft ? 1 : 0) + ST.joy.x;
    let u = (K.KeyR || K.PageUp ? 1 : 0) - (K.KeyF || K.PageDown ? 1 : 0) + ST.alt;
    f = clamp(f, -1, 1); s = clamp(s, -1, 1); u = clamp(u, -1, 1);
    const sp = WSPEEDS[ST.wSpeedIdx] * (ST.shift ? 2 : 1);
    const sy = Math.sin(ST.yaw), cy = Math.cos(ST.yaw);
    const wx = (sy * f - cy * s) * sp, wz = (cy * f + sy * s) * sp;
    const k = 1 - Math.exp(-dt * 10);
    ST.vel.x += (wx - ST.vel.x) * k; ST.vel.z += (wz - ST.vel.z) * k; ST.vel.y = 0;
    const nx = ST.pos.x + ST.vel.x * dt, nz = ST.pos.z + ST.vel.z * dt;
    // ground query at ~20 Hz while moving (raycast), every frame terrain
    ST.rayAcc += dt;
    const moving = Math.abs(ST.vel.x) + Math.abs(ST.vel.z) > 0.05;
    let g;
    if (ST.rayY === null || (moving && ST.rayAcc > 0.05) || ST.rayAcc > 0.5) { ST.rayAcc = 0; g = walkGround(nx, nz, ST.feet); ST.rayY = g; }
    else g = ST.rayY;
    if (g > ST.feet + STEP + 0.01) {
      // a wall / train side / platform face higher than a step: blocked
      ST.vel.x = 0; ST.vel.z = 0; ST.rayY = null;
    } else {
      ST.pos.x = nx; ST.pos.z = nz;
      if (g >= ST.feet - 0.02) { ST.feet = g; ST.vy = 0; }                       // on the ground / stepping up
      else { ST.vy -= GRAV * dt; ST.feet = Math.max(g, ST.feet + ST.vy * dt); if (ST.feet === g) ST.vy = 0; }   // falling
    }
    ST.climb = clamp(ST.climb + u * 4 * dt, 0, CLIMB_MAX);
    if (ST.dolly) { ST.fovW = clamp(ST.fovW - ST.dolly * 0.6, FOV_MIN, FOV_MAX); ST.dolly = 0; }
    ST.pos.y = ST.feet + EYE + ST.climb;
  }
  function orbitStep(dt) {
    if (!targetPose(ST.tgt, tmpP, tmpT)) { ST.tgt = 0; targetPose(0, tmpP, tmpT); }
    const o = ST.orbit;
    if (ST.dolly) { o.r = clamp(o.r - ST.dolly * Math.max(1, o.r / 25), 8, 400); ST.dolly = 0; }
    const want = tmpT;   // reuse as the wanted camera position
    want.set(tmpP.x + Math.cos(o.th) * Math.cos(o.ph) * o.r, tmpP.y + 9 + Math.sin(o.ph) * o.r, tmpP.z + Math.sin(o.th) * Math.cos(o.ph) * o.r);
    tmpQ.set(tmpP.x, tmpP.y + 2.6, tmpP.z);
    if (ST.blend < 1 && ST.blendFrom) {   // smooth glide when the target changes
      ST.blend = Math.min(1, ST.blend + dt / 0.7);
      const e = ST.blend * ST.blend * (3 - 2 * ST.blend);
      ST.pos.copy(ST.blendFrom).lerp(want, e);
    } else ST.pos.copy(want);
  }
  // never below the ground, never too high, never too far from the line
  function safety(full) {
    const p = ST.pos, api = ST.api;
    if (full) {
      const r = api.routeNearest(p.x, p.z); ST.routeD = r.d;
      if (r.d > MAX_ROUTE_D) {
        api.trackPose(r.s, 0, tmpP, null);
        const k = MAX_ROUTE_D / r.d; p.x = tmpP.x + (p.x - tmpP.x) * k; p.z = tmpP.z + (p.z - tmpP.z) * k;
        if (ST.vel) { ST.vel.x = 0; ST.vel.z = 0; }
        ST.clampR++;
      }
    }
    // orbiting your own train inside a tunnel: the game keeps the camera within the bore
    const skipGround = ST.mode === 'orbit' && api.inTunnelAt && api.inTunnelAt(trains()[ST.tgt] ? trains()[ST.tgt].s : -1);
    const g = api.groundY(p.x, p.z);
    if (ST.mode === 'walk') { ST.agl = p.y - g; return; }
    if (!skipGround && p.y < g + MIN_AGL) { p.y = g + MIN_AGL; if (ST.vel && ST.vel.y < 0) ST.vel.y = 0; ST.clampG++; }
    if (p.y > g + MAX_AGL) { p.y = g + MAX_AGL; if (ST.vel && ST.vel.y > 0) ST.vel.y = 0; }
    ST.agl = p.y - g;
  }

  // ---------------------------------------------------------------- input
  const FLY_KEYS = { KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1, KeyR: 1, KeyF: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, PageUp: 1, PageDown: 1 };
  function typing(e) { const t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); }
  function flyInput() { return ST.active && (ST.mode === 'fly' || ST.mode === 'walk') && !ST.api.inMenu(); }
  function onKeyDown(e) {
    ST.shift = e.shiftKey;
    if (!flyInput() || typing(e)) return;
    if (FLY_KEYS[e.code]) { ST.keys[e.code] = true; e.preventDefault(); e.stopImmediatePropagation(); return; }
    if ((e.code === 'Equal' || e.code === 'NumpadAdd') && !e.repeat) { cycleSpeed(1); e.preventDefault(); e.stopImmediatePropagation(); }
    if ((e.code === 'Minus' || e.code === 'NumpadSubtract') && !e.repeat) { cycleSpeed(-1); e.preventDefault(); e.stopImmediatePropagation(); }
  }
  function onKeyUp(e) {
    ST.shift = e.shiftKey;
    if (FLY_KEYS[e.code] && ST.keys[e.code]) { ST.keys[e.code] = false; e.stopImmediatePropagation(); }
  }
  function cycleSpeed(d) {
    if (ST.mode === 'walk') {
      ST.wSpeedIdx = clamp(ST.wSpeedIdx + d, 0, WSPEEDS.length - 1); refreshUi();
      ST.api.msg(`${WSPEED_LBL[ST.wSpeedIdx]} ${['Walk', 'Jog', 'Run', 'Sprint'][ST.wSpeedIdx]} (${(WSPEEDS[ST.wSpeedIdx] * 3.6).toFixed(0)} km/h)`); return;
    }
    ST.speedIdx = clamp(ST.speedIdx + d, 0, SPEEDS.length - 1); savePrefs(); refreshUi();
    ST.api.msg(`${SPEED_LBL[ST.speedIdx]} Free camera speed ${ST.speedIdx + 1}/${SPEEDS.length} (${Math.round(SPEEDS[ST.speedIdx] * 3.6)} km/h)`);
  }
  function look(dx, dy) {
    let k = 0.0055 * ST.sens;
    const iy = ST.invertY ? -1 : 1;
    if (ST.mode === 'walk') k *= ST.fovW / FOV_W;   // finer look when zoomed in
    if (ST.mode !== 'orbit') {
      ST.yaw -= dx * k; ST.pitch = clamp(ST.pitch - dy * k * iy, -1.45, 1.45);
    } else {
      ST.orbit.th += dx * k; ST.orbit.ph = clamp(ST.orbit.ph + dy * k * 0.75 * iy, 0.03, 1.4);
      ST.blend = 1;
    }
  }
  function bindCanvas() {
    const cvs = $('gameCanvas'); if (!cvs) return;
    cvs.addEventListener('pointerdown', (e) => {
      if (!ST.active) return;
      ST.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ST.ptrs.size === 2) ST.pinchD = pinchDist();
      try { cvs.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    });
    cvs.addEventListener('pointermove', (e) => {
      const p = ST.ptrs.get(e.pointerId); if (!p || !ST.active) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
      if (ST.ptrs.size === 1) look(dx, dy);
      else if (ST.ptrs.size === 2) {
        const d = pinchDist();
        if (ST.pinchD) ST.dolly += (d - ST.pinchD) * (ST.mode === 'walk' ? 0.15 : ST.mode === 'fly' ? 0.25 * Math.max(1, SPEEDS[ST.speedIdx] / 10) : 0.12);
        ST.pinchD = d;
      }
    });
    const up = (e) => { ST.ptrs.delete(e.pointerId); if (ST.ptrs.size < 2) ST.pinchD = 0; };
    cvs.addEventListener('pointerup', up); cvs.addEventListener('pointercancel', up);
    cvs.addEventListener('wheel', (e) => {
      if (!ST.active) return;
      e.preventDefault();
      ST.dolly += -e.deltaY * (ST.mode === 'walk' ? 0.03 : ST.mode === 'fly' ? 0.05 * Math.max(1, SPEEDS[ST.speedIdx] / 10) : 0.04);
    }, { passive: false });
  }
  function pinchDist() { const a = Array.from(ST.ptrs.values()); return a.length < 2 ? 0 : Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); }

  // ---------------------------------------------------------------- UI
  function buildUi() {
    const root = document.createElement('div');
    root.id = 'freeCamUI'; root.className = 'hidden';
    root.innerHTML =
      '<div id="fcBar" class="glass" role="toolbar" aria-label="Free camera">' +
        '<div class="fc-seg"><button id="fcOrbit" title="Orbit a train (drag to rotate, wheel / pinch to zoom)">🎯<span> Orbit</span></button>' +
        '<button id="fcFly" title="Fly freely (WASD / arrows, R / F height, Shift fast, drag to look)">✈️<span> Fly</span></button>' +
        '<button id="fcWalk" title="Walk around as the loco pilot (joystick / WASD, drag to look, pinch / wheel to zoom)">🚶<span> Walk</span></button></div>' +
        '<button id="fcPrev" title="Previous train" aria-label="Previous train">◀</button>' +
        '<span id="fcTgt" title="Camera target"></span>' +
        '<button id="fcNext" title="Next train" aria-label="Next train">▶</button>' +
        '<select id="fcSt" title="Fly to a station" aria-label="Fly to a station"></select>' +
        '<button id="fcSpd" title="Fly speed (+ / −)"></button>' +
        '<button id="fcHome" title="Back to your train" aria-label="Back to your train">⌂</button>' +
        '<button id="fcClose" title="Leave the free camera (E)" aria-label="Leave the free camera">✕</button>' +
      '</div>' +
      '<div id="fcHint"></div>' +
      '<div id="fcZone" aria-hidden="true"></div>' +   // UPDATE-04: floating-joystick area (left thumb)
      '<div id="fcPad" aria-label="Move joystick"><div id="fcStick"></div></div>' +
      '<div id="fcAlt"><button id="fcUp" aria-label="Up">▲</button><button id="fcDn" aria-label="Down">▼</button></div>';
    document.body.appendChild(root);
    const ui = { root, bar: $('fcBar'), hint: $('fcHint'), pad: $('fcPad'), stick: $('fcStick'), sel: $('fcSt') };
    ST.ui = ui;
    const stop = (e) => e.stopPropagation();
    root.addEventListener('pointerdown', stop); root.addEventListener('click', stop);
    $('fcOrbit').onclick = () => setMode('orbit');
    $('fcFly').onclick = () => setMode('fly');
    $('fcWalk').onclick = () => setMode('walk');
    // 🚶 WALK button beside HORN / VIEW: step out of the cab from any view (and back in)
    const left = document.querySelector('#touchUI .t-left');
    if (left && !$('tWalk')) {
      const b = document.createElement('button');
      b.className = 'tbtn'; b.id = 'tWalk'; b.innerHTML = '🚶<small>WALK</small>';
      b.title = 'Step out of the train and walk around'; b.setAttribute('aria-label', 'Walk around outside the train');
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); toggleWalk(); });
      left.appendChild(b); ui.walkBtn = b;
    }
    $('fcPrev').onclick = () => setTarget(ST.tgt - 1);
    $('fcNext').onclick = () => setTarget(ST.tgt + 1);
    $('fcSpd').onclick = () => cycleSpeed(ST.speedIdx === SPEEDS.length - 1 ? -(SPEEDS.length - 1) : 1);
    $('fcHome').onclick = () => { if (ST.mode === 'walk') { stepOutOfCab(); return; } if (ST.mode === 'fly') { anchorBehindPlayer(); ST.vel.set(0, 0, 0); } ST.tgt = 0; setTarget(0, true); ST.api.msg('⌂ Back to your train'); };
    $('fcClose').onclick = () => ST.api.exit();
    ui.sel.onchange = () => { const i = parseInt(ui.sel.value, 10); if (i >= 0) goStation(i); ui.sel.value = '-1'; ui.sel.blur(); };
    ui.sel.addEventListener('focus', fillStations);
    // joystick
    let jid = null;
    const setStick = (e) => {
      const r = ui.pad.getBoundingClientRect(), R = r.width / 2;
      let dx = (e.clientX - r.left - R) / R, dy = (e.clientY - r.top - R) / R;
      const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
      ST.joy.x = Math.abs(dx) < 0.12 ? 0 : dx; ST.joy.y = Math.abs(dy) < 0.12 ? 0 : -dy;
      ui.stick.style.transform = `translate(${dx * R * 0.6}px, ${dy * R * 0.6}px)`;
    };
    ui.pad.addEventListener('pointerdown', (e) => { e.preventDefault(); jid = e.pointerId; try { ui.pad.setPointerCapture(jid); } catch (_) { /* ignore */ } setStick(e); });
    ui.pad.addEventListener('pointermove', (e) => { if (e.pointerId === jid) setStick(e); });
    const jend = (e) => { if (e.pointerId !== jid) return; jid = null; ST.joy.x = ST.joy.y = 0; ui.stick.style.transform = ''; };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => ui.pad.addEventListener(ev, jend));
    // UPDATE-04: a touch anywhere in the lower-left zone moves the joystick under the thumb (phones in landscape)
    const zone = $('fcZone');
    if (zone) {
      ui.zone = zone;
      const unfloat = () => { ui.pad.classList.remove('fc-float'); ui.pad.style.left = ui.pad.style.top = ui.pad.style.bottom = ''; };
      zone.addEventListener('pointerdown', (e) => {
        e.preventDefault(); if (jid !== null) return;
        const R = ui.pad.offsetWidth / 2 || 60;
        const x = Math.max(R + 4, Math.min(window.innerWidth - R - 4, e.clientX)), y = Math.max(R + 4, Math.min(window.innerHeight - R - 4, e.clientY));
        ui.pad.classList.add('fc-float'); ui.pad.style.left = (x - R) + 'px'; ui.pad.style.top = (y - R) + 'px'; ui.pad.style.bottom = 'auto';
        jid = e.pointerId; try { zone.setPointerCapture(jid); } catch (_) { /* ignore */ }
        setStick(e);
      });
      zone.addEventListener('pointermove', (e) => { if (e.pointerId === jid) setStick(e); });
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => zone.addEventListener(ev, (e) => { if (e.pointerId !== jid) return; jend(e); unfloat(); }));
    }
    const hold = (id, v) => {
      const b = $(id);
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); ST.alt = v; try { b.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ } });
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => b.addEventListener(ev, () => { if (ST.alt === v) ST.alt = 0; }));
      b.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    hold('fcUp', 1); hold('fcDn', -1);
  }
  function fillStations() {
    const L = ST.api.stations(), sel = ST.ui.sel;
    if (sel.options.length === L.length + 1 && sel.dataset.n === String(L.length) && sel.dataset.k === (L[0] && L[0].en)) return;
    sel.innerHTML = '<option value="-1">📍 Fly to…</option>' + L.map((s, i) => `<option value="${i}">${s.en}</option>`).join('');
    sel.dataset.n = String(L.length); sel.dataset.k = L[0] ? L[0].en : '';
    sel.value = '-1';
  }
  function refreshUi() {
    const ui = ST.ui; if (!ui) return;
    ui.root.classList.toggle('hidden', !ST.active);
    ui.root.classList.toggle('fc-flying', ST.mode === 'fly' || ST.mode === 'walk');
    $('fcOrbit').classList.toggle('on', ST.mode === 'orbit');
    $('fcFly').classList.toggle('on', ST.mode === 'fly');
    $('fcWalk').classList.toggle('on', ST.mode === 'walk');
    ui.root.classList.toggle('fc-walking', ST.mode === 'walk');
    // UPDATE-04: body classes drive the phone HUD layout (css/mobile-hud.css)
    const B = document.body;
    if (B) {
      B.classList.toggle('fcOn', !!ST.active);
      B.classList.toggle('fcMove', !!ST.active && (ST.mode === 'walk' || ST.mode === 'fly'));
      B.classList.toggle('fcWalk', !!ST.active && ST.mode === 'walk');
      B.classList.toggle('fcFly', !!ST.active && ST.mode === 'fly');
      B.classList.toggle('fcOrbit', !!ST.active && ST.mode === 'orbit');
      // the floating-joystick zone is for thumbs only; mouse users keep drag-to-look everywhere
      B.classList.toggle('fcTouch', !!((window.matchMedia && matchMedia('(pointer: coarse)').matches) || navigator.maxTouchPoints > 0));
    }
    if (ui.walkBtn) ui.walkBtn.innerHTML = ST.active && ST.mode === 'walk' ? '🚆<small>BOARD</small>' : '🚶<small>WALK</small>';
    $('fcTgt').textContent = ST.tgtLabel || 'Your train';
    $('fcSpd').textContent = ST.mode === 'walk' ? `${WSPEED_LBL[ST.wSpeedIdx]} ${ST.wSpeedIdx + 1}` : `${SPEED_LBL[ST.speedIdx]} ${ST.speedIdx + 1}`;
    if (ST.active) fillStations();
    const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    ui.hint.textContent = ST.mode === 'walk'
      ? (touch ? 'Left thumb: walk (touch anywhere bottom-left) · right thumb: drag to look · pinch: zoom · ▲ ▼: eye height · 🚆 BOARD: back in the cab' : 'W A S D / arrows: walk · Shift: run · drag: look · wheel: zoom · R / F: raise / lower view · + −: pace · 🚆 BOARD: back in the cab')
      : ST.mode === 'fly'
      ? (touch ? 'Left thumb: move (touch anywhere bottom-left) · right thumb: drag to look · ▲ ▼: height · pinch: forward / back' : 'W A S D / arrows: move · R / F: height · Shift: fast · + −: speed · drag: look · wheel: forward / back · E: leave')
      : (touch ? 'Drag: rotate · pinch: zoom · ◀ ▶: other trains' : 'Drag: rotate · wheel: zoom · ◀ ▶: other trains · ✈️ Fly to move freely · E: leave');
    ui.hint.classList.toggle('fc-fade', ST.hintT <= 0);
  }

  function setActive(on) {
    if (on === ST.active) return;
    if (!on) {
      ST.active = false; ST.keys = Object.create(null); ST.joy.x = ST.joy.y = 0; ST.alt = 0; ST.ptrs.clear();
      ST.focusS = null; ST.lastS = null; if (ST.api) ST.api.setFocus(null);
      refreshUi();
      if (ST.ui && ST.ui.walkBtn) ST.ui.walkBtn.innerHTML = '🚶<small>WALK</small>';
    }
    // turning ON happens in update() (enter) so the first frame has a valid pose
  }

  function attach(api) {
    ST.api = api; V3 = api.THREE.Vector3;
    tmpP = new V3(); tmpT = new V3(); tmpQ = new V3();
    loadPrefs();
    window.addEventListener('keydown', onKeyDown, true);   // capture: runs before the game's driving keys
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', () => { ST.keys = Object.create(null); ST.shift = false; });
    const go = () => { buildUi(); bindCanvas(); refreshUi(); };
    if (document.body) go(); else document.addEventListener('DOMContentLoaded', go);
  }

  let _sP = null, _sT = null;
  function state() {
    const p = ST.pos;
    let tgtPos = null, tgtDist = null;
    if (ST.api && p) {
      if (!_sP) { _sP = new V3(); _sT = new V3(); }
      if (ST.api.trainPose(ST.tgt, _sP, _sT)) { tgtPos = { x: +_sP.x.toFixed(2), y: +_sP.y.toFixed(2), z: +_sP.z.toFixed(2) }; tgtDist = +p.distanceTo(_sP).toFixed(2); }
    }
    return {
      active: ST.active, mode: ST.mode, enters: ST.enters, tgt: ST.tgt, tgtLabel: ST.tgtLabel,
      pos: p ? { x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2) } : null,
      yaw: +ST.yaw.toFixed(4), pitch: +ST.pitch.toFixed(4), orbit: Object.assign({}, ST.orbit),
      speedIdx: ST.speedIdx, speed: SPEEDS[ST.speedIdx], agl: +ST.agl.toFixed(2), routeD: Math.round(ST.routeD),
      focusS: ST.focusS === null ? null : Math.round(ST.focusS), clampG: ST.clampG, clampR: ST.clampR,
      feet: +ST.feet.toFixed(2), climb: +ST.climb.toFixed(2), fovW: +ST.fovW.toFixed(1), wSpeed: WSPEEDS[ST.wSpeedIdx], rayHits: ST.rayHits,
      stationJumps: ST.stationJumps, tgtPos, tgtDist, nTrains: trains().length, keys: Object.keys(ST.keys).filter(k => ST.keys[k]), joy: Object.assign({}, ST.joy), alt: ST.alt,
      limits: { MAX_AGL, MIN_AGL, MAX_ROUTE_D, FOCUS_FAR, SPEEDS: SPEEDS.slice() }
    };
  }
  // test hook: place the fly camera (x/y/z/yaw/pitch, any subset)
  function debugSet(o) {
    if (!ST.pos) return false;
    ['x', 'y', 'z'].forEach(k => { if (typeof o[k] === 'number') ST.pos[k] = o[k]; });
    if (typeof o.yaw === 'number') ST.yaw = o.yaw;
    if (typeof o.pitch === 'number') ST.pitch = o.pitch;
    if (ST.mode === 'walk' && typeof o.y === 'number') { ST.feet = ST.pos.y - EYE - ST.climb; ST.rayY = null; }
    ST.vel.set(0, 0, 0); ST.focusAcc = 9; return true;
  }

  window.BR3D_FREECAM = {
    attach, update, setActive, setMode, toggleWalk, invalidateGround: () => { _candAt = null; }, setTarget: (i) => setTarget(i), goStation, cycleSpeed, state, debugSet,
    get mode() { return ST.mode; }, get active() { return ST.active; },
    // the game may run its own relief / bore clamp only when the camera is anchored to your train
    anchoredToPlayer: () => ST.mode === 'orbit' && ST.tgt === 0,
    walkGround: (x, z, feet) => walkGround(x, z, feet)
  };
})();
