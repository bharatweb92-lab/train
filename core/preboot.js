/**
 * preboot.js — runs BEFORE the legacy game script. Quarantines a corrupt
 * save so the legacy loader always sees either valid JSON or nothing, and
 * records the fact for the modular shell.
 */
(function () {
  'use strict';
  var KEY = 'bharatRail3Dsave';
  var flag = { corrupt: false };
  try {
    var raw = localStorage.getItem(KEY);
    if (raw !== null) {
      try { JSON.parse(raw); } catch (e) {
        try { localStorage.setItem(KEY + '_corrupt', raw); } catch (e2) { /* quota */ }
        localStorage.removeItem(KEY);
        flag.corrupt = true;
      }
    }
  } catch (e) { flag.unavailable = true; }
  window.__BR3D_PREBOOT = flag;
})();
