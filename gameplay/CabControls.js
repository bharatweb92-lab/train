/* UPDATE-03 I13 — cab / train-systems controls (state, capabilities, climate model, Cab Tools UI).
 * Catalogue: data/cab-controls.json (bundled as BR3D_U3_DATA.cabControls). The real effects are applied by game.js
 * through the hooks in tools/u3/p3_50_cab_events.py, which read this object every frame:
 *   headlights / cab light / dashboard / coach lights / wipers / fans / AC mode / auto PA / speed assist / assistant /
 *   control radio / info display.
 * Capabilities come from the actual consist (rolling-stock.json): cab = any driving cab, dmi = electric / diesel cab with a
 * DMI (not steam), wipers = not steam, pax = passenger train, fans = a coach with a ventilated (non-AC) roof or a MEMU,
 * ac = an AC coach / Vande Bharat car. Unsupported controls are not rendered.
 * UMD: self.BR3D_GAMEPLAY.CabControls / module.exports.CabControls */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BR3D_GAMEPLAY = Object.assign(root.BR3D_GAMEPLAY || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  class CabControls {
    constructor(data) {
      if (!data || !Array.isArray(data.controls)) throw new Error('cab-controls data missing');
      this.d = data;
      this.byId = new Map(data.controls.map(c => [c.id, c]));
      this.state = Object.assign({}, data.defaults);
      this.caps = { cab: true, dmi: true, wipers: true, pax: true, fans: false, ac: false };
      this.coachMix = { ac: 0, fan: 0 };
      this.listeners = [];
      this.changes = 0;
    }
    /* vehicles: [{ kind, role, roof, stockId, traction }] in consist order; freight: bool */
    setTrain(vehicles, freight) {
      const loco = vehicles.find(v => v.kind === 'loco'), unit = vehicles.find(v => v.kind === 'unit');
      const traction = loco ? (loco.traction || 'electric') : (unit ? 'electric' : 'electric');
      let ac = 0, fan = 0;
      if (!freight) vehicles.forEach(v => {
        if (v.kind === 'unit') { if (v.stockId === 'memu') fan++; else ac++; return; }
        if (v.kind !== 'coach' || !(v.seats > 0)) return;
        if (/ac/.test(v.roof || '') && !/vent/.test(v.roof || '')) ac++; else fan++;
      });
      this.coachMix = { ac, fan };
      this.caps = { cab: true, dmi: traction !== 'steam', wipers: traction !== 'steam', pax: !freight, fans: fan > 0, ac: ac > 0, traction };
      return this.caps;
    }
    supports(id) { const c = this.byId.get(id); return !!c && c.needs.every(n => this.caps[n]); }
    visibleControls() { return this.d.controls.filter(c => this.supports(c.id)); }
    get(id) { return this.state[id]; }
    set(id, v, why) {
      const c = this.byId.get(id); if (!c) return false;
      if (!c.opts.some(o => o === v)) return false;
      if (this.state[id] === v) return true;
      this.state[id] = v; this.changes++;
      this.listeners.forEach(f => { try { f(id, v, why); } catch (e) { /* listener error must not break input */ } });
      return true;
    }
    cycle(id) {
      const c = this.byId.get(id); if (!c || !this.supports(id)) return null;
      const i = c.opts.findIndex(o => o === this.state[id]);
      const v = c.opts[(i + 1) % c.opts.length];
      this.set(id, v, 'user');
      return v;
    }
    optLabel(id, v) { const c = this.byId.get(id); if (!c) return ''; const i = c.opts.findIndex(o => o === (v === undefined ? this.state[id] : v)); return i >= 0 ? c.optLabels[i] : String(v); }
    onChange(f) { this.listeners.push(f); }
    load(saved) {
      if (!saved || typeof saved !== 'object') return;
      Object.keys(this.d.defaults).forEach(k => { const c = this.byId.get(k); if (c && saved[k] !== undefined && c.opts.some(o => o === saved[k])) this.state[k] = saved[k]; });
    }
    snapshot() { return Object.assign({}, this.state); }
    // ----------------------------------------------------------------- effects (pure)
    headlightIntensity() { return { off: 0, dim: 1.1, bright: 2.2 }[this.state.extLights] || 0; }
    dashScalar() { return this.caps.dmi ? [0.08, 0.45, 0.75, 1][this.state.dashLight | 0] : 1; }
    wiperRate(rain) {   // radians / s of the sweep phase (0 = parked)
      const w = this.state.wipers;
      if (!this.caps.wipers || w === 'off') return 0;
      if (w === 'slow') return 2.6;
      if (w === 'fast') return 5.2;
      return rain > 0.6 ? 5.2 : rain > 0.15 ? 2.6 : 0;   // auto
    }
    windowGlow(envGlow, night) {   // coach window glow multiplier source
      if (!this.caps.pax) return envGlow;
      const p = this.state.paxLights;
      if (p === 'off') return 0;
      if (p === 'on') return Math.max(envGlow, 0.85);
      return envGlow;
    }
    fanSpeed() { return this.caps.fans ? [0, 0.45, 1, 1.6][this.state.fan | 0] : 0; }
    /* climate model: ambient from the theme + time of day; AC coaches sit at the set-point, fan coaches at ambient minus fan
     * cooling. Returns { ambient, acC, fanC, bonus } where bonus (−penaltyMax…+bonusMax) feeds passenger satisfaction. */
    climate(themeName, hour, night) {
      const C = this.d.climate;
      const base = C.themeAmbientC[themeName] != null ? C.themeAmbientC[themeName] : C.defaultAmbientC;
      const ambient = base + C.diurnalC * Math.sin(((hour - 9) / 24) * Math.PI * 2);
      const acC = this.caps.ac ? C.acSetpointC[this.state.comfort] : null;
      // non-AC coach: outside air + body heat, minus the fans' wind-chill (fans help in the heat, hurt in the cold)
      const fanC = this.caps.fans ? ambient + C.bodyHeatC - C.fanCoolingC[this.state.fan | 0] : null;
      const score = (t, ideal, tol, per) => { const dev = Math.abs(t - ideal); return dev <= tol ? C.bonusMax * (1 - dev / (tol * 2)) : -Math.min(C.penaltyMax, (dev - tol) * per); };
      const m = this.coachMix, n = (this.caps.ac ? m.ac : 0) + (this.caps.fans ? m.fan : 0);
      let bonus = 0;
      if (n > 0) bonus = ((this.caps.ac ? m.ac * score(acC, C.idealC, C.tolerantC, C.penaltyPerC) : 0) + (this.caps.fans ? m.fan * score(fanC, C.fanIdealC, C.fanTolerantC, C.fanPenaltyPerC) : 0)) / n;
      if (this.caps.pax && night && this.state.paxLights === 'off') bonus -= C.darkLightsPenalty;
      return { ambient: +ambient.toFixed(1), acC, fanC: fanC == null ? null : +fanC.toFixed(1), bonus: +clamp(bonus, -C.penaltyMax - C.darkLightsPenalty, C.bonusMax).toFixed(2) };
    }
    hotelKwhPerSec() {
      const C = this.d.climate.hotelKwhPerCoachSec;
      return (this.caps.ac ? this.coachMix.ac * C.ac[this.state.comfort] : 0) + (this.caps.fans ? this.coachMix.fan * C.fanPerStep * (this.state.fan | 0) : 0);
    }
    /* speed assist: hysteresis state machine; returns { warn, cut } */
    speedAssist(kmh, psr, prevCut) {
      if (!this.state.speedAssist || !this.caps.dmi || !(psr > 0)) return { warn: false, cut: false };
      const S = this.d.speedAssist;
      const cut = prevCut ? kmh > psr - S.resumeUnderKmh : kmh > psr + S.cutOverKmh;
      return { warn: kmh > psr + S.warnOverKmh, cut };
    }
    // ----------------------------------------------------------------- Cab Tools UI (grouped, supported controls only)
    renderInto(container, doc) {
      doc = doc || document;
      if (!container) return 0;
      while (container.firstChild) container.removeChild(container.firstChild);
      let shown = 0;
      this.d.groups.forEach(gr => {
        const list = this.visibleControls().filter(c => c.group === gr.id);
        if (!list.length) return;
        const sec = doc.createElement('div'); sec.className = 'sh-sec cab-sys'; sec.dataset.group = gr.id;
        const t = doc.createElement('div'); t.className = 'sh-t'; t.textContent = gr.label; sec.appendChild(t);
        const grid = doc.createElement('div'); grid.className = 'sh-grid';
        list.forEach(c => {
          let b = c.domId ? doc.getElementById(c.domId) : null;
          if (b && b.tagName !== 'BUTTON') b = null;   // desk status tags keep their place; the sheet gets its own button
          if (!b) { b = doc.createElement('button'); b.id = c.domId && !doc.getElementById(c.domId) ? c.domId : 'cab_' + c.id; }
          b.className = 'mtool cab-ctl'; b.dataset.ctl = c.id; b.type = 'button';
          b.title = `${c.label}${c.key ? ' (' + c.key + ')' : ''} — ${c.effect}`;
          while (b.firstChild) b.removeChild(b.firstChild);
          b.appendChild(doc.createTextNode(c.ico));
          const sp = doc.createElement('span'); sp.className = 'cab-lbl'; sp.textContent = c.label; b.appendChild(sp);
          const v = doc.createElement('small'); v.className = 'cab-val'; v.style.cssText = 'display:block;font-size:10px;opacity:.85'; b.appendChild(v);
          grid.appendChild(b); shown++;
        });
        sec.appendChild(grid); container.appendChild(sec);
      });
      this.refreshUI(doc);
      return shown;
    }
    refreshUI(doc) {
      doc = doc || document;
      doc.querySelectorAll('.cab-ctl').forEach(b => {
        const id = b.dataset.ctl, v = this.state[id];
        const val = b.querySelector('.cab-val'); if (val) val.textContent = this.optLabel(id);
        const on = !(v === false || v === 'off' || v === 0);
        b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
        b.setAttribute('aria-label', `${this.byId.get(id).label}: ${this.optLabel(id)}`);
      });
    }
  }
  return { CabControls };
});
