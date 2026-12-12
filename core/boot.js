/**
 * boot.js — modular shell entry point.
 *
 * Order matters: the preserved legacy engine (classic script) has already
 * booted by the time this deferred module runs. The shell adds coordination
 * around it — data registry, save tools, capability detection, optional
 * network validation, service worker — without touching gameplay logic.
 */
import { VERSION } from './Engine.js';
import { EventBus, TOPICS } from './EventBus.js';
import { Engine } from './Engine.js';
import { AssetManager } from './AssetManager.js';
import { Config } from './Config.js';
import { SaveManager } from './SaveManager.js';
import { LegacyAdapter } from './LegacyAdapter.js';
import { validateNetwork } from './NetworkValidator.js';

const SW_VERSION = 'br3d-v57';   // UPDATE-03 (4.6.0) + Android native bridge

async function registerServiceWorker() {
  // Capacitor bundles every asset inside the APK. Avoid a second WebView cache
  // that could hold stale assets after an app update; keep the SW for web/PWA.
  if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
    return { supported: false, reason: 'native-bundle' };
  }
  if (!('serviceWorker' in navigator)) return { supported: false };
  try {
    const reg = await navigator.serviceWorker.register('./service-worker.js', { scope: './' });
    return { supported: true, scope: reg.scope };
  } catch (e) {
    // sandboxed previews / insecure contexts land here — game runs normally
    console.info('[sw] registration skipped:', e.message);
    return { supported: false, reason: e.message };
  }
}

/** Inject the Save Management row into the legacy Settings screen. */
function injectSaveTools(save) {
  const screen = document.getElementById('scrSettings');
  if (!screen || document.getElementById('btnSaveExport')) return;
  const row = document.createElement('div');
  row.className = 'set-row';
  row.innerHTML = `
    <div><strong>💾 Save Management</strong>
      <div style="font-size:11.5px;color:#93c5fd">Export a backup file, or import a saved backup (applies after reload)</div>
      <div id="saveToolsStatus" style="font-size:10.5px;color:#94a3b8;margin-top:2px;white-space:pre-line"></div>
      <div id="saveImportConfirm" style="display:none;gap:8px;margin-top:6px">
        <button class="mbtn btn-teal" style="padding:8px 12px;min-height:38px" id="btnSaveImportApply">Apply import</button>
        <button class="mbtn btn-blue" style="padding:8px 12px;min-height:38px" id="btnSaveImportCancel">Cancel</button>
      </div>
    </div>
    <div style="display:flex;gap:8px">
      <button class="mbtn btn-blue" style="padding:10px 14px;min-height:42px" id="btnSaveExport">Export</button>
      <button class="mbtn btn-teal" style="padding:10px 14px;min-height:42px" id="btnSaveImport">Import</button>
    </div>`;
  const resetRow = [...screen.querySelectorAll('.set-row')].find(r => r.querySelector('#btnReset'));
  if (resetRow) resetRow.parentNode.insertBefore(row, resetRow);
  else screen.querySelector('.scr-wrap') && screen.querySelector('.scr-wrap').appendChild(row);

  const status = (t) => { const el = document.getElementById('saveToolsStatus'); if (el) el.textContent = t; };
  document.getElementById('btnSaveExport').addEventListener('click', () => {
    const raw = save.export();
    const isNative = window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform();
    status(raw
      ? (isNative
        ? `Backup ready (${raw.length} bytes) — choose Save to Files, Downloads, or a sharing app`
        : `Exported ${raw.length} bytes (also copied to clipboard)`)
      : 'No save found to export');
  });
  let pending = null;
  const confirmRow = document.getElementById('saveImportConfirm');
  document.getElementById('btnSaveImportApply').addEventListener('click', () => {
    if (!pending) return;
    const r = save.apply(pending);
    confirmRow.style.display = 'none';
    status(r.ok ? 'Imported (' + pending.status + ') — previous save backed up · reloading…' : '⛔ Import not applied: ' + r.error + ' (your current save is unchanged)');
    pending = null;
  });
  document.getElementById('btnSaveImportCancel').addEventListener('click', () => {
    pending = null; confirmRow.style.display = 'none'; status('Import cancelled — nothing was changed');
  });
  document.getElementById('btnSaveImport').addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = () => {
      const file = input.files && input.files[0];
      if (!file) return;
      const fr = new FileReader();
      fr.onload = () => {
        // UPDATE-03 I18: validate everything first, SHOW the result, apply only after confirmation
        const res = save.preview(String(fr.result || ''));
        pending = res.status === 'rejected' ? null : res;
        const icon = res.status === 'accepted' ? '✅ ' : res.status === 'repaired' ? '🛠 ' : '⛔ ';
        status(icon + res.text + (pending ? '\nYour current progress will be backed up before the import is applied.' : ''));
        confirmRow.style.display = pending ? 'flex' : 'none';
      };
      fr.readAsText(file);
    };
    input.click();
  });
}

function showSaveLoadNotice(L) {
  if (!L || !L.notes || !L.notes.length || L.status === 'accepted' || L.status === 'new') return;
  const box = document.createElement('div');
  box.id = 'saveNotice';
  box.setAttribute('role', 'status');
  box.style.cssText = 'position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:9000;max-width:min(560px,92vw);background:#0f172aee;color:#e2e8f0;border:1px solid #f59e0b;border-radius:10px;padding:10px 12px;font:12.5px/1.4 system-ui,sans-serif;display:flex;gap:10px;align-items:flex-start';
  const txt = document.createElement('div');
  const head = { repaired: '🛠 Save repaired', restored: '♻️ Save restored from backup', 'repaired-loss': '🛠 Save repaired', reset: '⚠️ Save could not be loaded' }[L.status] || '💾 Save notice';
  txt.textContent = head + ' — ' + L.notes.join(' ');      // plain text only
  const ok = document.createElement('button');
  ok.className = 'mbtn btn-blue'; ok.textContent = 'OK'; ok.style.cssText = 'padding:6px 12px;min-height:34px';
  ok.addEventListener('click', () => box.remove());
  box.append(txt, ok);
  document.body.appendChild(box);
}

async function main() {
  const bus = new EventBus();
  const engine = new Engine(bus);
  const assets = new AssetManager(bus);
  const config = new Config(bus, assets);
  const save = new SaveManager(bus, config);
  const adapter = new LegacyAdapter(bus);

  engine.register({ name: 'assets', api: { init: () => {}, dispose: () => assets.sweep() } });
  engine.register({
    name: 'config',
    api: {
      init: () => {}, load: () => config.load(), pause: () => {}, resume: () => {}, dispose: () => {}
    }
  });
  engine.register({ name: 'save', api: { init: () => save.init(), dispose: () => save.dispose() } });
  engine.register({ name: 'legacy', api: { init: () => adapter.init() } });

  // quiet boot diagnostics (visible with ?debug=1)
  if (location.search.includes('debug=1')) {
    bus.onAny((topic, payload) => console.info(`[br3d] ${topic}`, payload || ''));
  }
  bus.on(TOPICS.ENGINE_ERROR, (e) => console.error('[engine:error]', e.message));
  if (window.__BR3D_PREBOOT && window.__BR3D_PREBOOT.corrupt) {
    bus.emit(TOPICS.SAVE_CORRUPT, { quarantined: true, backup: 'bharatRail3Dsave_corrupt' });
    console.warn('[save] corrupt save quarantined as bharatRail3Dsave_corrupt — fresh defaults applied');
  }

  await engine.start();

  // UPDATE-03 I18: tell the player what happened to their save at boot (repaired / restored / kept / reset)
  showSaveLoadNotice(window.__BR3D_SAVELOAD);

  // save tools into the settings screen
  injectSaveTools(save);

  const sw = await registerServiceWorker();

  // visible build identity: the user must be able to VERIFY they are running
  // the new build (stale service-worker caches were a delivered-defect source)
  try {
    const meta = document.getElementById('lsMeta');
    if (meta) meta.textContent = `build ${VERSION} · cache ${SW_VERSION}`;
  } catch (e) {}

  // public facade for tools, tests and future systems.
  // Mounted BEFORE optional diagnostics: ?validate=1 network checking must
  // never delay service-worker registration or tool access (it runs after).
  window.BR3D = Object.freeze({
    version: VERSION,
    swVersion: SW_VERSION,
    bus, engine, assets, config, save, adapter,
    capabilities: engine.capabilities,
    sw,
    perf: { profiler: window.__BR3D_PERF || null, overlayEnabled: false }
  });
  console.info(`%c Bharat Rail 3D ${VERSION} — modular shell active ` +
    `(data: ${config.loadedCount} files · sw: ${sw.supported ? 'on' : 'off'} · webgl${engine.capabilities.webgl2 ? '2' : '1'})`,
    'background:#0a1020;color:#fbbf24;padding:2px 6px;border-radius:4px');

  // optional off-thread network validation (?validate=1) — diagnostic only
  if (location.search.includes('validate=1')) {
    const res = await validateNetwork(config);
    console.info('[br3d] network validation:', JSON.stringify(res));
    if (res.unreachable !== 0) console.error('[br3d] UNREACHABLE PAIRS DETECTED:', res.unreachable);
  }
}

main().catch(e => {
  console.error('[boot] fatal:', e);
  const el = document.getElementById('loadScreen');
  if (el && e && /validation/i.test(e.message)) {
    el.style.pointerEvents = 'auto';
    el.querySelector('.ls-bar') && (el.querySelector('.ls-bar').style.display = 'none');
    const tip = document.getElementById('lsTip');
    if (tip) tip.textContent = 'Game data files failed validation — see browser console for details.';
  }
});
