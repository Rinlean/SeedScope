# Terrain Measurement Fixtures

These fixtures verify SeedScope's Overworld surface-height provider across Java **1.21.1** and **1.21.4** in both the native Rust engine (`cargo test --locked`, loopback API, CLI) and browser WASM (`ABI v12`, `scripts/verify-wasm-parity.mjs`).

## Height convention, sampling grid, and flatness formula

- **Surface-height provider:** Vendored Cubiomes `mapApproxHeight` (`oracle/cubiomes/generator.c`, `MC_1_21_1` and `MC_1_21_WD`), which evaluates `sampleBiomeNoise(&g->bn, np, qx, 0, qz, 0, 0)` and returns `np[NP_DEPTH] / 76.0` in absolute Overworld block `Y` coordinates (sea level ≈ `Y=63`, oceans `< 63`, plains `~64–75`, mountains `> 100`).
- **Approximation scope (unverified world gap):** `mapApproxHeight` is a spline-based Overworld climate-noise surface estimate; it does not model 3D density caves, overhangs, aquifers, or trees. Live generated-world error logs against Minecraft Java 1.21.1/1.21.4 worlds remain to be recorded when in-game checks are run.
- **Sampling grid (`elevation`, `flatness`):** 1:4 quart-block coordinates `(qx, qz)` covering every quart cell whose block center `(qx * 4 + 2, qz * 4 + 2)` falls inside the inclusive circle `(cx - tx)^2 + (cz - tz)^2 <= radius^2` around the floored Overworld target `(tx, tz)` (radius `4..=128` blocks), always including the target's own quart cell `(tx.div_euclid(4), tz.div_euclid(4))`.
- **Point height (`height`):** Approximate surface height at the target quart cell `(tx.div_euclid(4), tz.div_euclid(4))`, passing when `min_y <= y <= max_y` (`-64..=320`).
- **Median elevation (`elevation`):** Median of the sorted (`f32::total_cmp`) quart-grid surface heights inside the sampling circle, passing when `min_y <= median <= max_y` (`-64..=320`).
- **Flatness (`flatness`):** Elevation spread `spread = max_y - min_y` (in blocks) across the sampling circle, passing when `spread <= max_spread` (`0..=384`).
- **Nether:** Unsupported (`mapApproxHeight` returns constant `127` in `DIM_NETHER`); Nether terrain rows are rejected before scanning.

## Coast, Mountain, and Plains Fixtures (Seed `0`, Radius `32`)

Identical across Java **1.21.1** and **1.21.4**, native Rust and browser WASM (`ABI v12`):

| Terrain sample | Target `(X, Z)` | Point height | Median | Min | Max | Spread | Samples |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Coast (`beach`) | `(-12800, -11136)` | `64.83` (`64.82895`) | `63.89` (`63.888157`) | `49.50` | `66.41` | `16.91` (`16.907898`) | `208` |
| Mountain (`frozen_peaks`) | `(-12544, -7040)` | `196.42` (`196.42105`) | `194.63` (`194.63158`) | `183.47` | `196.87` | `13.39` (`13.394745`) | `208` |
| Plains (`plains`) | `(-12800, -9088)` | `66.34` (`66.3421`) | `66.19` (`66.19079`) | `64.14` | `67.97` | `3.83` (`3.828949`) | `208` |

## Exact Integer Boundary Fixtures (Seed `0`, Radius `4`)

- `(-398, -118)`: point height `= 66.00`, median `= 66.00` (passes `min_y=66, max_y=66`; rejects `min_y=67` or `max_y=65`).
- `(-398, 226)`: spread `= 4.00` (passes `max_spread=4`; rejects `max_spread=3`).
- `(-18544, 0)`: spread `= 2.0000038` (rejects `max_spread=2`; Inspector expands precision beyond 2 decimals so the boundary miss is never obscured as `2.00`).
