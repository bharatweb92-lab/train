/* Bharat Rail 3D — native Android integration (no-op in regular browsers). */
(() => {
  'use strict';

  const cap = window.Capacitor;
  if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return;
  if (typeof cap.getPlatform === 'function' && cap.getPlatform() !== 'android') return;

  const plugins = cap.Plugins || {};
  const App = plugins.App;
  const Filesystem = plugins.Filesystem;
  const Share = plugins.Share;
  const SafeArea = plugins.SafeArea;
  const SplashScreen = plugins.SplashScreen;

  document.documentElement.classList.add('native-android');

  const style = document.createElement('style');
  style.textContent = `
    .native-android, .native-android body { overscroll-behavior: none; }
    .native-android body { -webkit-tap-highlight-color: transparent; }
    .native-android body:not(.inMenu) { user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
    .native-android .glass, .native-android #ntesModal, .native-android #hudInfo {
      backdrop-filter: none !important; -webkit-backdrop-filter: none !important;
    }
    #androidNativeNotice { position: fixed; z-index: 10000; left: 50%; bottom: calc(var(--sa-b, 0px) + 18px);
      transform: translateX(-50%); max-width: min(90vw, 440px); padding: 10px 16px; border-radius: 12px;
      background: rgba(15, 23, 42, .96); border: 1px solid rgba(251, 191, 36, .55); color: #f8fafc;
      font: 600 13px/1.35 system-ui, sans-serif; text-align: center; pointer-events: none;
      box-shadow: 0 8px 30px rgba(0, 0, 0, .45); }
  `;
  document.head.appendChild(style);

  let noticeTimer = 0;
  function notify(text) {
    let el = document.getElementById('androidNativeNotice');
    if (!el) {
      el = document.createElement('div');
      el.id = 'androidNativeNotice';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  const visible = (el) => {
    if (!el || el.classList.contains('hidden') || el.hidden) return false;
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0;
  };
  const byId = (id) => document.getElementById(id);
  const clickIfVisible = (id) => {
    const el = byId(id);
    if (!visible(el)) return false;
    el.click();
    return true;
  };

  let barsHidden = null;
  async function syncSystemBars(force = false) {
    if (!SafeArea || !document.body) return;
    const shouldHide = !document.body.classList.contains('inMenu') &&
      !!byId('loadScreen')?.classList.contains('done');
    if (!force && shouldHide === barsHidden) return;
    barsHidden = shouldHide;
    try {
      await SafeArea.setSystemBarsStyle({ style: 'DARK' });
      const method = shouldHide ? 'hideSystemBars' : 'showSystemBars';
      if (typeof SafeArea[method] === 'function') await SafeArea[method]({});
    } catch (err) {
      console.info('[android] system bar update skipped:', err && err.message ? err.message : err);
    }
  }

  let lastExitRequest = 0;
  function handleBackButton() {
    // Close transient UI before changing the underlying screen.
    if (document.body.classList.contains('hud-peek') && clickIfVisible('hudInfo')) return;
    if (visible(byId('cplPanel'))) {
      const close = byId('cplPanel').querySelector('[data-act="close"]');
      if (close) { close.click(); return; }
    }
    if (visible(byId('paxPanel')) && clickIfVisible('hudPass')) return;

    const closers = [
      ['saveImportConfirm', 'btnSaveImportCancel'],
      ['chartModal', 'scClose'],
      ['ntesModal', 'btnCloseNtes'],
      ['routePanel', 'rpClose'],
      ['moreDrawer', 'btnCloseTools'],
      ['bigMap', 'bigMap']
    ];
    for (const [panelId, buttonId] of closers) {
      if (visible(byId(panelId)) && clickIfVisible(buttonId)) return;
    }

    if (document.body.classList.contains('photoMode') && byId('btnPhoto')) {
      byId('btnPhoto').click();
      return;
    }

    const screenBackButtons = [
      ['pauseMenu', 'btnResume'],
      ['scrBuilder', 'tbBack'],
      ['scrNetwork', 'btnBackNetwork'],
      ['scrThemes', 'btnBackThemes'],
      ['scrModes', 'btnBackModes'],
      ['scrProfile', 'btnBackProfile'],
      ['scrMissions', 'btnBackMissions'],
      ['scrTrains', 'btnBackTrains'],
      ['scrHelp', 'btnBackHelp'],
      ['scrSettings', 'btnBackSettings'],
      ['missionModal', 'btnResToMain']
    ];
    for (const [screenId, buttonId] of screenBackButtons) {
      if (visible(byId(screenId)) && clickIfVisible(buttonId)) return;
    }

    if (!document.body.classList.contains('inMenu') && clickIfVisible('btnPause')) return;

    const now = Date.now();
    if (now - lastExitRequest < 2200) {
      if (App && typeof App.exitApp === 'function') App.exitApp();
      return;
    }
    lastExitRequest = now;
    notify('Press Back again to exit Bharat Rail 3D');
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error || new Error('Could not read file'));
      reader.onload = () => {
        const result = String(reader.result || '');
        resolve(result.slice(result.indexOf(',') + 1));
      };
      reader.readAsDataURL(blob);
    });
  }

  let sharing = false;
  async function shareDownload(href, requestedName) {
    if (!Filesystem || !Share) {
      notify('File sharing is unavailable in this Android build');
      return false;
    }
    if (sharing) {
      notify('A file is already ready to save or share');
      return false;
    }
    sharing = true;
    try {
      const isJson = /\.json$/i.test(requestedName || '');
      const fallbackName = isJson ? 'bharat-rail-3d-save.json' : `BharatRail3D-${Date.now()}.png`;
      const filename = String(requestedName || fallbackName).replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100);
      let base64;
      if (href.startsWith('data:')) {
        const comma = href.indexOf(',');
        if (comma < 0) throw new Error('Invalid data URL');
        if (/;base64/i.test(href.slice(0, comma))) base64 = href.slice(comma + 1);
        else base64 = await blobToBase64(new Blob([decodeURIComponent(href.slice(comma + 1))]));
      } else {
        const response = await fetch(href);
        if (!response.ok) throw new Error(`Could not read export (${response.status})`);
        base64 = await blobToBase64(await response.blob());
      }

      const written = await Filesystem.writeFile({
        path: `exports/${Date.now()}-${filename}`,
        data: base64,
        directory: 'CACHE',
        recursive: true
      });
      notify('Choose Save to Files, Downloads, or a sharing app');
      await Share.share({
        title: isJson ? 'Bharat Rail 3D save backup' : 'Bharat Rail 3D screenshot',
        url: written.uri,
        dialogTitle: isJson ? 'Save or share your backup' : 'Save or share your screenshot'
      });
      return true;
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      if (!/cancel/i.test(message)) {
        console.error('[android] file export failed:', err);
        notify('Could not export the file. Please try again.');
      }
      return false;
    } finally {
      sharing = false;
    }
  }

  // The web game intentionally creates disconnected <a download> elements for
  // JSON saves and PNG screenshots. WebView does not download those by itself,
  // so route them through Filesystem + Android's native share/save sheet.
  const nativeAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function androidAnchorClick(...args) {
    if (this.hasAttribute('download') && /^(?:blob|data):/i.test(this.href)) {
      void shareDownload(this.href, this.getAttribute('download'));
      return undefined;
    }
    return nativeAnchorClick.apply(this, args);
  };

  function onReady() {
    syncSystemBars(true);
    if (SplashScreen && typeof SplashScreen.hide === 'function') {
      SplashScreen.hide().catch(() => {});
    }
    const observer = new MutationObserver(() => syncSystemBars());
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    const loading = byId('loadScreen');
    if (loading) observer.observe(loading, { attributes: true, attributeFilter: ['class'] });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onReady, { once: true });
  else onReady();

  window.addEventListener('focus', () => syncSystemBars(true));
  document.addEventListener('contextmenu', (event) => {
    if (!document.body.classList.contains('inMenu') || event.target instanceof HTMLCanvasElement) {
      event.preventDefault();
    }
  });

  if (App && typeof App.addListener === 'function') {
    App.addListener('backButton', handleBackButton);
    App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) setTimeout(() => syncSystemBars(true), 120);
    });
  }

  // Small public surface for diagnostics and future native integrations.
  window.BR3DAndroid = Object.freeze({
    handleBackButton,
    syncSystemBars,
    shareDownload
  });
})();
