# I07 Environment — findings log (input for docs/UPDATE-02-REPORT.md)

All measurements: headless Chromium + SwiftShader (software GL) on the sandbox. **Not Android, not a GPU.**

## Defects found & fixed (root causes)
| # | Symptom | Root cause | Fix (file) |
|---|---|---|---|
| 1 | Black flicker / 466 dark pixels in shot sequence | v4.4 crowd pool: `InstancedMesh.count` 47 > capacity 44 | `tools/u2/p_05_crowdcap.py` |
| 2 | Chunk differs after reload | smoke spawner consumed the shared chunk rng behind a preset-dependent early return | own position-seeded stream (`p_10_env.py`) |
| 3 | Chunk fingerprint differs between runs | moving road cars hashed as static content | `userData.dyn` tag, excluded from hash |
| 4 | 22 of 362k trees standing in water | `maybeWetS` early-out used the bridge s-window only; rivers crossing at 62–118° run far along the line | s-range of each channel inside the detailed band (`environment.js` planWater) |
| 5 | Reversed journey → different rivers | planWater processed segments in route order, fractions measured from the journey start | canonical candidate list (RANK, id), canonical df |
| 6 | Reversed journey → crossings / ROBs / tunnels moved | journey fractions, tunnel cap in route order, selfClear sampled from one end | `p_12_canon.py` (`_jflip/_ju`, key order, symmetric sampling) |
| 7 | Reversed journey → 2 streams / 3 ponds differ | `landscapeAt` biome tie at an exact segment midpoint (w = 0.5) picked "the next station" | id tie-break (`p_12_canon.py`) |
| 8 | Reversed journey → factories / colonies mirrored | decor built in the travel frame (along-track axis flips) | canonical frame (`frame(s, off, flip)`) |
| 9 | Reversed journey → bridge spans / truss diagonals shifted | spans subdivided from the travel start, travel-frame yaw | canonical buildBridge |
| 10 | Reversed journey → hills shifted / different noise | relief noise sampled in travel (s,l); side-hill centre measured from the journey-relative double-line centre | canonical noise, centres from the player's line |
| 11 | One rejection reshuffles all landmarks | single shared decor rng with "until count made" loop | slot-based placement, own stream per slot |
| 12 | chunkGen 137–142 ms > budget 130.8 | I07 per-vertex carve/tint/valley strips (+~15 ms) on top of v4.4 noise cost | exact lattice-hash cache (`p_14_perf.py`) → **100.8 ms**, bit-identical |

## Known, documented limitation (not hidden)
The railway layout is journey-relative by U1 design: the second main line `MAIN_DN = -5.2 m` is always on the
travel-left and the 31 corridors / 8 branches are laid per journey. Therefore on a reversed journey the
track, ballast, bridge decks (which must sit under the rails), the formation corridor (|l| <= 45 m) and the few
landmarks that yield to a corridor differ. Everything else is identical (R2a/R2b/R2c). Making the
railway layout itself direction-independent would require redesigning the U1 track system (out of scope,
U1 features must be preserved). Test R2i records the full-chunk difference as INFO.

Side effect of fix 10/vegetation: the tree-free strip on travel-right widened from 17 m to 23 m (symmetric).

## Tests
- `tests/u2/environment.js`: D1 W1 W2 W3 P1 T1 R3 R1 R2a R2b R2c E0 all PASS (+ R2i INFO) → `docs/u2/regress/environment-i07.json`
- `npm test` all PASS (6m19s) → `docs/u2/regress/npm-test-after-i07.txt`
  - obsolete assertion `10 data files loaded` (exact count) replaced by a stronger by-key check of all 10 v4.4 + 5 env files (`tests/boot.test.js`).
- Benchmark `docs/u2/bench/bench_u2env_final.json`, notes `docs/u2/bench/chunkgen-notes.md`.
- Shots `docs/u2/after-env/` (15, re-shot after the determinism fixes). TODO: reframe the industrial shot on the steelworks.

## To check later
- 3 white circles in the cab view (lamps) → I09.
- U1 suites (drive, timetable, camera, journey, settings) all PASS after I07 (18m09s) → docs/u2/regress/test-u1-after-i07.txt
