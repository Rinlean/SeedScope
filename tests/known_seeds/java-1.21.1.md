# Java 1.21.1 swamp hut fixtures

These checks use Mojang's [Java 1.21.1 server jar][server], SHA-1
`59353fb40c36d304f2035d51e7d6e6baa98dc05c`, and the obfuscated names from
its [official server mappings][mappings], SHA-1
`03f8985492bda0afc0898465341eb0acef35f570`. Both artifacts are listed in
Mojang's [release metadata][metadata].

## Vanilla results

The probe runs the vanilla structure-start stage on fresh Normal Overworld
chunks with the built-in vanilla data pack, structures enabled, bonus chest
disabled, and build height `[-64, 320)`. Vanilla reported linear spread,
spacing 32 chunks, separation 8 chunks, and salt 14357620. The bundled
`swamp_huts` structure set, `swamp_hut` structure, and `has_structure/swamp_hut`
biome tag were byte-for-byte identical to the bundled 1.21.4 files.

All eleven candidate chunks, their `WORLD_SURFACE_WG` biome sample coordinates
and values, and their start outcomes matched the [Java 1.21.4 fixture
rows](java-1.21.4.md#observed-structure-starts). Every present start serialized
with `id:"minecraft:swamp_hut"`, the expected `ChunkX` and `ChunkZ`, and one
`minecraft:tesh` child. The rejected candidate for seed `2120` in region
(-1, 0) sampled plains at (-504, 63, 40) and had no valid start.

The four [cluster center biome samples](java-1.21.4.md#cluster-center-biomes)
also matched, including seed `257` at (4000, 64, 3920) and seed `54382` at
(-68, 64, 380), both `minecraft:swamp`. Separately, at seed `257` and block
(-4320, 64, -11200), vanilla's block-biome lookup returned
`minecraft:dark_forest` in 1.21.1 and `minecraft:pale_garden` in 1.21.4.
Cubiomes identified the location for this comparison and both Mojang jars
confirmed their own biome there. The point is a standalone biome sample.
The structure checks cover starts before full chunk decoration.

The bundled 1.21.1 `villages` structure set (`spacing = 34`, `separation = 8`,
`salt = 10387312`, `spread = linear`) and all five `has_structure/village_*`
biome tags were byte-for-byte identical to 1.21.4. Running
`VanillaHutStarts1211 --villages` on all 34 checked candidate regions across
seeds `0`, `6`, `71`, `257`, `2120`, `54382`, and `-9007199254754573` matched
every [Java 1.21.4 village start row](java-1.21.4.md#overworld-village-starts)
and biome sample identically.

## Overworld igloo starts

The `igloos` structure set was checked in 12 regions across seeds `71`, `1`,
`2`, `30`, `56`, and `2120`, covering `snowy_plains`, `snowy_taiga`,
`snowy_slopes`, a generation point at Y=62 below sea level, and rejected
biomes. All 12/12 vanilla starts matched Cubiomes in both Java 1.21.1 and
1.21.4.

| Case | Seed | Region (X, Z) | Candidate chunk (X, Z) | Biome | Start |
| --- | ---: | --- | --- | --- | --- |
| Origin-radius igloo | `2120` | (1, 3) | (40, 112) | `snowy_taiga` | Present |

The igloo is at chunk center `(648, 1800)`: radius 1913 from origin excludes
it, while radius 1914 includes it. Reproduce this row with
`VanillaHutStarts1211 --structure-set igloos 2120 1 3`.

## Overworld pillager outposts

The `pillager_outposts` structure set uses linear random spread (spacing 32
chunks, separation 8, salt `165745296`), `legacy_type_1` frequency `0.2`, and
a 10-chunk village exclusion zone. Thirty-three checked regions across seeds
`0`, `2`, `2120`, `257`, `71`, `54382`, `-9007199254754573`, `16`, `29`,
`33`, and `45` covered standard biomes, mountain biomes `meadow`,
`cherry_grove`, `grove`, `snowy_slopes`, and `stony_peaks`, frequency
rejection, exclusion around both viable and non-viable candidate villages,
and rejected biomes. All 33/33 matched Cubiomes in both Java versions.

| Case | Seed | Region (X, Z) | Candidate chunk (X, Z) | Biome | Start |
| --- | ---: | --- | --- | --- | --- |
| Origin-radius outpost | `2120` | (-3, 1) | (-77, 46) | `taiga` | Present |

The chunk center is `(-1224, 744)`. Attempts rejected by the 1/5 frequency
check or village exclusion do not start an outpost. Reproduce this row with
`VanillaHutStarts1211 --structure-set pillager_outposts 2120 -3 1`.

## Excluded desert pyramids and jungle temples

Both structures inherit `SinglePieceStructure.findGenerationPoint`, which
rejects starts when `getLowestY` is below sea level. Cubiomes'
`isViableStructureTerrain` approximation (`NP_DEPTH >= 0.48`) has verified
false positives for seed `28`:

| Structure set | Region (X, Z) | Candidate chunk (X, Z) | Cubiomes `isViableStructurePos` / `isViableStructureTerrain` | Vanilla start |
| --- | --- | --- | --- | --- |
| `desert_pyramids` | (1, -1) | (49, -15) | `1` / `1` (false positive) | Absent |
| `desert_pyramids` | (0, 1) | (7, 38) | `1` / `0` | Absent |

Desert pyramids and jungle temples are therefore excluded from the supported
structure-count filter. Reproduce these candidates with
`VanillaHutStarts1211 --structure-set desert_pyramids 28 1 -1 0 1`.

## Seed 2 villages near estimated spawn

Checked on 20 December 2026 across all 16 candidate regions in `[-2..1] × [-2..1]`
with `VanillaHutStarts1211 --spawn-climate 2` and `VanillaHutStarts1211 --villages 2`.
Climate spawn `(-31, 6)` (estimated chunk center `(-24, 8)`), all four
qualifying villages within 1,024 blocks (`(-408, 248)`, `(264, -424)`,
`(296, 760)`, `(-872, -440)`), the nearest outside village `(952, -312)` at
1,027.12 blocks, and saved-world spawn `(-32, 66, 0)` (`DataVersion 3955`) are
identical to [Java 1.21.4](java-1.21.4.md#seed-2-villages-near-estimated-spawn).

## Reproduce the vanilla checks

Place the [official server jar][server] at `target/vanilla-1.21.1/server.jar`.
Run from the repository root with Python 3 and a Java 21 JDK on `PATH`.

```powershell
$fixtureDir = 'target/vanilla-1.21.1'
$expectedSha1 = '59353fb40c36d304f2035d51e7d6e6baa98dc05c'
if ((Get-FileHash "$fixtureDir/server.jar" -Algorithm SHA1).Hash -ne $expectedSha1) {
    throw 'Unexpected Minecraft 1.21.1 server checksum'
}

@'
import zipfile
from pathlib import Path

root = Path('target/vanilla-1.21.1')
with zipfile.ZipFile(root / 'server.jar') as bundle:
    for name in bundle.namelist():
        if name.endswith('.jar'):
            bundle.extract(name, root)
with zipfile.ZipFile(root / 'META-INF/versions/1.21.1/server-1.21.1.jar') as server:
    for name in server.namelist():
        if not name.startswith('META-INF/'):
            server.extract(name, root / 'classes')
'@ | python -
if ($LASTEXITCODE -ne 0) { throw 'Could not extract the server classes' }

Push-Location $fixtureDir
try {
    $jars = (Get-ChildItem META-INF/libraries -Recurse -Filter '*.jar').FullName
    $classpath = (@('.', 'classes') + $jars) -join [IO.Path]::PathSeparator
    javac -proc:none -cp $classpath -d . ../../tests/known_seeds/VanillaHutStarts1211.java
    if ($LASTEXITCODE -ne 0) { throw 'Could not compile the vanilla fixture probe' }

    $fixtures = @(
        @('2120', '-1', '-1', '0', '-1', '-1', '0'),
        @('54382', '-1', '0', '-1', '1', '0', '0', '0', '1'),
        @('257', '7', '7', '8', '7'),
        @('-9007199254754573', '-1', '-1', '0', '-1'),
        @('--center-biomes', '257', '4000', '3920', '-4320', '-11200'),
        @('--center-biomes', '24469', '448', '-80', '488', '24'),
        @('--center-biomes', '54382', '-68', '380'),
        @('--villages', '0', '1', '1', '0', '1', '0', '0'),
        @('--villages', '2120', '-1', '-1', '0', '0'),
        @('--villages', '71', '-2', '-1', '-1', '-2', '-1', '-1', '0', '-2', '0', '-1', '1', '-1', '1', '0', '-2', '0'),
        @('--villages', '6', '-2', '-1', '-1', '-1', '0', '0', '1', '1'),
        @('--villages', '54382', '-2', '-1', '-1', '-1', '0', '-1', '0', '0', '1', '0', '1', '1', '-1', '1', '0', '1'),
        @('--villages', '257', '6', '6', '6', '7', '7', '6', '7', '7', '8', '7', '6', '8', '7', '8', '8', '6', '8', '8', '7', '5', '5', '7'),
        @('--villages', '-9007199254754573', '-2', '-1', '-1', '-1', '0', '-1', '0', '0', '1', '0', '1', '1', '-1', '0', '-1', '1', '0', '1'),
        @('--structure-set', 'igloos', '2120', '1', '3'),
        @('--structure-set', 'pillager_outposts', '2120', '-3', '1'),
        @('--structure-set', 'desert_pyramids', '28', '1', '-1', '0', '1')
    )
    foreach ($fixture in $fixtures) {
        java -cp $classpath VanillaHutStarts1211 @fixture
        if ($LASTEXITCODE -ne 0) { throw 'Vanilla fixture probe failed' }
    }
} finally {
    Pop-Location
}
```

For the comparison, use the [Java 1.21.4 setup](java-1.21.4.md#reproduce-the-vanilla-checks)
and run `java -cp $classpath VanillaHutStarts --center-biomes 257 -4320 -11200`
inside that setup. The loose classes let the unsigned probes and Mojang's
classes share the default Java package.

[metadata]: https://piston-meta.mojang.com/v1/packages/ff28881989ffb510d0a02b605b0aeff6aebc314b/1.21.1.json
[mappings]: https://piston-data.mojang.com/v1/objects/03f8985492bda0afc0898465341eb0acef35f570/server.txt
[server]: https://piston-data.mojang.com/v1/objects/59353fb40c36d304f2035d51e7d6e6baa98dc05c/server.jar
