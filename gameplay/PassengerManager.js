/* UPDATE-03 I14 — passenger and cargo state of the player train (pure logic, no DOM, no THREE).
 *
 * Capacity: per vehicle from rolling-stock.json seats (coaches + MU cars); locomotives, luggage / guard vans and pantry
 * cars carry 0. Freight: cargoCapacity = Σ wagon capacity (passenger-demand.json freight.wagonCapacityT).
 * Separate fields: passengerCount, passengerCapacity, cargoTonnage, cargoCapacity, totalBoarded, totalAlighted.
 *
 * One exchange per station visit. A visit id (journey run id + visit sequence + station) is recorded when the exchange
 * starts; arrive() with a known id is a no-op, so a visit can never be paid twice (also after a checkpoint resume —
 * the visit records and the in-progress exchange are part of serialize()).
 *
 * Invariant per coach and in total, checked at every completion:  new = old − alighting + boarding,
 * all integers, 0 ≤ n ≤ capacity.
 *
 * Phases (passenger / freight label):
 *   arrived → exiting (Passengers exiting / Unloading) → boarding (Passengers boarding / Loading)
 *   → complete (Boarding complete / Loading complete) → ready (Ready for departure) → departed (shown briefly)
 * Leaving before 'complete' finalises the visit with what was done: passengers still to alight are over-carried,
 * passengers still waiting are left behind (both lower satisfaction).
 * UMD: self.BR3D_GAMEPLAY.PassengerManager / module.exports.PassengerManager */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BR3D_GAMEPLAY = Object.assign(root.BR3D_GAMEPLAY || {}, api);
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const ROLE_CODE = { sleeper: 'S', general: 'GS', ac3: 'B', ac2: 'A', ac1: 'H', chair: 'C', dd: 'DD' };
  const LABELS = {
    pax: { arrived: 'Arrived', exiting: 'Passengers exiting', boarding: 'Passengers boarding', complete: 'Boarding complete', ready: 'Ready for departure', departed: 'Departed' },
    freight: { arrived: 'Arrived', exiting: 'Unloading', boarding: 'Loading', complete: 'Loading complete', ready: 'Ready for departure', departed: 'Departed' }
  };
  const VISITS_MAX = 1500;

  class PassengerManager {
    constructor(opts) {
      opts = opts || {};
      let G = root.BR3D_GAMEPLAY || {};
      if (!G.PassengerDemand && typeof require === 'function') { try { G = require('./PassengerDemand.js'); } catch (e) { /* browser */ } }
      this.data = opts.data;
      this.demand = opts.demand || (G.PassengerDemand ? new G.PassengerDemand(opts.data) : null);
      if (!this.demand) throw new Error('PassengerDemand unavailable');
      this.reset();
    }
    reset() {
      this.trainId = null; this.freight = false; this.seed = 'br3d'; this.runId = 'r0';
      this.coaches = [];              // passenger-carrying vehicles only: { vi, code, stockId, role, cap, n, tx }
      this.vehicleCaps = [];          // capacity of every vehicle in consist order (0 for locos, vans, wagons)
      this.wagonCaps = [];            // UPDATE-05: cargo capacity (t) of every vehicle in consist order (freight wagons only)
      this.cargo = { t: 0, cap: 0 };
      this.totals = { boarded: 0, alighted: 0, loaded: 0, unloaded: 0, leftBehind: 0, overcarried: 0 };
      this.satisfaction = (this.data && this.data.satisfaction && this.data.satisfaction.start) || 80;
      this.visitSeq = 0; this.txSeq = 0;
      this.visit = null;              // the exchange in progress (or finished, until the train leaves)
      this.visits = Object.create(null);   // visitId → { on, off, st }
      this.lastServed = Object.create(null);   // station id → game minute
      this.log = [];
      this.departedT = 0; this.departedSt = null;
      this.violations = [];
    }
    /* o: { trainId, freight, seed, runId, vehicles: [{ stockId, kind, role, code, seats, loadT }] } */
    setup(o) {
      this.reset();
      this.trainId = o.trainId; this.freight = !!o.freight; this.seed = String(o.seed || 'br3d'); this.runId = String(o.runId || 'r0');
      const D = this.data, F = D.freight || {}, ords = Object.create(null);
      (o.vehicles || []).forEach((v, vi) => {
        let cap = 0;
        if (v.kind === 'wagon') cap = 0;
        else if (v.kind === 'loco') cap = 0;
        else if (Number.isInteger(v.seats) && v.seats >= 0) cap = v.seats;
        else if (v.kind === 'coach' || v.kind === 'unit') cap = D.fallbackSeats || 72;   // unknown stock: documented fallback
        this.vehicleCaps.push(this.freight ? 0 : cap);
        const wT = this.freight && v.kind === 'wagon' ? ((F.wagonCapacityT && F.wagonCapacityT[v.stockId]) || v.loadT || F.fallbackWagonT || 55) : 0;
        this.wagonCaps.push(wT);
        this.cargo.cap += wT;
        if (this.freight || cap <= 0) return;
        const base = String(v.code || (v.kind === 'unit' ? (v.role === 'general' ? 'M' : 'C') : ROLE_CODE[v.role]) || 'X').replace(/[^A-Za-z0-9]/g, '').slice(0, 5) || 'X';
        ords[base] = (ords[base] || 0) + 1;
        this.coaches.push({ vi, code: base + ords[base], stockId: v.stockId || null, role: v.role || 'general', cap, n: 0, tx: null });
      });
      if (this.freight) {
        const S = F.startLoad || { min: 0, max: 0.4 };
        const r = this.demand.rng(this.seed, 'cargo:start')();
        this.cargo.t = Math.floor(this.cargo.cap * (S.min + (S.max - S.min) * r) * (o.cargoStartMul == null ? 1 : o.cargoStartMul));
      } else {
        const start = this.demand.startOccupancy(this.seed, this.coaches, o.startMul);
        this.coaches.forEach((c, i) => { c.n = start[i]; c.tx = 'start'; });
      }
      return this;
    }
    get passengerCount() { return sum(this.coaches.map(c => c.n)); }
    get passengerCapacity() { return sum(this.coaches.map(c => c.cap)); }
    get cargoTonnage() { return this.cargo.t; }
    get cargoCapacity() { return this.cargo.cap; }
    get totalBoarded() { return this.totals.boarded; }
    get totalAlighted() { return this.totals.alighted; }
    get occupancy() { const c = this.passengerCapacity; return c > 0 ? this.passengerCount / c : 0; }
    get phase() { return this.departedT > 0 && !this.visit ? 'departed' : this.visit ? this.visit.phase : 'running'; }
    get busy() { return !!(this.visit && (this.visit.phase === 'arrived' || this.visit.phase === 'exiting' || this.visit.phase === 'boarding')); }
    get exchangeDone() { return !!(this.visit && (this.visit.phase === 'complete' || this.visit.phase === 'ready')); }
    label(ph) { return (this.freight ? LABELS.freight : LABELS.pax)[ph || this.phase] || ''; }
    hasVisit(id) { return !!this.visits[id] || !!(this.visit && this.visit.id === id); }
    nextVisitId(stId) { return (this.runId + ':' + (this.visitSeq + 1) + ':' + String(stId).replace(/[^A-Za-z0-9_.-]/g, '')).slice(0, 80); }

    /* o: { visitId, stIdx, station:{id, category|term/cat/p1, bio, en}, hour, nowMin, festival, origin, terminus, mission } */
    arrive(o) {
      if (!o || !o.visitId || this.hasVisit(o.visitId)) return false;
      const E = this.data.exchange, st = o.station || {};
      const regen = this.demand.regen(this.lastServed[st.id], o.nowMin);
      this.visitSeq++;
      const V = { id: o.visitId, stIdx: o.stIdx, stId: st.id, stName: st.en || st.id, phase: 'arrived', t: 0, startedMin: o.nowMin, cat: null };
      if (this.freight) {
        const fp = this.demand.freightPlan({ seed: this.seed, visitId: o.visitId, station: st, cargo: this.cargo.t, capacity: this.cargo.cap, origin: o.origin, terminus: o.terminus, regen, mission: o.mission });
        const rate = (this.data.freight && this.data.freight.rateTPerSec) || 25, mx = (this.data.freight && this.data.freight.maxLoadSec) || 12;
        Object.assign(V, { cat: fp.cat, plan: { unload: fp.unload, load: fp.load }, applied: { unload: 0, load: 0 }, before: this.cargo.t,
          dur: { arrived: E.arrivedSec, exiting: fp.unload ? clamp(fp.unload / rate, E.minPhaseSec, mx) : 0, boarding: fp.load ? clamp(fp.load / rate, E.minPhaseSec, mx) : 0, complete: E.completeSec } });
      } else {
        const p = this.demand.plan({ seed: this.seed, visitId: o.visitId, station: st, hour: o.hour, festival: o.festival, trainId: this.trainId,
          coaches: this.coaches.map(c => ({ cap: c.cap, n: c.n, role: c.role })), origin: o.origin, terminus: o.terminus, regen, mission: o.mission });
        const doors = Math.max(1, this.coaches.length * (E.doorsPerCoach || 2)), rate = doors * (E.doorRatePaxPerSec || 1.1);
        const A = sum(p.alight), B = sum(p.board);
        Object.assign(V, { cat: p.cat, plan: { alight: p.alight, board: p.board, waiting: p.waiting, capped: p.capped, leftOnPlatform: p.leftOnPlatform },
          applied: { alight: p.alight.map(() => 0), board: p.board.map(() => 0) }, before: this.coaches.map(c => c.n),
          dur: { arrived: E.arrivedSec, exiting: A ? clamp(A / rate, E.minPhaseSec, E.maxExitSec) : 0, boarding: B ? clamp(B / rate, E.minPhaseSec, E.maxBoardSec) : 0, complete: E.completeSec } });
      }
      this.visit = V;
      this.visits[V.id] = { on: 0, off: 0, st: String(st.id || '') };
      this._trimVisits();
      this.departedT = 0;
      return true;
    }
    _trimVisits() { const k = Object.keys(this.visits); if (k.length > VISITS_MAX) k.slice(0, k.length - VISITS_MAX).forEach(x => { delete this.visits[x]; }); }
    // apply a fraction f (0..1) of the current phase's movement (integers, monotone, exact at f = 1)
    _applyPhase(kind, f) {
      const V = this.visit; f = clamp(f, 0, 1);
      if (this.freight) {
        const key = kind === 'exiting' ? 'unload' : 'load';
        const want = f >= 1 ? V.plan[key] : Math.floor(V.plan[key] * f), d = want - V.applied[key];
        if (d <= 0) return;
        V.applied[key] = want;
        if (key === 'unload') { this.cargo.t -= d; this.totals.unloaded += d; this.visits[V.id].off += d; }
        else { this.cargo.t += d; this.totals.loaded += d; this.visits[V.id].on += d; }
        this.cargo.t = clamp(this.cargo.t, 0, this.cargo.cap);
        return;
      }
      const key = kind === 'exiting' ? 'alight' : 'board';
      for (let i = 0; i < this.coaches.length; i++) {
        const want = f >= 1 ? V.plan[key][i] : Math.floor(V.plan[key][i] * f), d = want - V.applied[key][i];
        if (d <= 0) continue;
        V.applied[key][i] = want; const c = this.coaches[i]; this.txSeq++;
        if (key === 'alight') { c.n -= d; this.totals.alighted += d; this.visits[V.id].off += d; }
        else { c.n += d; this.totals.boarded += d; this.visits[V.id].on += d; }
        c.tx = V.id;
        if (c.n < 0 || c.n > c.cap) this.violations.push({ visit: V.id, coach: c.code, n: c.n, cap: c.cap });
        c.n = clamp(c.n, 0, c.cap);
      }
    }
    /* advance the exchange; returns events: [{ type: 'phase', phase }, { type: 'complete', summary }] */
    update(dt, stopped) {
      const ev = [];
      if (this.departedT > 0) { this.departedT -= dt; if (this.departedT <= 0) { this.departedT = 0; this.departedSt = null; } }
      const V = this.visit;
      if (!V || !stopped) return ev;
      if (V.phase === 'ready') return ev;
      V.t += dt;
      let guard = 0;
      while (guard++ < 6) {
        const d = V.dur[V.phase];
        if (V.phase === 'exiting' || V.phase === 'boarding') this._applyPhase(V.phase, d > 0 ? V.t / d : 1);
        if (V.phase === 'ready' || V.t < (d || 0)) break;
        V.t -= d || 0;
        const nx = { arrived: 'exiting', exiting: 'boarding', boarding: 'complete', complete: 'ready' }[V.phase];
        if (V.phase === 'boarding') ev.push({ type: 'complete', summary: this._finish(true) });
        V.phase = nx;
        if (nx === 'exiting' && !V.dur.exiting) continue;
        ev.push({ type: 'phase', phase: nx });
      }
      return ev;
    }
    // finalise the visit's bookkeeping; complete=false when the train leaves early
    _finish(complete) {
      const V = this.visit; if (!V || V.finished) return V && V.summary;
      const D = this.data, S = D.satisfaction, P = D.scoring;
      let summary;
      if (this.freight) {
        const leftT = V.plan.load - V.applied.load, keptT = V.plan.unload - V.applied.unload;
        summary = { visitId: V.id, st: V.stName, freight: true, unloaded: V.applied.unload, loaded: V.applied.load, left: leftT, kept: keptT, complete,
          ok: this.cargo.t === V.before - V.applied.unload + V.applied.load, tonnage: this.cargo.t, cap: this.cargo.cap,
          pts: Math.min(P.maxPerVisit, Math.round((V.applied.load + V.applied.unload) * (P.freightPtsPerT || 0.6))),
          xp: Math.min(P.maxXpPerVisit, Math.floor(V.applied.load / 100) * (P.xpPer100T || 1)) };
        if (!summary.ok) this.violations.push({ visit: V.id, cargo: this.cargo.t });
      } else {
        const A = sum(V.applied.alight), B = sum(V.applied.board);
        const left = sum(V.plan.board) - B + (V.plan.leftOnPlatform || 0), over = sum(V.plan.alight) - A;
        let ok = true;
        this.coaches.forEach((c, i) => { if (c.n !== V.before[i] - V.applied.alight[i] + V.applied.board[i] || !Number.isInteger(c.n) || c.n < 0 || c.n > c.cap) ok = false; });
        if (!ok) this.violations.push({ visit: V.id, invariant: 'new = old − alighting + boarding' });
        const leftBehind = Math.max(0, sum(V.plan.board) - B);   // turned away by leaving early (not capacity)
        const capPct = 100 / Math.max(1, this.passengerCapacity);
        if (leftBehind) { this.totals.leftBehind += leftBehind; this.adjust(S.leftBehindPerPctOfCapacity * leftBehind * capPct, 'left behind'); }
        if (over) { this.totals.overcarried += over; this.adjust(S.overcarriedPerPctOfCapacity * over * capPct, 'over-carried'); }
        const pts = Math.min(P.maxPerVisit, Math.round((B * P.boardPts + A * P.alightPts) * (P.satisfactionBase + this.satisfaction / P.satisfactionDiv)));
        const xp = Math.min(P.maxXpPerVisit, Math.floor(B / 20) * P.xpPer20Boarded);
        summary = { visitId: V.id, st: V.stName, alighted: A, boarded: B, leftBehind, overcarried: over, leftOnPlatform: V.plan.leftOnPlatform || 0, complete, ok, pts, xp,
          count: this.passengerCount, cap: this.passengerCapacity, waiting: V.plan.waiting, capped: !!V.plan.capped };
      }
      this.lastServed[V.stId] = V.startedMin;
      V.finished = true; V.summary = summary;
      this.log.push(summary); if (this.log.length > 30) this.log.shift();
      return summary;
    }
    /* the train left the platform: close the visit (idempotent) */
    leave() {
      const V = this.visit; if (!V) return null;
      const s = V.finished ? V.summary : this._finish(false);
      this.departedT = (this.data.exchange && this.data.exchange.departedSec) || 4; this.departedSt = V.stName;
      this.visit = null;
      return s;
    }
    adjust(delta, why) { if (isFinite(delta)) this.satisfaction = clamp(this.satisfaction + delta, 0, 100); return this.satisfaction; }
    /* per-second satisfaction: ride comfort, crowding, slow recovery; comfortBonus from cab comfort controls (I13) */
    tick(dt, o) {
      if (this.freight || !(dt > 0)) return;
      const S = this.data.satisfaction; o = o || {};
      if (o.comfort != null && o.comfort < S.comfortBelow) this.adjust(-S.comfortDrainPerSec * dt * (S.comfortBelow - o.comfort) / 15);
      if (this.occupancy > S.crowdAbove) this.adjust(-S.crowdDrainPerSec * dt);
      if (o.comfortBonus < 0) this.adjust(o.comfortBonus * 0.006 * dt);   // uncomfortable coach climate / dark coaches drain slowly
      const cap = S.recoverCap + (o.comfortBonus || 0);
      if (this.satisfaction < cap && (o.comfort == null || o.comfort >= S.comfortBelow)) this.adjust(Math.min(cap - this.satisfaction, S.recoverPerSec * (1 + (o.comfortBonus || 0) / 5) * dt));
    }
    perCoach() { return this.coaches.map(c => ({ code: c.code, n: c.n, cap: c.cap, vi: c.vi, role: c.role, pct: c.cap ? Math.round(100 * c.n / c.cap) : 0 })); }
    coachForVehicle(vi) { return this.coaches.find(c => c.vi === vi) || null; }
    phaseInfo() {
      const V = this.visit, ph = this.phase;
      const o = { phase: ph, label: this.label(ph), visitId: V ? V.id : null, st: V ? V.stName : this.departedSt, freight: this.freight };
      if (V && !this.freight) {
        o.alight = [sum(V.applied.alight), sum(V.plan.alight)]; o.board = [sum(V.applied.board), sum(V.plan.board)];
        o.waiting = V.plan.waiting; o.leftOnPlatform = V.plan.leftOnPlatform || 0;
      } else if (V) { o.unload = [V.applied.unload, V.plan.unload]; o.load = [V.applied.load, V.plan.load]; }
      return o;
    }
    invariants() {
      const p = [];
      this.coaches.forEach(c => { if (!Number.isInteger(c.n) || c.n < 0 || c.n > c.cap) p.push(c.code + ' ' + c.n + '/' + c.cap); });
      if (!Number.isInteger(this.cargo.t) || this.cargo.t < 0 || this.cargo.t > this.cargo.cap) p.push('cargo ' + this.cargo.t + '/' + this.cargo.cap);
      if (this.freight && this.passengerCount) p.push('freight with passengers');
      return p.concat(this.violations.map(v => JSON.stringify(v)));
    }
    /* ---- UPDATE-05 coupling: vehicles leave / join the player train ----
       detachVehicles(viList, remap): the vehicles viList leave; remap[oldVi] = new vi of every remaining vehicle (−1 = gone).
       Returns what they carry: { coaches: [records, idx = position in viList], caps: [], wagonT: [], cargoT } (held by the rake).
       Refused while passengers are moving (arrived / exiting / boarding) — a finished exchange is left as it is. */
    detachVehicles(viList, remap) {
      if (this.busy) throw new Error('passenger exchange in progress');
      const set = new Set(viList), out = { coaches: [], caps: [], wagonT: [], cargoT: 0 };
      let capOut = 0;
      viList.forEach(vi => { out.caps.push(this.vehicleCaps[vi] || 0); out.wagonT.push(this.wagonCaps[vi] || 0); capOut += this.wagonCaps[vi] || 0; });
      if (this.freight && this.cargo.cap > 0 && capOut > 0) out.cargoT = Math.min(this.cargo.t, Math.round(this.cargo.t * capOut / this.cargo.cap));
      this.coaches = this.coaches.filter(c => {
        if (!set.has(c.vi)) return true;
        out.coaches.push({ idx: viList.indexOf(c.vi), code: c.code, stockId: c.stockId, role: c.role, cap: c.cap, n: c.n, tx: c.tx });
        return false;
      });
      const n = remap.filter(x => x >= 0).length, vc = new Array(n).fill(0), wc = new Array(n).fill(0);
      remap.forEach((nv, ov) => { if (nv >= 0) { vc[nv] = this.vehicleCaps[ov] || 0; wc[nv] = this.wagonCaps[ov] || 0; } });
      this.vehicleCaps = vc; this.wagonCaps = wc;
      this.coaches.forEach(c => { c.vi = remap[c.vi]; });
      this.cargo.cap = Math.max(0, this.cargo.cap - capOut); this.cargo.t = clamp(this.cargo.t - out.cargoT, 0, this.cargo.cap);
      return out;
    }
    /* list: [{ vi, cap, capT, coach (record or null) }] appended at the given vehicle indices; cargoT tonnes come with them */
    attachVehicles(list, cargoT) {
      (list || []).forEach(x => {
        this.vehicleCaps[x.vi] = this.freight ? 0 : (x.cap | 0);
        this.wagonCaps[x.vi] = x.capT || 0;
        this.cargo.cap += x.capT || 0;
        if (!this.freight && x.coach && x.coach.cap > 0) {
          const c = x.coach;
          this.coaches.push({ vi: x.vi, code: String(c.code), stockId: c.stockId || null, role: c.role || 'general', cap: c.cap | 0, n: clamp(c.n | 0, 0, c.cap | 0), tx: c.tx || null });
        }
      });
      for (let i = 0; i < this.vehicleCaps.length; i++) { if (this.vehicleCaps[i] == null) this.vehicleCaps[i] = 0; if (this.wagonCaps[i] == null) this.wagonCaps[i] = 0; }
      this.cargo.t = clamp(this.cargo.t + (cargoT | 0), 0, this.cargo.cap);
      this.coaches.sort((a, b) => a.vi - b.vi);
    }
    /* checkpoint resume of a shunted train: the coach list comes from the checkpoint (restore() then fills the counts) */
    reshape(o) {
      this.coaches = (o.coaches || []).map(c => ({ vi: c.vi | 0, code: String(c.code), stockId: c.stockId || null, role: c.role || 'general', cap: c.cap | 0, n: 0, tx: null }));
      this.vehicleCaps = (o.vehicleCaps || []).map(x => x | 0);
      this.wagonCaps = (o.wagonCaps || []).map(x => +x || 0);
      this.cargo.cap = this.wagonCaps.reduce((a, b) => a + b, 0);
      this.cargo.t = clamp(this.cargo.t, 0, this.cargo.cap);
    }
    /* checkpoint sections (shape checked by core/CheckpointValidator.js) */
    serialize() {
      const V = this.visit;
      return {
        passengers: { coaches: this.coaches.map(c => ({ code: c.code, vi: c.vi, stockId: c.stockId, role: c.role, cap: c.cap, n: c.n, tx: c.tx })),
          count: this.passengerCount, capacity: this.passengerCapacity, totalBoarded: this.totals.boarded, totalAlighted: this.totals.alighted, txSeq: this.txSeq,
          visits: Object.assign({}, this.visits), satisfaction: +this.satisfaction.toFixed(3), totals: Object.assign({}, this.totals), visitSeq: this.visitSeq,
          lastServed: Object.assign({}, this.lastServed), seed: this.seed, runId: this.runId, trainId: this.trainId, freight: this.freight,
          visit: V ? JSON.parse(JSON.stringify(V)) : null, departedT: this.departedT, departedSt: this.departedSt },
        cargo: { tonnage: this.cargo.t, capacity: this.cargo.cap, loaded: this.totals.loaded, unloaded: this.totals.unloaded }
      };
    }
    restore(sec) {
      const P = sec && sec.passengers, G = sec && sec.cargo;
      if (!P || !Array.isArray(P.coaches)) throw new Error('no passenger section');
      if (P.coaches.length !== this.coaches.length) throw new Error('coach count differs from the rebuilt train');
      P.coaches.forEach((c, i) => {
        const k = this.coaches[i];
        if (k.cap !== c.cap || k.code !== c.code) throw new Error('coach ' + c.code + ' does not match the rebuilt train');
        k.n = c.n; k.tx = c.tx || null;
      });
      this.totals = Object.assign({ boarded: 0, alighted: 0, loaded: 0, unloaded: 0, leftBehind: 0, overcarried: 0 }, P.totals || {}, { boarded: P.totalBoarded | 0, alighted: P.totalAlighted | 0 });
      this.txSeq = P.txSeq | 0; this.visitSeq = P.visitSeq | 0;
      this.visits = Object.assign(Object.create(null), P.visits || {});
      this.lastServed = Object.assign(Object.create(null), P.lastServed || {});
      this.satisfaction = clamp(+P.satisfaction || 0, 0, 100);
      if (P.seed) this.seed = String(P.seed);
      if (P.runId) this.runId = String(P.runId);
      this.visit = P.visit ? JSON.parse(JSON.stringify(P.visit)) : null;
      this.departedT = +P.departedT || 0; this.departedSt = P.departedSt || null;
      if (G) { this.cargo.t = Math.floor(G.tonnage); if (G.loaded != null) this.totals.loaded = G.loaded | 0; if (G.unloaded != null) this.totals.unloaded = G.unloaded | 0; }
      return this.invariants();
    }
  }
  PassengerManager.LABELS = LABELS;
  return { PassengerManager };
});
