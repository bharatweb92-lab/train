/* UPDATE-03 I14 — passenger presentation: HUD pill text, the expandable per-coach panel and interior crowd occupancy.
 * The HUD keeps its v4.5 layout: the existing #hudPass pill shows "🧍 N / Cap · P %" (freight "📦 T / Cap t") and
 * becomes a button that opens a small per-coach list ("S1 54/72"). All strings are written with textContent.
 * Interior crowds use the pooled instanced meshes of core/u2/interiors.js (opts.pool): the instance count follows the
 * real occupancy of that coach — no meshes are created or destroyed while driving.
 * UMD: self.BR3D_GAMEPLAY.PassengerVisuals / module.exports.PassengerVisuals */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BR3D_GAMEPLAY = Object.assign(root.BR3D_GAMEPLAY || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  function pillText(pm) {
    if (!pm) return '🧍 0';
    if (pm.freight) return `📦 ${fmt(pm.cargoTonnage)} / ${fmt(pm.cargoCapacity)} t`;
    const cap = pm.passengerCapacity;
    return `🧍 ${fmt(pm.passengerCount)} / ${fmt(cap)} · ${cap ? Math.round(100 * pm.passengerCount / cap) : 0}%`;
  }
  /* one-line exchange status for the stop panel */
  function phaseText(pm) {
    if (!pm) return '';
    const I = pm.phaseInfo();
    if (I.phase === 'running') return '';
    if (pm.freight) {
      if (I.phase === 'exiting') return `📦 Unloading ${I.unload[0]} / ${I.unload[1]} t`;
      if (I.phase === 'boarding') return `📦 Loading ${I.load[0]} / ${I.load[1]} t`;
      if (I.phase === 'complete' || I.phase === 'ready') return `✅ ${I.label} — ${pm.cargoTonnage} / ${pm.cargoCapacity} t aboard`;
      return I.label;
    }
    if (I.phase === 'arrived') return `🟦 Arrived · ${I.alight[1]} to alight, ${I.waiting} waiting`;
    if (I.phase === 'exiting') return `🚶 Passengers exiting ${I.alight[0]} / ${I.alight[1]}`;
    if (I.phase === 'boarding') return `🚶 Passengers boarding ${I.board[0]} / ${I.board[1]}`;
    if (I.phase === 'complete' || I.phase === 'ready') return `✅ ${I.label} · +${I.board[1]} / −${I.alight[1]}` + (I.leftOnPlatform ? ` · ${I.leftOnPlatform} could not fit` : '');
    if (I.phase === 'departed') return `🚆 Departed ${I.st || ''}`;
    return I.label;
  }
  class PassengerVisuals {
    constructor(doc) { this.doc = doc || (typeof document !== 'undefined' ? document : null); this.open = false; this._sig = ''; this._wired = false; this.panel = null; }
    wire(pm) {
      this.pm = pm;
      const d = this.doc; if (!d || this._wired) return;
      const pill = d.getElementById('hudPass'); if (!pill) return;
      this._wired = true;
      pill.setAttribute('role', 'button'); pill.setAttribute('tabindex', '0'); pill.setAttribute('aria-expanded', 'false');
      pill.title = 'Passengers per coach';
      pill.style.cursor = 'pointer';
      const tog = (e) => { if (e) { e.preventDefault(); e.stopPropagation(); } this.toggle(); };
      pill.addEventListener('click', tog);
      pill.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') tog(e); });
      const p = d.createElement('div');
      p.id = 'paxPanel'; p.className = 'glass hidden';
      p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Passengers per coach');
      p.style.cssText = 'position:fixed;z-index:60;max-height:46vh;overflow:auto;padding:8px 10px;border-radius:12px;font:600 12px/1.35 system-ui,sans-serif;color:#e2e8f0;background:rgba(15,23,42,.88);min-width:170px;pointer-events:auto;display:none';
      d.body.appendChild(p); this.panel = p;
    }
    toggle(force) {
      this.open = force != null ? !!force : !this.open;
      const d = this.doc, pill = d && d.getElementById('hudPass');
      if (pill) pill.setAttribute('aria-expanded', String(this.open));
      if (this.panel) { this.panel.classList.toggle('hidden', !this.open); this.panel.style.display = this.open ? 'block' : 'none'; }
      this._sig = ''; this.render(true);
    }
    render(force) {
      if (!this.open || !this.panel || !this.pm) return;
      const pm = this.pm, rows = pm.perCoach();
      const sig = pm.freight ? 'f' + pm.cargoTonnage + '/' + pm.cargoCapacity : rows.map(r => r.n).join(',') + '|' + Math.round(pm.satisfaction);
      if (!force && sig === this._sig) return;
      this._sig = sig;
      const d = this.doc, P = this.panel, pill = d.getElementById('hudPass');
      if (pill) { const r = pill.getBoundingClientRect(); P.style.top = Math.round(r.bottom + 6) + 'px'; P.style.left = Math.round(Math.max(6, r.left)) + 'px'; }
      while (P.firstChild) P.removeChild(P.firstChild);
      const head = d.createElement('div'); head.style.cssText = 'margin-bottom:4px;opacity:.85';
      head.textContent = pm.freight ? `Cargo ${fmt(pm.cargoTonnage)} / ${fmt(pm.cargoCapacity)} t` : `Passengers ${fmt(pm.passengerCount)} / ${fmt(pm.passengerCapacity)} · satisfaction ${Math.round(pm.satisfaction)}`;
      P.appendChild(head);
      if (pm.freight) return;
      rows.forEach(r => {
        const row = d.createElement('div'); row.className = 'pax-row'; row.style.cssText = 'display:flex;align-items:center;gap:6px;margin:2px 0';
        const name = d.createElement('span'); name.style.cssText = 'width:38px'; name.textContent = r.code;
        const bar = d.createElement('span'); bar.style.cssText = 'flex:1;height:6px;border-radius:3px;background:rgba(148,163,184,.3);overflow:hidden;min-width:60px';
        const fill = d.createElement('span'); fill.style.cssText = `display:block;height:100%;width:${r.pct}%;background:${r.pct > 95 ? '#ef4444' : r.pct > 75 ? '#f59e0b' : '#22c55e'}`;
        bar.appendChild(fill);
        const num = d.createElement('span'); num.style.cssText = 'width:52px;text-align:right'; num.textContent = `${r.n}/${r.cap}`;
        row.appendChild(name); row.appendChild(bar); row.appendChild(num);
        P.appendChild(row);
      });
    }
    /* interior crowd of the coach whose interior is built (g = INTR.coach group, coach = pm.coachForVehicle(vi)) */
    syncInterior(g, coach) {
      if (!g || !g.userData || typeof g.userData.setOccupancy !== 'function') return -1;
      const f = coach && coach.cap ? coach.n / coach.cap : 0;
      return g.userData.setOccupancy(f);
    }
  }
  PassengerVisuals.pillText = pillText;
  PassengerVisuals.phaseText = phaseText;
  return { PassengerVisuals };
});
