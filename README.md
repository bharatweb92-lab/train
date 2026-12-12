# Bharat Rail 3D — Modular Edition

A browser-based Indian train simulation set on a **fictional 139-station network** across Jharkhand & Bihar (54 JH / 85 BR stations, 151 connections). This is the modular architecture edition: the preserved single-file game ships as a vendored foundation, wrapped by a professional ES-module shell with data-driven content, a service worker, web-worker validation and a test suite.

> All railway layouts, names and controls are fictionalised game content and do not reproduce real operational infrastructure.

## Run it locally

Any static file server works (ES modules do **not** load from `file://`):

```bash
cd bharat-rail-3d
python3 -m http.server 8090        # then open http://localhost:8090/
# or: npx serve .
```

Deploy targets: Vercel / Netlify / GitHub Pages / nginx — see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Android APK

A complete offline **Capacitor Android app** is included (`com.bharatweb92.bharatrail3d`, Android 7+ / target API 36). It preserves the mobile UI and adds immersive driving, notch/gesture-bar safe areas, hardware Back navigation, native save-backup/screenshot sharing, launcher icons, and a branded splash screen. It requests **zero Android permissions**.

```bash
# Requirements: Node.js 22+, JDK 21, Android SDK 36
npm ci
npm run android:apk
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

GitHub Actions can also run all tests and produce the APK artifact automatically (`.github/workflows/android.yml`). See **[docs/ANDROID-PACKAGING.md](docs/ANDROID-PACKAGING.md)** for CI downloads, Android Studio, syncing changes, and signed Play Store APK/AAB builds.

## What's new in 4.5.0 (Update 02 of 8)

- **Environment:** rivers, bridges by span, tunnels and regional relief/biomes. Deterministic chunks; chunk generation is 30 % faster.
- **Rolling stock:** procedural models for 7 locos, 2 MU cars, 16 coach types and 6 wagon types, with 30 liveries. Plus a **Train Builder** in the Train Shed.
- **Interiors and cabs:** coach interiors for each coach family and a cab layout for each loco family. Switch sub-views with **Shift+E**.
- **AI traffic:** near AI trains use the detailed models, and the v4.4 deadlocks are fixed.
- **Timetable:** AI services have a working timetable, shown on the **Station Chart** (Shift+N).
- **Free camera** (📷 → Free): 🎯 Orbit any train, ✈️ Fly along the line, 🚶 **Walk** as the loco pilot (🚶 WALK button, then 🚆 BOARD to go back in).
- Full report: [docs/UPDATE-02-REPORT.md](docs/UPDATE-02-REPORT.md).

## Performance engine (v4.2)

- Fixed 60 Hz simulation with interpolated rendering; single central rAF loop.
- `core/PerformanceProfiler.js` — real fps/1% low/p95, CPU sim/vis/submit split, draw calls, chunks, memory. Toggle: Settings → 🧰 Performance Panel (off by default) or `?perf=1`.
- Adaptive engine: resolution scaling, degradation ladder (shadows → resolution → weather → AI detail → traffic → crowds → env anim), recovery with hysteresis — gameplay systems are never degraded.
- FPS Target (Auto/30/45/60/90/120) + Battery Saver in Settings; per-preset budgets for AI visibility, weather, traffic and crowd density.
- Spatial grid route-distance index, 7 ms budgeted predictive chunk streaming, two-layer AI (abstract + visible).
- See `docs/PERFORMANCE-REPORT.md` for measured before/after data and `docs/ANDROID-PACKAGING.md` for mobile packaging.

## Project structure (every file is real; nothing is a placeholder)

```
bharat-rail-3d/
  index.html                  App shell: legacy markup + external CSS + vendor/game/preboot scripts + module boot
  manifest.json               PWA manifest (standalone, icons, theme)
  service-worker.js           Versioned precache + runtime cache (offline launch)
  capacitor.config.json       Native Android app configuration (generated webDir: www)
  android/                    Capacitor Android project (API 24–36)
  scripts/prepare-web.mjs     Validated runtime-only Android web bundle builder
  vercel.json / netlify.toml  Static-host configs

  css/
    main.css                  Full game stylesheet (extracted verbatim from the preserved build)
    shell.css                 Styles for shell-added UI (save tools, boot states)

  core/
    boot.js                   Entry point: wires engine, data, save tools, SW, BR3D facade
    native-android.js         Native-only Back/fullscreen/safe-area/file-sharing bridge
    Engine.js                 Central lifecycle coordinator (init/load/pause/resume/dispose), capability detection, error bus
    EventBus.js               Pub/sub backbone (TOPICS registry)
    Config.js                 Data-driven content registry + structural validation (EXPECTED counts)
    AssetManager.js           Async JSON/texture/audio loading: cache, ref-counting, fallbacks, progress events
    SaveManager.js            Save ownership tools: schema validation, export/import, cross-tab sync, safe reset
    LegacyAdapter.js          Bridge to the preserved game (state snapshots + safe commands via __dbg)
    NetworkValidator.js       Graph validation client (worker with inline fallback)
    preboot.js                Classic script that quarantines corrupt saves before the legacy engine reads them

  core/legacy/
    game.js                   The preserved single-file game (byte-identical logic + documented debug shim)
  core/vendor/
    three.r128.min.js         Three.js r128, verbatim, license banner preserved (MIT)

  data/                       All game content lives here (JSON, validated at boot):
    game-network.json         139 nodes + 151 edges + 24-station legacy corridor + id index
    stations-jharkhand.json   54 stations
    stations-bihar.json       85 stations
    landscapes.json           11 regional environment profiles
    trains.json               15 rakes (consist layout + physics + livery notes)
    themes.json               15 environment themes (clock anchor, weather identity, perf label)
    missions.json             10 chapters, 50 missions (validated station references)
    achievements.json         30 achievements
    graphics-presets.json     5 presets (Ultra Low → Ultra)
    save-schema.json          Save defaults (v3)

  workers/
    graph-worker.js           BFS reachability/all-pairs validation off the main thread

  tests/
    data-validate.js          Node: structural + count validation of every JSON file
    boot.test.js              Playwright: shell boot, data load, SW, save tools, galleries, graph worker
    save-compat.test.js       Playwright: v2→v3 upgrade, corruption quarantine, export/import round trip
    offline.test.js           Playwright: SW activation + full offline reload boots the game
    world-streaming.test.js   Playwright: teleport across the corridor, chunks 4–7, flat heap

  icons/                      Generated PWA icons (192 / 512 / maskable)
  docs/                       DEPLOYMENT.md, ATTRIBUTION.md, IMPLEMENTATION-REPORT.md
```

## Architecture notes

- **One engine, one authoritative state.** `Engine.js` coordinates systems through lifecycle methods and the `EventBus`; systems never reach into each other. The render loop and gameplay state currently live in the preserved legacy engine (they were built that way and are stable); the adapter exposes read-only state + safe commands until those systems migrate (roadmap below).
- **Data-driven content.** Stations, network, missions, themes, achievements, trains and presets are JSON files validated at boot. Adding a station, theme or mission is a data edit; `tests/data-validate.js` re-asserts every invariant. During Phase 2 the legacy engine still consumes its inline copies of the same data — the JSON mirrors are kept byte-consistent with runtime data (extracted from the live game and re-validated by the parity flow).
- **Preserved foundation.** `core/legacy/game.js` is a byte-identical copy of the delivered single-file build's game script (asserted by CI diff), with one documented debug shim appended for tests/extraction. Everything the shipped game did — 50 missions, 12 cameras, 15 themes, day cycle, weather, autopilot modes, crowds, traffic, ambient audio, adaptive graphics — works unchanged.
- **Offline & installable.** The service worker precaches the complete shell; a fully offline reload boots the game (tested). Save progress lives in `localStorage` and is never touched by cache updates.
- **Corruption safety.** `preboot.js` quarantines a corrupt save to `bharatRail3Dsave_corrupt` before the game reads it; the shell reports it. Export/import produces user-held backup files.

## Testing

```bash
npm ci && npx playwright install chromium              # dev only — the web game itself has zero dependencies
npm run test:android                                   # Android bundle/permission/SDK checks
node tests/data-validate.js                            # no browser needed
node tests/boot.test.js http://localhost:8090          # browser tests (default port 8000)
node tests/save-compat.test.js http://localhost:8090
node tests/offline.test.js http://localhost:8090
node tests/world-streaming.test.js http://localhost:8090
```

Latest results: data 26/26 · boot 12/12 · save 12/12 · offline 3/3 · streaming PASS (flat 54 MB heap) · legacy suites 1–3 regression green on the modular build.

## Controls (unchanged from the shipped game)

`Q` turnout · `C` cruise · `E` camera cycle (12 cameras) · Free camera: drag orbits, wheel/pinch zooms · Pause ☰ for menus. Touch controls on mobile.

## Migration roadmap (phases 4–9, preserved game as base)

1. **Phase 4** — extract terrain/scenery/lighting systems from the legacy engine into `world/` modules behind the Engine lifecycle.
2. **Phase 5** — `trains/` split (physics, factories, interiors) and per-loco model kits.
3. **Phase 6** — living-world systems (`world/TrafficManager`, `PassengerManager`) + audio `zones/`.
4. **Phase 7** — `gameplay/modes/` as Engine systems replacing the legacy mode starters.
5. **Phase 8** — progression/customisation polish, scenario editor UI.
6. **Phase 9** — mobile polish, installable prompts, final perf passes.

See [docs/IMPLEMENTATION-REPORT.md](docs/IMPLEMENTATION-REPORT.md) for exactly what is implemented / partial / proposed.
