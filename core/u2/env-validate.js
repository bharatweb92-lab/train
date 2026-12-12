/* UPDATE-02 I07 — shared validator for the environment data files.
 * Used by core/Config.js at boot (window.BR3D_U2.validateEnv) and by tests/data-validate.js (require).
 * Returns an array of problem strings (empty = valid). Stable ids are enforced: every cross-reference
 * resolves by id, never by index. */
(function (root) {
  'use strict';
  const BIOS = ['steel', 'forest', 'plateau', 'coal', 'santhal', 'dry', 'south', 'city', 'farm', 'mithila', 'east'];
  const PROFILE_KEYS = ['id', 'bio', 'name', 'state', 'elevation', 'palette', 'soil', 'vegetation', 'agriculture', 'water', 'settlement', 'industry', 'roads', 'climate', 'seasons', 'landmarks'];
  const RIVER_CLASSES = ['major', 'medium', 'minor', 'stream'];
  function validateEnv(d, network) {
    const p = [];
    const need = (o, k, where) => { if (!o || o[k] === undefined) p.push(where + ': missing ' + k); };
    const uniq = (arr, where, pre) => {
      const s = new Set();
      arr.forEach(x => { if (!x || typeof x.id !== 'string') p.push(where + ': entry without id'); else { if (s.has(x.id)) p.push(where + ': duplicate id ' + x.id); if (pre && x.id.indexOf(pre) !== 0) p.push(where + ': id ' + x.id + ' must start with ' + pre); s.add(x.id); } });
      return s;
    };
    const prof = d.envProfiles && d.envProfiles.profiles, reg = d.regions && d.regions.regions;
    const lm = d.landmarks && d.landmarks.themes, sa = d.sceneryAssets && d.sceneryAssets.assets, tr = d.terrainRef;
    if (!Array.isArray(prof)) { p.push('environment-profiles: profiles[] missing'); return p; }
    if (!Array.isArray(reg)) p.push('regions: regions[] missing');
    if (!Array.isArray(lm)) p.push('landmark-themes: themes[] missing');
    if (!Array.isArray(sa)) p.push('scenery-assets: assets[] missing');
    if (!tr || !Array.isArray(tr.rivers) || !tr.riverClasses) p.push('terrain-reference: rivers/riverClasses missing');
    if (p.length) return p;
    const pIds = uniq(prof, 'environment-profiles', 'env.'), rIds = uniq(reg, 'regions', 'reg.');
    const lIds = uniq(lm, 'landmark-themes', 'lm.'), aIds = uniq(sa, 'scenery-assets', 'sa.');
    void rIds;
    // one profile per legacy biome tag (landscapeAt bios) — the generator is extended, not replaced
    BIOS.forEach(b => { const n = prof.filter(x => x.bio === b).length; if (n !== 1) p.push('environment-profiles: bio ' + b + ' has ' + n + ' profiles (need 1)'); });
    prof.forEach(x => {
      PROFILE_KEYS.forEach(k => need(x, k, x.id));
      if (x.state !== 'JH' && x.state !== 'BR') p.push(x.id + ': state must be JH or BR');
      (x.landmarks || []).forEach(l => { if (!lIds.has(l)) p.push(x.id + ': unknown landmark ' + l); });
      if (x.water && x.water.ocean) p.push(x.id + ': ocean is not allowed (landlocked region)');
      ['pondsPerKm', 'streamsPerKm'].forEach(k => { const v = x.water && x.water[k]; if (typeof v !== 'number' || v < 0 || v > 3) p.push(x.id + ': water.' + k + ' out of range'); });
      if (x.palette) ['soil', 'veg', 'dry', 'urban'].forEach(k => { if (!/^#[0-9a-f]{6}$/i.test(x.palette[k] || '')) p.push(x.id + ': palette.' + k + ' must be #rrggbb'); });
    });
    reg.forEach(r => { need(r, 'name', r.id); (r.profiles || []).forEach(id => { if (!pIds.has(id)) p.push(r.id + ': unknown profile ' + id); }); if (!(r.profiles || []).length) p.push(r.id + ': no profiles'); });
    pIds.forEach(id => { if (!reg.some(r => (r.profiles || []).indexOf(id) >= 0)) p.push(id + ': not in any region'); });
    lm.forEach(t => { (t.modules || []).forEach(m => { if (!aIds.has(m)) p.push(t.id + ': unknown asset ' + m); }); if (!(t.spacingM >= 0)) p.push(t.id + ': spacingM must be >= 0 (0 = terrain-driven)'); if (!(t.maxOff >= t.minOff)) p.push(t.id + ': maxOff < minOff'); });
    sa.forEach(a => { ['source', 'licence', 'fallback'].forEach(k => need(a, k, a.id)); if (a.source !== 'procedural' && !a.file) p.push(a.id + ': non-procedural asset needs a local file'); if (a.file && /^https?:/i.test(a.file)) p.push(a.id + ': hotlinked asset not allowed'); });
    RIVER_CLASSES.forEach(c => { const k = tr.riverClasses[c]; if (!k) p.push('terrain-reference: river class ' + c + ' missing'); else if (!(k.bedW > k.waterW && k.waterW > 0 && k.halfLen > 0)) p.push('terrain-reference: river class ' + c + ' geometry invalid'); });
    const rv = uniq(tr.rivers, 'terrain-reference.rivers', 'riv.');
    void rv;
    const edges = network && network.edges ? new Set(network.edges.map(e => e[0] + '~' + e[1])) : null;
    tr.rivers.forEach(r => {
      if (RIVER_CLASSES.indexOf(r.class) < 0) p.push(r.id + ': bad class ' + r.class);
      if (!(r.at > 0.1 && r.at < 0.9)) p.push(r.id + ': at must be inside the edge (0.1..0.9)');
      if (edges && !(edges.has(r.edge[0] + '~' + r.edge[1]) || edges.has(r.edge[1] + '~' + r.edge[0]))) p.push(r.id + ': edge ' + r.edge.join('-') + ' is not a network edge');
    });
    const srcN = (o) => o && typeof o === 'object' ? Object.keys(o).length : 0;
    if (!srcN(tr.sources)) p.push('terrain-reference: sources (attribution) missing');
    if (!srcN(d.envProfiles.sources)) p.push('environment-profiles: sources (attribution) missing');
    return p;
  }
  const api = { validateEnv, BIOS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.BR3D_U2 = root.BR3D_U2 || {}; root.BR3D_U2.validateEnv = validateEnv; }
})(typeof window !== 'undefined' ? window : globalThis);
