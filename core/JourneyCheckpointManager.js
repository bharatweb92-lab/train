/* UPDATE-03 I17 — journey checkpoints and resume.
 *
 * The game (core/legacy/game.js, tools/u3/p3_60_journey.py) attaches a provider:
 *   BR3D_JOURNEY.attach({ capture(reason) -> checkpoint | null (null = not a stable moment / no journey),
 *                         resume(checkpoint) -> { ok, error }, route() -> { trackLen, stationCount, from, to, hash },
 *                         active() -> bool (a journey is being driven), summary(cp) -> display text })
 * and reports journey events through BR3D_JOURNEY.onEvent(kind, info):
 *   start · arrival · boarded · departed · objective · pause · menu · complete (clears) · tick
 *
 * Storage: localStorage `bharatRail3Dsave_journey` (current) + `…_journey_prev` (the previous good checkpoint).
 *   save(reason): capture → JSON → size limit (schema.checkpoint.maxBytes) → full validation with
 *   core/CheckpointValidator.js against the live route → ONE setItem. A checkpoint that would not load is never written;
 *   the previous one stays. Quota: drop `_prev`, retry once.
 *   load(): parse → validate (all-or-nothing) → { ok, checkpoint } ; invalid → { ok:false, errors } and the bad copy
 *   is moved to `…_journey_bad` (the game starts normally).
 * Writes are rate-limited (timer checkpoints every 30 s of driving; event checkpoints at most every 1.5 s) and
 * suppressed while the save system holds the import write-lock. */
(function () {
  'use strict';
  const KEY = 'bharatRail3Dsave_journey', PREV = KEY + '_prev', BAD = KEY + '_bad';
  const TIMER_S = 30, MIN_GAP_MS = 1500;
  const U3 = window.BR3D_U3_DATA || {};
  let P = null, lastAt = 0, lastTimerAt = 0, seq = 0, writes = 0, failures = 0, lastError = null, lastReason = null, disabled = false;
  const listeners = [];

  function ls() { try { return window.localStorage; } catch (e) { return null; } }
  function schema() { return U3.saveSchema; }
  function maxBytes() { const s = schema(); return (s && s.checkpoint && s.checkpoint.maxBytes) || 400000; }
  function validator() { return window.BR3D_CHECKPOINT || null; }
  function vopts(live) {
    const SS = window.BR3D_SAVESTORE, o = SS && SS.options ? SS.options('import') : {};
    return { schema: schema(), catalog: o.catalog, builder: o.builder, stock: o.stock, route: live || null };
  }
  function locked() { const SS = window.BR3D_SAVESTORE; return !!(SS && SS.stats && SS.stats().importLock); }
  function emit(t, d) { listeners.forEach(f => { try { f(t, d); } catch (e) {} }); }

  function validate(cp, live) {
    const V = validator();
    if (!V || !schema()) return { ok: false, errors: [{ path: '', msg: 'checkpoint validator unavailable' }] };
    return V.validate(cp, vopts(live));
  }

  function save(reason, force) {
    if (!P || disabled || locked()) return { ok: false, error: disabled ? 'disabled' : (P ? 'locked' : 'no-provider') };
    const now = Date.now();
    if (!force && now - lastAt < MIN_GAP_MS) return { ok: false, error: 'rate' };
    let cp;
    try { cp = P.capture(reason); } catch (e) { lastError = 'capture: ' + (e && e.message); failures++; return { ok: false, error: 'capture' }; }
    if (!cp) return { ok: false, error: 'unstable' };
    cp.seq = ++seq;
    let text;
    try { text = JSON.stringify(cp); } catch (e) { lastError = 'serialise'; failures++; return { ok: false, error: 'serialise' }; }
    if (text.length > maxBytes()) { lastError = 'too large (' + text.length + ' bytes)'; failures++; return { ok: false, error: 'size' }; }
    const live = P.route ? P.route() : null;
    const v = validate(JSON.parse(text), live);
    if (!v.ok) { lastError = 'self-check: ' + (v.errors[0] ? v.errors[0].path + ' ' + v.errors[0].msg : '?'); failures++; console.warn('[journey] checkpoint not written —', lastError); return { ok: false, error: 'invalid', errors: v.errors }; }
    const s = ls(); if (!s) return { ok: false, error: 'storage' };
    const cur = s.getItem(KEY);
    try {
      if (cur) { try { s.setItem(PREV, cur); } catch (e) { s.removeItem(PREV); } }
      s.setItem(KEY, text);
    } catch (e) {
      try { s.removeItem(PREV); s.setItem(KEY, text); } catch (e2) { lastError = 'quota'; failures++; return { ok: false, error: 'quota' }; }
    }
    lastAt = now; writes++; lastReason = reason;
    if (reason === 'timer' || reason === 'start' || reason === 'arrival' || reason === 'departed') lastTimerAt = now;
    emit('saved', { reason, bytes: text.length, seq: cp.seq });
    return { ok: true, bytes: text.length, seq: cp.seq };
  }

  function readRaw(key) {
    const s = ls(); if (!s) return null;
    const raw = s.getItem(key || KEY); if (raw == null) return null;
    try { return JSON.parse(raw); } catch (e) { return { __unreadable: true }; }
  }
  /* load(): validates against the live route (if the game is attached) — all-or-nothing */
  function load(opt) {
    opt = opt || {};
    const cp = readRaw();
    if (!cp) return { ok: false, none: true, errors: [] };
    if (cp.__unreadable) { quarantine('unreadable'); return { ok: false, errors: [{ path: '', msg: 'checkpoint unreadable' }] }; }
    const live = opt.ignoreRoute ? null : (P && P.route ? P.route() : null);
    const v = validate(cp, live);
    if (!v.ok) {
      const routeOnly = v.errors.some(e => /^route\./.test(e.path)) && v.errors.every(e => /^route\./.test(e.path) || e.path === 'motion.sPos' || /^station\./.test(e.path));
      if (!routeOnly || opt.quarantine) quarantine(v.errors[0] ? v.errors[0].msg : 'invalid');
      return { ok: false, errors: v.errors, routeMismatch: routeOnly, checkpoint: routeOnly ? cp : null };
    }
    return { ok: true, checkpoint: v.checkpoint, raw: cp };
  }
  function quarantine(why) {
    const s = ls(); if (!s) return;
    const raw = s.getItem(KEY);
    if (raw != null) { try { s.setItem(BAD, raw); } catch (e) {} s.removeItem(KEY); }
    lastError = 'quarantined: ' + why;
    emit('quarantined', { why });
  }
  function clear(reason) {
    const s = ls(); if (!s) return;
    s.removeItem(KEY); s.removeItem(PREV);
    lastReason = 'cleared:' + (reason || '');
    emit('cleared', { reason });
  }
  function peek() {
    const cp = readRaw();
    if (!cp || cp.__unreadable || cp.kind !== 'br3d-journey') return null;
    return cp;
  }

  // ---- resume ------------------------------------------------------------------------------------------------
  function resume(opt) {
    if (!P) return { ok: false, error: 'game not ready' };
    const r = load(opt);
    if (!r.ok) {
      if (r.routeMismatch && r.checkpoint && r.checkpoint.route && r.checkpoint.route.hash != null) {
        // the journey belongs to another route: reload on that route and resume after boot
        const h = String(r.checkpoint.route.hash).replace(/^#/, '');
        location.hash = (h ? h + '&' : '') + 'resume=1';
        location.reload();
        return { ok: false, error: 'reloading', reload: true };
      }
      return { ok: false, error: r.none ? 'none' : 'invalid', errors: r.errors };
    }
    let res;
    try { res = P.resume(r.checkpoint) || { ok: false, error: 'resume failed' }; }
    catch (e) { res = { ok: false, error: 'resume: ' + (e && e.message) }; }
    if (!res.ok) { console.warn('[journey] resume failed —', res.error); emit('resumeFailed', res); }
    else { lastTimerAt = Date.now(); emit('resumed', { id: r.checkpoint.id, seq: r.checkpoint.seq }); }
    return res;
  }

  // ---- import (core/SaveStore.js applyImport) -------------------------------------------------------------------
  function importCheckpoint(cp) {
    const v = validate(cp, null);
    if (!v.ok) return { ok: false, errors: v.errors };
    const s = ls(); if (!s) return { ok: false, error: 'storage' };
    try { s.setItem(KEY, JSON.stringify(v.checkpoint)); } catch (e) { return { ok: false, error: 'quota' }; }
    return { ok: true };
  }

  function onEvent(kind, info) {
    if (!P) return;
    switch (kind) {
      case 'start': save('start', true); break;
      case 'arrival': save('arrival', true); break;
      case 'boarded': save('boarding', true); break;
      case 'departed': save('departed', true); break;
      case 'objective': save('objective'); break;
      case 'pause': case 'menu': save('pause', true); break;
      case 'complete': clear('complete'); break;
      case 'discard': clear('discard'); break;
      case 'tick':
        if (P.active && P.active() && Date.now() - lastTimerAt >= TIMER_S * 1000) { const r = save('timer'); if (!r.ok && r.error === 'unstable') lastTimerAt = Date.now() - (TIMER_S - 3) * 1000; }
        break;
    }
  }
  function attach(provider) {
    P = provider;
    const c = peek(); if (c && Number.isInteger(c.seq)) seq = Math.max(seq, c.seq);
  }
  // background / close: one last checkpoint
  function onHidden() { if (P && P.active && P.active()) save('hidden', true); }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') onHidden(); });
  window.addEventListener('pagehide', onHidden);

  window.BR3D_JOURNEY = {
    KEY, PREV, BAD, attach, onEvent, save, load, resume, clear, peek, importCheckpoint, validate,
    on: (f) => listeners.push(f),
    setDisabled: (v) => { disabled = !!v; },
    stats: () => ({ writes, failures, lastError, lastReason, seq, attached: !!P, lastAt })
  };
})();
