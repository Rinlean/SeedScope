# Java 1.21.4 swamp hut fixtures

These fixtures use Mojang's [Java 1.21.4 server jar][server], SHA-1
`4707d00eb834b446575d89a61a11b5d548d8c001`. The [release metadata][metadata]
lists the jar and the official server mappings for the methods called by
[VanillaHutStarts.java](VanillaHutStarts.java).

## Placement and biome rules

- `data/minecraft/worldgen/structure_set/swamp_huts.json` defines one
  `minecraft:swamp_hut` entry of weight 1. Its random-spread placement uses
  spacing 32 chunks, separation 8 chunks, and salt 14357620. Vanilla decodes
  the omitted spread type as `linear`. It floors the input chunk coordinates
  to a region, seeds the legacy RNG with
  `worldSeed + regionX * 341873128712 + regionZ * 132897987541 + salt`,
  then takes two successive `nextInt(24)` draws for X and Z.
- [Rust's config](../../src/structures/mod.rs) stores spacing 32, offset
  range 24, and the same salt. [Rust placement](../../src/placement/mod.rs)
  takes region coordinates and uses the same seed formula and draws.
  [Cubiomes](../../oracle/cubiomes/finders.c) uses the same placement values
  for `Swamp_Hut` under the vendored `MC_1_21_WD` profile.
- `data/minecraft/worldgen/structure/swamp_hut.json` uses the tag
  `#minecraft:has_structure/swamp_hut`. The corresponding biome tag contains
  only `minecraft:swamp`. Cubiomes also allows only swamp.
- Vanilla uses the chunk center and `WORLD_SURFACE_WG` to pick the generation
  point, then checks the noise biome there. Cubiomes uses the same X/Z quart
  coordinates and a fixed Y quart of 79 (`319 >> 2`). The fixture outcomes
  agree at the chunks below despite the different sampling heights.

## Observed structure starts

Each seed used fresh vanilla Normal Overworld generation state, the built-in
vanilla data pack, structures enabled, bonus chest disabled, and build heights
from -64 inclusive to 320 exclusive. The probe runs Mojang's structure-start
stage on fresh chunks and serializes valid starts to SNBT. This headless check
covers structure starts. Full chunk decoration and in-game inspection were
outside this run.

Every present start serialized as `id:"minecraft:swamp_hut"` with the listed
`ChunkX`, `ChunkZ`, and one `minecraft:tesh` child. The rejected candidate
had no valid start. Rust placement and the current Cubiomes viability check
agreed with all 11 rows.

| Case | Signed seed | Region (X, Z) | Candidate chunk (X, Z) | Vanilla biome sample (X, Y, Z) | Start |
| --- | ---: | --- | --- | --- | --- |
| Origin double | `2120` | (-1, -1) | (-13, -25) | (-200, 62, -392), swamp | Present |
| Origin double | `2120` | (0, -1) | (0, -21) | (8, 62, -328), swamp | Present |
| Rejected candidate | `2120` | (-1, 0) | (-32, 2) | (-504, 63, 40), plains | Absent |
| Origin quad | `54382` | (-1, 0) | (-12, 10) | (-184, 64, 168), swamp | Present |
| Origin quad | `54382` | (-1, 1) | (-12, 36) | (-184, 62, 584), swamp | Present |
| Origin quad | `54382` | (0, 0) | (4, 10) | (72, 62, 168), swamp | Present |
| Origin quad | `54382` | (0, 1) | (1, 37) | (24, 62, 600), swamp | Present |
| Off-origin double | `257` | (7, 7) | (242, 244) | (3880, 64, 3912), swamp | Present |
| Off-origin double | `257` | (8, 7) | (257, 245) | (4120, 65, 3928), swamp | Present |
| Precision-sensitive double | `-9007199254754573` | (-1, -1) | (-9, -29) | (-136, 67, -456), swamp | Present |
| Precision-sensitive double | `-9007199254754573` | (0, -1) | (5, -27) | (88, 63, -424), swamp | Present |

The origin doubles use target (0, 0), target radius 512, and hut radius 128
blocks. Their midpoints are (-96, -360) and (-24, -440), respectively.
The quad uses target (0, 0), target radius 512, and hut radius 256. Its
centroid is (-68, 380). The off-origin double uses target (4000, 3920),
target radius 16, and hut radius 128. Its midpoint equals the target.

## Cluster center biomes

The same server release's `BiomeManager.getBiome` confirmed these block-biome
samples at Y=64 using fresh vanilla Overworld generation state.

| Signed seed | Center sample (X, Y, Z) | Vanilla biome |
| ---: | --- | --- |
| `257` | (4000, 64, 3920) | `minecraft:swamp` |
| `24469` | (448, 64, -80) | `minecraft:swamp` |
| `24469` | (488, 64, 24) | `minecraft:forest` |
| `54382` | (-68, 64, 380) | `minecraft:swamp` |

Seed `24469` has two viable hut pairs in the default origin recipe. Its
first pair is [(376, 8), (520, -168)]. A forest center condition skips that
pair and selects [(376, 8), (600, 40)].

## Target biome samples

The block sampler also verified these independent target and center cases.

| Seed | Block (X, Y, Z) | Role | Vanilla biome |
| ---: | --- | --- | --- |
| `24469` | (0, 64, 0) | Origin target | `minecraft:ocean` |
| `2491` | (0, 64, 0) | Origin of the estimated-spawn prefilter | `minecraft:ocean` |
| `2491` | (536, 64, 392) | Estimated-spawn target | `minecraft:birch_forest` |
| `2491` | (784, 64, 432) | Candidate AFK point | `minecraft:swamp` |

## Overworld village starts

`data/minecraft/worldgen/structure_set/villages.json` uses linear random-spread
placement with spacing 34 chunks, separation 8 chunks (chunk range 26), and salt
`10387312`, selecting among `village_plains` (`plains`, `meadow`),
`village_desert` (`desert`), `village_savanna` (`savanna`), `village_snowy`
(`snowy_plains`), and `village_taiga` (`taiga`).

Running `VanillaHutStarts --villages` on fresh Normal Overworld chunks confirmed
all 34 checked candidate regions across seeds `0`, `6`, `71`, `257`, `2120`,
`54382`, and `-9007199254754573`, matching SeedScope's placement math and
Cubiomes' `isViableStructurePos(Village, ...)` check on every row. Representative
rows:

| Case | Signed seed | Region (X, Z) | Candidate chunk (X, Z) | Vanilla biome sample (X, Y, Z) | Start |
| --- | ---: | --- | --- | --- | --- |
| Boundary village 1 | `0` | (1, 1) | (38, 45) | (604, 73, 724), `savanna` | `minecraft:village_savanna` |
| Boundary village 2 | `0` | (0, 1) | (17, 59) | (267, 68, 939), `plains` | `minecraft:village_plains` |
| Rejected candidate | `0` | (0, 0) | (15, 2) | (235, 64, 36), `forest` | Absent |
| Exact edge (`r=480`) | `2120` | (-1, -1) | (-29, -18) | (-468, 64, -292), `plains` | `minecraft:village_plains` |
| Rejected double-hut seed | `2120` | (0, 0) | (14, 19) | (219, 64, 308), `old_growth_birch_forest` | Absent |
| Zero-confirmed seed | `6` | (-2, -1) | (-43, -28) | (-692, 63, -443), `ocean` | Absent |
| Snowy cluster | `71` | (0, -2) | (25, -60) | (405, 87, -956), `snowy_plains` | `minecraft:village_snowy` |
| Snowy cluster | `71` | (0, -1) | (25, -19) | (405, 69, -300), `snowy_plains` | `minecraft:village_snowy` |
| Snowy cluster | `71` | (1, -1) | (55, -12) | (885, 65, -188), `snowy_plains` | `minecraft:village_snowy` |
| Snowy cluster | `71` | (1, 0) | (37, 5) | (595, 63, 77), `snowy_plains` | `minecraft:village_snowy` |
| High-confirmed plains | `71` | (-2, 0) | (-61, 4) | (-980, 64, 59), `plains` | `minecraft:village_plains` |
| Quad-hut seed | `54382` | (0, -1) | (23, -21) | (363, 65, -341), `plains` | `minecraft:village_plains` |
| Quad-hut seed | `54382` | (0, 1) | (22, 47) | (347, 69, 747), `plains` | `minecraft:village_plains` |
| Quad-hut rejected | `54382` | (-2, -1) | (-62, -21) | (-996, 69, -340), `sunflower_plains` | Absent |
| Off-origin meadow | `257` | (7, 5) | (260, 189) | (4156, 135, 3028), `meadow` | `minecraft:village_plains` |
| Precision 64-bit seed | `-9007199254754573` | (-1, 0) | (-11, 9) | (-172, 73, 140), `plains` | `minecraft:village_plains` |

### Seed 2 villages near estimated spawn

Checked on 20 December 2026 across all 16 candidate regions in `[-2..1] × [-2..1]`
with `VanillaHutStarts --spawn-climate 2` and `VanillaHutStarts --villages 2`
(identical on Java 1.21.4 and 1.21.1). Climate spawn is `(-31, 6)`, giving
estimated spawn chunk center `(-24, 8)`. A saved Normal Overworld created by
the official 1.21.4 dedicated server (`DataVersion 4189`; identical on 1.21.1,
`DataVersion 3955`) set actual world spawn to `(-32, 66, 0)`.

| Role relative to `(-24, 8)` | Region (X, Z) | Chunk (X, Z) | Chunk center (X, Z) | Distance (blocks) | Start |
| --- | --- | --- | --- | ---: | --- |
| Qualifying #1 | (-1, 0) | (-26, 15) | (-408, 248) | 452.83 | `minecraft:village_plains` |
| Qualifying #2 | (0, -1) | (16, -27) | (264, -424) | 519.20 | `minecraft:village_snowy` |
| Qualifying #3 | (0, 1) | (18, 47) | (296, 760) | 817.25 | `minecraft:village_taiga` |
| Qualifying #4 | (-2, -1) | (-55, -28) | (-872, -440) | 959.07 | `minecraft:village_plains` |
| Nearest outside 1,024 | (1, -1) | (59, -20) | (952, -312) | 1,027.12 | `minecraft:village_snowy` |

The other two confirmed villages in the 4×4 region grid are `(-776, -984)`
(1,244.82 blocks) and `(-1016, 904)` (1,336.74 blocks); the remaining nine
candidate regions had no start. Native CLI replay matched every threshold:
around `(-24, 8)`, `min=4` passes at radius `960` and fails at `959`, while
`min=5` passes at `1028` and fails at `1027`. From fixed target `(-24, 248)` to
`(-408, 248)` (exact distance `384`), `min=1` passes at radius `384` and fails
at `383`.

## Overworld igloo starts

The `igloos` structure set uses linear random spread (spacing 32 chunks,
separation 8, salt `14357618`). Twelve checked regions across seeds `71`, `1`,
`2`, `30`, `56`, and `2120` covered `snowy_plains`, `snowy_taiga`,
`snowy_slopes`, a generation point at Y=62 below sea level, and rejected
biomes. All 12/12 vanilla starts matched Cubiomes on Java 1.21.4 and 1.21.1.

| Case | Seed | Region (X, Z) | Candidate chunk (X, Z) | Biome | Start |
| --- | ---: | --- | --- | --- | --- |
| Origin-radius igloo | `2120` | (1, 3) | (40, 112) | `snowy_taiga` | Present |

That chunk center is `(648, 1800)`. Around origin, a radius of 1913 blocks
excludes it and 1914 includes it.

## Overworld pillager outposts

The `pillager_outposts` structure set uses linear random spread (spacing 32
chunks, separation 8, salt `165745296`) with `legacy_type_1` frequency `0.2`
and a 10-chunk village exclusion zone. Thirty-three checked regions across
seeds `0`, `2`, `2120`, `257`, `71`, `54382`, `-9007199254754573`, `16`,
`29`, `33`, and `45` covered standard biomes; mountain biomes `meadow`,
`cherry_grove`, `grove`, `snowy_slopes`, and `stony_peaks`; frequency
rejection; village exclusion around both viable and non-viable candidate
villages; and rejected biomes. All 33/33 matched Cubiomes on both Java
versions.

| Case | Seed | Region (X, Z) | Candidate chunk (X, Z) | Biome | Start |
| --- | ---: | --- | --- | --- | --- |
| Origin-radius outpost | `2120` | (-3, 1) | (-77, 46) | `taiga` | Present |

The chunk center is `(-1224, 744)`. One of five `legacy_type_1` attempts is
selected; attempts rejected by that frequency check or the village exclusion
zone do not start an outpost.

## Excluded desert pyramids and jungle temples

Both `desert_pyramid` and `jungle_pyramid` inherit
`SinglePieceStructure.findGenerationPoint`, which rejects a candidate when
`getLowestY` is below sea level. Cubiomes' `isViableStructureTerrain`
approximation (`NP_DEPTH >= 0.48`) can report terrain viable where vanilla
produces no start.

| Seed | Structure set | Region (X, Z) | Candidate chunk (X, Z) | Cubiomes `isViableStructurePos` / `isViableStructureTerrain` | Vanilla start |
| ---: | --- | --- | --- | --- | --- |
| `28` | `desert_pyramids` | (1, -1) | (49, -15) | `1` / `1` (false positive) | Absent |
| `28` | `desert_pyramids` | (0, 1) | (7, 38) | `1` / `0` | Absent |

These false positives are why both structure types are excluded from the
verified filter set.

## Reproduce the vanilla checks

Download the [official server jar][server] to
`target/vanilla-1.21.4/server.jar`. Run the commands below from the repository
root with Python 3 and a Java 21 JDK on PATH.

```powershell
$fixtureDir = 'target/vanilla-1.21.4'
$expectedSha1 = '4707d00eb834b446575d89a61a11b5d548d8c001'
if ((Get-FileHash "$fixtureDir/server.jar" -Algorithm SHA1).Hash -ne $expectedSha1) {
    throw 'Unexpected Minecraft 1.21.4 server checksum'
}

@'
import zipfile
from pathlib import Path

root = Path("target/vanilla-1.21.4")
with zipfile.ZipFile(root / "server.jar") as bundle:
    for name in bundle.namelist():
        if name.endswith(".jar"):
            bundle.extract(name, root)
with zipfile.ZipFile(root / "META-INF/versions/1.21.4/server-1.21.4.jar") as server:
    for name in server.namelist():
        if not name.startswith("META-INF/"):
            server.extract(name, root / "classes")
'@ | python -
if ($LASTEXITCODE -ne 0) { throw 'Could not extract the server classes' }

Push-Location $fixtureDir
try {
    $jars = (Get-ChildItem META-INF/libraries -Recurse -Filter '*.jar').FullName
    $classpath = (@('.', 'classes') + $jars) -join [IO.Path]::PathSeparator
    javac -proc:none -cp $classpath -d . ../../tests/known_seeds/VanillaHutStarts.java
    if ($LASTEXITCODE -ne 0) { throw 'Could not compile the vanilla fixture probe' }

    java -cp $classpath VanillaHutStarts 2120 -1 -1 0 -1 -1 0
    java -cp $classpath VanillaHutStarts 54382 -1 0 -1 1 0 0 0 1
    java -cp $classpath VanillaHutStarts 257 7 7 8 7
    java -cp $classpath VanillaHutStarts -9007199254754573 -1 -1 0 -1

    java -cp $classpath VanillaHutStarts --center-biomes 257 4000 3920
    java -cp $classpath VanillaHutStarts --center-biomes 24469 448 -80 488 24
    java -cp $classpath VanillaHutStarts --center-biomes 54382 -68 380
    java -cp $classpath VanillaHutStarts --center-biomes 24469 0 0
    java -cp $classpath VanillaHutStarts --center-biomes 2491 0 0 536 392 784 432

    java -cp $classpath VanillaHutStarts --villages 0 1 1 0 1 0 0
    java -cp $classpath VanillaHutStarts --villages 2120 -1 -1 0 0
    java -cp $classpath VanillaHutStarts --villages 71 -2 -1 -1 -2 -1 -1 0 -2 0 -1 1 -1 1 0 -2 0
    java -cp $classpath VanillaHutStarts --villages 6 -2 -1 -1 -1 0 0 1 1
    java -cp $classpath VanillaHutStarts --villages 54382 -2 -1 -1 -1 0 -1 0 0 1 0 1 1 -1 1 0 1
    java -cp $classpath VanillaHutStarts --villages 257 6 6 6 7 7 6 7 7 8 7 6 8 7 8 8 6 8 8 7 5 5 7
    java -cp $classpath VanillaHutStarts --villages -9007199254754573 -2 -1 -1 -1 0 -1 0 0 1 0 1 1 -1 0 -1 1 0 1

    java -cp $classpath VanillaHutStarts --structure-set igloos 2120 1 3
    java -cp $classpath VanillaHutStarts --structure-set pillager_outposts 2120 -3 1
    java -cp $classpath VanillaHutStarts --structure-set desert_pyramids 28 1 -1 0 1
} finally {
    Pop-Location
}
```

The probe and Mojang's classes share the default Java package. Extracting the
verified jar lets the probe load those classes as loose class files, which
avoids mixing signed and unsigned classes in the same package.

[metadata]: https://piston-meta.mojang.com/v1/packages/256c9d8059c0430ad426016ec35858e6ad90436f/1.21.4.json
[server]: https://piston-data.mojang.com/v1/objects/4707d00eb834b446575d89a61a11b5d548d8c001/server.jar
