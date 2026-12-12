/**
 * Bharat Rail 3D — service worker.
 * Versioned precache of the full offline shell (vendor, engine modules,
 * preserved game, data JSON, icons). Runtime cache-first for same-origin GETs
 * with network fallback. Cache version bumps wipe stale versions; saved
 * progress lives in localStorage and is never touched by cache updates.
 */
// MUST match SW_VERSION in core/boot.js — tests/data-validate.js asserts this.
// Bumping this string is what forces every client to download the new build;
// a stale value here means users keep playing the old cached game forever.
const VERSION = 'br3d-v64';   // 4.9.0 + Android 1.1.0 final streaming/cache revision
const PRECACHE = [
  './',
  './index.html',
  './manifest.json',
  './css/main.css',
  './css/shell.css',
  './css/mobile-ui.css',
  './css/mobile-hud.css',
  './css/coupling.css',
  './css/duty.css',
  './css/hud-lite.css',
  './assets/audio/manifest.json',
  './assets/audio/horn_wap7.mp3',
  './assets/audio/horn_wap7_loop.mp3',
  './assets/audio/roll_onboard.mp3',
  './assets/audio/loco_wap4_run.mp3',
  './assets/audio/station_platform.mp3',
  './assets/audio/train_pass.mp3',
  './assets/audio/rail_joints.mp3',
  './core/preboot.js',
  './core/native-android.js',
  './core/PerformanceProfiler.js',
  './core/vendor/three.r128.min.js',
  './core/legacy/game.js',
  './core/boot.js',
  './core/EventBus.js',
  './core/Engine.js',
  './core/Config.js',
  './core/AssetManager.js',
  './core/SaveManager.js',
  './core/LegacyAdapter.js',
  './core/NetworkValidator.js',
  './workers/graph-worker.js',
  './data/game-network.json',
  './data/stations-jharkhand.json',
  './data/stations-bihar.json',
  './data/landscapes.json',
  './data/regions.json',
  './data/environment-profiles.json',
  './data/terrain-reference.json',
  './data/landmark-themes.json',
  './data/scenery-assets.json',
  './core/u2/data.js',
  './core/u2/env-validate.js',
  './core/u2/environment.js',
  './core/u2/stock-validate.js',
  './core/u2/rolling-stock.js',
  './core/u2/train-builder.js',
  './core/u2/interiors.js',
  './core/u2/service-validate.js',
  './core/u2/station-chart.js',
  './core/u2/free-camera.js',
  // UPDATE-03 (4.6.0) modules
  './world/ChunkTaskQueue.js',
  './world/IncrementalChunkBuilder.js',
  './world/ChunkResourceManager.js',
  './world/ChunkScheduler.js',
  './workers/terrain-worker.js',
  './workers/scenery-worker.js',
  './core/u3/data.js',
  './core/SaveMigration.js',
  './core/SaveValidator.js',
  './core/CheckpointValidator.js',
  './core/SaveStore.js',
  './core/JourneyCheckpointManager.js',
  './gameplay/PassengerDemand.js',
  './gameplay/PassengerManager.js',
  './gameplay/PassengerVisuals.js',
  './gameplay/CabControls.js',
  './gameplay/JourneyEventManager.js',
  './gameplay/JourneyAssistant.js',
  './gameplay/Coupling.js',
  './data/cab-controls.json',
  './data/journey-events.json',
  './data/passenger-demand.json',
  './data/rolling-stock.json',
  './data/ai-services.json',
  './data/trains.json',
  './data/themes.json',
  './data/missions.json',
  './data/achievements.json',
  './data/graphics-presets.json',
  './data/save-schema.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    // addAll would fail the whole install on one 404 — add individually and report
    await Promise.all(PRECACHE.map(async (url) => {
      try { await cache.add(new Request(url, { cache: 'reload' })); }
      catch (err) { console.warn('[sw] precache miss:', url); }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key !== VERSION) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: req.url.includes('index.html') });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch (err) {
      // offline navigation fallback
      if (req.mode === 'navigate') {
        const shell = await cache.match('./index.html');
        if (shell) return shell;
      }
      return new Response('', { status: 504 });
    }
  })());
});
