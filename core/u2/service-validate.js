/* UPDATE-02 Phase G — AI service / working-timetable rules validation (data/ai-services.json).
 * validateServices(d, opts) -> problems[]   opts = { aiLabels?: string[], stationIds?: Set|string[] }
 * Used by core/Config.js at boot (window.BR3D_U2.validateServices) and tests (require). */
(function (root) {
  'use strict';
  const RULES = ['all', 'junction', 'major', 'none'];
  const SCLS = ['halt', 'junction', 'major'];
  function num(x, lo, hi) { return typeof x === 'number' && isFinite(x) && x >= lo && x <= hi; }
  function validateServices(d, opts) {
    const p = [];
    opts = opts || {};
    if (!d || typeof d !== 'object') return ['ai-services: missing'];
    ['version', 'stationClass', 'classes', 'services', 'chart'].forEach(k => { if (d[k] === undefined) p.push('ai-services: missing ' + k); });
    if (p.length) return p;
    const sc = d.stationClass;
    ['T', 'J', 'S'].forEach(c => { if (SCLS.indexOf(sc[c]) < 0) p.push('stationClass ' + c + ': must map to halt|junction|major'); });
    if (!num(d.smallTerminusTracks, 2, 10)) p.push('smallTerminusTracks out of range');
    if (!num(d.chart.windowMin, 15, 720) || !num(d.chart.keepDepartedMin, 0, 60) || !num(d.chart.maxRows, 4, 40)) p.push('chart: bad windowMin / keepDepartedMin / maxRows');
    Object.keys(d.classes).forEach(id => {
      const c = d.classes[id], P = 'class ' + id + ': ';
      if (!/^[a-z0-9_]+$/.test(id)) p.push(P + 'bad id');
      if (!c || !c.stop || RULES.indexOf(c.stop.rule) < 0) { p.push(P + 'stop.rule must be one of ' + RULES.join('|')); return; }
      if (!num(c.stop.minGapKm, 0, 100)) p.push(P + 'stop.minGapKm out of range');
      SCLS.forEach(s => {
        if (!c.dwell || !num(c.dwell[s], 0, 1800)) p.push(P + 'dwell.' + s + ' out of range (0..1800 s)');
        if (!c.minDwell || !num(c.minDwell[s], 0, 1800)) p.push(P + 'minDwell.' + s + ' out of range');
        else if (c.dwell && c.minDwell[s] > c.dwell[s]) p.push(P + 'minDwell.' + s + ' > dwell.' + s);
      });
      if (c.stop.rule !== 'none' && SCLS.some(s => c.dwell && c.dwell[s] <= 0 && (c.stop.rule === 'all' || (s === 'major') || (s === 'junction' && c.stop.rule === 'junction')))) p.push(P + 'a stopping class needs dwell > 0 at the stations it stops at');
      if (!num(c.turnSec, 60, 7200) || !num(c.minTurnSec, 30, 7200) || !num(c.turnSmallSec, 30, 7200)) p.push(P + 'turnSec / minTurnSec / turnSmallSec out of range');
      else if (c.minTurnSec > c.turnSec) p.push(P + 'minTurnSec > turnSec');
      if (!num(c.allowance, 0, 0.5)) p.push(P + 'allowance out of range (0..0.5)');
      if (!num(c.loadOverrun, 0, 0.5)) p.push(P + 'loadOverrun out of range (0..0.5)');
    });
    const seen = new Set();
    const ids = opts.stationIds ? new Set(opts.stationIds) : null;
    (d.services || []).forEach(s => {
      if (!s || typeof s.label !== 'string' || !s.label) { p.push('service: missing label'); return; }
      if (seen.has(s.label)) p.push('service: duplicate label ' + s.label); seen.add(s.label);
      if (!d.classes[s.cls]) p.push(s.label + ': unknown class ' + s.cls);
      if (typeof s.no !== 'string' || !/^([0-9]{5}|[A-Z]{3,6})$/.test(s.no)) p.push(s.label + ': train number must be 5 digits or a rake code');
      if (typeof s.name !== 'string' || !s.name) p.push(s.label + ': missing name');
      ['also', 'skip'].forEach(k => {
        if (s[k] === undefined) return;
        if (!Array.isArray(s[k])) { p.push(s.label + ': ' + k + ' must be a list'); return; }
        if (ids) s[k].forEach(id => { if (!ids.has(id)) p.push(s.label + ': ' + k + ' references unknown station ' + id); });
      });
      if (s.also && s.skip && s.also.some(id => s.skip.indexOf(id) >= 0)) p.push(s.label + ': station both in also and skip');
    });
    if (opts.aiLabels) {
      opts.aiLabels.forEach(l => { if (!seen.has(l)) p.push('AI service without a timetable entry: ' + l); });
      seen.forEach(l => { if (opts.aiLabels.indexOf(l) < 0) p.push('timetable entry for an unknown AI service: ' + l); });
    }
    return p;
  }
  const api = { validateServices, RULES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.BR3D_U2 = root.BR3D_U2 || {}; root.BR3D_U2.validateServices = validateServices; }
})(typeof window !== 'undefined' ? window : globalThis);
