# 4.6.1 — Mobile landscape HUD + usable Walk mode

Target: Android phones in landscape (APK WebView). Reference screenshots were 2160×1080, which is
≈ 785×393 CSS px; the layout is tuned for 640×360 … 915×412 and verified on portrait and desktop.

## Problems found (audit at 785×393, `docs/u4/shots/before/`)
| # | Problem | Cause |
|---|---------|-------|
| 1 | Empty glass pill at the top-left corner | `#paxPanel` was created with class `hidden` but no `display:none`, and nothing styles `.hidden` generically |
| 2 | Minimap covered the stop-assist card (92×56 px overlap); stop card also touched the speedo | Minimap was placed in the left column at a fixed offset |
| 3 | Walk/Fly toolbar overlapped the top bar and alert strip; 28 px buttons; target label cut to "You …" | `#fcBar` centred at top+50 regardless of the HUD |
| 4 | Walk mode: levers, signal, EMG, speedo, mission, stop card, track picker all stayed on screen; joystick squeezed in at bottom-centre | Free camera had no way to tell the HUD it was active |
| 5 | Clock card wrapped onto 3 lines ("DEPARTED Tatanagar / Jn") | Card too narrow for the status line |
| 6 | HUD covered 41–57 % of the screen | — |

## Layout (`css/mobile-hud.css`, landscape ≤ 540 px tall)
```
┌ next station · distance · ★ · passengers · km ──┐ ┌ clock ┐ ┌tools┐┌pause┐   ← one 44 px row
│ alerts: route · PSR · line                                 ┌ minimap ┐
│ destination (1 line)                                       └─────────┘
│ stop assist (2 lines)
│                      3D view · toasts · assistant
│ speed                                  [track picker]   BRAKE THROTTLE SIGNAL
└ HORN  VIEW  WALK                                                        EMG
```
Walk / Fly (`body.fcMove`): toolbar in the top row, everything driving-related hidden, floating joystick
(lower-left 44 % × 77 %, re-centres under the thumb), right side = look, ▲ ▼ + BOARD bottom-right.
Body classes `fcOn / fcMove / fcWalk / fcFly / fcOrbit / fcTouch` are set by `core/u2/free-camera.js refreshUi()`.
The joystick zone only exists on touch devices, so mouse drag-to-look is unchanged.

## Files
- `css/mobile-hud.css` (new, linked after `mobile-ui.css` in `index.html`, precached in `service-worker.js`)
- `core/u2/free-camera.js`: `#fcZone` floating joystick, body classes, clearer touch hints
- `gameplay/PassengerVisuals.js`: `#paxPanel` starts `display:none`
- Version 4.6.1 / SW `br3d-v58` (`package.json`, `core/Engine.js`, `service-worker.js`, `core/boot.js`).
  The save format is unchanged (saves still carry `app: '4.6.0'`, schema v4).

## Results (`docs/u4/results/`)
| Suite | Result |
|-------|--------|
| u4 mobile-hud (new) | 16 / 16 |
| ui-shots overlap audit — 640×360, 720×360, 785×393, 844×390, 915×412, 390×844, 412×915 | 0 overlaps, 0 off-screen in every state (menu, station, running, approach, cab, walk, fly, tools) |
| boot | 12 / 12 (and again after the version bump) |
| u2-freecam | 20 / 20 |
| u1-camera / u1-settings / u1-timetable / u1-drive | 4 / 12 / 16 / 55 |
| offline | 4 / 4 |

HUD coverage at 785×393: station 41 → 38 %, walk 49 → 19.5 %.
Desktop / tablet (1280×720) keeps its layout. Two small existing problems there were also fixed: the minimap
now clears the clock card (10 px margin), and the alert strip is hidden in Walk/Fly so the camera bar no longer covers it.
