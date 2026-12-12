/* UPDATE-02 (Phase C / I11): procedural rolling stock — ORIGINAL geometry generated at runtime.
 * No external meshes are loaded; data/rolling-stock.json is the catalogue (ids, liveries, lengths, roles).
 *
 * Conventions (identical to v4.4 buildVehicle, so U1 wheel / platform alignment is unchanged):
 *   - vehicle-local origin at rail level under the body centre; the game places the group at RIDE_Y (0.345 m),
 *     i.e. wheel tread at local y 0 sits on the rail head; wheel radius 0.46 m (driving wheels of the steam loco
 *     have their own radius and userData.rf = 0.46 / r for the spin).
 *   - body never wider than ±1.45 m (platform edge at 1.62 m), floor ≥ 0.95 m local (≥ 0.2 m above platform).
 *   - wheel tread centred over the rail head (gauge half 0.838 m), flange inside.
 *   - userData: wheels[] (spin about x), wheelRot, panto (scaled in y by the game), headGlows[], beam, flashMat;
 *     children with userData.cabHide are hidden in the Cab view.
 * Shared geometry: one template per (stock, livery, variant), merged per material; instances share geometry and
 * materials (no per-frame allocation; nothing to dispose per train except the cheap per-loco flasher material).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BR3D_STOCK = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function createRollingStock(ctx) {
    const THREE = ctx.THREE;
    const D = ctx.data;
    if (!D || !Array.isArray(D.coaches)) throw new Error('rolling-stock data missing');
    const byId = new Map();
    [].concat(D.locos, D.units, D.coaches, D.wagons).forEach(x => byId.set(x.id, x));
    const LIV = D.liveries;
    const stats = { templates: 0, builds: 0, textures: 0, partsIn: 0, partsOut: 0 };
    const tplCache = new Map(), texCache = new Map(), matCache = new Map();

    // ------------------------------------------------------------------ small helpers
    const hashStr = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
    const fictNo = (s, digits) => String(10000 + (hashStr(s) % 89999)).slice(0, digits || 5);
    const U = {
      box: new THREE.BoxGeometry(1, 1, 1),
      cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
      cyl8: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
      cyl20: new THREE.CylinderGeometry(0.5, 0.5, 1, 20),
      sph: new THREE.SphereGeometry(0.5, 10, 8),
      cone: new THREE.ConeGeometry(0.5, 1, 10)
    };
    const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
    function mtx(x, y, z, sx, sy, sz, rx, ry, rz) {
      _e.set(rx || 0, ry || 0, rz || 0); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(sx, sy, sz);
      return new THREE.Matrix4().compose(_p, _q, _s);
    }
    // a parts bag: material key -> [{geo, m}]
    function Bag() { this.p = new Map(); this.own = []; }
    Bag.prototype.add = function (key, geo, m) { let a = this.p.get(key); if (!a) this.p.set(key, a = []); a.push({ geo, m: m || null }); return this; };
    Bag.prototype.box = function (key, w, h, d, x, y, z, rx, ry, rz) { return this.add(key, U.box, mtx(x, y, z, w, h, d, rx, ry, rz)); };
    // cylinder along an axis: 'x' | 'y' | 'z'
    Bag.prototype.cyl = function (key, r, len, x, y, z, axis, seg) {
      const g = seg === 8 ? U.cyl8 : seg === 20 ? U.cyl20 : U.cyl;
      const rx = axis === 'z' ? Math.PI / 2 : 0, rz = axis === 'x' ? Math.PI / 2 : 0;
      return this.add(key, g, mtx(x, y, z, r * 2, len, r * 2, rx, 0, rz));
    };
    Bag.prototype.sph = function (key, r, x, y, z) { return this.add(key, U.sph, mtx(x, y, z, r * 2, r * 2, r * 2)); };
    Bag.prototype.raw = function (key, geo) { this.own.push(geo); return this.add(key, geo, null); };

    // indexed-skin builder: rings of 3D points (same count) -> quads between consecutive rings, split by tag
    function skin(bag, rings, tagFn, uvFn, matFor) {
      const n = rings[0].length, groups = new Map();
      const G = (t) => { let g = groups.get(t); if (!g) groups.set(t, g = { pos: [], uv: [], idx: [], map: new Map() }); return g; };
      const vtx = (g, ri, pi) => {
        const k = ri * 100000 + pi; let v = g.map.get(k);
        if (v === undefined) { const P = rings[ri][pi]; v = g.pos.length / 3; g.pos.push(P[0], P[1], P[2]); const uv = uvFn(ri, pi, P); g.uv.push(uv[0], uv[1]); g.map.set(k, v); }
        return v;
      };
      for (let r = 0; r < rings.length - 1; r++) {
        for (let i = 0; i < n - 1; i++) {
          const t = tagFn(r, i);
          if (!t) continue;
          const g = G(t);
          const a = vtx(g, r, i), b = vtx(g, r, i + 1), c = vtx(g, r + 1, i), d = vtx(g, r + 1, i + 1);
          g.idx.push(a, c, b, b, c, d);
        }
      }
      groups.forEach((g, t) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
        geo.setIndex(g.idx);
        geo.computeVertexNormals();
        // outward check (rings go left->over->right, z increasing): flip if most normals point inward
        const nA = geo.attributes.normal, pA = geo.attributes.position; let out = 0;
        for (let k = 0; k < nA.count; k++) out += nA.getX(k) * pA.getX(k) + nA.getY(k) * (pA.getY(k) - 2.2);
        if (out < 0) { const ix = geo.index.array; for (let k = 0; k < ix.length; k += 3) { const tmp = ix[k + 1]; ix[k + 1] = ix[k + 2]; ix[k + 2] = tmp; } geo.index.needsUpdate = true; geo.computeVertexNormals(); }
        bag.raw(matFor ? matFor(t) : t, geo);
      });
    }
    // flat cap through a ring (planar-ish polygon), facing +z (dir 1) or -z (dir -1); uv from x/y
    function cap(bag, key, ring, dir, yb, yt) {
      const contour = ring.map(P => new THREE.Vector2(P[0], P[1]));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      const pos = [], uv = [];
      tris.forEach(t => {
        let [a, b, c] = t;
        const A = ring[a], B = ring[b], C = ring[c];
        const nz = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
        if ((nz > 0 ? 1 : -1) !== dir) { const tmp = b; b = c; c = tmp; }
        [a, b, c].forEach(i => { const P = ring[i]; pos.push(P[0], P[1], P[2]); uv.push((P[0] + 1.45) / 2.9, (P[1] - yb) / (yt - yb)); });
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.computeVertexNormals();
      bag.raw(key, geo);
    }
    // half profile (left, bottom -> roof centre) -> full ring (left up, right down)
    function fullRing(half, z) {
      const L = half.map(p => [p[0], p[1], z]);
      const R = half.slice(0, half.length - 1).reverse().map(p => [-p[0], p[1], z]);
      return L.concat(R);
    }
    const PROF = {
      icf: [[-1.36, 0.95], [-1.43, 1.25], [-1.45, 1.6], [-1.45, 3.38], [-1.40, 3.62], [-1.28, 3.85], [-1.05, 4.03], [-0.70, 4.14], [-0.35, 4.19], [0, 4.21]],
      lhb: [[-1.40, 0.95], [-1.45, 1.3], [-1.45, 3.42], [-1.41, 3.66], [-1.30, 3.88], [-1.08, 4.05], [-0.72, 4.15], [-0.36, 4.20], [0, 4.22]],
      boxcab: [[-1.45, 0.95], [-1.45, 3.72], [-1.38, 3.86], [-1.15, 3.94], [-0.6, 3.975], [0, 3.98]],
      modern: [[-1.45, 0.95], [-1.45, 3.55], [-1.40, 3.75], [-1.26, 3.88], [-0.9, 3.95], [0, 3.98]],
      hoodL: [[-1.05, 1.32], [-1.05, 3.45], [-0.98, 3.62], [-0.78, 3.72], [0, 3.76]],
      hoodW: [[-1.30, 1.32], [-1.30, 3.55], [-1.22, 3.74], [-0.95, 3.85], [0, 3.9]],
      cab: [[-1.40, 1.32], [-1.40, 3.80], [-1.32, 3.95], [-1.0, 4.03], [0, 4.06]],
      covered: [[-1.42, 1.05], [-1.42, 3.45], [-1.30, 3.62], [-0.8, 3.72], [0, 3.75]]
    };
    const sideTop = (half) => { for (let i = 1; i < half.length; i++) if (half[i][1] > 3.3) return half[i - 1][1] > 3.3 ? half[i - 1][1] : half[i][1]; return half[half.length - 1][1]; };
    // main body: straight loft z0..z1 split into side ('s') / roof ('r') groups; side uv spans the whole body length
    function body(bag, half, z0, z1, keys, zMin, zMax) {
      const yt = sideTop(half), yb = half[0][1];
      const r0 = fullRing(half, z0), r1 = fullRing(half, z1), n = r0.length, mid = (n - 1) / 2;
      skin(bag, [r0, r1], (r, i) => { const ym = (r0[i][1] + r0[i + 1][1]) / 2; return ym <= yt + 1e-6 ? (i < mid ? 'sL' : 'sR') : 'r'; },
        (ri, pi, P) => { const u = (P[2] - zMin) / (zMax - zMin); return [P[0] < 0 ? u : 1 - u, (P[1] - yb) / (yt - yb)]; },
        (t) => t === 'r' ? keys.roof : keys.side);
      return { r0, r1, yb, yt };
    }

    // ------------------------------------------------------------------ textures (canvas, cached)
    const W = 1024, H = 256;
    function tex(key, w, h, draw) {
      let t = texCache.get(key);
      if (!t) { t = ctx.makeTex(w, h, draw); texCache.set(key, t); stats.textures++; }
      return t;
    }
    function rrect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r); c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h); c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r); c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath(); }
    const GLASS = '#0f172a';   // getWindowMask() keys night glow on this colour
    // passenger coach side (canvas y from top = local y yt .. yb)
    function coachSideTex(def, liv, len) {
      const L = LIV[liv] || LIV.icf_blue, fam = def.family, role = def.role;
      const yb = 0.95, yt = fam === 'lhb' ? 3.42 : 3.38;
      return tex('cs|' + def.id + '|' + liv + '|' + len, W, H, (c) => {
        const Y = (y) => (1 - (y - yb) / (yt - yb)) * H, X = (m) => (m / len) * W;
        c.fillStyle = L.body; c.fillRect(0, 0, W, H);
        // window band + stripes
        const dd = role === 'dd';
        c.fillStyle = L.band; c.fillRect(0, Y(dd ? 3.15 : 2.95), W, Y(dd ? 1.2 : 1.72) - Y(dd ? 3.15 : 2.95));
        c.fillStyle = L.band2; c.fillRect(0, Y(1.62), W, Y(1.5) - Y(1.62));
        if (fam === 'lhb') { c.fillStyle = L.band2; c.fillRect(0, Y(3.08), W, Y(3.0) - Y(3.08)); }
        // panel seams (ICF rivet lines) / LHB smooth with a skirt shade
        c.globalAlpha = 0.18; c.fillStyle = '#000';
        if (fam === 'icf') for (let m = 1.2; m < len - 1; m += 1.25) c.fillRect(X(m), 0, 1.5, H);
        c.fillRect(0, Y(1.05), W, H - Y(1.05));
        c.globalAlpha = 1;
        // doors at both ends (both families), plug doors on LHB
        const door = (m0) => {
          const x = X(m0), w = X(0.78);
          c.fillStyle = L.body; c.fillRect(x, Y(3.15), w, Y(1.0) - Y(3.15));
          c.strokeStyle = 'rgba(0,0,0,0.55)'; c.lineWidth = 2; c.strokeRect(x, Y(3.15), w, Y(1.0) - Y(3.15));
          c.fillStyle = GLASS; rrect(c, x + w * 0.22, Y(2.85), w * 0.56, Y(2.2) - Y(2.85), 3); c.fill();
          c.fillStyle = '#9ca3af'; c.fillRect(x + w * 0.82, Y(2.0), 3, Y(1.6) - Y(2.0));
        };
        const doorsAt = role === 'luggage' ? [0.35, len - 1.13] : [0.35, len - 1.13];
        doorsAt.forEach(door);
        // windows
        const win = (x, y0, y1, w, opts) => {
          c.fillStyle = '#1f2937'; rrect(c, x - 2, Y(y1) - 2, w + 4, Y(y0) - Y(y1) + 4, fam === 'lhb' ? 7 : 3); c.fill();
          c.fillStyle = GLASS; rrect(c, x, Y(y1), w, Y(y0) - Y(y1), fam === 'lhb' ? 6 : 2); c.fill();
          c.fillStyle = 'rgba(147,197,253,0.30)'; c.fillRect(x + 3, Y(y1) + 3, w - 6, (Y(y0) - Y(y1)) * 0.32);
          if (opts && opts.bars) { c.fillStyle = '#9aa3ad'; for (let k = 1; k < 5; k++) c.fillRect(x, Y(y1) + k * (Y(y0) - Y(y1)) / 5, w, 2); }
          if (opts && opts.curtain) { c.fillStyle = opts.curtain; c.fillRect(x + 2, Y(y1) + 2, w * 0.2, Y(y0) - Y(y1) - 4); c.fillRect(x + w * 0.8 - 2, Y(y1) + 2, w * 0.2, Y(y0) - Y(y1) - 4); }
        };
        const span0 = 1.55, span1 = len - 1.55;
        const layout = {
          sleeper: { n: 11, w: 0.82, y0: 1.85, y1: 2.72, bars: fam === 'icf' },
          general: { n: 12, w: 0.74, y0: 1.85, y1: 2.72, bars: true },
          ac3: { n: 8, w: 1.08, y0: 1.86, y1: 2.68, curtain: '#7c3aed' },
          ac2: { n: 7, w: 1.18, y0: 1.86, y1: 2.68, curtain: '#b45309' },
          ac1: { n: 6, w: 1.24, y0: 1.86, y1: 2.70, curtain: '#7f1d1d' },
          chair: { n: 13, w: 0.70, y0: 1.86, y1: 2.70 },
          pantry: { n: 4, w: 0.8, y0: 1.95, y1: 2.65 },
          luggage: { n: 3, w: 0.6, y0: 2.0, y1: 2.6 },
          dd: { n: 12, w: 0.72, y0: 1.32, y1: 1.88, row2: [2.4, 3.02] }
        }[role] || { n: 10, w: 0.9, y0: 1.86, y1: 2.7 };
        const pitch = (span1 - span0) / layout.n;
        for (let k = 0; k < layout.n; k++) {
          const m = span0 + k * pitch + (pitch - layout.w) / 2;
          if (role === 'luggage' && k === 1) continue;
          win(X(m), layout.y0, layout.y1, X(layout.w), layout);
          if (layout.row2) win(X(m), layout.row2[0], layout.row2[1], X(layout.w), layout);
        }
        if (role === 'luggage') {   // central double luggage doors
          const x = X(len / 2 - 0.9), w = X(1.8);
          c.fillStyle = L.body; c.fillRect(x, Y(3.0), w, Y(1.05) - Y(3.0));
          c.strokeStyle = 'rgba(0,0,0,0.6)'; c.lineWidth = 3; c.strokeRect(x, Y(3.0), w, Y(1.05) - Y(3.0)); c.beginPath(); c.moveTo(x + w / 2, Y(3.0)); c.lineTo(x + w / 2, Y(1.05)); c.stroke();
        }
        if (role === 'pantry') { c.fillStyle = 'rgba(0,0,0,0.45)'; for (let k = 0; k < 6; k++) c.fillRect(X(len * 0.62) + k * 14, Y(2.8), 8, Y(1.9) - Y(2.8)); }
        // lettering (fictional numbering)
        c.fillStyle = L.text; c.textAlign = 'center';
        c.font = 'bold 19px sans-serif'; c.fillText('भारतीय रेल   INDIAN RAILWAYS', W / 2, Y(3.2) + 4);
        c.font = 'bold 22px monospace'; c.fillText((def.code || '') + (def.code && def.code.length < 3 ? (1 + hashStr(liv + def.id) % 9) : ''), X(1.75), Y(2.0));
        c.font = 'bold 15px monospace'; c.fillText(fictNo(def.id + liv), X(len - 2.2), Y(1.25));
      });
    }
    function locoSideTex(def, liv, len, kind) {
      const L = LIV[liv] || LIV.wap7_std;
      return tex('ls|' + def.id + '|' + liv + '|' + kind, W, H, (c) => {
        const yb = kind === 'hood' ? 1.32 : 0.95, yt = kind === 'hood' ? 3.45 : (def.body === 'modern' ? 3.55 : 3.72);
        const Y = (y) => (1 - (y - yb) / (yt - yb)) * H, X = (m) => (m / len) * W;
        c.fillStyle = L.body; c.fillRect(0, 0, W, H);
        c.fillStyle = L.band; c.fillRect(0, Y(kind === 'hood' ? 2.3 : 1.95), W, Y(kind === 'hood' ? 1.85 : 1.4) - Y(kind === 'hood' ? 2.3 : 1.95));
        c.fillStyle = L.band2; c.fillRect(0, Y(kind === 'hood' ? 2.38 : 2.05), W, 6);
        // louvre grilles
        c.fillStyle = 'rgba(15,23,42,0.75)';
        const gl = kind === 'hood' ? [[0.08, 0.82]] : [[0.22, 0.38], [0.44, 0.58], [0.64, 0.78]];
        gl.forEach(([a, b]) => { for (let x = X(len * a); x < X(len * b); x += 9) c.fillRect(x, Y(3.3), 5, Y(2.45) - Y(3.3)); });
        if (kind !== 'hood') {
          // cab doors + side windows at both ends
          [[0.25, 1.3], [len - 1.3, len - 0.25]].forEach(([a, b]) => {
            c.strokeStyle = 'rgba(0,0,0,0.55)'; c.lineWidth = 2; c.strokeRect(X(a), Y(3.4), X(b - a), Y(1.0) - Y(3.4));
            c.fillStyle = GLASS; rrect(c, X(a) + 6, Y(3.25), X(b - a) - 12, Y(2.55) - Y(3.25), 4); c.fill();
          });
        }
        // number on the livery band (clear of the grilles), contrasting colour
        const hx = L.band.replace('#', ''), lum = (parseInt(hx.slice(0, 2), 16) * 0.3 + parseInt(hx.slice(2, 4), 16) * 0.59 + parseInt(hx.slice(4, 6), 16) * 0.11);
        c.fillStyle = lum > 150 ? '#0f172a' : '#ffffff'; c.textAlign = 'center'; c.font = 'bold 28px sans-serif';
        const yb0 = kind === 'hood' ? 2.3 : 1.95, yb1 = kind === 'hood' ? 1.85 : 1.4;
        c.fillText(def.name + '  ' + fictNo(def.id + liv), W / 2, (Y(yb0) + Y(yb1)) / 2 + 10);
      });
    }
    // loco / cab front: uv x = (x + 1.45) / 2.9 ; y from yb..yt
    function frontTex(def, liv, style) {
      const L = LIV[liv] || LIV.wap7_std;
      return tex('lf|' + def.id + '|' + liv + '|' + style, 256, 256, (c) => {
        const yb = style === 'hoodcab' ? 1.32 : 0.95, yt = style === 'hoodcab' ? 4.06 : style === 'hood' ? 3.76 : 3.98;
        const Y = (y) => (1 - (y - yb) / (yt - yb)) * 256, X = (x) => (x + 1.45) / 2.9 * 256;
        c.fillStyle = L.body; c.fillRect(0, 0, 256, 256);
        c.fillStyle = L.band; c.fillRect(0, Y(1.95), 256, Y(1.4) - Y(1.95));
        c.fillStyle = L.band2; c.fillRect(0, Y(2.05), 256, 6);
        // chevrons on freight / diesel noses
        if (style === 'hood' || def.use && def.use[0] === 'freight') {
          c.save(); c.beginPath(); c.rect(0, Y(1.85), 256, Y(1.0) - Y(1.85)); c.clip();
          c.fillStyle = '#facc15'; for (let k = -6; k < 12; k++) { c.beginPath(); c.moveTo(k * 32, Y(1.0)); c.lineTo(k * 32 + 16, Y(1.0)); c.lineTo(k * 32 + 48, Y(1.85)); c.lineTo(k * 32 + 32, Y(1.85)); c.fill(); }
          c.restore();
        }
        if (style !== 'hood') {
          c.fillStyle = '#1f2937';
          if (style === 'boxcab') { rrect(c, X(-1.2) - 3, Y(3.55) - 3, X(-0.08) - X(-1.2) + 6, Y(2.72) - Y(3.55) + 6, 6); c.fill(); rrect(c, X(0.08) - 3, Y(3.55) - 3, X(1.2) - X(0.08) + 6, Y(2.72) - Y(3.55) + 6, 6); c.fill(); }
          else { rrect(c, X(-1.28) - 3, Y(3.6) - 3, X(1.28) - X(-1.28) + 6, Y(2.62) - Y(3.6) + 6, 10); c.fill(); }
          const g = c.createLinearGradient(0, Y(3.6), 0, Y(2.6)); g.addColorStop(0, '#1e3a5f'); g.addColorStop(0.55, '#0f172a'); g.addColorStop(1, '#25466e');
          c.fillStyle = g;
          if (style === 'boxcab') { rrect(c, X(-1.2), Y(3.55), X(-0.08) - X(-1.2), Y(2.72) - Y(3.55), 5); c.fill(); rrect(c, X(0.08), Y(3.55), X(1.2) - X(0.08), Y(2.72) - Y(3.55), 5); c.fill(); }
          else if (style === 'hoodcab') { rrect(c, X(-1.15), Y(3.75), X(-0.1) - X(-1.15), Y(2.95) - Y(3.75), 5); c.fill(); rrect(c, X(0.1), Y(3.75), X(1.15) - X(0.1), Y(2.95) - Y(3.75), 5); c.fill(); }
          else { rrect(c, X(-1.28), Y(3.6), X(1.28) - X(-1.28), Y(2.62) - Y(3.6), 9); c.fill(); c.fillStyle = '#334155'; c.fillRect(X(-0.03), Y(3.6), 5, Y(2.62) - Y(3.6)); }
        }
        c.fillStyle = L.text; c.font = 'bold 22px monospace'; c.textAlign = 'center';
        c.fillText(fictNo(def.id + liv), 128, Y(1.62));
      });
    }
    function wagonSideTex(def, liv, len) {
      const L = LIV[liv] || LIV.boxn_brown;
      return tex('ws|' + def.id + '|' + liv, 512, 128, (c) => {
        const w = 512, h = 128;
        c.fillStyle = L.body; c.fillRect(0, 0, w, h);
        c.fillStyle = 'rgba(0,0,0,0.28)'; for (let x = 8; x < w; x += w / 11) c.fillRect(x, 0, 7, h);   // stanchions
        c.fillStyle = 'rgba(255,255,255,0.08)'; c.fillRect(0, h * 0.48, w, 3);
        if (def.body === 'covered') { c.strokeStyle = 'rgba(0,0,0,0.6)'; c.lineWidth = 3; [0.22, 0.62].forEach(f => c.strokeRect(w * f, h * 0.08, w * 0.16, h * 0.86)); }
        c.fillStyle = L.text; c.font = 'bold 20px monospace'; c.textAlign = 'center';
        c.fillText((def.id === 'bcn' ? 'BCN' : 'BOXN') + ' ' + fictNo(def.id + 'w'), w * 0.42, h * 0.62);
        c.font = 'bold 12px monospace'; c.fillText('CC ' + (def.loadT || 55) + ' T', w * 0.84, h * 0.86);
      });
    }
    function containerTex(i) {
      const cols = ['#0369a1', '#b45309', '#15803d', '#7f1d1d', '#6b7280'];
      return tex('ct|' + i, 256, 128, (c) => {
        c.fillStyle = cols[i % cols.length]; c.fillRect(0, 0, 256, 128);
        c.fillStyle = 'rgba(0,0,0,0.25)'; for (let x = 4; x < 256; x += 8) c.fillRect(x, 0, 3, 128);
        c.fillStyle = '#f8fafc'; c.font = 'bold 22px sans-serif'; c.textAlign = 'center'; c.fillText(['CARGO', 'BHARAT', 'LOGI', 'TRANS', 'RAIL'][i % 5], 128, 72);
      });
    }

    // ------------------------------------------------------------------ materials (shared)
    function mat(key, make) { let m = matCache.get(key); if (!m) { m = make(); matCache.set(key, m); } return m; }
    const M = ctx.mats;   // { wheel, dark, steel, red, under, bellows, roofGrey, locoRoof, insulator, bogie, spring }
    function sideMat(t, glow) {
      return mat('side|' + t.uuid, () => {
        const m = new THREE.MeshPhongMaterial({ map: t, shininess: 18, specular: 0x101010 });
        const mask = glow ? ctx.windowMask(t) : null;
        if (mask) { m.emissive = new THREE.Color(0xffffff); m.emissiveMap = mask; m.emissiveIntensity = ctx.windowGlow(); ctx.registerGlow(m); }
        return m;
      });
    }
    const colMat = (hex, shin) => mat('col|' + hex + '|' + (shin || 0), () => new THREE.MeshPhongMaterial({ color: new THREE.Color(hex), shininess: shin || 14, specular: 0x111111 }));
    const texMat = (t, shin) => mat('tex|' + t.uuid, () => new THREE.MeshPhongMaterial({ map: t, shininess: shin || 30, specular: 0x222222 }));
    const coalMat = mat('coal', () => new THREE.MeshLambertMaterial({ color: 0x1c1d20 }));
    const glassMat = mat('glass', () => new THREE.MeshPhongMaterial({ color: 0x0f1d33, shininess: 90, specular: 0x6b7c93 }));
    const lampMat = mat('lamp', () => new THREE.MeshBasicMaterial({ color: 0xfff8dc }));
    const tailMat = mat('tail', () => new THREE.MeshBasicMaterial({ color: 0xff1e1e }));
    const markerMat = mat('marker', () => new THREE.MeshBasicMaterial({ color: 0xfff1c0 }));
    const brassMat = mat('brass', () => new THREE.MeshPhongMaterial({ color: 0xc9a227, shininess: 60, specular: 0x554411 }));

    // ------------------------------------------------------------------ running gear
    // wheelset (axle + two wheels with flanges [+ brake discs]) — one mesh, spins about x
    const _wsCache = new Map();
    function wheelsetGeo(r, discs) {
      const k = r + '|' + (discs ? 1 : 0); let g = _wsCache.get(k);
      if (g) return g;
      const b = new Bag();
      b.cyl('w', 0.07, 1.62, 0, 0, 0, 'x', 8);
      [-1, 1].forEach(sd => {
        b.cyl('w', r, 0.125, sd * 0.836, 0, 0, 'x', 20);          // tread over the rail head
        b.cyl('w', r + 0.03, 0.026, sd * 0.762, 0, 0, 'x', 20);   // flange inside the gauge
        b.cyl('w', r * 0.42, 0.18, sd * 0.86, 0, 0, 'x', 8);       // hub
        if (discs) b.cyl('w', r * 0.68, 0.05, sd * 0.36, 0, 0, 'x', 12);
      });
      g = ctx.mergeGeos(b.p.get('w')); g.computeBoundingSphere();
      _wsCache.set(k, g); return g;
    }
    // bogie frames: kind 'icf' | 'lhb' | 'casnub' | 'loco3' | 'loco2'
    function bogie(bag, kind, bz, axles) {
      const ax = axles;   // local z offsets of axles (relative to bz)
      const half = Math.max.apply(null, ax.map(Math.abs)) + 0.55;
      if (kind === 'icf') {
        [-1, 1].forEach(sd => {
          bag.box('bogie', 0.14, 0.34, half * 2, sd * 1.0, 0.62, bz);
          ax.forEach(a => { bag.box('bogie', 0.26, 0.24, 0.38, sd * 1.0, 0.46, bz + a); bag.cyl('spring', 0.11, 0.26, sd * 1.0, 0.70, bz + a + (a > 0 ? -0.32 : 0.32), 'y', 8); });
          bag.cyl('spring', 0.15, 0.3, sd * 0.78, 0.88, bz - 0.25, 'y', 8); bag.cyl('spring', 0.15, 0.3, sd * 0.78, 0.88, bz + 0.25, 'y', 8);
          bag.cyl('dark', 0.06, 0.4, sd * 1.0, 0.62, bz + 0.9, 'y', 8);   // dashpot
        });
        bag.box('bogie', 2.1, 0.22, 0.42, 0, 0.74, bz);   // bolster
      } else if (kind === 'lhb') {
        [-1, 1].forEach(sd => {
          bag.box('bogie', 0.16, 0.3, half * 2 - 0.2, sd * 0.98, 0.66, bz);
          bag.box('bogie', 0.16, 0.18, 0.5, sd * 0.98, 0.56, bz - half + 0.3, -0.35); bag.box('bogie', 0.16, 0.18, 0.5, sd * 0.98, 0.56, bz + half - 0.3, 0.35);
          ax.forEach(a => { bag.box('bogie', 0.24, 0.2, 0.34, sd * 0.98, 0.46, bz + a); bag.cyl('spring', 0.1, 0.24, sd * 0.98, 0.66, bz + a + (a > 0 ? -0.3 : 0.3), 'y', 8); });
          bag.cyl('dark', 0.22, 0.24, sd * 0.85, 0.92, bz, 'y', 12);   // air spring
          ax.forEach(a => bag.box('dark', 0.1, 0.22, 0.2, sd * 0.36, 0.62, bz + a + 0.3));   // disc callipers
        });
        bag.box('bogie', 1.9, 0.2, 0.36, 0, 0.72, bz);
      } else if (kind === 'casnub') {
        [-1, 1].forEach(sd => {
          bag.box('bogie', 0.15, 0.3, half * 2 - 0.3, sd * 0.98, 0.56, bz);
          bag.box('bogie', 0.15, 0.22, 0.9, sd * 0.98, 0.72, bz);
          bag.cyl('spring', 0.08, 0.2, sd * 0.98, 0.5, bz - 0.12, 'y', 8); bag.cyl('spring', 0.08, 0.2, sd * 0.98, 0.5, bz + 0.12, 'y', 8);
          ax.forEach(a => bag.box('bogie', 0.22, 0.2, 0.3, sd * 0.98, 0.46, bz + a));
        });
        bag.box('bogie', 2.0, 0.26, 0.4, 0, 0.66, bz);
      } else {   // locomotive bogies (Co / Bo)
        [-1, 1].forEach(sd => {
          bag.box('bogie', 0.2, 0.46, half * 2, sd * 1.02, 0.68, bz);
          ax.forEach(a => { bag.box('bogie', 0.3, 0.3, 0.42, sd * 1.02, 0.46, bz + a); bag.cyl('spring', 0.12, 0.3, sd * 1.02, 0.86, bz + a, 'y', 8); });
          bag.box('dark', 0.3, 0.34, 0.5, sd * 0.55, 0.62, bz + ax[0] * 0.5);   // traction motor housing
          bag.box('bogie', 0.12, 0.08, half * 2 - 0.4, sd * 1.12, 0.92, bz);    // sanding / brake rigging
        });
        bag.box('bogie', 2.1, 0.24, 0.5, 0, 0.8, bz);
      }
    }
    // couplers & buffers at both ends; screw coupling + side buffers (ICF / locos) or CBC centre coupler
    function couplers(bag, len, type, beam) {
      [-1, 1].forEach(e => {
        const z = e * len / 2;
        if (beam) bag.box(beam, 2.9, 0.34, 0.16, 0, 1.06, z - e * 0.04);
        if (type === 'screw') {
          [-0.85, 0.85].forEach(x => { bag.cyl('dark', 0.11, 0.3, x, 1.06, z + e * 0.12, 'z', 8); bag.cyl('steel', 0.19, 0.04, x, 1.06, z + e * 0.28, 'z', 12); });
          bag.box('dark', 0.12, 0.12, 0.34, 0, 1.06, z + e * 0.12);
        } else {
          bag.box('dark', 0.26, 0.26, 0.42, 0, 1.0, z + e * 0.14);
          bag.box('dark', 0.36, 0.3, 0.12, 0, 1.0, z + e * 0.34);
        }
      });
    }
    function wheelsetsFor(len, axleZ, r, discs) { return axleZ.map(z => ({ geo: wheelsetGeo(r, discs), z, y: r, rf: 0.46 / r })); }

    // pantograph (local, base at group origin; contact strip top at 1.635 so the game's PANTO_UP meets the wire)
    function pantoParts(bag) {
      bag.box('panto_base', 1.4, 0.14, 1.6, 0, 0, 0);
      bag.box('panto_arm', 0.07, 1.1, 0.07, -0.45, 0.52, -0.2, 0.48); bag.box('panto_arm', 0.07, 1.1, 0.07, 0.45, 0.52, -0.2, 0.48);
      bag.box('panto_arm', 0.06, 1.1, 0.06, -0.3, 1.15, 0.1, -0.52); bag.box('panto_arm', 0.06, 1.1, 0.06, 0.3, 1.15, 0.1, -0.52);
      bag.box('panto_head', 1.75, 0.07, 0.16, 0, 1.6, -0.1);
      bag.box('panto_head', 0.06, 0.06, 0.5, -0.8, 1.56, -0.1); bag.box('panto_head', 0.06, 0.06, 0.5, 0.8, 1.56, -0.1);
    }
    let _pantoTpl = null;
    function pantoTemplate() {
      if (_pantoTpl) return _pantoTpl;
      const b = new Bag(); pantoParts(b);
      _pantoTpl = { base: ctx.mergeGeos(b.p.get('panto_base')), arm: ctx.mergeGeos(b.p.get('panto_arm')), head: ctx.mergeGeos(b.p.get('panto_head')) };
      return _pantoTpl;
    }

    // ------------------------------------------------------------------ vehicle builders -> template bag
    function coachBag(def, liv, len, variant, cabEnd, noseLen) {
      const b = new Bag();
      const fam = def.family;
      const half = fam === 'lhb' ? PROF.lhb : PROF.icf;
      const sTex = coachSideTex(def, liv, len);
      const L = LIV[liv] || LIV.icf_blue;
      const keys = { side: 'S', roof: 'roof' };
      const cut = noseLen || 0;
      const z0 = -len / 2 + 0.06 + (cabEnd < 0 ? cut : 0), z1 = len / 2 - 0.06 - (cabEnd > 0 ? cut : 0);
      const B = body(b, half, z0, z1, keys, -len / 2 + 0.06, len / 2 - 0.06);
      if (cabEnd !== -1) cap(b, 'end', B.r0, -1, B.yb, 4.22);
      if (cabEnd !== 1) cap(b, 'end', B.r1, 1, B.yb, 4.22);
      // gangway: bellows + end door (not on a cab end)
      [-1, 1].forEach(e => {
        if (e === cabEnd) return;
        b.box('bellows', 1.5, 2.25, 0.16, 0, 2.3, e * (len / 2 + 0.05));
        b.box('dark', 0.82, 1.95, 0.03, 0, 2.05, e * (len / 2 - 0.045));
        [-0.95, 0.95].forEach(x => b.box('steel', 0.04, 1.5, 0.04, x, 2.2, e * (len / 2 + 0.02)));
      });
      // roof equipment
      const rTop = fam === 'lhb' ? 4.2 : 4.19;
      if (def.roof === 'vent' || def.roof === 'lhb_vent') {
        for (let z = -len / 2 + 1.8; z < len / 2 - 1.5; z += 1.55) b.cyl('dark', 0.17, 0.16, 0, rTop + 0.04, z, 'y', 8);
      } else if (def.roof === 'ac') {
        [-1, 1].forEach(e => b.box('roofDet', 1.5, 0.3, 2.2, 0, rTop + 0.1, e * (len / 2 - 2.3)));
        b.box('roofDet', 0.7, 0.16, len - 6.5, 0, rTop + 0.04, 0);
      } else if (def.roof === 'lhb_ac') {
        [-1, 1].forEach(e => {
          if (e === cabEnd) return;   // MU cab end: no roof package unit over the nose
          b.box('roofDet', 1.9, 0.36, 2.6, 0, rTop + 0.12, e * (len / 2 - 2.4)); for (let k = -2; k <= 2; k++) b.box('dark', 1.6, 0.02, 0.06, 0, rTop + 0.31, e * (len / 2 - 2.4) + k * 0.45); });
      }
      if (def.role === 'luggage' && fam === 'lhb') { [-0.8, 0.8].forEach(x => b.cyl('dark', 0.18, 0.5, x, rTop + 0.1, -len / 2 + 1.6, 'y', 8)); }   // EOG exhaust
      // underframe: centre sill, water tanks (ICF), battery / AC equipment boxes, door steps
      b.box('under', 2.3, 0.3, len - 6.0, 0, 0.82, 0);
      if (fam === 'icf') { [-1, 1].forEach(sd => b.cyl('under', 0.32, 2.6, sd * 0.55, 0.62, -len * 0.12, 'z', 10)); b.box('dark', 1.0, 0.5, 1.4, 0.5, 0.6, len * 0.15); }
      else { b.box('dark', 2.0, 0.5, 3.2, 0, 0.6, -len * 0.08); b.box('dark', 1.4, 0.42, 1.6, 0, 0.62, len * 0.18); [-1, 1].forEach(sd => b.box('S2', 0.04, 0.36, len - 6.6, sd * 1.36, 0.85, 0)); }
      [-1, 1].forEach(sd => [-1, 1].forEach(e => { b.box('dark', 0.42, 0.06, 0.6, sd * 1.32, 0.62, e * (len / 2 - 0.75)); b.box('dark', 0.42, 0.06, 0.6, sd * 1.32, 0.34, e * (len / 2 - 0.75)); }));
      // bogies (game convention: bogie centres at ±(len/2 - 2.6), axles ±1.05)
      const bz = len / 2 - 2.6, axl = [-1.05, 1.05];
      [-1, 1].forEach(e => bogie(b, fam === 'lhb' ? 'lhb' : 'icf', e * bz, axl));
      couplers(b, len, fam === 'lhb' ? 'cbc' : 'screw', null);
      const wheels = wheelsetsFor(len, [-bz - 1.05, -bz + 1.05, bz - 1.05, bz + 1.05], 0.46, fam === 'lhb');
      const mats = { S: sideMat(sTex, true), S2: colMat(L.body), roof: colMat(L.roof || '#7a838d', 22), roofDet: M.roofGrey, end: colMat(L.body), bellows: M.bellows, dark: M.dark, under: M.under, steel: M.steel, bogie: M.bogie, spring: fam === 'lhb' ? M.dark : M.spring };
      return { bag: b, mats, wheels, tail: true, kind: 'coach' };
    }

    // locomotive cab end: lower vertical panel + raked windscreen (boxcab / modern); returns the end ring for the cap
    function cabEnd(b, half, zFace, e, rake, matKeys) {
      const ringA = fullRing(half, zFace - e * 0.55);
      const ringB = ringA.map(P => { const y = P[1]; const back = y > 2.55 ? (y - 2.55) * rake : 0; return [P[0] * (y > 3.5 ? 0.985 : 1), y, zFace - e * back]; });
      const rings = e > 0 ? [ringA, ringB] : [ringB, ringA];
      const yt = sideTop(half);
      skin(b, rings, (r, i) => (ringA[i][1] + ringA[i + 1][1]) / 2 <= yt + 1e-6 ? 'S' : 'roof', (ri, pi, P) => [0.5, 0.5], (t) => t === 'S' ? matKeys.sideCol : matKeys.roof);
      return ringB;
    }
    function frontDetails(b, len, e, opts) {
      const z = e * len / 2;
      const hide = 'H_';   // keys with this prefix become cabHide meshes
      // headlights (twin, lower) + roof headlight + markers, wipers, handrails, pilot
      [-0.68, 0.68].forEach(x => { b.box(hide + 'dark', 0.42, 0.34, 0.12, x, 1.58, z + e * 0.05); b.sph(hide + 'lamp', 0.13, x, 1.58, z + e * 0.1); });
      [-1.0, 1.0].forEach(x => b.sph(hide + 'marker', 0.06, x, 2.25, z + e * 0.04));
      b.cyl(hide + 'dark', 0.23, 0.14, 0, opts.roofLampY, z - e * 0.12, 'z', 12); b.cyl(hide + 'lamp', 0.17, 0.05, 0, opts.roofLampY, z - e * 0.04, 'z', 12);
      [-0.55, 0.55].forEach(x => b.box(hide + 'dark', 0.035, 0.7, 0.03, x, 2.95, z - e * (opts.rake ? 0.2 : 0.02), opts.rake ? -e * 0.3 : 0, 0, 0.5));
      [-1.32, 1.32].forEach(x => b.cyl(hide + 'steel', 0.03, 1.3, x, 2.15, z + e * 0.1, 'y', 6));
      // pilot (cow-catcher) + buffer beam handled by couplers()
      b.box('dark', 2.6, 0.42, 0.26, 0, 0.58, z + e * 0.02, e * 0.35);
      b.box('dark', 0.08, 0.5, 0.5, -0.9, 0.62, z - e * 0.12); b.box('dark', 0.08, 0.5, 0.5, 0.9, 0.62, z - e * 0.12);
    }
    function roofEquipment(b, len, roofY, electric) {
      if (electric) {
        [-0.45, 0.45].forEach(x => { b.cyl('insulator', 0.09, 0.32, x, roofY + 0.15, len * 0.25 - 1.3, 'y', 8); b.cyl('insulator', 0.09, 0.32, x, roofY + 0.15, -len * 0.25 + 1.3, 'y', 8); });
        b.cyl('steel', 0.035, len * 0.5, 0, roofY + 0.32, 0, 'z', 6);
        b.box('locoRoof', 1.7, 0.3, len * 0.28, 0, roofY + 0.06, -len * 0.04);
        b.cyl('dark', 0.18, 0.5, 0.55, roofY + 0.2, -len * 0.08, 'y', 10);   // circuit breaker
        // second (lowered) pantograph, static
        b.box('red', 1.3, 0.12, 1.4, 0, roofY + 0.06, -len * 0.25);
        b.box('dark', 0.06, 0.06, 1.3, -0.4, roofY + 0.2, -len * 0.25, 0, 0, 0); b.box('dark', 0.06, 0.06, 1.3, 0.4, roofY + 0.2, -len * 0.25);
        b.box('steel', 1.7, 0.06, 0.14, 0, roofY + 0.28, -len * 0.25 + 0.5);
      }
      for (let h = 0; h < 3; h++) b.add('steel', U.cone, mtx(-0.3 + h * 0.3, roofY + 0.12, len / 2 - 1.4, 0.16, 0.5, 0.16, Math.PI / 2 - 0.14, 0, 0));
    }
    function electricLocoBag(def, liv, len) {
      const b = new Bag();
      const L = LIV[liv];
      const half = def.body === 'boxcab' ? PROF.boxcab : PROF.modern;
      const sTex = locoSideTex(def, liv, len, 'loco');
      const rake = def.body === 'boxcab' ? 0.16 : def.body === 'modern' ? 0.28 : 0.3;
      if (def.body === 'aero') {
        // WAP-5 streamlined nose: sections narrowing / lowering over 3.2 m, raked windscreen on the nose skin
        const zN = len / 2 - 3.2;
        body(b, half, -len / 2 + 0.55, zN, { side: 'S', roof: 'roof' }, -len / 2, len / 2);
        const rings = [];
        for (let k = 0; k <= 6; k++) {
          const t = k / 6, zz = zN + t * 3.2;
          rings.push(fullRing(half, 0).map(P => {
            const y = P[1], up = (y - 0.95) / (3.98 - 0.95);
            const sx = 1 - 0.10 * t * t - 0.10 * Math.pow(t, 4) * up;
            const yy = 0.95 + (y - 0.95) * (1 - 0.42 * Math.pow(t, 2.2) * up);
            return [P[0] * sx, yy, zz - Math.pow(up, 1.6) * 1.6 * t * t];
          }));
        }
        const nTex = frontTex(def, liv, 'aero');
        skin(b, rings, () => 'N', (ri, pi, P) => [(P[0] + 1.45) / 2.9, (P[1] - 0.95) / (3.98 - 0.95)], () => 'N');
        cap(b, 'F', rings[6], 1, 0.95, 3.98);
        // rear cab (flat-ish)
        const rB = cabEnd(b, half, -len / 2, -1, 0.16, { sideCol: 'S0', roof: 'roof' });
        cap(b, 'F', rB, -1, 0.95, 3.98);
        frontDetails(b, len - 0.3, 1, { roofLampY: 2.55, rake: true });
        frontDetails(b, len, -1, { roofLampY: 3.55, rake: true });
        roofEquipment(b, len - 2, 3.92, true);
        return finishLoco(b, def, liv, len, sTex, { N: texMat(nTex, 60), F: texMat(nTex, 60) }, 'BoBo', 3.92);
      }
      const zA = -len / 2 + 0.55, zB = len / 2 - 0.55;
      body(b, half, zA, zB, { side: 'S', roof: 'roof' }, -len / 2, len / 2);
      const fTex = frontTex(def, liv, def.body === 'boxcab' ? 'boxcab' : 'modern');
      const rF = cabEnd(b, half, len / 2, 1, rake, { sideCol: 'S0', roof: 'roof' });
      const rR = cabEnd(b, half, -len / 2, -1, rake, { sideCol: 'S0', roof: 'roof' });
      cap(b, 'F', rF, 1, 0.95, 3.98); cap(b, 'F', rR, -1, 0.95, 3.98);
      frontDetails(b, len, 1, { roofLampY: 3.55, rake: true }); frontDetails(b, len, -1, { roofLampY: 3.55, rake: true });
      // side grilles (3D frames over the painted louvres) and cab side handrails / steps
      [-1, 1].forEach(sd => {
        [-0.3, 0, 0.3].forEach(f => b.box('dark', 0.04, 0.9, len * 0.13, sd * 1.465, 2.85, f * len));
        [-1, 1].forEach(e => { b.cyl('steel', 0.03, 1.1, sd * 1.5, 2.1, e * (len / 2 - 0.9), 'y', 6); b.box('dark', 0.36, 0.06, 0.4, sd * 1.4, 0.75, e * (len / 2 - 0.9)); b.box('dark', 0.36, 0.06, 0.4, sd * 1.4, 0.45, e * (len / 2 - 0.9)); });
      });
      roofEquipment(b, len, 3.95, true);
      return finishLoco(b, def, liv, len, sTex, { F: texMat(fTex, 40) }, def.axles, 3.95);
    }
    function finishLoco(b, def, liv, len, sTex, extraMats, axles, roofY) {
      const L = LIV[liv];
      // underframe: fuel / transformer tank, air reservoirs, battery boxes
      b.box('under', 2.4, 0.5, len - 8.6, 0, 0.82, 0);
      b.box('dark', 2.2, 0.62, 2.8, 0, 0.66, 0);
      [-1, 1].forEach(sd => b.cyl('under', 0.2, 3.0, sd * 0.85, 0.7, len * 0.08, 'z', 10));
      couplers(b, len, 'screw', 'red');
      let axz, bk;
      if (axles === 'BoBo') { const bz = len / 2 - 3.6; axz = [-bz - 1.3, -bz + 1.3, bz - 1.3, bz + 1.3]; [-1, 1].forEach(e => bogie(b, 'loco2', e * bz, [-1.3, 1.3])); }
      else { const bz = len / 2 - 3.9; axz = [-bz - 1.9, -bz, -bz + 1.9, bz - 1.9, bz, bz + 1.9]; [-1, 1].forEach(e => bogie(b, 'loco3', e * bz, [-1.9, 0, 1.9])); }
      const wheels = wheelsetsFor(len, axz, 0.46, false);
      const mats = Object.assign({ S: sideMat(sTex, false), S0: colMat(L.body), roof: colMat(L.roof || '#6b7280', 24), locoRoof: M.locoRoof, red: M.red, dark: M.dark, under: M.under, steel: M.steel, insulator: M.insulator, bogie: M.bogie, spring: M.spring, lamp: lampMat, marker: markerMat }, extraMats);
      return { bag: b, mats, wheels, loco: true, panto: def.traction === 'electric', pantoY: roofY, pantoZ: len * 0.25, glowY: [1.58, 3.55], kind: 'loco' };
    }
    function hoodLocoBag(def, liv, len) {
      const b = new Bag();
      const L = LIV[liv], wide = def.body === 'hoodwide';
      const sTex = locoSideTex(def, liv, len, 'hood');
      // running board / walkway deck
      b.box('S0', 2.9, 0.3, len - 0.4, 0, 1.17, 0);
      b.box('dark', 2.92, 0.06, len - 0.4, 0, 1.33, 0);
      // cab position: WDM-3A cab ~1/4 from the front (short hood ahead), WDP-4 cab at the front (short nose)
      const cabLen = 2.8, cabZ1 = wide ? len / 2 - 1.6 : len / 2 - 3.6, cabZ0 = cabZ1 - cabLen;
      const hood = wide ? PROF.hoodW : PROF.hoodL;
      body(b, hood, -len / 2 + 0.7, cabZ0, { side: 'S', roof: 'roof' }, -len / 2, len / 2);
      cap(b, 'S0', fullRing(hood, -len / 2 + 0.7), -1, 1.32, 3.76);
      const C = body(b, PROF.cab, cabZ0, cabZ1, { side: 'S0', roof: 'roof' }, cabZ0, cabZ1);
      const fTex = frontTex(def, liv, 'hoodcab');
      cap(b, 'F', C.r1, 1, 1.32, 4.06); cap(b, 'S0', C.r0, -1, 1.32, 4.06);
      // short hood / nose
      const nose = wide ? [[-1.25, 1.32], [-1.25, 2.6], [-1.1, 2.85], [-0.7, 2.95], [0, 2.98]] : [[-1.0, 1.32], [-1.0, 3.0], [-0.92, 3.18], [-0.6, 3.27], [0, 3.3]];
      const nz1 = len / 2 - 0.35;
      body(b, nose, cabZ1, nz1, { side: 'S0', roof: 'roof' }, cabZ1, nz1);
      const nTex = frontTex(def, liv, 'hood');
      cap(b, 'N', fullRing(nose, nz1), 1, 1.32, 3.76);
      // cab windows (side) as glass panels
      [-1, 1].forEach(sd => b.box('glass', 0.02, 0.62, 1.3, sd * 1.405, 3.3, (cabZ0 + cabZ1) / 2));
      // walkway handrails + stanchions
      [-1, 1].forEach(sd => {
        b.cyl('steel', 0.025, len - 1.2, sd * 1.38, 2.25, 0, 'z', 6);
        for (let z = -len / 2 + 0.8; z < len / 2 - 0.5; z += 1.6) b.cyl('steel', 0.025, 0.9, sd * 1.38, 1.8, z, 'y', 6);
        [-1, 1].forEach(e => { b.box('dark', 0.5, 0.06, 0.42, sd * 1.25, 0.95, e * (len / 2 - 0.5)); b.box('dark', 0.5, 0.06, 0.42, sd * 1.25, 0.62, e * (len / 2 - 0.5)); });
      });
      // exhaust stack, radiator fans, dynamic brake grids
      const hoodTop = wide ? 3.9 : 3.76;
      b.cyl('dark', 0.22, 0.42, 0, hoodTop + 0.12, cabZ0 - 2.2, 'y', 10);
      for (let k = 0; k < (wide ? 3 : 2); k++) { b.cyl('dark', 0.55, 0.06, 0, hoodTop + 0.02, -len / 2 + 1.9 + k * 1.4, 'y', 16); b.cyl('steel', 0.08, 0.08, 0, hoodTop + 0.06, -len / 2 + 1.9 + k * 1.4, 'y', 8); }
      b.box('dark', wide ? 2.4 : 1.8, 0.12, 2.2, 0, hoodTop, -len * 0.08);
      // headlights: on the cab roof front (WDM) / nose (WDP) + markers ; rear headlight on the long hood end
      const hz = nz1 + 0.05;
      [-0.5, 0.5].forEach(x => { b.box('H_dark', 0.36, 0.3, 0.12, x, wide ? 2.6 : 2.95, hz); b.sph('H_lamp', 0.11, x, wide ? 2.6 : 2.95, hz + 0.05); });
      [-0.85, 0.85].forEach(x => b.sph('H_marker', 0.06, x, 1.75, hz));
      b.cyl('H_lamp', 0.16, 0.06, 0, 4.0, cabZ1 + 0.02, 'z', 12);
      [-0.5, 0.5].forEach(x => b.sph('lamp', 0.11, x, 3.3, -len / 2 + 0.66));
      b.box('dark', 2.6, 0.4, 0.26, 0, 0.6, len / 2 + 0.02, 0.35); b.box('dark', 2.6, 0.4, 0.26, 0, 0.6, -len / 2 - 0.02, -0.35);
      for (let h = 0; h < 2; h++) b.add('steel', U.cone, mtx(-0.18 + h * 0.36, 4.12, cabZ0 + 0.4, 0.14, 0.45, 0.14, Math.PI / 2 - 0.14, 0, 0));
      const r = finishLoco(b, def, liv, len, sTex, { F: texMat(fTex, 40), N: texMat(nTex, 30), glass: glassMat }, def.axles, 3.9);
      r.glowY = [wide ? 2.6 : 2.95, 4.0]; r.glowZ = hz; r.roofGlowZ = cabZ1 + 0.05;
      return r;
    }
    function steamBag(def, liv, len) {
      const b = new Bag();
      const L = LIV[liv];
      // frame & running board
      b.box('dark', 1.3, 0.5, len - 0.6, 0, 1.0, 0);   // plate frames run inside the wheels
      [-1, 1].forEach(sd => b.box('S0', 0.5, 0.06, len * 0.55, sd * 1.25, 1.62, len * 0.12));
      // boiler, smokebox, chimney, domes
      const zb0 = -1.2, zb1 = len / 2 - 2.0;
      b.cyl('S0', 0.86, zb1 - zb0, 0, 2.55, (zb0 + zb1) / 2, 'z', 20);
      [0.25, 0.5, 0.75].forEach(f => b.cyl('brass', 0.875, 0.06, 0, 2.55, zb0 + (zb1 - zb0) * f, 'z', 20));
      b.cyl('dark', 0.92, 1.4, 0, 2.55, zb1 + 0.7, 'z', 20);
      b.cyl('dark', 0.78, 0.08, 0, 2.55, zb1 + 1.42, 'z', 20);
      b.sph('H_lamp', 0.14, 0, 3.62, zb1 + 1.3);
      b.cyl('dark', 0.26, 0.9, 0, 3.75, zb1 + 0.55, 'y', 12);
      b.cyl('brass', 0.3, 0.42, 0, 3.55, zb0 + (zb1 - zb0) * 0.5, 'y', 12); b.sph('brass', 0.3, 0, 3.76, zb0 + (zb1 - zb0) * 0.5);
      b.cyl('S0', 0.28, 0.32, 0, 3.5, zb0 + (zb1 - zb0) * 0.25, 'y', 12); b.sph('S0', 0.28, 0, 3.66, zb0 + (zb1 - zb0) * 0.25);
      [-1, 1].forEach(sd => b.cyl('dark', 0.32, 1.0, sd * 1.0, 1.25, zb1 + 0.3, 'z', 12));   // cylinders
      // cab
      const c0 = zb0 - 2.4, c1 = zb0;
      // cab shell is cabHide: the I09 steam cab interior supplies its own walls, spectacle glasses and roof
      [-1, 1].forEach(sd => b.box('H_S', 0.08, 2.4, c1 - c0, sd * 1.36, 2.55, (c0 + c1) / 2));
      b.box('H_S0', 2.8, 2.4, 0.08, 0, 2.55, c1);
      b.box('H_roof', 3.0, 0.1, c1 - c0 + 0.4, 0, 3.8, (c0 + c1) / 2);
      [-1, 1].forEach(sd => b.box('glass', 0.02, 0.6, 0.8, sd * 1.41, 3.05, (c0 + c1) / 2 + 0.3));
      // tender
      const t1 = c0 - 0.3, t0 = -len / 2 + 0.2;
      b.box('S', 2.8, 1.9, t1 - t0, 0, 2.3, (t0 + t1) / 2);
      b.box('dark', 2.6, 0.35, (t1 - t0) * 0.6, 0, 3.38, (t0 + t1) / 2 + 0.4);
      b.box('red', 2.9, 0.3, 0.16, 0, 1.06, len / 2 - 0.04);
      b.add('dark', U.box, mtx(0, 0.55, len / 2 + 0.15, 2.4, 0.5, 0.6, 0.6, 0, 0));
      couplers(b, len, 'screw', null);
      // wheels: leading 4-wheel truck, 3 coupled driving axles (r 0.86), trailing axle, tender 2×2
      const wh = [];
      [len / 2 - 1.3, len / 2 - 2.5].forEach(z => wh.push({ geo: wheelsetGeo(0.46, false), z, y: 0.46, rf: 1 }));
      [3.0, 1.2, -0.6].forEach(z => wh.push({ geo: wheelsetGeo(0.86, false), z: z - 0.4, y: 0.86, rf: 0.46 / 0.86 }));
      [-2.6].forEach(z => wh.push({ geo: wheelsetGeo(0.5, false), z, y: 0.5, rf: 0.46 / 0.5 }));
      [t0 + 0.9, t0 + 2.0, t1 - 2.0, t1 - 0.9].forEach(z => wh.push({ geo: wheelsetGeo(0.46, false), z, y: 0.46, rf: 1 }));
      [-1, 1].forEach(sd => b.box('steel', 0.06, 0.1, 3.8, sd * 0.98, 0.9, 0.8));   // coupling rods (static)
      const mats = { S: colMat(L.body, 30), S0: colMat(L.body, 40), roof: colMat('#1f2937'), red: M.red, dark: M.dark, steel: M.steel, glass: glassMat, brass: brassMat, lamp: lampMat };
      return { bag: b, mats, wheels: wh, loco: true, panto: false, glowY: [3.62, 3.62], glowZ: zb1 + 1.4, kind: 'loco', steam: true };
    }
    function unitBag(def, liv, len, cabEndDir) {
      // MU car (Vande / MEMU): LHB-type body; cab nose at the leading end when cabEndDir = ±1
      const L = LIV[liv];
      const aero = def.nose === 'aero', noseLen = cabEndDir ? (aero ? 2.6 : 0) : 0;
      const r = coachBag({ id: def.id, family: 'lhb', role: def.role, code: def.id === 'vande' ? 'C' : '', roof: def.id === 'vande' ? 'lhb_ac' : 'lhb_vent' }, liv, len, 0, cabEndDir || 0, noseLen);
      if (!cabEndDir) return r;
      const b = r.bag, e = cabEndDir;
      const fTex = frontTex({ id: def.id, name: def.name }, liv, def.nose === 'aero' ? 'aero' : 'modern');
      r.mats.F = texMat(fTex, 70);
      if (def.nose === 'aero') {
        const zN = e * (len / 2 - 0.06 - noseLen), rings = [];
        for (let k = 0; k <= 6; k++) {
          const t = k / 6;
          rings.push(fullRing(PROF.lhb, 0).map(P => {
            const y = P[1], up = (y - 0.95) / (4.22 - 0.95);
            const sx = 1 - 0.16 * t * t - 0.22 * Math.pow(t, 3) * up;
            const yy = 0.95 + (y - 0.95) * (1 - 0.5 * Math.pow(t, 1.8) * up);
            return [P[0] * sx, yy, zN + e * (t * noseLen - Math.pow(up, 1.4) * (noseLen - 0.4) * t * t)];
          }));
        }
        // the aero nose shell is cabHide: seen from the MU cab it is the back of the exterior skin (I09)
        skin(b, e > 0 ? rings : rings.slice().reverse(), () => 'H_F', (ri, pi, P) => [(P[0] + 1.45) / 2.9, (P[1] - 0.95) / (3.98 - 0.95)], () => 'H_F');
        cap(b, 'H_F', rings[6], e, 0.95, 4.22);
      } else {
        cap(b, 'F', fullRing(PROF.lhb, e * (len / 2 - 0.02)), e, 0.95, 4.22);
      }
      const fl = len - 0.12;
      frontDetails(b, fl, e, { roofLampY: aero ? 2.35 : 3.7, rake: aero });
      if (def.id === 'memu') { r.panto = true; r.pantoY = 4.2; r.pantoZ = -e * len * 0.15; }
      r.loco = true; r.tail = false; r.glowY = [1.58, aero ? 2.35 : 3.7]; r.glowZ = e * fl / 2; r.mats.lamp = lampMat; r.mats.marker = markerMat;
      return r;
    }
    function wagonBag(def, liv, len, variant) {
      const b = new Bag();
      const L = LIV[liv];
      const deckY = def.body === 'container' || def.body === 'flat' ? 1.18 : 1.05;
      // underframe + sole bars
      b.box('under', 2.4, 0.3, len - 0.6, 0, 0.92, 0);
      [-1, 1].forEach(sd => b.box('dark', 0.12, 0.36, len - 0.4, sd * 1.32, 0.96, 0));
      let matsX = {};
      if (def.body === 'open') {
        const sT = wagonSideTex(def, liv, len);
        const h0 = deckY, h1 = 3.2, z0 = -len / 2 + 0.25, z1 = len / 2 - 0.25;
        [-1, 1].forEach(sd => {
          // outer textured wall + inner plain wall
          const outer = new THREE.PlaneGeometry(z1 - z0, h1 - h0); outer.rotateY(sd * Math.PI / 2); outer.translate(sd * 1.42, (h0 + h1) / 2, 0);
          if (sd > 0) { const uv = outer.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i)); }
          b.raw('W', outer);
          b.box('Wi', 0.04, h1 - h0, z1 - z0, sd * 1.38, (h0 + h1) / 2, 0);
          for (let z = z0 + 0.6; z < z1; z += (z1 - z0) / 11) b.box('Wr', 0.08, h1 - h0, 0.1, sd * 1.45, (h0 + h1) / 2, z);
          b.box('Wr', 0.1, 0.1, z1 - z0, sd * 1.43, h1, 0);
        });
        [-1, 1].forEach(e => { b.box('Wi', 2.84, h1 - h0, 0.08, 0, (h0 + h1) / 2, e * (len / 2 - 0.29)); b.box('Wr', 2.9, 0.1, 0.12, 0, h1, e * (len / 2 - 0.29)); });
        b.box('Wi', 2.8, 0.05, z1 - z0, 0, h0 + 0.03, 0);
        if (def.load === 'coal') {
          // heaped coal: a lumpy displaced grid inside the walls
          const g = new THREE.PlaneGeometry(2.7, len - 0.75, 6, 18); g.rotateX(-Math.PI / 2);
          const p = g.attributes.position;
          for (let i = 0; i < p.count; i++) {
            const x = p.getX(i), z = p.getZ(i), edge = Math.min(1, (1.35 - Math.abs(x)) / 0.5, (len / 2 - 0.4 - Math.abs(z)) / 0.8);
            const n = Math.sin(x * 7.1 + z * 3.3) * 0.06 + Math.sin(z * 9.7 - x * 2.1) * 0.05;
            p.setY(i, 2.86 + Math.max(0, edge) * 0.32 + n);
          }
          g.computeVertexNormals(); b.raw('coal', g);
        }
        matsX = { W: texMat(sT, 8), Wi: colMat(L.body), Wr: colMat(L.body), coal: coalMat };
      } else if (def.body === 'covered') {
        const sT = wagonSideTex(def, liv, len);
        const B = body(b, PROF.covered, -len / 2 + 0.25, len / 2 - 0.25, { side: 'W', roof: 'roof' }, -len / 2 + 0.25, len / 2 - 0.25);
        cap(b, 'Wi', B.r0, -1, 1.05, 3.75); cap(b, 'Wi', B.r1, 1, 1.05, 3.75);
        [-1, 1].forEach(sd => { b.box('dark', 0.05, 0.06, len - 1.0, sd * 1.45, 3.3, 0); b.box('dark', 0.05, 0.06, len - 1.0, sd * 1.45, 1.15, 0); });
        matsX = { W: sideMat(sT, false), Wi: colMat(L.body), roof: colMat(L.roof) };
      } else if (def.body === 'tank') {
        b.box('dark', 2.2, 0.2, len - 1.0, 0, 1.15, 0);
        b.cyl('T', 1.25, len - 1.6, 0, 2.5, 0, 'z', 20);
        [-1, 1].forEach(e => b.sph('T', 1.25, 0, 2.5, e * (len / 2 - 0.8)));
        b.cyl('T', 0.45, 0.5, 0, 3.85, 0, 'y', 14); b.cyl('dark', 0.5, 0.06, 0, 4.12, 0, 'y', 14);
        b.box('Tb', 2.56, 0.3, len - 2.0, 0, 2.5, 0);
        [-1, 1].forEach(sd => { b.box('dark', 0.4, 0.05, len - 3, sd * 0.6, 3.72, 0); b.cyl('steel', 0.025, 1.6, sd * 0.42, 3.0, 0.9, 'y', 6); });
        [-1, 1].forEach(sd => b.box('Tw', 0.02, 0.5, 0.5, sd * 1.255, 2.5, len * 0.28, 0, 0, Math.PI / 4));
        matsX = { T: colMat(L.body, 40), Tb: colMat(L.band, 10), Tw: colMat('#dc2626') };
      } else {   // flat deck: containers (BLC) or steel coils (BRN)
        b.box('F', 2.6, 0.18, len - 0.4, 0, deckY, 0);
        if (def.body === 'container') {
          const ci = variant % 5, cj = (variant * 7 + 3) % 5;
          [[-1, ci], [1, cj]].forEach(([e, k]) => {
            const g = new THREE.BoxGeometry(2.44, 2.59, 6.1);
            b.raw('C' + k, g); b.p.get('C' + k)[b.p.get('C' + k).length - 1].m = mtx(0, deckY + 0.09 + 1.295, e * 3.3, 1, 1, 1);
            matsX['C' + k] = texMat(containerTex(k), 10);
          });
        } else if (def.load === 'coils') {
          [-4.2, -1.4, 1.4, 4.2].forEach(z => { b.cyl('coil', 0.75, 1.5, 0, deckY + 0.84, z, 'x', 20); b.box('dark', 1.6, 0.18, 0.9, 0, deckY + 0.18, z); });
          matsX.coil = mat('coilmat', () => new THREE.MeshStandardMaterial({ color: 0x8b9199, metalness: 0.8, roughness: 0.35 }));
        }
        matsX.F = colMat(L.body);
      }
      const bz = len / 2 - 2.3;
      [-1, 1].forEach(e => bogie(b, 'casnub', e * bz, [-0.9, 0.9]));
      couplers(b, len, 'cbc', null);
      const wheels = wheelsetsFor(len, [-bz - 0.9, -bz + 0.9, bz - 0.9, bz + 0.9], 0.46, false);
      const mats = Object.assign({ under: M.under, dark: M.dark, steel: M.steel, bogie: M.bogie, spring: M.spring }, matsX);
      return { bag: b, mats, wheels, tail: true, kind: 'wagon' };
    }

    // ------------------------------------------------------------------ templates & instances
    function template(id, liv, len, variant, cabEnd) {
      const key = id + '|' + liv + '|' + len + '|' + variant + '|' + cabEnd;
      let T = tplCache.get(key);
      if (T) return T;
      const def = byId.get(id);
      if (!def) throw new Error('unknown stock ' + id);
      let R;
      if (def.kind === 'coach') R = coachBag(def, liv, len, variant);
      else if (def.kind === 'wagon') R = wagonBag(def, liv, len, variant);
      else if (def.kind === 'unit') R = unitBag(def, liv, len, cabEnd);
      else if (def.body === 'steam') R = steamBag(def, liv, len);
      else if (def.body === 'hood' || def.body === 'hoodwide') R = hoodLocoBag(def, liv, len);
      else R = electricLocoBag(def, liv, len);
      const parts = [];
      R.bag.p.forEach((list, k) => {
        const hide = k.indexOf('H_') === 0, mk = hide ? k.slice(2) : k;
        const material = R.mats[mk];
        if (!material) throw new Error('no material ' + mk + ' for ' + id);
        const geo = ctx.mergeGeos(list); geo.computeBoundingSphere();
        parts.push({ geo, mat: material, hide, cast: !hide && mk !== 'lamp' && mk !== 'marker' });
      });
      R.bag.own.forEach(g => g.dispose());
      stats.partsIn += parts.length;
      const merged = (ctx.noColourMerge || (typeof location !== 'undefined' && /[?&]u2nomerge=1/.test(location.search))) ? parts : mergeColourParts(parts);
      stats.partsOut += merged.length;
      T = { parts: merged, wheels: R.wheels, R, key };
      tplCache.set(key, T); stats.templates++;
      return T;
    }
    // UPDATE-02 Phase I (draw calls): parts whose materials are colour-only and share a shading model with identical
    // parameters (Lambert / Phong shininess+specular / Standard metalness+roughness) are merged into ONE mesh with
    // per-vertex colour and a white clone of that material — the same shading, ~4 fewer draw calls per coach.
    // Textured, emissive, transparent and basic (lamp / marker / tail) materials stay separate; cab-hidden parts merge
    // only among themselves. The shared game materials (ctx.mats) are never modified at runtime.
    const _vcMats = new Map();
    function shadeKey(m) {
      if (!m || m.map || m.emissiveMap || m.alphaMap || m.envMap || m.transparent || m.opacity < 1 || m.vertexColors) return null;
      if (m.emissive && m.emissive.getHex() !== 0) return null;
      const tail = '|' + m.side + '|' + !!m.flatShading + '|' + !!m.wireframe;
      if (m.isMeshLambertMaterial) return 'L' + tail;
      if (m.isMeshPhongMaterial) return 'P|' + m.shininess + '|' + m.specular.getHex() + tail;
      if (m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial) return 'S|' + m.metalness + '|' + m.roughness + '|' + m.envMapIntensity + tail;
      return null;
    }
    function vcMat(key, src) {
      let m = _vcMats.get(key);
      if (!m) { m = src.clone(); m.color.set(0xffffff); m.vertexColors = true; m.name = 'u2vc|' + key; m.needsUpdate = true; _vcMats.set(key, m); }
      return m;
    }
    function mergeColourParts(parts) {
      const groups = new Map(), out = [];
      parts.forEach(P => {
        const k = shadeKey(P.mat);
        const ok = k && P.geo.attributes.position && P.geo.attributes.normal && !P.geo.index;
        if (!ok) { out.push(P); return; }
        const gk = (P.hide ? 'H' : 'V') + (P.cast ? 'c' : 'n') + k;
        let g = groups.get(gk); if (!g) groups.set(gk, g = { k, list: [] });
        g.list.push(P);
      });
      groups.forEach(g => {
        if (g.list.length < 2) { out.push(g.list[0]); return; }
        let n = 0; g.list.forEach(P => { n += P.geo.attributes.position.count; });
        const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
        let o = 0;
        g.list.forEach(P => {
          const a = P.geo.attributes, c = P.mat.color, cnt = a.position.count;
          pos.set(a.position.array, o * 3); nor.set(a.normal.array, o * 3);
          if (a.uv) uv.set(a.uv.array, o * 2);
          for (let i = 0; i < cnt; i++) { const j = (o + i) * 3; col[j] = c.r; col[j + 1] = c.g; col[j + 2] = c.b; }
          o += cnt;
          P.geo.dispose();
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        geo.computeBoundingSphere();
        const f = g.list[0];
        out.push({ geo, mat: vcMat(g.k, f.mat), hide: f.hide, cast: f.cast, mergedFrom: g.list.length });
      });
      return out;
    }
    // build a vehicle group. opts: { len, livery, flip (rear-facing loco), variant (container colours), cabEnd (±1 for MU cab cars), garland }
    function build(id, opts) {
      opts = opts || {};
      const def = byId.get(id);
      if (!def) throw new Error('unknown stock ' + id);
      const len = opts.len || def.len;
      const liv = opts.livery && LIV[opts.livery] ? opts.livery : def.livery;
      const variant = def.body === 'container' ? (opts.variant || 0) % 5 : 0;   // only container colours vary per car
      const T = template(id, liv, len, variant, opts.cabEnd || 0);
      const R = T.R;
      const grp = new THREE.Group();
      const holder = opts.flip ? new THREE.Group() : grp;
      if (opts.flip) { holder.rotation.y = Math.PI; grp.add(holder); }
      T.parts.forEach(P => {
        const m = new THREE.Mesh(P.geo, P.mat);
        m.castShadow = P.cast; m.receiveShadow = !P.hide;
        if (P.hide) m.userData.cabHide = true;
        holder.add(m);
      });
      const wheels = [];
      T.wheels.forEach(w => {
        const m = new THREE.Mesh(w.geo, M.wheel);
        m.position.set(0, w.y, w.z); m.userData.rf = opts.flip ? -w.rf : w.rf;   // rear-facing: spin sign follows travel
        holder.add(m); wheels.push(m);
      });
      grp.userData.wheels = wheels; grp.userData.wheelRot = 0;
      grp.userData.stockId = id; grp.userData.livery = liv; grp.userData.stockKind = def.kind;
      if (R.loco) {
        if (R.panto) {
          const pt = pantoTemplate(), pg = new THREE.Group();
          const base = new THREE.Mesh(pt.base, M.red), arm = new THREE.Mesh(pt.arm, M.dark), head = new THREE.Mesh(pt.head, M.steel);
          pg.add(base, arm, head); pg.position.set(0, R.pantoY || 3.95, R.pantoZ != null ? R.pantoZ : len * 0.25);
          holder.add(pg); grp.userData.panto = pg;
        }
        // headlight glow sprites (+ roof lamp glow) and the beam — exactly the v4.4 hooks
        const glows = [], gz = (R.glowZ != null ? R.glowZ : len / 2) + 0.15;
        const lampsY = R.glowY || [1.58, 3.55];
        [[-0.68, lampsY[0], 1.6], [0.68, lampsY[0], 1.6], [0, lampsY[1], 2.4]].forEach(([gx, gy, gs], i) => {
          const sp = new THREE.Sprite(ctx.headGlowMat);
          sp.position.set(gx, gy, i === 2 && R.roofGlowZ != null ? R.roofGlowZ + 0.1 : gz);
          sp.scale.set(gs, gs, 1); sp.userData.cabHide = true;
          holder.add(sp); glows.push(sp);
        });
        const beam = new THREE.Mesh(ctx.beamGeo, ctx.beamMat);
        beam.position.set(0, 2.2, gz + 0.15); beam.renderOrder = 3; holder.add(beam);
        grp.userData.headGlows = glows; grp.userData.beam = beam;
        if (opts.flip) { glows.forEach(g => { g.visible = false; }); beam.visible = false; }   // trailing cab: lamps off
        if (!R.steam) {
          const flashMat = new THREE.MeshBasicMaterial({ color: 0x451a03 });
          const fl = new THREE.Mesh(ctx.flashGeo, flashMat);
          fl.position.set(0, (R.pantoY || 3.95) + 0.05, len * 0.28 + (R.kind === 'coach' ? -len * 0.5 : 0));
          holder.add(fl); grp.userData.flashMat = flashMat;
        }
        if (opts.garland) {
          const garland = new THREE.Mesh(ctx.garlandGeo, ctx.garlandMat);
          garland.rotation.z = Math.PI; garland.position.set(0, 2.25, len / 2 + 0.08); garland.userData.cabHide = true; holder.add(garland);
        }
      }
      if (R.tail) {
        const t = new THREE.Mesh(ctx.tailGeo, tailMat); t.position.set(0, 1.45, -len / 2 - 0.04); holder.add(t);
        const tg = new THREE.Sprite(ctx.tailGlowMat); tg.position.set(0, 1.45, -len / 2 - 0.2); tg.scale.set(1.2, 1.2, 1); holder.add(tg);
      }
      stats.builds++;
      return grp;
    }
    // geometric facts for audits / the builder validation (no scene access)
    function facts(id, opts) {
      const def = byId.get(id); if (!def) return null;
      const T = template(id, (opts && opts.livery) || def.livery, (opts && opts.len) || def.len, 0, (opts && opts.cabEnd) || 0);
      const bb = new THREE.Box3(), tmp = new THREE.Box3();
      T.parts.forEach(P => { if (!P.geo.boundingBox) P.geo.computeBoundingBox(); tmp.copy(P.geo.boundingBox); bb.union(tmp); });
      return {
        id, kind: def.kind, len: (opts && opts.len) || def.len,
        bbox: { minX: bb.min.x, maxX: bb.max.x, minY: bb.min.y, maxY: bb.max.y, minZ: bb.min.z, maxZ: bb.max.z },
        wheels: T.wheels.map(w => ({ z: w.z, y: w.y, r: Math.round(0.46 / w.rf * 1000) / 1000 })),
        tris: T.parts.reduce((a, P) => a + P.geo.attributes.position.count / 3, 0) + T.wheels.reduce((a, w) => a + w.geo.attributes.position.count / 3, 0),
        meshes: T.parts.length + T.wheels.length
      };
    }
    return { build, facts, has: (id) => byId.has(id), get: (id) => byId.get(id), catalog: D, stats, templateCount: () => tplCache.size };
  }
  return { createRollingStock };
}));
