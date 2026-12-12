# v4.4 interiors / cabs — before state (Playwright + SwiftShader captures on the frozen v4.4 copy)

Source: `attachCoachInterior()` / `attachCabShell()` / `updateInteriors()` in v4.4 game.js.
Plans: `tests/u2/plans/before-int-<train>.json` (cam 8 Interior, cam 7 Window, cam 1 Cab at s = 3000).

Observed defects (input for I09):
1. ONE generic interior for every train (box seats, curtains, two fan discs) — no ICF / LHB / general / chair-car variants.
2. Interior is built eagerly for every rake (not lazy) on coach index 2 — on WAG-9 freight it sits inside a BOXN
   wagon and is shown in Interior view (`wag9-interior.jpg`). I09 requires no interior for freight.
3. Inner shell is a BackSide box: walls opaque, no window openings → no scenery visible from inside; the
   ceiling renders olive (lit from the wrong side) and one wall shows ground through it (`wap4-interior.jpg`).
4. Window view (cam 7) is an exterior camera along the side of the train, not a seated window view.
5. Cab: one shell for all locos — plain boxes, no live data (speed, target, signal, brake, throttle);
   three grey octagonal discs at the top of the windscreen are the loco's own front lamps seen from inside
   (the "3 white circles" noted in I07 smoke testing).
6. No passengers, no interior audio, no driver/assistant/aisle/walk views.

Rajdhani and Vande captures: first attempt crashed (browser OOM while a background suite ran in parallel on the
2 GB sandbox) — re-captured separately.
