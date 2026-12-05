# Structure-count feasibility probe

This probe evaluates bounded circular structure counting for Overworld
**villages** across SeedScope's verified Java profiles (`1.21.1` / `MC_1_21_1`
and `1.21.4` / `MC_1_21_WD`). It distinguishes cheap geometry-only candidate
placements from Cubiomes biome-confirmed placements, verifies tight circular
region bounds against an independent wider Cubiomes enumeration, and measures
single-worker feasibility for full counts and minimum-count thresholds.

## Structure choice and placement model

Overworld **Village** (`StructureType::Village`) is supported by vendored
Cubiomes for both Java 1.21.1 and 1.21.4 with identical linear random-spread
parameters:

- **Spacing:** `34` chunks (`544` blocks per placement region)
- **Chunk range:** `26` chunks (`separation = 8` chunks)
- **Salt:** `10387312`

Choosing Village exercises SeedScope's generic `StructureConfig` and
`get_structure_chunk` placement math at a non-32 region spacing while producing
a realistic gap between candidate and biome-confirmed counts (~24% confirmation
rate across tested windows). At startup the probe checks Cubiomes'
`struct2str` and `getStructureConfig` for both Java profiles to confirm the
parameters match.

## Candidate versus biome-confirmed placement

- **Candidate placement:** every region placement computed by
  `mc_seed_finder::placement::get_structure_chunk` whose chunk center
  `(chunk_x * 16 + 8, chunk_z * 16 + 8)` lies inside the inclusive horizontal
  circle `(x - target_x)^2 + (z - target_z)^2 <= radius^2`. Candidate counting
  uses only lower-48-bit LCG geometry and provides an exact upper bound on the
  confirmed count.
- **Biome-confirmed placement:** the subset of in-circle candidates for which
  Cubiomes returns `isViableStructurePos(Village, g, chunk_x * 16, chunk_z * 16, 0) != 0`.
  For Java 1.18+ Overworld villages, Cubiomes checks the five village biome
  variants (`plains`/`meadow`, `desert`, `savanna`, `taiga`, `snowy_plains`) at
  the start-piece center using `getVariant`.

## Bounded circular count versus independent wider enumeration

In region `r`, valid village chunk centers lie within
`[r * 544 + 8, r * 544 + 408]`. A region can intersect the horizontal interval
`[target - radius, target + radius]` only when:

```text
r_min = ceil((target - radius - 408) / 544)
r_max = floor((target + radius - 8) / 544)
```

When `r_min > r_max` (for example, origin `(0, 0)` with radius `7`, which lies
inside the `(-136, 8)` dead zone between regions `-1` and `0`), the bounded
range is empty and visits zero regions.

The independent reference widens the conservative region box
`[floor((target - radius) / 544), floor((target + radius) / 544)]` by `±3`
regions on every side and calls Cubiomes' `getStructurePos` directly. It shifts
Cubiomes' chunk-origin `Pos` by `(+8, +8)` to chunk centers, applies the same
inclusive circle test, and runs `isViableStructurePos`. Both paths must match on
every ordered candidate list, every ordered confirmed list, and every threshold
decision.

## Run on Windows

Run from the repository root using the native build prerequisites:

```powershell
cargo build --release --locked
rustc --edition 2021 -C opt-level=3 -C lto=fat -L dependency=target/release/deps --extern mc_seed_finder=target/release/libmc_seed_finder.rlib -o target/structure-count.exe spikes/structure-count/coverage.rs
./target/structure-count.exe
```

## Fixtures

All fixtures below matched identically between bounded enumeration and
independent wider enumeration on both Java 1.21.1 and Java 1.21.4 (1.21.4's
`pale_garden` addition splits `dark_forest`, which is not a village biome).

| Case | Signed seed | Target (X, Z) | Radius | Candidates | Confirmed | Purpose |
| --- | ---: | --- | ---: | ---: | ---: | --- |
| Zero confirmed | `6` | `(0, 0)` | 1024 | 12 | 0 | Demonstrates candidate-only counting fails when no candidate biome is viable. |
| High confirmed | `71` | `(0, 0)` | 1024 | 11 | 7 | Contrasts dense confirmed clusters against rejected candidates in the same circle. |
| Known double-hut seed | `2120` | `(0, 0)` | 1024 | 11 | 1 | Cross-checks an existing SeedScope reference seed. |
| Known quad-hut seed | `54382` | `(0, 0)` | 1024 | 10 | 2 | Cross-checks an existing SeedScope quad-hut seed. |
| Whole-block boundary 1 | `0` | `(0, 0)` | 953 / 954 | 9 / 10 | 0 / 1 | Confirmed village at region `(1, 1)`, chunk `(38, 45)`, center `(616, 728)` has `d^2 = 909,440` (`953^2 < d^2 < 954^2`). |
| Whole-block boundary 2 | `0` | `(0, 0)` | 992 / 993 | 10 / 11 | 1 / 2 | Second confirmed village at region `(0, 1)`, chunk `(17, 59)`, center `(280, 952)` has `d^2 = 984,704` (`992^2 < d^2 < 993^2`). |
| Exact equality edge | `2120` | `(24, -280)` | 479 / 480 | 1 / 2 | 0 / 1 | Confirmed village at region `(-1, -1)`, chunk `(-29, -18)`, center `(-456, -280)` has `dx = -480, dz = 0`, `d^2 = 230,400 = 480^2` (verifies inclusive `<=`). |
| Dead-zone empty bound | `0` | `(0, 0)` | 7 | 0 | 0 | Tight region range is empty (`0` regions); wider `±3` box (`49` regions) agrees. |
| Off-origin target | `257` | `(4000, 3920)` | 1024 | 11 | 1 | Large positive off-origin region translation. |
| Negative fractional target | `24469` | `(-590.5, 308.25)` | 1024 | 11 | 1 | Negative and fractional target coordinates matching roadmap benchmarks. |
| Precision negative seed | `-9007199254754573` | `(0, 0)` | 1024 | 10 | 1 | Signed 64-bit seed beyond 53-bit `f64` integer precision. |
| Signed endpoint `i64::MIN` | `-9223372036854775808` | `(0, 0)` | 1024 | 11 | 1 | Minimum signed 64-bit seed; Rust `i64` matches Cubiomes `uint64_t`. |
| Signed endpoint `i64::MAX` | `9223372036854775807` | `(0, 0)` | 1024 | 13 | 5 | Maximum signed 64-bit seed. |

The probe also verifies 100-seed windows at both signed 64-bit endpoints around
origin with `radius = 1024`: `i64::MIN` (`+100` seeds: `1,113` candidates,
`277` confirmed) and `i64::MAX - 99` (`+100` seeds: `1,168` candidates, `329`
confirmed), with zero mismatches between bounded and wider enumeration.

## Feasibility measurements

One worker on Windows (AMD Ryzen 7 5700X), release build (`-C opt-level=3 -C lto=fat`),
around origin `(0, 0)`. Both Java profiles produced identical counts and
matching seed sets.

| Java version | Workload (`start + count`, `r`, `min_count`) | Regions (tight vs wide) | Candidates / Confirmed | `cand >= min` / `conf >= min` | Wider ref | Bounded full | Threshold pruned | Pruned calls (`applySeed` / `viability`) |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | --- |
| 1.21.1 | `0 + 10,000`, `r=512`, `min=4` | 4 vs 64 | 30,449 / 7,429 | 2,906 / 30 | 691.2 ms | 683.8 ms | 121.8 ms | 2,906 / 3,934 |
| 1.21.4 | `0 + 10,000`, `r=512`, `min=4` | 4 vs 64 | 30,449 / 7,429 | 2,906 / 30 | 687.5 ms | 675.7 ms | 122.4 ms | 2,906 / 3,934 |
| 1.21.1 | `0 + 2,000`, `r=1024`, `min=6` | 16 vs 100 | 22,993 / 5,529 | 2,000 / 164 | 390.9 ms | 387.1 ms | 301.0 ms | 2,000 / 16,734 |
| 1.21.4 | `0 + 2,000`, `r=1024`, `min=6` | 16 vs 100 | 22,993 / 5,529 | 2,000 / 164 | 392.4 ms | 391.6 ms | 296.2 ms | 2,000 / 16,734 |

### Architectural takeaways

- **Biome confirmation dominates runtime:** pure LCG region placement is cheap
  compared to `applySeed` and `isViableStructurePos`, so full bounded counts
  and full wider counts take almost the same wall time (~68–196 µs/seed across
  `r = 512..1024`).
- **Candidate-count gating and early exit scale with selectivity:** when
  `min_count` exceeds the candidate count for most seeds (`r = 512, min = 4`),
  rejecting seeds before `applySeed` plus early stopping once `confirmed >= min`
  or `confirmed + remaining < min` cuts `applySeed` calls by 70.9%, viability
  calls by 87.1%, and wall time by **5.6×** (~82,000 seeds/s on one worker).
- **Broad or low-threshold queries stay biome-bound:** when every seed has at
  least `min_count` candidates (`r = 1024, min = 6`), early exit still trims
  viability calls by 27.2% (~24% faster), but every seed still initializes the
  biome generator. In production recipes, broad structure-count filters should
  run after cheaper geometry or point-biome gates, mirroring the nearby-biome
  pipeline.

## Limitations

1. **Cubiomes biome model only, not full vanilla structure generation:**
   `isViableStructurePos(Village, ...)` evaluates Cubiomes' `getVariant`
   start-piece center biome at fixed quart `Y = 319 >> 2`. It does not simulate
   vanilla's `WORLD_SURFACE_WG` terrain height lookup, jigsaw piece placement,
   or terrain-based rejection.
2. **Pending vanilla server jar verification:** `tests/known_seeds/` currently
   verifies Mojang 1.21.1 and 1.21.4 server starts for `Swamp_Hut` and Y=64
   point biomes only. Representative village starts from these fixtures should
   be verified against both official server jars before exposing village-count
   conditions in the CLI, API, or web UI.
3. **Chunk-center reference point:** horizontal circular distance is measured
   to each structure's start chunk center `(chunk_x * 16 + 8, chunk_z * 16 + 8)`
   to stay consistent with SeedScope's existing placement convention. An
   in-game village extends across multiple chunks around its meeting point.
4. **Quadratic candidate growth with radius:** the expected in-circle candidate
   count grows as `~π R^2 / 544^2`. Large radii without a tight candidate gate
   increase per-seed biome checks proportionally and need bounded batching in
   interactive searches.
5. **Fixed Overworld targets only:** this probe evaluates fixed origin and
   custom Overworld coordinates. Supporting `estimated_spawn` targets would
   require a widened origin prefilter (`radius + 2,576` blocks, analogous to
   `spikes/estimated-spawn/`), which is outside this spike.
6. **Linear random-spread Overworld structure only:** structures with
   triangular spread (`Monument`, `Mansion`), per-attempt probability or
   cross-structure exclusion (`Outpost`), or chunk-level placement
   (`Mineshaft`, `Treasure`) require distinct candidate-generation logic beyond
   `get_structure_chunk`.
