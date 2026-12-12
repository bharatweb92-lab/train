/*
 * Bharat Rail 3D — UPDATE-02 I09: per-family passenger interiors and locomotive cabs.
 * Original procedural geometry (no external models). Coordinates are VEHICLE-LOCAL, +z = vehicle front,
 * y measured like the rolling-stock bodies (body bottom 0.95, coach floor top 1.15).
 *
 *   createInteriors({ THREE, mergeGeos, data })
 *     .layoutFor(stockId)            -> layout key or null (luggage / pantry / wagons / locos have no passenger interior)
 *     .coach(stockId, { len, seed }) -> THREE.Group (merged by material, + instanced passengers, + spinning fans)
 *                                       group.userData.views = { window, seat, aisle, door } (local eye + look points)
 *     .cab(locoId, { len, cabEnd })  -> THREE.Group, userData: { views: { driver, assistant, back }, update(state, dt) }
 *     .cabGeom(def, len)             -> pure facts: cab front, floor, eye height, layout (used by tests)
 *     .stats
 * Interiors are built lazily by the game (first time the camera goes inside) and cached as templates per
 * (layout, family, len); only the passenger instancing differs per seed.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BR3D_INTERIORS = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const LAYOUT = {
    icf_sleeper: { kind: 'bay', tiers: 3, fans: true, bars: true, glass: false, curtains: false },
    icf_general: { kind: 'bay', tiers: 0, fans: true, bars: true, glass: false, curtains: false, racks: true },
    lhb_general: { kind: 'bay', tiers: 0, fans: true, bars: false, glass: true, curtains: false, racks: true },
    icf_ac3: { kind: 'bay', tiers: 3, fans: false, bars: false, glass: true, curtains: false, duct: true },
    lhb_ac3: { kind: 'bay', tiers: 3, fans: false, bars: false, glass: true, curtains: true, duct: true },
    icf_ac2: { kind: 'bay', tiers: 2, fans: false, bars: false, glass: true, curtains: true, duct: true },
    lhb_ac2: { kind: 'bay', tiers: 2, fans: false, bars: false, glass: true, curtains: true, duct: true },
    lhb_ac1: { kind: 'coupe', fans: false, bars: false, glass: true, duct: true },
    chair: { kind: 'chair', fans: false, bars: false, glass: true, duct: true },
    mu_chair: { kind: 'chair', fans: false, bars: false, glass: true, duct: true, mu: true },
    mu_general: { kind: 'metro', fans: false, bars: false, glass: true, duct: true, mu: true }
  };
  // palettes: [wall, seat, seat2/berth, trim, floor, ceiling, curtain, accent]
  const PAL = {
    icf: { wall: 0xc9c2ad, lower: 0x6f7f8e, seat: 0x2f5d9e, berth: 0x34639f, trim: 0x8a8f96, floor: 0x5b5246, ceil: 0xe6e1d2, curtain: 0x7a2e3a, accent: 0x2a5aa0, frame: 0x4b5563 },
    icf_ac: { wall: 0xd9cfb6, lower: 0x8b8370, seat: 0x3b5f8f, berth: 0x41658f, trim: 0x9aa0a6, floor: 0x4a4a52, ceil: 0xefeadf, curtain: 0x2f5d6a, accent: 0x355f8a, frame: 0x5a5f66 },
    lhb: { wall: 0xe4e6e8, lower: 0x9aa3ad, seat: 0x2b4f86, berth: 0x305a92, trim: 0xb8bec5, floor: 0x3f4650, ceil: 0xf4f6f7, curtain: 0x8c1d2c, accent: 0xb91c1c, frame: 0x6b7280 },
    lhb_gs: { wall: 0xe8e4d8, lower: 0xa79a7a, seat: 0x1f6fb2, berth: 0x1f6fb2, trim: 0xb7bcc2, floor: 0x495057, ceil: 0xf3f1ea, curtain: 0x1f6fb2, accent: 0xf2b705, frame: 0x6b7280 },
    chair_icf: { wall: 0xd6cdb4, lower: 0x8e8672, seat: 0x7a2633, berth: 0x7a2633, trim: 0x9aa0a6, floor: 0x50463c, ceil: 0xeeeadf, curtain: 0x7a2633, accent: 0x7a2633, frame: 0x55595f },
    chair_lhb: { wall: 0xe5e7ea, lower: 0xa1a8b0, seat: 0x324e7b, berth: 0x324e7b, trim: 0xbfc5cc, floor: 0x3d434b, ceil: 0xf5f6f7, curtain: 0x324e7b, accent: 0xd97706, frame: 0x6b7280 },
    vande: { wall: 0xeef0f2, lower: 0xb9c0c7, seat: 0x7d1f2f, berth: 0x7d1f2f, trim: 0xc9ced4, floor: 0x3a3f46, ceil: 0xf8f9fa, curtain: 0x7d1f2f, accent: 0x1d4ed8, frame: 0x7c838b },
    memu: { wall: 0xd7dbe0, lower: 0x9ca3ab, seat: 0x1e5aa8, berth: 0x1e5aa8, trim: 0xc8ccd2, floor: 0x4b5058, ceil: 0xeef0f2, curtain: 0x1e5aa8, accent: 0xf59e0b, frame: 0x9aa1a9 },
    heritage: { wall: 0x7a4b2a, lower: 0x5a361e, seat: 0x8a1c2b, berth: 0x8a1c2b, trim: 0xc9a227, floor: 0x3b2a1e, ceil: 0xe9dcc0, curtain: 0x6b1020, accent: 0xc9a227, frame: 0x4a2c17 }
  };
  const SKIN = [0x8d5524, 0xa86b3c, 0xc68642, 0x6f4422, 0xb07a4f, 0x5c3a1e, 0xd2a074];
  const HAIR = [0x111111, 0x1c1410, 0x2b1d14, 0x0b0b0b, 0x6b6b6b, 0x3a2a1e, 0x1a1a1a];
  const CLOTH = [0xe11d48, 0xf59e0b, 0x10b981, 0x3b82f6, 0x8b5cf6, 0xf8fafc, 0x334155, 0xea580c, 0x0ea5e9, 0x65a30d, 0xdb2777, 0x92400e, 0xfacc15, 0x475569];
  function rngFor(seed) { let a = (seed >>> 0) || 1; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  // pure: where the driver sits, per cab layout (mirrors the body formulas in rolling-stock.js)
  function cabGeom(def, len) {
    len = len || def.len;
    const L = def.cabLayout || (def.traction === 'steam' ? 'cab.steam' : 'cab.modern');
    if (L === 'cab.hood') {
      const wide = def.body === 'hoodwide';
      const cabZ1 = wide ? len / 2 - 1.6 : len / 2 - 3.6, cabZ0 = cabZ1 - 2.8;
      const noseTop = wide ? 2.98 : 3.3;
      // the driver must see OVER the short hood: seat raised, eye ≥ 0.25 m above the hood top
      return { layout: L, front: cabZ1 - 0.08, back: cabZ0 + 0.08, floor: wide ? 1.95 : 2.15, eyeY: noseTop + (wide ? 0.42 : 0.3), eyeZ: cabZ1 - 0.85, half: 1.3, winLo: noseTop - 0.08, winHi: 3.95, roof: 4.0, hoodTop: noseTop, driverX: -0.62 };
    }
    if (L === 'cab.steam') {
      const zb0 = -1.2, c0 = zb0 - 2.4, c1 = zb0;
      return { layout: L, front: c1 - 0.05, back: c0 + 0.2, floor: 1.72, eyeY: 3.2, eyeZ: c1 - 0.7, half: 1.3, winLo: 2.9, winHi: 3.45, roof: 3.74, driverX: -1.14 };   // crews look past the boiler from the cab side
    }
    if (L === 'cab.mu') {
      const aero = def.nose === 'aero', noseLen = aero ? 2.6 : 0;
      const front = aero ? len / 2 - 0.06 - noseLen + 0.55 : len / 2 - 0.12;
      return { layout: L, aero, front, back: front - 2.6, floor: 1.2, eyeY: 2.72, eyeZ: front - 0.95, half: 1.33, winLo: 2.25, winHi: 3.55, roof: 3.75, driverX: aero ? -0.32 : -0.45 };
    }
    if (L === 'cab.aero') {
      const front = len / 2 - 1.75;
      return { layout: L, front, back: front - 2.3, floor: 1.62, eyeY: 2.98, eyeZ: front - 0.9, half: 1.3, winLo: 2.55, winHi: 3.55, roof: 3.75, driverX: -0.62 };
    }
    // classic boxcab / modern: windscreen from y 2.55 up, raked back
    const front = len / 2 - 0.62;
    return { layout: L, front, back: front - 2.35, floor: 1.72, eyeY: 3.05, eyeZ: front - 0.95, half: 1.3, winLo: 2.55, winHi: 3.72, roof: 3.85, driverX: -0.62, rake: L === 'cab.modern' ? 0.28 : 0.16 };
  }

  function createInteriors(ctx) {
    const THREE = ctx.THREE, D = ctx.data || {};
    const byId = new Map();
    [].concat(D.locos || [], D.units || [], D.coaches || [], D.wagons || []).forEach(x => byId.set(x.id, x));
    const stats = { coachTemplates: 0, cabTemplates: 0, coachBuilds: 0, cabBuilds: 0 };
    const tpl = new Map();
    const U = { box: new THREE.BoxGeometry(1, 1, 1), cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10), sph: new THREE.SphereGeometry(0.5, 10, 8) };
    const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
    const mtx = (x, y, z, sx, sy, sz, rx, ry, rz) => { _e.set(rx || 0, ry || 0, rz || 0); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(sx, sy, sz); return new THREE.Matrix4().compose(_p, _q, _s); };
    function Bag() { this.p = new Map(); }
    Bag.prototype.add = function (k, g, m) { let a = this.p.get(k); if (!a) this.p.set(k, a = []); a.push({ geo: g, m }); };
    Bag.prototype.box = function (k, w, h, d, x, y, z, rx, ry, rz) { if (w > 0 && h > 0 && d > 0) this.add(k, U.box, mtx(x, y, z, w, h, d, rx, ry, rz)); };
    Bag.prototype.cyl = function (k, r, l, x, y, z, axis) { this.add(k, U.cyl, mtx(x, y, z, r * 2, l, r * 2, axis === 'z' ? Math.PI / 2 : 0, 0, axis === 'x' ? Math.PI / 2 : 0)); };
    Bag.prototype.sph = function (k, r, x, y, z) { this.add(k, U.sph, mtx(x, y, z, r * 2, r * 2, r * 2)); };
    const matCache = new Map();
    // interior materials are self-lit (cabin lighting) so walls / ceilings never pick up the outdoor ground colour
    function lam(hex, glow) { const k = 'l' + hex + '|' + glow; let m = matCache.get(k); if (!m) { const c = new THREE.Color(hex); m = new THREE.MeshLambertMaterial({ color: c, emissive: c.clone().multiplyScalar(glow == null ? 0.38 : glow) }); matCache.set(k, m); } return m; }
    function basic(hex, opts) { const k = 'b' + hex + JSON.stringify(opts || {}); let m = matCache.get(k); if (!m) { m = new THREE.MeshBasicMaterial(Object.assign({ color: hex }, opts || {})); matCache.set(k, m); } return m; }
    function finish(bag, mats, extra) {
      const parts = [];
      bag.p.forEach((list, k) => { const geo = ctx.mergeGeos(list); geo.computeBoundingSphere(); const mat = mats[k]; if (!mat) throw new Error('interiors: no material ' + k); parts.push({ geo, mat, key: k }); });
      return Object.assign({ parts }, extra || {});
    }
    function instantiate(T) {
      const g = new THREE.Group();
      T.parts.forEach(P => { const m = new THREE.Mesh(P.geo, P.mat); m.matrixAutoUpdate = false; m.updateMatrix(); if (P.mat.transparent) m.renderOrder = 2; g.add(m); });
      return g;
    }

    // ------------------------------------------------------------------ coach interiors
    function layoutFor(id) {
      const d = byId.get(id); if (!d) return null;
      if (d.kind === 'unit') return d.role === 'chair' ? 'mu_chair' : 'mu_general';
      if (d.kind !== 'coach' || !d.interior) return null;
      return LAYOUT[d.interior] ? d.interior : null;
    }
    function paletteFor(d, key) {
      if (d.id === 'heritage') return PAL.heritage;
      if (d.kind === 'unit') return d.id === 'vande' ? PAL.vande : PAL.memu;
      if (key === 'chair') return d.family === 'lhb' ? PAL.chair_lhb : PAL.chair_icf;
      if (key === 'lhb_general') return PAL.lhb_gs;
      if (d.family === 'lhb') return PAL.lhb;
      return LAYOUT[key].glass ? PAL.icf_ac : PAL.icf;
    }
    function coachTemplate(id, len) {
      const d = byId.get(id), key = layoutFor(id);
      const tk = 'c|' + id + '|' + len;
      let T = tpl.get(tk); if (T) return T;
      const Lo = LAYOUT[key], P = paletteFor(d, key), lhb = d.family === 'lhb' || d.kind === 'unit';
      const b = new Bag();
      const F = 1.15, C = lhb ? 3.6 : 3.48, W = 1.36, zE = len / 2 - 1.25;
      const lo = lhb ? 1.92 : 1.98, hi = lhb ? 2.86 : 2.78;
      const seats = [], fans = [], views = {};
      // shell: floor, ceiling + coves, end walls with door openings, side walls with REAL window openings
      b.box('floor', 2 * W, 0.05, 2 * zE + 0.1, 0, F - 0.025, 0);
      b.box('aisle', 0.62, 0.012, 2 * zE, Lo.kind === 'chair' || Lo.kind === 'metro' ? 0.22 : 0.45, F + 0.006, 0);
      b.box('ceil', 2 * W - 0.5, 0.04, 2 * zE + 0.1, 0, C, 0);
      [-1, 1].forEach(sd => b.box('ceil', 0.42, 0.04, 2 * zE + 0.1, sd * (W - 0.17), C - 0.12, 0, 0, 0, -sd * 0.55));
      const pitch = Lo.kind === 'chair' ? 1.95 : Lo.kind === 'metro' ? 2.3 : Lo.kind === 'coupe' ? 2.2 : 0;
      let winZ = [];
      let bays = [];
      if (Lo.kind === 'bay' || Lo.kind === 'coupe') {
        const n = Math.max(3, Math.floor(2 * zE / (Lo.kind === 'coupe' ? 2.2 : 1.95)));
        const P0 = 2 * zE / n;
        for (let i = 0; i < n; i++) bays.push(-zE + P0 * (i + 0.5));
        winZ = bays.slice();
        b._bayP = P0;
      } else {
        const n = Math.max(3, Math.floor(2 * zE / pitch));
        const P0 = 2 * zE / n;
        for (let i = 0; i < n; i++) winZ.push(-zE + P0 * (i + 0.5));
      }
      const ww = Lo.kind === 'chair' ? 1.25 : Lo.kind === 'metro' ? 1.45 : Lo.kind === 'coupe' ? 1.1 : 1.3;
      [-1, 1].forEach(sd => {
        const x = sd * (W + 0.03);
        b.box('lower', 0.06, lo - F, 2 * zE, x, (F + lo) / 2, 0);
        b.box('wall', 0.06, C - 0.2 - hi, 2 * zE, x, (hi + C - 0.2) / 2, 0);
        let z0 = -zE;
        winZ.forEach(z => { const a = z - ww / 2; b.box('wall', 0.06, hi - lo, a - z0, x, (lo + hi) / 2, (z0 + a) / 2); z0 = z + ww / 2; });
        b.box('wall', 0.06, hi - lo, zE - z0, x, (lo + hi) / 2, (z0 + zE) / 2);
        winZ.forEach(z => {
          b.box('trim', 0.16, 0.035, ww + 0.06, sd * (W - 0.05), lo, z);          // sill
          b.box('trim', 0.05, 0.03, ww + 0.06, sd * (W - 0.0), hi, z);           // head
          if (Lo.bars) for (let k = 1; k < 6; k++) b.box('bars', 0.013, hi - lo, 0.013, sd * (W - 0.02), (lo + hi) / 2, z - ww / 2 + k * ww / 6);
          if (Lo.glass) b.box('glass', 0.012, hi - lo, ww, sd * (W + 0.05), (lo + hi) / 2, z);
          if (Lo.bars) { b.box('shutter', 0.04, 0.16, ww, sd * (W + 0.02), hi - 0.06, z); }
        });
      });
      [-1, 1].forEach(e => {
        const z = e * (zE + 0.03), dx = Lo.kind === 'bay' || Lo.kind === 'coupe' ? 0.45 : 0.22, dw = 0.82;
        b.box('wall', W + dx - dw / 2, C - F, 0.06, (-W + dx - dw / 2) / 2, (F + C) / 2, z);
        b.box('wall', W - dx - dw / 2, C - F, 0.06, (W + dx + dw / 2) / 2, (F + C) / 2, z);
        b.box('wall', dw, C - F - 2.05, 0.06, dx, (F + 2.05 + C) / 2, z);
        b.box('door', dw - 0.04, 2.0, 0.04, dx, F + 1.0, z + e * 0.02);
        b.box('doorwin', 0.42, 0.55, 0.05, dx, F + 1.45, z + e * 0.015);
        if (Lo.mu || lhb) b.box('screen', 0.9, 0.18, 0.05, dx, F + 2.25, z - e * 0.04);
      });
      const seatBox = (x, z, face, w, kSeat) => {   // bench / seat with backrest; face = +1 (towards +z) or -1
        b.box(kSeat || 'seat', w, 0.12, 0.5, x, F + 0.44, z);
        b.box(kSeat || 'seat', w, 0.62, 0.09, x, F + 0.82, z - face * 0.27, -face * 0.1);
        b.box('frame', w * 0.9, 0.38, 0.06, x, F + 0.2, z - face * 0.1);
      };
      if (Lo.kind === 'bay') {
        const P0 = b._bayP, tiers = Lo.tiers;
        bays.forEach((zc, i) => {
          // bay partition walls (berth side, x -W..0.12) between bays
          if (i > 0) b.box('wall', W + 0.12, (tiers ? C - 0.28 : 2.2) - F, 0.05, (-W + 0.12) / 2, (F + (tiers ? C - 0.28 : 2.2)) / 2, zc - P0 / 2);
          // facing benches (lower berths) — 3 passengers each
          [-1, 1].forEach(e => {
            const z = zc + e * (P0 / 2 - 0.34);
            seatBox(-0.62, z, -e, 1.42);
            [-1.08, -0.62, -0.16].forEach(x => seats.push({ x, z, face: -e, h: F + 0.5 }));
            if (tiers >= 2) { b.box('berth', 1.42, 0.07, 0.62, -0.62, tiers === 3 ? F + 1.98 : F + 1.72, z); b.box('frame', 0.03, 0.03, 0.62, -0.02, tiers === 3 ? F + 2.0 : F + 1.74, z); }
            if (tiers === 3) b.box('berth', 1.42, 0.05, 0.58, -0.62, F + 1.2, zc + e * (P0 / 2 - 0.06), Math.PI / 2 * 0.98);   // middle berth folded up as the backrest
            if (Lo.racks) b.box('rack', 1.3, 0.04, 0.5, -0.66, F + 1.88, z);
          });
          // side berths along the aisle (side lower = 2 facing seats, side upper berth)
          [-1, 1].forEach(e => { const z = zc + e * 0.42; b.box('seat', 0.56, 0.12, 0.5, 1.06, F + 0.44, z); b.box('seat', 0.56, 0.5, 0.08, 1.06, F + 0.77, zc + e * 0.8); seats.push({ x: 1.06, z, face: -e, h: F + 0.5 }); });
          if (tiers >= 2) b.box('berth', 0.6, 0.07, 1.72, 1.06, tiers === 3 ? F + 1.98 : F + 1.72, zc);
          if (Lo.racks) b.box('rack', 0.5, 0.04, 1.6, 1.08, F + 1.9, zc);
          // ladders, reading lamps, curtains
          if (tiers) { b.box('frame', 0.03, 1.9, 0.03, 0.1, F + 0.95, zc - P0 / 2 + 0.06); for (let k = 1; k < 4; k++) b.box('frame', 0.03, 0.03, 0.22, 0.1, F + k * 0.5, zc - P0 / 2 + 0.17); }
          if (Lo.curtains) { b.box('curtain', 0.04, 1.75, 0.55, 0.16, F + 1.05, zc - P0 / 2 + 0.32); b.box('curtain', 0.04, 1.75, 0.5, 0.74, F + 1.05, zc + 0.6); b.box('trim', 0.03, 0.03, P0 - 0.1, 0.16, F + 1.95, zc); }
          if (Lo.fans) [-1, 1].forEach(e => fans.push({ x: -0.62, y: C - 0.22, z: zc + e * 0.45 }));
          b.box('light', 0.12, 0.04, 1.1, -0.62, C - 0.03, zc);
          if (!Lo.fans) b.box('light', 0.1, 0.035, 1.0, 0.95, C - 0.08, zc);
        });
        const z0 = bays[1] - (P0 / 2 - 0.34);
        views.window = { p: [-0.66, F + 1.12, z0], l: [-9.4, F + 0.75, z0 + 7.5] };
        views.seat = { p: [-0.18, F + 1.12, z0], l: [-0.95, F + 0.95, z0 + 4] };
        views.aisle = { p: [0.45, F + 1.58, -zE + 0.7], l: [0.42, F + 1.35, zE] };
        views.door = { p: [0.45, F + 1.6, zE - 0.5], l: [0.3, F + 1.25, -zE] };
      } else if (Lo.kind === 'coupe') {
        // AC First / saloon: corridor on the +x side, closed coupés with sliding doors on the -x side
        const P0 = b._bayP;
        bays.forEach((zc, i) => {
          b.box('wall', W + 0.42, C - F - 0.05, 0.05, (-W + 0.42) / 2, (F + C) / 2, zc - P0 / 2);
          // corridor partition with a door opening and a door window
          b.box('wall', 0.05, C - F - 0.05, P0 * 0.42, 0.42, (F + C) / 2, zc - P0 * 0.29);
          b.box('wall', 0.05, C - F - 0.05, P0 * 0.08, 0.42, (F + C) / 2, zc + P0 * 0.46);
          b.box('door', 0.04, 2.0, 0.66, 0.44, F + 1.0, zc + P0 * 0.12);
          b.box('doorwin', 0.05, 0.6, 0.3, 0.44, F + 1.4, zc + P0 * 0.12);
          b.box('wall', 0.05, C - F - 2.05, P0 * 0.5, 0.42, (F + 2.05 + C) / 2, zc + P0 * 0.17);
          [-1, 1].forEach(e => {
            const z = zc + e * (P0 / 2 - 0.42);
            b.box('seat', 1.55, 0.18, 0.62, -0.58, F + 0.44, z); b.box('seat', 1.55, 0.6, 0.12, -0.58, F + 0.85, zc + e * (P0 / 2 - 0.09));
            b.box('frame', 1.5, 0.35, 0.06, -0.58, F + 0.18, z);
            [-0.95, -0.25].forEach(x => seats.push({ x, z, face: -e, h: F + 0.56 }));
            b.box('berth', 1.5, 0.08, 0.62, -0.58, F + 1.78, z);
          });
          b.box('table', 0.5, 0.04, 0.6, -1.08, F + 0.75, zc);
          b.box('light', 0.5, 0.04, 0.5, -0.5, C - 0.03, zc);
          b.box('light', 0.08, 0.03, 0.8, 0.95, C - 0.06, zc);
        });
        const z0 = bays[1] - (P0 / 2 - 0.42);
        views.window = { p: [-0.6, F + 1.15, z0], l: [-9.5, F + 0.8, z0 + 7] };
        views.seat = { p: [-0.25, F + 1.15, z0], l: [-0.9, F + 0.95, z0 + 3.5] };
        views.aisle = { p: [0.9, F + 1.6, -zE + 0.6], l: [0.9, F + 1.4, zE] };
        views.door = { p: [0.9, F + 1.6, zE - 0.5], l: [0.9, F + 1.3, -zE] };
      } else if (Lo.kind === 'chair') {
        // 3 + 2 forward-facing reclining seats, overhead racks, LED strips, passenger information screens
        const xs = [-1.13, -0.68, -0.23, 0.68, 1.13];
        const n = Math.floor((2 * zE - 0.7) / 0.98);
        for (let i = 0; i < n; i++) {
          const z = -zE + 0.6 + i * 0.98;
          xs.forEach(x => {
            b.box('seat', 0.42, 0.11, 0.46, x, F + 0.44, z);
            b.box('seat', 0.42, 0.66, 0.08, x, F + 0.86, z - 0.24, -0.13);
            b.box('cover', 0.3, 0.16, 0.085, x, F + 1.12, z - 0.29, -0.13);
            b.box('frame', 0.06, 0.4, 0.4, x, F + 0.2, z);
            seats.push({ x, z, face: 1, h: F + 0.5 });
          });
          [-1.36 + 0.04, -0.455, 0.455, 1.36 - 0.04].forEach(x => b.box('frame', 0.05, 0.05, 0.4, x, F + 0.62, z));   // armrests
        }
        [-1, 1].forEach(sd => { b.box('rack', 0.46, 0.04, 2 * zE - 0.8, sd * (W - 0.27), hi + 0.3, 0); b.box('frame', 0.03, 0.12, 2 * zE - 0.8, sd * (W - 0.5), hi + 0.25, 0); b.box('light', 0.08, 0.03, 2 * zE - 0.6, sd * 0.42, C - 0.04, 0); });
        const z0 = -zE + 0.6 + 4 * 0.98;
        views.window = { p: [-0.68, F + 1.13, z0], l: [-9.6, F + 0.8, z0 + 7] };
        views.seat = { p: [-0.23, F + 1.16, z0], l: [-0.1, F + 1.0, zE + 2] };
        views.aisle = { p: [0.22, F + 1.6, -zE + 0.55], l: [0.22, F + 1.3, zE] };
        views.door = { p: [0.22, F + 1.6, zE - 0.45], l: [0.22, F + 1.3, -zE] };
      } else {
        // metro / MEMU: longitudinal benches under the windows, poles, grab handles
        [-1, 1].forEach(sd => {
          let z = -zE + 0.4;
          while (z < zE - 0.9) {
            const L = Math.min(2.2, zE - 0.4 - z);
            b.box('seat', 0.46, 0.1, L, sd * (W - 0.26), F + 0.44, z + L / 2);
            b.box('seat', 0.08, 0.5, L, sd * (W - 0.05), F + 0.78, z + L / 2);
            b.box('frame', 0.4, 0.34, L, sd * (W - 0.28), F + 0.2, z + L / 2);
            for (let q = 0.3; q < L - 0.1; q += 0.5) seats.push({ x: sd * (W - 0.3), z: z + q, face: 0, side: -sd, h: F + 0.5 });
            z += L + 0.6;
          }
          b.cyl('steel', 0.02, 2 * zE - 0.4, sd * 0.55, C - 0.32, 0, 'z');
          for (let q = -zE + 0.5; q < zE - 0.3; q += 0.45) { b.box('strap', 0.02, 0.2, 0.02, sd * 0.55, C - 0.44, q); b.box('strap', 0.1, 0.02, 0.1, sd * 0.55, C - 0.55, q); }
        });
        for (let q = -zE + 1.6; q < zE - 1; q += 2.3) b.cyl('steel', 0.022, C - F, 0, (F + C) / 2, q, 'y');
        b.box('light', 0.12, 0.03, 2 * zE - 0.5, 0, C - 0.03, 0);
        views.window = { p: [0.35, F + 1.12, 0.6], l: [-9.6, F + 0.8, 4.0] };
        views.seat = { p: [-1.05, F + 1.12, -1.4], l: [1.4, F + 1.1, -0.6] };
        views.aisle = { p: [0.0, F + 1.62, -zE + 0.55], l: [0.0, F + 1.35, zE] };
        views.door = { p: [0.0, F + 1.62, zE - 0.45], l: [0.0, F + 1.35, -zE] };
      }
      if (Lo.duct) b.box('duct', 0.6, 0.06, 2 * zE - 0.4, 0.45 * (Lo.kind === 'chair' || Lo.kind === 'metro' ? 0 : 1), C - 0.05, 0);
      const mats = {
        floor: lam(P.floor, 0.3), aisle: lam(0x2b2f36, 0.3), ceil: lam(P.ceil, 0.62), wall: lam(P.wall, 0.45), lower: lam(P.lower, 0.4), trim: lam(P.trim, 0.4),
        seat: lam(P.seat, 0.32), berth: lam(P.berth, 0.32), frame: lam(P.frame, 0.35), rack: lam(0xa7adb4, 0.4), bars: lam(0x4b5158, 0.2), shutter: lam(0x5f666e, 0.35),
        curtain: lam(P.curtain, 0.35), door: lam(P.lower, 0.35), doorwin: basic(0x9fb8c8), screen: basic(0x0b1b2e), duct: lam(P.ceil, 0.55), cover: lam(0xf1f1ee, 0.45),
        table: lam(0x7c5a3c, 0.35), steel: lam(0xc0c6cc, 0.45), strap: lam(0xe5e7eb, 0.45),
        light: basic(0xfff8e6), glass: basic(0x9ec9df, { transparent: true, opacity: 0.12, depthWrite: false })
      };
      T = finish(b, mats, { seats, fans, views, layout: key, zE, F, C });
      tpl.set(tk, T); stats.coachTemplates++;
      return T;
    }
    // passengers: two instanced meshes (body + head), deterministic per seed
    let _pBody = null, _pHead = null, _pHair = null, _pMat = null, _fanGeo = null;
    function personGeos() {
      if (_pBody) return;
      const L = [];
      L.push({ geo: U.box, m: mtx(0, 0.36, -0.05, 0.4, 0.56, 0.24) });     // torso
      L.push({ geo: U.box, m: mtx(0, 0.06, 0.16, 0.38, 0.14, 0.46) });     // thighs
      L.push({ geo: U.box, m: mtx(0, -0.2, 0.37, 0.34, 0.44, 0.13) });     // lower legs
      L.push({ geo: U.box, m: mtx(-0.24, 0.34, 0.02, 0.09, 0.44, 0.12) }); L.push({ geo: U.box, m: mtx(0.24, 0.34, 0.02, 0.09, 0.44, 0.12) });   // arms
      _pBody = ctx.mergeGeos(L); _pBody.computeBoundingSphere();
      _pHead = ctx.mergeGeos([{ geo: U.sph, m: mtx(0, 0.74, -0.03, 0.2, 0.25, 0.22) }, { geo: U.box, m: mtx(0, 0.58, -0.04, 0.09, 0.08, 0.09) }]); _pHead.computeBoundingSphere();
      _pHair = ctx.mergeGeos([{ geo: U.sph, m: mtx(0, 0.81, -0.06, 0.215, 0.15, 0.225) }, { geo: U.sph, m: mtx(0, 0.75, -0.11, 0.2, 0.2, 0.12) }]); _pHair.computeBoundingSphere();
      _pMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x2a2a2a });
      _fanGeo = ctx.mergeGeos([{ geo: U.box, m: mtx(0, 0, 0, 1.0, 0.012, 0.1) }, { geo: U.box, m: mtx(0, 0, 0, 0.1, 0.012, 1.0, 0, Math.PI / 3, 0) }, { geo: U.box, m: mtx(0, 0, 0, 0.1, 0.012, 1.0, 0, -Math.PI / 3, 0) }, { geo: U.cyl, m: mtx(0, 0.06, 0, 0.16, 0.14, 0.16) }]);
    }
    const _o = new THREE.Object3D(), _c = new THREE.Color();
    function coach(id, opts) {
      opts = opts || {};
      const d = byId.get(id); if (!d || !layoutFor(id)) return null;
      const len = opts.len || d.len;
      const T = coachTemplate(id, len);
      const g = instantiate(T);
      personGeos();
      const rnd = rngFor(opts.seed || 1);
      const occ = opts.occupancy != null ? opts.occupancy : 0.62;
      const eyes = []; Object.keys(T.views).forEach(k => { const v = T.views[k]; eyes.push([v.p[0], v.p[2]], [-v.p[0], v.p[2]]); });
      // UPDATE-03 I14: instances are built ONCE for every seat a passenger may use (seeded order, camera-eye seats
      // excluded); the visible crowd is the first round(occupancy × eligible) instances — a pooled count change, so the
      // live passenger load can move the crowd without creating or disposing meshes.
      const elig = T.seats.filter(st => !eyes.some(e => Math.abs(e[0] - st.x) < 0.36 && Math.abs(e[1] - st.z) < 0.5));
      for (let i = elig.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = elig[i]; elig[i] = elig[j]; elig[j] = t; }
      const occCount = (f) => Math.max(0, Math.min(elig.length, Math.round(elig.length * Math.max(0, Math.min(1, f)))));
      if (elig.length) {
        const body = new THREE.InstancedMesh(_pBody, _pMat, elig.length), head = new THREE.InstancedMesh(_pHead, _pMat, elig.length), hair = new THREE.InstancedMesh(_pHair, _pMat, elig.length);
        elig.forEach((s, i) => {
          const ry = s.face === 0 ? (s.side > 0 ? Math.PI / 2 : -Math.PI / 2) : (s.face > 0 ? 0 : Math.PI);
          const sc = 0.9 + rnd() * 0.16;
          _o.position.set(s.x + (rnd() - 0.5) * 0.06, s.h, s.z); _o.rotation.set(0, ry + (rnd() - 0.5) * 0.3, 0); _o.scale.set(sc, sc, sc); _o.updateMatrix();
          body.setMatrixAt(i, _o.matrix); head.setMatrixAt(i, _o.matrix); hair.setMatrixAt(i, _o.matrix);
          hair.setColorAt(i, _c.setHex(HAIR[Math.floor(rnd() * HAIR.length)]));
          body.setColorAt(i, _c.setHex(CLOTH[Math.floor(rnd() * CLOTH.length)])); head.setColorAt(i, _c.setHex(SKIN[Math.floor(rnd() * SKIN.length)]));
        });
        body.instanceMatrix.needsUpdate = head.instanceMatrix.needsUpdate = hair.instanceMatrix.needsUpdate = true;
        body.frustumCulled = head.frustumCulled = hair.frustumCulled = false;
        g.add(body, head, hair); g.userData.crowd = [body, head, hair];
      }
      g.userData.crowdPool = elig.length;
      g.userData.setOccupancy = (f) => {
        const n = occCount(f);
        (g.userData.crowd || []).forEach(m => { m.count = n; m.visible = n > 0; });
        g.userData.passengers = n; g.userData.occupancy = f;
        return n;
      };
      g.userData.setOccupancy(occ);
      if (T.fans.length) {
        const fm = new THREE.InstancedMesh(_fanGeo, lam(0x3a3f45, 0.25), T.fans.length);
        T.fans.forEach((f, i) => { _o.position.set(f.x, f.y, f.z); _o.rotation.set(0, 0, 0); _o.scale.set(1, 1, 1); _o.updateMatrix(); fm.setMatrixAt(i, _o.matrix); });
        fm.frustumCulled = false; g.add(fm); g.userData.fanMesh = fm; g.userData.fanPos = T.fans; g.userData.fanRot = 0;
      }
      g.userData.views = T.views; g.userData.layout = T.layout; g.userData.seats = T.seats.length; g.userData.interior = true;
      g.userData.update = (dt) => {
        const fm = g.userData.fanMesh; if (!fm) return;
        g.userData.fanRot += dt * 11 * (g.userData.fanSpeed != null ? g.userData.fanSpeed : 1);   // UPDATE-03 I13: coach fan control
        g.userData.fanPos.forEach((f, i) => { _o.position.set(f.x, f.y, f.z); _o.rotation.set(0, g.userData.fanRot + i, 0); _o.scale.set(1, 1, 1); _o.updateMatrix(); fm.setMatrixAt(i, _o.matrix); });
        fm.instanceMatrix.needsUpdate = true;
      };
      stats.coachBuilds++;
      return g;
    }

    // ------------------------------------------------------------------ locomotive cabs
    function dialTex(label, max, step) {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const x = c.getContext('2d');
      x.fillStyle = '#0d1117'; x.beginPath(); x.arc(64, 64, 62, 0, 7); x.fill();
      x.strokeStyle = '#d1d5db'; x.lineWidth = 3; x.beginPath(); x.arc(64, 64, 58, 0, 7); x.stroke();
      x.fillStyle = '#e5e7eb'; x.font = 'bold 13px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      for (let v = 0; v <= max; v += step) {
        const a = Math.PI * 0.75 + (v / max) * Math.PI * 1.5;
        x.beginPath(); x.moveTo(64 + Math.cos(a) * 50, 64 + Math.sin(a) * 50); x.lineTo(64 + Math.cos(a) * 57, 64 + Math.sin(a) * 57); x.stroke();
        x.fillText(String(v), 64 + Math.cos(a) * 38, 64 + Math.sin(a) * 38);
      }
      x.font = '10px sans-serif'; x.fillStyle = '#9ca3af'; x.fillText(label, 64, 94);
      const t = new THREE.CanvasTexture(c); t.anisotropy = 2; return t;
    }
    function cabTemplate(id, len) {
      const def = byId.get(id), G = cabGeom(def, len), tk = 'k|' + id + '|' + len;
      let T = tpl.get(tk); if (T) return T;
      const b = new Bag(), L = G.layout;
      const fz = G.front, bz = G.back, fl = G.floor, W = G.half, roof = G.roof;
      const steam = L === 'cab.steam', hood = L === 'cab.hood', mu = L === 'cab.mu';
      const deskTop = steam ? 0 : Math.min(G.winLo - 0.04, G.eyeY - 0.42);
      const views = {};
      // floor, rear wall with door, side walls with a sliding side window, roof panel
      b.box('floor', 2 * W, 0.05, fz - bz, 0, fl - 0.025, (fz + bz) / 2);
      b.box('roofIn', 2 * W, 0.05, fz - bz, 0, roof, (fz + bz) / 2);
      b.box('wallIn', 2 * W, roof - fl, 0.05, 0, (fl + roof) / 2, bz);
      if (!steam) b.box('door', 0.7, Math.min(1.95, roof - fl - 0.1), 0.04, 0.55, fl + 0.98, bz + 0.03);
      [-1, 1].forEach(sd => {
        const x = sd * (W + 0.02), mid = (fz + bz) / 2, swLo = steam ? 2.85 : G.winLo + 0.05, swHi = steam ? 3.5 : Math.min(G.winHi, roof - 0.15);
        b.box('wallIn', 0.05, swLo - fl, fz - bz, x, (fl + swLo) / 2, mid);
        b.box('wallIn', 0.05, roof - swHi, fz - bz, x, (swHi + roof) / 2, mid);
        b.box('wallIn', 0.05, swHi - swLo, (fz - bz) * 0.28, x, (swLo + swHi) / 2, bz + (fz - bz) * 0.14);
        b.box('wallIn', 0.05, swHi - swLo, (fz - bz) * 0.16, x, (swLo + swHi) / 2, fz - (fz - bz) * 0.08);
        b.box('pillar', 0.08, swHi - swLo, 0.06, x - sd * 0.03, (swLo + swHi) / 2, mid + (fz - bz) * 0.1);
      });
      if (steam) {
        // footplate: boiler backhead with firebox door (glows), gauge glasses, regulator, reverser wheel; spectacle windows
        b.box('backhead', 1.6, 1.6, 0.1, 0, 2.55, fz - 0.02);
        b.box('fireDoor', 0.55, 0.42, 0.06, 0, 2.05, fz - 0.08);
        [-0.35, 0.35].forEach(x => { b.box('glassTube', 0.05, 0.4, 0.05, x, 2.95, fz - 0.1); });
        [-0.55, -0.15, 0.25].forEach((x, i) => b.cyl('brass', 0.09, 0.05, x, 3.25 - (i % 2) * 0.08, fz - 0.1, 'z'));
        b.box('brass', 0.7, 0.05, 0.05, 0.1, 3.05, fz - 0.15, 0, 0, -0.5);    // regulator handle
        b.cyl('dark', 0.22, 0.04, -0.9, 2.45, fz - 0.45, 'x');                 // reverser wheel
        b.box('wallIn', 2 * W, 2.9 - fl, 0.05, 0, (fl + 2.9) / 2, fz + 0.02);   // front plate below spectacle glasses
        b.box('wallIn', 2 * W, roof - 3.45, 0.05, 0, (3.45 + roof) / 2, fz + 0.02);
        [-1, 1].forEach(sd => b.box('wallIn', 0.36, 0.55, 0.05, sd * 0.45, 3.17, fz + 0.02));   // spectacle glasses either side of the boiler (opening x 0.63..1.3)
        b.box('coal', 2.2, 0.5, 0.6, 0, fl + 0.25, bz + 0.3);
        b.box('seatC', 0.4, 0.08, 0.4, -0.92, fl + 0.85, G.eyeZ - 0.05); b.box('seatC', 0.4, 0.08, 0.4, 0.92, fl + 0.85, G.eyeZ - 0.05);
      } else {
        // windscreen frame: sill, header, corner + centre pillars (aligned with the body's raked windscreen)
        const rake = G.rake || (mu ? 0.35 : 0.2);
        const wl = G.winLo, wh = Math.min(G.winHi, roof - 0.06), back = (wh - wl) * rake;
        b.box('frameDark', 2 * W, 0.08, 0.12, 0, wl, fz);
        b.box('frameDark', 2 * W, 0.1, 0.1, 0, wh, fz - back);
        if (wl - fl > 0.1) b.box('wallIn', 2 * W, wl - fl, 0.05, 0, (fl + wl) / 2, fz + 0.03);
        const pil = (x, w) => b.box('frameDark', w, Math.hypot(wh - wl, back), 0.07, x, (wl + wh) / 2, fz - back / 2, Math.atan2(back, wh - wl));
        pil(-W + 0.06, 0.14); pil(W - 0.06, 0.14);
        if (!mu) pil(0, 0.08);   // twin windscreen split on loco cabs; MU cabs have one wide screen
        if (mu) [-1, 1].forEach(sd => b.box('frameDark', W - 0.92, wh - wl + 0.1, 0.06, sd * (0.92 + (W - 0.92) / 2), (wl + wh) / 2, fz - back * 0.5));   // A-pillar cowls
        if (hood) { b.box('frameDark', 0.08, wh - wl, 0.06, -0.62, (wl + wh) / 2, fz); b.box('frameDark', 0.08, wh - wl, 0.06, 0.62, (wl + wh) / 2, fz); }
        // control desk: sloped desk top + front console under the windscreen
        const dz = fz - 0.25;
        b.box('desk', 2 * W - 0.1, deskTop - fl, 0.55, 0, (fl + deskTop) / 2, dz);
        b.box('deskTop', mu ? 2 * W - 0.25 : 1.15, 0.05, 0.62, mu ? 0 : G.driverX, deskTop + 0.08, dz - 0.32, -0.32);
        if (!mu) b.box('deskTop', 1.0, 0.05, 0.5, -G.driverX, deskTop + 0.05, dz - 0.26, -0.25);
        // seats
        const sz = G.eyeZ - 0.12, sy = G.eyeY - 0.82;
        [G.driverX, mu ? null : -G.driverX].forEach(x => { if (x == null) return; b.box('seatC', 0.5, 0.1, 0.48, x, sy, sz); b.box('seatC', 0.5, 0.62, 0.1, x, sy + 0.36, sz - 0.27, 0.12); b.cyl('dark', 0.04, sy - fl, x, (sy + fl) / 2, sz, 'y'); });
        // sun visors, roof fan housing, wiper motor covers
        b.box('frameDark', 0.6, 0.02, 0.28, G.driverX, wh - 0.08, fz - back - 0.18, 0.4);
        b.cyl('dark', 0.16, 0.06, 0.62, roof - 0.04, (fz + bz) / 2, 'y');
      }
      const mats = {
        floor: lam(0x2f3338, 0.25), roofIn: lam(steam ? 0x3b3227 : 0xd7d9db, steam ? 0.15 : 0.5), wallIn: lam(steam ? 0x3d2f22 : (mu ? 0xdfe3e7 : 0xb9c0b0), steam ? 0.18 : 0.42),
        door: lam(0x7a8076, 0.35), pillar: lam(0x2a2e33, 0.25), frameDark: lam(0x1f2328, 0.22), desk: lam(mu ? 0x384250 : 0x3f4b45, 0.28), deskTop: lam(mu ? 0x2b3440 : 0x4d5a52, 0.3),
        seatC: lam(0x2f3e55, 0.3), dark: lam(0x1b1e22, 0.2), backhead: lam(0x1f1f1f, 0.12), fireDoor: basic(0xff7a1a), glassTube: basic(0xbfe3ff), brass: lam(0xb08d3c, 0.35), coal: lam(0x151515, 0.05)
      };
      T = finish(b, mats, { G, deskTop, steam, mu });
      tpl.set(tk, T); stats.cabTemplates++;
      return T;
    }
    function cab(id, opts) {
      opts = opts || {};
      const def = byId.get(id); if (!def) return null;
      const len = opts.len || def.len;
      const T = cabTemplate(id, len), G = T.G;
      const g = instantiate(T);
      const ex = G.eyeZ, ey = G.eyeY, dx = G.driverX;
      const views = {
        driver: { p: [dx, ey, ex], l: [dx * 0.3, ey - 1.45, ex + 60] },
        assistant: { p: [T.mu ? 0.45 : -dx, ey, ex], l: [-dx * 0.3, ey - 1.5, ex + 60] },
        back: { p: [dx < 0 ? -G.half - 0.32 : G.half + 0.32, ey + 0.05, ex - 0.3], l: [dx < 0 ? -G.half - 0.55 : G.half + 0.55, ey - 0.9, ex - 70] }
      };
      if (T.steam) { views.driver.l = [dx * 1.2, ey - 1.6, ex + 60]; views.assistant.l = [-dx * 1.2, ey - 1.6, ex + 60]; }
      // live displays: driver DMI (speed / limit / signal / brake / throttle / next stop), analog speedometer + brake gauge with needles, levers
      const upd = {};
      if (!T.steam) {
        const cv = document.createElement('canvas'); cv.width = 256; cv.height = 160;
        const tex = new THREE.CanvasTexture(cv); tex.anisotropy = 2;
        const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.27, 0.17), new THREE.MeshBasicMaterial({ map: tex }));
        const sx = dx + 0.44, sz = G.eyeZ + 0.62;
        const sy = Math.min(T.deskTop + 0.16, G.eyeY - 0.36);
        scr.position.set(sx, sy, sz); scr.rotation.order = 'YXZ'; scr.rotation.y = Math.PI + 0.55; scr.rotation.x = -0.6;   // turned towards the driver's eye   // faces the driver (-z)
        g.add(scr);
        const dial = (label, max, step, x) => {
          const m = new THREE.Mesh(new THREE.CircleGeometry(0.075, 24), new THREE.MeshBasicMaterial({ map: dialTex(label, max, step) }));
          m.position.set(x, sy - 0.04, G.eyeZ + 0.66); m.rotation.order = 'YXZ'; m.rotation.y = Math.PI; m.rotation.x = -0.6; g.add(m);
          const n = new THREE.Mesh(new THREE.PlaneGeometry(0.006, 0.062), new THREE.MeshBasicMaterial({ color: 0xff3b30, side: THREE.DoubleSide }));
          n.geometry.translate(0, 0.028, 0); const pv = new THREE.Group(); pv.position.copy(m.position); pv.rotation.copy(m.rotation); pv.translateZ(0.004); pv.add(n); g.add(pv);
          return n;
        };
        const maxK = Math.ceil((def.maxKmh || 140) / 20) * 20;
        upd.spdNeedle = dial('km/h', maxK, 20, dx - 0.02); upd.maxK = maxK;
        upd.bpNeedle = dial('BP kg/cm²', 6, 1, dx - 0.22);
        // throttle (master controller) + brake handle on the desk
        const lev = (x, col) => { const p = new THREE.Group(); p.position.set(x, T.deskTop + 0.1, G.front - 0.62); const h = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.2, 0.035), new THREE.MeshLambertMaterial({ color: col, emissive: new THREE.Color(col).multiplyScalar(0.3) })); h.position.y = 0.1; p.add(h); const k = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), h.material); k.position.y = 0.2; p.add(k); g.add(p); return p; };
        upd.thr = lev(T.mu ? 0.35 : dx + 0.42, 0x1f2937); upd.brk = lev(T.mu ? -0.45 : dx - 0.38, 0xb91c1c);
        upd.cv = cv; upd.tex = tex; upd.acc = 1; upd.last = '';
      } else {
        // firebox glow flicker + pressure gauge needle
        const fire = g.children.find(m => m.material && m.material.color && m.material.color.getHex() === 0xff7a1a);
        upd.fire = fire && fire.material;
      }
      g.userData.views = views; g.userData.cabGeom = G; g.userData.cab = true;
      g.userData.update = (st, dt) => {
        if (upd.fire) { upd.t = (upd.t || 0) + dt; const f = 0.75 + 0.25 * Math.sin(upd.t * 13) * Math.sin(upd.t * 5.3); upd.fire.color.setRGB(1, 0.36 + 0.18 * f, 0.08 * f); return; }
        if (!upd.cv) return;
        const kmh = st.kmh || 0;
        upd.spdNeedle.parent.rotation.z = -(Math.PI * 0.75 + Math.min(1, kmh / upd.maxK) * Math.PI * 1.5) + Math.PI / 2 + Math.PI;   // dial convention: 0 at lower left, clockwise
        upd.bpNeedle.parent.rotation.z = -(Math.PI * 0.75 + (5 - 1.6 * (st.brk || 0) - (st.emg ? 3.4 : 0)) / 6 * Math.PI * 1.5) + Math.PI / 2 + Math.PI;
        upd.thr.rotation.x = -0.6 + 1.2 * (st.thr || 0);
        upd.brk.rotation.z = 0.7 - 1.4 * (st.emg ? 1 : (st.brk || 0));
        upd.acc += dt; if (upd.acc < 0.2) return; upd.acc = 0;   // display refresh 5 Hz
        const key = [Math.round(kmh), st.lim, st.sig, st.sigD, Math.round((st.thr || 0) * 100), Math.round((st.brk || 0) * 100), st.emg, st.next, st.nextD, st.alert, st.tgt].join('|');
        if (key === upd.last) return; upd.last = key;
        const c = upd.cv.getContext('2d');
        c.fillStyle = '#05080d'; c.fillRect(0, 0, 256, 160);
        c.strokeStyle = '#1f6feb'; c.lineWidth = 2; c.strokeRect(2, 2, 252, 156);
        c.fillStyle = '#f8fafc'; c.font = 'bold 54px monospace'; c.textAlign = 'right'; c.fillText(String(Math.round(kmh)), 128, 62);
        c.font = '13px sans-serif'; c.fillStyle = '#94a3b8'; c.textAlign = 'left'; c.fillText('km/h', 132, 60);
        c.fillStyle = '#fbbf24'; c.font = 'bold 15px sans-serif'; c.fillText('MPS ' + Math.round(st.lim || 0), 176, 26);
        if (st.tgt) { c.fillStyle = '#7dd3fc'; c.font = 'bold 12px sans-serif'; c.fillText('TGT ' + st.tgt, 132, 40); }   // assisted / cruise speed target
        const sc = st.sig === 'r' ? '#ef4444' : st.sig === 'y' ? '#facc15' : '#22c55e';
        c.fillStyle = sc; c.beginPath(); c.arc(200, 52, 13, 0, 7); c.fill();
        c.fillStyle = '#cbd5e1'; c.font = '12px sans-serif'; c.fillText(st.sigD || '', 218, 57);
        const bar = (y, v, col, lab) => { c.fillStyle = '#1e293b'; c.fillRect(14, y, 150, 11); c.fillStyle = col; c.fillRect(14, y, 150 * Math.max(0, Math.min(1, v)), 11); c.fillStyle = '#e2e8f0'; c.font = '11px sans-serif'; c.fillText(lab + ' ' + Math.round(v * 100) + '%', 170, y + 10); };
        bar(80, st.thr || 0, '#22c55e', 'THR'); bar(98, st.emg ? 1 : (st.brk || 0), '#ef4444', st.emg ? 'EMG' : 'BRK');
        c.fillStyle = '#93c5fd'; c.font = '12px sans-serif'; c.fillText(('▶ ' + (st.next || '')).slice(0, 26), 14, 130); c.textAlign = 'right'; c.fillText(st.nextD || '', 244, 130); c.textAlign = 'left';
        if (st.alert) { c.fillStyle = '#b91c1c'; c.fillRect(14, 138, 228, 16); c.fillStyle = '#fff'; c.font = 'bold 11px sans-serif'; c.fillText(st.alert, 20, 150); }
        upd.tex.needsUpdate = true;
      };
      stats.cabBuilds++;
      return g;
    }
    return { layoutFor, coach, cab, cabGeom, stats, templateCount: () => tpl.size, LAYOUT };
  }
  return { createInteriors, cabGeom, LAYOUT };
}));
