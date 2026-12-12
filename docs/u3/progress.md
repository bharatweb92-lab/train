# Update 03 (4.6.0) — working notes (source for docs/UPDATE-03-REPORT.md)

Build: `bash tools/u3/rebuild.sh` = u2 pipeline (must reproduce V4.5 md5 a60cce8b…) → `tools/u3/bundle_data.py`
(core/u3/data.js: save schema, journey events, passenger demand, ID catalogue) → `tools/u3/p3_*.py` hook patches →
`node --check`. Baseline for A/B: `tools/u3/baseline/v45-src.tgz` (extract to ~/.cache/v45/br, served at /.cache/v45/br).

## Phase A — I15 FPS / profiler (done)
Problem: `PERF.pushFrame(renderDt*1000)` got the simulation delta clamped to 100 ms → a 500 ms stall was recorded as
100 ms; debug-stepped / paused frames counted; first frame after hidden counted.
Changes: core/PerformanceProfiler.js (rewritten, same API + markGap/noteDebugFrame/noteInactiveFrame, totals, p99,
max, long-frame counts >33.3/50/100, nearest-rank percentiles, 1 % low = frames/time of slowest 1 %, GPU timer query
only if EXT_disjoint_timer_query exists, overlay text with drawing-buffer size / preset / resScale / degrade);
tools/u3/p3_10_perf.py (raw rendered-frame interval `_rawMs`, gaps on builder/hidden/resume/debug tick, `__dbg.stall`,
`__dbg.perf`); tests/benchmark.js validity checks (route, finite position, camera, chunks, loading done, frames rendered).
Tests: tests/u3/profiler.js — P1–P7 + B0–B6 all PASS (docs/u3/results/profiler.txt). SwiftShader avg FPS 0.68 (software GL).
Physics A/B identical (600 steps coasting: s=64451.01235661501, v=19.465900225699915 in both).

## Phase B — I18 save validation (done)
New: data/save-schema.json (schemaVersion 4: limits, formats, defaults, field rules, checkpoint rules),
core/SaveMigration.js, core/SaveValidator.js, core/CheckpointValidator.js, core/SaveStore.js (boot load/recovery,
transactional write + quota, import preview/apply, import write-lock). Shell: core/SaveManager.js preview/apply/import,
core/boot.js import UI (result text → Apply/Cancel) + boot notice. Hook: tools/u3/p3_20_save.py (load via SaveStore,
persist via SaveStore.write with throttled warning, v:4).
Bugs found + fixed: (1) pre-import backup would have been overwritten by the next boot's rolling backup → own key
`_preimport`; (2) running game overwrote an applied import before the reload → write lock after apply;
(3) TDZ: v4.5 load silently threw on IS_TOUCH inside try (harmless there) — gfx default left to the later line.
Tests: tests/u3/save-validation.js 27/27 PASS (node); tests/u3/save-browser.js R1–R7 PASS; tests/save-compat.test.js PASS
(expectations moved v3→v4); tests/data-validate.js PASS (schema check moved to v4 structure).
Behaviour change: an out-of-range *setting* in an import is now repaired (was rejected); a file with no save content is
rejected; career-progress errors are rejected.

## Phase C — I16 asynchronous / incremental scenery — DONE

**Problem (v4.5, measured):** `updateWorldChunks` called `buildWorldChunk(pi)` synchronously and only then checked its
7 ms budget, so every chunk cost one frame of 85.3 ms on average (93.8 ms in the benchmark: terrain vertices 51.0, vegetation
instances 14.5, water 5.8, clusters 5.0); forced builds (boot, teleport, reroute) blocked up to 359 ms in one frame.

**Design**
- `world/IncrementalChunkBuilder.js`: one chunk build = a generator, state machine queued → building ⇄ waiting → done |
  cancelled | failed; per-unit timing; cancel runs the generator's `finally`; `drain()` for synchronous callers.
- `world/ChunkTaskQueue.js`: priority queue (most urgent *runnable* task; waiting tasks are skipped).
- `world/ChunkScheduler.js`: per-frame budget checked BEFORE every unit; next-unit cost model (EMA per unit kind, GC outliers
  clipped) so a unit predicted to overrun the remaining budget is not started (the first unit of a frame always runs);
  revision token (`bumpRevision`, called by `rebuildRoute`) cancels every in-flight build; window sync cancels chunks that
  left the window; failure → one main-thread-only retry, then 5 s back-off. Contains `WorkerChannel` (transferables, job ids,
  cancel, timeout, worker death → callers compute on the main thread).
- `world/ChunkResourceManager.js`: release of chunk objects (geometries / materials / textures), never disposes shared or
  protected resources (`ENV.sharedResources()` + game shared materials); bounded LRU field cache (12 entries / 8 MB).
- `workers/terrain-worker.js`: the 5 fbm noise fields per terrain vertex (bit-identical to game.js `fbm2`);
  `workers/scenery-worker.js`: vertex normals (byte-identical to three r128 `computeVertexNormals`).
- `core/u2/environment.js`: `buildChunkWaterUnits`, `valleyStripUnits`, `buildDecorUnits` generators (sync wrappers drain them).
- Pipeline `tools/u3/p3_30_chunks.py` (game.js is generated): `buildWorldChunkUnits(pi, J)` = the v4.5 statements in v4.5 order
  with yields between units (`unitDue()` every 1 ms); `buildWorldChunk(pi)` drains it (used by `__dbg.rebuildChunk`, reference
  hashes); `addChunkTerrain` → `addChunkTerrainUnits` (worker noise + worker normals, row slices); scheduler replaces the
  synchronous loop in `updateWorldChunks`; window ci−2…ci+3 + 20 s prediction (+ free-camera segment ±1); priority = distance
  ahead, behind ×2.5 while moving; budgets 3 ms driving / **11 ms urgent** (chunk under the train or free camera missing after a
  jump) / 30 ms while the loading screen is up; loading screen gated on ci−1…ci+1 with measured progress (`#lsStage`, closes
  when ready, 30 s safety timeout); numeric Smi route-grid keys (same cells, same order — removed string/heap-number garbage).
- Rails and coarse ground are global meshes (not chunk content): track and base terrain stay visible while a chunk streams in.
- Debug/test API `window.__BR3D_CHUNKS`: stats / statsLite / keys / keyAt / plans / built / pending / hash / hashSync / flush /
  orphans / revision / loadProgress / failWorker / failBuildOnce / resetMetrics. Overlay (`?perf=1`) shows `statsLite()`.

**Results (SwiftShader, 2 CPUs; NOT Android numbers)** — `docs/u3/results/chunks.txt`, `chunks-unit.txt`, `chunks-v45-parity.txt`
| | v4.5 | v4.6 |
|---|---|---|
| main-thread work per chunk | 85.3 ms, all in one frame | ≈62–72 ms, spread over many frames (off the main thread: ≈17 ms noise + 2.8 ms normals per chunk — chprof3: 17 jobs / 286 ms and 17 jobs / 47 ms) |
| worst frame on a teleport | 359 ms | 15–24 ms (incl. V8 GC pauses) |
| per-frame chunk work, driving budget | = whole chunk | avg 2.4 ms, p95 3.6–3.8 ms (no render) |
| urgent frames after a jump | — | avg 10.8–11.1 ms, p95 13.0–13.7 ms |
| chunk under the train after a jump | same frame (stall) | 5–12 frames |
| unit p99 / max | — | 2.4–3.9 ms / 8–18 ms (GC) |
| upload estimate (rendered run) | — | avg 1.95 ms, max 7.7 ms (9 attaches) |
- Determinism: streamed (workers) == synchronous no-worker build for every chunk (C2a, C5c, C6, C10); **all 2041 meshes of 17
  chunks (1.48 M vertices) byte-identical to V4.5** — attribute bytes, index type (Uint16) + bytes, uv, colour, normals, world
  matrices, instance matrices, draw groups (P3, via test-only hook copies made by `tools/u3/mk_parity_copies.sh`); U2 R1
  fingerprints identical to the U2 run (3 chunks up to 206 km).
- Continuous driving: 7.9 km at 160 km/h and 15.4 km at 540 km/h — chunk under the train always built, next chunk built
  ≥ 1.5 km before arrival (C4). Free camera: U2 freecam suite all PASS incl. H8 streaming around the camera at Katihar.
- Failure handling: worker crash → main-thread noise, identical chunks (C6); build exception → one retry, identical (C7);
  revision bump cancels 6/6 in-flight builds, no orphaned registrations (C5).
- GC analysis (`--trace-gc`): 8 incremental mark-compacts finalised on the main thread (7.7–29.9 ms) and 1840 scavenges
  (387 ms total, max 8.5 ms) during 4 teleports. Allocation is dominated by boxed doubles in the v4.5 terrain maths
  (fineVertexYDry / terrainVertexColour / vnoise ≈ 90 B per vertex call). These pauses — not the units — cause the remaining
  outliers; removing them would mean rewriting the v4.5 terrain maths (risking byte parity) and is not done in U3.
- Tight margins (recorded honestly): urgent p95 13.0–13.7 ms vs the 14 ms check; jump recovery reached the 12-frame limit once.
- Older suites: `tests/world-streaming.test.js` PASS (its `heapMb` reading is constant 117 — weak heap check, unchanged);
  `tests/u2/environment.js` PASS after adding `__BR3D_CHUNKS.flush()` to its `goto` helper (timing only, assertions unchanged).
- Note for G: `tests/u2/freecam.js` and `tests/u2/environment.js` overwrite `docs/u2/*.json`; the U3 runs are copied to
  `docs/u3/results/u2-*.json`; `docs/u2/environment.json` restored to the U2 run; `docs/u2/freecam.json` + shots were
  overwritten by the (all-PASS) v4.6 run — pass a jsonOut argument next time.
- Harness note: the U2-era test fixture key `aiDensity` was never read by the game; the U3 validator correctly removes it and
  reports "Save repaired" (visible in test screenshots).

## Phase D — I14 Passengers — DONE
**Findings (v4.5):** one `let passengers` counter for both people and freight tonnes; boarding = `randi(6,16)` × festival ×
rush, alighting `randi(0,25)`, capped at a hardcoded 240; all applied in one frame 3 s after stopping; pass/cargo missions
counted the *current load* (`curProg = passengers`) and the mission gave `tgt/4 + alight` per stop; `stats.boarding` was
incremented by the platform-walker animation; interiors always seated 62 %; Vande/MEMU stock had no seats.

**Files:** `gameplay/PassengerDemand.js` (seeded demand), `gameplay/PassengerManager.js` (state, staged exchange,
visit ids, satisfaction, serialize/restore), `gameplay/PassengerVisuals.js` (HUD pill text, per-coach panel, interior sync),
`data/passenger-demand.json` (bundled into `core/u3/data.js`), `tools/u3/p3_40_passengers.py` (game.js hooks),
`core/u2/interiors.js` (pooled `setOccupancy`), `tools/u2/make_stock_data.py` (vande 78 / memu 100 seats → rolling-stock.json).
- Capacity = Σ seats of coaches/MU cars from rolling-stock.json; locos, SLR, pantry, EOG and wagons 0; custom trains use the
  same stock plan; unknown coach → documented fallback 72. Freight capacity = Σ wagon tonnes.
- Demand = category board base (major 110 / junction 62 / station 26 / halt 9) × (capacity/1000)^0.7 × region × time-of-day ×
  festival 1.5 × service (commuter 1.45 / premium 0.8) × regrowth since last served × seeded 0.75–1.25; alighting share by
  category (all at the terminus, none at the origin); boarding allocated by class weight × free seats (largest remainder).
- Exchange: arrived (1.2 s) → exiting → boarding (door-rate 1.1 pax/s × 2 doors × coaches, 1.5–12 s) → complete → ready;
  departed shown for 4 s. One exchange per visit id `<run>:<seq>:<station>`; leaving early closes the visit with
  left-behind / over-carried counts (satisfaction penalty scaled by % of capacity). Departure window opens only after the exchange.
- Separate fields: passengerCount, passengerCapacity, cargoTonnage, cargoCapacity, totalBoarded, totalAlighted (+ loaded/unloaded).
- Missions: progress = boarded (pass) / loaded t (cargo) this run, not the carried load; mission platforms have ≥ 25 % of the
  target waiting, one visit gives ≤ 40 %, mission trains start lighter (30 % / freight empty) → ≥ 3 stops, completes only
  between exchanges. Scoring: v4.5 `board×10 + alight×5` → `(2×board + alight) × (0.6 + satisfaction/250)`, ≤ 400/visit;
  freight 0.6 pt/t; XP 1 per 20 boarded / 100 t (≤ 10/visit). `stats.boarding` now counts real boardings.
- Satisfaction 0–100 (start 80): ride comfort < 85 and crowding > 95 % drain, punctuality ±, emergency brake −4, slow recovery to 90.
- HUD: existing `#hudPass` pill → "🧍 627 / 1,020 · 61%" (freight "📦 842 / 1,160 t"), tap opens the per-coach panel
  ("S1 52/72" + bar); timetable clock shows ARRIVED / PASSENGERS EXITING / PASSENGERS BOARDING / BOARDING COMPLETE / READY / DEPARTED.
- Interior: all eligible seats instanced once (seeded order); visible count = round(occupancy × pool) — no rebuild.

**Tests:** `tests/u3/passengers.js unit` 13/13 PASS (`docs/u3/results/passengers-unit.txt`; 1800 random visits, 0 invariant
violations; resume mid-exchange identical); `browser` 18/18 PASS (`passengers-browser.txt`, shots `i14-hud-panel.jpg`,
`i14-interior.jpg`); U2 interiors ALL PASS (wap4+vande run 1 `u2-interiors.txt` — the run hit the 1200 s shell limit during the
steam screenshot; steam+wag9 re-run `u2-interiors-b.txt` ALL PASS).

**Journey numbers (unit U9, 12-stop pattern, 08:00 start):** see `passengers-unit.txt` INFO U9 — short steam 100 seats,
medium Vande 624, long WAP-4 1020, EMU 1200, WAG-9 1160 t. Browser WAP-4 on the real route (seed 4242):
Tatanagar −0 +151 = 641/1020 · Adityapur −33 +19 = 627 · Gamharia −28 +18 = 617 · Asanboni −28 +13 = 602 · Govindpur −31 +9 = 580.
**Limitation:** demand values are fictional gameplay tuning, not ridership data.

## Phase E — I13 Cab Tools + journey events — DONE
**Data:** data/cab-controls.json (12 controls in 5 groups — Lighting / Climate / Passenger / Driving aids / Comms — with
options, labels, capability needs, climate model, speed assist, radio settings); data/journey-events.json (9 events, difficulty
cooldowns 60/100/150 s, first event after 25 s, same-event gap 600 s, 150 s objective window, region facts).
**Modules:** gameplay/CabControls.js (capabilities from the real consist: DMI / wipers not on steam, passenger controls not on
freight, fans only for fan-ventilated coaches / MEMU, AC only for AC coaches; state, validation, persistence, effects, UI),
gameplay/JourneyEventManager.js (real-state triggers, one event at a time, cooldowns, suppression, objectives, unique rewards
`evt:<id>:<subject>`, serialize/restore), gameplay/JourneyAssistant.js (assistant card: title, text, objective, reward, progress,
Dismiss / Close, textContent only).
**Hooks (tools/u3/p3_50_cab_events.py):**
- Headlights Off/Dim/Bright → spot-light 0/1.1/2.2, long beam only on Bright; `#btnLight` and `L` now cycle the 3 states;
  dusk auto-on happens once per dusk (the driver can turn them off; v4.5 forced them back on every frame).
- Cab light → cab-shell emissive; Dashboard 4 levels → DMI / gauge canvas brightness; Coach lights Auto/On/Off → exterior window
  glow + saloon light panels + warm fill; Off at night costs satisfaction.
- Wipers Auto/Off/Slow/Fast → sweep rate (Auto follows rain); the K tag cycles modes.
- Coach fans 0–3 → fan blade speed in non-AC interiors; AC mode Eco/Normal/Cool → set-point 27/24/21 °C; climate model (theme
  ambient + diurnal) → comfort bonus feeds PassengerManager (positive raises the recovery cap, negative drains slowly);
  hotel load (AC + fans) adds to energy kWh.
- Auto PA on/off gates approach/arrival announcements; arrival announcements give a small satisfaction bonus.
- Speed assist: traction cut 2 km/h over the live permitted speed (station 75 / points / line max), held until back under it;
  PSR pill turns red; DMI shows the PSR and "OVERSPEED - TRACTION CUT".
- Control radio: calls about real AI trains closing within 3 km (once per 240 s per train), rain / fog advisories; squelch beep.
- Info display: Next stop / Route / Train pages (live timetable, passengers, climate, energy, PSR).
- Events run per frame from live state; suppressed when the assistant is off, page hidden, in menus / loading, or at a stop;
  frozen while paused. Horn presses are visible to events at all times (v4.5 tracked horns only during missions).
- `__dbg.cab / jem / ja / jemCtx / cabInfo()`.
**Fixes found while testing:** climate model gave identical results for summer/winter fans (fan cooling sign) → wind-chill
model with body heat; "Entering <region>" fired for the start region → start region marked seen; climate recomputed on change.
**Tests:** tests/u3/cab-events.js unit 11/11 PASS, browser 17/17 PASS (docs/u3/results/cab-events-*.txt; shots i13-cab-night.jpg,
i13-assistant.jpg). Passenger suites re-run after the comfort change: unit + browser PASS.

## Phase F — I17 journey checkpoints + resume — DONE
**Storage / validation — core/JourneyCheckpointManager.js (`window.BR3D_JOURNEY`):** localStorage `bharatRail3Dsave_journey`
(+ `_prev` previous good, `_bad` quarantined). `save(reason)`: capture → JSON → size limit (400 KB) → FULL validation with
CheckpointValidator against the live route → one setItem; a checkpoint that would not load is never written (the previous one
stays). Quota → drop `_prev`, retry once. `load()` all-or-nothing; invalid → quarantined, game starts normally. A checkpoint from
another route reloads the page on that route (`#…&resume=1`) and resumes after boot. `importCheckpoint()` (SaveStore import).
Triggers: journey start, arrival, boarding complete, departure, objective, pause, back-to-menu, page hidden / pagehide, every 30 s
of driving; event writes ≥1.5 s apart; nothing while the import write-lock is held. Journey completion / finished level clears.
**Game side — tools/u3/p3_60_journey.py:** `jCapture` = route (hash/from/to/length/stations), train (+ custom snapshot), mode
(session / mission / difficulty), motion (+ lane / yard track / brake & traction response / speed-hold controller state), station
activity (phase, visit id, platform), clocks, timetable (rows + actuals + credit), passengers + cargo (PassengerManager.serialize),
journey score / energy / comfort, mission chain / zones / boards / counters, events (JEM.serialize), cab (CabControls.snapshot),
camera, autopilot. `jResume` rebuilds the train + run through the normal start path, then restores everything; any failure →
back to the menu (never a half-restored journey). Main menu "⏯ Resume journey" card (train · route / level · next stop · clock ·
save age; Resume / two-tap Discard). A regional route link no longer auto-starts over a saved journey (it shows the card).
**Rewards exactly once:** career payments made during a journey (boarding XP / stats, halt stats + mode-halt coins, journey-complete
award, endless legs) go through a per-journey ledger `save.eventRewards['jl:<journey>.<what>']` written with the career save
BEFORE the checkpoint; replays after a resume do not pay again. Ledger keeps only the current journey. Event rewards were already
unique (`evt:` keys). Schema: checkpoint reasons + `departed`, `resume`.
**Bugs found while testing:** (1) regional boot auto-started a new journey and overwrote the saved checkpoint before the player
could resume → boot keeps the checkpoint and shows the card; (2) resumed journeys accelerated differently → speed-hold controller
(`_hsI/_hsRef/_hsV/_hsA/assistRetard`) and stall timer added to the snapshot (10 s continuation now within 1.4 m / 0.01 m/s);
(3) out-of-route position was treated as "other route" → only when a route field differs.
**Tests:** tests/u3/journey.js J1–J8 PASS (docs/u3/results/journey.txt; shot i17-resume-card.jpg): start checkpoint; resume card;
full state restore after a real reload; continuation equivalence; resume mid-exchange without double payment; 7 kinds of tampered
/ corrupt checkpoints rejected + quarantined; other-route reload + auto-resume; mission resume from a pause checkpoint;
completion clears the checkpoint.

## Phase G — full regression — DONE
Runner `tools/u3/regress.sh <batch>` (node, b1–b7, parity, bench + single-suite re-runs); one log per suite in
`docs/u3/results/regress/`, one line per run in `summary.txt` (the file keeps the failing first runs too — read it bottom-up).
Run one batch at a time; batches never ran in parallel with each other (two ad-hoc probes overlapped the first b3/b4 run —
those two results were discarded and re-run alone).

**First pass:** 21 suites PASS; 5 suites failed — u1-journey, profiler B5, chunks C1b + C3e, u2-builder B14, u2-traffic T5;
benchmark B / H invalid. Causes and fixes:
1. **u1-journey CP13** expected the stop panel to say "boarding" when the train stopped at Adityapur. With I14 the staged
   exchange can already be finished ("✅ Ready for departure") by the time the test reads it → the check accepts the I14 phase
   texts (boarding / exiting / Ready for departure). The "correctly positioned" assertion is unchanged. Test change.
2. **profiler B5** (600 ticks of coasting, V4.5 vs V4.6): V4.6 ended exactly one fixed step (+0.32 m, −0.0044 m/s) ahead.
   Diagnosis: `tick()` feeds the fixed-timestep accumulator, whose residue from the real frames before the test decides whether
   a tick runs 0/1/2 steps (both builds; `hold()` resets it, B5 never called hold). Test now compares per fixed step: every
   (position, speed) state of V4.6 must be a V4.5 state, bit-exact, in order → **600/600 states identical, end index 600 = 600**.
   Stronger than the old end-point check (which only happened to agree in Phase A). Test change, no game change.
3. **chunks C1b** — real bug: the loading bar moved backwards (93.2 → 94.7 → 94.2 %) when the ready window gained an area.
   Fix in `p3_30_chunks.py`: the bar shows the running maximum (`_lsMaxW`). C1b PASS on re-run.
4. **chunks C3e** — urgent-frame chunk work p95 14.3 / 15.4 ms vs the 14 ms check (Phase C: 13.0–13.7, recorded as tight).
   The over-budget frames are GC pauses inside single units (unit max 19.9 ms; kinds differ run to run: terrain-index,
   terrain-rows, veg-plan…), the cause documented in Phase C. **Not fixed; reported as an open FAIL**. Lowering the urgent budget
   would only trade it for C3d (frames to ready, 7–10 of 12 allowed); the fix is removing allocations in the v4.5 terrain maths.
5. **u2-builder B14** — corrupt custom trains: the builder's own `problems` list is now empty because the I18 boot validator
   repairs/removes them first (name sanitised, bad entries dropped, unknown selection → wap4). The check now counts the
   validator's repairs on `customTrains / selTrain` plus the builder problems (≥ 2), all other conditions unchanged.
   One re-run also hit a 30 s Playwright timeout waiting for `#tbLocoLiv` (B11); the next run passed B1–B16 — recorded as a flake.
6. **u2-traffic T5** — reproducibility: the AI clock had already run 0.267 / 0.333 s of real frames (menu) before the hold, so
   two sessions started from different AI states (the same values appear in the U2 logs — U2 passed when they happened to match).
   Test now holds the simulation the moment the game publishes `__dbg` (before its first frame) → AI clock 0 / 0, same final
   state. T1–T4 numbers equal U2 (615 occupancies / 480 min, unplanned worst 200 s vs 201 s). Test change.
7. **benchmark B** used `D.chakradharpur`, which is not on tatanagar→ranchi → position NaN in **every earlier report** (the I15
   validity check caught it). Now Salgajhari −600 m (forest). **H** was measured before the first streamed chunk existed → the
   benchmark waits (≤ 90 s, recorded as `chunkWaitMs`) for a chunk under the train. All 9 scenarios VALID.

**Final status (re-runs):** every suite PASS except chunks C3e (open). See the table in `docs/UPDATE-03-REPORT.md`.

**Benchmark (SwiftShader, 1280×720, 4 s samples; NOT Android):** fps 0.7–0.97, p95 1.08–1.45 s — these are the real frame times
the I15 profiler now records; U2's "fps 10 / p95 100 ms" was the clamped simulation delta. Draw calls equal U2 where the same
number of chunks is loaded (C 619, D 473, H 756, I 578). A/E/F/H have only the chunk under the train after 20 s because, at
~1 fps the 3 ms per-frame streaming budget gives only ~3 ms of chunk work per second (≈ one 65 ms chunk per 20 s); at
30 fps it is ~90 ms/s (more than one chunk per second, Phase C C4 driving checks). `docs/u3/results/bench_u3.json`, `regress/benchmark.txt`.

**Release:** 4.5.0 → 4.6.0 (`package.json`, `core/Engine.js`), SW `br3d-v56` → `br3d-v57` (`service-worker.js`, `core/boot.js`), rebuild OK;
post-bump boot / offline / journey PASS. Extra batch b7 (offline, U1 drive 55, camera, settings 12) all PASS. Report: `docs/UPDATE-03-REPORT.md`.
