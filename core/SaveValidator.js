/* UPDATE-03 I18 — save validation against the ONE versioned schema (data/save-schema.json).
 *
 * validateText(text, opts) -> Result   full IMPORT order (each stage stops on a fatal problem):
 *     1 size  2 parse  3 root object / forbidden keys / depth  4 version  5 migrate (SaveMigration)
 *     6 nested types + finite numbers + ranges  7 catalogue IDs  8 custom trains (stock-validate via
 *     BR3D_BUILDER.sanitize)  9 embedded journey checkpoint (CheckpointValidator)
 *   The caller then SHOWS the result, BACKS UP the current save and only then APPLIES (core/SaveStore.js).
 * validateObject(obj, opts) -> Result  stages 3–9 for an already-parsed value (boot load uses validateText).
 * checkRule(value, rule, path, ctx)    generic rule engine, shared with core/CheckpointValidator.js.
 * buildCatalog(src)                    ID catalogue from game data (trains, missions, achievements, themes …).
 *
 * Result = { status: 'accepted'|'repaired'|'rejected', stage, save, checkpoint, errors[], repairs[], from, steps[], summary }
 *   errors  — problems that make an IMPORT unacceptable (career progress invalid, future version, unsafe keys …)
 *   repairs — harmless fixes applied (unknown IDs dropped, out-of-range settings reset to defaults …)
 *   save    — always the best-effort repaired object (also when errors exist), so the boot path can keep as much
 *             progress as possible when no valid backup exists. Imports with errors are never applied.
 * Messages contain only sanitised, truncated values and are meant for textContent (never innerHTML).
 *
 * opts: { schema, catalog, builder (BR3D_BUILDER), stock (rolling-stock data), checkpoint (BR3D_CHECKPOINT),
 *         mode: 'import'|'boot', maxBytes }
 * UMD: window.BR3D_SAVE_VALIDATOR in the browser, require() in node tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./SaveMigration.js'));
  else root.BR3D_SAVE_VALIDATOR = factory(root.BR3D_SAVE_MIGRATION);
}(typeof self !== 'undefined' ? self : this, function (MIG) {
  'use strict';
  const FORBIDDEN = { __proto__: 1, constructor: 1, prototype: 1 };
  const isForbidden = (k) => Object.prototype.hasOwnProperty.call(FORBIDDEN, k) || k === '__proto__';
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const clone = (x) => JSON.parse(JSON.stringify(x));
  // values inside messages: short, single line, no markup characters
  function show(v) {
    let s;
    if (typeof v === 'number' && !isFinite(v)) return String(v);
    try { s = typeof v === 'string' ? v : JSON.stringify(v); } catch (e) { s = String(v); }
    if (s === undefined) s = String(v);
    s = s.replace(/[\u0000-\u001f<>&"'`\\]/g, '').slice(0, 40);
    return s.length >= 40 ? s + '…' : s;
  }
  function byteLength(text) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
    return Buffer.byteLength(text, 'utf8');
  }

  /** JSON.parse that records (and strips) forbidden keys at any depth. */
  function safeParse(text) {
    const bad = [];
    let value;
    try {
      value = JSON.parse(text, function (k, v) { if (isForbidden(k)) { bad.push(k); return undefined; } return v; });
    } catch (e) { return { ok: false, error: 'not valid JSON (' + show(e.message) + ')' }; }
    return { ok: true, value, forbidden: bad };
  }
  /** depth / key-count / string-length / forbidden-key walk (for parsed objects AND in-memory objects). */
  function inspect(v, limits) {
    const st = { depth: 0, keys: 0, longStr: 0, forbidden: [], bad: null };
    (function walk(x, d) {
      if (st.bad) return;
      if (d > st.depth) st.depth = d;
      if (d > limits.maxDepth) { st.bad = 'nested deeper than ' + limits.maxDepth + ' levels'; return; }
      if (typeof x === 'string') { if (x.length > limits.maxStringLength) st.longStr++; return; }
      if (x === null || typeof x !== 'object') return;
      if (Array.isArray(x)) { st.keys += x.length; x.forEach(y => walk(y, d + 1)); }
      else {
        if (Object.getPrototypeOf(x) !== Object.prototype && Object.getPrototypeOf(x) !== null) { st.bad = 'unexpected object prototype'; return; }
        Object.keys(x).forEach(k => { st.keys++; if (isForbidden(k)) st.forbidden.push(k); walk(x[k], d + 1); });
        if (own(x, '__proto__')) st.forbidden.push('__proto__');
      }
      if (st.keys > limits.maxKeys) st.bad = 'more than ' + limits.maxKeys + ' entries';
    })(v, 0);
    return st;
  }

  function buildCatalog(src) {
    src = src || {};
    const trains = Array.isArray(src.trains) ? src.trains.slice() : Object.keys(src.trains || {});
    const missionTitles = (src.missionTitles || (src.missions && (src.missions.missions || src.missions)) || []).map(m => typeof m === 'string' ? m : m.t);
    const achievements = (src.achievements || []).map(a => typeof a === 'string' ? a : a.id);
    const themeNames = (src.themeNames || src.themes || []).map(t => typeof t === 'string' ? t : t.name);
    const presetCount = src.presetCount != null ? src.presetCount : (src.presets || []).length;
    const stations = Array.isArray(src.stations) ? src.stations.map(s => typeof s === 'string' ? s : (s.id || s[0])) : [];
    return {
      trains: new Set(trains), missionTitles: new Set(missionTitles), achievements: new Set(achievements), themeNames: new Set(themeNames),
      themeCount: themeNames.length || src.themeCount || 0, presetCount, stations: new Set(stations),
      events: new Set((src.events || []).map(e => typeof e === 'string' ? e : e.id)), customIds: new Set()
    };
  }

  const CAT_LABEL = { missionTitles: 'mission', achievements: 'achievement', trainsOrCustom: 'train', trainsOrCustomKey: 'train', themeIndex: 'theme',
    presetIndex: 'graphics preset', themeNames: 'theme', stations: 'station', events: 'journey event' };
  function refOk(v, cat, C) {
    switch (cat) {
      case 'missionTitles': return typeof v === 'string' && C.missionTitles.has(v);
      case 'achievements': return typeof v === 'string' && C.achievements.has(v);
      case 'trainsOrCustom': return typeof v === 'string' && (C.trains.has(v) || (/^c_[a-z0-9]{1,24}$/i.test(v) && C.customIds.has(v.slice(2))));
      case 'trainsOrCustomKey': return typeof v === 'string' && (C.trains.has(v) || /^c_[a-z0-9]{1,24}$/i.test(v));
      case 'themeIndex': return Number.isInteger(v) && v >= 0 && v < C.themeCount;
      case 'presetIndex': return Number.isInteger(v) && v >= 0 && v < C.presetCount;
      case 'themeNames': return typeof v === 'string' && C.themeNames.has(v);
      case 'stations': return typeof v === 'string' && (C.stations.size === 0 || C.stations.has(v));
      case 'events': return typeof v === 'string' && C.events.has(v);
      default: return false;
    }
  }

  /**
   * Check one value against a rule. Returns { ok, value, drop } — value is the repaired value when ok === 'repaired'.
   * ctx: { C (catalog), errors[], repairs[], crit (inherited), def (default value or undefined), stage }
   */
  function checkRule(v, rule, path, ctx) {
    const crit = ctx.crit || !!rule.crit;
    const issue = (msg) => {
      if (crit) { ctx.errors.push({ path, msg }); return { ok: false, value: ctx.def !== undefined ? clone(ctx.def) : undefined, drop: ctx.def === undefined }; }
      ctx.repairs.push({ path, msg: msg + (ctx.def !== undefined ? ' → default ' + show(ctx.def) : ' → removed') });
      return { ok: 'repaired', value: ctx.def !== undefined ? clone(ctx.def) : undefined, drop: ctx.def === undefined };
    };
    if (v === null && rule.null) return { ok: true, value: null };
    if (v === undefined) return { ok: true, value: undefined, drop: true };
    switch (rule.t) {
      case 'any': return { ok: true, value: v };
      case 'bool': return typeof v === 'boolean' ? { ok: true, value: v } : issue('must be true/false, found ' + show(v));
      case 'int': case 'num': {
        if (typeof v !== 'number') return issue('must be a number, found ' + show(v));
        if (!isFinite(v)) return issue('number is not finite');
        if (rule.min != null && v < rule.min) return issue('below minimum ' + rule.min + ' (' + show(v) + ')');
        if (rule.max != null && v > rule.max) return issue('above maximum ' + rule.max + ' (' + show(v) + ')');
        if (rule.t === 'int' && !Number.isInteger(v)) { ctx.repairs.push({ path, msg: 'whole number expected, ' + show(v) + ' → ' + Math.floor(v) }); return { ok: 'repaired', value: Math.floor(v) }; }
        return { ok: true, value: v };
      }
      case 'str': {
        if (typeof v !== 'string') return issue('must be text, found ' + show(v));
        let s = v;
        if (rule.clean) s = s.replace(/[\u0000-\u001f<>&"'`\\]/g, '').replace(/\s+/g, ' ').trim();
        if (rule.max != null && s.length > rule.max) s = s.slice(0, rule.max);
        if (rule.re && !new RegExp(rule.re).test(s)) return issue('invalid text ' + show(v));
        if (rule.clean && !s) return issue('empty text');
        if (s !== v) { ctx.repairs.push({ path, msg: 'text cleaned (' + show(v) + ' → ' + show(s) + ')' }); return { ok: 'repaired', value: s }; }
        return { ok: true, value: s };
      }
      case 'enum': return rule.of.indexOf(v) >= 0 ? { ok: true, value: v } : issue('unsupported value ' + show(v));
      case 'ref': return refOk(v, rule.cat, ctx.C) ? { ok: true, value: v } : issue('unknown ' + (CAT_LABEL[rule.cat] || rule.cat) + ' ' + show(v));
      case 'list': {
        if (!Array.isArray(v)) return issue('must be a list');
        const out = [];
        let changed = false;
        v.slice(0, rule.max || 1000).forEach((x, i) => {
          const r = checkRule(x, rule.item, path + '[' + i + ']', Object.assign({}, ctx, { crit, def: undefined }));
          if (r.ok === true) out.push(r.value); else { changed = true; if (!r.drop && r.value !== undefined) out.push(r.value); }
        });
        if (rule.max && v.length > rule.max) { ctx.repairs.push({ path, msg: 'list longer than ' + rule.max + ', extra entries removed' }); changed = true; }
        return { ok: changed ? 'repaired' : true, value: out };
      }
      case 'map': {
        if (!isObj(v)) return issue('must be an object');
        const out = {};
        let changed = false;
        const keys = Object.keys(v);
        if (rule.maxKeys && keys.length > rule.maxKeys) return issue('too many entries (' + keys.length + ')');
        keys.forEach(k => {
          // unknown keys (IDs from another build) are dropped as a repair even inside career-progress maps
          const kr = checkRule(k, rule.key, path + '.' + k, Object.assign({}, ctx, { crit: false, def: undefined, errors: [], repairs: [] }));
          if (kr.ok !== true || kr.value !== k) { ctx.repairs.push({ path: path + '.' + show(k), msg: 'unknown ' + (CAT_LABEL[rule.key.cat] || 'entry') + ' removed' }); changed = true; return; }
          const r = checkRule(v[k], rule.val, path + '.' + k, Object.assign({}, ctx, { crit, def: undefined }));
          if (r.ok === true) out[k] = r.value;
          else { changed = true; if (!r.drop && r.value !== undefined) out[k] = r.value; }
        });
        return { ok: changed ? 'repaired' : true, value: out };
      }
      case 'obj': {
        if (!isObj(v)) return issue('must be an object');
        const out = {};
        let changed = false;
        Object.keys(v).forEach(k => {
          const sub = rule.fields[k];
          if (!sub) {
            if (rule.open === true) { out[k] = v[k]; return; }
            ctx.repairs.push({ path: path + '.' + show(k), msg: 'unknown field removed' }); changed = true; return;
          }
          const d = ctx.def && isObj(ctx.def) && own(ctx.def, k) ? ctx.def[k] : undefined;
          const r = checkRule(v[k], sub, path + '.' + k, Object.assign({}, ctx, { crit, def: d }));
          if (r.ok === true) out[k] = r.value;
          else { changed = true; if (!r.drop && r.value !== undefined) out[k] = r.value; }
        });
        return { ok: changed ? 'repaired' : true, value: out };
      }
      default: return issue('no rule');
    }
  }

  function summary(s) {
    if (!isObj(s)) return null;
    return {
      xp: s.xp, coins: s.coins, stars: isObj(s.stars) ? Object.values(s.stars).reduce((a, b) => a + (+b || 0), 0) : 0,
      missionsStarred: isObj(s.stars) ? Object.keys(s.stars).length : 0, achievements: isObj(s.ach) ? Object.keys(s.ach).length : 0,
      customTrains: Array.isArray(s.customTrains) ? s.customTrains.length : 0, selTrain: s.selTrain, journeys: s.stats && s.stats.journeys
    };
  }

  function finish(res) {
    res.status = res.errors.length ? 'rejected' : (res.repairs.length ? 'repaired' : 'accepted');
    res.summary = summary(res.save);
    return res;
  }

  function validateObject(obj, opts) {
    opts = opts || {};
    const schema = opts.schema, L = schema.limits;
    const res = { status: null, stage: null, save: null, checkpoint: null, errors: [], repairs: [], from: null, steps: [], summary: null };
    const fatal = (stage, msg) => { res.stage = stage; res.errors.push({ path: '', msg }); return finish(res); };
    // 3 root
    res.stage = 'root';
    if (!isObj(obj)) return fatal('root', 'the file does not contain a save object');
    const ins = inspect(obj, L);
    if (ins.bad) return fatal('root', ins.bad);
    if (ins.forbidden.length) return fatal('root', 'unsafe key ' + show(ins.forbidden[0]) + ' found');
    if (!['v', 'xp', 'coins', 'stars', 'ach', 'stats', 'selTrain', 'customTrains'].some(k => own(obj, k))) return fatal('root', 'this file does not look like a Bharat Rail 3D save (no version or progress fields)');
    // 4 version
    res.stage = 'version';
    const fmt = MIG.detectFormat(obj, schema);
    res.from = fmt;
    if (fmt.id === 'future') return fatal('version', 'this save was written by a newer game version (schema v' + show(fmt.v) + '); this game reads up to v' + schema.schemaVersion);
    if (fmt.id === 'invalid') return fatal('version', fmt.label);
    // 5 migrate
    res.stage = 'migrate';
    let src = obj;
    let cp = null;
    if (own(src, 'journeyCheckpoint')) { cp = src.journeyCheckpoint; src = Object.assign({}, src); delete src.journeyCheckpoint; }
    const m = MIG.migrate(src, schema);
    if (!m.ok) return fatal('migrate', 'migration failed: ' + m.error);
    res.steps = m.steps;
    const s = m.save;
    const C = opts.catalog || buildCatalog({});
    C.customIds = new Set();
    // 8 (prepared) custom trains — sanitized first so that 'c_<id>' references can be checked in stage 7
    let custom = { list: [], problems: [] };
    const ctRule = schema.fields.customTrains;
    if (s.customTrains != null && !Array.isArray(s.customTrains)) {
      res.errors.push({ path: 'customTrains', msg: 'must be a list' });
      s.customTrains = [];
    } else if (Array.isArray(s.customTrains)) {
      if (s.customTrains.length > L.maxCustomTrains * 2) res.errors.push({ path: 'customTrains', msg: 'too many custom trains (' + s.customTrains.length + ')' });
      if (opts.builder && opts.stock) custom = opts.builder.sanitize(s.customTrains, opts.stock);
      else custom = { list: s.customTrains.slice(0, L.maxCustomTrains), problems: s.customTrains.length ? ['custom trains not checked (catalogue unavailable)'] : [] };
      custom.list.forEach(c => C.customIds.add(c.id));
    }
    // 6 + 7 nested types, finite numbers, ranges, catalogue IDs (single pass over the rule tree)
    res.stage = 'fields';
    const D = schema.defaults;
    const out = {};
    Object.keys(s).forEach(k => {
      if (k === 'customTrains') return;
      const rule = schema.fields[k];
      if (!rule) { res.repairs.push({ path: show(k), msg: 'unknown field removed' }); return; }
      const ctx = { C, errors: res.errors, repairs: res.repairs, crit: false, def: own(D, k) ? D[k] : undefined };
      const r = checkRule(s[k], rule, k, ctx);
      if (r.ok === true || !r.drop) { if (r.value !== undefined) out[k] = r.value; }
    });
    // 8 custom trains (report)
    res.stage = 'customTrains';
    if (ctRule) {
      out.customTrains = custom.list;
      custom.problems.forEach(p => res.repairs.push({ path: 'customTrains', msg: show(p).length >= 40 ? String(p).replace(/[<>&"'`\\]/g, '').slice(0, 120) : show(p) }));
      // a renamed / repaired custom train must keep a stable reference
      if (Array.isArray(s.customTrains)) {
        const before = s.customTrains.filter(c => c && typeof c === 'object').map(c => String(c.id || ''));
        const lost = before.filter(id => !C.customIds.has(id.replace(/[^a-z0-9]/gi, '').slice(0, 12)));
        if (lost.length && custom.problems.length === 0) res.repairs.push({ path: 'customTrains', msg: lost.length + ' custom train id(s) renumbered' });
      }
    }
    // the selected train must still exist after custom-train repair
    if (out.selTrain && !refOk(out.selTrain, 'trainsOrCustom', C)) { res.repairs.push({ path: 'selTrain', msg: 'selected train ' + show(out.selTrain) + ' no longer exists → wap4' }); out.selTrain = 'wap4'; }
    if (out.scenario && out.scenario.train && !refOk(out.scenario.train, 'trainsOrCustom', C)) { res.repairs.push({ path: 'scenario.train', msg: 'scenario train removed' }); out.scenario = null; }
    if (out.scenario && (out.scenario.route == null || out.scenario.theme == null)) { res.repairs.push({ path: 'scenario', msg: 'incomplete saved scenario removed' }); out.scenario = null; }
    // required progress containers always exist
    ['stars', 'ach', 'stats', 'vol'].forEach(k => { if (!isObj(out[k])) out[k] = clone(D[k]); });
    Object.keys(D.stats).forEach(k => { if (!own(out.stats, k)) out.stats[k] = D.stats[k]; });
    Object.keys(D.vol).forEach(k => { if (!own(out.vol, k)) out.vol[k] = D.vol[k]; });
    Object.keys(D).forEach(k => { if (!own(out, k)) out[k] = clone(D[k]); });
    out.v = schema.schemaVersion; out.app = schema.appVersion;
    res.save = out;
    // 9 embedded journey checkpoint (optional, only in exported files)
    res.stage = 'checkpoint';
    if (cp != null) {
      if (opts.checkpoint) {
        const cr = opts.checkpoint.validate(cp, { schema, catalog: C, builder: opts.builder, stock: opts.stock });
        if (cr.ok) res.checkpoint = cr.checkpoint;
        else res.repairs.push({ path: 'journeyCheckpoint', msg: 'saved journey is invalid and was not imported (' + show(cr.errors[0] && cr.errors[0].msg) + ')' });
      } else res.repairs.push({ path: 'journeyCheckpoint', msg: 'saved journey not imported (validator unavailable)' });
    }
    res.stage = 'done';
    return finish(res);
  }

  function validateText(text, opts) {
    opts = opts || {};
    const schema = opts.schema;
    const res = { status: null, stage: 'size', save: null, checkpoint: null, errors: [], repairs: [], from: null, steps: [], summary: null };
    const fatal = (stage, msg) => { res.stage = stage; res.errors.push({ path: '', msg }); return finish(res); };
    // 1 size
    if (typeof text !== 'string') return fatal('size', 'no text');
    const max = opts.maxBytes || schema.limits.maxImportBytes;
    const bytes = byteLength(text);
    if (bytes > max) return fatal('size', 'file is too large (' + Math.round(bytes / 1024) + ' KB, limit ' + Math.round(max / 1024) + ' KB)');
    if (!text.trim()) return fatal('size', 'file is empty');
    // 2 parse
    const p = safeParse(text);
    if (!p.ok) return fatal('parse', p.error);
    if (p.forbidden.length) return fatal('root', 'unsafe key ' + show(p.forbidden[0]) + ' found');
    const r = validateObject(p.value, opts);
    r.bytes = bytes;
    return r;
  }

  /** one line for the UI (plain text). */
  function describe(res) {
    const S = res.summary;
    const what = S ? `XP ${S.xp}, ${S.coins} coins, ${S.stars} stars, ${S.achievements} achievements, ${S.customTrains} custom train${S.customTrains === 1 ? '' : 's'}` : '';
    const from = res.from && res.from.label ? res.from.label : 'unknown format';
    if (res.status === 'rejected') return 'Rejected — ' + (res.errors[0] ? (res.errors[0].path ? res.errors[0].path + ': ' : '') + res.errors[0].msg : 'invalid save') + (res.errors.length > 1 ? ` (+${res.errors.length - 1} more)` : '');
    if (res.status === 'repaired') return `Repaired — ${from}: ${what}. ${res.repairs.length} fix${res.repairs.length === 1 ? '' : 'es'}: ` + res.repairs.slice(0, 3).map(x => x.path + ' ' + x.msg).join('; ') + (res.repairs.length > 3 ? ' …' : '');
    return `Accepted — ${from}: ${what}.`;
  }

  return { validateText, validateObject, checkRule, buildCatalog, safeParse, inspect, describe, show, refOk };
}));
