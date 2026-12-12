# UPDATE-02 Phase D — I11 custom train builder

## What the player gets
Train Shed → **🛠️ Build your own train** card (dashed yellow, first in the grid) → full-screen **Train Builder**:

| Control | Behaviour |
|---|---|
| Name | 1–28 characters; markup / control characters stripped (`cleanName`) and always rendered through `textContent` / escaped |
| Start from | copies any of the 15 predefined trains (`rolling-stock.json → predefined`) as an editable starting point |
| Type | Passenger / Freight — filters the "Add vehicles" list (coaches vs wagons) |
| Locomotive + livery | 7 locos (WAP-4, WAP-7, WAP-5, WAG-9, WDP-4, WDM-3A, steam), only liveries the model supports |
| Second loco at the rear | push-pull / banker look; counted in length and mass |
| Add vehicles | type + livery + count (1–45) |
| Livery for all | applies a livery to every vehicle that supports it (reports how many) |
| List | per-row livery select, ↑ ↓ reorder, ⧉ duplicate, ✕ remove; tapping a row shows that vehicle in the preview |
| Composition strip | 2-D, to scale, whole train, tap to select |
| 3D preview | the real procedural model (same `STOCK.build` templates as in game), drag to orbit, wheel zoom, auto-spin until touched |
| Stats | vehicles · length · top speed · mass · acceleration (derived, same formulas the game will use) + platform fit against the shortest platform of each station class (major 320, city 300, rural 240, halt 190 m) |
| Messages | ⛔ errors block saving; ⚠️ warnings allow it |
| Save / Save & drive / Delete | Save keeps you in the builder (now "Edit train"); Save & drive selects it and returns to the Train Shed |

Custom cards in the Train Shed carry **✏️ Edit** and **🗑 Delete**.

## Validation (core/u2/stock-validate.js → validateConsist, limits in rolling-stock.json)
Errors: no / unknown loco, < 1 car, unknown vehicle id, livery not offered for that model, **coaches and wagons mixed**, > 24 coaches, > 45 wagons, > 760 m.
Warnings: passenger loco on freight / freight loco on passengers, ICF+LHB mixed, longer than a major platform (340 m), > 26 rendered vehicles (low-end cost).

## Physics (TRAINS entry built by specFor — same scale as the hand-tuned predefined trains)
`accel = clamp(0.47 + 0.357·kW/t, 1.0, 2.6)`; top speed = min(loco, slowest vehicle: ICF 120, LHB 140, loaded wagon 62, empty 75 km/h); masses loco BoBo 80 t / CoCo 120 t, LHB 47, ICF 52, wagon 22 + load.
Checked against predefined consists rebuilt through the builder: WAP-4 + 16 ICF → 120 km/h, 1.90; Rajdhani → 140, 2.42; WAG-9 + 20 BOXN → 62 km/h, 1.40; WDM-3A → 120, 1.75.
Engine sound follows the custom loco's traction (`tractionType()` reads `TRAINS[id].traction`).

## Storage & robustness
* `save.customTrains` (max 12, v:1 objects `{id,name,loco,cars[],rearLoco?}`), persisted with the normal save; export/import carries it; `SaveManager.validateImport` refuses non-arrays / > 24 entries.
* At every boot `BR3D_BUILDER.sanitize` repairs the list against the current catalogue: unknown vehicles dropped, bad liveries reset to default, ids/names cleaned, duplicates re-id'd, invalid trains removed (reported in the console and in `__dbg.customTrains().problems`). A selected custom train that no longer exists falls back to WAP-4.
* Registered as `TRAINS['c_<id>']`; the vehicles come from the procedural stock plan; the legacy texture consist is kept only as the per-vehicle fallback path.

## Performance
* The builder's preview has its own small WebGL renderer (low-power, pixel ratio ≤ 1.5, ~140 shared-geometry meshes for the track), created on open and **disposed + context released on close** (B12). Stock templates are shared with the game and never disposed by the builder.
* While the builder is open, the main 3D world frame is skipped (the screen is opaque). Under SwiftShader this changed the UI test from 392 s to 1 s for the same 20 clicks — on phones it means the builder doesn't run two 3D scenes at once. The guard re-checks visibility every frame, so any route that hides the screen resumes the world and frees the preview.

## Tests — tests/u2/builder.js (17 checks, ALL PASS, ~155 s, SwiftShader — not a device test)
B1 entry card · B2 opens valid + preview · B3 freight train built with real controls · B4 reorder + preview follows selection · B5 coach/wagon mix refused, Save disabled · B6 limits · B7 Save & drive → registered, built, 0 fallbacks · B8 derived physics · B9 survives reload · B10 drives (0→46 km/h in 40 s, brakes to a stand, HUD name) · B11 edit without duplicate · B12 preview disposed · B13 delete → falls back to WAP-4 · B14 hostile/corrupt save repaired, names escaped, 0 page errors · B15/B16 no overflow at 390×844 / 844×390, buttons ≥ 32 px · B0 0 page errors.
Screenshots: `docs/u2/builder/{desktop,mobile,landscape}.png`.

## Limitations (honest)
* Custom trains are for **Free Drive / route driving**; they are not added to the AI traffic pool or to missions/scenarios (missions keep their designed trains).
* Coupling is cosmetic: no slack, no per-vehicle brake model; mass enters only through the derived acceleration/top speed.
* No drag-and-drop reordering (↑/↓ buttons, which also work on touch and keyboard).
* The preview shows one vehicle at a time (the strip shows the whole train); interiors for custom trains are covered by Phase E (per family).

## Test changes (justified)
`tests/u2/builder.js` is new in this update; runs 1–2 failed and were fixed as below before runs 3–4 passed. No U1 test was edited for Phase D.
* **`#btnTrains` is clicked via `page.evaluate(() => el.click())`.** The test boots with a `#from=…&to=…` route hash, which hides `#scrMain` (display:none), so Playwright's actionability wait on `p.click('#btnTrains')` times out. `el.click()` runs the same handler a player triggers from the visible main screen. The test only *reaches* the shed this way; every builder control after that is clicked normally.
* **B6 restores the train through `__dbg.setTrain`.** B6 deliberately builds invalid consists (65 wagons, 1048 m). Before the change, B7 started from that rejected draft. Restoring the selected train after B6 keeps each check independent; B6 still asserts the exact refusal messages ("Too many wagons (65 > 45)", "Train too long (1048 m > 760 m)").
* **B4 counts strip rows from the loco row.** Row 0 of the consist strip is the locomotive, so car *k* is row *k+1*. The first version used *k* and moved the wrong vehicle. This was a wrong test index, not changed behaviour.
* **Scenario name (product fix, not a test change).** The run exposed that the scenario/HUD name lookup did not know `c_<id>` trains. `p_22_builder.py` now resolves custom names from `TRAINS[id].name`. The test assertion itself was not changed.
