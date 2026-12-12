// =============================================================================
// Bharat Rail 3D — UPDATE-02 / I07 ENVIRONMENT  (classic script, loaded before core/legacy/game.js)
//
// Extends the EXISTING world generator (landscapeAt / hillHeightAt / buildWorldChunk /
// updateWorldChunks); it is not a second generator. game.js creates one instance with
// BR3D_U2.createEnvironment(ctx) and calls it from small hooks:
//   planWater(SEG_PLAN)       — buildSegPlan: river crossings (data: terrain-reference.json) + streams
//   ensureFinal()             — before terrain/chunks: truncate rivers at other lines/yards, plan ponds
//   applyCarve(x,z,y)         — hillHeightAt / fine terrain: channels, sandbanks, pond basins
//   hillFlat(x,z)             — hillHeightRaw: river valleys through the hills
//   coarsePrep/coarseLower    — coarse ground: lowered under deep channels (hidden by the valley strip)
//   tint(out,x,z)             — terrain vertex colours: sand, silt, mud banks
//   planDecor/buildDecor      — profile-driven landmarks (Jamshedpur works, colonies, apartments,
//                               markets, sal stands, boulders, mango groves, field patchwork …)
//   buildChunkWater           — bridges (slab / PSC girder / plate girder / steel truss), animated
//                               river ribbons, valley strips, ponds
// Everything is deterministic per segment key (mulberry32(hashStr(prefix + key))) and placed in the
// segment's CANONICAL frame (station ids in sorted order), so the camera, weather, graphics preset
// and driving direction never change what is generated.
// =============================================================================
(function () {
  'use strict';
  const U2 = window.BR3D_U2 = window.BR3D_U2 || {};

  U2.createEnvironment = function (ctx) {
    const THREE = ctx.THREE;
    const D = window.BR3D_U2_DATA || {};
    const PROF = {};
    ((D.envProfiles || {}).profiles || []).forEach(p => { PROF[p.bio] = p; });
    const RCLS = (D.terrainRef || {}).riverClasses || {};
    const RIVERS = (D.terrainRef || {}).rivers || [];
    const THEMES = {};
    ((D.landmarks || {}).themes || []).forEach(t => { THEMES[t.id] = t; });
    const BANK = -0.06;            // base ground level next to the line (hillHeightBase near the route)
    const GROUND_Y = -0.55;        // coarse ground mesh offset (groundMesh.position.y)
    const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
    const ss = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
    const P3 = new THREE.Vector3(), T3 = new THREE.Vector3(), R3 = new THREE.Vector3();

    let features = [];             // rivers + streams + ponds
    let big = [];                  // deep rivers (need coarse lowering + valley strip)
    const grid = new Map(); const GC = 250;
    let finalized = false, version = 0, coarseCell = 300;
    const coarseGrid = new Map();
    let coarseRef = null;          // { h: Float32Array (unlowered geometry y), c: Float32Array colours, seg, size, x0, z0, cell }
    const bridgeByS = new Map();
    const log = [];                // generation notes (truncations, rejections) for the report/tests
    const stats = { rivers: 0, streams: 0, ponds: 0, bridges: {}, truncated: 0, decor: {} };

    function profileAt(s) { const P = ctx.landscapeAt(s); return PROF[P.bio] || PROF.farm || { water: {}, vegetation: {}, agriculture: {}, settlement: {}, industry: {}, landmarks: [] }; }
    function canonS(plan, f) { return plan.rev ? plan.sB - f * plan.len : plan.sA + f * plan.len; }
    function key(gx, gz) { return (gx + 1048576) * 2097152 + (gz + 1048576); }   // exact numeric cell key (no string allocation in per-vertex lookups)
    function addToGrid(g, cell, F, x, z, r) {
      const x0 = Math.floor((x - r) / cell), x1 = Math.floor((x + r) / cell), z0 = Math.floor((z - r) / cell), z1 = Math.floor((z + r) / cell);
      for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
        const k = key(gx, gz); let a = g.get(k); if (!a) g.set(k, a = []);
        if (a[a.length - 1] !== F) a.push(F);
      }
    }

    // ------------------------------------------------------------------ river geometry
    function meander(F, t) { return F.A * Math.sin(6.2831853 * t / F.lam) * ss(Math.abs(t) / F.Dd); }
    function meanderD(F, t) { const h = 2; return (meander(F, t + h) - meander(F, t - h)) / (2 * h); }
    function centre(F, t, out) {
      const m = meander(F, t);
      out.x = F.cx + F.ax * t + F.nx * m; out.z = F.cz + F.az * t + F.nz * m; return out;
    }
    // channel profile for a river at (x,z); Infinity = untouched
    function carveRiver(F, x, z) {
      const dx = x - F.cx, dz = z - F.cz;
      const t = dx * F.ax + dz * F.az;
      if (t < -F.Ln || t > F.Lp) return Infinity;
      const ra = dx * F.nx + dz * F.nz;
      const m = meander(F, t), mp = meanderD(F, t);
      const r = Math.abs(ra - m) / Math.sqrt(1 + mp * mp);
      const e = ss((t >= 0 ? F.Lp - t : F.Ln + t) / F.taper);
      const hb = F.hb * (0.4 + 0.6 * e);
      if (r >= hb) return Infinity;
      const hw = F.hw * (0.25 + 0.75 * e);
      let y;
      if (r < hw) {
        y = F.wy - 0.15 - F.depth * (1 - (r / hw) * (r / hw));
        if (F.bars > 0 && r < hw * 0.88) {
          const n = ctx.fbm2(x / F.barS + F.seed, z / F.barS - F.seed, 2);
          const thr = 0.5 - F.bars * 0.13;
          if (n > thr) y = Math.max(y, F.wy + Math.min(0.32, (n - thr) * 3.2) - 0.02);
        }
      } else {
        // steep wet edge (shoreline at u≈0.04), then sand flats rising to the bank top
        const u = (r - hw) / (hb - hw);
        if (u < 0.1) y = F.wy - 0.15 + 0.4 * (u / 0.1);
        else { const v = (u - 0.1) / 0.9; y = F.wy + 0.25 + (BANK - F.wy - 0.25) * (0.22 * v + 0.78 * ss((v - 0.55) / 0.45)); }
      }
      return BANK - (BANK - y) * e;
    }
    const _riverQ = { r: 0, t: 0, e: 0 };   // callers read immediately; avoids one object per terrain vertex near water
    function riverR(F, x, z) {      // distance to the channel centreline (+ t) or null outside its length
      const dx = x - F.cx, dz = z - F.cz;
      const t = dx * F.ax + dz * F.az;
      if (t < -F.Ln || t > F.Lp) return null;
      const ra = dx * F.nx + dz * F.nz, m = meander(F, t), mp = meanderD(F, t);
      _riverQ.r = Math.abs(ra - m) / Math.sqrt(1 + mp * mp); _riverQ.t = t; _riverQ.e = ss((t >= 0 ? F.Lp - t : F.Ln + t) / F.taper);
      return _riverQ;
    }
    function pondRn(F, x, z) {
      const dx = x - F.x, dz = z - F.z, d = Math.hypot(dx, dz);
      if (d > F.r * 1.75) return Infinity;
      const a = Math.atan2(dz, dx);
      return d / (F.r * (1 + F.a1 * Math.sin(2 * a + F.p1) + F.a2 * Math.sin(3 * a + F.p2)));
    }
    function carvePond(F, x, z) {
      const rn = pondRn(F, x, z);
      if (rn >= 1.6) return Infinity;
      if (rn < 1) return F.wy - 0.12 - F.depth * (1 - rn * rn);
      if (rn < 1.3) return F.wy - 0.12 + (BANK + 0.3 - (F.wy - 0.12)) * ss((rn - 1) / 0.3);
      return BANK + 0.3 * (1 - ss((rn - 1.3) / 0.3));
    }
    function applyCarve(x, z, y) {
      if (!features.length) return y;
      const a = grid.get(key(Math.floor(x / GC), Math.floor(z / GC)));
      if (!a) return y;
      for (let i = 0; i < a.length; i++) {
        const F = a[i];
        if (F.kind === 'pond') { const c = carvePond(F, x, z); if (c !== Infinity) y = c; }
        else { const c = carveRiver(F, x, z); if (c < y) y = c; }
      }
      return y;
    }
    // water surface at (x,z) (for cameras / walking) or null
    function waterAt(x, z) {
      const a = grid.get(key(Math.floor(x / GC), Math.floor(z / GC)));
      if (!a) return null;
      for (const F of a) {
        if (F.kind === 'pond') { if (pondRn(F, x, z) < 1) return F.wy; }
        else { const q = riverR(F, x, z); if (q && q.r < F.hw * (0.25 + 0.75 * q.e) && carveRiver(F, x, z) < F.wy) return F.wy; }
      }
      return null;
    }
    // inside a river bed / pond basin (+ margin)?
    function wetAt(x, z, margin) {
      margin = margin || 0;
      const a = grid.get(key(Math.floor(x / GC), Math.floor(z / GC)));
      if (!a) return false;
      for (const F of a) {
        if (F.kind === 'pond') { const rn = pondRn(F, x, z); if (rn < 1.32 + margin / F.r) return true; }
        else { const q = riverR(F, x, z); if (q && q.r < F.hb * (0.4 + 0.6 * q.e) + margin) return true; }
      }
      return false;
    }
    // quick s-window test (track space) before converting items to world space
    function maybeWetS(s, pad) {
      for (const F of features) if (s > F.sLo - pad && s < F.sHi + pad) return true;
      return false;
    }
    function wetTrack(s, off, margin) {
      if (!maybeWetS(s, margin + 10)) return false;
      ctx.gp(clamp(s, 0, ctx.trackLen()), P3, T3, R3);
      return wetAt(P3.x + R3.x * off, P3.z + R3.z * off, margin);
    }
    function hillFlat(x, z) {
      let f = 1;
      for (let i = 0; i < big.length; i++) {
        const F = big[i];
        const dx = x - F.cx, dz = z - F.cz;
        const t = dx * F.ax + dz * F.az, ra = Math.abs(dx * F.nx + dz * F.nz);
        const tc = clamp(t, -F.Ln - F.M, F.Lp + F.M);
        const d = Math.max(0, ra - F.HWs) + Math.abs(t - tc);
        const g = ss((d - 2 * coarseCell) / 1500);
        if (g < f) f = g;
        if (f <= 0) return 0;
      }
      return f;
    }

    // ------------------------------------------------------------------ planning
    const BRIDGE_TYPES = ['bridge_slab', 'bridge_girder', 'bridge_plate', 'bridge_truss'];
    function makeRiver(plan, s, cls, name, id, rng) {
      const C = RCLS[cls]; if (!C) return null;
      ctx.gp(s, P3, T3, R3);
      let tx = T3.x, tz = T3.z; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      if (plan.rev) { tx = -tx; tz = -tz; }
      const th = (62 + rng() * 56) * Math.PI / 180;           // crossing angle 62°…118°
      const c = Math.cos(th), sn = Math.sin(th);
      const ax = tx * c - tz * sn, az = tx * sn + tz * c;
      const F = {
        kind: cls === 'stream' ? 'stream' : 'river', cls, name, id, s, plan: plan.key,
        cx: P3.x, cz: P3.z, ax, az, nx: -az, nz: ax, sin: Math.abs(sn),
        hw: C.waterW / 2 * (0.85 + rng() * 0.3), hb: 0, wy: C.waterY, depth: C.depth, bars: C.sandbars,
        A: (rng() < 0.5 ? -1 : 1) * C.waterW * (cls === 'major' ? 0.5 : cls === 'stream' ? 0.5 : 0.9) * (0.6 + rng() * 0.6),
        lam: (cls === 'major' ? 2600 : cls === 'medium' ? 1300 : cls === 'minor' ? 760 : 260) * (0.8 + rng() * 0.4),
        Ln: C.halfLen * (0.85 + rng() * 0.3), Lp: C.halfLen * (0.85 + rng() * 0.3),
        seed: rng() * 60, silt: cls === 'major' ? 1 : cls === 'medium' ? 0.6 : 0.3,
        typeRoll: rng()
      };
      F.hb = C.bedW / 2 * (0.9 + rng() * 0.2);
      F.barS = Math.max(40, F.hw * 0.7);
      F.Dd = F.hb + 140;
      F.taper = Math.min(380, Math.max(F.Ln, F.Lp) * 0.3);
      F.bedMin = F.wy - 0.15 - F.depth;
      // bridge type: data-driven by class + a seeded roll (varied concrete & steel)
      const r = F.typeRoll;
      F.bridgeType = cls === 'major' ? 'bridge_truss' : cls === 'medium' ? (r < 0.45 ? 'bridge_truss' : r < 0.75 ? 'bridge_girder' : 'bridge_plate')
        : cls === 'minor' ? (r < 0.6 ? 'bridge_girder' : 'bridge_plate') : 'bridge_slab';
      F.half = F.hb / F.sin + (cls === 'stream' ? 6 : 14);             // bridge half-length along the track
      F.avoid = F.half + 470 * Math.abs(Math.cos(th)) / Math.max(0.3, F.sin) + 220;
      F.sLo = s - F.avoid; F.sHi = s + F.avoid;
      return F;
    }
    // route sample grid (25 m) for self-proximity: the network is drawn compactly, so a river channel
    // must never reach ANOTHER part of the line (that line would have no bridge)
    let rGrid = new Map(); const RGC = 400;
    function buildRouteGrid() {
      rGrid = new Map();
      const L = ctx.trackLen();
      for (let t = 0; t <= L; t += 25) { ctx.gp(t, P3, T3, R3); const k = key(Math.floor(P3.x / RGC), Math.floor(P3.z / RGC)); let a = rGrid.get(k); if (!a) rGrid.set(k, a = []); a.push(t, P3.x, P3.z); }
    }
    function selfConflict(F, x, z, rad, crossWin) {
      const gx = Math.floor(x / RGC), gz = Math.floor(z / RGC), n = Math.ceil(rad / RGC);
      for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
        const a = rGrid.get(key(gx + i, gz + j)); if (!a) continue;
        for (let k = 0; k < a.length; k += 3) {
          if (Math.abs(a[k] - F.s) <= crossWin) continue;
          const dx = a[k + 1] - x, dz = a[k + 2] - z;
          if (dx * dx + dz * dz < rad * rad) return true;
        }
      }
      return false;
    }
    // how far the channel can run on each side before it meets another part of the line
    function reachOf(F) {
      const C = { x: 0, z: 0 }, crossWin = F.half + 220, rad = F.hb + 70;
      const out = {};
      if (selfConflict(F, F.cx, F.cz, rad, crossWin)) return { Ln: 0, Lp: 0 };
      [['Lp', 1], ['Ln', -1]].forEach(([side, sg]) => {
        let stop = F[side];
        for (let t = 25; t <= F[side]; t += 25) { centre(F, sg * t, C); if (selfConflict(F, C.x, C.z, rad, crossWin)) { stop = t - F.hb - 90; break; } }
        out[side] = stop;
      });
      return out;
    }
    function planWater(SEG_PLAN) {
      features = []; big = []; grid.clear(); coarseGrid.clear(); bridgeByS.clear(); log.length = 0;
      buildRouteGrid();
      finalized = false; version++;
      stats.rivers = 0; stats.streams = 0; stats.ponds = 0; stats.bridges = {}; stats.truncated = 0;
      const ST = ctx.stdef(), stations = ctx.stations();
      const xs = ctx.crossingsS(), robs = ctx.robS();
      // 1) collect candidates of every segment (canonical frame: fractions measured from the segment's
      //    alphabetically-first station, so a reversed journey yields identical candidates)
      const cands = [];
      SEG_PLAN.forEach((plan, i) => {
        plan.bridges = []; plan.bridge = null; plan.bigRiver = false;
        if (plan.key === 'solo' || !ST[i + 1]) return;
        const a = ST[i].id, b = ST[i + 1].id, first = plan.key.split('~')[0];
        const rng = ctx.mulberry32(ctx.hashStr('water:' + plan.key));
        const named = RIVERS.find(r => (r.edge[0] === a && r.edge[1] === b) || (r.edge[0] === b && r.edge[1] === a));
        if (named) cands.push({ plan, f: named.edge[0] === first ? named.at : 1 - named.at, cls: named.class, name: named.name, id: named.id });
        const prof = profileAt((plan.sA + plan.sB) / 2);
        const nS = Math.min(3, Math.floor((prof.water.streamsPerKm || 0) * plan.len / 1000 + rng()));
        for (let k = 0; k < nS; k++) cands.push({ plan, f: 0.14 + rng() * 0.72, cls: 'stream', name: 'Nala', id: 'stream:' + plan.key + ':' + k });
      });
      // 2) resolve conflicts in a direction-independent priority order: big rivers first, then by id
      const RANK = { major: 0, medium: 1, minor: 2, stream: 3 };
      cands.sort((p, q) => (RANK[p.cls] - RANK[q.cls]) || (p.id < q.id ? -1 : p.id > q.id ? 1 : 0));
      const DOWN = { major: ['major', 'medium', 'minor'], medium: ['medium', 'minor'], minor: ['minor'], stream: ['stream'] };
      {
        cands.forEach(cd => {
          const plan = cd.plan;
          let F = null, why = null, tries = 0;
          for (const cls of DOWN[cd.cls]) {
            for (const df of [0, 0.08, -0.08, 0.16, -0.16, 0.24, -0.24, 0.32, -0.32]) {
              const f = clamp(cd.f + df, 0.12, 0.88);
              const sC = canonS(plan, f);
              const G = makeRiver(plan, sC, cls, cd.name, cd.id, ctx.mulberry32(ctx.hashStr('river:' + cd.id + ':' + cls)));
              tries++;
              const need = G.half + (cls === 'stream' ? 380 : 650);
              why = null;
              if (sC - G.half < plan.sA + 300 || sC + G.half > plan.sB - 300) why = 'too close to a station';
              for (const st of stations) if (!why && Math.abs(sC - st.s) < need + st.p1 * 0.6) why = 'station ' + st.id;
              for (const x of xs) if (!why && Math.abs(sC - x) < G.half + 260) why = 'level crossing';
              for (const x of robs) if (!why && Math.abs(sC - x) < G.half + 300) why = 'road overbridge';
              if (!why && plan.tunSlot && Math.abs(sC - plan.tunSlot) < G.half + 720) why = 'tunnel slot';
              for (const H of features) if (!why && Math.abs(H.s - sC) < H.avoid * 0.6 + G.avoid * 0.6) why = 'other crossing';
              if (!why) {
                const rc = reachOf(G), minNeed = cls === 'stream' ? 260 : Math.max(420, 0.34 * (RCLS[cls].halfLen || 1000));
                if (Math.min(rc.Ln, rc.Lp) < minNeed) why = 'meets another part of the line';
                else { G.Ln = rc.Ln; G.Lp = rc.Lp; }
              }
              if (!why) { F = G; break; }
            }
            if (F) break;
          }
          if (!F) { log.push({ id: cd.id, rejected: why, tries }); return; }
          if (F.cls !== cd.cls || tries > 1) log.push({ id: cd.id, placed: F.cls, tries });
          if (cd.cls === 'major' && F.cls !== 'major') F.bridgeType = 'bridge_truss';   // a great river keeps its steel truss even where the channel had to be narrowed
          features.push(F);
          plan.bridges.push({ s: F.s, kind: F.bridgeType, F });
          if (!plan.bridge || F.cls !== 'stream') plan.bridge = { s: F.s, kind: F.bridgeType };
          if (F.wy < -0.6) plan.bigRiver = true;
          bridgeByS.set(F.s, F);
        });
      }
      features.sort((p, q) => p.s - q.s);
      return features.map(F => F.s);
    }
    function bridgeHalf(s) { const F = bridgeByS.get(s); return F ? F.half : 120; }
    function bridgeAvoid(s) { const F = bridgeByS.get(s); return F ? F.avoid : 260; }

    // truncate rivers where they would meet another part of the line, a yard, a branch line or a
    // station; plan ponds; build the spatial indexes. Runs once per route, after yards/corridors.
    function ensureFinal() {
      if (finalized) return false;
      finalized = true;
      const L = ctx.trackLen(), stations = ctx.stations();
      const C = { x: 0, z: 0 };
      features.forEach(F => {
        if (F.kind === 'pond') return;
        const crossWin = F.half + 260;
        ['Lp', 'Ln'].forEach(side => {
          const sg = side === 'Lp' ? 1 : -1;
          const L0 = F[side];
          let stop = L0;
          for (let t = 40; t <= L0; t += 20) {
            centre(F, sg * t, C);
            const rr = ctx.routeTrueDist(C.x, C.z);
            const sR = rr.u * L;
            const pad = F.hb + 60;
            let hit = false;
            if (rr.d < pad + 40 && Math.abs(sR - F.s) > crossWin) hit = true;
            if (!hit && rr.d < 480) {
              ctx.gp(clamp(sR, 0, L), P3, T3, R3);
              const l = (C.x - P3.x) * R3.x + (C.z - P3.z) * R3.z;
              if (Math.abs(sR - F.s) > crossWin && (ctx.corrFootAt(sR, l, pad) || ctx.inYardBand(sR, l, pad))) hit = true;
              if (!hit) for (const st of stations) if (Math.abs(sR - st.s) < st.p1 + pad && rr.d < pad + 120 && Math.abs(sR - F.s) > crossWin) { hit = true; break; }
              if (!hit && ctx.reliefAt && Math.abs(sR - F.s) > crossWin && ctx.reliefAt(sR, l) > 1.5) hit = true;
            }
            if (hit) { stop = Math.max(60, t - F.hb - 80); break; }
          }
          if (stop < L0) { F[side] = stop; stats.truncated++; log.push({ id: F.id, truncated: side, to: Math.round(stop) }); }
        });
        F.taper = Math.min(F.taper, Math.max(60, Math.min(F.Ln, F.Lp) * 0.45));
        // s-range over which this channel lies inside the detailed band (crossings at 62–118° run far
        // along the line) — used by maybeWetS / wetTrack early-outs
        for (let t = -F.Ln; t <= F.Lp + 1e-6; t += 30) {
          centre(F, t, C);
          const rr = ctx.routeTrueDist(C.x, C.z);
          if (rr.d < 520 + F.hb) { const sR = rr.u * L; F.sLo = Math.min(F.sLo, sR - F.hb - 30); F.sHi = Math.max(F.sHi, sR + F.hb + 30); }
        }
      });
      // ponds (village tanks / pokhar) on flat land inside the detailed terrain band
      const SEG = ctx.segPlans().slice().sort((p, q) => (p.key < q.key ? -1 : p.key > q.key ? 1 : 0));   // direction-independent order
      SEG.forEach(plan => {
        if (plan.key === 'solo') return;
        const prof = profileAt((plan.sA + plan.sB) / 2);
        const rate = prof.water.pondsPerKm || 0;
        if (rate <= 0) return;
        const rng = ctx.mulberry32(ctx.hashStr('pond:' + plan.key));
        const want = Math.floor(rate * plan.len / 1000 + rng());
        const roadSide = ctx.roadSide(plan);
        let made = 0;
        for (let k = 0; k < want * 4 && made < want; k++) {
          const f = 0.06 + rng() * 0.88, sideR = rng() < 0.5 ? 1 : -1, dOff = 60 + rng() * 330;
          const r = (16 + rng() * 22) * (prof.bio === 'mithila' ? 1.2 : 1), a1 = 0.08 + rng() * 0.14, a2 = rng() * 0.1, p1 = rng() * 6.28, p2 = rng() * 6.28;
          const s = canonS(plan, f), off = (plan.rev ? -sideR : sideR) * dOff;
          const R17 = r * 1.75;
          if (Math.abs(off) + R17 > 440 || Math.abs(off) < 38 + R17) continue;
          let bad = false;
          for (const st of stations) if (Math.abs(s - st.s) < st.p1 * 0.7 + R17 + 20) { bad = true; break; }
          if (bad || ctx.inYardBand(s, off, R17 + 6) || ctx.corrFootAt(s, off, R17 + 6)) continue;
          if (roadSide && Math.abs(off - roadSide * 118) < R17 + 10) continue;
          if (ctx.crossingsS().some(x => Math.abs(s - x) < R17 + 40) || ctx.robS().some(x => Math.abs(s - x) < R17 + 60)) continue;
          if (ctx.reliefBlocks(s, off, R17 + 30)) continue;
          ctx.gp(clamp(s, 0, L), P3, T3, R3);
          const x = P3.x + R3.x * off, z = P3.z + R3.z * off;
          if (features.some(G => G.kind === 'pond' ? Math.hypot(G.x - x, G.z - z) < (G.r + r) * 1.8 + 12 : (riverR(G, x, z) || { r: 1e9 }).r < G.hb + R17 + 20)) continue;
          if (features.some(G => G.kind !== 'pond' && Math.abs(G.s - s) < G.half + R17 + 30)) continue;
          // the near-route band is flat (hillHeightBase = BANK within 460 m) — make sure the true route distance agrees
          const rr = ctx.routeTrueDist(x, z);
          if (rr.d < 38 + R17 || rr.d + R17 > 445) continue;
          features.push({ kind: 'pond', id: 'pond:' + plan.key + ':' + made, plan: plan.key, s, off, x, z, r, a1, a2, p1, p2, wy: -0.4, depth: 1.1 + rng() * 0.5, sLo: s - R17 - 5, sHi: s + R17 + 5 });
          made++;
        }
      });
      // spatial index (carve footprint)
      grid.clear(); big = [];
      const tmp = { x: 0, z: 0 };
      features.forEach(F => {
        if (F.kind === 'pond') { addToGrid(grid, GC, F, F.x, F.z, F.r * 1.75 + 2); stats.ponds++; return; }
        if (F.kind === 'stream') stats.streams++; else stats.rivers++;
        stats.bridges[F.bridgeType] = (stats.bridges[F.bridgeType] || 0) + 1;
        for (let t = -F.Ln; t <= F.Lp + 1e-6; t += 40) { centre(F, t, tmp); addToGrid(grid, GC, F, tmp.x, tmp.z, F.hb + 45); }
        if (F.wy < -0.6) big.push(F);
      });
      coarseCell = ctx.coarseCell();
      big.forEach(F => { F.M = 2.84 * coarseCell + 30; F.HWs = Math.abs(F.A) + F.hb + F.M; F.Rl = F.hb + 1.42 * coarseCell + 12; });
      coarseGrid.clear();
      big.forEach(F => { for (let t = -F.Ln; t <= F.Lp + 1e-6; t += 60) { centre(F, t, tmp); addToGrid(coarseGrid, 400, F, tmp.x, tmp.z, F.Rl + 60); } });
      version++;
      return true;
    }

    // ------------------------------------------------------------------ coarse ground
    function coarsePrep(cell) { coarseCell = cell; big.forEach(F => { F.M = 2.84 * cell + 30; F.HWs = Math.abs(F.A) + F.hb + F.M; F.Rl = F.hb + 1.42 * cell + 12; }); }
    function coarseLower(x, z, yGeom) {
      const a = coarseGrid.get(key(Math.floor(x / 400), Math.floor(z / 400)));
      if (!a) return yGeom;
      for (const F of a) {
        const q = riverR(F, x, z);
        if (q && q.r < F.Rl) yGeom = Math.min(yGeom, F.bedMin - 0.6 - GROUND_Y);
      }
      return yGeom;
    }
    function setCoarseRef(ref) { coarseRef = ref; }
    // exact surface of the UNLOWERED coarse mesh (same triangle split as THREE.PlaneGeometry)
    function coarseRefAt(x, z, colOut) {
      const R = coarseRef; if (!R) return GROUND_Y;
      const fx0 = (x - R.x0) / R.cell, fz0 = (z - R.z0) / R.cell;
      const ix = clamp(Math.floor(fx0), 0, R.seg - 1), iz = clamp(Math.floor(fz0), 0, R.seg - 1);
      const fx = clamp(fx0 - ix, 0, 1), fz = clamp(fz0 - iz, 0, 1);
      const W = R.seg + 1;
      const a = ix + W * iz, b = ix + W * (iz + 1), c = ix + 1 + W * (iz + 1), d = ix + 1 + W * iz;
      let wa, wb, wc, wd;
      if (fx + fz <= 1) { wa = 1 - fx - fz; wd = fx; wb = fz; wc = 0; }
      else { wc = fx + fz - 1; wb = 1 - fx; wd = 1 - fz; wa = 0; }
      if (colOut) {
        const C = R.c;
        colOut.r = C[a * 3] * wa + C[b * 3] * wb + C[c * 3] * wc + C[d * 3] * wd;
        colOut.g = C[a * 3 + 1] * wa + C[b * 3 + 1] * wb + C[c * 3 + 1] * wc + C[d * 3 + 1] * wd;
        colOut.b = C[a * 3 + 2] * wa + C[b * 3 + 2] * wb + C[c * 3 + 2] * wc + C[d * 3 + 2] * wd;
      }
      return R.h[a] * wa + R.h[b] * wb + R.h[c] * wc + R.h[d] * wd + GROUND_Y;
    }

    // ------------------------------------------------------------------ colours
    // vertex colours MULTIPLY the shared mid-green grass texture (#5f7f45), so the targets
    // (sand #c8b48c, wet sand #8c7a5c, mud #6b5a40, silt #a09c74, bed #4f4636) are divided by it
    const _gt = [0x5f / 255, 0x7f / 255, 0x45 / 255];
    const _lift = (hex) => { const c = new THREE.Color(hex); c.r /= _gt[0]; c.g /= _gt[1]; c.b /= _gt[2]; return c; };
    const SAND = _lift(0xc8b48c), WETSAND = _lift(0x8c7a5c), MUD = _lift(0x6b5a40), SILT = _lift(0xa09c74), BED = _lift(0x4f4636);
    function tint(out, x, z) {
      const a = grid.get(key(Math.floor(x / GC), Math.floor(z / GC)));
      if (!a) return out;
      for (const F of a) {
        if (F.kind === 'pond') {
          const rn = pondRn(F, x, z);
          if (rn < 1) out.lerp(BED, 0.8);
          else if (rn < 1.3) out.lerp(MUD, 0.55 * (1 - ss((rn - 1.15) / 0.15)));
          continue;
        }
        const q = riverR(F, x, z); if (!q) continue;
        const hb = F.hb * (0.4 + 0.6 * q.e), hw = F.hw * (0.25 + 0.75 * q.e);
        if (q.r < hw) out.lerp(carveRiver(F, x, z) > F.wy ? SAND : BED, 0.85 * q.e);
        else if (q.r < hb) { const u = (q.r - hw) / (hb - hw); out.lerp(u < 0.12 ? WETSAND : SAND, (0.85 - 0.5 * ss((u - 0.7) / 0.3)) * q.e); }
        else if (q.r < hb + 160 && F.kind !== 'stream') out.lerp(SILT, 0.28 * (1 - (q.r - hb) / 160) * q.e);
      }
      return out;
    }

    // ------------------------------------------------------------------ shared materials
    let M = null;
    function mats() {
      if (M) return M;
      const base = ctx.mats();
      const wTex = (() => {
        const c = document.createElement('canvas'); c.width = c.height = 256;
        const g = c.getContext('2d');
        g.fillStyle = '#6f8d93'; g.fillRect(0, 0, 256, 256);
        const r = ctx.mulberry32(77);
        for (let i = 0; i < 900; i++) {
          const x = r() * 256, y = r() * 256, w = 6 + r() * 30, a = 0.05 + r() * 0.12;
          g.strokeStyle = r() < 0.5 ? `rgba(220,235,240,${a})` : `rgba(40,60,70,${a})`;
          g.lineWidth = 1 + r() * 1.5;
          g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + w / 2, y + (r() - 0.5) * 3, x + w, y); g.stroke();
        }
        const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
      })();
      const pTex = wTex.clone(); pTex.needsUpdate = true; pTex.wrapS = pTex.wrapT = THREE.RepeatWrapping;
      const windowTex = null; void windowTex;
      M = {
        river: new THREE.MeshPhongMaterial({ color: 0xffffff, map: wTex, vertexColors: true, specular: 0x26302e, shininess: 40 }),
        pond: new THREE.MeshPhongMaterial({ color: 0xffffff, map: pTex, vertexColors: true, specular: 0x1e2826, shininess: 30 }),
        terrain: new THREE.MeshLambertMaterial({ map: ctx.grassTex(), vertexColors: true, polygonOffset: true, polygonOffsetFactor: 2.0, polygonOffsetUnits: 6 }),
        concrete: base.concrete, concreteDark: new THREE.MeshLambertMaterial({ color: 0x8d8a82 }),
        steelGrey: new THREE.MeshLambertMaterial({ color: 0x7f8a92 }), steelRed: new THREE.MeshLambertMaterial({ color: 0x8a3b2c }),
        steelDark: new THREE.MeshLambertMaterial({ color: 0x3d4247 }), masonry: new THREE.MeshLambertMaterial({ color: 0x9c8f7c }),
        rust: new THREE.MeshLambertMaterial({ color: 0x7a4a32 }), brick: base.brick, galv: base.galv, glass: base.glass,
        walls: base.walls, awn: base.awn, crops: base.crops, mud: base.mud, hay: base.hay,
        road: new THREE.MeshLambertMaterial({ color: 0x55534f, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
        roof: new THREE.MeshLambertMaterial({ color: 0xa04a32 }), slab: new THREE.MeshLambertMaterial({ color: 0xb9b3a6 }),
        win: new THREE.MeshLambertMaterial({ color: 0x2c3a46 }), coal: new THREE.MeshLambertMaterial({ color: 0x242424 }),
        chimneyW: new THREE.MeshLambertMaterial({ color: 0xe9e4da }), chimneyR: new THREE.MeshLambertMaterial({ color: 0xb4352a }),
        fallow: new THREE.MeshLambertMaterial({ color: 0x8e5a3a, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
        rock: new THREE.MeshLambertMaterial({ color: 0xffffff }), leaf: base.leaf, bark: base.bark,
        tile: new THREE.MeshLambertMaterial({ color: 0x9b4a2e }), mudWall: new THREE.MeshLambertMaterial({ color: 0xa88a62 }),
        wTex, pTex
      };
      M.cropsFlat = base.crops.map(m => { const c = m.clone(); c.polygonOffset = true; c.polygonOffsetFactor = -1; c.polygonOffsetUnits = -2; return c; });
      return M;
    }
    const UB = new THREE.BoxGeometry(1, 1, 1);
    const UC = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
    const UC6 = new THREE.CylinderGeometry(0.5, 0.5, 1, 6);
    const UCONE = new THREE.ConeGeometry(0.5, 1, 10);
    const UDOME = new THREE.SphereGeometry(0.5, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    const UPRISM = (() => { const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 3); g.rotateZ(Math.PI / 2); g.rotateY(Math.PI / 2); return g; })();
    const UPLANE = (() => { const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2); return g; })();
    const UTOWER = (() => {   // cooling tower (hyperboloid lathe)
      const pts = []; for (let i = 0; i <= 10; i++) { const y = i / 10; pts.push(new THREE.Vector2(0.5 - 0.17 * Math.sin(Math.PI * Math.pow(y, 0.8)) , y - 0.5)); }
      return new THREE.LatheGeometry(pts, 16);
    })();
    const _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _v = new THREE.Vector3(), _s = new THREE.Vector3();
    function put(lists, geo, mat, x, y, z, sx, sy, sz, yaw, pitch, roll) {
      let a = lists.get(mat); if (!a) lists.set(mat, a = []);
      _e.set(pitch || 0, yaw || 0, roll || 0, 'YXZ'); _q.setFromEuler(_e);
      a.push({ geo, m: new THREE.Matrix4().compose(_v.set(x, y, z), _q, _s.set(sx, sy, sz)) });
    }
    function flush(lists, group, disposables, castShadow) {
      lists.forEach((arr, mat) => {
        if (!arr.length) return;
        const g = ctx.mergeGeos(arr);
        const mesh = new THREE.Mesh(g, mat);
        mesh.castShadow = castShadow !== false; mesh.receiveShadow = true;
        mesh.userData.noMerge = true;
        group.add(mesh); disposables.push(g);
      });
      lists.clear();
    }

    // ------------------------------------------------------------------ bridges
    // Built in the CANONICAL frame (flip = plan.rev: axes rotated by π, lane offsets negated, spans counted
    // from the canonical end) so the same physical bridge is generated whichever way the journey runs.
    // The deck still spans the lanes that exist on this journey (MAIN_DN is journey-relative — see report).
    function buildBridge(F, group, disp, flip) {
      const m = mats(), lists = new Map();
      const L = ctx.trackLen(), g = flip ? -1 : 1;
      const offs = ctx.laneOffsetsAt(F.s).map(o => o * g).sort((a, b) => a - b);
      const lo = Math.min.apply(null, offs.concat([-5.2 * g, 0])), hi = Math.max.apply(null, offs.concat([-5.2 * g, 0]));
      const sA = F.s - F.half, sB = F.s + F.half, Lb = sB - sA;
      const type = F.bridgeType;
      const spanLen = type === 'bridge_truss' ? 62 : type === 'bridge_girder' ? 30 : type === 'bridge_plate' ? 24 : Math.min(24, Lb);
      const nSp = Math.max(1, Math.round(Lb / spanLen));
      const steel = (F.typeRoll * 7) % 1 < 0.6 ? m.steelGrey : m.steelRed;
      const lc = (lo + hi) / 2, wd = hi - lo + 6.0;
      const ryRiver = Math.atan2(F.ax, F.az);
      const A = new THREE.Vector3(), B = new THREE.Vector3(), RA = new THREE.Vector3(), RB = new THREE.Vector3();
      const at = (s, off, out, rOut) => { ctx.gp(clamp(s, 0, L), out, T3, rOut); rOut.x *= g; rOut.z *= g; out.x += rOut.x * off; out.z += rOut.z * off; return out; };
      for (let k = 0; k < nSp; k++) {
        const s0 = flip ? sB - (k / nSp) * Lb : sA + (k / nSp) * Lb, s1 = flip ? sB - ((k + 1) / nSp) * Lb : sA + ((k + 1) / nSp) * Lb;
        at(s0, lc, A, RA); at(s1, lc, B, RB);
        const len = Math.hypot(B.x - A.x, B.z - A.z), yaw = Math.atan2(B.x - A.x, B.z - A.z);
        const mx = (A.x + B.x) / 2, mz = (A.z + B.z) / 2, rx = (RA.x + RB.x) / 2, rz = (RA.z + RB.z) / 2;
        const side = (o) => [mx + rx * o, mz + rz * o];
        if (type === 'bridge_truss') {
          put(lists, UB, m.concreteDark, mx, -0.75, mz, wd, 0.7, len + 0.05, yaw);                 // deck slab
          const np = 8, H = 7.4;
          [lo - 2.4, hi + 2.4].forEach(o0 => {
            const o = o0 - lc, [px, pz] = side(o);
            put(lists, UB, steel, px, -0.35, pz, 0.55, 1.1, len, yaw);                               // bottom chord
            put(lists, UB, steel, px, H, pz, 0.6, 0.65, len * 0.86, yaw);                           // top chord
            for (let p = 0; p <= np; p++) {
              const f = p / np - 0.5, cx = px + Math.sin(yaw) * f * len, cz = pz + Math.cos(yaw) * f * len;
              const end = p === 0 || p === np;
              if (!end) put(lists, UB, steel, cx, H / 2, cz, 0.4, H, 0.4, yaw);                     // verticals
              if (p < np) {
                const f2 = (p + 0.5) / np - 0.5, dx = px + Math.sin(yaw) * f2 * len, dz = pz + Math.cos(yaw) * f2 * len;
                const pl = len / np, dl = Math.hypot(pl, H), ang = Math.atan2(pl, H) * (p < np / 2 ? 1 : -1);
                put(lists, UB, steel, dx, H / 2, dz, 0.36, dl, 0.36, yaw, ang);                       // diagonals (Pratt-like)
              }
            }
            // inclined end posts (portal)
            [-1, 1].forEach(sg => {
              const pl = len * 0.07, dl = Math.hypot(pl, H), cx = px + Math.sin(yaw) * sg * (len / 2 - pl / 2), cz = pz + Math.cos(yaw) * sg * (len / 2 - pl / 2);
              put(lists, UB, steel, cx, H / 2, cz, 0.6, dl, 0.6, yaw, -sg * Math.atan2(pl, H));
            });
          });
          for (let p = 1; p < np; p++) {                                                              // top lateral bracing
            const f = p / np - 0.5, cx = mx + Math.sin(yaw) * f * len, cz = mz + Math.cos(yaw) * f * len;
            put(lists, UB, steel, cx, H, cz, hi - lo + 4.8, 0.35, 0.35, yaw);
          }
        } else if (type === 'bridge_girder') {
          put(lists, UB, m.concrete, mx, -1.45, mz, wd, 2.1, len - 0.12, yaw);                      // PSC box girder
          [lo - 2.75, hi + 2.75].forEach(o0 => { const [px, pz] = side(o0 - lc); put(lists, UB, m.concrete, px, 0.15, pz, 0.28, 1.0, len, yaw); }); // parapets
        } else if (type === 'bridge_plate') {
          put(lists, UB, m.steelDark, mx, -0.5, mz, wd, 0.25, len, yaw);                             // walkway / deck
          offs.forEach(o0 => [-0.85, 0.85].forEach(d => { const [px, pz] = side(o0 + d - lc); put(lists, UB, steel, px, -1.7, pz, 0.45, 2.3, len - 0.2, yaw); }));
          [lo - 2.6, hi + 2.6].forEach(o0 => { const [px, pz] = side(o0 - lc); put(lists, UB, steel, px, 0.45, pz, 0.12, 1.0, len, yaw); });
        } else {
          put(lists, UB, m.concrete, mx, -0.85, mz, wd, 1.0, len, yaw);                              // RCC slab
          [lo - 2.75, hi + 2.75].forEach(o0 => { const [px, pz] = side(o0 - lc); put(lists, UB, m.concrete, px, 0.1, pz, 0.3, 0.9, len, yaw); });
        }
        // pier at the end of this span (not after the last)
        if (k < nSp - 1) {
          const [px, pz] = [B.x, B.z];
          const yb = applyCarve(px, pz, BANK);
          const top = type === 'bridge_truss' ? -1.1 : type === 'bridge_girder' ? -2.5 : type === 'bridge_plate' ? -2.85 : -1.35;
          if (yb < top - 0.6) {
            const h = top - yb + 1.2, cy = yb - 1.2 + h / 2;
            if (type === 'bridge_girder') {
              [lo - 0.5, hi + 0.5].forEach(o0 => { const qx = px + RB.x * (o0 - lc), qz = pz + RB.z * (o0 - lc); put(lists, UC, m.concrete, qx, cy, qz, 1.9, h, 1.9); });
              put(lists, UB, m.concrete, px, top - 0.5, pz, wd + 0.6, 1.0, 2.4, yaw);
            } else {
              const plen = Math.min(26, (wd + 3) / Math.max(0.45, Math.abs(Math.sin(ryRiver - yaw))));
              put(lists, UB, type === 'bridge_plate' ? m.masonry : m.concreteDark, px, cy, pz, 3.0, h, plen, ryRiver);
              [-1, 1].forEach(sg => put(lists, UC, type === 'bridge_plate' ? m.masonry : m.concreteDark, px + Math.sin(ryRiver) * sg * plen / 2, cy, pz + Math.cos(ryRiver) * sg * plen / 2, 3.0, h, 3.0));
            }
          }
        }
      }
      // abutments + wing walls at both ends
      (flip ? [sB, sA] : [sA, sB]).forEach((se, i) => {
        at(se, lc, A, RA); ctx.gp(clamp(se, 0, L), P3, T3, R3);
        const Tx = T3.x * g, Tz = T3.z * g, Rx = R3.x * g, Rz = R3.z * g;
        const yaw = Math.atan2(Tx, Tz), dir = i === 0 ? -1 : 1;
        const yb = Math.min(BANK, applyCarve(A.x, A.z, BANK));
        const h = 0.9 - yb + 1.5;
        put(lists, UB, m.concrete, A.x + Tx * dir * 2.5, 0.0 - h / 2 + 0.45 - 0.9, A.z + Tz * dir * 2.5, wd + 1.2, h, 5.5, yaw);
        [lo - 3.4, hi + 3.4].forEach(o0 => {
          const qx = A.x + Rx * (o0 - lc) + Tx * dir * 5, qz = A.z + Rz * (o0 - lc) + Tz * dir * 5;
          put(lists, UB, m.concrete, qx, -0.9, qz, 0.6, 2.2, 9, yaw + (o0 < lc ? 1 : -1) * dir * 0.5);
        });
      });
      flush(lists, group, disp, true);
      stats.lastBridge = { id: F.id, type, spans: nSp, len: Math.round(Lb) };
    }

    // ------------------------------------------------------------------ water meshes
    // flat water / strip meshes must face +Y (FrontSide materials): flip the winding if needed
    function faceUp(g, idx) {
      g.computeVertexNormals();
      const n = g.attributes.normal; let up = 0;
      for (let i = 0; i < n.count; i++) up += n.getY(i);
      if (up < 0) { for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; } g.setIndex(idx); g.computeVertexNormals(); }
    }
    function riverRibbon(F, group, disp) {
      const m = mats();
      const step = F.cls === 'major' ? 28 : F.cls === 'stream' ? 10 : 18;
      const rows = [];
      for (let t = -F.Ln; t < F.Lp; t += step) rows.push(t);
      rows.push(F.Lp);
      const nR = rows.length, pos = new Float32Array(nR * 3 * 3), uv = new Float32Array(nR * 3 * 2), col = new Float32Array(nR * 3 * 3);
      const c = { x: 0, z: 0 };
      const tint = new THREE.Color(0x6f8884).lerp(new THREE.Color(0x8c7c5a), F.silt * 0.5);   // greyish-green, siltier on the big plains rivers
      let v = 0;
      rows.forEach((t) => {
        centre(F, t, c);
        const mp = meanderD(F, t), nl = Math.sqrt(1 + mp * mp);
        const Nx = (F.nx - F.ax * mp) / nl, Nz = (F.nz - F.az * mp) / nl;
        const e = ss((t >= 0 ? F.Lp - t : F.Ln + t) / F.taper);
        const hw = F.hw * (0.25 + 0.75 * e), hb = F.hb * (0.4 + 0.6 * e);
        const half = Math.max(0.5, hw + (hb - hw) * 0.08);
        [-1, 0, 1].forEach((sg, j) => {
          pos[v * 3] = c.x + Nx * half * sg; pos[v * 3 + 1] = F.wy; pos[v * 3 + 2] = c.z + Nz * half * sg;
          uv[v * 2] = (sg + 1) * 0.5 * Math.max(1, half / 30); uv[v * 2 + 1] = t / 46;
          const k = j === 1 ? 0.92 : 1.12;
          col[v * 3] = tint.r * k; col[v * 3 + 1] = tint.g * k; col[v * 3 + 2] = tint.b * k;
          v++;
        });
      });
      const idx = [];
      for (let i = 0; i < nR - 1; i++) for (let j = 0; j < 2; j++) {
        const a = i * 3 + j, b = a + 1, cc = a + 3, d = cc + 1;
        idx.push(a, cc, b, b, cc, d);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setIndex(idx); faceUp(g, idx); g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, m.river); mesh.receiveShadow = true; mesh.name = 'u2River:' + F.id; mesh.userData.noMerge = true;
      group.add(mesh); disp.push(g);
      return mesh;
    }
    function pondMesh(F, group, disp) {
      const m = mats(), N = 28;
      const pos = new Float32Array((N + 1) * 3), uv = new Float32Array((N + 1) * 2), col = new Float32Array((N + 1) * 3);
      const tc = new THREE.Color(0x5f7a6a);
      pos[0] = F.x; pos[1] = F.wy; pos[2] = F.z; uv[0] = F.x / 20; uv[1] = F.z / 20; col[0] = tc.r * 0.9; col[1] = tc.g * 0.9; col[2] = tc.b * 0.9;
      for (let i = 0; i < N; i++) {
        const a = i / N * Math.PI * 2, rr = F.r * (1 + F.a1 * Math.sin(2 * a + F.p1) + F.a2 * Math.sin(3 * a + F.p2)) * 1.1;
        const x = F.x + Math.cos(a) * rr, z = F.z + Math.sin(a) * rr, k = i + 1;
        pos[k * 3] = x; pos[k * 3 + 1] = F.wy; pos[k * 3 + 2] = z; uv[k * 2] = x / 20; uv[k * 2 + 1] = z / 20;
        col[k * 3] = tc.r * 1.1; col[k * 3 + 1] = tc.g * 1.1; col[k * 3 + 2] = tc.b * 1.1;
      }
      const idx = []; for (let i = 0; i < N; i++) idx.push(0, ((i + 1) % N) + 1, i + 1);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setIndex(idx); faceUp(g, idx); g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, m.pond); mesh.name = 'u2Pond:' + F.id; mesh.userData.noMerge = true; mesh.receiveShadow = true;
      group.add(mesh); disp.push(g);
    }
    // valley strip: detailed terrain along a deep river outside the fine corridor band, matching the
    // coarse ground exactly at its border (the coarse mesh underneath is lowered and never shows)
    const _sc = new THREE.Color();
    // UPDATE-03 I16: generator (yields between vertex rows when the chunk builder's unit time is used up)
    function valleyStrip(F, group, disp) { const it = valleyStripUnits(F, group, disp, null); while (!it.next().done) { /* drain */ } }
    function* valleyStripUnits(F, group, disp, due) {
      if (!coarseRef) return;
      const m = mats();
      const Tm = F.Ln + F.M, Tp = F.Lp + F.M;
      const inner = Math.abs(F.A) + F.hb + 40;
      const dStep = clamp(F.hb / 7, 9, 24);
      const cols = [];
      for (let r = -inner; r <= inner + 1e-6; r += dStep) cols.push(r);
      let r = inner, st = 40; while (r < F.HWs) { r = Math.min(F.HWs, r + st); st *= 1.35; cols.push(r); cols.unshift(-r); }
      const rows = []; const tStep = F.cls === 'major' ? 26 : 20;
      for (let t = -Tm; t < Tp; t += tStep) rows.push(t); rows.push(Tp);
      const nC = cols.length, nR = rows.length;
      const pos = new Float32Array(nR * nC * 3), colA = new Float32Array(nR * nC * 3), uv = new Float32Array(nR * nC * 2);
      let v = 0;
      for (let i = 0; i < nR; i++) {
        const t = rows[i];
        for (let j = 0; j < nC; j++) {
          const x = F.cx + F.ax * t + F.nx * cols[j], z = F.cz + F.az * t + F.nz * cols[j];
          let y = coarseRefAt(x, z, _sc);
          y = applyCarve(x, z, y);
          const rr = ctx.routeDistFast(x, z);
          if (rr < 462) y -= 0.6 * (1 - ss((rr - 438) / 24));           // tucked under the fine band
          tint(_sc, x, z);
          pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;
          colA[v * 3] = _sc.r; colA[v * 3 + 1] = _sc.g; colA[v * 3 + 2] = _sc.b;
          uv[v * 2] = x / 22; uv[v * 2 + 1] = z / 22;
          v++;
        }
        if (due && due()) yield 'valley';
      }
      const idx = [];
      for (let i = 0; i < nR - 1; i++) {
        for (let j = 0; j < nC - 1; j++) { const a = i * nC + j, b = a + 1, c = a + nC, d = c + 1; idx.push(a, b, c, b, d, c); }
        if (due && due()) yield 'valley-index';
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(colA, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setIndex(idx);
      if (due) yield 'valley-index';
      g.computeVertexNormals();
      if (due) yield 'valley-normals';
      g.computeBoundingSphere();
      // winding check: normals must face up
      const nA = g.attributes.normal; let up = 0; for (let k = 0; k < nA.count; k += 97) up += nA.getY(k);
      if (up < 0) { for (let k = 0; k < idx.length; k += 3) { const tmp = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = tmp; } g.setIndex(idx); g.computeVertexNormals(); }
      const mesh = new THREE.Mesh(g, m.terrain); mesh.receiveShadow = true; mesh.name = 'u2Valley:' + F.id; mesh.userData.noMerge = true;
      group.add(mesh); disp.push(g);
      stats.lastStrip = { id: F.id, verts: nR * nC };
    }
    // UPDATE-03 I16: the same work as buildChunkWater, split into units (pond / bridge / river ribbon / valley strip)
    // so the incremental chunk builder can check its frame budget between them. Same order → identical output.
    function* buildChunkWaterUnits(chunk, plan, due) {
      const group = chunk.group, disp = chunk.disposables;
      const list = features.filter(F => F.plan === plan.key).sort((p, q) => (p.id < q.id ? -1 : 1));
      for (const F of list) {
        if (F.kind === 'pond') { pondMesh(F, group, disp); yield 'pond'; continue; }
        const _b0 = group.children.length; buildBridge(F, group, disp, !!plan.rev);
        for (let i = _b0; i < group.children.length; i++) group.children[i].userData.u2bridge = true;   // deck follows journey lanes
        yield 'bridge';
        riverRibbon(F, group, disp);
        yield 'river';
        if (F.wy < -0.6) { yield* valleyStripUnits(F, group, disp, due); yield 'valley'; }
      }
    }
    function buildChunkWater(chunk, plan) {
      const it = buildChunkWaterUnits(chunk, plan);
      while (!it.next().done) { /* synchronous drain */ }
    }

    // ------------------------------------------------------------------ landmarks / decor
    // planDecor reserves footprints (track space) BEFORE the legacy vegetation & clusters are placed,
    // so trees and huts never grow inside a factory, an apartment block or a field.
    // railway layout (yards, corridors) is journey-relative (U1): test the mirrored offset too so the decision is
    // the same whenever the layout is a mirror; where the layout itself differs the item yields to the tracks
    function railBlocked(s, off, hl, hw) {
      for (const o of [off, -off]) if (ctx.inYardBand(s, o, hw + 4) || ctx.corrFootAt(s, o, Math.max(hw, hl) + 4)) return true;
      return false;
    }
    function planDecor(chunk, plan) {
      chunk.occ = []; chunk.decor = [];
      if (plan.key === 'solo') return;
      const prof = profileAt((plan.sA + plan.sB) / 2);
      const rng = ctx.mulberry32(ctx.hashStr('decor:' + plan.key));
      const roadSide = ctx.roadSide(plan);
      const L = ctx.trackLen(), stations = ctx.stations();
      const fits = (s, off, hl, hw) => {      // hl = half length along track, hw = half width across
        if (s - hl < 40 || s + hl > L - 40) return false;
        if (Math.abs(off) - hw < 16) return false;
        for (const st of stations) if (Math.abs(s - st.s) < st.p1 * 0.62 + hl && Math.abs(off) - hw < 70) return false;
        if (railBlocked(s, off, hl, hw)) return false;
        if (ctx.reliefBlocks(s, off, Math.max(hw, hl) + 6)) return false;
        if (roadSide && Math.abs(off - roadSide * 118) < hw + 8) return false;
        if (ctx.crossingsS().some(x => Math.abs(s - x) < hl + 30) || ctx.robS().some(x => Math.abs(s - x) < hl + 40)) return false;
        if (ctx.nearTunnelOrBridge(s)) return false;
        for (const o of chunk.occ) if (s + hl > o.s0 && s - hl < o.s1 && off + hw > o.o0 && off - hw < o.o1) return false;
        for (const t of [-1, 0, 1]) for (const u of [-1, 0, 1]) if (wetTrack(s + t * hl, off + u * hw, 6)) return false;
        return true;
      };
      const claim = (kind, s, off, hl, hw, extra, seed, slot) => {
        chunk.occ.push({ s0: s - hl, s1: s + hl, o0: off - hw, o1: off + hw, kind });
        chunk.decor.push(Object.assign({ kind, s, off, hl, hw, seed, slot: slot || 0 }, extra || {}));
        stats.decor[kind] = (stats.decor[kind] || 0) + 1;
      };
      // slot-based: every slot has its own candidate stream (6 candidates, first that fits wins), so a candidate
      // rejected by the journey's railway layout changes only that slot (UPDATE-02 I07 R2)
      const tryPlace = (kind, count, hl, hw, offLo, offHi, nearStation, extra) => {
        for (let j = 0; j < count; j++) {
          const kr = ctx.mulberry32(ctx.hashStr('decor:' + plan.key + ':' + kind + ':' + j));
          for (let k = 0; k < 6; k++) {
            const a = kr(), b = kr(), c = kr(), e = kr(), sd = kr() * 1e6 | 0;
            const f = nearStation ? (a < 0.5 ? 0.04 + b * 0.16 : 0.8 + b * 0.16) : 0.05 + a * 0.9;
            const side = c < 0.5 ? 1 : -1, d = offLo + e * (offHi - offLo);
            const s = canonS(plan, f), off = (plan.rev ? -side : side) * d;
            if (fits(s, off, hl, hw)) { claim(kind, s, off, hl, hw, extra, sd, j); break; }
          }
        }
      };
      const ind = prof.industry || {}, set = prof.settlement || {}, ag = prof.agriculture || {}, veg = prof.vegetation || {};
      const km = plan.len / 1000;
      const lm = new Set(prof.landmarks || []);
      if (lm.has('lm.jamshedpur.steelworks') && ind.steelPlant >= 0.5) tryPlace('steelworks', Math.max(1, Math.round(km / 3.2)), 120, 85, 200, 380, false);
      if (lm.has('lm.jh.coal_washery')) tryPlace('washery', Math.max(1, Math.round(km / 3.5)), 60, 45, 140, 360, false);
      if (lm.has('lm.jamshedpur.colony')) tryPlace('colony', Math.round(km * (set.colonies || 0) * 0.6 + rng()), 70, 45, 80, 300, false);
      if (lm.has('lm.jamshedpur.apartments')) tryPlace('apartments', Math.round(km * (set.apartments || 0) * 0.55 + rng()), 50, 30, 90, 320, false);
      if (lm.has('lm.jamshedpur.market') || lm.has('lm.br.town_market')) tryPlace('market', Math.max(1, Math.round(km * (set.markets || 0) * 0.35)), 55, 12, 46, 110, true);
      if (lm.has('lm.jh.sal_forest')) tryPlace('salStand', Math.round(km * 1.1 + rng()), 60, 55, 40, 380, false);
      if (lm.has('lm.br.mango_grove')) tryPlace('mangoGrove', Math.round(km * (veg.groves || 0) * 1.2 + rng()), 45, 30, 50, 400, false);
      if (lm.has('lm.br.mustard_paddy') || lm.has('lm.jh.red_fields')) tryPlace('fields', Math.round(km * (ag.fields || 0) * 1.4 + rng()), 80, 55, 34, 400, false, { red: lm.has('lm.jh.red_fields') });
      if (lm.has('lm.jh.tribal_village')) tryPlace('hamlet', Math.round(km * (set.village || 0) * 0.5 + rng()), 30, 25, 60, 320, false);
      if ((prof.rocks || 0) > 0) tryPlace('boulders', Math.round(km * prof.rocks * 1.6 + rng()), 22, 22, 22, 420, false);
      // village around some ponds (pokhar with ghat-side huts)
      if (lm.has('lm.br.village_pond')) features.forEach(F => {
        if (F.kind !== 'pond' || F.plan !== plan.key) return;
        const pr = ctx.mulberry32(ctx.hashStr('pondHamlet:' + F.id)); if (pr() > 0.55) return;
        const hl = 24, hw = 14, off = F.off + Math.sign(F.off || 1) * (F.r * 1.9 + hw);
        if (Math.abs(off) + hw < 440 && fits(F.s, off, hl, hw)) claim('pondHamlet', F.s, off, hl, hw, null, pr() * 1e6 | 0);
      });
    }
    function occupied(chunk, s, off, pad) {
      if (!chunk.occ) return false;
      for (const o of chunk.occ) if (s > o.s0 - pad && s < o.s1 + pad && off > o.o0 - pad && off < o.o1 + pad) return true;
      return false;
    }

    // local frame helper: track-aligned placement at (s, off)
    // `off` is in the travel frame; with flip (plan.rev) the local axes are rotated by π so that the object is
    // built in the CANONICAL frame — identical world geometry whichever way the journey runs (UPDATE-02 I07 R2)
    function frame(s, off, flip) {
      ctx.gp(clamp(s, 0, ctx.trackLen()), P3, T3, R3);
      const g = flip ? -1 : 1, tx = T3.x * g, tz = T3.z * g, rx = R3.x * g, rz = R3.z * g, offC = off * g;
      const yaw = Math.atan2(tx, tz);
      const ox = P3.x + rx * offC, oz = P3.z + rz * offC;
      return { ox, oz, yaw, tx, tz, rx, rz, off: offC,
        at: (along, across) => [ox + tx * along + rx * across, oz + tz * along + rz * across] };
    }
    const groundY = (x, z) => ctx.hillHeightAt(x, z);
    function buildDecor(chunk, plan) { const it = buildDecorUnits(chunk, plan, null); while (!it.next().done) { /* drain */ } }
    // UPDATE-03 I16: generator form — yields between landmarks and between the merge / instancing stages
    function* buildDecorUnits(chunk, plan, due) {
      if (!chunk.decor || !chunk.decor.length) return;
      const _d0 = chunk.group.children.length;
      yield* buildDecorInnerUnits(chunk, plan, due);
      for (let i = _d0; i < chunk.group.children.length; i++) chunk.group.children[i].traverse(o => { o.userData.u2decor = true; });
    }
    function* buildDecorInnerUnits(chunk, plan, due) {
      const m = mats();
      const far = new Map(), near = new Map();
      const nearGroup = new THREE.Group(); nearGroup.userData.noMerge = true;
      const trees = [], rocks = [];
      chunk.envLog = chunk.envLog || [];
      const _perDecor = (dc) => {
        const r = ctx.mulberry32(dc.seed);
        const F = frame(dc.s, dc.off, !!plan.rev);
        const y0 = groundY(F.ox, F.oz);
        chunk.envLog.push({ kind: dc.kind, x: F.ox, z: F.oz, y: y0 });
        const outward = Math.sign(F.off) || 1;
        switch (dc.kind) {
          case 'steelworks': {
            // blast furnace + stoves + chimneys + sawtooth sheds + conveyor + cooling tower + gas holder
            const [bx, bz] = F.at(-30, outward * 10);
            put(far, UC, m.rust, bx, y0 + 16, bz, 12, 32, 12);
            put(far, UCONE, m.rust, bx, y0 + 35, bz, 12, 6, 12);
            put(far, UC6, m.steelDark, bx, y0 + 44, bz, 2.2, 14, 2.2);
            const [dx, dz] = F.at(-30, outward * 22); put(far, UC6, m.steelDark, dx, y0 + 30, dz, 2.0, 24, 2.0, F.yaw, 0, 0.5 * outward);
            for (let k = 0; k < 3; k++) { const [sx, sz] = F.at(-6 + k * 11, outward * 34); put(far, UC, m.steelGrey, sx, y0 + 17, sz, 8, 34, 8); put(far, UDOME, m.steelGrey, sx, y0 + 34, sz, 8, 5, 8); }
            for (let k = 0; k < 2; k++) {
              const [cx, cz] = F.at(30 + k * 16, outward * 40);
              for (let b = 0; b < 6; b++) put(far, UC, b % 2 ? m.chimneyR : m.chimneyW, cx, y0 + 6 + b * 12, cz, 4.2 - b * 0.3, 12, 4.2 - b * 0.3);
            }
            for (let k = 0; k < 3; k++) {
              const [hx, hz] = F.at(-80 + k * 66, outward * -40);
              put(far, UB, m.galv, hx, y0 + 7, hz, 60, 14, 30, F.yaw);
              for (let t = 0; t < 6; t++) { const [px, pz] = F.at(-80 + k * 66 - 25 + t * 10, outward * -40); put(far, UPRISM, m.slab, px, y0 + 15.5, pz, 30, 3, 9, F.yaw); }
            }
            const [gx, gz] = F.at(95, outward * -5); put(far, UC, m.steelGrey, gx, y0 + 13, gz, 26, 26, 26); put(far, UDOME, m.steelGrey, gx, y0 + 26, gz, 26, 4, 26);
            const [tx, tz] = F.at(95, outward * 50); put(far, UTOWER, m.concrete, tx, y0 + 22, tz, 34, 44, 34);
            const [vx, vz] = F.at(-60, outward * 10); put(far, UB, m.galv, vx, y0 + 14, vz, 3, 2.4, 64, F.yaw, -0.38);
            ctx.addSmoke(chunk, bx, bz, y0 + 40, F.yaw, r);
            break;
          }
          case 'washery': {
            const [hx, hz] = F.at(0, 0); put(far, UB, m.galv, hx, y0 + 9, hz, 36, 18, 22, F.yaw);
            for (let k = 0; k < 4; k++) { const [cx, cz] = F.at(-45 + k * 28, outward * (24 + r() * 10)); const h = 9 + r() * 9; put(far, UCONE, m.coal, cx, y0 + h / 2 - 0.4, cz, 22 + r() * 10, h, 22 + r() * 10); }
            const [vx, vz] = F.at(26, 0); put(far, UB, m.galv, vx, y0 + 10, vz, 2.6, 2.2, 40, F.yaw, -0.42);
            break;
          }
          case 'colony': {
            const nx = 4, nz = 3;
            for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
              const [qx, qz] = F.at(-48 + i * 32, (j - 1) * 28);
              const yy = groundY(qx, qz), wm = m.walls[(i + j) % m.walls.length];
              put(far, UB, wm, qx, yy + 3.6, qz, 18, 7.2, 9, F.yaw);
              put(far, UB, m.slab, qx, yy + 7.4, qz, 18.6, 0.4, 9.6, F.yaw);
              [2.0, 5.4].forEach(fy => [-1, 1].forEach(sg => { const [wx, wz] = F.at(-48 + i * 32, (j - 1) * 28 + sg * 4.55); put(near, UB, m.win, wx, yy + fy, wz, 15, 1.1, 0.12, F.yaw); }));
              if (r() < 0.6) { const [tx2, tz2] = F.at(-48 + i * 32 + 13, (j - 1) * 28 + 7); trees.push({ x: tx2, z: tz2, sc: 0.9 + r() * 0.5, col: 0x3f6a2c }); }
            }
            for (let j = 0; j < nz - 1; j++) { const [rx, rz] = F.at(0, (j - 0.5) * 28); put(far, UPLANE, m.road, rx, groundY(rx, rz) + 0.09, rz, 140, 1, 6, F.yaw); }
            break;
          }
          case 'apartments': {
            const n = 3 + (r() * 3 | 0);
            for (let i = 0; i < n; i++) {
              const [qx, qz] = F.at(-40 + i * (80 / Math.max(1, n - 1)), (r() - 0.5) * 18);
              const fl = 4 + (r() * 6 | 0), h = fl * 3.1, yy = groundY(qx, qz), wm = m.walls[(i * 3 + 1) % m.walls.length];
              put(far, UB, wm, qx, yy + h / 2, qz, 16, h, 12, F.yaw);
              put(far, UB, m.slab, qx, yy + h + 0.2, qz, 16.4, 0.4, 12.4, F.yaw);
              for (let f = 0; f < fl; f++) [-1, 1].forEach(sg => { const [wx, wz] = F.at(-40 + i * (80 / Math.max(1, n - 1)), sg * 6.07); put(near, UB, m.win, wx, yy + 1.6 + f * 3.1, wz, 13.5, 1.2, 0.12, F.yaw); });
              put(near, UC, m.slab, qx, yy + h + 1.4, qz, 2.4, 2, 2.4);
            }
            break;
          }
          case 'market': {
            const n = 9 + (r() * 6 | 0);
            const [rx, rz] = F.at(0, -outward * 6); put(far, UPLANE, m.road, rx, groundY(rx, rz) + 0.09, rz, dc.hl * 2, 1, 7, F.yaw);
            for (let i = 0; i < n; i++) {
              const along = -dc.hl + 4 + i * (dc.hl * 2 - 8) / (n - 1);
              const [qx, qz] = F.at(along, outward * 2.5), yy = groundY(qx, qz), h = 3.4 + r() * 3.5;
              put(far, UB, m.walls[i % m.walls.length], qx, yy + h / 2, qz, 4.6, h, 6, F.yaw);
              const [ax, az] = F.at(along, -outward * 1.4); put(near, UB, m.awn[i % m.awn.length], ax, yy + 2.6, az, 4.4, 0.12, 2.0, F.yaw, outward * 0.18);
            }
            break;
          }
          case 'salStand': case 'mangoGrove': {
            const mango = dc.kind === 'mangoGrove';
            const nx = mango ? 6 + (r() * 4 | 0) : 9, nz = mango ? 4 + (r() * 3 | 0) : 7;
            for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
              const along = -dc.hl + (i + 0.5) * dc.hl * 2 / nx + (mango ? 0 : (r() - 0.5) * 8), across = -dc.hw + (j + 0.5) * dc.hw * 2 / nz + (mango ? 0 : (r() - 0.5) * 8);
              if (!mango && r() < 0.2) continue;
              const [x, z] = F.at(along, across);
              trees.push({ x, z, sc: mango ? 1.05 + r() * 0.3 : 1.0 + r() * 0.45, mango, sal: !mango, col: mango ? 0x2f5a24 : 0x35602a });
            }
            break;
          }
          case 'fields': {
            const nA = 3 + (r() * 3 | 0), nB = 2 + (r() * 2 | 0);
            const crops = m.cropsFlat;
            for (let i = 0; i < nA; i++) for (let j = 0; j < nB; j++) {
              const fl = dc.hl * 2 / nA, fw = dc.hw * 2 / nB;
              const [fx, fz] = F.at(-dc.hl + (i + 0.5) * fl, -dc.hw + (j + 0.5) * fw);
              const pick = r();
              const mat = dc.red && pick < 0.35 ? m.fallow : crops[pick < 0.4 ? 1 : pick < 0.7 ? 2 : pick < 0.88 ? 0 : 3];   // Dec: mustard / young paddy-wheat
              put(far, UPLANE, mat, fx, groundY(fx, fz) + 0.06, fz, fl - 1.4, 1, fw - 1.4, F.yaw);
              put(near, UB, m.mud, fx, groundY(fx, fz) + 0.12, fz, fl, 0.28, 0.7, F.yaw);
              const [bx, bz] = F.at(-dc.hl + (i + 0.5) * fl - fl / 2, -dc.hw + (j + 0.5) * fw);
              put(near, UB, m.mud, bx, groundY(bx, bz) + 0.12, bz, 0.7, 0.28, fw, F.yaw);
            }
            break;
          }
          case 'hamlet': case 'pondHamlet': {
            const n = 4 + (r() * 5 | 0);
            for (let i = 0; i < n; i++) {
              const [hx, hz] = F.at((r() - 0.5) * dc.hl * 1.7, (r() - 0.5) * dc.hw * 1.6), yy = groundY(hx, hz), ry = F.yaw + (r() < 0.5 ? 0 : Math.PI / 2);
              put(far, UB, m.mudWall, hx, yy + 1.3, hz, 6, 2.6, 4.5, ry);
              put(far, UPRISM, m.tile, hx, yy + 3.3, hz, 6.6, 1.5, 5.4, ry);
              if (r() < 0.5) { const [kx, kz] = F.at((r() - 0.5) * dc.hl * 1.8, (r() - 0.5) * dc.hw * 1.8); put(near, UCONE, m.hay, kx, groundY(kx, kz) + 1.3, kz, 2.4, 2.8, 2.4); }
            }
            break;
          }
          case 'boulders': {
            const n = 4 + (r() * 9 | 0);
            for (let i = 0; i < n; i++) { const [x, z] = F.at((r() - 0.5) * dc.hl * 2, (r() - 0.5) * dc.hw * 2); rocks.push({ x, z, sc: 0.8 + r() * 2.6, rot: r() * 6.28, tilt: r() }); }
            break;
          }
        }
      };
      for (const dc of chunk.decor) { _perDecor(dc); if (due && due()) yield 'decor'; }
      yield 'decor';
      flush(far, chunk.group, chunk.disposables, true);
      yield 'decor-merge';
      flush(near, nearGroup, chunk.disposables, false);
      yield 'decor-merge';
      // instanced trees (sal / mango / neem) — share the legacy trunk & canopy geometry + materials
      if (trees.length) {
        const keep = trees.filter(t => !wetAt(t.x, t.z, 3));
        const geos = ctx.treeGeos();
        const imT = new THREE.InstancedMesh(geos.trunk, m.bark, keep.length), imC = new THREE.InstancedMesh(geos.canopy, m.leaf, keep.length);
        const o = new THREE.Object3D(), cc = new THREE.Color();
        keep.forEach((t, i) => {
          const y = groundY(t.x, t.z);
          o.position.set(t.x, y + 2.0 * t.sc, t.z); o.rotation.set(0, i * 2.39, 0); o.scale.set(t.sc, t.sc * (t.sal ? 1.35 : 1), t.sc); o.updateMatrix(); imT.setMatrixAt(i, o.matrix);
          const sy = t.mango ? 0.85 : t.sal ? 1.45 : 1, sx = t.mango ? 1.35 : t.sal ? 0.72 : 1;
          o.position.set(t.x, y + (t.sal ? 7.2 : 5.0) * t.sc, t.z); o.scale.set(t.sc * sx, t.sc * sy, t.sc * sx); o.updateMatrix(); imC.setMatrixAt(i, o.matrix);
          imC.setColorAt(i, cc.setHex(t.col).multiplyScalar(0.85 + ((i * 7919) % 100) / 400));
        });
        [imT, imC].forEach(im => {
          im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
          im.castShadow = true; im.userData.full = keep.length; im.userData.isTreePart = true;
          im.count = Math.max(1, Math.floor(keep.length * ctx.gfx().trees));
          chunk.group.add(im); chunk.imList.push(im); ctx.registerTrees(im);
        });
      }
      if (rocks.length) {
        const g = ctx.rockGeo();
        const im = new THREE.InstancedMesh(g, m.rock, rocks.length), o = new THREE.Object3D(), cc = new THREE.Color();
        const prof = profileAt((plan.sA + plan.sB) / 2);
        const base = new THREE.Color(prof.palette ? prof.palette.soil : '#8a6a50');
        rocks.forEach((q, i) => {
          o.position.set(q.x, groundY(q.x, q.z) + q.sc * 0.25, q.z); o.rotation.set(q.tilt * 0.4, q.rot, 0); o.scale.set(q.sc * 1.2, q.sc * 0.8, q.sc); o.updateMatrix();
          im.setMatrixAt(i, o.matrix); im.setColorAt(i, cc.copy(base).lerp(new THREE.Color(0x7a7268), 0.45 + (i % 5) * 0.08));
        });
        im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
        im.castShadow = true; nearGroup.add(im); chunk.imList.push(im);
      }
      // LOD: small details (window bands, awnings, bunds, haystacks, boulders) only near the camera
      if (nearGroup.children.length) {
        chunk.group.add(nearGroup);
        const c = new THREE.Vector3(); ctx.gp((plan.sA + plan.sB) / 2, c, T3, R3);
        chunk.extraCull = chunk.extraCull || [];
        chunk.extraCull.push(ctx.registerCullEntry(nearGroup, c, plan.len / 2 + 1300));
      }
    }

    function update(dt) {
      if (!M) return;
      M.wTex.offset.y = (M.wTex.offset.y - dt * 0.05) % 1;
      M.wTex.offset.x = Math.sin(performance.now() * 0.00021) * 0.03;
      M.pTex.offset.x = (M.pTex.offset.x + dt * 0.004) % 1;
      M.pTex.offset.y = Math.sin(performance.now() * 0.00017) * 0.02;
    }

    // ------------------------------------------------------------------ audits (tests)
    function audit() {
      const out = { rivers: 0, ponds: 0, edgeSamples: 0, edgeExposed: 0, worstEdge: null, centreDry: 0, bridges: 0, unbridged: 0, unbridgedAt: [], features: [] };
      const c = { x: 0, z: 0 };
      const L = ctx.trackLen();
      features.forEach(F => {
        if (F.kind === 'pond') {
          out.ponds++;
          for (let i = 0; i < 28; i++) {
            const a = i / 28 * Math.PI * 2, rr = F.r * (1 + F.a1 * Math.sin(2 * a + F.p1) + F.a2 * Math.sin(3 * a + F.p2)) * 1.1;
            const x = F.x + Math.cos(a) * rr, z = F.z + Math.sin(a) * rr, y = applyCarve(x, z, BANK);
            out.edgeSamples++; if (y < F.wy + 0.02) { out.edgeExposed++; out.worstEdge = { id: F.id, y }; }
          }
          if (applyCarve(F.x, F.z, BANK) > F.wy) out.centreDry++;
          return;
        }
        out.rivers++;
        out.features.push({ id: F.id, name: F.name, cls: F.cls, s: Math.round(F.s), bridge: F.bridgeType, half: Math.round(F.half), Ln: Math.round(F.Ln), Lp: Math.round(F.Lp) });
        for (let t = -F.Ln; t <= F.Lp; t += 25) {
          centre(F, t, c);
          const mp = meanderD(F, t), nl = Math.sqrt(1 + mp * mp), Nx = (F.nx - F.ax * mp) / nl, Nz = (F.nz - F.az * mp) / nl;
          const e = ss((t >= 0 ? F.Lp - t : F.Ln + t) / F.taper), hw = F.hw * (0.25 + 0.75 * e), hb = F.hb * (0.4 + 0.6 * e), half = Math.max(0.5, hw + (hb - hw) * 0.08);
          [-1, 1].forEach(sg => {
            const x = c.x + Nx * half * sg, z = c.z + Nz * half * sg;
            const y = applyCarve(x, z, BANK);
            out.edgeSamples++; if (y < F.wy + 0.02) { out.edgeExposed++; out.worstEdge = { id: F.id, t: Math.round(t), y: Math.round(y * 100) / 100 }; }
          });
        }
        if (applyCarve(F.cx, F.cz, BANK) > F.wy) out.centreDry++;
      });
      // every point where the formation is below ground level must be inside a bridge span
      const spans = features.filter(F => F.kind !== 'pond').map(F => [F.s - F.half, F.s + F.half]);
      out.bridges = spans.length;
      for (let s = 50; s < L - 50; s += 4) {
        ctx.gp(s, P3, T3, R3);
        for (const o of [-5.2, 0]) {
          const x = P3.x + R3.x * o, z = P3.z + R3.z * o;
          if (applyCarve(x, z, BANK) < -0.25 && !spans.some(sp => s >= sp[0] && s <= sp[1])) { out.unbridged++; if (out.unbridgedAt.length < 5) out.unbridgedAt.push(Math.round(s)); }
        }
      }
      return out;
    }
    function hash() {     // stable fingerprint of the planned water/landmark world
      let h = 0;
      const mix = (v) => { h = (h * 31 + Math.round(v * 10)) | 0; };
      features.forEach(F => { if (F.kind === 'pond') { mix(F.x); mix(F.z); mix(F.r); } else { mix(F.cx); mix(F.cz); mix(F.ax * 1000); mix(F.Ln); mix(F.Lp); mix(F.hb); } });
      return h;
    }

    return {
      railBlocked, planWater, ensureFinal, applyCarve, waterAt, wetAt, wetTrack, maybeWetS, hillFlat, coarsePrep, coarseLower, setCoarseRef, coarseRefAt,
      sharedResources: () => (M ? Object.values(M).flat() : []),   // UPDATE-03 I16: never disposed with a chunk
      tint, buildChunkWater, buildChunkWaterUnits, planDecor, buildDecor, buildDecorUnits, occupied, update, audit, hash, bridgeHalf, bridgeAvoid, profileAt,
      get features() { return features; }, get version() { return version; }, get finalized() { return finalized; },
      stats, log, PROF, THEMES
    };
  };
})();
