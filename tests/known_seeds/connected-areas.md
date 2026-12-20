# Connected areas in Java 1.21.1 and 1.21.4

Can I find an island of 29–30 chunk equivalents with a snowy plains patch of at least five nearby? In General mode, choose Nether coordinates (-0.1875, -0.0625). The Overworld target is (-1.5, -0.5), so the sample center is (-2, -1). Add a snowy_plains patch touching the circle of radius 127 and an island with those inclusive bounds. Run one seed at a time.

| Signed seed | Vanilla Overworld observation at Y=64 | Decision |
| --- | --- | --- |
| [945](area-945.txt) | Snowy beach at the target. The enclosed island has 7,487 blocks. A snowy plains patch intersecting the circle has at least 1,401 blocks. | Pass. Reducing the island maximum to 29 rejects it. |
| [1](area-1.txt) | Deep ocean at the target. Only ocean and deep ocean occur in the square. | Both rows reject it. |

For [seed 0](area-0.txt), use fixed Overworld (-24, 8), also the SeedScope spawn estimate. The target forest reaches the edge with 32,816 observed blocks. It proves 128 chunk equivalents. At 129 the result is incomplete.

## Evidence and limits

Both official server builds produced identical grids for each seed on 18 December 2026. The probes load the vanilla data pack and normal Overworld preset, fill fresh in-memory ProtoChunk biome palettes and query BiomeManager every block in a 257 × 257 square. The files store sorted biome names followed by digit indices, west to east and north to south. These observations cover biome generation only. Those probes generated no terrain or saved levels.

[The fixture tests](connected_areas.rs) compare those grids with scalar Cubiomes samples. Of 66,049 cells, 55 differ on seed 945, 17 on seed 0 and none on seed 1 on each profile. Cubiomes counts 7,484 blocks on the enclosed island. Do not assume exact block agreement near thresholds. The [reference counter](../connected_areas.rs) and production traversal run on both grids. The native and worker replay checks compare accepted seeds and resolved coordinates. The inspector measures areas on selection. For seed 945, the browser checks verify a 2,994-block target patch of snowy beach and snowy plains, at least 1,401 nearby snowy plains blocks in one patch, and a 7,484-block island estimate.

## Saved-world verification

On 20 December 2026, each official Java dedicated server generated three fresh Normal Overworlds with structures enabled on JDK 21.0.6. After each server reported ready and stopped cleanly, we read world spawn (X, Y, Z) from the compressed `level.dat`. Java 1.21.1 saved DataVersion 3955 and 1.21.4 saved 4189. Seed 0's estimated (-24, 8) remains the grid center.

| Seed | Java | World spawn | Spawn chunk (X, Z) | Spawn column at Y=63 / 64 | Top blocks at spawn |
| --- | --- | --- | --- | --- | --- |
| 945 | Both | (-48, 69, 176) | (-3, 11) | stone / stone | Grass block at 68, snow at 69 |
| 1 | 1.21.1 | (112, 67, 176) | (7, 11) | sand / sand | Sand at 66 |
| 1 | 1.21.4 | (160, 70, 160) | (10, 10) | stone / stone | Grass block at 69 |
| 0 | 1.21.1 | (-32, 67, 0) | (-2, 0) | dirt / grass block | Oak leaves at 66 |
| 0 | 1.21.4 | (-32, 65, 0) | (-2, 0) | dirt / grass block | Grass block at 64 |

Each initial save contained 841 chunk records in a square centered on the spawn chunk. The inner 7 × 7 were full. The next three rings reached `initialize_light`, `carvers` and `biomes`, respectively. Rings 7–14 contained only structure starts, including target chunk (-1, -1) on seeds 945 and 1. Seed 0's target was in its full spawn chunk.

After preserving those saves, we reopened each world and used `forceload add` in two strips. All 289 chunks per grid reached full status on disk. Inclusive chunk bounds were X/Z -9..7 on seeds 945 and 1 and X -10..6, Z -8..8 on seed 0. We decoded the 4 × 4 × 4 biome palettes in each 16-block section of the region files and applied the seeded BiomeManager Voronoi selection at Y=64 using quart Y=15 and 16. **All 66,049 cells per grid matched the linked fixture** on each version (396,294 comparisons, zero differences). The Cubiomes differences above remain.

Target terrain agreed across versions. Heights below are top occupied Y coordinates from the heightmaps, checked against saved block states.

| Seed | Target biome at Y=64 | Blocks at Y=63 / 64 | MOTION_BLOCKING and WORLD_SURFACE |
| --- | --- | --- | --- |
| 945 | Snowy beach | air / air | Ice at 62 |
| 1 | Deep ocean | air / air | Water at 62 above a gravel floor at 40 |
| 0 | Forest | dirt / grass block | Oak leaves at 68 |

The island count measures connected biome cells. These point checks do not establish dry land across the island or locate the forest boundary outside the square.

## Reproduce

Use JDK 21 and the server hash, extraction and compilation instructions for [1.21.1](java-1.21.1.md) and [1.21.4](java-1.21.4.md). In each version directory with the documented classpath, run the following PowerShell commands. Use VanillaHutStarts1211 for 1.21.1 and VanillaHutStarts for 1.21.4.

```powershell
$probe = if ((Split-Path -Leaf $PWD) -eq 'vanilla-1.21.1') { 'VanillaHutStarts1211' } else { 'VanillaHutStarts' }
java -cp $classpath $probe --area 945 -2 -1
java -cp $classpath $probe --area 1 -2 -1
java -cp $classpath $probe --area 0 -24 8
```

Run this Python 3.9+ snippet in each directory to encode the observations. Compare the three outputs with the checked-in grids, then run `cargo test --release --locked --test connected_areas` from the repository root.

```python
from pathlib import Path
for seed in (0, 1, 945):
    source = Path(f"{seed}.txt").read_text().splitlines()
    assert len(source) == 257**2
    palette = sorted(set(source))
    rows = [" ".join(name.removeprefix("minecraft:") for name in palette)]
    for i in range(0, len(source), 257):
        rows.append("".join(str(palette.index(name)) for name in source[i:i+257]))
    Path(f"area-{seed}.txt").write_text("\n".join(rows) + "\n")
```

## Local replay on 18 December 2026

For Java 1.21.4, scan seeds 0 through 9,999 in Double mode at the origin with radii 512 and 128. The patch selects forest and plains at the target with a minimum of one chunk equivalent. The island accepts 1–255. These are median elapsed milliseconds from three runs after one warm-up per configuration. The loopback API used two threads. One Chrome worker used batches of 2,500 seeds. Timings include request and result handling.

| Conditions | Native API | Chrome worker | Ordered matches |
| --- | ---: | ---: | --- |
| Neither | 53 | 56 | 12, starting with 2120 |
| Patch | 405 | 524 | 3564, 3621, 4558 |
| Island | 406 | 477 | None |
| Patch then island | 412 | 476 | None |

Both runners returned the same seed order. The [worker check](../../scripts/verify-wasm-worker.mjs) also cancels a General search with both rows after the first progress event and checks the next seed before reusing the worker.
