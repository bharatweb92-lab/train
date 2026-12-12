/* UPDATE-03 I18 — save format detection and migration (V4.2 legacy, V4.3, V4.4, V4.5 → V4.6 schema v4).
 *
 * detectFormat(obj)           -> { id: 'legacy'|'4.3'|'4.4'|'4.5'|'4.6'|'future'|'invalid', v, label }
 * migrate(obj, schema)        -> { ok, save, from, steps[], error? }
 *   Migration is ADDITIVE: every value the player earned (XP, coins, achievements, stars, selected train,
 *   settings, custom trains, statistics …) is copied unchanged; only missing fields receive schema defaults.
 *   Values are NOT validated here (that is core/SaveValidator.js, which runs after migration).
 *   A save written by a NEWER game (v > schemaVersion) is never migrated: { ok:false, error:'future' }.
 *
 * Used by: core/SaveValidator.js (import + boot), tests/u3/save-validation.js (node). No DOM access. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BR3D_SAVE_MIGRATION = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const LABELS = {
    legacy: 'V4.2 or earlier (schema v1/v2)', '4.3': 'V4.3 (schema v3)', '4.4': 'V4.4 (schema v3 + Update 01 settings)',
    '4.5': 'V4.5 (schema v3 + custom trains)', '4.6': 'V4.6 (schema v4)', future: 'a newer game version', invalid: 'not a save'
  };
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  // deep copy that keeps non-finite numbers (a JSON round trip would turn Infinity into null and hide it from validation)
  function clone(x) {
    if (x === null || typeof x !== 'object') return x;
    if (Array.isArray(x)) return x.map(clone);
    const o = {};
    Object.keys(x).forEach(k => { o[k] = clone(x[k]); });
    return o;
  }

  function detectFormat(obj, schema) {
    const cur = schema && schema.schemaVersion || 4;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { id: 'invalid', v: null, label: LABELS.invalid };
    const v = obj.v;
    if (v === undefined || v === null) return { id: 'legacy', v: null, label: LABELS.legacy };
    if (typeof v !== 'number' || !isFinite(v) || v !== Math.floor(v) || v < 0) return { id: 'invalid', v, label: 'unreadable version ' + String(v).slice(0, 20) };
    if (v > cur) return { id: 'future', v, label: LABELS.future + ' (save schema v' + v + ')' };
    if (v < 3) return { id: 'legacy', v, label: LABELS.legacy };
    if (v === 3) {
      if (own(obj, 'customTrains')) return { id: '4.5', v, label: LABELS['4.5'] };
      if (own(obj, 'difficulty') || own(obj, 'ttMode') || own(obj, 'driveMode') || own(obj, 'vibration')) return { id: '4.4', v, label: LABELS['4.4'] };
      return { id: '4.3', v, label: LABELS['4.3'] };
    }
    return { id: '4.6', v, label: LABELS['4.6'] };
  }

  // each step only ADDS missing fields; never overwrites a present value
  function addMissing(target, defs, keys, steps, label) {
    const added = [];
    keys.forEach(k => { if (!own(target, k) && own(defs, k)) { target[k] = clone(defs[k]); added.push(k); } });
    if (added.length) steps.push(label + ': added ' + added.join(', '));
  }
  const STEPS = {
    // legacy → v3 (V4.3): economy, achievements, statistics, audio mix, comfort settings
    legacy(s, D, steps) {
      addMissing(s, D, ['stars', 'selTrain', 'sfx', 'voice', 'theme', 'garland', 'timeScale', 'autoWeather', 'noFlash', 'adaptive', 'fov', 'startClock',
        'vol', 'coins', 'xp', 'ach', 'stats', 'livery', 'liveryOwned', 'scenario', 'challengeBest', 'name', 'fpsTarget', 'batterySaver', 'hudScale'], steps, 'legacy → 4.3');
      s.v = 3;
    },
    // V4.3 → V4.4 (Update 01): difficulty, timetable mode, driving mode, camera vibration, vigilance help
    '4.3'(s, D, steps) { addMissing(s, D, ['difficulty', 'ttMode', 'driveMode', 'vibration', 'vcdHelpSeen'], steps, '4.3 → 4.4'); },
    // V4.4 → V4.5 (Update 02): custom trains
    '4.4'(s, D, steps) { addMissing(s, D, ['customTrains'], steps, '4.4 → 4.5'); },
    // V4.5 → V4.6 (Update 03): schema v4 + app stamp; nested defaults filled additively (vol, stats)
    '4.5'(s, D, steps) {
      s.v = 4; s.app = D.app || '4.6.0';
      steps.push('4.5 → 4.6: schema v4');
    }
  };
  const ORDER = ['legacy', '4.3', '4.4', '4.5'];

  function migrate(obj, schema) {
    const fmt = detectFormat(obj, schema);
    if (fmt.id === 'invalid') return { ok: false, error: 'invalid', from: fmt, steps: [] };
    if (fmt.id === 'future') return { ok: false, error: 'future', from: fmt, steps: [] };
    const D = (schema && schema.defaults) || {};
    const s = clone(obj);
    const steps = [];
    let i = ORDER.indexOf(fmt.id);
    if (i >= 0) for (; i < ORDER.length; i++) STEPS[ORDER[i]](s, D, steps);
    // nested objects: keep every present value, add missing sub-keys (e.g. a V4.3 'stats' without newer counters)
    ['vol', 'stats'].forEach(k => {
      if (s[k] && typeof s[k] === 'object' && !Array.isArray(s[k]) && D[k]) {
        const add = Object.keys(D[k]).filter(x => !own(s[k], x));
        add.forEach(x => { s[k][x] = D[k][x]; });
      }
    });
    // any remaining missing top-level default (e.g. a hand-edited v4 file)
    Object.keys(D).forEach(k => { if (!own(s, k)) s[k] = clone(D[k]); });
    s.v = schema && schema.schemaVersion || 4;
    if (!s.app) s.app = D.app || '4.6.0';
    return { ok: true, save: s, from: fmt, steps };
  }

  return { detectFormat, migrate, LABELS };
}));
