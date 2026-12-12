/* UPDATE-03 I18 — the single runtime path between the game and persistent storage for the career save.
 *
 * loadAtBoot()      validate + migrate the stored save before the game reads it. Never reloads the page.
 *                   main valid            -> use it (repairs applied), refresh the last-known-good backup
 *                   main invalid / corrupt-> keep the bad copy (…_corrupt, or …_future for a newer version),
 *                                            restore from the backup if that validates, otherwise keep the
 *                                            best-effort repaired main (progress preserved where possible),
 *                                            otherwise defaults
 * write(save)       transactional write: refuse non-finite career numbers, serialise, ONE setItem of the complete
 *                   document (localStorage replaces a key atomically — the previous document stays intact if the
 *                   write throws). Quota errors: the backup copy is released and the write retried once; if it
 *                   still fails the previous save is untouched and { ok:false, error:'quota' } is returned.
 * previewImport(t)  run the full import order (SaveValidator.validateText) — nothing is written
 * applyImport(res)  back up the current save, then write the validated save (and an embedded checkpoint)
 *
 * Keys: bharatRail3Dsave (main), _backup (last known good), _corrupt (quarantined unreadable / invalid copy),
 *       _future (save from a newer game, kept untouched), _preimport (the save that was replaced by the last import).
 * Depends on window.BR3D_U3_DATA (schema + ID catalogue), BR3D_SAVE_VALIDATOR, BR3D_CHECKPOINT,
 * BR3D_BUILDER + BR3D_U2_DATA.rollingStock (custom trains). Falls back to "not available" if any is missing. */
(function () {
  'use strict';
  const KEY = 'bharatRail3Dsave', BK = KEY + '_backup', CK = KEY + '_corrupt', FK = KEY + '_future', PK = KEY + '_preimport';
  const BACKUP_EVERY_MS = 10 * 60 * 1000;
  const U3 = window.BR3D_U3_DATA || {};
  const SV = window.BR3D_SAVE_VALIDATOR;
  let catalog = null, lastBackupAt = 0, lastError = null, writes = 0, failures = 0, importLock = false;

  function ls() { try { return window.localStorage; } catch (e) { return null; } }
  function opts(mode) {
    if (!catalog) catalog = SV.buildCatalog(U3.catalog || {});
    catalog.customIds = new Set();
    return {
      schema: U3.saveSchema, catalog, mode,
      builder: window.BR3D_BUILDER || null,
      stock: window.BR3D_U2_DATA && window.BR3D_U2_DATA.rollingStock || null,
      checkpoint: window.BR3D_CHECKPOINT || null
    };
  }
  function isQuota(e) {
    return e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014);
  }
  function put(k, v) {
    const s = ls();
    try { s.setItem(k, v); return { ok: true }; } catch (e) { return { ok: false, error: isQuota(e) ? 'quota' : 'storage', detail: String(e && e.message || e).slice(0, 120) }; }
  }

  function loadAtBoot() {
    const out = { status: 'new', save: null, notes: [], result: null, source: 'defaults' };
    const s = ls();
    const pre = window.__BR3D_PREBOOT || {};
    if (!s || !SV || !U3.saveSchema) { out.status = 'unavailable'; return out; }
    const raw = s.getItem(KEY);
    if (pre.corrupt) out.notes.push('The saved progress file was unreadable and has been kept as a separate copy.');
    let res = null;
    if (raw != null) {
      res = SV.validateText(raw, opts('boot'));
      out.result = res;
      if (res.status !== 'rejected') {
        out.status = res.status; out.save = res.save; out.source = 'main';
        if (res.status === 'repaired') out.notes.push(res.repairs.length + ' save field(s) repaired: ' + res.repairs.slice(0, 3).map(r => r.path + ' ' + r.msg).join('; '));
        if (res.steps.length) out.migrated = res.from && res.from.label;
        // last known good (previous session state) — refreshed at boot and periodically while writing
        put(BK, JSON.stringify(res.save)); lastBackupAt = Date.now();
        return out;
      }
      // invalid: keep the original document untouched under a separate key
      if (res.from && res.from.id === 'future') { if (s.getItem(FK) !== raw) put(FK, raw); out.notes.push('This save comes from a newer game version and was kept unchanged (' + KEY + '_future).'); }
      else { put(CK, raw); out.notes.push('The save failed validation (' + SV.show(res.errors[0] && res.errors[0].msg) + ') and was kept as a separate copy.'); }
    }
    // backup restore
    const braw = s.getItem(BK);
    if (braw != null) {
      const br = SV.validateText(braw, opts('boot'));
      if (br.status !== 'rejected') {
        out.status = 'restored'; out.save = br.save; out.source = 'backup'; out.result = br;
        out.notes.push('Progress restored from the last good backup.');
        put(KEY, JSON.stringify(br.save));
        return out;
      }
      out.notes.push('The backup was also invalid.');
    }
    // no valid backup: keep as much as possible of a parseable-but-invalid main (not for a future version)
    if (res && res.save && !(res.from && res.from.id === 'future') && res.stage === 'done') {
      out.status = 'repaired-loss'; out.save = res.save; out.source = 'main-repaired';
      out.notes.push('Invalid values were reset to defaults; everything else was kept: ' + res.errors.slice(0, 3).map(e => e.path + ' ' + e.msg).join('; '));
      put(KEY, JSON.stringify(res.save));
      return out;
    }
    if (raw != null || pre.corrupt) out.status = 'reset';
    return out;
  }

  function write(save) {
    const s = ls();
    if (!s) return { ok: false, error: 'storage' };
    // after an import has been applied the page reloads; the running game must not overwrite it meanwhile
    // (e.g. its visibilitychange / unload persist) — writes are refused until the reload
    if (importLock) return { ok: false, error: 'locked' };
    // never persist non-finite / negative career numbers (JSON would turn NaN into null)
    for (const k of ['xp', 'coins']) {
      const v = save[k];
      if (typeof v !== 'number' || !isFinite(v) || v < 0) { failures++; lastError = { error: 'invalid', field: k, at: Date.now() }; return { ok: false, error: 'invalid', field: k }; }
    }
    let json;
    try { json = JSON.stringify(save); } catch (e) { failures++; lastError = { error: 'serialise', at: Date.now() }; return { ok: false, error: 'serialise' }; }
    let r = put(KEY, json);
    let droppedBackup = false;
    if (!r.ok && r.error === 'quota') {
      // free the redundant backup copy and retry once; the main document is more important
      try { s.removeItem(BK); droppedBackup = true; } catch (e) {}
      r = put(KEY, json);
    }
    if (!r.ok) { failures++; lastError = { error: r.error, detail: r.detail, at: Date.now() }; return { ok: false, error: r.error, droppedBackup }; }
    writes++;
    if (!droppedBackup && Date.now() - lastBackupAt > BACKUP_EVERY_MS) { if (put(BK, json).ok) lastBackupAt = Date.now(); }
    return { ok: true, bytes: json.length, droppedBackup };
  }

  function previewImport(text) {
    if (!SV || !U3.saveSchema) return { status: 'rejected', errors: [{ path: '', msg: 'save validator unavailable' }], repairs: [] };
    return SV.validateText(text, opts('import'));
  }
  function applyImport(res) {
    if (!res || res.status === 'rejected' || !res.save) return { ok: false, error: 'rejected' };
    const s = ls();
    const cur = s.getItem(KEY);
    if (cur != null) {
      // the pre-import save gets its OWN key (…_preimport) — the rolling …_backup is refreshed at the next boot
      const b = put(PK, cur);
      if (!b.ok) return { ok: false, error: 'backup-' + b.error };   // never overwrite without a backup
    }
    const w = write(res.save);
    if (!w.ok) return { ok: false, error: w.error };
    importLock = true;
    if (res.checkpoint && window.BR3D_JOURNEY && window.BR3D_JOURNEY.importCheckpoint) {
      try { window.BR3D_JOURNEY.importCheckpoint(res.checkpoint); } catch (e) {}
    }
    return { ok: true };
  }

  window.BR3D_SAVESTORE = {
    KEY, BK, CK, FK, PK, loadAtBoot, write, previewImport, applyImport,
    validator: () => SV, options: opts,
    stats: () => ({ writes, failures, lastError, lastBackupAt, importLock })
  };
})();
