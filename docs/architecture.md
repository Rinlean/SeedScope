# Architecture and API

[Project overview](../README.md) · [User guide](usage.md) · [Roadmap](roadmap.md)

## Execution paths

| Entry point | Execution |
| --- | --- |
| Native CLI | `src/cli.rs` parses arguments and `src/main.rs` runs a geometry benchmark, a full search, or the API. |
| Local web UI | `src/server.rs` serves the bundled HTML, CSS, and JavaScript at `/app/` on the same loopback address as the API. `web/app.js` requests bounded batches and renders confirmed results. |
| Static browser | `web/search-runner.mjs` sends bounded batches to the Rust evaluator through `src/wasm_abi.rs`. Independent Web Workers each search a contiguous subrange with their own generator and WASM instance. |

The Rust library in `src/lib.rs` connects the native search passes. The CLI and API share the evaluators. The API creates a dedicated Rayon pool per batch or one-shot search, while the CLI uses its configured global pool. Estimated spawn uses the same pool for geometry and confirmation, with an independent Cubiomes generator for each confirmation chunk. Fixed targets use one generator for sequential confirmation.

## Search pipeline

### Ordered conditions

A job owns one ordered list of conditions. Each batch borrows it. Every row must pass at the same resolved Overworld target. Hut geometry and the AFK biome stay separate because they depend on the selected huts.

Legacy inputs map to rows in this order. The target biome becomes a singleton `any` at Y=64. The village alias becomes a village count, followed by any explicit structure count and cluster. Both counts survive even when both refer to villages. A nearby biome becomes a singleton `any` and diversity keeps its minimum. Both use exact circles at Y=64. Project Nether coordinates before flooring the biome center. Structure distances use the fractional target.

Use `--conditions-v1` on the CLI or one `conditions_v1` query parameter on search and job start. Supply a JSON array with at most 4,096 bytes after `encodeURIComponent`. Keep global options separate. Duplicate fields, unknown row fields and mixing list and legacy conditions are errors.

| Kind | Required fields besides `kind` | Optional fields |
| --- | --- | --- |
| `target` | `biomes` | `dimension`, `rule`, `y` |
| `nearby` | `biomes`, `radius` | `dimension`, `rule`, `y`, `shape`, `step` |
| `diversity` | `minimum`, `radius` | `dimension`, `y`, `shape`, `step` |
| `count` | `structure`, `minimum`, `radius` | `dimension`, `biomes` |
| `cluster` | `structure`, `minimum`, `radius`, `cluster_radius` | `dimension`, `biomes` |
| `patch` | `biomes`, `minimum` | `scope`, `radius` (Overworld only) |
| `island` | `minimum`, `maximum` | None (Overworld only) |
| `height` | `min_y`, `max_y` | None (Overworld only, `-64..=320`) |
| `elevation` | `radius`, `min_y`, `max_y` | None (Overworld only, radius `4..=128`) |
| `flatness` | `radius`, `max_spread` | None (Overworld only, radius `4..=128`, spread `0..=384`) |
| `slime_cluster` | `minimum`, `radius`, `cluster_radius` | None (Overworld only, `minimum` `1..=64`, `radius` `16..=512`, `cluster_radius` `16..=128`) |
| `afk_farm` | `requirements`, `radius`, `afk_radius` | Overworld only. Unique `{structure, count}` entries for `swamp_hut`, `monument`, or `pillager_outpost`, totaling 2–4. Search radius 16–4096 and AFK radius 24–128 (Workshop defaults 1024 and 128). |

`biomes` is a nonempty array of names. The default `any` needs one selected biome, `all` needs every selected biome, `only` forbids unselected biomes and `none` forbids selected ones. Area grids use a circle or square of radius 1-128, Y from -64 through 319 (Overworld) or 0 through 127 (Nether), and step 1, 4 or 16. Each axis starts at the center and extends in both directions by whole steps. Sparse grids can miss biomes. Overworld rows evaluate distances in Overworld blocks around the resolved Overworld target; Nether rows (`dimension: "nether"`) evaluate distances in Nether blocks around `(overworld_x / 8, overworld_z / 8)`.

```sh
cargo run --locked -- search 1 --mode general --start-seed 257 --target-x 500 --target-z 490 --target-dimension nether --conditions-v1 '[{"kind":"target","biomes":["swamp"]},{"kind":"nearby","biomes":["plains"],"radius":85}]'
```

### General mode

`src/general.rs` scans each signed seed once per batch. It applies the seed to a worker-local oracle, resolves fixed coordinates or estimates spawn, checks the target biome and tests shared area conditions. Hut placement cannot safely eliminate a seed here. Rayon collects ordered matches on native builds. Browser workers scan contiguous subranges and the runner merges them in order.

General mode requires at least one condition. General mode rejects explicit `spawn_radius`, `hut_radius` and `center_biome` parameters. ABI v17 uses mode byte 2, zeroed radius slots, an empty center biome and 24-byte general records (signed seed and two f64 target coordinates). Update the WASM binary and JS together.

### Witch-hut modes

1. **Place candidate huts.** `src/structures/` defines the swamp-hut spacing, chunk range, and placement salt. `src/placement/` mixes the seed, region coordinates, and salt. `src/rng/` supplies the Java-compatible 48-bit linear congruential generator. The modern swamp-hut salt is `14357620`, as defined by the vendored Cubiomes configuration.
2. **Filter by geometry.** `src/conditions/` checks all unordered pairs of distinct regions for double huts and contiguous 2×2 region squares for quad huts. The midpoint or centroid must be within the target radius, and each hut chunk center must be within the hut radius of that point. Both squared-distance checks include equality. For double huts, the second hut can only lie within twice the hut radius of the first, so the evaluator narrows the second region range accordingly. `src/search/` evaluates the seed range in parallel.
3. **Check biome viability.** `src/biome/` calls the C shim in `oracle/cubiomes/shim.c` through an opaque generator handle. Cubiomes checks the hut coordinates via `isViableStructurePos`. Each confirmation generator seeds once per geometry survivor and checks eligible clusters until one passes. `build.rs` compiles the vendored C sources into the executable.

Native `bench` stops after geometry. Native `search` reports both stages and total time. The WASM prototype does the geometry and biome check together in each worker's loop. Its benchmark also builds that loop as a native executable for the comparison.

## Capability table

SeedScope enables only features backed by verified native and WASM providers and keeps unsupported combinations unavailable with an explanation before enabling newer Java profiles.

| Capability | Java 1.21.1 | Java 1.21.4 | Java 1.21.5–26.1 & 26.2–26.4+ | Notes & exclusions |
| --- | --- | --- | --- | --- |
| Overworld biomes | Supported (`Y = -64..319`, excludes `pale_garden`) | Supported (`Y = -64..319`, includes `pale_garden`) | Supported (`Y = -64..319`; `1.21.5` expanded `pale_garden`, `26.2` `+sulfur_caves`, `26.3` `+dappled_forest`, `26.4` `+ice_caves`) | Cubiomes `MC_1_21_1`, `MC_1_21_WD`, `MC_1_21_5` (`btree215.h`), `MC_26_2` (`btree262.h`), `MC_26_3` (`btree263.h`), `MC_26_4` (`btree264.h`) |
| Nether biomes | Supported (`Y = 0..127`: `nether_wastes`, `soul_sand_valley`, `crimson_forest`, `warped_forest`, `basalt_deltas`) | Supported (`Y = 0..127`, same 5 biomes) | Supported (`Y = 0..127`, same 5 biomes) | Evaluated around `(overworld_x / 8, overworld_z / 8)` in Nether blocks |
| End dimension | Unavailable | Unavailable | Unavailable | No End search or inspection provider enabled |
| Overworld structures (`count` / `cluster` + optional biome restriction) | `village`, `igloo`, `pillager_outpost`, `monument`, `mansion`, `ancient_city`, `trial_chambers` | Same 7 structures (`mansion` in `dark_forest` only) | Same 7 structures (`mansion` in `dark_forest` + `pale_garden`) | `desert_pyramid` and `jungle_pyramid` excluded (sea-level `SinglePieceStructure` terrain gate vs. Cubiomes `NP_DEPTH` heuristic). See [dimension-and-features.md](../tests/known_seeds/dimension-and-features.md). |
| Nether structures (`count` / `cluster` + optional biome restriction) | `fortress`, `bastion`, `ruined_portal_n` | Same 3 structures | Same 3 structures | Shared 27/23 Fortress/Bastion region via Cubiomes `getStructurePos` + `isViableStructurePos`; distances in Nether blocks. Nether `fortress` `count` rows also accept optional `surround` biome coverage (`radius` `1..=128`, `minimum_percent` `1..=100`, nonempty Nether `biomes`, exact integer `100 × hits ≥ minimum_percent × total` at `Y=64`, WASM ABI v14+ tag `11 | 128`, shared preflight ceiling `4,166,073` positions/seed). Single horizontal `Y=64` slice; interior fortress crossroads are not generated by Cubiomes. |
| Witch hut farm modes (`double` / `quad`) | Overworld only | Overworld only | Overworld only | Optional AFK center biome at `Y=64` |
| Connected biome areas (`patch` / `island`) | Overworld `Y=64` only | Overworld `Y=64` only | Overworld `Y=64` only | Unavailable in the Nether (`±128` block sample around Overworld target) |
| Terrain measurements (`height`, `elevation`, `flatness`) | Overworld only | Overworld only | Overworld only | Cubiomes `mapApproxHeight` (`np[NP_DEPTH] / 76.0`, 1:4 quart-block grid, sea level ≈ `Y=63`, flatness = `max - min`). Unavailable in the Nether. See [terrain-measurements.md](../tests/known_seeds/terrain-measurements.md). |
| Slime-chunk clusters & AFK rings (`slime_cluster`) | Overworld only | Overworld only | Overworld only | Exact Java `WorldgenRandom.seedSlimeChunk` formula (WASM ABI v13+ tag 10, `minimum` `1..=64`, `radius` `16..=512`, `cluster_radius` `16..=128`), Overworld **Slime chunks** map layer, and shared 24-block no-spawn / 128-block despawn horizontal AFK rings. Unavailable in the Nether. See [slime-chunks.md](../tests/known_seeds/slime-chunks.md). |
| Fixed-footprint AFK farms (`afk_farm`) | Overworld only | Overworld only | Overworld only | Lower-48-bit placement and box pruning precede Cubiomes viability checks. The AFK point must lie within `radius` of the resolved target and cover every box corner within `afk_radius`. See [passing and boundary fixtures](../tests/known_seeds/fixed-footprint-afk.md). |
| Map inspection controls | Overworld & Nether, adjustable `Y` | Overworld & Nether, adjustable `Y` | Overworld & Nether, adjustable `Y` | ABI v17 (`wasm_biomes` 32B / `wasm_structures` 36B) and `/api/biomes` + `/api/structures` |

## Accuracy and coverage

| Area | Current behavior |
| --- | --- |
| Target | The CLI and local web app support origin `(0, 0)`, estimated spawn, and custom X/Z in Overworld or Nether coordinates. The engine evaluates the target in Overworld blocks. The API keeps `spawn_radius` for the distance from that point. |
| Version and edition | The native engine supports Java 1.21.1, 1.21.4, 1.21.5–26.1 (`1.21.5–26.1.2`), 26.2, 26.3, and 26.4+ (`26.4–26.4.1`) Overworld and Nether via Cubiomes `MC_1_21_1`, `MC_1_21_WD`, `MC_1_21_5`, `MC_26_2`, `MC_26_3`, and `MC_26_4` (pinned upstream `e61f90580c` + verified climate B-trees and Pale Garden Mansion patch). The [1.21.1 fixtures](../tests/known_seeds/java-1.21.1.md), [1.21.4 fixtures](../tests/known_seeds/java-1.21.4.md), [1.21.5+ fixtures](../tests/known_seeds/java-1.21.5.md), and [26.x fixtures](../tests/known_seeds/java-26.md) compare representative starts and biomes with vanilla. Cubiomes uses a fixed biome sampling height, while vanilla samples the generated surface. The WASM preview uses its own bundled profile. |
| Region bounds | The evaluator covers the square extending target radius plus hut radius in each axis. It uses floor division to locate the edge regions, including at negative coordinates. The API rejects a search area outside the signed block coordinate range. |
| Candidate selection | The native engine returns at most one cluster per seed. It selects the first viable cluster in lexicographic order of sorted region X/Z pairs, regardless of worker count. |
| AFK evidence | Hut modes use chunk centers. Fixed-footprint farms use half-open horizontal boxes measured from start chunks. Solid map outlines show rotated 7 × 9 or 9 × 7 huts and 58 × 58 monuments. Dashed outlines show only the rotated 15 × 15 Outpost watchtower core. Jigsaw extensions can exceed it. An in-game farm also depends on vertical placement, structure bounds, and spawning conditions. |
| Seed precision | Rust uses signed 64-bit seeds. The local web app validates seeds as `BigInt` and sends and reads decimal strings. It keeps the exact digits in the results table, clipboard, and CSV. |
| Progress and timing | The API completes both passes before replying. The one-shot route reports total engine time. Batch responses report engine time for that batch so the browser can accumulate scan time. |

## Native recipe API

Call `find_confirmed_double_with_recipe` or
`find_confirmed_quad_with_recipe` with a `HutSearchRecipe` to choose the
target X/Z, both radii, and an optional center biome. Use a canonical Java
1.21.4 Overworld biome name such as `"forest".parse()?` to construct the
condition. The engine floors the midpoint or centroid X and Z individually
and samples the resulting block at Y=64. That sample has its own biome check
after hut viability. If it fails, the search continues to the next candidate.
[Vanilla center samples](../tests/known_seeds/java-1.21.4.md#cluster-center-biomes)

Those functions default to Java 1.21.4. Use `find_confirmed_double_for_java`
and `find_confirmed_quad_for_java` to choose a `JavaVersion` explicitly.
`CenterBiome::parse_for_java_version` validates biome names for that profile.

The estimated-spawn search first checks for an eligible cluster in an
origin-centered area widened by 2,576 blocks. It computes the climate
estimate only for surviving seeds, then reruns the complete recipe around
each seed's estimated target. It uses the selected Java profile and keeps
the evaluated X/Z with each match. The estimate is a climate-selected chunk
center. Actual world spawn also depends on terrain.
[Coverage and timings](../spikes/estimated-spawn/README.md)

### Nearby biome

`NearbyBiomeFilter::new` pairs a profile-specific `CenterBiome` with a whole
radius of 1–128 Overworld blocks. The native double and quad functions
ending in `_with_biome_filters` or `_near_spawn_with_biome` accept the filter.
The engine resolves the Overworld target and floors X and Z separately.
The filter includes the center block and every block whose squared X/Z
distance is at most the radius squared. It samples at Y=64.

After the point biome and hut conditions find a canonical cluster, the
Cubiomes shim generates the enclosing block-scale square. The oracle reuses
its own scratch buffer and checks the circle for a matching biome once per
seed. A failing nearby condition discards the seed. The
[sampling probe](../spikes/nearby-biome/README.md) compares the square with
individual block samples.

### Village count

`VillageCountFilter` in `SearchFilters` remains available with the unchanged
`min_villages` (1–256) and `village_radius` (1–4096) parameters. It counts
biome-confirmed village placements whose chunk centers fall inside the
inclusive horizontal circle around the evaluated target, confirmed with
Cubiomes `isViableStructurePos(Village, ...)`. Java 1.21.1 and 1.21.4 behavior
is verified against vanilla fixtures.

`StructureCountFilter` generalizes that check for the `OverworldStructure`
values `village`, `igloo`, and `pillager_outpost`. Its `min_structures`
(1–256) and `structure_radius` (1–4096 whole Overworld blocks) parameters
require that many viable starts in the same inclusive circle. The village
filter remains backwards-compatible and can be combined with the generalized
filter. Cubiomes confirms each start; outposts also apply their frequency and
10-chunk village-exclusion rules. The loopback API accepts the optional triple
`structure`, `min_structures`, and `structure_radius`; as before, the village
parameters remain unchanged.

### WASM ABI v17

The worker verifies the module version before dispatch. Search requests use a
116-byte little-endian header. The version field must match the worker (17).
Java version codes are `0` (`1.21.1`), `1` (`1.21.4`), `2` (`1.21.5`,
covering `1.21.5–26.1.2`), `3` (`26.2`), `4` (`26.3`), and `5` (`26.4`,
covering `26.4–26.4.1`). The u32 at offset 112 gives the row section size in bytes.
The section follows the UTF-8 target, AFK and nearby strings. A zero length
selects flat filters. Otherwise the section starts with a u16 row count, then
a u16 payload length and payload per row. Flat filters cannot accompany rows.
An empty list has a two-byte section and is invalid for General.

| Tag (u8) | Payload after tag |
| --- | --- |
| 0 target | Y (i16), selection |
| 1 nearby | Y (i16), grid, selection |
| 2 diversity | Y (i16), grid, minimum (u8) |
| 3 count | structure (u8), minimum (u16), search radius (u16) |
| 4 cluster | count fields followed by cluster radius (u16) |
| 5 patch | scope (u8), radius (u8), minimum (u16), biome count (u8), biome IDs (u8 each) |
| 6 island | minimum (u16), maximum (u16) |
| 7 height | minimum and maximum Y (i16 each) |
| 8 elevation | radius (u16), minimum and maximum Y (i16 each) |
| 9 flatness | radius and maximum spread (u16 each) |
| 10 slime_cluster | minimum, search radius and cluster radius (u16 each) |
| 11 + Nether bit, fortress surround | count fields, center biome count and IDs (u8), surround radius (u16), minimum percent, biome count and IDs (u8) |
| 12 afk_farm | search radius and AFK radius (u16 each), requirement count (u8), then structure code and count (u8 each) per requirement |

Tag 12 uses its own canonical codes in ascending order (0 Swamp Hut, 1 Ocean Monument, 2 Pillager Outpost). The Nether bit (128) is invalid for this tag. Deploy the JavaScript and WASM together. Inspection returns the candidate AFK coordinates, measured radius, matched boxes and confirmed counts. A failed row can include a nearest miss when enough structures were confirmed.

Patch scope 0 requires radius 0 at the target. Scope 1 searches nearby with
a radius of 1–127 blocks. Both area filters measure at Y=64 and express
bounds in units of 256 blocks.

When a player selects a result, the inspector sends its seed, version, resolved
Overworld target and ordered area rows to `GET /api/areas` or the map worker's
`wasm_areas` export. Both reuse the one-seed General request format and return
a JSON array of `{blocks, lowerBound}` records in row order. A null entry means
the row could not be confirmed. Rust shares one 257 × 257 sample across the
rows and finishes each eligible patch traversal. Scans still stop as soon as
a patch proves its minimum. Changing selection discards the previous reply.

A grid stores radius, step and shape (circle 0, square 1) as three bytes.
A selection stores a one-byte rule (any 0, all 1, only 2, none 3), one-byte
count and that many one-byte Cubiomes IDs, checked against the Java profile.
Structures use village 0, igloo 1 and pillager outpost 2. Each section must
consume exactly the advertised bytes. The worker encodes a job once and updates
only the signed start and count fields for each chunk. Map requests retain the
32-byte biome and 36-byte structure layouts with the new version.

### Overworld structure clusters

`StructureClusterFilter` in `SearchFilters` pairs a verified `OverworldStructure`
(`village`, `igloo`, or `pillager_outpost`) with `cluster_count` (2–32),
`cluster_radius` (1–4096 whole Overworld blocks), and `cluster_search_radius`
(1–4096 whole Overworld blocks). It requires at least `cluster_count` confirmed
starts whose chunk centers fall inside the inclusive horizontal circle of radius
`cluster_search_radius` around the evaluated target and all fit inside some
closed horizontal circle of radius `cluster_radius`. The engine applies a cheap
lower-48-bit geometry prefilter before seeding Cubiomes and skips viability
checks on isolated candidates whose neighbor count within `2 × cluster_radius`
cannot form a cluster. The loopback API accepts `cluster_structure`,
`cluster_count`, `cluster_radius`, and `cluster_search_radius` together, and the
inspection map highlights matched cluster pins with an enclosing cluster ring.

The supported set intentionally excludes `desert_pyramid` and
`jungle_pyramid`. Both inherit `SinglePieceStructure.findGenerationPoint`,
which rejects starts when `getLowestY` is below sea level. Cubiomes'
`isViableStructureTerrain` approximation (`NP_DEPTH >= 0.48`) can accept
terrain that vanilla rejects; seed `28`, region `(1, -1)`, chunk `(49, -15)`
is a verified false positive. Exposing either type would break the verified
parity guarantee. See the [Java 1.21.4 fixtures](../tests/known_seeds/java-1.21.4.md#excluded-desert-pyramids-and-jungle-temples).

### Biome diversity

`BiomeDiversityFilter` in `SearchFilters` requires `min_biomes` (2–32) and
`biome_diversity_radius` (1–128 whole Overworld blocks). It counts distinct
Overworld biomes at Y=64 inside the closed horizontal circle around the
floored resolved target. The loopback API accepts `min_biomes` and
`biome_diversity_radius`; searches with this filter use batches of up to 100
seeds.

### Bounded native jobs

`jobs::SearchJob` holds one recipe, mode, seed interval, and batch size.
Each `run_next_batch` call evaluates the selected mode for that batch,
then returns matches, the total scanned, and the next unchecked seed.
The browser requests one batch at a time from the loopback server. Stop lets
the in-flight batch finish and applies its results before pausing. Continue
requests the next batch for the same job, using the original recipe and seed
interval. Confirmed results stay available for CSV export while paused.

### Result inspection

The Workshop UI separates the search results from their presentation. A first visit can display seed 2120 without inserting it into the result set. Filtering and sorting change the visible rows and inspection order. CSV retains every match in scan order. A comparison pin lasts for the current run and page. Favorites are stored separately.

`web/workshop.js` manages navigation, panels and theme. `web/workshop-art.js` draws the header and About artwork. The Field atlas and Cubiomes colors styles share the same Y=64 samples. Decorative marks do not predict individual trees or blocks. See [credits](../CREDITS.md).

Each confirmed row opens an interactive Overworld inspection map plotting the
evaluated target and, for hut searches, hut centers and the AFK point over a
Cubiomes-generated biome layer sampled at Y=64 (supporting Java 1.21.1,
1.21.4, 1.21.5–26.1, 26.2, 26.3, and 26.4+ for 26.4–26.4.1). The map uses the same block scale on both axes with north toward
decreasing Z, supports pointer drag-to-pan, scroll-wheel and button zoom
(`1:1`, `1:4`, `1:16`, and `1:64` sampling scales), keyboard navigation, fit
reset, and live cursor coordinate and biome readouts. Match overlays highlight
the target search radius, candidate AFK hut radius, AFK-to-hut connectors,
active condition radii, optional biome highlighting (including one-click
highlighting of matched recipe biomes), and confirmed Overworld structure pins
(`village`, `igloo`, and `pillager_outpost`) with per-type filter chips, viewport
counts, recipe-match halos, and click/hover coordinate + biome readouts. Clicking an entry in the adjacent exact
coordinates list highlights and centers that marker and displays its sampled
biome. The recipe labels come from the accepted search settings, so editing the
form does not relabel already-confirmed results. Copy and CSV use the original
signed decimal seed string from the API.

### Shareable recipes, scan limits, favorites, and saved sessions

The browser UI can copy a shareable URL containing the validated version,
mode, seed range, target, radii, and active biome, village, structure-count,
and diversity filters. It preserves the `api` and `runner` query parameters so
links keep their selected runner. Loading a recipe URL restores those controls,
including the exact signed decimal start-seed text and Nether target dimension.

The optional **Max matches** setting accepts 1–10,000 confirmed matches;
leaving it blank is unlimited. When reached, the browser keeps only the first
matches up to the configured limit in seed order, cancels remaining runner
work, and marks the search complete. The limit is part of shared recipe URLs
and appears in result inspection details.

The optional **Max time (s)** setting accepts 1–3,600 seconds; leaving it blank
is unlimited. It applies to both browser WASM Workers and the loopback HTTP
runner, is included as `max_time` in shared recipe URLs, and appears in the
accepted recipe shown during result inspection. On timeout, HTTP finishes and
applies its in-flight batch before stopping. WASM stops at the contiguous
committed seed boundary and discards uncommitted lookahead chunks, so stale
worker results cannot leak into the scan.

Browser favorites persist in `localStorage` under
`seedscope.favorites.v1`. Star or unstar a confirmed result in the results
table or inspection panel; each favorite retains its exact signed 64-bit
decimal seed, coordinates, and accepted recipe metadata. **Starred only**
filters the active results, while the favorites list has its own text filter
and lets you inspect saved matches, copy their seeds, export
`seedscope-favorites.csv`, remove individual favorites, or clear them all.

Saved sessions persist in `localStorage` under `seedscope.sessions.v1`, with
up to eight active or recent sessions. The browser saves recipe configuration,
scanned cursor, confirmed matches, elapsed time, runner kind, and status during
a search and when it pauses or the page is left. On reload, it restores the
active session unless the URL contains recipe parameters, which take precedence
through `hydrateFromUrl()`. A paused or interrupted WASM session can continue
from its exact signed 64-bit seed boundary; the Saved sessions panel also lets
you load prior confirmed matches for inspection.

## Local HTTP API

The development API binds to loopback and uses the query string rather than a JSON request body. Keep it local. The WASM static prototype is a separate build and needs no native API.

| Route | Result |
| --- | --- |
| `GET /` | Redirects to the bundled app |
| `GET /app/` | Browser UI served directly from the executable |
| `GET /api/health` | `{"ok":true}` |
| `GET /api/biomes?…` | Raw `width × height` Overworld biome ID bytes at Y=64 (`application/octet-stream`), or HTTP 400 for invalid parameters |
| `GET /api/structures?…` | Confirmed Overworld `village`, `igloo`, and `pillager_outpost` chunk-center pins inside an inclusive block bounding box (JSON), or HTTP 400 for invalid parameters |
| `GET /api/search?…` | A completed search, or HTTP 400 for a rejected interval, numeric range, or thread count |
| `POST /api/jobs/start?job=…&…` | Starts a job from the same search parameters and returns `{}` |
| `POST /api/jobs/batch?job=…&offset=…` | Runs or replays one batch and returns its matches and progress |

This request runs the known-seed smoke test.

```text
http://127.0.0.1:7878/api/search?start_seed=0&count=10000&mode=double&spawn_radius=512&hut_radius=128&threads=2
```

| Parameter | Behavior |
| --- | --- |
| `start_seed` | Signed 64-bit start seed. Defaults to 0 when omitted. Malformed values and ranges whose last seed exceeds `i64::MAX` return HTTP 400. Negative values and zero are valid. |
| `count` | Positive signed 64-bit count. Required. The last included seed is `start_seed + count - 1` and must fit in a signed 64-bit integer. |
| `mode` | Choose `general`, `double` or `quad`. Omission selects `quad`. Unknown or duplicate modes return HTTP 400. |
| `version` | Java version profile: `1.21.1`, `1.21.4`, or `1.21.5` (`1.21.5–1.21.11`). Defaults to `1.21.4`. An unsupported value returns HTTP 400. |
| `target` | Optional `estimated_spawn` searches around an estimate for each seed. Omit `target_x` and `target_z` in this mode. The widened origin search area must fit within signed 32-bit block coordinates. |
| `target_x`, `target_z` | Optional block coordinates for a custom target. Supply both with finite values and a search area within the signed block coordinate range. Omit both for origin. |
| `target_dimension` | Optional coordinate system `overworld` (default) or `nether`. Requires both custom coordinates. Nether X/Z are multiplied by 8 before validating the Overworld search area. Radii and generated huts use Overworld blocks. |
| `center_biome` | Optional canonical Overworld biome name such as `swamp` or `forest`. The API returns HTTP 400 for an empty name or a biome absent from the selected version. |
| `target_biome` | Optional canonical Overworld biome name at the evaluated target. The engine samples floored X/Z at block Y=64. With estimated spawn it checks each seed's estimate. With Nether coordinates it checks the projected Overworld point. Every supplied biome condition must match. |
| `nearby_biome`, `nearby_biome_radius` | Optional pair of a canonical Overworld biome name and a whole radius of 1–128 blocks. The engine samples inside the inclusive horizontal circle at Y=64. Incomplete or invalid pairs, duplicates, and out-of-bounds sampling areas return HTTP 400. |
| `min_villages`, `village_radius` | Optional pair requiring 1–256 biome-confirmed Overworld villages within a whole radius of 1–4096 blocks. The inclusive horizontal circle is measured to village chunk centers; Cubiomes confirms each placement with `isViableStructurePos(Village, ...)`. Incomplete or invalid pairs return HTTP 400. |
| `structure`, `min_structures`, `structure_radius` | Optional triple for `village`, `igloo`, or `pillager_outpost`; requires 1–256 viable starts whose chunk centers fall within the inclusive horizontal circle of 1–4096 Overworld blocks. Incomplete triples, unsupported types, and out-of-range values return HTTP 400. |
| `cluster_structure`, `cluster_count`, `cluster_radius`, `cluster_search_radius` | Optional quadruple for `village`, `igloo`, or `pillager_outpost`; requires `cluster_count` (2–32) confirmed starts within `cluster_search_radius` (1–4096 blocks) of the target that all fit inside a closed horizontal circle of radius `cluster_radius` (1–4096 blocks). Incomplete quadruples, unsupported types, and out-of-range values return HTTP 400. |
| `min_biomes`, `biome_diversity_radius` | Optional pair requiring 2–32 distinct Overworld biomes at Y=64 inside the closed horizontal circle around the floored resolved target, with a whole radius of 1–128 Overworld blocks. Incomplete or invalid pairs return HTTP 400. |
| `spawn_radius` | Finite positive distance from the selected target, default 512 blocks. Malformed or non-positive values return HTTP 400 instead of falling back to the default. |
| `hut_radius` | Finite positive distance from the candidate AFK point to the hut centers, default 128 blocks. Malformed or non-positive values return HTTP 400 instead of falling back to the default. |
| `threads` | Positive thread count for the request's Rayon pool, default 1. Malformed or non-positive values return HTTP 400 instead of falling back to the default. |

The response includes `startSeed`, `requested`, `scanned`, `elapsedSeconds`, and a `results` array. General results contain only `seed`, `targetX` and `targetZ`. Each hut result contains `seed`, `afkX`, `afkZ`, and `huts` as two or four X/Z pairs. Both `startSeed` and `results[].seed` are canonical signed decimal strings. Clients should keep them as text to preserve all 64 bits. Counts and coordinates remain numbers.
Estimated-spawn and Nether-projected results also include numeric `targetX`
and `targetZ` fields in evaluated Overworld blocks.

Use a fresh 32-character lowercase hexadecimal `job` ID for each search. The
server keeps one job in memory. Starting a new ID replaces the current job.
Retrying the same ID with the identical start query returns `{}` and keeps the
current progress. Reusing that ID with a different start query returns HTTP 409.
Browser requests to these routes must come from `127.0.0.1` or `localhost`.

Request the first batch with `offset=0`. After applying a response, use its
cumulative `scanned` count for the next offset. Each batch evaluates up to
50,000 seeds, up to 5,000 for estimated spawn, and up to 100 with a nearby
biome condition. The response reports `startSeed` for that batch, `requested` for the full
interval, `elapsedSeconds` for that batch, and `nextSeed` as a decimal string
or `null` at completion. Its `results` contain the matches from that batch.
General, nearby-biome and biome-diversity jobs evaluate up to 100 seeds per batch. Prefer jobs for dense searches because the one-shot endpoint buffers its entire JSON response.
If a response is lost, retry the same offset. The server replays its last
completed batch, including the final one. Unknown jobs, other offsets, and
requests to advance a completed job return HTTP 409.
