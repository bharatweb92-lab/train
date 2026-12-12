# Bharat Rail 3D: V4.5 Update 02 of 8, report

**Build:** 4.5.0, service worker `br3d-v56` (previous build: 4.4.0, `br3d-v53`).
- The SW was set to `br3d-v54` at the version bump.
- It was moved to `br3d-v55` when Walk mode was added, then to `br3d-v56` for the Walk look fix, so installed copies pick up the new code.

**Scope:** Update 02 (I07–I12):
- environment
- interiors and cab
- AI traffic
- rolling-stock exteriors and train builder
- AI working timetable and station chart
- free camera (plus Walk mode, requested during the update)
- tests and optimisation

Nothing from later updates was started.

**Test environment:** headless Chromium (Playwright) with **SwiftShader software WebGL** in a 2-CPU / 2 GB sandbox. There was no GPU
and no Android device. SwiftShader caps the frame rate at about 10 fps, so fps numbers are meaningless here; draw calls,
triangles, heap and CPU ms are compared instead. **Nothing in this report is an Android performance figure.** All screenshots
are my own Playwright captures, stored as JPEG q80 to fit the 128 MB workspace limit.

**How the build is produced:** `core/legacy/game.js` is generated, never hand-edited.
- `tools/u2/rebuild.sh` applies `tools/u2/p_05 … p_29` to the v4.4 game file (`tools/u2/game.v44.base.js`).
- Every scripted replacement asserts an exact match count.
- New systems live in their own modules under `core/u2/` and `data/`.

## Summary

| Phase | Improvement | Verdict | Main evidence |
|---|---|---|---|
| B | **I07** Environment: water, bridges, relief, determinism | **PASS** (journey-relative track caveat) | `docs/u2/I07-findings.md`, `docs/u2/before/env-*` vs `docs/u2/after-env/`, `docs/u2/environment.json` |
| C | **I11** Procedural rolling-stock exteriors | **PASS** | `docs/u2/PhaseC-exteriors.md`, `docs/u2/before/exteriors/` vs `docs/u2/after-ext/` |
| D | **I11** Custom train builder | **PASS** | `docs/u2/PhaseD-builder.md`, `docs/u2/builder/`, `docs/u2/builder.json` |
| E | **I09** Coach interiors and per-loco cabs | **PASS** | `docs/u2/PhaseE-interiors.md`, `docs/u2/before/interiors/` vs `docs/u2/after-int/`, `docs/u2/final/interiors.json` |
| F | **I10** AI traffic: LOD rolling stock and deadlock fixes | **PASS** | `docs/u2/PhaseF-traffic.md`, `docs/u2/before/traffic_v44.json` vs `docs/u2/after-traffic/` |
| G | AI working timetable and **Station Chart** | **PASS** | `docs/u2/PhaseG-station-chart.md`, `docs/u2/chart/`, `docs/u2/timetable.json` |
| H | **Free camera**: Orbit / Fly, plus 🚶 **Walk** (loco pilot on foot) | **PASS** | `docs/u2/PhaseH-free-camera.md`, `docs/u2/freecam/`, `docs/u2/freecam.json` |
| I | Tests, optimisation, final regression | **PASS** | `docs/u2/PhaseI-optimisation.md`, `docs/u2/bench/`, `docs/u2/final/` |
| — | U1 systems preserved: drive, timetable, camera, journey, settings | **ALL PASS** | `docs/u2/final/u1-*.txt` |

---

## I07: Environment — PASS
- Realistic water: river channels with banks, Ganga, Kosi, Damodar and Kharkai crossings, nalas and ponds.
- Bridge types by span: slab, girder, truss and major bridges, plus tunnel portals.
- Regional relief and biomes:
  - Bihar plains, rural and agricultural
  - Jharkhand plateau
  - Jamshedpur industrial
  - Patna urban
  - forest
- **12 defects found and fixed at the root**, all listed with causes in `I07-findings.md`. Examples:
  - a v4.4 crowd-pool overflow that caused black flicker
  - trees standing in water
  - rivers, crossings, hills and decor that changed when the journey was reversed
  - world-gen randomness consumed by smoke spawners
- **Chunk generation:** 130.8 ms in v4.4, now **93.8 ms**, bit-identical output (lattice-hash cache).
- **Determinism:** reloads give identical chunk fingerprints.
- **Evidence:** before/after scenes in `docs/u2/before/env-*.jpg` → `docs/u2/after-env/` (6 biomes, 6 river/bridge types, tunnel, cab and window views).
- **Caveat:** the *railway layout* is journey-relative by U1 design (`MAIN_DN` is always travel-left), so on a reversed journey the
  track, ballast, bridge decks and the corridor next to the line differ. Everything else is identical. Changing that would mean redesigning U1 track (out of scope).

## I11: Rolling-stock exteriors — PASS
- **Catalogue:** `data/rolling-stock.json`:
  - 7 locos, 2 MU cars, 16 coach types, 6 wagon types
  - 30 liveries
  - predefined mapping for all 15 trains, with the same vehicle counts and lengths as v4.4
- **Procedural models** in `core/u2/rolling-stock.js`:
  - lofted bodies with tumblehome; noses, hoods and a steam boiler/tender
  - ICF, LHB, CASNUB and loco bogies; screw couplers and buffers vs CBC
  - pantographs and roof equipment; wagon loads
- **Alignment:** wheels, tread and RIDE_Y are unchanged from U1.
- **Result:** 15/15 trains build with 0 fallbacks and 0 page errors. Also fixes the v4.4 cab-view "3 white circles" (front lamps now hidden in the cab).

## I11: Custom train builder — PASS
- **Access:** Train Shed → 🛠️ *Build your own train*.
- **Options:**
  - start from any predefined train
  - choose the loco and livery, add a rear loco
  - add, reorder, duplicate and remove vehicles
  - per-vehicle livery
- **Feedback:** a to-scale composition strip, a live 3D preview using the in-game models, and derived stats (length, top speed, mass, acceleration, platform fit).
- **Validation:** blocks invalid trains (mixed coaches and wagons, more than 24 coaches, more than 45 wagons, longer than 760 m, unknown ids). Names are sanitised.
- `tests/u2/builder.js`: 17 checks, ALL PASS (also after the Phase I merge).

## I09: Interiors and cab — PASS
- **Coach interiors** by family:
  - sleeper, AC3 and AC2 with berths and curtains
  - AC1 coupés
  - chair car, general, Vande and MEMU
- Real window openings, instanced passengers, fans.
- One interior coach per train, built lazily.
- **Per-loco cab layouts:**
  - classic (WAP-4)
  - modern with DMI (WAP-7, WAG-9)
  - aero (WAP-5)
  - hood (WDP-4, WDM-3A)
  - steam backhead
  - MU (Vande, MEMU)
- **Cab instruments:** the 3D DMI shows speed, MPS and signal. The DMI now reads the same assisted-throttle value as the HUD; this was a v4.4 bug.
- **Sub-views (Shift+E / 👁):**
  - Cab: driver, assistant, look back
  - Window: left, right
  - Interior: aisle, seat, vestibule
- **Final regression:** wap4 17/17, vande 17/17, steam 17/17, wag9 (freight) 12/12. Saved in `docs/u2/final/u2-interiors.txt`.

## I10: AI traffic — PASS
- **Near AI trains** are drawn with the procedural stock: LOD0 within 600 m, leaving at 720 m (hysteresis), with a per-preset budget.
- **Four v4.4 interlocking defects fixed:**
  - stale reservation
  - a parked train blocking a non-crossing move
  - a queued train's claim blocking the train in front of it
  - a held approach claiming a terminus throat
- Each AI service now has its own random stream, so traffic is reproducible.

| Probe (medium density) | Average AI stopped | Worst standstill | Occupancies |
|---|---|---|---|
| v4.4, 180 min | 5.12 | **7890 s (gridlock, 8 of 8 trains)** | 67 |
| v4.5, 180 min | 0.24 | 90 s | 254 |
| v4.5, 480 min | 0.25 | 180 s | 645 |

## AI working timetable and Station Chart — PASS
- **AI services follow class stop patterns:** premium, Vande, superfast, passenger, MEMU and freight.
- **Dwell:** realistic per station class. Trains never depart early; a late train takes only the minimum dwell.
- **Turnarounds:** in place at termini.
- **Working timetable:** derived from AI kinematics, with live delay propagation.
- **Precedence:** a slower train is looped for a faster one.
- **Station Chart:** an IR-style board (Cab Tools → 🗂️, or **Shift+N**) with:
  - Arr/Dep, platform and status for every train
  - your train highlighted
  - a platforms/tracks tab
- **Results** (360 simulated min): 141 arrivals, **96 % within 5 min**, worst +14.8 min (recovered); live ETA median error 0.5 min.
- **Consistency:** 2,376 boards checked against the yards, 0 mismatches.

## Free camera and Walk mode — PASS
- **v4.4 bug:** the "Free" view could not be moved at all; its listeners were attached to a non-existent `#canvas`.
- **Now, Free view (📷 → Free) has three modes:**
  - **🎯 Orbit** your train or any AI train. Drag rotates, wheel or pinch zooms, and the driving keys keep working.
  - **✈️ Fly** anywhere along the line: joystick or WASD, ▲▼ height, 📍 fly to any station. The world streams around the camera.
  - **🚶 Walk** (requested during the update): the loco pilot steps out onto the platform.
- **Walk controls:** joystick or WASD to walk; drag to look; pinch or wheel to zoom (FOV 18–80°); ▲▼ to raise or lower the view up to 30 m; + − for pace (5 to 43 km/h); 🚆 BOARD returns to the previous view.
- **Walk physics:** steps up to 1.05 m are climbed, taller things block, and you fall off edges.
- **One-tap access:** the **🚶 WALK** touch button in every view.
- **Safety:** the camera stays at least 1.5 m above the ground, at most 1200 m above it and within 3 km of the line.
- **Fix after delivery:** drag-to-look did nothing in Walk mode. `look()` scaled a `const`, which threw on every drag. Now fixed, and check W5 (mouse and real touch drag) guards it.
- **Tests:** H1–H12 and W1–W5 ALL PASS. Walking costs 0.40 ms per frame, including the ground query.

---

## Performance (SwiftShader, relative only, not Android)

| Scenario | v4.4 draws | **4.5.0 draws** | v4.4 tris | 4.5.0 tris | v4.4 heap MB | 4.5.0 heap MB |
|---|---|---|---|---|---|---|
| A Countryside | 239 | 253 | 1.72 M | 1.61 M | 68.9 | 73.1 |
| B Forest corridor | 1304 | **888** | 0.43 M | 0.46 M | 64.8 | 64.8 |
| C Industrial | 712 | **619** | 0.63 M | 0.77 M | 73.1 | 77.6 |
| D Large station | 706 | **473** | 0.67 M | 0.75 M | 68.9 | 73.1 |
| E Night | 242 | 256 | 1.72 M | 1.61 M | 68.9 | 73.1 |
| F Monsoon | 240 | 254 | 1.72 M | 1.61 M | 68.9 | 73.1 |
| H Busy junction + AI | 732 | 756 | 0.97 M | 1.02 M | 110.6 | 110.6 |
| I Cab interior | 643 | **578** | 0.67 M | 0.74 M | 68.9 | 73.1 |
| G Streaming chunkGen | 130.8 ms | **93.8 ms** | | | 104 (flat) | 110.6 (flat) |

**Sources:**
- v4.4: `docs/u1/bench/bench_u1new.json`
- 4.5.0: `docs/u2/bench/bench_u2final.*`
- before the Phase I optimisation: `bench_u2preI.*`

**Reading:**
- Update 02 adds a lot of geometry (procedural stock, AI LOD rakes, interiors, water and bridges).
- Draw calls still fell in forest, industrial, station and cab scenes.
- Open country costs **+14 draws** and the busy junction **+24**. Heap is up about 4–5 MB.
- Streaming heap stays flat, so there is no leak.

**Phase I optimisation:** colour-only parts of each vehicle are merged into one vertex-coloured mesh, with pixel-identical A/B screenshots.
- Rake vehicle draws: WAP-4 270 → 201 (−26 %), Rajdhani 280 → 200 (−29 %), WAG-9 307 → 202 (−34 %).
- Honestly, that is only **about 1–7 % of whole-scene draws**, because world chunks dominate.

## Regression (final, 4.5.0 / `br3d-v56`) — `docs/u2/final/`

| Suite | Result |
|---|---|
| `npm test` (boot of 17 data files, data-validate, save, offline, streaming) | EXIT 0 |
| U1 drive (throttle and VCD) | ALL PASS (55) |
| U1 timetable | ALL PASS |
| U1 camera (12 views, vibration) | ALL PASS |
| U1 journey (Tatanagar → Adityapur) | ALL PASS |
| U1 settings | ALL PASS |
| U2 environment | ALL PASS |
| U2 interiors (4 trains) | 63 PASS / 0 FAIL |
| U2 traffic (480 min) | ALL PASS |
| U2 timetable / station chart (360 min) | ALL PASS |
| U2 free camera (incl. Walk W1–W5) | ALL PASS |
| U2 builder | ALL PASS |

**Honest note:** the first final run of U1 drive and U1 timetable exited 1. Several suites (about 30 minutes in total) had been started in one
shell call, and the sandbox ran out of resources and froze: "Target crashed" and a boot timeout. **No assertion failed.** Re-run one suite at a
time on the recovered sandbox, both pass, unchanged. The 4-train interiors test is run one train per call because the full run is longer than the
20-minute sandbox limit.

## Test changes (all justified; no assertion was weakened to make a feature pass)
1. **`tests/boot.test.js`:** 16 → 17 data files (new `ai-services.json`); still checked by key. An earlier, I07-era change replaced an
   exact "10 files" count with a stronger by-key check.
2. **`tests/u2/traffic.js` T3 / T6:**
   - The deadlock criterion counts *unplanned* standstill, still with a 15-min limit.
   - Total standstill is still capped at 15 min plus the longest planned turnaround.
   - Reason: Phase G makes turnarounds intentional.
3. **`tests/u2/traffic.js` T5:** the Free Drive click and `hold(true)` now run in one task. The test harness leaked one wall-clock frame; this was not game behaviour.
4. **Environment determinism test R2:** split into same-direction and reversed-journey checks. The journey-relative track difference is recorded as INFO, see the I07 caveat.
5. **`tests/u2/freecam.js`:** counts keydowns that reach the driving handler, instead of a single flag. It also gained Walk checks W1–W5 (W5: drag to look with mouse and touch),
   whose step/wall test builds its own floor so it does not depend on the yard.
6. **New tests:**
   - `tests/u2/environment.js`, `shots.js`, `builder.js`, `interiors.js`
   - `traffic.js` and `traffic-probe.js`, `timetable.js`, `freecam.js`, `rake-draws.js`
   - data-validate checks for stock and services

## Limitations and items not completed (honest)
**Measurement and evidence**
- **No device numbers.** Everything was measured with SwiftShader in a sandbox; real Android frame times are unknown.
- **The frozen v4.4 base was lost** in a sandbox reset. The v4.4 base is regenerated from `tools/u2/game.v44.base.js`; the v4.4 numbers come from Update 01's benchmark.

**Environment**
- **Journey-relative railway layout** (I07 caveat above).

**Rolling stock and builder**
- **No GLB models.** All rolling stock is procedural. The manifest supports files, but none are used, so GLB loading is not claimed.
- **Steam motion:** steam coupling rods are static.
- **Custom trains:** not used by AI traffic or missions. Coupling is cosmetic.

**Interiors and cab**
- One interior coach per train. Passengers do not board or alight.
- On WAP-5 and Shatabdi, 3 nose triangles are visible from the cab.
- Some trains have no explicit interiors test expectation. Only wap4, vande, steam and wag9 run in the final suite.

**AI traffic and timetable**
- **LOD:** the near rake pops at 600/720 m. Stabled yard rakes are still v4.4 boxes.
- **AI headlights:** not handled.
- **Interlocking:** still the coarse v4.4 throat model.
- **Densities:** only *medium* was measured.
- **AI services** are named for real corridors but run on the loaded route. Turnarounds are a one-step swap, not animated.
- **Timetable:** worst AI arrival was +14.8 min (Katihar Vande; recovered).

**Free camera and Walk**
- **Collision:** none with trains, buildings or trees; only the ground clamp applies.
- **Walk:** vehicles and instanced trees are not solid, so you can walk through trains, and you cannot enter coaches.
- **Keyboard:** while flying or walking it does not drive; the on-screen levers still do.
- **Away from your train:** far stations show no crowds or road traffic.

**HUD issues carried over from v4.4, not fixed in this update**
- On 844×390 the minimap overlaps the stop-assist panel.
- "ARRIVED" shows while passengers are boarding.
- The driver line wraps.
- The Station Chart header clock shows the player clock.

## How to run the tests
Serve the repository root (for example `python3 -m http.server 8000` from the parent folder). Then:
```
NODE_PATH=<playwright>/node_modules npm test
npm run test:u1:drive | test:u1:time | test:u1:camera | test:u1:journey | test:u1:settings
npm run test:u2:traffic | test:u2:timetable | test:u2:freecam
node tests/u2/environment.js
node tests/u2/builder.js
node tests/u2/interiors.js <base> <train>
node tests/benchmark.js http://localhost:8000 <label> 10000
```
**Run one suite at a time**; a full parallel or serial batch can exhaust a small machine.
