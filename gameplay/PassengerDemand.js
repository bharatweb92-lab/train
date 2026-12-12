/* UPDATE-03 I14 — passenger / cargo demand model (pure, deterministic, no DOM, no THREE).
 * Inputs come from data/passenger-demand.json (bundled as BR3D_U3_DATA.passengerDemand) and the live journey.
 * Every random draw uses a seeded generator keyed by (journey seed, visit id), so the same visit always produces
 * the same exchange — on a replay, after a resume, with or without workers.
 *
 *   category(st)                        'major' | 'city' | 'rural' | 'halt' (same rules as game.js stCat)
 *   plan(o)                             passenger exchange for one visit: per-coach alighting + boarding (integers)
 *   freightPlan(o)                      tonnes unloaded / loaded for one freight visit
 *   startOccupancy(seed, coaches)       varied seeded starting load per coach
 *   regen(lastMin, nowMin)              waiting-passenger pool regrowth (0..1) since the station was last served
 * UMD: self.BR3D_GAMEPLAY.PassengerDemand / module.exports.PassengerDemand */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BR3D_GAMEPLAY = Object.assign(root.BR3D_GAMEPLAY || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  function hashStr(s) { let h = 2166136261 >>> 0; s = String(s); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const isInt = (n) => Number.isInteger(n);

  /* largest-remainder allocation of `total` integers over weights with per-slot caps (never exceeds a cap) */
  function allocate(total, weights, caps) {
    const n = weights.length, out = new Array(n).fill(0);
    let left = Math.max(0, Math.floor(total));
    const capLeft = caps.map(c => Math.max(0, Math.floor(c)));
    left = Math.min(left, capLeft.reduce((a, b) => a + b, 0));
    let guard = 0;
    while (left > 0 && guard++ < 64) {
      const idx = []; let wsum = 0;
      for (let i = 0; i < n; i++) if (capLeft[i] > 0 && weights[i] > 0) { idx.push(i); wsum += weights[i]; }
      if (!idx.length) { for (let i = 0; i < n && left > 0; i++) { const t = Math.min(capLeft[i], left); out[i] += t; capLeft[i] -= t; left -= t; } break; }
      const share = idx.map(i => left * weights[i] / wsum);
      let used = 0; const rem = [];
      idx.forEach((i, j) => { const f = Math.min(capLeft[i], Math.floor(share[j])); out[i] += f; capLeft[i] -= f; used += f; rem.push([share[j] - Math.floor(share[j]), i]); });
      left -= used;
      rem.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
      for (let r = 0; r < rem.length && left > 0; r++) { const i = rem[r][1]; if (capLeft[i] > 0) { out[i]++; capLeft[i]--; left--; } }
      if (used === 0 && rem.every(([, i]) => capLeft[i] === 0)) break;
    }
    return out;
  }

  class PassengerDemand {
    constructor(data) {
      if (!data || !data.categories) throw new Error('passenger-demand data missing');
      this.d = data;
      this._svc = new Map();
      Object.keys(data.service || {}).forEach(k => { const s = data.service[k]; (s.trains || []).forEach(t => this._svc.set(t, s)); });
    }
    category(st) {
      if (st && st.category && this.d.categories[st.category]) return st.category;
      if (!st) return 'halt';
      if (st.term) return 'major';
      if (st.cat === 'J') return 'city';
      if (st.p1 >= 165) return 'rural';
      return 'halt';
    }
    service(trainId) { const s = this._svc.get(trainId) || (this.d.service && this.d.service.default) || {}; return { mul: s.mul || 1, alightMul: s.alightMul || 1 }; }
    hourMul(h) {
      h = ((h % 24) + 24) % 24;
      const H = this.d.hours || [];
      for (const r of H) if (h >= r.from && h < r.to) return r.mul;
      return 1;
    }
    rng(seed, key) { return mulberry32(hashStr(String(seed) + '|' + String(key))); }
    regen(lastMin, nowMin) {
      if (lastMin == null || !isFinite(lastMin)) return 1;
      const R = this.d.regenGameMinutes || 30;
      let dt = nowMin - lastMin; if (dt < 0) dt += 1440;   // across midnight
      return clamp(dt / R, 0, 1);
    }
    classWeight(role, cat) {
      const W = this.d.classWeights || {};
      const r = W[role] || W.sleeper || {};
      return r[cat] != null ? r[cat] : 1;
    }
    startOccupancy(seed, coaches, mul) {
      mul = mul == null ? 1 : mul;
      const S = this.d.startOccupancy || { min: 0.2, max: 0.8 };
      return coaches.map((c, i) => {
        if (!(c.cap > 0)) return 0;
        const r = this.rng(seed, 'start:' + i)();
        let f = S.min + (S.max - S.min) * r;
        if (c.role === 'general') f += S.generalBoost || 0;
        if (/^ac/.test(c.role || '')) f -= S.acCut || 0;
        return clamp(Math.round(c.cap * clamp(f, 0.05, 0.95) * mul), mul > 0 ? 1 : 0, c.cap);
      });
    }
    /* o: { seed, visitId, station:{category|term/cat/p1, bio}, hour, festival, trainId, coaches:[{cap, n, role}],
     *      origin, terminus, regen (0..1), mission:{type, tgt, boardedSoFar} }
     * → { cat, alight[], board[], waiting, mul, capped } — integers, alight[i] ≤ n[i], n[i]-alight[i]+board[i] ≤ cap[i] */
    plan(o) {
      const cat = this.category(o.station), C = this.d.categories[cat];
      const rnd = this.rng(o.seed, 'visit:' + o.visitId);
      const svc = this.service(o.trainId);
      const coaches = o.coaches || [];
      const cap = coaches.reduce((a, c) => a + (c.cap > 0 ? c.cap : 0), 0);
      // alighting: share of each coach by station category (everyone at the terminus, nobody at the origin)
      const share = o.terminus ? 1 : o.origin ? 0 : clamp(C.alight * svc.alightMul, 0, 0.95);
      const alight = coaches.map(c => {
        if (!(c.cap > 0) || !(c.n > 0)) return 0;
        if (share >= 1) return c.n;
        if (share <= 0) return 0;
        return clamp(Math.floor(c.n * share + rnd()), 0, c.n);
      });
      // waiting passengers at the platform
      const rr = this.d.randomRange || [0.75, 1.25];
      const scale = Math.pow(Math.max(1, cap) / (this.d.refCapacity || 1000), this.d.capacityExponent || 0.7);
      let mul = (this.d.bio && this.d.bio[o.station && o.station.bio]) || 1;
      mul *= this.hourMul(o.hour || 0) * (o.festival ? (this.d.festivalMul || 1.5) : 1) * svc.mul;
      if (o.mission && o.mission.type === 'pass') mul *= (this.d.missions && this.d.missions.pass && this.d.missions.pass.demandMul) || 1;
      const regen = o.regen == null ? 1 : clamp(o.regen, 0, 1);
      let waiting = o.terminus ? 0 : Math.round(C.board * scale * mul * regen * (rr[0] + (rr[1] - rr[0]) * rnd()));
      let capped = false;
      if (o.mission && o.mission.type === 'pass' && o.mission.tgt > 0) {
        const lim = Math.ceil(o.mission.tgt * ((this.d.missions.pass.maxShareOfTargetPerVisit) || 0.4));
        const flo = Math.ceil(o.mission.tgt * ((this.d.missions.pass.minShareOfTargetPerVisit) || 0));
        if (waiting < flo && !o.terminus && regen > 0.5) waiting = flo;   // the mission platform crowd (documented)
        if (waiting > lim) { waiting = lim; capped = true; }
      }
      // boarding: by class weight × free seats after alighting, never above capacity
      const free = coaches.map((c, i) => c.cap > 0 ? Math.max(0, c.cap - (c.n - alight[i])) : 0);
      const w = coaches.map((c, i) => free[i] > 0 ? this.classWeight(c.role, cat) * free[i] : 0);
      const board = allocate(waiting, w, free);
      return { cat, alight, board, waiting, mul: +mul.toFixed(3), capped, leftOnPlatform: Math.max(0, waiting - board.reduce((a, b) => a + b, 0)) };
    }
    /* o: { seed, visitId, station, cargo, capacity, origin, terminus, regen, mission:{type, tgt} } → { unload, load } (t, integers) */
    freightPlan(o) {
      const F = this.d.freight || {};
      const cat = this.category(o.station);
      const K = (F.categories && F.categories[cat]) || { load: 0.1, unload: 0.1 };
      const rnd = this.rng(o.seed, 'freight:' + o.visitId);
      const bio = (F.bio && F.bio[o.station && o.station.bio]) || 1;
      const capT = Math.max(0, Math.floor(o.capacity || 0));
      const cargo = clamp(Math.floor(o.cargo || 0), 0, capT);
      const unload = o.origin ? 0 : o.terminus ? cargo : clamp(Math.floor(cargo * K.unload * (0.7 + 0.6 * rnd())), 0, cargo);
      const regen = o.regen == null ? 1 : clamp(o.regen, 0, 1);
      let load = o.terminus ? 0 : Math.floor(capT * K.load * bio * regen * (0.7 + 0.6 * rnd()));
      if (o.mission && o.mission.type === 'cargo' && o.mission.tgt > 0) {
        if (!o.terminus && regen > 0.5) load = Math.max(load, Math.ceil(o.mission.tgt * ((this.d.missions.cargo && this.d.missions.cargo.minShareOfTargetPerVisit) || 0)));   // mission yards always have freight waiting …
        load = Math.min(load, Math.ceil(o.mission.tgt * ((this.d.missions.cargo && this.d.missions.cargo.maxShareOfTargetPerVisit) || 0.4)));   // … but never the whole target at once
      }
      load = clamp(load, 0, capT - (cargo - unload));
      return { cat, unload, load };
    }
  }
  PassengerDemand.allocate = allocate;
  PassengerDemand.hashStr = hashStr;
  PassengerDemand.mulberry32 = mulberry32;
  PassengerDemand.isInt = isInt;
  return { PassengerDemand };
});
