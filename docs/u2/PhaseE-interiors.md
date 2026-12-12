# Phase E — I09 interiors & cab (UPDATE-02)

**Before (v4.4):** one generic box interior hung on `vehicles[2]` for every train, freight included. The cab was a flat shell with no instruments. Evidence: `docs/u2/before/interiors/` (+ `NOTES.md`).
**After:** a passenger interior for each coach family and a cab for each traction family, both procedural and built lazily from the stock catalogue. The cab instruments show live data. Each inside camera has several views. Freight trains get no passenger interior. Evidence: `docs/u2/after-int/` (38 screenshots, 8 trains).

## Files
* `core/u2/interiors.js` — `BR3D_INTERIORS.createInteriors({THREE, mergeGeos, data})` → `{layoutFor, coach, cab, cabGeom, stats, templateCount, LAYOUT}`. No game state; pure geometry and materials.
* `tools/u2/p_24_interiors.py` — the patch into the generated `core/legacy/game.js` (attach, lazy build, cameras, sub-views, `cabState`, `__dbg` hooks). The v4.4 interior and cab are kept as `legacyAttach*` fallbacks if a build throws.
* `index.html` / `css/main.css` — 👁 `#btnView` (desktop speedo) and `#tSeat` (touch). They are shown only when the current view has sub-views. `service-worker.js` precaches `interiors.js`.
* `core/u2/rolling-stock.js` — exterior parts that would block or show their back faces from the cab are tagged `cabHide`. These are the head/marker lamps, garland, Vande aero nose shell and steam cab shell; the cab interior supplies its own walls and glass.

## Layouts (from `data/rolling-stock.json`)
| Coach family | Stock ids | Layout |
|---|---|---|
| Sleeper | icf_sl, lhb_sl | open bays, 3-tier berths + side berths, ceiling fans, window bars |
| AC 3-tier / AC 2-tier | icf_ac3, lhb_ac3 / icf_ac2, lhb_ac2 | bays (3 / 2 tiers) + side berths, sealed glass, AC duct; berth curtains on LHB AC3 and both AC2 |
| AC First / heritage | lhb_ac1, heritage | corridor + closed coupés with sliding doors; heritage uses a wood-tone palette |
| Chair car | icf_cc, lhb_cc, lhb_dd | rows of chairs facing forward, sealed glass, AC duct |
| General | icf_gs / lhb_gs | facing benches, luggage racks, fans; ICF has window bars |
| MU | vande (mu_chair), memu (mu_general) | Vande: chair rows; MEMU: metro-style seating |
| None | slr, pantry, eog, all wagons | no interior (freight: cam 7/8 skipped) |

| Loco | Cab layout |
|---|---|
| WAP-4 | classic (twin windscreen, analogue dials) |
| WAP-7, WAG-9 | modern (desk + DMI) |
| WAP-5, Shatabdi | aero |
| WDP-4 | hoodwide · WDM-3A hood (long hood ahead) |
| WP steam | steam (backhead, regulator, spectacle glasses either side of the boiler) |
| Vande / MEMU | mu (one wide windscreen, A-pillar cowls) |

The coach interior is built in vehicle-local space with a floor at 1.15 m. Geometry is merged by material, and the window openings are real (the scenery is visible through them). Passengers are drawn as instanced body, head and hair from a seeded palette, at about 62 % occupancy. No passenger sits within 0.36 m (aisle) or 0.5 m (seat or window eye) of a camera eye, or of its mirrored position. Ceiling fans turn.

## Cameras & sub-views
* **Cab (1):** Driver seat / Assistant seat / Look back. The 3D cab DMI is a canvas texture redrawn at no more than 5 Hz, and only when a value changes. It shows speed, MPS, signal aspect and distance, throttle and brake bars, the next station and its distance, and EMERGENCY / VIGILANCE alerts. Analogue dials and levers move with the same values.
  **Fixed in this phase:** in Assisted mode the DMI read the raw throttle notch (0 %) while the HUD bar shows the assist lever. `cabState()` now uses the same value as the HUD and adds the Assisted/Cruise speed target (`TGT`).
* **Window (7):** left / right window, one seat inboard, mirrored.
* **Interior (8):** Aisle / Seat / Vestibule.
* Switching: **Shift+E** or 👁 (all A–Z keys were already bound). camera.near is 0.25 inside and restored outside.
* **Freight:** cam 8 keeps the v4.4 trackside view, and `cycleCamera` goes 6 → 9.

## Tests — `tests/u2/interiors.js` (new)
Run: `NODE_PATH=/tmp/pw/node_modules node tests/u2/interiors.js <base> <ids> docs/u2/after-int <json>`. Use at most 4 trains per run (2 GB sandbox).
Checks: I1 lazy build, one template, cached on re-entry · I2 family layout; freight has none and cycleCamera skips 7/8 · I3 passengers < seats · I4 cab layout, camera at the driver eye (< 0.35 m), near 0.25 inside and restored outside · I5 cab data equals the drive state at 18 / 72 km/h, throttle 75 % and brake 60 % · I6 driver and assistant on opposite sides; the five inside views are distinct · I7 render cost · I8 no page errors or warnings.

| Run | Trains | Result | Log |
|---|---|---|---|
| A | wap4, vande, steam, wag9 | **60/60 PASS** | `regress/interiors-a.txt`, `interiors.json` |
| B | rajdhani, shatabdi, emu (+wdm3a cut off) | all checks for those 3 trains PASS | `regress/interiors-b.txt` (stopped by my 1780 s wall-clock timeout during wdm3a, so no JSON was written) |
| C | wdm3a | **17/17 PASS** | `regress/interiors-c.txt`, `interiors-c.json` |

**Changes while writing the new test (both in the new test, not U1):** `setThr` / `setBrk` take fractions 0–1, not percent. The driver/assistant separation threshold was lowered from 0.8 to 0.6 m because the MU cab is narrower (Vande seats are 0.77 m apart). The I5 failure that came next was a **real bug** (the DMI throttle in Assisted mode), and it was fixed in the game, not in the test.

## Numbers
| Train | Coach | Layout | Pax/seats | Meshes / tris | Cab | Cab meshes |
|---|---|---|---|---|---|---|
| wap4 | icf_gs @2 | icf_general | 37/56 | 18 / 22,280 | classic | 19 |
| vande | vande @1 | mu_chair | 43/65 | 19 / 25,932 | mu | 19 |
| rajdhani | lhb_ac3 @2 | lhb_ac3 | 31/56 | — | modern | 19 |
| shatabdi | lhb_cc @2 | chair | 34/65 | — | aero | 19 |
| emu | memu @1 | mu_general | 24/40 | — | mu | 19 |
| wdm3a | icf_gs @2 | icf_general | 30/56 | 18 / 18,836 | hood | 19 |
| steam | heritage @1 | lhb_ac1 | 9/24 | 18 / 6,492 | steam | 11 |
| wag9 | — | none (freight) | — | 0 | modern | 19 |

**Render cost** (SwiftShader, ms per 3 rendered ticks, median of 5; relative only — SwiftShader is not a GPU):

| Train | Chase | Cab | Interior |
|---|---|---|---|
| wap4 | 14.2 | 13.3 | 21.2 |
| vande | 15.7 | 13.5 | 20.0 |
| steam | 14.1 | 12.7 | 24.5 |
| wag9 | 15.5 | 14.0 | — |
| rajdhani | 13.7 | 14.4 | 26.0 |
| shatabdi | 14.3 | 13.5 | 24.9 |
| emu | 15.3 | 13.2 | 31.5 |
| wdm3a | 12.5 | 13.1 | 21.3 |

The cab costs the same as chase. Interior views cost about 1.5–2× chase in SwiftShader. The world is still drawn through the windows, and the interior's own geometry is small (≤ 26 k triangles, 18–19 draw calls). Nothing is built until an inside view is used, so chase-only play pays nothing.

## Regression after Phase E
`npm test` ALL PASS (`regress/npm-after-int.txt`) · `test:u1:camera` ALL PASS (vib 0 worst 1.02 mm; all 12 views switch) · `test:u1:journey` ALL PASS · `test:u1:drive` ALL PASS (`regress/u1-*-after-int.txt`). No U1 test was changed.

## Limitations (honest)
* The interiors are procedural and low-poly: boxes, cylinders and simple instanced people, with no animation beyond fans, levers and dials. Passengers do not board or alight at stations.
* There is one interior coach per train: the first vehicle with a layout. The other coaches stay exterior-only (this is the main perf decision).
* The steam cab view is mostly the boiler backhead. That is realistic, but the forward view is limited to the spectacle glasses and the side.
* On WAP-5 / Shatabdi, 3 triangles of the aero nose are still visible from inside (node check `nosecheck`, after `cabHide`). Vande / MEMU / WAP-7 show 0.
* Custom builder trains use the same rules (family layout of the first eligible coach, loco cab layout). There is no dedicated test run with a custom train.
* All measurements come from SwiftShader in the sandbox, not from a phone or a GPU.
