# I07 chunkGen measurements (SwiftShader, headless Chromium, same machine & day unless noted)

Budget: chunkGen <= 130.8 ms (v4.4 baseline measured in Update 01).

| Build | Scenario G chunkGen (ms, 13 chunks) |
|---|---|
| v4.4 frozen base (.cache/u2base), re-measured today | 126.2, 119.2 |
| U2 env before lattice cache (after determinism fixes) | 137.7 (full run), 141.6, 140.5, 136.5 (G only) |
| U2 env final (p_14_perf lattice cache) | **100.8** (full run, bench_u2env_final.json) |

Root cause of the overshoot: I07 adds per-vertex carving (applyCarve), sand/silt tint, valley strips and
landmarks (~+15 ms/chunk). Fix: value-noise lattice hash cache (tools/u2/p_14_perf.py), bit-identical
output (R1 chunk fingerprints unchanged before/after: -616696794/140685, -663927600/136645, 254058776/91151).
The renderer is software (SwiftShader, fps capped ~10): these numbers are NOT Android/GPU performance.
