# Phase I — tests, optimisation and final regression (UPDATE-02)

All numbers come from headless Chromium + **SwiftShader** (software WebGL) in the 2-CPU / 2 GB sandbox.
The frame rate is capped at about 10 fps there, so **fps is not a useful measure**. Draw calls, triangles, heap and CPU ms are
compared instead. **None of this is an Android or GPU measurement.**

## 1. Profiling (before Phase I, `bench/bench_u2preI.*`)
- The CPU side is cheap: about 0.4 ms of game script per frame outside chunk generation. The cost is in **draw calls**.
- Census of the busiest scene (H, busy junction + AI): **922 calls**. World chunk meshes are the largest group. The next
  group is the procedural rolling stock: every coach part with its own colour material was a separate draw call.
- Chunk generation was already inside budget after I07 (94 ms vs the v4.4 budget of 130.8 ms), see `bench/chunkgen-notes.md`.

## 2. Optimisation: colour-part merge for rolling stock (`core/u2/rolling-stock.js`)
- Parts whose material differs only in colour, and that share the same shading model and parameters, are merged into **one mesh**.
  - Shading model: Lambert; Phong with the same shininess and specular; Standard with the same metalness and roughness.
  - The merged mesh uses per-vertex colour and a white clone of that material, so the shading is the same.
- Textured, emissive, transparent and basic materials (lamps, markers, tail lamps) stay separate.
- Parts hidden in the cab view merge only among themselves, so `cabHide` still works.
- The shared game materials are never modified.
- Kill switch for A/B comparison: `?u2nomerge=1`.
- **Visual check:** A/B screenshots are pixel-identical apart from a toast message.

**Vehicle draw calls per rake** (`tests/u2/rake-draws.js` → `bench/rake-draws.json`, frustum count of rake vehicles):

| Train | Vehicles | No merge | Merge | Change |
|---|---|---|---|---|
| WAP-4 + ICF | 17 | 270 | 201 | −26 % |
| Rajdhani | 16 | 280 | 200 | −29 % |
| WAG-9 freight | 21 | 307 | 202 | −34 % |

## 3. Whole-scene benchmark (`tests/benchmark.js`, 10 s per scenario)

| Scenario | v4.4 draws | U2 before Phase I | **U2 final** | v4.4 tris | U2 final tris | v4.4 heap MB | U2 final heap MB |
|---|---|---|---|---|---|---|---|
| A Countryside | 239 | 255 | **253** | 1.72 M | 1.61 M | 68.9 | 73.1 |
| B Forest corridor | 1304 | 957 | **888** | 0.43 M | 0.46 M | 64.8 | 64.8 |
| C Industrial | 712 | 621 | **619** | 0.63 M | 0.77 M | 73.1 | 77.6 |
| D Large station | 706 | 485 | **473** | 0.67 M | 0.75 M | 68.9 | 73.1 |
| E Night | 242 | 258 | **256** | 1.72 M | 1.61 M | 68.9 | 73.1 |
| F Monsoon | 240 | 256 | **254** | 1.72 M | 1.61 M | 68.9 | 73.1 |
| H Busy junction + AI | 732 | 768 | **756** | 0.97 M | 1.02 M | 110.6 | 110.6 |
| I Cab interior | 643 | 580 | **578** | 0.67 M | 0.74 M | 68.9 | 73.1 |
| G Streaming chunkGen | 130.8 ms | 94.1 ms | **93.8 ms** | | | 104 → 104 | 110.6 → 110.6 (flat) |

- v4.4 is `docs/u1/bench/bench_u1new.json`. U2 numbers are in `bench/bench_u2preI.*` and `bench/bench_u2final.*`.
- **Honest reading:** the merge saves 26–34 % of the *rake* draw calls, but only **about 1–7 % of whole-scene draws**. World chunks dominate.
- Compared with v4.4, Update-02 adds content (procedural stock, AI LOD rakes, interiors) and still ends with fewer or similar draws in most
  scenes. The large drops in B, C and D come from I07 instancing. Open-country A, E and F carry **+14 draws** for the new stock and water.
  H is **+24 draws**.
- Heap is +4 to +5 MB in most scenes and flat during streaming (no leak over 13 chunks).

## 4. Walk mode cost (added after Phase H, see `PhaseH-free-camera.md` §6)
- The first version raycast every scene mesh for the ground: **8.86 ms per frame**. Most of that was route-wide merged meshes, about 688 K triangles.
- Fixed with a nearby-candidate cache, rebuilt every 8 m or 1.5 s. The cache skips:
  - huge meshes (radius > 2000 m) and fine terrain, which come from the analytic height
  - vehicles, instanced meshes, transparent meshes and lines
- The track bed is analytic (`trackBedY`).
- Result: **0.4–0.66 ms per frame** (freecam test W2: 0.40 ms).

## 5. Final regression (after all changes, SW `br3d-v56`) — `docs/u2/final/`

| Suite | Result | Log |
|---|---|---|
| `npm test` (boot 17 files, data-validate, save, offline, streaming) | EXIT 0 | `npm-test.txt` |
| U1 drive (thr, vcd) | ALL PASS, 55 PASS | `u1-drive.txt` |
| U1 timetable | ALL PASS | `u1-timetable.txt` |
| U1 camera (12 views) | ALL PASS | `u1-camera.txt` |
| U1 journey | ALL PASS | `u1-journey.txt` |
| U1 settings | ALL PASS | `u1-settings.txt` |
| U2 environment | ALL PASS (12) | `u2-environment.txt` |
| U2 interiors (wap4, vande, steam, wag9; one train per run) | 0 fails, 63 PASS (17 + 17 + 17 + 12) | `u2-interiors.txt`, `interiors.json` |
| U2 traffic (480 min) | ALL PASS | `u2-traffic.txt` |
| U2 timetable / station chart (360 min) | ALL PASS | `u2-timetable.txt` |
| U2 free camera incl. Walk W1–W5 | ALL PASS | `u2-freecam.txt` |
| U2 builder (after merge) | ALL PASS | `../regress/builder-after-merge.txt` |

**About the first U1 drive / timetable failure:** the first final run started several U1 suites in one shell call, about 30 minutes in total.
The sandbox ran out of resources and froze: load average 22, Chromium "Target crashed" and a 120 s boot timeout. **No assertion
failed.** Re-run one suite per call on a recovered sandbox, both pass, unchanged. The test run procedure now uses one suite per call.

## 6. Test changes in Phase I
- New `tests/u2/rake-draws.js` (A/B draw count). `renderer.info` is unreliable for A/B because it counts only the last pass.
- `tests/u2/freecam.js` gained checks W1–W5 for Walk mode (W5, drag to look, was added after a user-reported bug). The step/wall test builds its own floor and boxes, so it does not depend on the yard.
- The interiors test is run per train because the full 4-train run is longer than the 20-minute sandbox command limit. The test itself is unchanged.
