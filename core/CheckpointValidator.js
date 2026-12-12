/* UPDATE-03 I18 / I17 — journey checkpoint validation.
 *
 * validate(cp, opts) -> { ok, checkpoint, errors[], repairs[] }
 *   opts: { schema (data/save-schema.json), catalog (SaveValidator.buildCatalog), builder, stock,
 *           route: { trackLen, stationCount, from, to } (optional — the live route, checked at resume) }
 * A checkpoint is ALL-OR-NOTHING: any structural or semantic problem makes it invalid (ok = false) — a journey
 * is never resumed from a partially repaired state. Only unknown top-level fields are dropped.
 *
 * Semantic checks (beyond types / ranges / IDs of schema.checkpoint.fields):
 *   - required sections present; train id known (custom snapshot validated through the train builder)
 *   - position inside the route, next-station index inside the route
 *   - passengers: integers, 0 ≤ n ≤ capacity per coach, totals equal the per-coach sums, transaction ids unique
 *   - cargo: 0 ≤ tonnage ≤ capacity, finite
 *   - station phase consistent with a visit id while at a platform
 * UMD: window.BR3D_CHECKPOINT in the browser, require() in node tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./SaveValidator.js'));
  else root.BR3D_CHECKPOINT = factory(root.BR3D_SAVE_VALIDATOR);
}(typeof self !== 'undefined' ? self : this, function (SV) {
  'use strict';
  const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const fin = (x) => typeof x === 'number' && isFinite(x);
  const nnInt = (x) => Number.isInteger(x) && x >= 0;

  function checkPassengers(P, errors) {
    if (P == null) return;
    if (!isObj(P)) { errors.push({ path: 'passengers', msg: 'must be an object' }); return; }
    if (!Array.isArray(P.coaches)) { errors.push({ path: 'passengers.coaches', msg: 'must be a list' }); return; }
    if (P.coaches.length > 80) errors.push({ path: 'passengers.coaches', msg: 'too many coaches' });
    let sumN = 0, sumC = 0;
    P.coaches.forEach((c, i) => {
      if (!isObj(c)) { errors.push({ path: `passengers.coaches[${i}]`, msg: 'must be an object' }); return; }
      if (typeof c.code !== 'string' || !/^[A-Za-z0-9-]{1,8}$/.test(c.code)) errors.push({ path: `passengers.coaches[${i}].code`, msg: 'invalid coach code' });
      if (!nnInt(c.cap) || c.cap > 400) errors.push({ path: `passengers.coaches[${i}].cap`, msg: 'capacity must be a whole number 0–400' });
      if (!nnInt(c.n)) errors.push({ path: `passengers.coaches[${i}].n`, msg: 'passenger count must be a whole number ≥ 0' });
      else if (nnInt(c.cap) && c.n > c.cap) errors.push({ path: `passengers.coaches[${i}].n`, msg: `count ${c.n} exceeds capacity ${c.cap}` });
      sumN += c.n | 0; sumC += c.cap | 0;
    });
    if (!nnInt(P.count) || P.count !== sumN) errors.push({ path: 'passengers.count', msg: `total ${SV.show(P.count)} differs from the per-coach sum ${sumN}` });
    if (!nnInt(P.capacity) || P.capacity !== sumC) errors.push({ path: 'passengers.capacity', msg: `capacity ${SV.show(P.capacity)} differs from the per-coach sum ${sumC}` });
    ['totalBoarded', 'totalAlighted', 'txSeq'].forEach(k => { if (P[k] != null && !nnInt(P[k])) errors.push({ path: 'passengers.' + k, msg: 'must be a whole number ≥ 0' }); });
    if (P.visits != null) {
      if (!isObj(P.visits)) errors.push({ path: 'passengers.visits', msg: 'must be an object' });
      else {
        const keys = Object.keys(P.visits);
        if (keys.length > 2000) errors.push({ path: 'passengers.visits', msg: 'too many visit records' });
        keys.forEach(k => {
          const v = P.visits[k];
          if (!/^[A-Za-z0-9_:.-]{1,80}$/.test(k)) errors.push({ path: 'passengers.visits', msg: 'invalid visit id ' + SV.show(k) });
          else if (!isObj(v) || !nnInt(v.on) || !nnInt(v.off)) errors.push({ path: 'passengers.visits.' + k, msg: 'visit record needs whole-number on/off' });
        });
      }
    }
    if (P.satisfaction != null && (!fin(P.satisfaction) || P.satisfaction < 0 || P.satisfaction > 100)) errors.push({ path: 'passengers.satisfaction', msg: 'must be 0–100' });
  }
  function checkCargo(G, errors) {
    if (G == null) return;
    if (!isObj(G)) { errors.push({ path: 'cargo', msg: 'must be an object' }); return; }
    if (!fin(G.tonnage) || G.tonnage < 0) errors.push({ path: 'cargo.tonnage', msg: 'must be a finite number ≥ 0' });
    if (!fin(G.capacity) || G.capacity < 0 || G.capacity > 20000) errors.push({ path: 'cargo.capacity', msg: 'must be 0–20000 t' });
    if (fin(G.tonnage) && fin(G.capacity) && G.tonnage > G.capacity + 1e-6) errors.push({ path: 'cargo.tonnage', msg: 'exceeds wagon capacity' });
  }

  function validate(cp, opts) {
    opts = opts || {};
    const schema = opts.schema, CS = schema.checkpoint;
    const out = { ok: false, checkpoint: null, errors: [], repairs: [] };
    if (!isObj(cp)) { out.errors.push({ path: '', msg: 'not a checkpoint object' }); return out; }
    const ins = SV.inspect(cp, Object.assign({}, schema.limits, { maxKeys: 40000, maxDepth: 12 }));
    if (ins.bad) { out.errors.push({ path: '', msg: ins.bad }); return out; }
    if (ins.forbidden.length) { out.errors.push({ path: '', msg: 'unsafe key ' + SV.show(ins.forbidden[0]) }); return out; }
    if (cp.kind !== CS.kind) { out.errors.push({ path: 'kind', msg: 'not a journey checkpoint' }); return out; }
    if (fin(cp.v) && cp.v > CS.version) { out.errors.push({ path: 'v', msg: 'checkpoint written by a newer game version (v' + cp.v + ')' }); return out; }
    CS.required.forEach(k => { if (cp[k] == null) out.errors.push({ path: k, msg: 'missing' }); });
    if (out.errors.length) return out;
    const C = opts.catalog || SV.buildCatalog({});
    // a custom train snapshot is validated and registered for the reference check
    if (cp.train && cp.train.custom != null) {
      if (!opts.builder || !opts.stock) out.errors.push({ path: 'train.custom', msg: 'custom train cannot be checked' });
      else {
        const r = opts.builder.sanitize([cp.train.custom], opts.stock);
        if (r.list.length !== 1 || r.problems.length) out.errors.push({ path: 'train.custom', msg: 'custom train snapshot invalid: ' + SV.show(r.problems[0]) });
        else { C.customIds = new Set(C.customIds || []); C.customIds.add(r.list[0].id); }
      }
    }
    const res = {};
    Object.keys(cp).forEach(k => {
      const rule = CS.fields[k];
      if (!rule) { out.repairs.push({ path: SV.show(k), msg: 'unknown field removed' }); return; }
      const ctx = { C, errors: out.errors, repairs: [], crit: true, def: undefined };
      const r = SV.checkRule(cp[k], rule, k, ctx);
      // checkpoints are all-or-nothing: any repair inside a field is treated as an error
      ctx.repairs.forEach(x => out.errors.push(x));
      if (r.value !== undefined) res[k] = r.value;
    });
    // semantics
    const M = cp.motion || {}, R = cp.route || {}, S = cp.station || {};
    const live = opts.route || null;
    const trackLen = live && fin(live.trackLen) ? live.trackLen : R.trackLen;
    if (fin(trackLen) && fin(M.sPos) && (M.sPos < -200 || M.sPos > trackLen + 200)) out.errors.push({ path: 'motion.sPos', msg: 'position outside the route' });
    const nSt = live && live.stationCount ? live.stationCount : R.stationCount;
    if (nSt && Number.isInteger(S.next) && S.next >= nSt + 1) out.errors.push({ path: 'station.next', msg: 'next station outside the route' });
    if (nSt && Number.isInteger(S.atIdx) && S.atIdx >= nSt) out.errors.push({ path: 'station.atIdx', msg: 'station outside the route' });
    if (live) {
      if (live.from && R.from && live.from !== R.from) out.errors.push({ path: 'route.from', msg: 'route differs from the saved journey' });
      if (live.to && R.to && live.to !== R.to) out.errors.push({ path: 'route.to', msg: 'route differs from the saved journey' });
      if (fin(live.trackLen) && fin(R.trackLen) && Math.abs(live.trackLen - R.trackLen) > 2) out.errors.push({ path: 'route.trackLen', msg: 'route length differs from the saved journey' });
    }
    const atPlat = S.phase && S.phase !== 'running' && S.phase !== 'departed';
    if (atPlat && (S.visitId == null || !(S.atIdx >= 0))) out.errors.push({ path: 'station.visitId', msg: 'a platform activity needs a visit id and station' });
    checkPassengers(cp.passengers, out.errors);
    checkCargo(cp.cargo, out.errors);
    if (cp.train && cp.train.freight === true && cp.passengers && cp.passengers.count > 0) out.errors.push({ path: 'passengers', msg: 'freight train carries passengers' });
    out.ok = out.errors.length === 0;
    if (out.ok) out.checkpoint = res;
    return out;
  }

  return { validate, checkPassengers, checkCargo };
}));
