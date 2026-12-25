# Java 26.x (26.1–26.4.1) worldgen fixtures

These fixtures verify SeedScope's `26.2`, `26.3`, and `26.4` (`26.4+`) profiles
against Mojang's official Java 25 server jars compared directly against
**Java 1.21.11** (SHA-1 `64bb6d763bed0a9f1d632ec347938594144943ed`):

- **26.1:** SHA-1 `3872a7f07a1a595e651aef8b058dfc2bb3772f46`
- **26.1.1:** SHA-1 `49c8195703ad0ba4f0a4efbccfd85a4a8ca57431`
- **26.1.2:** SHA-1 `97ccd4c0ed3f81bbb7bfacddd1090b0c56f9bc51`
- **26.2:** SHA-1 `823e2250d24b3ddac457a60c92a6a941943fcd6a`
- **26.3:** SHA-1 `33680f5f2ac32864d6d7cf5e56a705fdb3e05f4c`
- **26.4:** SHA-1 `61082a6d523bb729ae1e775a0c3c74bdee576c27`
- **26.4.1:** SHA-1 `20079a472e74225dc17f924ae69eb7710b372f58`

## Data-pack and climate-tree audit (`1.21.11` → `26.4.1`)

Running Mojang's `net.minecraft.data.Main --reports`, diffing every JSON under
`data/minecraft/worldgen/` and `data/minecraft/tags/worldgen/`, and cross-checking
live `Climate.RTree` dumps and headless Java 25 `BiomeManager.getBiome` /
`NoiseSpawnFinder` probes established:

- **`1.21.5–26.1.2` parity:**
  - `reports/biome_parameters/minecraft/overworld.json` is bit-identical across
    `1.21.5`, `1.21.11`, `26.1`, `26.1.1`, and `26.1.2` (SHA-256 prefix
    `00520f46e79300f1`, 7,593 entries, 54 biomes).
  - `reports/biome_parameters/minecraft/nether.json` is bit-identical across
    `1.21.5` through `26.4.1` (SHA-256 prefix `26188f1278c9ea2c`, 5 entries).
  - `26.1` moved Nether biome noise definitions into
    `noise/nether/{temperature,vegetation}.json` (`firstOctave: -7`,
    `shift_x/z: 0.0`), matching Cubiomes's existing Nether noise; live probes
    match `1.21.4`/`1.21.5` Overworld, Nether, and climate spawn identically.
- **`26.2` (`btree262.h`, 6-way R-tree, 9,113 nodes):**
  - Adds underground `minecraft:sulfur_caves` (+1 climate box:
    `depth [0.2, 0.9]`, `continentalness [-0.19, 0.55]`, `erosion [0.45, 1.0]`,
    `humidity [-1.0, 1.0]`, `temperature [-1.0, 1.0]`, `weirdness [-1.1, -0.85]`;
    7,594 entries, 55 biomes). Surface biomes (`Y = 64`) are unchanged.
  - Added to `has_structure/{mineshaft,ruined_portal_standard,trial_chambers}`.
- **`26.3` (`btree263.h`, 19-way R-tree, 8,018 nodes):**
  - Adds surface `minecraft:dappled_forest` by relabeling 92 `minecraft:plains`
    climate boxes (7,594 entries, 56 biomes).
  - Added to `#minecraft:is_forest` and `has_structure/trial_chambers.json`,
    but **not** `village_plains` or `pillager_outpost` (so villages and outposts
    no longer generate in those `dappled_forest` pockets).
  - Refactored `noise/*.json` and `density_function/*.json` schemas; empirically
    bit-identical on Overworld/Nether climate sampling and climate spawn.
  - Adds the `abandoned_camp` structure set (`spacing 37`, `separation 8`,
    `salt 91231127`, 18 biome variants) — deferred from SeedScope's searchable
    structure list to a follow-up.
- **`26.4` & `26.4.1` (`btree264.h`, 19-way R-tree, 8,019 nodes):**
  - `26.4` and `26.4.1` are 100% bit-identical across all worldgen data packs
    and biome parameter reports (SHA-256 prefix `affb741acee34153`, 7,595
    entries, 57 biomes).
  - Adds underground `minecraft:ice_caves` (`depth [0.2, 0.9]`,
    `continentalness [-1.05, -0.19]`, `erosion [-1.0, 1.0]`,
    `humidity [-1.0, 0.7]`, `temperature [-1.0, -0.8]`, `weirdness [0.5, 1.1]`)
    and tightens `dripstone_caves` and `sulfur_caves` `humidity` upper bound
    from `1.0` to `0.7`.
  - Added to `has_structure/{mineshaft,ruined_portal_standard,trial_chambers}`.

## Observed biome transitions (`26.1` vs `26.2` vs `26.3` vs `26.4.1`)

Verified with headless vanilla `BiomeManager.getBiome` on fresh Normal Overworld
generation state:

| Signed seed | Sample `(X, Y, Z)` | `1.21.5–26.1.2` | `26.2` | `26.3` | `26.4` & `26.4.1` |
| ---: | --- | --- | --- | --- | --- |
| `129` | `(0, -32, 0)` | `windswept_forest` | `sulfur_caves` | `sulfur_caves` | `sulfur_caves` |
| `254` | `(0, -32, 0)` | `lukewarm_ocean` | `sulfur_caves` | `sulfur_caves` | `sulfur_caves` |
| `316` | `(0, 64, 0)` | `plains` | `plains` | `dappled_forest` | `dappled_forest` |
| `383` | `(0, 64, 0)` | `plains` | `plains` | `dappled_forest` | `dappled_forest` |
| `168` | `(0, -32, 0)` | `frozen_ocean` | `frozen_ocean` | `frozen_ocean` | `ice_caves` |
| `204` | `(0, -32, 0)` | `frozen_ocean` | `frozen_ocean` | `frozen_ocean` | `ice_caves` |

## Regression parity checks (`26.1`–`26.4.1`)

- **Climate spawn:** `seed 2` → `(-31, 6)`, `seed 3` → `(0, 0)`,
  `seed 42` → `(-31, 6)`, `seed 2120` → `(0, 0)` across all `26.x` jars.
- **Nether biomes:** `seed 0` `(248, 64, 40)` → `nether_wastes`,
  `seed 11` `(-328, 64, 136)` → `soul_sand_valley`,
  `seed 200` `(8, 64, 24)` → `soul_sand_valley`,
  `seed 664` `(232, 64, -376)` → `soul_sand_valley`.
