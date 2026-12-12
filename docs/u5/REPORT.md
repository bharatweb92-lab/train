# Update 05 (4.7.0): coupling, uncoupling and shunting

Scope (as chosen): the **full shunting package**, **realistic but forgiving**, controlled from a **desk button + Walk mode**,
built first for **Android phones in landscape** (APK WebView, about 785×393 CSS px).

## What the player gets

| Feature | How it works in game |
|---|---|
| 🔗 SHUNT desk button | Beside the speedometer (60×44 px on phones). At a stand it reads SHUNT. Approaching a rake it shows the distance and your speed, coloured green ≤ 5 km/h, amber ≤ 10 and red faster. Stopped within 8 m it reads COUPLE. It pulses when a job is offered. Key: `'`. |
| Shunting panel | A strip of your train (◀ FRONT on the left), with a tappable gap between every pair of vehicles. Actions: **Uncouple here**, **Uncouple loco**, **Ease up & couple**, **Run round**. Also brake mode (Auto / Manual), BP and hand-brake chips, the rakes within 2 km (with per-rake hand brake), shunting jobs, career stats and a "How shunting works" guide. Every disabled action says why. |
| Automatic coupling | On buffer contact with real closing motion. ≤ 5 km/h is smooth (+10). ≤ 10 is firm (−10). ≤ 20 is hard (−40, jolt, comfort and satisfaction penalty). Faster is a collision (−120 and emergency brake), but it **still couples: never a derailment or game over**. Momentum is conserved (the train slows by the mass ratio). A Kavach-style guard brakes to shunting speed when closing on a standing rake above 25 km/h. |
| Uncoupling | At any gap, at a stand, off the points. Not while passengers are moving: it waits for "Boarding complete". The cut part stays exactly where it stood, with its hand brakes on and the track occupied. |
| Brakes | **Auto** (default): BP coupled and hand brakes handled; a 5 s brake test holds traction after every coupling. **Manual**: connect the pipe and release hand brakes yourself. An unconnected pipe means only the braked mass brakes (min 30 %); hand brakes left on drag the train. |
| Spare coaches | The stabled rakes (tracks 9 / 10 at the terminals, track n at other big yards) are real, couplable vehicles. They are swapped from merged scenery to full vehicles as they join. Route into their track with a **yellow calling-on aspect**. |
| Run round | Light engine next to its rake, with a free parallel track: a short fade, the loco runs along the other track and ends beyond the far end with REV set. Ease back to couple. The clock advances realistically. |
| Walk mode | The nearest coupler gets a yellow ring. The bottom-centre prompt says "Coupler 12 m: walk to the yellow ring", then within 3.4 m offers **Uncouple here**, **Couple to rake** or **Hand brake ON/OFF** for that coupler. |
| Jobs | **Slip N coaches here**, **collect N spares from track X**, and **run round** (only when facing the dead end of a terminus). Each pays coins and XP once. A job fails gracefully if you depart early. |
| Passengers | Seats and riders travel with their coaches and come back exactly when re-coupled. Spare coaches add empty seats. |
| Save / resume | The ⏯ journey checkpoint carries a `shunt` section: the player formation (vehicle tokens and centres), every detached rake (positions, side, hand brakes, passengers / cargo), the stabled rakes already used, the brake mode and job state. It is validated as a whole (`Coupling.validateState`); an invalid section rejects the checkpoint. |

### Fixed along the way
- **Reverser after Reverse / Turnaround.** Speed is relative to the cab (`sPos += trainDir·speed·dt`), but Turnaround,
  `resetRunState` (missions towards a lower station index), the endless autopilot at a terminus and the checkpoint fallback all set
  `reverserDir = trainDir`. A train facing −1 was therefore put in REV and the throttle drove it backwards. A fresh cab end is now always FWD
  (`tools/u5/p5_20_reverser.py`).
- Calling-on, junction crossing, signal distance and yard exit are measured from the **leading vehicle**, so propelling
  (cars ahead of the loco, e.g. after Reverse) runs over the points correctly.
- **Which trains can be shunted.** The traction flag now comes from the rolling-stock catalog (`unit` / `loco` / `rearLoco`),
  not from consist field `[3]`, which is only the electric-roof render flag. That field had made the **WDM-3A diesel** and **WP steam**
  count as fixed trainsets (so they could not be shunted) and labelled the **MEMU** motor car "LOCO". Now: every loco-hauled train can be
  shunted; Amrit Bharat shows a loco at both ends; Vande Bharat and MEMU are fixed formation (`cplTagTraction`, test part F).
- The "🛠 Save repaired: aiDensity unknown field removed" toast in earlier test screenshots came from the shared test harness
  seeding a setting the game does not have (`tests/u3/_harness.js`). The game never writes it, so players never saw it. The seed was removed.
- `trainExt()` uses the real extremes of the live consist rather than assuming the last vehicle is at the rear.

## Implementation

| File | Role |
|---|---|
| `gameplay/Coupling.js` | Pure UMD rules (node and browser): grades, cut geometry (`physOrder`, `gaps`, `splitAt`, `locoCut`, `extent`), mass / power / brake / hand-brake models, run-round track choice, jobs (`offerJobs`, `evalJob`), checkpoint validation, escaped panel HTML. |
| `gameplay/PassengerManager.js` | `wagonCaps`, `detachVehicles(viList, remap)` (refused mid-exchange), `attachVehicles(list, cargoT)`, `reshape(o)`. |
| `tools/u5/coupling_glue.js` | In-game glue inserted into `core/legacy/game.js`: live consist, rakes, contact, run-round, brake test, Walk prompts and marker, desk button and panel, jobs, checkpoint. |
| `tools/u5/p5_10_coupling.py` | Hooks: `cplConsist` in `buildPlayerTrain`, physics multipliers (power / brake / drag / traction hold), contact after every position update, jolt camera shake, calling-on, lead-vehicle measurements, stabled rakes record their cars, checkpoint save / restore, `__dbg.cpl` test hooks. |
| `tools/u5/p5_20_reverser.py` | Reverser fix (see above). |
| `tools/u5/rebuild.sh` | `tools/u3/rebuild.sh`, then `p5_*.py`, then `node --check`. `game.js` stays generated. |
| `css/coupling.css` | Button, panel, Walk prompt and fade. Phone landscape: panel on the left / centre, clear of the brake and throttle levers so you can drive with it open; track picker / mission / stop cards hidden while it is open. |
| `data/save-schema.json` | Checkpoint field `shunt` (any / null, validated by `Coupling.validateState` at restore). |
| `index.html`, `service-worker.js` | `gameplay/Coupling.js` and `css/coupling.css` are loaded and precached (cache `br3d-v59`). |

## Tests

| Suite | Result |
|---|---|
| `tests/u5/coupling-unit.js` (node) | 20 / 20: grades, cut geometry incl. propelling, physics helpers, run-round track, jobs, checkpoint validation and tamper cases, HTML escaping, passenger split / merge / mid-exchange refusal. |
| `tests/u5/coupling-browser.js A` | 785×393 layout (button and panel overlap nothing; levers stay usable), boarding lock, uncouple, **no phantom re-couple**, smooth coupling (original order, passengers exact), brake test, hard hit (jolt, penalty, no game over), checkpoint with a split train, resume, re-couple. |
| `tests/u5/coupling-browser.js B` | Light engine, run-round (fade, parallel track, REV, clock), couple at the other end, ease-up from a few metres, run-round job when facing the dead end. |
| `tests/u5/coupling-browser.js C` | Stabled spares: pull out, Reverse, calling-on into track 10, couple (spare tokens, stabled marked used), keep 3 / leave 6, checkpoint, track ownership passes to the rake once you leave the yard. |
| `tests/u5/coupling-browser.js F` | Traction per train type: WDM-3A, WP steam and WAP-4 have one LOCO leading; Amrit Bharat has a LOCO at both ends; Vande Bharat and MEMU are fixed formation (no SHUNT button, panel explains, no car labelled LOCO). |
| `tests/u5/coupling-browser.js D` | Jobs at the origin, Walk-mode coupler prompt (far, then in reach), uncouple by tapping it, depart: slip job paid. |

**Totals: unit 20 / 20, in-game 37 / 37 (parts A–F, 0 page errors).** Results are in `docs/u5/results/`; screenshots (785×393) are in `docs/u5/shots/`.
Note: the sandbox has about 2 GB of RAM, so browser suites must run one at a time.

### Layout outside phone landscape
`coupling-browser.js E`: on desktop (1280×720) the panel opens centred and clear of the levers. On a portrait phone (412×915) it
is a bottom sheet. In both, the SHUNT button stays on screen and clear of the levers. Shots: `docs/u5/shots/1280x720-panel.jpg`, `412x915-panel.jpg`.

## Regression (4.7.0, run one at a time via `tools/u5/regress.sh`)

| Suite | Result |
|---|---|
| save-validation · save-compat · data-validate | 27 / 0 · 12 / 0 · 37 / 0 |
| passengers-unit · cab-events-unit | 13 / 0 · 11 / 0 |
| mobile-hud (U4) | 16 / 0 |
| boot · save-browser (re-run after the harness change) · offline | 12 / 0 · 9 / 0 · 4 / 0 |
| u1-journey · passengers-browser · cab-events-browser | 8 / 0 · 17 / 0 · 17 / 0 |
| u1-drive (incl. reverser) · u1-camera · u1-settings · u1-timetable | 55 / 0 · 4 / 0 · 12 / 0 · 16 / 0 |
| u2-freecam | all pass |

The known U3 limitation C3e (urgent-frame p95 14.3–15.4 ms against a 14 ms limit) is unchanged; coupling adds no per-frame streaming work.
