# UPDATE-06 — 4.8.0: Full Duty mode + proper stations

Requested: *“full duty cycle for long journeys — drive the loco from the shed, couple to the rake, drive to the platform,
passengers board; at the final station put the coaches in the yard and the loco in the shed”* and *“stations look poor and are
hard to identify — make them best”*. Played on Android phones in landscape (APK WebView, about 785×393 CSS px, touch).

Decisions agreed with the user:
- Full Duty is a **separate mode** in Game Modes. Normal journeys are unchanged.
- It is offered only on routes of **8 or more stations**.
- At the terminus: **passengers alight → empty rake to the coaching yard, uncouple → light engine to the loco shed**.
- Stations: **all of it**:
  - big yellow Hindi/English/code boards;
  - a distinct station building;
  - shelters and details;
  - landmarks at major stations.

## 1. Full Duty

| Step | What the player does | Judged from |
|---|---|---|
| 1 Couple | Light engine out of the loco shed, touch the empty rake at ≤ 5 km/h | 4.7.0 coupling engine (contact coupling, grades, brake test, Kavach guard) |
| 2 Platform | **🔄 Change ends** (duty-card button), draw the rake into the platform, stop in the zone | Normal stop zone + passenger exchange; the timetable starts here |
| 3 Journey | The normal run; the stabling line at the terminus is routed automatically | Normal journey logic |
| 4 Alight | Everyone gets off | `PassengerManager` exchange state |
| 5 Stable | Draw forward to the **STABLE RAKE HERE** gantry, tap **✂ Uncouple loco** | Detached rake standing on the stabling line, beyond mid-platform |
| 6 Shed | Light engine into the **LOCO SHED**, stop at the LOCO STOP board (±12 m) | Position on the stabling line, standing |

### Layout

The duty line is the highest-numbered loop line with a platform, so the coaching yard sits beside the stabled spare rakes. Positions come from the yard geometry:
- the clear length of the line comes from `ladderExit`;
- termini use buffer stops;
- everything is clamped to the route ends.

At Tatanagar (default route), the rake stands on Track 8 at s 66–350 and the shed is at s 805. At Katihar, the stabling line is Track 8, the board is at +296 m and the shed at +366 m.

### Models

The single-road **loco shed** has a gabled roof and brick piers, a maroon "लोको शेड · LOCO SHED · CODE" sign at both ends, pit lights and a LOCO STOP board. Where there is room, a fuel tank, sand tower and office stand beside it.

Overhead gantry signs mark:
- COACHING YARD (blue)
- STABLE RAKE HERE (yellow)
- STABLING LINE n (green)

All signs are two-faced so they read correctly from both directions.

### Touch-first design

The **duty card** takes the stop-assist card's spot on phones. It shows:
- the step;
- one plain sentence;
- a live distance;
- a big **contextual action button** (Change ends / Uncouple loco / Menu).

**⏭ Skip** is available on every yard step. It fades, puts the train in place and pays nothing for that step.

### Rewards and checkpoints

- **Rewards:** 40/40/60/80 🪙 for the yard steps, plus 150 🪙 and 40 per unskipped step on completion. A clean duty earns +310 🪙 +90 XP.
- **Checkpoints:** none are taken during yard work. Run checkpoints carry `mode.session = 'duty'` (already allowed by the save schema), so a resumed run continues as a duty and the terminus part is rebuilt.

### Guards in the main loop

- The stop and boarding logic is held while in the yard, and boarding at the origin waits until the loco leads.
- There is no "missed station" penalty for yard moves.
- The AI never picks the reserved stabling line.
- The duty rake comes out of the yard **empty** (`startMul 0`).

## 2. Stations

`data/station-identity.json` (bundled into `core/u3/data.js` as `stationIdentity`) holds:
- **codes for all 139 stations**: 123 real IR codes plus 16 derived codes for small halts;
- 8 architectural styles by region;
- landmarks for 24 stations.

`tools/u6/station_glue.js` → `u6DressStation()` replaces:
- the old flat canopy;
- the cream box building;
- the small name boards;
- the plain FOB;
- the flag, plinth, water tank, island canopies, clock tower and shops.

Kept as before: platforms, edges, track-number boards, lights, amenities, signals and crowds.

What it builds:
- **Yellow IR name boards** (1024×320 canvas: हिन्दी / ENGLISH / state / CODE) along every platform, big end boards for the driver, and hanging boards under the PF-1 canopy.
- A **building sized by class**: T 76×15 m (2 storeys), J 46×11 m, S 24×8.5 m.
- Per-style crowns: domes and chhatris, a clock tower, a modern glass fin, Mithila-painted gates. There is also a facade name sign and a forecourt with autos and cars.
- A sloped PF-1 canopy, gabled island shelters and a covered FOB.
- **Landmarks:** Golghar, Mahabodhi, stupas, mandirs, hill temples, gurdwara, dargah, tomb, fort gates, ruins, headframes, cooling towers and refineries.

**Performance:** props share cached materials so `mergeStaticWorld` folds them into its cells. The scenery-free band behind PF-1 grows with the building (`U6_BANDS`), so trees and houses do not grow through it.

The station code replaces the state code in:
- the HUD next-station line;
- the Free Drive banner;
- the slow-down warning.

## 3. Build and tests

- **Build:** `bash tools/u6/rebuild.sh`, which runs the U5 rebuild, then `p6_10_stations.py`, then `p6_20_duty.py`, then `node --check`. `core/legacy/game.js` stays generated.
- **Regression:** `bash tools/u6/regress.sh all`, with logs in `docs/u6/results/`.
- **Results:** **376 checks pass, 0 fail, across 21 suites** (`docs/u6/results/summary.txt`). Highlights:
  - `duty-browser` 22/22 and `stations-look` 7/7;
  - `coupling-browser` 37/37 and `mobile-hud` 16/16;
  - `save-validation` 27/27 (the data.js mirror still matches) and `save-browser` 9/9;
  - `u1-drive` 55/55 and `boot` 12/12.
  - `tests/boot.test.js` now expects **10** mode cards (Full Duty is the first card).
  - `duty-browser` 22/22: a full duty played in-game at 785×393 touch, plus the skip path, checkpoints and the modes list.
  - `stations-look`: identity, codes, classes, landmarks, HUD code; screenshots in `docs/u6/shots/`.
  - All U5/U3/U1 suites re-run.

### Bugs found while building

1. Calling `u7Kill()` from the boot-time `resetRunState` touched `let modeSession` before its declaration (TDZ). It is now guarded.
2. `u7Eligible()` returned a yard object. Playwright tried to serialise the whole THREE graph and ran the sandbox out of memory. It now returns a boolean.
3. The platform skip computed the stop target before changing ends; the extents flip on turnaround. It is now computed afterwards.

## 4. 4.8.1: platforms follow curved track

- **Report:** the user's phone screenshots show the loco driving *through* the platform at Tatanagar, "specially in curved tracks".
- **Root cause:** `buildStations` places one `THREE.Group` per station at the curve point, rotated to the tangent there. Platforms (`BoxGeometry(w, 1.05, len)`) and everything else are straight in that frame, while rails/ballast/OHE are swept along `routeCurve` with `getPointRight`. A straight 340 m platform on an R 375 m curve drifts metres off its track.
- **Measured before (`--nocurve`):** 33/33 stations clip.
  - Drift at the platform ends: Barkakana 16.64 m, Muri 13.5 m, Patna 10.89 m, Muzaffarpur 6.02 m, Hajipur 5.86 m.
  - The track centre lay under a platform at 24 stations, for example Patna at 76 sample points and Muri at 70.
- **Fix:** `tools/u6/curve_glue.js` and `p6_30_curve.py`. `cvBendStation(g, s, id)` runs just before the group joins the scene.
  - It maps group-local (x, y, z) to arclength s0 − z and lateral offset x on the curve.
  - Children longer than 6 m along z are baked (matrix applied, sliced on a fixed z grid, bent per vertex, normals turned).
  - Shorter children are moved and yawed rigidly.
  - The slice length is √(8·0.03/κ), clamped to 3–40 m.
  - Long groups are flattened into the station group.
- **Measured after:** 5,971 samples at 33 stations. Faces are 1.59–1.61 m from the track centre and no track centre lies under a platform.
- **Cost:** about 124k triangles in total.
- **Regression (4.8.1):** 382 checks pass, 0 fail, across 22 suites (`docs/u6/results/summary.txt`; the 4.8.0 run is kept as `summary-4.8.0.txt`).
- **Bugs met on the way:**
  1. A first longest-edge bisection built per-vertex JS arrays. It crashed the page (out of memory) and made 17.5k triangles per box.
  2. Grid slicing with a typed-array pool replaced it: 1,820 triangles per box at 3 m slices, and fewer with the curvature-based slice length.

## 5. 4.9.0: mobile performance, clean HUD, AI LOD fix

Build: `tools/u6/p6_40_mobile.py` + `tools/u6/mobile_glue.js` (game.js stays generated), `css/hud-lite.css`; test `tests/u7/mobile-lite.js` (batch `lite`).

| Item | 4.8.1 | 4.9.0 (touch) |
|---|---|---|
| Ultra pixel ratio on a 2.75× phone | 2.5 | 1.3 cap (1.17 on ≤2 GB) |
| Ultra pixels at 785×393 CSS | 1,926,684 | 421,362 (22 %) |
| Ultra shadow map / filter | 4096 / PCF soft | 2048 (1024 on ≤2 GB) / PCF, 30 Hz |
| Ultra Low pixel ratio | 0.55, no AA | 0.72–0.8 |
| 90 Hz screen, 60 target | 45 fps (gate) | 60 fps (vsync-locked) |
| Auto target on touch | ≤ 60 | ≤ 90 (display rate) |
| Perf toasts | yes | none |
| AI far rake draw calls | legacy boxes, different look | baked near model: 32–61 per rake vs 100–156 near, same textures and size |

Regression: **390 pass / 0 fail across 23 suites** (382 from 4.8.1 + mobile-lite 8), `docs/u6/results/summary.txt`.
Touch-layout suites that check the full HUD geometry (mobile-hud, coupling-browser, duty-browser) now open with `&lite=0`; the clean HUD is covered by mobile-lite.
Screens: `docs/u6/shots/lite/hud-before-after.jpg`.
Not measurable here: real FPS on the Adreno 509 (sandbox uses software GL).
