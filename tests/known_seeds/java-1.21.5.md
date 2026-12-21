# Java 1.21.5+ (1.21.5–1.21.11) worldgen fixtures

These fixtures verify SeedScope's `1.21.5` profile against Mojang's official
server jars for both **Java 1.21.5** (SHA-1 `e6ec2f64e6080b9b5d9b471b291c33cc7f509733`)
and **Java 1.21.11** (SHA-1 `64bb6d763bed0a9f1d632ec347938594144943ed`), compared
directly against **Java 1.21.4** (SHA-1 `4707d00eb834b446575d89a61a11b5d548d8c001`).

## Data-pack and climate-tree audit (1.21.4 → 1.21.5 → 1.21.11)

Running Mojang's `net.minecraft.data.Main --reports` and diffing every JSON
under `data/minecraft/worldgen/structure_set/`, `data/minecraft/worldgen/structure/`,
and `data/minecraft/tags/worldgen/biome/has_structure/` established:

- **1.21.5 → 1.21.11 parity:**
  - `reports/biome_parameters/minecraft/overworld.json` is bit-for-bit identical
    (SHA-256 prefix `00520F46E79300F1`, 3,498,040 bytes, 7,593 entries).
  - `reports/biome_parameters/minecraft/nether.json` is bit-for-bit identical
    (SHA-256 prefix `26188F1278C9EA2C`, 1,350 bytes).
  - Every `worldgen/structure_set/*`, `worldgen/structure/*`, and
    `tags/worldgen/biome/has_structure/*` JSON is identical.
- **1.21.4 → 1.21.5 changes:**
  1. **Pale Garden climate expansion (`25w02a`):** Exactly 20 of 7,593 Overworld
     parameter entries changed from `minecraft:dark_forest` to
     `minecraft:pale_garden` with identical 6D parameter boxes (expanding
     `pale_garden` weirdness from `[2666, IMAX]` to `[IMIN, IMAX]`). All 20
     changed leaves in `oracle/cubiomes/tables/btree215.h` match the vanilla
     6D climate boxes exactly.
  2. **Woodland Mansions in Pale Gardens:** `tags/worldgen/biome/has_structure/woodland_mansion.json`
     changed from `["minecraft:dark_forest"]` to
     `["minecraft:dark_forest", "minecraft:pale_garden"]`. SeedScope patches
     `isViableFeatureBiome(Mansion)` in `oracle/cubiomes/finders.c` for
     `mc >= MC_1_21_5` accordingly.

## Observed biome differences (1.21.4 vs 1.21.5 & 1.21.11)

Verified with headless vanilla `BiomeManager.getBiome` at `(0, 64, 0)` on fresh
Normal Overworld generation state:

| Signed seed | Sample `(X, Y, Z)` | Java 1.21.4 | Java 1.21.5 | Java 1.21.11 |
| ---: | --- | --- | --- | --- |
| `428` | `(0, 64, 0)` | `minecraft:pale_garden` | `minecraft:pale_garden` | `minecraft:pale_garden` |
| `1155` | `(0, 64, 0)` | `minecraft:dark_forest` | `minecraft:pale_garden` | `minecraft:pale_garden` |
| `1960` | `(0, 64, 0)` | `minecraft:dark_forest` | `minecraft:pale_garden` | `minecraft:pale_garden` |

## Observed Woodland Mansion starts (positive & rejected)

Verified with headless vanilla `ChunkGenerator.createStructures` on
`woodland_mansions` (spacing 80, separation 20, triangular spread, salt
`10387319`):

| Case | Signed seed | Region `(X, Z)` | Candidate chunk `(X, Z)` | Vanilla biome sample `(X, Y, Z)` | 1.21.4 start | 1.21.5 & 1.21.11 start |
| --- | ---: | --- | --- | --- | --- | --- |
| Pale Garden mansion | `34` | `(0, 2)` | `[38, 186]` | `(615, 95, 2983)`, `pale_garden` | Absent | `minecraft:mansion` |
| Rejected candidate | `34` | `(0, 0)` | `[17, 57]` | `(279, 68, 919)`, `snowy_taiga` | Absent | Absent |

## Regression parity checks (1.21.5 & 1.21.11)

Both `1.21.5` and `1.21.11` matched `1.21.4` identically on:

- **Swamp huts (`seed 2120`):** `(-1, -1)` chunk `[-13, -25]` (`swamp`,
  present), `(0, -1)` chunk `[0, -21]` (`swamp`, present), and `(-1, 0)` chunk
  `[-32, 2]` (`plains`, absent).
- **Climate spawn (`seed 2`):** `climate=(-31, 6)`, estimated chunk center
  `(-24, 8)`.
- **Villages (`seed 2`):** `(-1, 0)` `[-26, 15]` `village_plains`, `(0, -1)`
  `[16, -27]` `village_snowy`, `(0, 1)` `[18, 47]` `village_taiga`, `(-2, -1)`
  `[-55, -28]` `village_plains`, and `(1, -1)` `[59, -20]` `village_snowy`.
