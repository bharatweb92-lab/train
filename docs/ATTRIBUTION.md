# Asset Attribution & Licenses

| Component | Source | License |
|---|---|---|
| Three.js r128 (`core/vendor/three.r128.min.js`) | https://github.com/mrdoob/three.js — bundled verbatim with its original banner (`Copyright 2010-2021 Three.js Authors`, `SPDX-License-Identifier: MIT`) | MIT |
| Game code, HTML, CSS, generated world, procedural textures & geometry, audio synthesis | This project (Bharat Rail 3D; evolved from the original community-provided single-file build with documented attribution to the original upload) | MIT |
| PWA icons (`icons/*.png`) | Generated for this project (SVG → PNG) | MIT |
| Data files (`data/*.json`) | Extracted from this project's own game data; all station names, layouts and operations are fictionalised game content, not real infrastructure data | MIT |
| Fonts | System font stack (no webfont downloads) | n/a |
| Audio | 100% synthesised at runtime via Web Audio API (noise beds, oscillators, envelopes); no samples | MIT |
| External models/textures | **None** — the renderer uses procedural geometry and canvas textures only. `AssetManager` supports GLTF/texture loading with procedural fallbacks for future approved assets. | — |

No analytics, tracking, fonts-from-CDN, or any other network resources are used. The game runs fully offline once cached.
