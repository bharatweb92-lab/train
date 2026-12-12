# Rolling-stock models — provenance & licence (UPDATE-02)

All locomotive, coach, multiple-unit and wagon exteriors in Bharat Rail 3D v4.5 are **original procedural
geometry** generated at runtime by `core/u2/rolling-stock.js` from the catalogue `data/rolling-stock.json`
(manifest: the `assets[]` array — one entry per stock id with type, licence, author and fallback).

- No third-party meshes, textures or GLB files are used or downloaded; nothing is hotlinked
  (`core/u2/stock-validate.js` rejects remote asset URLs).
- Liveries are simplified colour schemes drawn on canvas; vehicle numbers and codes are fictional.
- Lengths are the game's compressed v4.4 lengths (loco 18 m, coach 16.5 m, wagon 14.5 m) so platform fit
  and stop zones are unchanged; shapes are broad likenesses (box-cab / three-phase / streamlined electric,
  hood diesels, ICF / LHB coaches, BOXN / BCN / BLC / BTPN / BRN wagons), not engineering replicas.
- Fallback: if a model cannot be built, the v4.4 box builder is used for that vehicle (counted in
  `__dbg.stockInfo().fallbacks`), so a missing or broken model never crashes the game.

Licence: same as the project source (original work of the Bharat Rail 3D project).
