# Bharat Rail 3D: V4.4 Update 01 of 8, report

**Build:** 4.4.0, service worker `br3d-v53` (previous build: 4.3.x, `br3d-v52`)
**Scope:** I01–I06 only. Nothing from later batches was started.
**Test environment:** headless Chromium (Playwright) using **SwiftShader software WebGL** inside the sandbox. I had no real GPU and no Android device.
- All screenshots are my own Playwright captures. You have not supplied any user screenshots for this update.
- The frame-rate figures below are **not** Android performance.

## Summary

| # | Improvement | Verdict | Main evidence |
|---|---|---|---|
| I01 | Natural diverging and merging tracks | **PASS** (LOD caveat below) | `docs/u1/after/i01/*.png`, before vs after `docs/u1/before/`, journey cp03/cp05 |
| I02 | Platforms, coaches, one stop zone, stop-assist panel | **PASS** | `docs/u1/after/i02/*.png`, journey CP1/CP13, sheet of wap4 and wag9 shots |
| I03 | Clock and timetable | **PASS** | `tests/u1/timetable.js` ALL PASS, `docs/u1/timetable.json` |
| I04 | Assisted throttle | **PASS** | `tests/u1/drive.js thr` 46/46 PASS, `docs/u1/final/drive_thr.log` |
| I05 | Camera vibration | **PASS** (Trackside caveat below) | `tests/u1/camera.js` ALL PASS, `docs/u1/camera.json` |
| I06 | Vigilance control device (VCD) and emergency-brake reasons | **PASS** | `tests/u1/drive.js vcd` 9/9 PASS, `docs/u1/final/drive_vcd.log` |
| — | Integrated Tatanagar → Adityapur drive | **PASS** | `tests/u1/journey.js` ALL PASS, 16 screenshots, `docs/u1/after/journey/` |
| — | Regression (`npm test`) | **PASS** | 54 PASS / 0 FAIL, `docs/u1/npmtest.log` |
| — | Settings persistence and mobile layout | **PASS** | `tests/u1/settings.js` ALL PASS, `docs/u1/final/settings.log` |

**How the build is produced:** `core/legacy/game.js` is generated from the pristine v4.3 file by eight patch scripts in `tools/u1/`. Each scripted replacement asserts that it matches exactly the expected number of times.
- To rebuild: `./tools/u1/rebuild.sh tools/u1/game.v43.orig.js`
- Result: 11,232 → 12,103 lines.

| Patch | What it contains |
|---|---|
| `p_hooks` | Test-only frame stepping. Applied to both the base build and the new build so the numbers are comparable. |
| `p_hooks2` | Scripted screenshot camera. Also applied to both builds. |
| `p_layout`, `p_layout2` | I01 |
| `p_stop` | I02 |
| `p_time` | I03 |
| `p_dbg` | Read-only `__dbg` probes |
| `p_drive` | I04, I05, I06 and the settings |

---

## I01: Natural diverging and merging tracks — PASS

**Problem.** At major stations, 6–10 platform and yard tracks visibly collapsed into the 2 main lines right at the platform end.

**Root cause.** In v4.3 the yard ladder generator led **every** numbered yard track back onto **both** mains at **both** throats. No track ever continued past a throat, so every big station looked like a funnel.

**Files and functions.** `core/legacy/game.js` (patches `tools/u1/p_layout.py` and `p_layout2.py`).
- Planner: `planCorridors`, `_transPts`, `_straightPts`, `_corrBlocked`, `_corrFirstBlock`, `_selfClear`.
- Queries: `corrOwnedAt`, `corrOuterAt`, `corrFootAt` (bucketed footprint index `_footPush`), `corrBranchNear`, `yardEnvelopeAt`, `inYardBand`.
- Geometry: `buildCorridorGeometry`, `makePieceSink`, `staticTurnout`, `corrWires`, `buildGoodsShed`, `buildStationLadders`.
- Minimap: section "3b corridor slews, rejoins and branches".

**Solution.** There is one deterministic layout plan per station (seeded by station id). It lives in the existing lane system (`_laneRanges` / `YARD_OFFS`), so rails, sleepers, ballast, OHE, cess, scenery exclusion and the minimap all read **the same plan**.
- At big stations, the outermost yard track on one side **continues** past the throat as a third or goods line. It slews to +5.2 m or −10.4 m, the slots the existing OHE masts were already sized for. From there it either:
  - runs on and joins the next station's own corridor (a parallel corridor), or
  - **rejoins** its main through a separate turnout 0.6–2.5 km out (a passenger or freight loop).
- Junctions and termini add a non-electrified **branch** that curves away to a fictional two-road goods shed.
- Small (3-track) stations keep their simple loop.
- Routable platform paths are unchanged (ladder entry and exit, occupancy, grants). Diverging is therefore still the same animated movement on rails, with no teleport, and occupancy protection is untouched.
- Planned overall: 31 corridors, 8 branches, 88 geometry pieces. Example: Tatanagar has 10 tracks, and its goods line rejoins at s ≈ 3262.

**Performance design.**
- Rails and ballast for all pieces are merged into batches of up to 2,500 elements.
- Sleepers use `InstancedMesh`.
- Each batch registers with the existing `distCull` list (1.5 km range, scaled by the graphics preset). This is distance-based culling, not multi-level LOD meshes.
- Wires and turnouts reuse the existing shared geometries.
- Nothing is created per frame.

**Tests and results.**
- Before shots: `docs/u1/before/i01_*.png`. These are the v4.3 baseline, captured with the same scripted cameras.
- After shots: `docs/u1/after/i01/` (`i01_tata_far`, `top_hi`, `branch_close`, `rejoin`, `tata_oblique`, `tata_low`).
- Visual review of these shots and of the journey cp03/cp05 shots: no floating sleepers, no grass over the ballast, no stray wires, and no z-fighting.
- The continuous journey (below) drove out of Tatanagar through the new throat on track 6 into the countryside: chase, top and front cameras, no errors.
- Occupancy: at Adityapur the probe reported tracks `[null,null,null,"PLAYER"]`, which is correct.

**Limitations.**
- "LOD" is distance culling of merged batches. There are no simplified far meshes.
- You may want a planar re-layout of some station throats (for example a fully grade-separated flyover style). That would need a design decision from you and was not done.
- Draw calls rose slightly (about +10 to +25 per scene; see Performance).

## I02: Platforms, coaches and stopping — PASS

**Problems and root causes.**
1. **Platform length** came from per-station data with no relation to the train. Long rakes overhung short platforms silently.
2. **Platforms were 4.4 m wide.** Benches sat 1.0 m from the edge, inside the door swing.
3. **Coaches sat too low.** Wheels (radius 0.46) had their tread at y 0, which is 0.345 m below the rail head. Bodies therefore looked sunk, and the floor was below the 1.05 m platform. Crowds stood at terrain level, under the platform.
4. **Stop distance was inconsistent.** The stop marker, the arrival test, boarding and the HUD distance each computed their own target, so they could disagree.
5. **The stop UI was missing.** There was no compact stop-assist panel.

**Files and functions.** `game.js` via `tools/u1/p_stop.py` (`platformLengthsFor`, `PF_LEN`, `yardLayoutFor`, `platformFor`, `pfFacesPlayer`, `playerTrackAt`, `trainExt`, `stopTargetS`, `stopTol`, `updateStopMarker`, `updateStopState`, `updateStopPanel`, `resetRunState`, `gameDiff`, `RIDE_Y`). Also `index.html` (`#stopPanel`) and `css/mobile-ui.css`.

**Solution.**
- **Platform length by category:**

  | Category | Main / island platform length |
  |---|---|
  | major | 340 / 320 m |
  | city | 320 / 300 m |
  | rural | 270 / 240 m |
  | halt | 210 / 190 m |

  If the train is longer than its platform, the panel warns and the picker suggests a track whose platform fits. Examples: wag9 (335 m) on Tatanagar PF4 (320 m), and wap4 (304 m) on Adityapur PF3 (190 m).
- **Wider platforms:** islands are now 6.8 m. Benches moved behind the yellow line, clear of the doors.
- **Ride height:** `RIDE_Y = 0.345` puts the tread on the rail head for every vehicle (player, AI, stabled). The coach floor is 0.2 m above the platform. The pantograph rise was rescaled to meet the 5.55 m contact wire. Cameras (cab, interior, wheel) use the same constant, and crowds stand on the platform top (1.05 m).
- **One stop zone per platform:** `stopTargetS()` plus `stopTol()` (Casual ±20 m, Standard ±8 m, Advanced ±4 m). The 3D stop board, the objective, arrival, boarding and the HUD distance all use it.
- **Stop-assist panel:** shows station · PF · track, then distance, then "✅ Correctly positioned / Passenger boarding available" (or wagon loading for freight). Boarding happens only when stopped inside the zone.
- **Stop board:** faces the driver (geometry 0.84 × 0.62 × 0.05).

**Tests and results.**
- `docs/u1/after/i02/`: side, top, platform-eye, loco wheels, coach wheels, cab, interior, crowd and stop-board shots, for wap4 (passenger) and wag9 (freight).
- `interior_fixed_eye.jpg`: the interior eye after the eye-height fix.
- What the shots show: wheels on the rails; the coach floor just above the platform; the freight warning "335 m train > 320 m platform · Wagon loading available".
- Journey: CP1 showed "✅ Correctly positioned" with BOARDING. CP13 stopped in the Adityapur zone at **d = 1.1 m** (tolerance ±8 m). The panel then showed "Boarding complete — depart when ready", with the 304 m > 190 m warning.

**Limitations.**
- The emu shot plan (`tests/u1/plans/p5_emu.json`) was not run.
- Cosmetic: the hidden stop panel keeps the previous station's text until the next approach begins. It is not visible while hidden.
- In the platform-eye shot, a crowd figure's head is close to the camera.

## I03: Clock and timetable — PASS

**Root cause (v4.3).**
- The clock advanced `dt × TIME_BASE` game **minutes** per real second. `computeSchedule()` converted leg run time with an extra `/60`, so every leg was scheduled 60× too short.
- The schedule was anchored at 06:00 while the clock started at the theme time, so trains were often "late" at departure.
- `timeScale || 1` turned a deliberate 0 (frozen) into 1.
- Random events jumped the clock forward 2–7 min every 45–90 s, and the lost time could never be recovered.
- AI trains advanced one SIM_STEP per *rendered* frame: half speed at 30 fps, 1.5× at 90 fps.

**Files and functions.** `game.js` via `tools/u1/p_time.py`: `buildTimetable`, `computeSchedule`, `runTimeSec`, `ttMode`, `ttNow`, `ttNextRow`, `ttPunctuality`, `fmtHM`, `skySpeed`, `skyLabel`. Also `#clockBox` in `index.html` and `css/main.css`.

**Solution.**
- **One time model.** The fixed 1/60 s simulation step advances `journeySec` only while the game runs. Timetable time is `TT.start + journeySec/60`, and it may pass 1440, so midnight works.
- **Sky and lamps are separate.** They have their own `gameClock`, where `skySpeed` 0 means frozen.
- **The timetable is built at journey start** from the route, stops, the train's maximum speed, dwell and difficulty, so the train never starts late. Custom start times are respected. The modes:

  | Mode | Pace | Pad | Leg pad | Dwell | On-time tolerance |
  |---|---|---|---|---|---|
  | Relaxed | 0.80 | 20 % | 45 s | 60 s | ±3 min |
  | Standard | 0.88 | 9 % | 20 s | 40 s | ±1.5 min |
  | Strict | 0.93 | 3.5 % | 8 s | 30 s | ±0.75 min |

- **Statuses:** ON TIME, EARLY, EXPECTED DELAY, DELAYED, ARRIVED, BOARDING and READY FOR DEPARTURE, with scheduled arrival and ETA.
- **Fair allowance:** time spent held at a red junction signal, or under a Kavach lock, is credited. Random events are rare and grant allowance instead of jumping the clock. Pause, menus and background tabs do not step the simulation.
- **AI trains** now advance by `steps × SIM_STEP`.

**Tests and results** (`tests/u1/timetable.js`, ALL PASS):
- 120 simulated seconds give exactly **+2.00 min at 30, 60 and 90 fps**.
- Pausing adds **+0**.
- A 23:57 start shows the next row as **"00:02 +1"**.
- Strict schedules are tighter than Relaxed.
- `timeScale 0` keeps the sky frozen.
- Journey: "🟢 ON TIME, Sch 07:36 · Est 07:34" on departure, then "🟢 READY · dep 07:36" at Adityapur.

| 120 s drive | v4.3 | v4.4 |
|---|---|---|
| Clock advance | +7 min (event jump) | +2.0 min |
| Lateness shown | 25 → 122 min late | 🟢 ON TIME |

**Limitations.** Allowance covers signal holds, Kavach locks and game events. It does not cover a player who drives slowly by choice, which is intended.

## I04: Throttle and Assisted Driving — PASS

**Root cause.** In v4.3 the throttle lever set traction *power*, and the train accelerated until drag balanced it. At low settings the speed never settled: 5 % crept from 4 to 21 km/h over 240 s. Cruise control was a separate notch-nudging loop that could conflict with the lever.

**Files and functions.** `game.js` via `tools/u1/p_drive.py`: `holdSpeedCtl`, `_hsReset`, `activeController`, `isAssisted`, `setThrottlePct`, `setBrakePct`, `toggleCruise`; `#drvLine` in the speedometer; the `btnSetDrive` setting.

**Solution.**
- **Exactly one speed-hold controller,** `holdSpeedCtl`. It does feed-forward against gradient and drag, plus P 0.32 and I 0.06 with anti-windup, minus 0.7 × filtered acceleration. The reference speed ramps at a rate the locomotive can follow.
- **Cruise reuses it.** Cruise (Manual mode) and Assisted Driving share it, and `activeController()` guarantees that one writer sets traction per step, in priority order autopilot > cruise > assisted > driver.
- **Assisted mode:** target = lever % × the train's maximum. 0 % coasts with no traction, and the brake always works. Any emergency cancels the target.
- **Manual Simulation is kept unchanged** and can be selected in Settings.
- **HUD:** "ASSISTED · Thr 80% / Tgt 95 · Cur 91 km/h". The mode label shows ASSISTED, CRUISE, AUTOPILOT or MANUAL.

**Tests and results** (`tests/u1/drive.js thr`, 46/46 PASS, final run after all late changes):
- wap4 and wag9 tested at 30, 60 and 90 fps; vande, emu and wdm3a at 60 fps.
- Targets 30 %, 50 % and 80 %: the hold mean is within 0.1 km/h of target, standard deviation ≤ 0.19 km/h, **0 oscillation flips**, overshoot ≤ 2 km/h, 95 % of target reached in 20–68 s.
- Results are identical across frame rates.
- Zero throttle coasts down (for example 35.7 → 26.5 km/h), and the brake stops the train.
- Manual mode keeps its power-law acceleration.

| Throttle | v4.3 | v4.4 |
|---|---|---|
| 5 % | never stable (4 → 21.4 km/h in 240 s) | 5.9 km/h stable |
| 25 % | 45 km/h, then VCD stop | 29.7 km/h; coasts 29.6 → 16.6 at 0 % |
| 50 % | 47 km/h, then VCD stop | 59.4 km/h |

**Limitations.**
- Gradient feed-forward was not tested in isolation. The holds above were measured on the real route profile out of Tatanagar.
- The vande 30 % step settles about 1.5 km/h under target briefly before converging.

## I05: Camera vibration — PASS

**Root cause.**
- The camera wrappers received the interpolated render position `sVis` but discarded it, so they used the raw simulation position. At frame rates that are not multiples of 60 the camera stepped unevenly relative to the train. This showed as 450 mm jitter in Cab and Interior at 90 fps.
- The speed shake was fixed at full amplitude with no user control.

**Files and functions.** `game.js` via `p_drive.py`: `camVib`, `clampCamRelief`, `camInteriorAnchor(i, sV)`, `updateCamera` (interior and wheel branches); the `btnSetVib` setting; `save.vibration`.

**Solution.**
- All cameras use the interpolated `sV`, with reusable vectors and no per-frame allocation.
- Speed shake and cab shake are multiplied by `camVib()`. The vibration setting runs from 0 to 100 % (0/10/25/50/75/100) and defaults to **10 %**. Reduced motion forces 0.
- The interior eye height follows the coach floor, including `RIDE_Y`.

**Tests and results** (`tests/u1/camera.js`, ALL PASS, final run after the interior eye fix):
- **Vibration 0 %:** worst high-frequency motion across all views, speeds 0/30/70/119 km/h, straights and curves, at 30/60/90 fps = **0.39 mm RMS**. That is essentially still.
- **Reduced motion at 100 %:** 0.22 mm.
- **10 % vs 100 % in chase view:** 20.9 vs 210.6 mm at 30 fps; 5.9 vs 59.5 mm at 60 fps; 2.7 vs 27.1 mm at 90 fps.
- **Camera switching** through all 12 views at speed works with no errors.

| Relative jitter RMS, mm (Chase / Cab / Top / Interior) | v4.3 | v4.4 at default 10 % |
|---|---|---|
| 30 fps | 211 / 214 / 211 / 1.4 | 21.2 / 21.4 / 23.6 / 1.4 |
| 60 fps | 60 / 60 / 60 / 0.3 | 6 / 6 / 6.5 / 0.3 |
| 90 fps | 28.5 / **450** / 28.4 / **450** | 2.7 / 2.7 / 3.0 / 0.2 |

**Limitations.**
- **Trackside (3) and Orbit (5)** move on purpose (re-planting and orbiting), so they were exempted from the 0 % test and reported separately.
  - Trackside reaches 85 mm at 119 km/h at 60 fps, from its re-plant glide. Its code was not changed or inspected in this update.
  - Orbit stays under 1.7 mm.
- The locomotive body bob (about 40 mm) is model animation, not camera shake. It is kept and is also disabled by reduced motion.

## I06: Vigilance control device (VCD) — PASS

**Root cause.** v4.3 had one fixed vigilance timer, the same for everyone, with a weak prompt. It caused 4 emergency brakes in 180 s of normal driving. Automatic emergency stops (VCD, signal passed at danger, Kavach) gave no reason and offered no recovery path.

**Files and functions.** `game.js` via `p_drive.py`: `vcdCfg`, `vcdGap`, `vcdReset`, `vcdAck`, `vcdActivity`, `vcdHide`, `vcdBeep`, `triggerEmg`, `emgPanelPaint`, `emgRecover`, `clearEmgByDriver`. Also `#vcdPill` and `#emgPanel` in `index.html`, and the `btnSetDiff` setting.

**Solution.**

| Difficulty | Checks | Gap between checks | Response window | Active above | Driver inputs count as attention |
|---|---|---|---|---|---|
| Casual | none | — | — | — | — |
| Standard | occasional | 100–160 s | 15 s | ≥ 40 km/h | yes |
| Advanced | frequent | 50–80 s | 10 s | ≥ 25 km/h | no (button acknowledgement needed) |

- **Prompt:** a pill with a countdown, a beep, and the consequence stated. First-time beginner help appears as a toast (`vcdHelpSeen`, persisted).
- **No triggers** in menus, while paused, while loading (the simulation does not step), while boarding, in a stopping zone, while stopped or slow, under autopilot or cinematic camera, during an emergency, or in the first seconds after a start or teleport.
- **Every automatic emergency brake** (vigilance, signal passed at danger, Kavach) opens a panel with the reason. It latches, so the throttle cannot cancel it while moving, and offers "✅ Release brake" once at a stand.
- All of this is a fictional game mechanic. There are no real procedures or bypasses.

**Tests and results** (`tests/u1/drive.js vcd`, 9/9 PASS, final build):
- Casual: no prompt in 400 s.
- Standard with ordinary inputs: no emergency.
- Standard prompt acknowledged at 149.9 s: no emergency.
- Standard prompt ignored: emergency at 152.6 s, which is the prompt at 137.6 s plus the 15 s window. The reason panel showed "🚨 Emergency brake — Vigilance check missed". The throttle could not cancel it while moving, and it released at a stand.
- Advanced: prompt at 70.3 s with a 10 s window.
- Paused: timer frozen, no prompt.
- Journey: the prompt was shown and then cleared by driver inputs (Standard), with no emergency brake.

**Limitations.** The track lane-change transition no longer suppresses checks. I read "transitions" as UI and loading transitions, all of which are suppressed.

---

## Integrated test: continuous Tatanagar → Adityapur drive — PASS

`tests/u1/journey.js` boots the real game in Free Drive and drives continuously, without teleports, from Tatanagar PF4 (track 6) to Adityapur (Standard difficulty, Assisted mode, wap4). It stops at 16 checkpoints and takes a screenshot at each. The shots are in `docs/u1/after/journey/` with `journey.log`.

| Checkpoints | What they cover |
|---|---|
| cp01–03 | Start in chase, platform-level and top views; boarding |
| cp04–05 | Departure at 50.6 km/h; the throat from the top |
| cp06 | Front view |
| cp07 | Cab view |
| cp08 | Interior view |
| cp09 | Wheel view |
| cp09b | Flank view |
| cp10 | VCD prompt |
| cp11–12 | Approach in chase and front views |
| cp13 | Stopped at d = 1.1 m |
| cp14 | Platform camera |
| cp15 | After boarding, top view |

Final assertions: ALL PASS, 0 page errors. The run covers departure, boarding, throttle readout, timetable status, VCD, the stop zone, the platform-length warning and occupancy.

## Regression

- **`npm test`:** 54 PASS / 0 FAIL at 4.4.0 / br3d-v53. It covers data, boot, save, offline and streaming (`docs/u1/npmtest.log`). The 139 stations, 151 edges and 15 trains are intact.
- **`tests/u1/settings.js`:** ALL PASS.
  - The Difficulty, Timetable, Driving mode and Vibration buttons cycle through all values and persist across a reload.
  - Reduced motion overrides the vibration label.
  - `mobile-ui.css` applies, and the stop panel, drive line and clock stay inside the viewport at 844×390 (landscape phone), 390×844 (portrait phone) and 1440×900 (desktop).
- **Visual review:** the journey and I02 shots show the following still working: menu, HUD styling, the throttle and brake sliders, signal panel, rotating minimap, Cab Tools, PA announcements and occupancy holding.

## Performance comparison (SwiftShader, software rendering, not Android)

`tests/benchmark.js`, 10 s per scenario. Base is v4.3 (`.cache/u1base`); New is 4.4.0.

SwiftShader caps every scenario at **10 fps (p95 100 ms) in both builds**, so fps cannot be compared. Draw calls, triangles, CPU time and heap are the meaningful figures.

| Scenario | Draw calls (base → new) | Triangles (base → new) | Submit ms (base → new) | Heap MB (base → new) |
|---|---|---|---|---|
| A Countryside | 217 → 239 | 1.703 M → 1.723 M | 5.07 → 5.43 | 68.9 → 68.9 |
| B Forest | 1284 → 1304 | 401 k → 432 k | 10.38 → 11.32 | 61.0 → 64.8 |
| C Industrial | 695 → 712 | 611 k → 634 k | 7.78 → 10.07 | 68.9 → 73.1 |
| D Large station | 691 → 706 | 627 k → 667 k | 7.57 → 8.59 | 68.9 → 68.9 |
| E Night | 217 → 242 | 1.703 M → 1.723 M | 5.39 → 6.70 | 68.9 → 68.9 |
| F Monsoon | 218 → 240 | 1.703 M → 1.723 M | 4.17 → 7.79 | 68.9 → 68.9 |
| H Busy junction + AI | 660 → 732 | 827 k → 968 k | 10.99 → 11.41 | 98.2 → 110.6 |
| I Interior | 623 → 643 | 625 k → 665 k | 8.66 → 7.57 | 68.9 → 68.9 |
| G Streaming | chunk generation 117.8 → 130.8 ms (×13) | — | — | 92.9 → 104 |

**What this means.**
- The new continuing corridors, branches, wider and longer platforms, and goods sheds cost about **+15 to +25 draw calls** in open country.
- At the busy junction the cost is **+72 draw calls, +17 % triangles and about +12 MB heap**. That scene has the most new track.
- Chunk generation is about 11 % slower.
- Simulation and visual-update CPU time (sim/vis) is noisy in software rendering. It moved in both directions and showed no consistent change.
- The CPU "submit" times are measured with SwiftShader, which rasterises on the CPU, so they overstate GPU cost on real hardware.
- **I cannot give Android figures from this sandbox.** The busy-junction scene (H) is the one to watch on a mid-range phone.

Files: `docs/u1/bench/bench_u1base.json`, `bench_u1new.json` and the logs. The deterministic measurements (throttle, camera, timetable, VCD) are in `docs/u1/measure-base.json` and `measure-new.json`.

## Overall limitations and items not completed

1. **No real GPU and no Android device.** All rendering is SwiftShader in headless Chromium, with my own captures as the visual evidence.
2. **The `measure.js` runs used Standard difficulty, not Casual.** Both base and new runs therefore include VCD stops: the v4.3 run at 90 s, and the new run's 50 % hold ended at 150 s with one emergency at 137 s. The dedicated drive tests use Casual where appropriate.
3. **Trackside camera:** its deliberate re-plant glide (85 mm at 119 km/h) was not reworked.
4. **Not run:** the emu I02 shot plan, and a standalone gradient feed-forward test.
5. **Station throats:** a planar re-layout of some throats (beyond the continuing, branching and rejoining groups delivered) is waiting for your decision.
6. **Cosmetic:** the stale text in the hidden stop panel, and the close crowd head in one platform-eye shot.

## How to run the tests

```bash
cd bharat-rail-3d
python3 -m http.server 8000 --bind 127.0.0.1 --directory ..   # serves /bharat-rail-3d/
npm install playwright && npx playwright install chromium      # or set NODE_PATH to an existing install
npm test                                                       # regression suite
npm run test:u1                                                # drive + time + camera + journey + settings (server must be running)
node tests/u1/settings.js http://localhost:8000/bharat-rail-3d
node tests/benchmark.js http://localhost:8000 mylabel 10000
```
