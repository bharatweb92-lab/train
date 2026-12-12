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

## Offline Android app

The 4.9.0 game is also packaged with Capacitor 8 as **Bharat Rail 3D 1.1.0** (`com.bharatweb92.bharatrail3d`, `versionCode 2`). All game code, data, Three.js, and audio ship inside the APK; it requests zero Android permissions and needs no CDN or server. Native Back navigation, immersive driving, safe areas, save/screenshot sharing, and lifecycle handling are integrated without replacing the game UI. See [docs/ANDROID-PACKAGING.md](docs/ANDROID-PACKAGING.md) for build, update, signing, and device-testing instructions.

## What's new in 4.9.0 (mobile performance + clean HUD)

Tuned for 2–4 GB Android phones, with the Redmi Note 5 Pro (Snapdragon 636 / Adreno 509, 1080p) as the reference.

**Performance (touch devices)**
- Every preset now caps the render resolution. A 1080p phone reports a 2.75× pixel ratio; Ultra used to render at 2.5×, which is 4.6× the pixels of the new 1.17–1.3× cap. Ultra Low no longer drops to a blurry 0.55×; it starts at 0.72–0.8×.
- Shadow maps are at most 2048 px (1024 on phones reporting ≤ 2 GB). Phones use the cheaper hard-edged PCF shadow filter and refresh shadows at 30 Hz.
- Tree density and AI-train budgets are lighter on phones.
- Frame pacing locks to the screen refresh. On a 90 Hz screen with a 60 fps target the game now runs at 60 fps; the old limiter gave 45 fps and uneven frames. On phones, Auto runs at the display rate up to 90.
- The adaptive quality system works silently: no "Perf: easing effects" toasts, and no shadow-map or canvas reallocation unless something actually changed. On phones it never switches presets mid-drive, which used to cause a shader-recompile freeze.
- Road traffic, weather and the environment run on real frame time. Crowds and coach interiors update at half rate on phones. The minimap is no longer redrawn 10× a second.
- **Android 1.1.0 integration audit:** touch, Lite, and native Android glass HUD panels no longer run backdrop blur over the moving WebGL canvas, and native Android always engages mobile Lite even if a WebView reports a fine pointer. Desktop glass visuals are unchanged.

**Clean HUD (touch devices)**
- While driving, the screen shows only the view, the speed (with a speed-limit roundel), the brake and throttle levers, the signal, EMG and icon buttons.
- Station bar, clock, mission, stop card, guidance and duty card are behind the round **(i)** button, top-left. The button shows the stop distance when you approach a platform, and an amber dot when there is new guidance.
- The map is in **Cab Tools → Map**, on all devices. The minimap has been removed from the phone screen.
- Removed: the "ASSISTED · Thr · Tgt · Cur" line, the camera and train labels, button and lever captions, and emoji at the start of toasts. Toasts are one slim line at the top.
- Desktop keeps the full HUD. `?lite=1` / `?lite=0` force either layout.

**AI trains no longer change model**
- Distant AI trains were drawn with old textured boxes. Around 600 m the game swapped in the detailed model, so an oncoming BOXN freight "turned into a coal train".
- The distant model is now a baked copy of the detailed one: same liveries, same size, about 2–3 draw calls per vehicle.

## What's new in 4.8.1 (platforms follow curved track)

**Fixed: trains running through platforms at stations on curves.** Rails, ballast and wires were always swept along the curved route. The station scenery, though, was one rigid block lined up with the track direction at the station centre. On a curve, the 200–340 m platforms ran dead straight while the track bent away underneath them. At Barkakana the platform ends sat up to 16.6 m off the track, at Muri 13.5 m and at Patna 10.9 m. Tracks ran *under* platforms at Tatanagar, Patna, Patliputra, Hajipur and others. All 33 stations on the default route were affected.

- Every station is now bent onto the real track curve as it is built (`tools/u6/curve_glue.js`, `cvBendStation`).
  - Long pieces (platforms, yellow lines and copings, shelters, light pools, buildings) are sliced and every vertex is placed on the curve.
  - Short pieces (boards, benches, poles, stalls, signals) move to their spot on the curve and turn with it.
- Slices get shorter on sharp curves and longer on gentle ones, with a chord error of 3 cm at most.
  - Cost: about 124k extra triangles in total across 33 stations (Patna, the busiest, gets 12.5k).
  - Bottom faces lying on the ground are dropped.
- Measured at 5,971 points: every platform face is now **1.59–1.61 m** from its track centre along its whole length. The design value is 1.62 m; the train is 1.45 m half-width.
- New test: `tests/u6/curve-platforms.js`.
  - `--nocurve` measures the old behaviour (33/33 stations clip).
  - Before/after shots are in `docs/u6/shots/curve/`.

## What's new in 4.8.0 (Full Duty mode + proper stations)

- **🛠️ Full Duty** (Menu → Game Modes, routes with **8 or more stations**; normal journeys are unchanged). One complete turn of duty:
  1. **Couple:** your loco starts in the **loco shed** at the open end of the line. The empty rake stands in the **coaching
     yard** at the far end. Drive the light engine to it and touch it at ≤ 5 km/h (the 4.7.0 coupling engine: grades, brake test and Kavach guard all apply).
  2. **Platform:** tap **🔄 Change ends** on the duty card, then draw the rake into the platform and stop in the zone. Passengers board.
     The timetable starts now, not while you were in the shed.
  3. **Journey:** the normal run. Near the terminus your **stabling line** is routed for you, and the AI keeps off it.
  4. **Alight:** everyone gets off at the terminus.
  5. **Stable:** draw the empty rake forward to the yellow **STABLE RAKE HERE** gantry and tap **✂ Uncouple loco**.
  6. **Shed:** drive the light engine into the **loco shed** at the end of the line and stop at the LOCO STOP board.
  - A **duty card** (where the stop-assist card sits) shows the step, live distances and one big button for the action you
    need next. Every yard step has **⏭ Skip** (a fade puts the train in place; that step pays nothing), so nobody gets stuck.
  - Rewards: 🪙 40 / 40 / 60 / 80 for the four yard steps, plus 🪙 150 + 40 per step done without skipping at the end
    (+310 🪙 +90 XP for a clean duty). The journey keeps its usual stop, punctuality and passenger rewards.
  - A duty journey is checkpointed like any other (from departure to arrival) and resumes as a duty. There are no checkpoints mid-yard.
- **🚉 Stations rebuilt** so each one looks different and you can tell where you are:
  - Big **yellow IR name boards** (Hindi · ENGLISH · state · **station code**) along every platform. There are bigger end boards
    for the driver on approach and hanging boards under the PF-1 canopy.
  - **All 139 stations have a station code:** 123 real IR codes (TATA, RNC, GAYA, PNBE, KIR, …) and 16 derived codes for small halts.
    The code replaces the state code in the HUD, messages and chart.
  - A **station building sized by class**: terminus 2-storey 76 m, junction 46 m, halt 24 m. There are **8 regional styles**
    (modern city, red-brick coal belt, plateau stone, Mithila-painted, Santhal, cream halts, …) with domes and chhatris, clock towers and painted
    gates, plus a facade name sign, a forecourt with autos and cars, and a flag and loco plinth at termini.
  - A **sloped PF-1 canopy**, gabled island shelters and a covered foot-over-bridge.
  - **Landmarks** behind 24 major stations: Golghar, Mahabodhi, stupas, mandirs and hill temples, a gurdwara, dargah and tomb,
    fort gates, ruins, colliery headframes, cooling towers and refineries.
  - Station identity data: `data/station-identity.json` (bundled into `core/u3/data.js`).
- Tests: `tests/u6/duty-browser.js` (a full duty played in-game at 785×393 touch, skip path, checkpoints) and `tests/u6/stations-look.js`.
  Build: `tools/u6/rebuild.sh`. Regression: `tools/u6/regress.sh all`. Report: [docs/u6/REPORT.md](docs/u6/REPORT.md).

## What's new in 4.7.0 (coupling, uncoupling and shunting)

- **🔗 SHUNT button** on the driving desk (beside the speedometer). It shows the distance to a rake and your closing speed
  (green ≤ 5 km/h, amber ≤ 10, red faster) as you approach, reads **COUPLE** when you stop a few metres short, and pulses when a
  shunting job is available. Tap it (or press **'**) for the **shunting panel**: a strip of your train (◀ front, i.e. your cab end, on the left) with
  a ✂ gap to tap between every pair of vehicles, plus **Uncouple here**, **Uncouple loco**, **Ease up & couple** and **Run round**.
- **Automatic coupling on contact**, realistic but forgiving: ≤ 5 km/h couples smoothly (+10); ≤ 10 km/h is firm; faster hits
  still couple, but with a camera jolt, a score / comfort / passenger-satisfaction penalty and (above 20 km/h) the emergency brake.
  Nothing ever derails or ends the run. A Kavach-style guard brakes you to shunting speed if you close on a standing rake above 25 km/h.
- **Brakes:** in **Auto** (default) the brake pipe is coupled and hand brakes are handled for you; a 5 s brake test holds traction
  after every coupling. In **Manual** you connect the pipe and release hand brakes yourself. Forget and the train drags or brakes weakly.
- **Spare coaches:** the stabled rakes in big yards (tracks 9 / 10 at the terminals) are real. Pull out, tap **Reverse**, pick the
  rake's track in the track picker (the signal shows a yellow **calling-on** aspect), propel in, couple, keep as many as you
  like and leave with them. Detached coaches stay where you left them (hand brakes on, track occupied) until you collect them.
- **Run round** at a terminus: uncouple the loco and it runs round its train on a free parallel track (a short fade), ending at
  the far end with REV set; ease back to couple, then depart the other way.
- **Walk mode:** walk up to a coupler (a yellow ring marks the nearest one), then tap the prompt to uncouple or couple, or set a rake's hand brake.
- **Shunting jobs** at stations: *slip N coaches here*, *collect N spares from track X*, *run round* (when facing the dead end).
  Each job has a coin and XP reward.
- Passengers move with their coaches (seats and riders); uncoupling waits for "Boarding complete". The whole formation, and every
  rake you left behind, is saved in the ⏯ journey checkpoint and comes back on resume.
- **Fixed:** after **Reverse / Turnaround** (and on missions running towards a lower station) the reverser was left in REV, so the
  throttle drove the train backwards. A new cab end now always starts in FWD.
- Fixed-formation trainsets (**Vande Bharat** and **MEMU Local**) cannot be split; the panel says so. Every loco-hauled train can be
  shunted, including the **WDM-3A diesel** and **WP heritage steam**. Amrit Bharat shows its push-pull locos at both ends.
- Tests: `tests/u5/coupling-unit.js` (20 rule checks) and `tests/u5/coupling-browser.js` (in-game, 785×393 phone landscape, parts A–D).
  Build: `tools/u5/rebuild.sh`. Report: [docs/u5/REPORT.md](docs/u5/REPORT.md).

## What's new in 4.6.1 (mobile landscape HUD)

- **Phone-landscape HUD rebuilt** (`css/mobile-hud.css`, applies to landscape screens ≤ 540 CSS px tall — every phone / APK WebView):
  one 44 px top row (next station · distance · stats | clock | tools · pause), alerts on row 2 with the minimap
  under the clock, a single left column (destination → stop assist → speed → Horn / View / Walk) and the
  brake / throttle / signal desk on the right. No two panels overlap at 640×360 … 915×412 (was 3 overlaps).
- **Fixed:** the empty glass box at the top-left corner (`#paxPanel` was visible before it was first opened);
  the minimap covering the stop card; the free-camera toolbar covering the alert strip; clock text wrapping;
  the track picker covering the Walk button; the save notice covering the top row.
- **Walk / Fly on phones:** the driving desk, mission, stop, clock, minimap and alerts get out of the way;
  the camera toolbar takes the top row (34 px buttons, was 28 px); a **floating joystick** — put the left thumb
  anywhere in the lower-left and it re-centres under it — and the right thumb drags to look (both at once);
  ▲ ▼ and a large **BOARD** button sit bottom-right. Mouse users keep drag-to-look everywhere.
- Portrait phones: the 4-button row no longer slides under the levers; Walk gets the same thumb layout.
- Tests: `tests/u4/mobile-hud.js` (16 checks), `tests/u4/ui-shots.js` (screenshot + overlap audit),
  runner `tools/u4/regress.sh`; results in `docs/u4/results/`, before/after shots in `docs/u4/shots/`.

## What's new in 4.6.0 (Update 03 of 8)

- **Cab Tools:** headlights, cab/dashboard/coach lighting, wipers, fans and AC with a climate model, auto PA, speed assist, control radio and an info display. Only the controls your train really has are shown.
- **Journey events:** optional objectives along the way with one-time rewards and an assistant card.
- **Passengers and freight:** real seat capacities, seeded demand per station and time, staged exiting/boarding, satisfaction. Tap the 🧍 pill for a per-coach view.
- **⏯ Resume journey:** the journey is checkpointed (start, stations, pause, every 30 s); the main menu offers to resume it after a reload.
- **Smoother streaming:** scenery is built in small steps with worker threads; no more long freezes on teleports or reroutes.
- **Honest profiler** (`?perf=1`) and a **hardened save system** (validation, repair, backup recovery, import preview).
- Full report: [docs/UPDATE-03-REPORT.md](docs/UPDATE-03-REPORT.md).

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
  vercel.json / netlify.toml  Static-host configs

  css/
    main.css                  Full game stylesheet (extracted verbatim from the preserved build)
    shell.css                 Styles for shell-added UI (save tools, boot states)

  core/
    boot.js                   Entry point: wires engine, data, save tools, SW, BR3D facade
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
npm i playwright && npx playwright install chromium   # dev only — the game itself has zero dependencies
node tests/data-validate.js                            # no browser needed
node tests/boot.test.js http://localhost:8090          # browser tests (default port 8000)
node tests/save-compat.test.js http://localhost:8090
node tests/offline.test.js http://localhost:8090
node tests/world-streaming.test.js http://localhost:8090
```

Latest results: data 26/26 · boot 12/12 · save 12/12 · offline 3/3 · streaming PASS (flat 54 MB heap) · legacy suites 1–3 regression green on the modular build.

## Controls (unchanged from the shipped game)

`Q` turnout · `C` cruise · `'` shunting panel · `T` Reverse (turnaround) · `F` / `V` reverser · `E` camera cycle (12 cameras) · Free camera: drag orbits, wheel/pinch zooms · Pause ☰ for menus. Touch controls on mobile.

## Migration roadmap (phases 4–9, preserved game as base)

1. **Phase 4** — extract terrain/scenery/lighting systems from the legacy engine into `world/` modules behind the Engine lifecycle.
2. **Phase 5** — `trains/` split (physics, factories, interiors) and per-loco model kits.
3. **Phase 6** — living-world systems (`world/TrafficManager`, `PassengerManager`) + audio `zones/`.
4. **Phase 7** — `gameplay/modes/` as Engine systems replacing the legacy mode starters.
5. **Phase 8** — progression/customisation polish, scenario editor UI.
6. **Phase 9** — mobile polish, installable prompts, final perf passes.

See [docs/IMPLEMENTATION-REPORT.md](docs/IMPLEMENTATION-REPORT.md) for exactly what is implemented / partial / proposed.
