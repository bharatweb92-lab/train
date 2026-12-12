/* UPDATE-03 I13 — optional journey events (pure logic, no DOM). Catalogue: data/journey-events.json.
 *
 * update(dt, ctx) is called once per frame with a snapshot of the live game:
 *   ctx = { running, suppressed, difficulty, simTime, kmh, comfort, satisfaction, occupancy, pax, caps:{dmi,pax},
 *           rain, fogFar, night, ambient, climateBonus, cab:{...CabControls.state}, bio, regionName, stationId,
 *           ai:[{ id, label, dist, closing, line }], hornAt (simTime of the last horn), arrival:{ idx, bio } | null }
 * Rules: one event at a time; a global cooldown per difficulty + a per-event gap; nothing triggers while suppressed (menus,
 * pause, loading, platform stops, hidden tab); objectives are optional — dismissing / timing out / failing costs nothing.
 * Rewards: key 'evt:<event>:<subject>' is paid at most once per career (hasReward / grantReward callbacks backed by
 * save.eventRewards); events whose reward is already earned are not offered again (except the AI info line without reward).
 * serialize()/restore() carry the active event, cooldowns and the per-journey memory, so a resumed journey neither repeats
 * nor re-pays an event.
 * UMD: self.BR3D_GAMEPLAY.JourneyEventManager / module.exports.JourneyEventManager */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BR3D_GAMEPLAY = Object.assign(root.BR3D_GAMEPLAY || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const safe = (s) => String(s == null ? '' : s).replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'x';
  const fill = (t, v) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => v[k] != null ? String(v[k]) : m);

  class JourneyEventManager {
    constructor(data, hooks) {
      if (!data || !Array.isArray(data.events)) throw new Error('journey-events data missing');
      this.d = data; this.hooks = hooks || {};
      this.byId = new Map(data.events.map(e => [e.id, e]));
      this.reset();
    }
    reset() {
      this._started = false;
      this.active = null;                 // { id, key, subject, title, text, objective, reward, t, progress, done, info }
      this.cooldown = this.d.firstDelayS || 20;
      this.lastAt = Object.create(null);  // event id → journey time it was last shown
      this.seenRegions = Object.create(null);
      this.prev = { rain: 0, fogFar: 1e9, night: 0, ambient: 0 };
      this.t = 0;
      this.history = [];                  // [{ id, key, outcome, at }]
      this.aiCalled = Object.create(null);
      this.stats = { offered: 0, completed: 0, dismissed: 0, expired: 0, suppressedTicks: 0 };
    }
    hasReward(key) { return !!(this.hooks.hasReward && this.hooks.hasReward(key)); }
    rewardKey(ev, subject) { return ('evt:' + ev.id + ':' + safe(subject)).slice(0, 80); }
    _subject(ev, ctx, extra) {
      switch (ev.subject) {
        case 'region': return ctx.bio || 'line';
        case 'station': return ctx.stationId || 'line';
        case 'ai': return extra && extra.label;
        case 'route': return ctx.routeId || 'route';
        default: return 'x';
      }
    }
    _eligible(ev, ctx) {
      if ((ev.needs || []).some(n => !(ctx.caps && ctx.caps[n]))) return false;
      const gap = this.d.sameEventGapS || 600;
      if (this.lastAt[ev.id] != null && this.t - this.lastAt[ev.id] < gap) return false;
      return true;
    }
    _triggered(ev, ctx) {
      const T = ev.trigger || {}, P = this.prev;
      if (T.movingAbove != null && !(ctx.kmh > T.movingAbove)) return null;
      if (T.rainAbove != null) return ctx.rain > T.rainAbove && P.rain <= T.rainAbove ? {} : (ctx.rain > T.rainAbove && !this.lastAt[ev.id] && this.t > 5 ? {} : null);
      if (T.fogFarBelow != null) return ctx.fogFar < T.fogFarBelow && (!this.lastAt[ev.id]) ? {} : null;
      if (T.nightAbove != null) return ctx.night > T.nightAbove && !this.lastAt[ev.id] ? {} : null;
      if (T.ambientAbove != null) return ctx.ambient > T.ambientAbove && !this.lastAt[ev.id] ? {} : null;
      if (T.occupancyAbove != null) return ctx.pax && ctx.occupancy > T.occupancyAbove ? {} : null;
      if (T.satisfactionBelow != null) return ctx.pax && ctx.satisfaction < T.satisfactionBelow ? {} : null;
      if (T.cabIs) return Object.keys(T.cabIs).every(k => ctx.cab && ctx.cab[k] === T.cabIs[k]) ? {} : null;
      if (T.aiWithinM != null) {
        const a = (ctx.ai || []).filter(x => x.dist < T.aiWithinM && (!T.aiClosing || x.closing)).sort((x, y) => x.dist - y.dist)[0];
        return a ? { label: a.label, dist: Math.round(a.dist / 10) * 10, line: a.line || 'adjacent', aiId: a.id } : null;
      }
      if (T.newRegion) {
        if (!ctx.bio || this.seenRegions[ctx.bio]) return null;
        return { fresh: ctx.bio };
      }
      return null;
    }
    _vars(ev, ctx, extra) {
      return Object.assign({ region: ctx.regionName || ctx.bio || 'the line', ambient: Math.round(ctx.ambient || 0), occ: Math.round((ctx.occupancy || 0) * 100), sat: Math.round(ctx.satisfaction || 0),
        fact: (this.d.regionFacts && this.d.regionFacts[ctx.bio]) || 'A new stretch of line.' }, ev.objective || {}, extra || {});
    }
    /* returns a list of UI events: { type: 'show'|'progress'|'complete'|'expire'|'dismiss', ev } */
    update(dt, ctx) {
      const out = [];
      if (!ctx) return out;
      if (!this._started) { this._started = true; if (ctx.bio) this.seenRegions[ctx.bio] = true; }   // the start region is not "entered"
      if (ctx.suppressed || !ctx.running) { this.stats.suppressedTicks++; this._rememberPrev(ctx); return out; }
      this.t += dt;
      // region memory runs even while an event is active (a region crossed during another event is still "seen")
      const newRegion = ctx.bio && !this.seenRegions[ctx.bio];
      if (this.active) { this._track(dt, ctx, out); this._rememberPrev(ctx); return out; }
      if (this.cooldown > 0) { this.cooldown -= dt; this._rememberPrev(ctx); return out; }
      for (const ev of this.d.events) {
        if (!this._eligible(ev, ctx)) continue;
        const extra = this._triggered(ev, ctx);
        if (!extra) continue;
        const subject = this._subject(ev, ctx, extra);
        const key = this.rewardKey(ev, subject);
        if (ev.trigger.newRegion) this.seenRegions[ctx.bio] = true;
        if (this.hasReward(key)) { this.lastAt[ev.id] = this.t; continue; }   // already earned: never offered again (no farming)
        if (ev.objective && ev.objective.type === 'cabSet' && ctx.cab && ctx.cab[ev.objective.ctl] === ev.objective.value) { this.lastAt[ev.id] = this.t; continue; }   // already done: nothing to ask
        const v = this._vars(ev, ctx, extra);
        this.active = { id: ev.id, kind: ev.kind, ico: ev.ico, key, subject: String(subject), title: fill(ev.title, v), text: fill(ev.text, v),
          objText: ev.objective ? fill(ev.objective.text, v) : '', objective: ev.objective ? Object.assign({}, ev.objective) : null, reward: Object.assign({}, ev.reward || {}),
          t: 0, held: 0, progress: 0, done: false, aiId: extra.aiId || null, region: ctx.bio || null, shownAt: this.t };
        this.lastAt[ev.id] = this.t; this.stats.offered++;
        out.push({ type: 'show', ev: this.active });
        break;
      }
      if (newRegion && ctx.bio) this.seenRegions[ctx.bio] = true;
      this._rememberPrev(ctx);
      return out;
    }
    _rememberPrev(ctx) { this.prev = { rain: ctx.rain || 0, fogFar: ctx.fogFar || 1e9, night: ctx.night || 0, ambient: ctx.ambient || 0 }; }
    _track(dt, ctx, out) {
      const A = this.active, O = A.objective;
      A.t += dt;
      let ok = false, prog = A.progress;
      if (O) switch (O.type) {
        case 'holdBelowKmh': if (ctx.kmh <= O.kmh && ctx.kmh > 1) A.held += dt; else if (ctx.kmh > O.kmh) A.held = 0; prog = A.held / O.secs; ok = A.held >= O.secs; break;
        case 'comfortAtLeast': if (ctx.comfort >= O.value && ctx.kmh > 1) A.held += dt; else if (ctx.comfort < O.value) A.held = 0; prog = A.held / O.secs; ok = A.held >= O.secs; break;
        case 'climateBonusAtLeast': if (ctx.climateBonus >= O.value) A.held += dt; else A.held = 0; prog = A.held / O.secs; ok = A.held >= O.secs; break;
        case 'cabSet': ok = !!ctx.cab && ctx.cab[O.ctl] === O.value; prog = ok ? 1 : 0; break;
        case 'cabAtMost': ok = !!ctx.cab && ctx.cab[O.ctl] <= O.value; prog = ok ? 1 : 0; break;
        case 'hornNearAi': {
          const a = (ctx.ai || []).find(x => x.id === A.aiId);
          if (a && a.dist <= O.m && ctx.hornAt != null && ctx.simTime - ctx.hornAt < 0.6) ok = true;
          prog = a ? Math.max(0, Math.min(0.99, 1 - (a.dist - O.m) / 1400)) : prog;
          if (!a || (!a.closing && a.dist > O.m * 2)) { if (A.t > 5 && !ok) { this._end('expire', out); return; } }
          break;
        }
        case 'stopInRegion': ok = !!(ctx.arrival && ctx.arrival.bio === A.region); prog = ok ? 1 : 0; break;
        default: break;
      }
      if (prog !== A.progress) { A.progress = Math.max(0, Math.min(1, prog)); out.push({ type: 'progress', ev: A }); }
      if (ok) { this._complete(out); return; }
      if (A.t > (this.d.objectiveWindowS || 150)) this._end('expire', out);
    }
    _complete(out) {
      const A = this.active; A.done = true; A.progress = 1;
      let paid = false;
      if (!this.hasReward(A.key) && this.hooks.grantReward) paid = !!this.hooks.grantReward(A.key, A.reward.coins | 0, A.reward.xp | 0, A.title);
      A.paid = paid;
      this.stats.completed++;
      this.history.push({ id: A.id, key: A.key, outcome: 'completed', paid, at: +this.t.toFixed(1) });
      out.push({ type: 'complete', ev: A });
      this.active = null; this.cooldown = this._cool();
    }
    _end(kind, out) {
      const A = this.active; if (!A) return;
      this.stats[kind === 'dismiss' ? 'dismissed' : 'expired']++;
      this.history.push({ id: A.id, key: A.key, outcome: kind, at: +this.t.toFixed(1) });
      if (this.history.length > 60) this.history.shift();
      out.push({ type: kind, ev: A });
      this.active = null; this.cooldown = this._cool();
    }
    dismiss() { const out = []; this._end('dismiss', out); return out; }
    _cool() { const C = this.d.cooldownS || {}; return C[this.difficulty] || C.standard || 100; }
    setDifficulty(d) { this.difficulty = d; }
    serialize() {
      return { v: 1, t: +this.t.toFixed(2), cooldown: +this.cooldown.toFixed(2), active: this.active ? JSON.parse(JSON.stringify(this.active)) : null,
        lastAt: Object.assign({}, this.lastAt), seenRegions: Object.keys(this.seenRegions), history: this.history.slice(-40), stats: Object.assign({}, this.stats) };
    }
    restore(s) {
      if (!s || s.v !== 1) return false;
      this.t = +s.t || 0; this.cooldown = +s.cooldown || 0; this._started = true;
      this.active = s.active && this.byId.has(s.active.id) ? Object.assign({}, s.active) : null;
      this.lastAt = Object.assign(Object.create(null), s.lastAt || {});
      this.seenRegions = Object.create(null); (s.seenRegions || []).forEach(b => { this.seenRegions[b] = true; });
      this.history = Array.isArray(s.history) ? s.history.slice(-40) : [];
      if (s.stats) Object.assign(this.stats, s.stats);
      return true;
    }
  }
  JourneyEventManager.safe = safe;
  return { JourneyEventManager };
});
