# Phase H — Free camera (UPDATE-02)

## 1. Before (v4.4)
View 12 "Free" was meant to be an orbit around the player's loco with drag-to-rotate and wheel/pinch zoom.
In practice **it could not be moved at all**: its pointer, wheel and touch listeners were attached to
`document.getElementById('canvas')`, but the game canvas is `#gameCanvas` (`tools/u2/game.v44.base.js`,
line ~10681). `if (cvs)` was false, so no listener was ever registered. The view was a fixed shot
(th 2.3, ph 0.34, r 40 m), 22 m above the loco. There was no way to look at another train, explore the
line, or visit a station other than the one you were driving to.

## 2. What changed
**Module:** `core/u2/free-camera.js` (camera, input, UI). **Engine hooks:** `tools/u2/p_29_free_camera.py`.

View 12 now has two sub-modes, switched from a toolbar that appears only in this view:

| | 🎯 Orbit (default) | ✈️ Fly |
|---|---|---|
| What | Circle any train: yours or any of the 8 AI services (◀ ▶) | A detached drone camera; go anywhere along the line |
| Mouse / keys | Drag = rotate, wheel = zoom 8–400 m. **Driving keys keep working** | W A S D / arrows = move, R / F (PgUp / PgDn) = height, Shift = ×3, + / − = speed level, drag = look, wheel = forward / back |
| Touch | Drag = rotate, pinch = zoom | Joystick (bottom centre) = move, ▲ ▼ = height, drag = look, pinch = forward / back |
| Extras | Glides smoothly when the target changes | 📍 Fly to any station on the route; four speed levels (18 / 54 / 144 / 396 km/h) |

- **Toolbar:** 🎯 / ✈️ · ◀ target ▶ · 📍 Fly to… · speed · ⌂ back to your train · ✕ leave (E also leaves, as before).
- **Hints:** a control hint fades after 7 s, with a touch version on coarse-pointer devices.
- **Persistence:** speed level, invert-Y and sensitivity are saved in `localStorage.br3dFreeCam`, separate from the save file, so save compatibility is unaffected.
- **Hidden UI:** the toolbar is hidden in menus and in photo mode (U); fly controls keep working in photo mode.
- **Safety rails:**
  - The camera never goes below the ground + 1.5 m, using the same `hillHeightAt` as the world (terrain, relief, river channels).
  - At most 1200 m above the ground and at most 3 km from the line, where the world ends in unbuilt coarse ground.
  - If your train is teleported (reset / R, new route), the camera comes back to it.
- **Streaming follows the camera:**
  - When the camera, or an orbited AI train, is more than 1.2 km from your train, the world streams the camera's segment ±1 as extra chunks.
  - The AI visual layer (visibility budget and LOD0) re-centres on the camera.
  - When you return (⌂, ✕, Orbit on your train), the extra chunks are released.
- **Relief clamp:** the v4.4 relief / tunnel-bore clamp still applies while the camera orbits your own train, so you can still watch it inside a tunnel. For other targets and in Fly mode, the module's own ground clamp is used.

## 3. Results — `tests/u2/freecam.js` (`npm run test:u2:freecam`), ALL PASS (`regress/freecam.txt`, `docs/u2/freecam.json`)

| Check | Measured |
|---|---|
| H1 View 12 via E; toolbar; Orbit around your train | 43.8 m from the loco, 22.7 m above ground (same framing as v4.4) |
| H2 Orbit input (dead in v4.4) | Drag 120 px → +0.66 rad; wheel → r 40 → 65.6 m; W still reaches the driving keys |
| H3 Orbit an AI train | 12176 Superfast followed over 1.57 km at a constant 70.4 m distance; shown at LOD0 while 32 km from your train |
| H4 Fly movement | W 2 s at 15 m/s → 30.0 m; Shift → 90.0 m; R → 17.9 m climb; W/S/R/F never reached the driving keys |
| H5 Fly look | Drag right → yaw −0.55 rad; drag up → pitch +0.33 rad |
| H6 Touch | Joystick → 18.9 m forward; ▲ → 8.8 m climb |
| H7 Safety | Held F (fast) for 5 s → stops at 1.50 m above ground; +5 km → capped at 1200 m; 12.7 km off the line → pulled back to 3000 m |
| H8 Fly to Katihar Jn (213 km away) | The camera segment's chunk (katihar~naugachia) was built; ⌂ released it (5 → 7 → 5 chunks) |
| H9 ✕ | Chase view, toolbar hidden, W drives again |
| H10 Teleport / photo mode | Camera back to the train (41 m); toolbar opacity 0 in photo mode |
| H12 Layout | Nothing clipped at 844×390 or 1280×720; 0 page errors |

- **Screenshots:** `docs/u2/freecam/` contains orbit-844x390, orbit-ai-844x390, fly-station-844x390 (Katihar Jn), fly-high-844x390 and fly-1280x720.
- **Frame cost:** headless SwiftShader renders about 1 fps in either view (chase 1126 ms, fly at 163 m 1045 ms per frame). That shows no added cost, but it is software GL, so it is relative only and not a device benchmark.
- **U1 camera test** (vibration in all 12 views, including the new view 12): ALL PASS. View 12 worst 0.65 mm RMS (limit 3 mm); the switch-through distance for view 12 is 44 m.

## 4. Test changes
None to existing tests. New: `tests/u2/freecam.js` and the npm script `test:u2:freecam`.

## 5. Limitations (honest)
- **Keys while flying:** W A S D R F and the arrows steer the camera, so the keyboard can't drive in Fly mode. The on-screen levers and the other keys still work; Orbit mode keeps every driving key.
- **No collision with objects:** the camera passes through trains, buildings, trees and bridges. It is only clamped to the ground. In Fly mode you can't enter tunnel bores, because the ground clamp includes the mountain.
- **Simplified world near the camera:** away from your train, only world chunks and AI meshes stream around the camera. Platform crowds, road traffic and station sounds stay tied to your train, so far stations look empty of people.
- **Beyond 3 km:** the world beyond 3 km of the line is coarse ground only, so the camera is not allowed there.
- **Orbit target:** for AI trains, Orbit circles the lead vehicle, not the middle of the rake.
- **Not measured:** real-device frame times (only SwiftShader relative numbers).

## 6. Walk mode (added after Phase H, at the user's request)
The loco pilot steps out of the cab and walks around as a person.

**How to get in and out**
- Tap the **🚶 WALK** touch button (left cluster, visible in every view) or pick Free view → **🚶 Walk**.
- The pilot lands on the platform side (the higher ground), 4.2 m to the side of the track and 12 m ahead of the loco, facing it.
  If the platform ends there, the pilot lands level with the cab instead.
- **🚆 BOARD** (the same button) returns to the view you came from.

**Controls**
- Joystick or WASD / arrows to walk. Drag to look; looking is finer when zoomed in.
- Pinch or the wheel zooms by changing the field of view (18–80°).
- **▲ ▼** or R / F raise or lower the view, 0–30 m above the eyes.
- **+ −** change the pace: walk, jog, run, sprint (5, 11, 22, 43 km/h). Shift doubles the speed.
- ⌂ steps out again beside your train.

**Physics**
- Eye height 1.65 m.
- The ground is the highest of: the terrain, the analytic track bed, and a raycast against nearby static meshes (platforms, bridges, buildings).
- Steps up to 1.05 m are climbed; anything taller blocks. You fall off edges with gravity.

**Tests:** `tests/u2/freecam.js` W1–W5, ALL PASS.
- W5 was added after a user report that drag-to-look did nothing in Walk mode. `look()` assigned to a `const`, so every drag threw. The check drags with the mouse and with real touch events (CDP). It fails on the old code and passes on the fix. Screenshot: `freecam/walk-step-out-844x390.jpg`.
- W2 measures 4.0 m walked in 3 s at 1.4 m/s, and 0.40 ms per frame including the ground query.

**Limitations (honest)**
- Trains (all vehicles) are not solid, so you can walk through them.
- Instanced trees, crowds and small clutter are not solid.
- While walking, the keyboard does not drive. The on-screen levers still work.
- You cannot climb into coaches; BOARD puts you back in the cab view.
