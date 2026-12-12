/* UPDATE-02 (Phase C / I11) — rolling-stock catalogue + consist validation.
 * validateStock(d)            -> problems[] for data/rolling-stock.json (ids, liveries, references, assets/licences)
 * validateConsist(d, c, opts) -> { ok, errors[], warnings[], lengthM, vehicles } for a built / saved consist
 *   c = { loco: {id, livery}, cars: [{id, livery}], rearLoco? }   opts = { platformM }
 * Used by core/Config.js at boot (window.BR3D_U2.validateStock), the train builder (I11) and tests (require). */
(function (root) {
  'use strict';
  const KINDS = ['loco', 'unit', 'coach', 'wagon'];
  const COUPLER_GAP = 1.35;   // game spacing between vehicles (v4.4)
  function index(d) {
    const m = new Map();
    ['locos', 'units', 'coaches', 'wagons'].forEach(k => (d[k] || []).forEach(x => m.set(x.id, x)));
    return m;
  }
  function validateStock(d) {
    const p = [];
    if (!d || typeof d !== 'object') return ['rolling-stock: missing'];
    ['liveries', 'locos', 'units', 'coaches', 'wagons', 'predefined', 'assets', 'limits'].forEach(k => { if (d[k] === undefined) p.push('rolling-stock: missing ' + k); });
    if (p.length) return p;
    const seen = new Set();
    const all = [].concat(d.locos, d.units, d.coaches, d.wagons);
    all.forEach(x => {
      if (!x || typeof x.id !== 'string' || !/^[a-z0-9_]+$/.test(x.id)) { p.push('stock: bad id ' + JSON.stringify(x && x.id)); return; }
      if (seen.has(x.id)) p.push('stock: duplicate id ' + x.id); seen.add(x.id);
      if (KINDS.indexOf(x.kind) < 0) p.push(x.id + ': bad kind ' + x.kind);
      if (!(x.len > 8 && x.len < 30)) p.push(x.id + ': length out of range ' + x.len);
      if (!d.liveries[x.livery]) p.push(x.id + ': unknown default livery ' + x.livery);
      (x.liveries || []).forEach(l => { if (!d.liveries[l]) p.push(x.id + ': unknown livery ' + l); });
      if (!(x.liveries || []).includes(x.livery)) p.push(x.id + ': default livery not in liveries[]');
    });
    Object.keys(d.liveries).forEach(k => { const L = d.liveries[k]; ['body', 'band', 'band2', 'text'].forEach(c => { if (!/^#[0-9a-fA-F]{6}$/.test(L[c] || '')) p.push('livery ' + k + ': bad colour ' + c); }); });
    const ix = index(d);
    Object.keys(d.ai || {}).forEach(t => {   // UPDATE-02 Phase F: AI service consists (optional section)
      const P = d.ai[t];
      const refs = [].concat(P.loco ? [P.loco] : [], P.unit ? [P.unit] : [], P.cars || []);
      if (!P.cars || !P.cars.length) p.push('ai ' + t + ': no cars');
      refs.forEach(r => { if (!ix.has(r[0])) p.push('ai ' + t + ': unknown stock ' + r[0]); else if (!d.liveries[r[1]]) p.push('ai ' + t + ': unknown livery ' + r[1]); });
    });
    Object.keys(d.predefined).forEach(t => {
      const P = d.predefined[t];
      const refs = [].concat(P.loco ? [P.loco] : [], P.rearLoco ? [P.rearLoco] : [], P.cars || []);
      if (!P.cars || !P.cars.length) p.push('predefined ' + t + ': no cars');
      refs.forEach(r => { if (!ix.has(r[0])) p.push('predefined ' + t + ': unknown stock ' + r[0]); else if (!d.liveries[r[1]]) p.push('predefined ' + t + ': unknown livery ' + r[1]); });
    });
    const assetIds = new Set();
    d.assets.forEach(a => {
      if (!a.id || assetIds.has(a.id)) p.push('assets: missing/duplicate id ' + a.id); assetIds.add(a.id);
      if (!a.license) p.push('asset ' + a.id + ': licence missing');
      if (!a.fallback) p.push('asset ' + a.id + ': fallback missing');
      if (a.file && /^(https?:)?\/\//.test(a.file)) p.push('asset ' + a.id + ': hotlinked file not allowed');
      if (a.type !== 'procedural' && !a.file) p.push('asset ' + a.id + ': non-procedural asset without a local file');
    });
    all.forEach(x => { if (!assetIds.has('stock.' + x.id)) p.push(x.id + ': no asset manifest entry'); });
    return p;
  }
  function validateConsist(d, c, opts) {
    const errors = [], warnings = [];
    const ix = index(d), L = d.limits || {};
    opts = opts || {};
    if (!c || typeof c !== 'object') return { ok: false, errors: ['no consist'], warnings, lengthM: 0, vehicles: 0 };
    const cars = Array.isArray(c.cars) ? c.cars : [];
    const loco = c.loco && ix.get(c.loco.id);
    if (!c.loco) errors.push('Choose a locomotive');
    else if (!loco || (loco.kind !== 'loco') || loco.builder === false) errors.push('Unknown or unavailable locomotive "' + c.loco.id + '"');
    if (cars.length < (L.minCars || 1)) errors.push('Add at least ' + (L.minCars || 1) + ' coach or wagon');
    let len = loco ? loco.len : 0, nCoach = 0, nWagon = 0, fam = new Set();
    cars.forEach((x, i) => {
      const s = x && ix.get(x.id);
      if (!s || (s.kind !== 'coach' && s.kind !== 'wagon') || s.builder === false) { errors.push('Vehicle ' + (i + 1) + ': unknown or unavailable "' + (x && x.id) + '"'); return; }
      if (x.livery && (s.liveries || []).indexOf(x.livery) < 0) errors.push('Vehicle ' + (i + 1) + ': livery "' + x.livery + '" not available for ' + s.name);
      len += COUPLER_GAP + s.len;
      if (s.kind === 'coach') { nCoach++; fam.add(s.family); } else nWagon++;
    });
    if (c.rearLoco) { const r = ix.get(c.rearLoco.id); if (!r || r.kind !== 'loco') errors.push('Unknown rear locomotive'); else len += COUPLER_GAP + r.len; }
    if (nCoach && nWagon) errors.push('Passenger coaches and freight wagons cannot run in one train');
    if (nCoach > (L.maxPassengerCars || 24)) errors.push('Too many coaches (' + nCoach + ' > ' + L.maxPassengerCars + ')');
    if (nWagon > (L.maxWagons || 45)) errors.push('Too many wagons (' + nWagon + ' > ' + L.maxWagons + ')');
    if (len > (L.maxTrainM || 760)) errors.push('Train too long (' + Math.round(len) + ' m > ' + L.maxTrainM + ' m)');
    if (loco && nWagon && (loco.use || []).indexOf('freight') < 0) warnings.push(loco.name + ' is a passenger locomotive — heavy freight will be slow to accelerate');
    if (loco && nCoach && (loco.use || []).indexOf('passenger') < 0) warnings.push(loco.name + ' is a freight locomotive');
    if (fam.size > 1) warnings.push('Mixing ICF and LHB coaches needs transition couplers (allowed, fictional operation)');
    if (opts.platformM && len > opts.platformM) warnings.push('Train ' + Math.round(len) + ' m is longer than the ' + Math.round(opts.platformM) + ' m platform — some coaches will stop off the platform');
    const vehicles = cars.length + (c.loco ? 1 : 0) + (c.rearLoco ? 1 : 0);
    if (vehicles > (L.warnRenderVehicles || 26)) warnings.push(vehicles + ' vehicles: heavier to render on low-end devices');
    return { ok: errors.length === 0, errors, warnings, lengthM: Math.round(len * 10) / 10, vehicles };
  }
  const api = { validateStock, validateConsist, COUPLER_GAP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.BR3D_U2 = root.BR3D_U2 || {}; root.BR3D_U2.validateStock = validateStock; root.BR3D_U2.validateConsist = validateConsist; }
})(typeof window !== 'undefined' ? window : globalThis);
