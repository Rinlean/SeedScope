# Roadmap

[Verification guide](verification.md) · [Architecture](architecture.md) · [Usage](usage.md) · [Static hosting](static-hosting.md)

## Status

As of 17 December 2026, the [public app](https://seedscope-ahc.pages.dev/) searches Java 1.21.1 and 1.21.4 Overworld seeds in browser workers. The Rust CLI and loopback server provide the native reference. The static release was checked on desktop Chrome, mobile emulation and a Poco F5 running Fennec.

On 18 December 2026 the [public browser check](verification.md#public-browser-checks) confirmed that [General mode](usage.md#general-searches) runs without huts. The Java 1.21.4 village preset returned seeds 2 and 3 in the range 0–7. The check also covered double-hut inspection on seed 2120.

### Cartographer’s Workshop

The [Workshop](usage.md#cartographers-workshop) includes a first-visit example, Daylight and Candlelight themes, two map styles, rulers, seed filtering and sorting, previous/next inspection and temporary comparison pins. [Workshop checks](verification.md#workshop-checks) cover the distinction between a displayed example and actual matches.

### Composable conditions verified locally

The CLI, loopback server and browser workers accept ordered [condition rows](architecture.md#ordered-conditions). The editor includes a villages-near-spawn preset and restores the last accepted settings. Local Chrome checks covered 22 browser scenarios, repeated rows through sharing and storage, and keyboard editing at desktop and mobile widths. The Rust tests compared all biome rules, shapes and spacings with scalar samples on both profiles. See [local verification](verification.md#local-verification).

The production biome radius stays at 128 blocks. One full 2,048-block square took 8.2 seconds [natively](../spikes/nearby-biome/README.md) and 10.6 seconds [in WASM](../spikes/nearby-biome/wasm.md). Both measurements used step 1 and include all 16,785,409 samples.

## Next work in order

Prioritize questions players can answer about a world. For each new search rule, define what counts as a match, show the measurement in the inspector and provide a reproducible example. Use [versioned Minecraft fixtures](verification.md#verify-a-search-rule) to check generation and compare native and browser results to catch implementation differences.

### 1. Measure connected biomes and islands

A player choosing a base site may want a large forest underfoot or a large forest within walking distance. Let them choose whether the patch must contain the target or just intersect the search area. Measure selected biome sets in chunk-area units. Use the search boundary to select patches and continue measuring beyond it. Specify connectivity, conversion, sampling and an explicit outcome for incomplete measurements.

**Acceptance** — Test a patch with only one in-range block, a mixed-biome component, diagonal contact and an incomplete island. Label a biome-based island estimate and document treatment of rivers, oceans and limits. Keep surface terrain claims separate.

### 2. Expand feature and generation coverage

Add feature-specific biome constraints and more verified starts. Establish a version capability table with vanilla fixtures before enabling newer Java profiles. Add actual Nether generation, then joint Overworld and Nether conditions with distances in each dimension's blocks. Investigate Bedrock providers independently, tracking biome, feature, spawn and terrain support separately.

**Acceptance** — For every enabled combination, publish positive and rejected fixtures. Exercise a cross-dimension recipe where only one dimension passes. Keep unsupported controls unavailable and explain why.

### 3. Verify terrain measurements

Validate a surface-height provider per profile before adding point height, nearby median elevation or flatness. Publish the height convention, sampling grid and flatness formula.

**Acceptance** — Compare coast, mountain and plain samples with generated worlds. Record errors and check thresholds on both sides of the boundary.

## Continue a search and compare results

Players should be able to pause a long scan, return to promising seeds and understand the results even after editing a recipe. These improvements can ship alongside the engine milestones.

- **Search continuity** — Extend a capped search with a fresh budget while retaining results and favorites. Verify no gaps or duplicates against one uninterrupted scan, including after restoration.
- **Result inspection** — Extend the existing previous/next controls with keyboard shortcuts, copy the filtered list and expand the map without losing the selected seed. Add height and dimension selection as providers become available. Preserve the evaluated version and target when handing off to a larger map.
- **Explain a result** — For a single seed, show which conditions passed, the resolved target, distances to eligible structures and any sampling limits. Check a village just inside and just outside the radius.
- **Recovery** — Add a user-reviewed diagnostics export and targeted reset. Test with unavailable storage and malformed saved data.

## Shipped behavior and engineering evidence

- **Recipe.** Start with a hut cluster plus an optional biome at the cluster center. Define coordinate rounding and sampling height. Support origin and custom X/Z, derive region bounds from the search area, and evaluate every eligible cluster until one satisfies the full recipe. Include diagonal double-hut pairs that satisfy the radius rules. Keep quad huts defined as a contiguous 2×2 region square for the initial preset. The native library, CLI, loopback API, and local web app now support custom X/Z and optional center biome sampling.
- **Village count.** `VillageCountFilter` in `SearchFilters` requires `min_villages` (1–256) and `village_radius` (1–4096 whole Overworld blocks). It counts biome-confirmed villages whose chunk centers fall in the inclusive horizontal circle around the target, confirmed with Cubiomes `isViableStructurePos(Village, ...)`. Java 1.21.1 and 1.21.4 behavior is checked against vanilla fixtures; the loopback API accepts both values as query parameters.
- **Overworld structure count & clusters.** `StructureCountFilter` generalizes the compatible village filter for `OverworldStructure` values `village`, `igloo`, and `pillager_outpost`, using `structure`, `min_structures` (1–256), and `structure_radius` (1–4096). `StructureClusterFilter` adds confirmed structure clusters (`cluster_structure`, `cluster_count` 2–32, `cluster_radius` 1–4096, and `cluster_search_radius` 1–4096) with a lower-48-bit geometry prefilter and enclosing cluster highlights on the inspection map. Local browser WASM uses ABI v9 with a 116-byte request header. `desert_pyramid` and `jungle_pyramid` remain excluded: vanilla's `SinglePieceStructure.findGenerationPoint` rejects starts whose lowest terrain is below sea level, while Cubiomes' `NP_DEPTH >= 0.48` terrain approximation can produce false positives (seed `28`, region `(1, -1)`, chunk `(49, -15)`). See the verified [Java 1.21.4](../tests/known_seeds/java-1.21.4.md#overworld-igloo-starts) and [Java 1.21.1](../tests/known_seeds/java-1.21.1.md#overworld-igloo-starts) fixtures.
- **Biome diversity.** `BiomeDiversityFilter` requires `min_biomes` (2–32) and `biome_diversity_radius` (1–128 whole Overworld blocks). It counts distinct biomes at Y=64 inside the closed horizontal circle around the floored resolved target. The loopback API accepts both values as query parameters and batches up to 100 seeds for these searches.
- **Job.** The loopback app processes bounded seed batches in Rust and shows progress and confirmed results as batches finish. Stop pauses at a completed batch boundary. Continue keeps the recipe and resumes at the next unchecked seed. Search starts a new job with the current settings.
- **Result inspection.** The selected-result view plots the target, hut centers, and candidate AFK point at a shared block scale. It shows the evaluated edition, version, and recipe. Seed copy and CSV preserve exact signed digits.

### General mode verification

The direct spawn reference checks village pins within 1,024 blocks for seeds 0-7 on both profiles. None qualifies for the default spawn double-hut search. The projected target fixture verifies seed 257 at (4000, 3920). Legacy coverage keeps all 12 default origin double matches over seeds 0 through 9,999, including seed 2120.

On Windows, three release CLI runs of `search 1000 --mode general --threads 4 --min-villages 1 --village-radius 1024` on Java 1.21.4 produced the following measurements. Times are median engine times. Memory is the highest process peak working set reported by Windows across the runs.

| Target | Matches | Time | Peak working set |
| --- | ---: | ---: | ---: |
| Origin | 887 | 30.92 ms | 5.86 MiB |
| Estimated spawn (`--estimated-spawn`) | 915 | 789.28 ms | 6.39 MiB |

The Chrome UI test ran the origin recipe with 500 seeds and one worker. WASM and loopback each returned 442 rows after pause and resume. Pause took 25.6 ms and 28.6 ms respectively. Cancellation through completion of a replacement query took 28.8 ms and 33.7 ms. These single-run UI measurements include 25 ms polling.

### Native performance baseline

Reusing neighboring quad placements reduced median end-to-end engine time from
617.1 ms to 555.0 ms (10.1%) on Windows with a Ryzen 7 5700X. All 16 ordered
matches, including coordinates, were identical on every run. A double-hut control
returned the same 86 matches and measured 437.9 ms before and 427.8 ms after.

To reproduce, build the native executable before and after the quad change
with `cargo build --release --locked`. Run the builds on separate loopback ports.
On each build, run one warm-up per query, then alternate build order across five
trials. Compare the `elapsedSeconds` median and the full `results` arrays.

```text
/api/search?mode=quad&start_seed=-500000&count=1000000&target_x=-590.5&target_z=308.25&spawn_radius=1024&hut_radius=256&threads=2
/api/search?mode=double&start_seed=-50000&count=100000&threads=2
```

Start with cheap geometry rejection, reuse placements across nearby checks, and reuse generation state within each worker where valid. Benchmark before and after on the same machine, release build settings, seed intervals, and worker counts. Include common double-hut and rare quad-hut workloads. Record wall time, time to first verified match, CPU time, and the memory metric used.

The vendored Cubiomes lower-48-bit quad generator filters by a three-dimensional
farm enclosure. Its Barely list and `isQuadBase` both miss a confirmed SeedScope
match at seed `26298249187672994` with the default origin recipe and a 128-block
hut radius. The salt-adjusted low 20 bits for its anchor are `0x68739`, and the
farm enclosure radius is 131.427. All four hut centers lie within 128 blocks of
the candidate AFK point `(-68, -56)`, and Mojang's 1.21.4 server produced all
four starts. The native evaluator keeps exhaustive
coverage for the current recipes. Any future candidate generator needs to cover
the exact horizontal center rule and preserve the full world-seed biome checks.

**Done when** a reproducible workload improves in wall time or CPU time while producing identical results. Keep cold-start measurements separate from warm scan timings.

### Estimated-spawn feasibility

Computing Cubiomes' estimate for every seed took 24.8 seconds for 10,000
Java 1.21.4 seeds on one Windows worker. A prototype first checked for a
biome-confirmed cluster around a broader origin target, then estimated spawn
only for those seeds and ran the original recipe around each estimate. For
seeds 0 through 9,999, 512-block target radius, and 128-block hut radius, it
made 279 spawn estimates and returned the same 14 ordered matches in 1.30
seconds, with identical coordinates.

For the vendored Java 1.21 profiles, the estimator searches at most 2,048
blocks from origin, then at most 512 blocks from the first estimate, and
snaps to a chunk center. A 2,576-block origin bound includes the snap.
Adding that bound to the target radius keeps every candidate that could pass
the original radius around estimated spawn. The final evaluation must use
the per-seed estimate and report it with the result. This check covers the
estimator's search geometry. Actual in-game spawn also depends on terrain.
See the [prototype and reproduction commands](../spikes/estimated-spawn/README.md).


The [nearby-biome probe](../spikes/nearby-biome/README.md) compares exact
bulk and per-block sampling and provides a verified radius-boundary fixture.
