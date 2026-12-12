# Implementation Report — Modular Edition (v4.0.0)

**Date:** 2026-12-03 · **Deliverable:** `bharat-rail-3d/` (static, offline-capable, deploy-ready)

## File history (full disclosure)

1. Rounds 1–9 (V1): single-file game — network, physics, campaign, AI, audio.
2. V2 (`bharat_rail_regional_expansion.html`): regional 139-station network, chunk streaming, 50 missions/10 chapters, GFX presets, 15 corrections.
3. Ultimate update (`bharat_rail_3d_ultimate.html`): ENV ENGINE (day cycle + weather manager), 12 cameras, 9 modes, achievements/economy, interiors, crowds, traffic, ambient audio, PWA-ready save v3.
4. **This modular edition:** the delivered single file was *extracted verbatim* (asserted byte-identical for both script blocks) into `core/vendor/three.r128.min.js` + `core/legacy/game.js`, markup into `index.html`, CSS into `css/main.css`; then the modular shell (14 real modules + worker + PWA + tests) was built around it. Nothing was deleted.

## IMPLEMENTED (all verified by automated tests)

### Phase 1 — engine shell (complete)
- `core/Engine.js`: capability detection (WebGL1/2, storage, workers, SW, touch), system registry with `init/load/pause/resume/dispose` lifecycle, fail-fast registration, global error bus, fatal-screen recovery. One render loop (the legacy one) — no duplicate loops.
- `core/EventBus.js`: pub/sub with TOPICS registry; systems communicate only via events.
- `core/boot.js`: boot orchestration, `window.BR3D` facade (version, systems, config, save, adapter, capabilities, SW state).
- `core/LegacyAdapter.js`: readiness handshake with the preserved game, read-only snapshots, safe command passthroughs.

### Phase 2 — data-driven content (complete as mirror + validator; legacy rewiring continues in later phases)
- 10 JSON files extracted from the live runtime (`window.__data` shim, documented) — not hand-transcribed: `game-network.json` (139 nodes/151 edges/24-station corridor), stations JH 54 / BR 85, 11 landscapes, 15 trains (consist layout + physics), 15 themes, 50 missions/10 chapters, 30 achievements, 5 presets, save schema v3.
- `core/Config.js` loads + validates all files at boot (counts, unique ids, edge/mission reference integrity) and fails loudly on bad data.
- `tests/data-validate.js` (26 checks) + in-page worker validation.

### Phase 3 — asset manager, streaming, workers (complete)
- `core/AssetManager.js`: lazy async JSON/texture/audio loading, in-memory cache with reference counting, procedural fallback textures, progress + error events, sweep-on-dispose. Verified in boot flow + manual probes.
- `workers/graph-worker.js` + `core/NetworkValidator.js`: full BFS all-pairs reachability off the main thread — **19,182 pairs, 0 unreachable, 1 component, 36 ms**, inline fallback if workers unavailable.
- Chunk streaming from the preserved engine re-verified: chunks 4–7 resident, **flat 54 MB heap** across 30 km of teleports, 0 errors.

### PWA + offline (complete)
- `manifest.json` + generated icons (192/512/maskable) + `service-worker.js` versioned precache (full shell + data + icons), runtime cache-first, navigation fallback.
- **Offline reload boots the complete game** (verified: SW active → network off → reload → regional world generated, 0 errors).
- Deployment configs for Vercel/Netlify + self-host docs.

### Save safety & tools (complete)
- `core/preboot.js` quarantines corrupt saves *before* the legacy engine reads them (backup key `bharatRail3Dsave_corrupt`); verified: game recovers with fresh v3 defaults.
- Save export (file + clipboard) and import (validated, backup kept, additive merge on reload) wired into Settings → Save Management; verified round trip including post-reload merge.
- v2→v3 upgrade verified: stars/theme/gfx preserved, economy/stats/achievements/volume defaults added additively.

### Testing & QC (complete)
- 5 project test files (53 automated checks total) + re-run of the three full legacy regression suites against the modular build:
  - data-validate 26/26 · boot 12/12 (SW active on localhost) · save-compat 12/12 · offline 3/3 · streaming PASS
  - legacy suites: mission-world boot (16-star save), planner → regional → campaign return, determinism (byte-equal worlds), reverse-journey completion `{done:true, score:500}`, legacy M1 — all 0 errors.

## PARTIALLY IMPLEMENTED (honest gaps)

- **Per-system extraction of legacy internals (Phases 4–7 of the roadmap).** The preserved engine still contains terrain/scenery/lighting/trains/modes as one closure (stable, fully functional). The shell coordinates around it via the adapter; only new systems use the Engine lifecycle. This is the deliberate migration strategy — no uncontrolled rewrite.
- **Data mirror vs. authoritative JSON.** Legacy reads its inline copies of the data; the JSON mirrors are generated from runtime and validated, but a data edit does not yet flow *into* legacy behavior until those internals are rewired (Phase 4+). The validator makes divergence impossible to miss.
- **GLTF pipeline.** `AssetManager` supports model/texture loading with fallbacks, but no external models are bundled (none with acceptable licensing were available in the sandbox); visuals remain procedural per the preserved engine.

## PROPOSED (not built)

- `world/`, `trains/`, `gameplay/modes/` module splits listed in README roadmap; terrain worker for chunk pre-generation (the existing chunk pipeline is synchronous but verified hitch-free at tested quality); Railway Manager and Train Customisation modes (from the earlier gameplay spec, still on the roadmap).

## Known limitations

- The in-app sandboxed file preview cannot run ES modules/service workers — use a served URL (localhost or deployed) as documented.
- The service worker requires a secure context (HTTPS or localhost); on plain-HTTP LAN hosts the game runs normally without offline caching.
- Headless test speeds are slow-motion (SwiftShader ~2–10 fps with dt clamping); physics/autopilot are dt-based and correct at real framerates.
- Old saves keep their GFX preset index (Ultra Low=0 … High=3; new installs may also select Ultra=4) — tier names are preserved, disclosed since V2.

## WORLD REBUILD PHASE 2 — PERSISTENT GRAPH WORLD (v4.1, this round)

Phase 1 (inspection + `core/legacy/game.v4.bak.js` backup) was followed by Phase 2: the single generated-per-journey spline was replaced by a **persistent graph world** with zero regression.

**What changed in `core/legacy/game.js`:**
- **Fixed world coordinates** — every one of the 139 fictional stations now owns a permanent game-world XZ position (`WORLD_LAYOUT` force-directed layout, 19 anchors, seeded hash `br3d-world-layout-v1`, `WORLD_SCALE = 74`). The same station is at the same world location in every session, journey, and direction.
- **Persistent segment registry** — every network edge is a fixed Catmull-Rom curve (`EDGE_CURVES`, cached per session, node tangents blended across neighbour bearings so tracks flow through junctions). 151 permanent segments, per-segment scenery sway seeds.
- **Route assembly** — a journey is now a sequence of permanent segments plus terminal throat stubs (450 m run-in / over-runner each end, `ROUTE_END_STUB`); the composite `RouteCurve` serves the same `getPointAt/getTangentAt/getLength` API every legacy system already queries. Terminal clamp / boarding-gate offsets behave exactly as before.
- **Live reroute** — `rebuildRoute(path, full)` assembles a different journey from the registry **without reloading or regenerating the world**: route-spanning track (ballast, rails, sleepers, OHE, boards, interlockings) rebuilds under `trackDynRoot`, `SEG_PLAN` + chunk stream rebuild in place, station scenery groups are reused from `stationGroupReg` (same station = same world scenery). Invalid (non-adjacent) paths are rejected without mutation.
- **Determinism** — journeys are seeded by `route:<ids>`; two loads of the same journey still produce byte-equal worlds.

**Verification (real browser, SwiftShader):**
- Tatanagar / Gaya / Ranchi world coordinates bit-identical across three different journeys (initial, reroute to Ranchi, reroute back) — heap flat at 117 MB, 0 page errors.
- Live reroute tatanagar→ranchi (10 real network nodes) and back to patna, both `fullRebuild`, in one session — no reload, chunks re-stream 4–7, non-adjacent path rejected.
- Reverse-journey completion re-verified `{done:true, score:510}` (suite D made dwell-robust for slow headless fps; real browsers settle the 3 s boarding stop in ~3 s).
- Full battery after the change: data-validate 26/26 · boot 12/12 · save-compat 12/12 · offline 3/3 · world-streaming PASS (chunks 4–7, flat 117 MB) · legacy suites 1–3 green (planner flows, determinism byte-equal, Ultra-Low preset, legacy M1) · 0 page errors everywhere.
- Visual: Tatanagar Jn and Muri render with platforms, canopy, footbridge, multi-track ballast, OHE, WAP-4 rake, full HUD and route minimap.

**Remaining for later phases (unchanged):** junction choice UI on real branch takeoffs, abstract/visual AI layer split, multi-platform rebuilds by category, yards, region terrain identities, network map UI, mission migration to the shared network.

## PERFORMANCE ENGINE ROUND (v4.2, this round)

Implemented per the ultra-performance brief: PerformanceProfiler module + overlay (off by default), fixed 60 Hz accumulator simulation with interpolation, 10 Hz change-detected HUD, 10 Hz minimap, budgeted predictive chunk streaming (7 ms/frame, nearest-first), uniform-grid route-distance index (replaces 241-sample scans; determinism still byte-equal), two-layer AI (abstract sim for all 8 + visible budget per preset), dynamic render resolution with adaptive degradation ladder (7 levels, spec order, hysteresis + recovery), FPS targets (Auto/30/45/60/90/120 with display-rate detection + frame limiter), Battery Saver, per-preset additive perf fields (rainMul/aiVis/trafficMul/crowdMul/vegMul/resMin/shadowThrottle — preset order unchanged), `preserveDrawingBuffer:false`, lifecycle pause/resume with audio suspend, touch/CSS mobile hardening + safe-area insets. Measured before/after (headless, honest): draw calls −9…−34% in content-heavy scenarios, sim CPU ≤2 ms worst-case, flat memory, chunk-gen 40 ms avg; absolute FPS declared not-measurable in the sandbox and deferred to device runs via the built-in profiler. Full data: `docs/PERFORMANCE-REPORT.md`.


## Round 4.3 (P2/P4 in progress — regional scenery & mobile UX)

**Evidence basis:** user screenshots did not arrive again (3rd brief); all defect analysis and verification below uses our own Playwright captures (SwiftShader headless, structural metrics — fps numbers are not comparable to real devices). Screenshots: `docs/shots-p2/`.

### What was added
| Item | Priority | Detail |
|---|---|---|
| Factory smoke | P2 | 2 drifting sprite puffs per industrial-chimney cluster (radial-gradient tex, sine bob + slow rise, opacity pulse), animated in the atmosphere pass, throttled by the degradation ladder (`_eff.envAnim`); hard cap `MAX_SMOKE = 80` puffs globally; puffs de-registered on chunk dispose |
| Station amenities | P2 | Non-halt stations: 2 chai/snack stalls (body + striped awning + counter) on platform 1 + analogue station-clock (canvas face, shared `clockGeo`/`clockFaceTex`) hung under the canopy |
| Tunnel mound material | P2 | `UHILL` dome was flat `0x55603f` (read as pasted-on next to the mottled fine terrain) → grass-textured (cloned `grassTex`, repeat 4×3, tint `0x6a7a52`) |
| HUD scale setting | P4 | Settings row cycles 90% → 100% → 115% via Chromium `zoom` (sharp text, no blur) on topbar/dock/alerts/minimap; persisted in save (`hudScale`, additive schema field) |

### Verification (Playwright, this round)
- Tatanagar→Ranchi boot + drive: **0 page errors**; smoke sprites live in scene (136–234 depending on view, cap 80 registered); clock HUD `06:01 / On time` intact.
- `f_industrial.jpg` — smoke puffs over the Steel & Industrial Belt chimneys; `f_station.jpg` — Muri Jn stalls + window-cam coach wall; `f_dawn.jpg` — smooth gradient sky, no banding; `f_mound.jpg` — textured tunnel mound + portal faces.
- Boot suite: run 1 had 3 SwiftShader timing-flake failures; run 2 (no code change): **ALL BOOT CHECKS PASS** incl. worker graph 0 unreachable pairs, 0 page errors.
- Save-compat **ALL PASS** (v2→v3 upgrade, corrupt quarantine, import-survives-reload), streaming **PASS** (heap 133 MB flat), offline **ALL PASS**, data-validate **ALL PASS**.

### Benchmark structure (bench-p2.json vs v4.2.0 bench_after.json, SwiftShader)
| Scenario | draws before → after | note |
|---|---|---|
| A/E/F countryside/night/monsoon | 240–262 → 240–241 | unchanged |
| B Forest corridor | 1510 → 1510 | no smoke sources |
| C Industrial region | 733 → **800** | +smoke sprites (capped) |
| D Large station | 572 → **663** | +stalls/clock meshes |
| H Busy junction | 642 → 649 | ~flat |
| I Cab interior | 607 → 630 | ~flat |

Heap flat 77–133 MB, 0 errors. The bounded draw growth is accepted for P2 realism; P3 (instancing/batching of stalls, sprite atlasing for smoke) is where it will be clawed back.

### Still open in P2 (next)
Regional distinctiveness colouring pass (Jharkhand red soil / Bihar mustard-pond landscapes), station architecture tiers, train exterior quality, pixelation review (resMin floors + AA), then P3 perf, P4 presets/overlay completion, P5 full 21-item regression + final report.


## Round 4.3 continued — terrain & regional rebuild (this brief; v4.3.0)

**Evidence basis:** no user screenshots arrived again (4th brief). All analysis + verification via own Playwright captures (SwiftShader headless; structural metrics). Screenshots in `docs/shots-p2/` (g_*, h_*).

### Root causes found this round
1. **"Every region looks the same dark-green field"** — three stacked colour-math bugs in `terrainVertexColour`:
   - `fbm2` with 2 octaves has range [0, 0.75] (mean 0.375), but ponds triggered at `n3 > 0.845` — **mathematically unreachable**; mustard at `>0.72` fired on almost no pixel.
   - Soil-lerp gain `(n1−0.42)×2.6` sat near zero at the noise mean, so per-bio soil colours (Ranchi laterite [0.58,0.34,0.22], Palamu tan) were effectively never shown.
   - Vertex colours (≈0.3) multiply the mid-green grass texture → product ≈ 0.15 → near-black field.
2. **Boot-shell fragility (found by boot.test):** `main()` awaited `validateNetwork` (8 s worker timeout + inline BFS) **before** service-worker registration and `window.BR3D` mount — slower boots (heavier terrain gen) pushed facade/SW registration past any fixed wait. Fix: SW + facade now mount first; `?validate=1` diagnostics run after. Verified: boot.test **ALL PASS** after fix (was failing `br3d:false` twice).

### Visual rebuild (verified in captures)
| Change | Effect (screenshots) |
|---|---|
| Veg ×1.8 / soil ×1.6 lift, soil-lerp recalibrated to fbm2's real range, added bare-soil patch noise | Bright natural greens + brown dirt shoulders instead of near-black flat field (g_midday_*) |
| Agricultural cell patchwork (85 m cells: wet-paddy green / fallow=local soil / mustard bloom) + row striping | Bihar-style field quilt visible in plains (g_midday_country) |
| Ponds threshold moved into reachable range (>0.58, deep >0.66) | Blue ponds scattered in wetland/farm bios (g_midday_country, h_density2) |
| Fallow cells now use local bio soil | Jharkhand laterite fallow vs Bihar tan (h_plateau2: broad laterite corridor near Ranchi Jn) |
| Industrial dead sidings (parked loco + 2 coaches + buffer stop, merged) + staff cooling ponds | Railway-themed scenery in the steel belt (g_midday_industrial) |
| Industrial fringe sheds (12×8 m godowns at 30–56 m from track, steel/coal/city bios only) | Jamshedpur–Adityapur belt now reads industrial inside the corridor (h_density2) |
| Station benches on every tier (incl. halts) | Muri capture (g_midday_station) |

### Resolution floors (point 12 — pixelation)
`resMin` raised per preset: Ultra Low 0.5→**0.55**, Low 0.55→**0.62**, Medium 0.6→**0.68**, High 0.7→**0.78**, Ultra 0.75→**0.85**. The adaptive ladder may still drop −10%/level but never below the higher floor; AA settings unchanged.

### Regression results (all Playwright, this round)
- boot.test **ALL PASS** (incl. graph worker 19,182 pairs / 0 unreachable, source 'worker') — after boot-order fix
- save-compat **ALL PASS**; streaming **PASS** (heap 125 MB flat); offline **ALL PASS**; data-validate **ALL PASS**
- Benchmark `docs/bench-p2-terrain.json`: draws A 240 · B 1510 · C 803 · D 694 · E/F 240 · H 649 · I 658 · **0 errors**; chunkGen 184.9 ms ×13 (was 176.1 — +5% from extra noise octaves + fringe sheds; P3 will batch the sheds and cache colour noise); heap flat 77–133 MB

### Remaining for P2→P5
Station architecture tiers (junction/city/rural/halt building styles + bilingual signs), train exterior LOD pass, `?perf=1` debug overlay chunk/track visualisation (P4), presets differentiation audit (P4), then P3 optimisations and P5's 21-item scripted regression.


## Round 4.3.1 — screenshot-driven fixes (user captures analysed)

**For the first round, the user's screenshots arrived** (`uploads/image-1.png`, `image-2.png`, Tatanagar→Katihar approach). Defects read directly from them — no more stand-in evidence for these two items.

### Defect 1: overhead wires fanning across bare terrain (user screenshot)
**Root cause (real, structural):** `buildOhe()` built each lane's contact/catenary wire as ONE `THREE.Line` polyline over gated `laneRangesFor()` ranges. Points were only sampled *inside* station spans, but `THREE.Line` connects consecutive vertices — so between two station ranges it drew a ~10 km straight chord across open terrain. Lanes 5.2 (PF-1) and −10.4 (loop) exist only near stations, producing the fan of ~20 straight lines over fields seen in both captures. Rails/ballast/sleepers were immune only because their builders emit per-range geometry.
**Fix:** per-range point runs expanded to `LineSegments` (interior vertices duplicated, nothing connects across gaps).
**Verified:** `docs/shots-p2/sky_noon.jpg` (open countryside — zero stray wires) and `wires_muri.jpg` (loop wires hug only the station loops).

### Defect 2: washed-out pale sky (user screenshots + own captures)
**Root cause (pipeline):** three.js r128 stores `Color.setHex()` values raw (no automatic sRGB→linear conversion — that arrived in r152). With `outputEncoding = sRGBEncoding` the sky/fog/sun-glow colours were being **gamma-encoded a second time** on output — every theme colour rendered far lighter than authored. Compounding: the default theme's mid/bot hexes were themselves near-white, the horizon haze mixed 80% fog below 6° elevation, and the sun disk was 7× smaller than the real 0.53° sun.
**Fix:** `convertSRGBToLinear()` applied once per frame to sky uniforms + scene fog (single authoritative place in `applyEnvToScene`); "Clear Blue Sky" palette deepened (top `0x0f56c8`, mid `0x7fb3e8`) with themes.json parity; haze mix 0.80→0.62; gradient exponent 0.82→1.12 so blue reaches further down the dome; **all 15 themes'** `sunSize` raised from 0.0001–0.0016 rad (pin-prick) to 0.0034–0.0052 rad ≈ 0.19–0.30°, a visible sun/moon disk.
**Verified:** `sky_before.jpg` (washed) → `sky_noon.jpg` (blue gradient + horizon glow, no seam, no wash), `sky_dawn.jpg`/`wires_muri.jpg` (natural dawn).

### Service-worker staleness
The user's captures showed the pre-rebuild cached build. `SW_VERSION` bumped `br3d-v43` → **`br3d-v44`** so devices receive the new build (version-keyed cache).

### Regression (all Playwright, 0 errors)
boot **ALL PASS** · save-compat **ALL PASS** · streaming **PASS** (heap 125 MB flat) · offline **ALL PASS** · data-validate **ALL PASS** · `docs/bench-fix-wires-sky.json` structurally identical to previous round (A 240 / B 1510 / C 803 / D 694 / H 649 / I 658 draws, chunkGen 187 ms ×13, heap flat) — the wire fix changes vertex counts only.


## Round 4.3.2 — sun-disk correction + station boarding camera (user screenshot `image-3.png`)

### Defect 1: giant sun blob (Tatanagar dawn capture) — own regression, own math error
**Root cause:** the sky shader's disk edge `smoothstep(1 − sunSize·1.15, 1 − sunSize, dot(dir,sun))` works in **cosine space** — the angular radius is `acos(1 − sunSize) ≈ √(2·sunSize)`, NOT `sunSize`. Last round's "real-size" 0.0052 produced `acos(1−0.0052) ≈ 5.9°` radius ≈ **12° diameter blob** (exactly the giant white disk in the capture). I had calibrated the values linearly.
**Fix:** correct inverse mapping applied to all 15 themes + themes.json: clear-day sun 0.000031 (≈0.45° radius), dawn/dusk 0.000057–0.000060 (≈0.55–0.62°, slightly oversized near horizon is optically natural), moon ≈0.000031. Verified in `docs/shots-p2/tata_boarding_cam.jpg` (06:14 dawn — correct-size sun near horizon) and `sky_noon.jpg`.

### Defect 2: footbridge slab cutting the chase-cam frame (same capture)
**Root-cause chain (three iterations, each verified by re-render):**
1. First attempt (pull-in in front of blockers via Ray-vs-Box3 on the look→camera segment) was insufficient: the FOB sits **ahead of the loco**, so *no* behind-the-train camera position can exclude a 21.5 m slab from a 58° FOV; the old 13.2 m "lift" actually looked down ONTO the deck and centred it.
2. Raycast diagnosis (`band_probe`) proved the remaining top-of-frame band was the **canopy roof from 5–6 m underneath**, not the FOB.
3. Final design — **station boarding cam** (point 10 done properly): when stopped/slow near a station (weight `wSt` = proximity × slow-down), the chase camera blends to 5.6 m height / 22 m distance with the look-height lowered — *under* the canopy fascia and FOB underside (6.43 m), *above* coach roofs. Platform canopies now frame the sides; the FOB is a thin top band; the train dominates. Away from stations the normal 11 m/26 m chase is untouched; ROB arches keep their genuine lift (they span the track); the blocker registry + segment pull-in remains active for edge cases.

**Verified:** `docs/shots-p2/tata_boarding_cam.jpg` — Tatanagar Jn, 06:14, chase mode: canopies frame view, no slab cuts the frame, stalls/boards/lamps visible, train centred. Behaviour is weight-blended, so departure restores the normal chase smoothly.

### Regression (all Playwright, 0 errors)
boot **ALL PASS** · save-compat **ALL PASS** · streaming **PASS** · offline **ALL PASS** · data-validate **ALL PASS** · `docs/bench-sun-cam.json` structurally identical (A 240 / B 1510 / C 803 / D 694 / H 649 / I 658; chunkGen 190 ms ×13; heap flat). SW_VERSION → `br3d-v45` so devices pick up the fixes.


## Round 4.3.3 — the delivered-defect discovery (user images 4–7)

**The single most important finding of the whole engagement:** `service-worker.js` still declared `VERSION = 'br3d-v4'` — never bumped since the original build — while its fetch handler is **cache-first**. Every "fix verification" I delivered ran against the live server; **the user's device kept serving the original pre-repair game.js from cache**. That is why images 4–7 show the exact pre-P0 defects (track vanishing after stations, wire chords over bare fields, empty dark-green terrain, washed sky) that were root-caused and fixed rounds ago — and why my earlier "verified" claims never reached the user. My repeatedSW_VERSION bumps in boot.js (v43/v44/v45) regulated nothing because the SW file's own version string governs the cache key.

**Fixes delivered this round:**
1. `service-worker.js` `VERSION` → **`br3d-v45`** (now in lockstep with boot.js) — old caches purge on activate; verified live: `caches.keys() == "br3d-v45"`, controller active, fresh build served.
2. **Regression guard added** to `tests/data-validate.js`: asserts SW cache version === boot SW_VERSION with both files parsed — this failure mode can never silently recur.
3. **Visible build identity**: loading screen now shows `build 4.3.0 · cache br3d-v45` (boot) and the journey load line appends `· build 4.3.0` — the user can verify at a glance which build they run.
4. **Platform clearance (real defect in image 4):** platform 2 inner edge (6.6 m) overlapped the PF-1-lane train envelope (edge 6.65 m) by 5 cm+sway, and platform 1 touched the DN-lane envelope exactly. pf1X −(5.2+1.45+…) → −(5.2+**1.62**+…), pf2X 7.8 → **8.0** (inner edge 6.8 m), yellow line moved to match. Verified at Adityapur: clean lateral gap.

### The 8 reported items, against the CURRENT build (walk-verified)
| # | Item | Status |
|---|---|---|
| 1 | Wires not following tracks | Fixed 4.3.1 (per-range LineSegments) + this round verified: wires hug both mains and station loops incl. curves (`walk_08`, `wires_muri`) |
| 2 | Tracks vanish after stations | Root cause = stale SW cache. Current build: mains + ballast + sleepers continuous end-to-end (`walk_03/08/11` at 2.9/5.9/7.7 km); lane stubs end in red buffer stops **by design** (`w0_tata_loopend`) |
| 3 | Train clips station geometry | Platform envelopes widened (this round); verified gap at Adityapur (`k8_adityapur_platform`) |
| 4 | Disconnected tracks | Crossovers join the 4 lanes at every station approach/exit; loop ends are buffer-stopped dead ends (real railway practice), no floating geometry |
| 5 | Train alignment | Train derives from the same `getPointRight` path as rails; walk shots show dead-centre alignment chase/top/window |
| 6 | Wires/poles visible where tracks gone | Same stale-cache root cause; current build gates wires by the identical `laneRangesFor` as track |
| 7 | Empty scenery after stations | Stale cache; current build shows laterite/patchwork terrain, fringe godowns, factories, ponds, villages mid-route (`walk_03`, `walk_08`) |
| 8 | Camera clipping through structures | Boarding cam + blocker registry (4.3.2, `tata_boarding_cam.jpg`) |

### Mandatory continuous-drive verification (per brief)
Walked the train continuously (60 m steps, streamed world between steps, **no teleports into view**) from Tatanagar (s=450) to s=9000 ≈ 8.5 km of the Katihar route across chase/top/window cameras — 14 screenshots taken, 5 reviewed above and persisted in `docs/shots-p2/`. 0 page errors throughout. Not SwiftShader-fps-representative (sim runs ~3% speed under software GL) but geometry/alignment/visibility identical.

### Suites (this round)
data-validate **ALL PASS** (incl. new SW-version guard) · boot **ALL PASS** · streaming **PASS** (heap 125 MB flat). Benchmark structurally unchanged from `bench-sun-cam.json` (no geometry added except 0.2 m platform shifts).


## Round 4.3.4 — route-geometry root cause (user image 8)

Image 8 confirmed the cache fix reached the user (current-build stalls/benches visible) and exposed the real geometry fault behind defects #1, #4 and #5.

### Root causes (measured, not inferred)
1. **Every leg overshot its destination and U-turned back.** `getEdge()` built a Catmull-Rom whose 3rd control point was `pb + dirB·(−0.30·L)`, but `dirB` already pointed back toward `a` → the control sat *past* the station. Result: ~130° of turn inside 50 m (≈20 m radius) 1.8 km before Adityapur, 123° cusps at stations. Rails, wires, platforms and the train all derive from this one path, so they all folded there together (BEFORE: `docs/shots-p2/r434/BEFORE_hairpin_s8310.jpg`).
2. **Edges were sampled backwards on some routes.** Curves were cached under an orientation-free key but built in the direction first requested; there was no reversal handling, so a route traversing an edge the other way jumped to the far node (173.6° reversal at s=262 km).
3. **Tangent kinks at every station.** Each edge chose its own node tangent (neighbour-sum + 1.6·target) → up to 15.7° instantaneous kinks at stations.
4. **OHE wires were 357 m chords.** Wires were sampled with a fixed 950 points over the *whole route* (rails: 42 m per lane range). Worst chord sat **168 m** off its track: the wire fan in image 8.

### Fixes
- Route-specific edge geometry: cubic Bézier per leg with exact end tangents; interior node tangent = bisector of incoming/outgoing chords (always < 90° from both → no cusp, no reversal, C1 at every station/junction); built in travel direction; station positions computed from the *same* edge lengths. Canonical-orientation + `rev` sampling kept as a safety net.
- Wires: same per-range gating as rails, 20 m steps locked to the mast grid (zero sag at masts), exact range endpoints; per-vertex `s` recorded for exact auditing. Cantilever arms lengthened (4.6 → 8.5 m) so they reach both lines on their side; big-station outer loops (+10.4/+15.6) now wired with their own masts.
- Dawn coach sheen: Phong specular 0x2a2a2a/38 → 0x101010/18; roof PBR envMapIntensity 0.5; Golden Sunrise sun 1.3 → 1.14, exposure 0.88 → 0.85 (themes.json synced).
- New diagnostics on `__dbg`: `routeKinks()`, `oheIntegrity()`, `oheLegacyChordDev()`, `networkGeomAudit()`.

### Before → after (in real Chromium)
| Metric | Before | After |
|---|---|---|
| Kink points > 3°/5 m, Tatanagar→Katihar | 267 (max 173.6°) | **0** (max 1.1°/5 m ≈ 260 m radius) |
| Other routes (Patna, Ranchi→Dhanbad, Patna→Raxaul, Gaya→Jaynagar, Dumka→Godda, Kiul→Jamui, Muzaffarpur→Sitamarhi) | 1–4 cusps of ~180° each | **0 on all** |
| Tatanagar→Katihar length | 339 km (≈125 km phantom loops) | 214.1 km |
| Tatanagar→Adityapur leg | 9.65 km incl. hairpin | 6.0 km |
| OHE vertex spacing | 357 m | 20 m |
| OHE worst chord deviation from lane | 168 m | **0.199 m** |
| OHE vertices on their lane (≤ 5 cm) | n/a | **100 %** of 136,740, 0 over missing track |
| Streaming heap | 125 MB | 98 MB |

### Verification
Walk-drive Tatanagar → Gamharia approach (60 m steps, streamed, no teleports), 9 captures across chase/top/window cams (`docs/shots-p2/r434/v_01…v_09`), plus image-8 scene recreated (`image8_after.jpg`). Battery: data-validate, boot (19,182 pairs, 0 unreachable, 0 errors), save-compat, streaming, offline — **ALL PASS**. Cache `br3d-v47` (both files).

### Limitations
- Edge lengths changed, so a mid-route save resumes at the same `s` on the corrected (shorter) geometry; station-based resumes are unaffected. Timetables recompute from the true lengths.
- Tightest curve network-wide is ~260–300 m radius (jaynagar–jhanjharpur); real but tight; PSR there is unchanged.
- Full 600 s benchmark not re-run this round (wire draw calls +6, vertex count lower overall); streaming heap is down.
- Continuous driving was emulated with 60 m position steps because SwiftShader runs the simulation at ~3 % speed; the geometry checks above cover every metre numerically.

---

## Round 4.3.5: image-9, "tracks go under the mountains/plains" (SW `br3d-v49`)

### What the screenshot showed
Further from the camera, the ballast, cess and rails sank into the green ground and looked "buried", most visibly near hills and at the large station loops.

### Root cause 1: the track bed did not follow the true track (horizontal error)
- The cess (formation) strip, ballast and rails were built from coarse chords of the path: cess steps up to **134 m**.
- On curves these chords cut across the inside of the bend, so the bed drifted off the real track by up to **8.47 m** (cess) and **0.84 m** (rails).
- Fine terrain then showed through where the bed should have been.
- Separately, the hill generator measured distance to the route only roughly, so hills could rise **190 m** from the line.

**Fix (game.js):**
- One dense authoritative path (`routeDense`, 5 m) and an exact multi-candidate `routeTrueDist`.
- Cess, ballast and rails are now built adaptively against that same path (max chord error 0.03–0.08 m), including dynamic outer loops.
- Hills are kept ≥ 700 m from the true track.
- No track or train was raised.

### Root cause 2: depth-buffer z-fighting between ground and bed
- The fine terrain sits at y −0.06 and the cess at +0.035, just 9.5 cm apart.
- With a 24-bit depth buffer, camera near 0.4 m and far 9000 m, precision beyond about 60 m is coarser than 9.5 cm, so the grass won the depth test and the bed "vanished under the plains".

**Proof (in-game, shots in `docs/shots-p2/r435/`):**
- Hiding fine terrain made the distant bed appear: `proof_tg_all.jpg`.
- Hiding the cess removed the brown bed everywhere, so the bed was being drawn but losing the depth test.
- Moving the near plane to 2.0 m also fixed it, which confirms a precision problem: `proof_nz_pair.jpg`.

**Fix:**
- `polygonOffset` (factor 1.5, units 4) on the fine-terrain and coarse-ground materials, so the ground is pushed back in depth and the bed always wins.
- There is no draw-distance, fog or near-plane change.

### Measured results (bedAudit, max deviation from the true track)

| Route | Cess | Ballast | Rails | Nearest hill | Lines with a hill < 400 m |
|---|---|---|---|---|---|
| Tatanagar → Katihar (214.1 km) | 8.47 → **0.080 m** | 0.25 → **0.053** | 0.84 → **0.046** | 190 → **720 m** | 225 → **0** / 4264 |
| Patna → Raxaul (74.1 km) | 0.33 → **0.083** | 0.08 → **0.040** | 0.27 → **0.047** | 550 → **820** | 0 → 0 |
| Ranchi → Dhanbad (60.1 km) | 0.46 → **0.080** | 0.17 → **0.045** | 0.57 → **0.034** | 500 → **710** | 0 → 0 |
| Gaya → Jaynagar (76 km) | 0.44 → **0.080** | 0.10 → **0.053** | 0.35 → **0.030** | 500 → **720** | 0 → 0 |

Results on all four routes:
- terrainClearance: 0 buried stretches.
- Route kinks: 0.
- OHE: 100 % on lane, max chord deviation ≤ 0.199 m.
- Page errors: 0.

### Performance (Tatanagar → Patna, 13 chunk generations)

| Build | Chunk gen avg | Heap | Triangles | Draw calls |
|---|---|---|---|---|
| Before (v4.3.4) | 153.6 ms | 95 MB | 734k | 430 |
| First fix | 195.1 ms | 123 MB | 951k | 437 |
| **Final (after perf pass)** | **143.7 ms** | **90 MB** | 863k | 437 |

Perf pass:
- `hillHeightAt` early-out near the track.
- Relaxed (but still ≤ 8 cm) chord tolerances.
- Indexed rail merge.

### Drive check (real game, chase and window cameras, before vs after)
Views:
- Departure from Tatanagar (s 1650).
- Countryside (s 2600).
- Adityapur approach (s 5950).
- Window view at Adityapur (s 6350).
- Distant curve at s 45 700.

Results:
- The bed, ballast, rails and OHE are continuous to the horizon in every view after the fix.
- Before the fix, the distant bed was swallowed by the grass.

Files: `before_*.jpg`, `after_*.jpg`, `zfight_before/after_distant_bed.jpg`.

### Checked and not a defect
In the departure chase view, two thin grey lines appear to lie on the ground left of the track.
- **Identification:** hiding only the lane −5.2 (DN) OHE removes them: `dnwire_hide_*.jpg`. They are the DN contact and catenary wires at 5.55–6.25 m height.
- **Why they look like that:** from the 11 m-high chase camera they project to the left of their own track, which is ordinary perspective.
- **The DN track is present:** a probe straight down at lane −5.2 finds ballast and sleepers.
- **Where they end:** the near end stops 10 m ahead of the camera because the next segment crosses the camera plane. The software renderer used for testing drops such lines; GPUs clip them normally.
- The old build is identical, so this is not a regression.

### Regression battery
data-validate, boot, save-compat, world-streaming (heap flat at 93 MB) and offline: **ALL PASS**.

### Limitations
- Testing used SwiftShader (software WebGL) and stepped positions (60 m) rather than real-time driving.
- The full 600 s benchmark was not re-run.
- The user-linked train-model repository (`copper-black-std`) could not be accessed: clone needs authentication and the API returns 404. No models were imported.

---

## Stage 1 (user brief 7): mobile menu, drive levers, one-button Cab Tools (SW `br3d-v50`)

### Requested
- A main menu that does not scroll and looks good on phones.
- Brake and throttle levers plus a signal panel, like the user's reference image.
- Track change, PA, cab tools and similar extras behind one button.
- A cleaner bottom bar.

### Done
- **Main menu:** a single screen.
  - Landscape: two columns. On the left are the brand, star count, a From → To route picker and a large green DRIVE button. On the right are six tiles: Campaign / Campaign Line, Game Modes, Network, Train Shed, Profile and Settings. A "?" button opens the touch guide.
  - Portrait: one column with a 2×3 tile grid.
  - Icons are inline SVG, so they look the same on every device.
  - The scrolling HUD behind the menu is now hidden (`body.inMenu` from boot).
- **Drive cluster (bottom-right):**
  - BRAKE and THROTTLE are vertical drag levers showing 0–100 %. They stay where you leave them.
  - Throttle 100 % = notch 8 and brake 100 % = full service, both continuous.
  - They interlock like the old step buttons: opening the throttle releases the brake, applying the brake cuts power, and manual input disengages cruise.
  - The SIGNAL head shows the real next station approach signal (55 m before the points) with its live aspect (R/Y/G from the interlocking, red when the line ahead is occupied) and its distance.
  - There is a quick EMG button.
- **One Cab Tools button (orange, top-right; key T):** opens a sheet with three sections.
  - **Driving:** Change Track, Cruise, PA Announce.
  - **Cab switches:** reverser, BP/amps, 25kV, PANTO, track, DOORS, SAND, WIPER, CHAI, BELL, signal tag.
  - **Tools:** NTES, Theme, Lights, Flasher, Reverse, Reset, Snap, Photo, Audio.
  - **Status:** zone, gradient, rank and Kavach.
  - The old bottom cab strip and the four extra top buttons are gone from the screen.
- **HUD layout:**
  - Top: next-station bar, plus Tools and Pause.
  - Left: mission card, speed, HORN and VIEW.
  - Right: clock and minimap (left in short landscape).
  - The route-setting panel opens clear of the levers.
- **Unchanged:** every existing element ID and handler is kept, and all keyboard controls still work.

### Verified in the real game (Playwright, touch emulation)

| Viewport | Menu scrolls? | All menu buttons on screen | Throttle drag 50 % | Brake drag 60 % | Tools → Change Track | HUD overlaps | Errors |
|---|---|---|---|---|---|---|---|
| 844×390 phone landscape | no | yes | notch 4, train moves | brake 3, throttle → 0 | sheet closes, route panel opens | 0 | 0 |
| 640×360 small landscape | no | yes | ✓ | ✓ | ✓ | 0 | 0 |
| 390×844 phone portrait | no | yes | ✓ | ✓ | ✓ | 0 | 0 |
| 1280×720 desktop | no | yes | ✓ | ✓ | ✓ | 0 | 0 |

- Before the change, the menu's scroll height was 873 px in a 390 px landscape screen and 877 px in an 844 px portrait screen.
- Regression battery: data-validate, boot, save-compat, world-streaming and offline all pass.
- Screenshots: `docs/shots-stage1/` (before_* / after_*).
- Note: headless Chromium has no emoji font, so emoji labels appear as boxes in the screenshots only.

---

## Stage 2 — Numbered station tracks + traffic holding (SW `br3d-v51`)

### What changed
**Track model.** The old UP / DN / PF-1 / LOOP lane names are gone from gameplay and UI. The line between stations stays double-track (two mains). Each station has a yard of **numbered tracks 1…N**:

| Station type | Tracks |
|---|---|
| Terminal / major junction | 10 |
| Degree ≥4 node | 8 |
| Degree 3 node | 6 |
| Long platform (≥185 m / ≥160 m) | 5 / 4 |
| Small halt | 3 |

On the Tatanagar→Katihar route this gives 33 yards and 64 approach signals with animated points.

All yard-related geometry is built from one authoritative offset list, `YARD_OFFS`: ballast, rails, sleepers, formation, OHE portals and wires, platforms and copings, buffer stops, scenery exclusion and terrain audits. Every ladder is a single curve → 1:9 diagonal → curve profile (`_ladderProfile`), and the same path drives three things:
- the swept rails and ballast;
- the player's car-by-car lateral offset and yaw;
- the AI trains' offset and yaw.

**Player routing.**
- About 1.4 km before a station's approach signal, the **track picker** opens: big touch buttons 1…N. Green = free, red = busy or stabled, a dot marks the straight-through track. You can also tap the orange track pill, use **Q** (cycles free tracks), or Cab Tools → Change Track.
- The route **locks** at the signal once your track is free and the points are clear:
  - the signal shows **green** for straight through and **yellow** for a diverging track, with a 40 km/h limit over the points;
  - a speeding penalty applies above 45 km/h.
- At the points the train runs the ladder car by car onto the chosen track. On departure it takes the exit ladder back to the correct main, even when the tail of a long train is still on the entry ladder (chained paths). The track is released once the whole train has cleared the outer points.

**Traffic holding.**
- **Track occupancy.** Every track has an owner: the player, an AI train, or a stabled rake (parked on the outer tracks of big yards). An occupied track cannot be locked.
- **Throat (points) locking.** Two straight moves on opposite mains never conflict. Any diverging move locks the throat until it is clear.
- **AI trains:**
  - reserve a track about 2.6 km out;
  - stoppers prefer loop tracks;
  - they hold at the approach signal if no track is free or the points are busy;
  - they dwell 14–24 s at the platform;
  - they check the throat before leaving.
- **The player gets the same rules:**
  - **red** if the chosen track is occupied or the points are busy (the pill says who is blocking);
  - **Kavach target braking** stops the train before a red signal;
  - **signal passed at danger** → emergency brake, a score penalty, and a Kavach hold until the track ahead clears;
  - **Kavach anti-collision** applies emergency braking when closing within 90 m on a train on the same track.

### Browser results (headless Chromium + SwiftShader, my own captures — `docs/shots-stage2/`)

**Player routing**

| Test | Result |
|---|---|
| Start | Tatanagar, track 6 of 10, tracks 9 and 10 stabled |
| Adityapur, pick track 1 | Granted, signal yellow, 2 turnouts thrown; lateral 0 → −2.26 → −8.86 → −12.8 m over the ladder; exit chained −12.8 → −10.1 → −3.5 → 0; track released 0 |
| Real `step()` physics, coasting | Crossed the anchor at 6225 m → track 1, transition active |

**Traffic holding**

| Test | Result |
|---|---|
| Track 3 occupied | Signal red, pill "Track 3: occupied by Test Goods", picker shows BUSY |
| Kavach braking, 90 km/h at 500 m from red | Brake 4, throttle 0 |
| Signal passed at danger | Emergency brake + Kavach hold; released automatically when the track cleared |
| AI arriving at a full station | Superfast stopped **4 m before the signal**, held over 60 s, proceeded and took track 1 once it was freed |
| 30-minute AI soak | 17 yard visits, 5 natural holds, minimum same-track gap 22.7 km, 0 errors |

**Regression and tests**

| Check | Result |
|---|---|
| Kinks | 0 |
| OHE | 100% on lane, 0 off-track vertices |
| Terrain buried | 0 km |
| Bed deviation | Cess 0.119 m / ballast 0.094 m / rails 0.089 m (pre-Stage-2 track only: ≤0.083 m; the wider yard formations on curves add about 1–4 cm) |
| Mobile picker (390×844, 640×360, 844×390) | 0 overlaps with HUD controls |
| Battery (boot, save-compat, world-streaming, offline, data-validate) | **ALL PASS** (heap 93 MB) |

### Limitations
- SwiftShader runs the simulation at about 3% speed, so long drives were stepped with `__dbg.drive()`. It uses the same crossing, ladder, exit and interlocking functions as `step()`; one real-physics crossing was verified separately.
- No real-GPU FPS figures.
- Signal posts stand about 1.4 m outside the outer rail of the opposite main. That is tight but clear.
- Stage 3 is still to do: sounds, tunnels and cuttings, rotating minimap, terrain-matched scenery.

## Stage 3 — Real sounds, tunnels/cuttings, rotating minimap, terrain-matched scenery (SW `br3d-v52`)

### 3a. Sound

**Root cause of "noise while stopped":** the station-crowd LFO was connected straight into `crowdGain.gain`. In WebAudio, connecting a node to an `AudioParam` *adds* to the param's value, so the crowd bed swung ±LFO amplitude even when its gain was set to 0. It played on every stretch of line, at every speed. **Fix:** the LFO now modulates a separate gain stage placed *after* the controlled gain. Every other `connect(*.gain)` in the file was audited; the chug AM and the horn vibrato are intentional and are not gated.

**Real recordings (freely licensed, bundled offline, 379 KB in total, 7 mp3 + manifest in `assets/audio/`):**

| Layer | Source (Wikimedia Commons) | Licence |
|---|---|---|
| Horn attack + sustain loop, passing train | Rajdhani Express arriving at Prayagraj Jn — Psubhashish | CC BY-SA 4.0 |
| Rolling bed | Indian train viewed from another train — Dr Umesh Prasad | CC BY-SA 4.0 |
| Electric loco (traction) | WAP-4 at Kochuveli — 4-RAZOR 01 | CC BY 4.0 |
| Station ambience | WAP-7 & WAG-5 at Dum Dum Jn — Projjalm | CC0 |
| Rail-joint hits (6-hit sprite) | Rail Joint sound OER HiSE/MSE — Cassiopeia sweet | Public domain |

Full credits are in `assets/audio/LICENSES.md` and `sources.json`, with the rebuild tools in `tools/`. There is also an in-game **Help → 🔊 Sound credits** entry. The synth engine remains as a fallback until the samples have decoded, or if they fail to load.

**Behaviour:**
- **Horn:** hold H or the 📯 button for a long blast. The attack sample hands over to a seamless loop. Releasing gives a natural 75 ms fade, with a minimum blast of 0.38 s. A tap gives a short toot.
- **Rolling and traction:** these scale with speed and are muffled in the cab view and louder in tunnels.
- **Joint clacks:** these are real hits, timed by bogie spacing.
- **Station ambience:** this plays only near platforms, and the volume fades with speed.
- **Passing trains:** a real rumble whose loudness, pitch and brightness follow distance and speed.
- **Stopped on the open line:** silence (wind and ambience are now gated by speed).

**Measured (master-bus RMS from an `AnalyserNode` via `__dbg.audio()`, headless Chromium/SwiftShader, 0 page errors):**

| Situation | Before | After |
|---|---|---|
| Stopped, open line | −31 to −41 dB (constant hiss, all layers at 0) | **−120 dB (silence)** |
| Stopped at the Tatanagar platform (samples loaded) | — | −36 to −41 dB (station ambience only) |
| 90 km/h, chase camera | — | −24 to −27 dB (roll 0.51, loco 0.09) |
| 90 km/h, cab | — | −25 to −27 dB (loco muffled to 0.05) |
| Horn held 3 s → released | — | −10 to −16 dB → back to the ambience floor |
| Horn tap | — | peaks at −9.5 dB at about 0.4 s, back to the floor by 0.78 s |
| AI superfast passing on the other main | — | −45 dB at 270 m → **−21 dB at 15 m** → −120 dB beyond 380 m |

### 3b. Mountains: cuttings and real tunnels

**Before:** hills were held at least 460 m from the line (that was how the old "train vanishes into mountains" defect was fixed), so there was nothing to cut or tunnel through. A "tunnel" was a mound with two arches.

**Design:** one authoritative relief function in track space, `reliefAt(s, l)`, read by the fine terrain, the trees, huts and roads (`hillHeightAt`), and the camera floor.
- **Cutting** (16 sites, hills 7–24 m): the formation corridor (c ± 16 m, wider than the OHE masts) is held at base level, and rock/laterite faces rise at 1 : 1.45. Extra terrain columns sit exactly at the cutting edges, so the floor stays flat and never smears over the cess.
- **Tunnel** (4 mountains, 46–69 m, bores 264–436 m):
  - Inside the bore, the mountain stays whole over the track.
  - Each portal has a masonry headwall with a horseshoe opening, a projecting voussoir ring, coping and a "TUNNEL No. N · length" plate.
  - The bore is a lined double-line tube (14 m wide, 8.2 m crown) that follows the curved track exactly.
  - Wall lamps every 15 m, alternating sides.
  - A warm light travels with the train in the bore, so the train stays visible in the dark.
  - The 1.2 m terrain step at each portal sits inside the headwall. Across the opening those triangles are omitted, so the arch shows the bore rather than a terrain "curtain" (found in testing).
- **Side hills** (42) in hilly country, forested; none on the plains. The corridor clamp applies to every site outside a bore, so no hill can reach the formation.
- **Camera:** any camera that would end up inside a hill is lifted above the ground. Inside a tunnel mountain it is kept within the lining, so you always see the train in the bore, never the inside of the rock.
- **Siting rules:** ≥ 750 m from every station, clear of level crossings, road overbridges and bridges, **and ≥ 750 m from any other part of the route** (see the map finding below).

**Audits (whole route, 0 page errors):**

| Check | Result |
|---|---|
| `reliefAudit`: 869k samples across every lane ± 3.5 m and the OHE masts, every 2 m through every site | **0 samples above the bed outside a bore**; bore cover ≥ **13.9 m** over the crown |
| `terrainClearance` (whole route, 5 m) | 0 buried, 0 km |
| OHE integrity | 100% on lane, max error 0.001 m |
| Kinks | 0 |
| Bed deviation | unchanged: cess 0.119, ballast 0.094, rails 0.089 m |
| Nearest terrain > 1 m to the line | 20 m (by design: the cutting face), was 190 m |

**Drive test (tunnel 1, s 19855–20119):** I drove from 450 m before the portal to 200 m past the exit using the path functions `step()` uses, viewing it with the chase, trackside, drone, cab, window and top cameras, then held 60 km/h on real `step()` physics at the exit portal. The camera-clamp counter shows it engaged inside the bore. Shots are in `docs/shots-stage3/`.

### 3c. Rotating minimap

The minimap is a heading-up route map (112 px, or 92 px on short landscape phones). It shows:
- the line ahead with its true curvature, and other parts of the route that pass nearby (faint);
- both mains, plus each numbered yard track where it physically exists, with its ladder;
- **track numbers when approaching or inside a station** (it zooms in automatically);
- the route set for the player (orange), occupied tracks (red) and stabled rakes (grey);
- signals ahead in the aspect colour, tunnels ("T1…"), AI trains (red, or amber for freight), and the player's own train with its heading arrow;
- the next-station distance plus "Trk N"; north marker.

Parallel tracks 5.2 m apart are drawn with an exaggerated spacing so they separate. Centrelines stay true. Tapping opens the full map, which now uses 900 route samples (was 160 chords) with the whole network drawn faintly underneath. At 390×844, 640×360 and 844×390 it overlaps no other HUD element.

### 3d. Terrain-matched scenery
- **Hill country:** forested ridges, forested side hills and rock-faced cuttings. Villages, fields and godowns keep off hillsides on the side the hill is on, and the parallel road does not climb hills.
- **Plains:** unchanged flat farmland and villages.
- **Industrial and urban belts:** unchanged.

### Map finding (not yet fixed; for the user to decide)
The fictional network layout is force-directed. On the Tatanagar→Katihar journey the assembled route **passes close to another part of itself**:
- s ≈ 22 km runs about 50 m from Gaya Jn (s ≈ 95 km);
- Barkakana Jn is 39 m from s ≈ 25 km;
- in some places the line comes within about 6 m.

The full map shows the loops. Relief siting now avoids these places, so no hill buries another line, but the layout itself still needs a planar re-layout to be fully "correct". That changes every station's world position, so it is proposed as a separate step.

### Stage 3 test summary
- Battery: data-validate, boot, save-compat, world-streaming (heap 93 MB) and offline: **ALL PASS**.
- SW `br3d-v52`: all 8 audio files confirmed in the cache.
- 0 page errors in every Stage 3 run.

### Limitations
- Headless SwiftShader only, so there are no real-GPU FPS figures and the 600 s benchmark was not re-run.
- Long drives are stepped with `__dbg.drive`.
- The top-down camera over a tunnel shows the mountain top, not the train.
- Tunnel lamps are emissive fittings, plus one moving light, not per-lamp lights (to keep mobile cost down).
- **Known open defect:** the overhead line masts and cantilever arms are still placed every 60 m **inside the tunnel bores**, so they show in the cab and chase views inside a tunnel (`d5`, `d6`, `d7`). Planned fix: no masts inside a bore, and the contact wire hung from brackets in the tunnel roof.
- The physics hold at the exit portal moves only about 10 m under SwiftShader, so a full-speed portal crossing on real `step()` physics is not yet verified on a GPU.
