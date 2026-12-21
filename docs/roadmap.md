# Roadmap

[Verification guide](verification.md) · [Architecture](architecture.md) · [Usage](usage.md) · [Static hosting](static-hosting.md) · [Launch plan](launch-plan.md)

## Status

As of 17 December 2026, the [public app](https://seedscope-ahc.pages.dev/) searches Java 1.21.1 and 1.21.4 Overworld seeds in browser workers. The Rust CLI and loopback server provide the native reference. The static release was checked on desktop Chrome, mobile emulation and a Poco F5 running Fennec.

On 18 December 2026 the [public browser check](verification.md#public-browser-checks) confirmed that [General mode](usage.md#general-searches) runs without huts. The Java 1.21.4 village preset returned seeds 2 and 3 in the range 0–7. The check also covered double-hut inspection on seed 2120.

### Cartographer’s Workshop

The [Workshop](usage.md#cartographers-workshop) includes a first-visit example, Daylight and Candlelight themes, two map styles, rulers, seed filtering and sorting, previous/next inspection and temporary comparison pins. [Workshop checks](verification.md#workshop-checks) cover the distinction between a displayed example and actual matches.

### Composable conditions verified locally

The CLI, loopback server and browser workers accept ordered [condition rows](architecture.md#ordered-conditions). The editor includes a villages-near-spawn preset and restores the last accepted settings. Local Chrome checks covered 22 browser scenarios, repeated rows through sharing and storage, and keyboard editing at desktop and mobile widths. The Rust tests compared all biome rules, shapes and spacings with scalar samples on both profiles. See [local verification](verification.md#local-verification).

The production biome radius stays at 128 blocks. One full 2,048-block square took 8.2 seconds [natively](../spikes/nearby-biome/README.md) and 10.6 seconds [in WASM](../spikes/nearby-biome/wasm.md). Both measurements used step 1 and include all 16,785,409 samples.

## Next work in order

Keep search, inspection and comparison in one workspace. A player should be able to describe a site, see why a seed qualifies and compare it with another candidate without rebuilding the recipe. Add a new filter or map layer when it helps answer a concrete player question.

For each rule, define what counts as a match and show the measurement in the inspector. Provide a reproducible example, verify generation against [versioned Minecraft worlds](verification.md#verify-a-search-rule) and replay the same recipe in native and browser builds. Record [where the expected values came from](verification.md#sources-of-evidence).

### UI/UX research before implementation

**Proposed baseline — [Workshop V2.2](design-references/workshop-first-v2-2.html).** The [reference review and mockup comparisons](design-references/first-search.md) favor keeping the Workshop, with guidance inside the recipe panel, a rectangular map, a compact inspector and a results drawer. No independent players have tested the design yet. Reopen the layout decision only if testing reveals a problem that smaller changes cannot solve.

**20 December 2026 · Study deferred.** Participants are unavailable. Milestone 1 was implemented from [Workshop V2.2](design-references/workshop-first-v2-2.html) and the [production inventory](design-references/production-feature-inventory.md) and verified locally ([local verification](verification.md#local-verification)).

The V2.2 dry run at 1366×768 and 390×844 returned seeds 2 and 3, kept the three-village result separate from the five-village draft and restored the phone list position. Sharing was simulated. Verify real links in clean tabs and check physical phones separately. When participants are available, use the [private study](launch-plan.md#private-comparison) to check whether players can explain a match, compare worlds and predict what each link opens.

#### Production capabilities to preserve

| Area | Check in the redesigned Workshop |
| --- | --- |
| Search | Both supported Java profiles, General mode, double and quad huts, origin, estimated spawn, custom X/Z, ordered and repeated conditions, ranges, workers and limits. |
| Map | Accurate coordinates and rulers, pan and zoom, interactive pins, individual structure layers, biome highlighting, map styles, pixel artwork and both lighting themes. |
| Results and recovery | Local browser execution, pause and restore, saved sessions, persistent favorites, comparison pins, filtering, sorting, keyboard navigation, CSV export and existing recipe links. |
| Accessibility | Visible focus, labeled controls, keyboard return to the selected row, status announcements and meaningful selected and expanded states. |

### 1. Find and explain a first village world

**Verified locally & deployed (participant study deferred).** Start with one complete journey through the Workshop. The [first-visit review](launch-plan.md#what-the-review-found) found that the map can show more villages than qualify and that a changed draft can be shared alongside an older result. Address those risks before adding more choices to the editor.

- **Start.** Preview seed 2 for villages and 2120 for double huts. Label each as an example before the first scan. Keep the evaluated world visible when editing a completed search. Make “Villages near spawn” and the supported Java versions visible without opening a menu. Keep witch hut farms and custom conditions easy to reach. Put seed ranges, worker settings and limits under advanced controls.
- **Find.** Keep progress and completion visible beside the search action. On a phone, take players from the match count to the results, open the selected world at its summary and return to the same list position. For zero matches, offer to widen the radius or change the range without guessing why the search failed.
- **Explain.** Show how many village centers qualified, the minimum required, the radius and the nearest qualifying village's distance and coordinates. Identify estimated spawn and explain that terrain can change actual spawn. Highlight qualifying pins and keep unrelated layers optional. Label any map-wide totals separately.
- **Compare.** Offer collapsed, preview and expanded results. Show the nearest village distance and qualifying count. Keep the selected world visible when filtered out, show the visible and total counts and offer to clear the filter. Preserve the active phone tab when stepping between seeds.
- **Inspect.** Fit the map to its rectangular panel without distorting distances. Group layers in the map toolbar, place comparison beside the selected seed and keep additional coordinates expandable. Preserve the seed, target and view when panels reopen.
- **Share.** Offer **Share result** for the selected seed, Java version, evaluated settings and coordinates, and **Share search** for the current draft. Make the difference visible when settings change. Include brief instructions for using the seed in Minecraft Java.

**Design checks** — Refine spacing, pixel headings, field labels and touch targets in both themes. Explain estimated spawn, radius and AFK where players encounter them. Test keyboard and tap alternatives to dragging, focus restoration, enlarged text and screen-reader announcements of completion and filtered counts.

**Acceptance** — Run the Java 1.21.4 village preset over seeds 0–7. Expect seeds 2 and 3. For seed 2, the four centers within 1,024 blocks of estimated spawn (−24, 8) are now verified against Java 1.21.4 and 1.21.1 in [tests/known_seeds/java-1.21.4.md](../tests/known_seeds/java-1.21.4.md#seed-2-villages-near-estimated-spawn) (with saved-world spawn (−32, 66, 0) and nearest excluded village at 1,027.12 blocks). Change the minimum from three to five. Before rerunning, verify that sharing the result still reproduces seed 2 under the original rule. Run the edited search and expect no matches. Repeat the [first-visit tasks](launch-plan.md#first-visit-study) and confirm that the double-hut search still finds seed 2120.

### 2. Explore and explain any single seed

**Verified locally.** Why did this seed miss my village requirement? Players can enter any signed 64-bit seed via **Check a seed** or select a match, then inspect every condition in the evaluated recipe without short-circuiting. Both the loopback API (`GET /api/inspect`) and browser WASM (`wasm_inspect`) return the resolved target (distinguishing estimated spawn from fixed Origin/Overworld/Nether coordinates), hut-cluster gate status, per-condition pass/miss outcomes, eligible and nearest-excluded structure distances, thresholds, and sampling limits. Editing the draft leaves the evaluated seed and breakdown intact with **Restore last run**, and saved sessions are named after their conditions, target, and Java version so identically ranged searches stay distinguishable and independently recoverable.

**Acceptance** — Test a village center exactly on the radius, then shrink the radius by one block. Explain both outcomes. Changing a draft must leave the previous result and its explanation intact. Restore two similarly configured searches and check that each recovers its own settings and results.

### 3. Measure connected biomes and islands

**Verified locally.** Can I start in a large forest, or reach one within walking distance? Let players choose whether a patch must contain the target or intersect a nearby circle. The local editor, engine and workers support both scopes and island size filters with ABI v10. [Vanilla samples and saved-world checks](../tests/known_seeds/connected-areas.md) agree with the tested decisions on both Java profiles despite minor Cubiomes differences at biome boundaries. Selecting a result or favorite measures each area at Y=64. The inspector labels lower bounds and shows the sampling limit.

At Y=64, count side-connected blocks across the selected biomes. One chunk of area equals 256 blocks. Follow a patch outside the search circle within a 257 × 257 sample. Oceans bound island estimates and rivers connect land. Show a proven minimum as a lower bound. If the sample ends before the rule can be decided, report an incomplete measurement.

**Acceptance** — Check one-block intersections, mixed paths, diagonal contact and incomplete islands. Verify a passing and rejected case in each supported Java version. Show the estimate and sampling limits in the inspector. Measure search time and cancellation latency with each filter, both and neither.

### 4. Continue a search and compare results

**Verified locally.** Players can extend `max_results`-capped and `max_time`-capped searches with a fresh budget (both live and after restoring a saved session) from the exact next unchecked 64-bit seed boundary with zero gaps, zero duplicates, and preserved favorites across both browser WASM Workers and the local loopback runner. Single-seed inspection (`crate::recipe::inspect_seed`, `/api/inspect`, `wasm_inspect`) exposes the resolved target/spawn biome at `Y=64` and measured enclosing cluster radius, feeding a shared cached measurement pipeline across the Inspector, pinned comparison, and asynchronous cancellable ledger sorting (67-row biome sort measured at 248–292 ms across WASM and loopback). Keyboard navigation (`ArrowUp`/`ArrowDown`/`Home`/`End`, `[` / `]`, `Alt+Arrow*`) and **Copy visible** follow the filtered, sorted visible order with exact signed 64-bit digits while **Export CSV** retains full scan order. A collapsible **Storage & diagnostics** panel handles unavailable storage and malformed data, lets players review non-sensitive JSON diagnostics before copying or exporting, and resets only the affected storage slice (`sessions`, `favorites`, or `workspace`).

**Acceptance** — Compare a restored, extended scan with one uninterrupted scan. Check for gaps and duplicates. Compare the displayed measurements with the inspector and measure the cost on a large result set. Verify that keys and copy follow the visible order while CSV retains the full scan order. Test recovery with unavailable storage and malformed data. Let players review diagnostics before exporting and reset only the affected data.

### 5. Expand feature and generation coverage

**Verified locally.** Structure count and cluster conditions support optional biome restrictions validated against each structure's dimension and Java profile. Verified structure coverage spans 7 Overworld structures (`village`, `igloo`, `pillager_outpost`, `monument`, `mansion`, `ancient_city`, `trial_chambers`) and 3 Nether structures (`fortress`, `bastion`, `ruined_portal_n`), documented in the [capability table](architecture.md#capability-table) and [dimension-and-features fixtures](../tests/known_seeds/dimension-and-features.md) (`desert_pyramid` and `jungle_pyramid` remain excluded). Recipes support Nether biome generation and joint Overworld + Nether conditions with distances in each dimension's own blocks (`overworld / 8` for Nether), while the Workshop map inspector provides **Overworld** / **Nether** dimension and `Y` height controls over WASM ABI v11 and loopback HTTP. Unsupported options (End dimension, Nether connected areas, `pale_garden` on Java 1.21.1, and excluded pyramids) stay unavailable with clear explanations.

**Acceptance** — For every enabled combination, publish positive and rejected fixtures. Exercise a cross-dimension recipe where only one dimension passes. Keep unsupported controls unavailable and explain why.

### 6. Verify terrain measurements

**Verified locally (Cubiomes spline surface provider).** SeedScope exposes Overworld approximate surface heights via Cubiomes `mapApproxHeight` (`np[NP_DEPTH] / 76.0` at 1:4 quart-block coordinates, sea level ≈ `Y=63`) for Java 1.21.1 and 1.21.4 across native Rust, loopback HTTP, and browser WASM (`ABI v12`). Players can add **Point height** (`height`), **Median elevation** (`elevation`, radius 4–128 blocks), and **Terrain flatness** (`flatness`, spread `max - min` over the inclusive quart-block circle) conditions in Overworld recipes (unavailable in the Nether with explanation), inspect measured values and sample counts in the Inspector, and compare or sort results by height, median elevation, or spread. The height convention, 1:4 quart-block sampling grid, flatness formula, and coast/mountain/plains boundary fixtures are published in [docs/architecture.md](architecture.md#capability-table) and [tests/known_seeds/terrain-measurements.md](../tests/known_seeds/terrain-measurements.md) (noting that `mapApproxHeight` is a spline estimate and live in-game world error logs remain tracked separately).

**Acceptance** — Compare coast, mountain and plain samples with generated worlds. Record errors and check thresholds on both sides of the boundary.

## Exploratory work

Bedrock support depends on finding a suitable generation provider and independently checking biomes, features, spawn and terrain.

### Farm planning beyond witch huts (sequenced)

Farm planning beyond witch huts shares one unifying concept — verifiable spawning geometry paired with horizontal 24-block no-spawn / 128-block despawn AFK rings — sequenced by verification risk:

- **7. Slime-chunk clusters & shared AFK rings (Phase A — deployed & verified).** Implements exact Java 1.21.1/1.21.4 `WorldgenRandom.seedSlimeChunk` cluster search (`slime_cluster`, Overworld-only, `minimum` `1..=64`, `radius` `16..=512`, `cluster_radius` `16..=128`) across native Rust, loopback HTTP, and browser WASM (`ABI v13` tag 10), an Overworld **Slime chunks** map overlay (disabled in the Nether), Inspector breakdown, pinned comparison, ledger sorting by measured radius, and shared 24-block no-spawn / 128-block despawn horizontal AFK reference rings for both witch-hut and slime-cluster inspection. Documented in [docs/architecture.md](architecture.md#capability-table) and [tests/known_seeds/slime-chunks.md](../tests/known_seeds/slime-chunks.md).
- **8. Structure-surround biome filtering (Phase B — deployed & verified).** Extends Nether `fortress` `count` rows with an optional `surround` coverage predicate (`radius` `1..=128`, `minimum_percent` `1..=100`, nonempty Nether `biomes`, exact integer `100 × hits ≥ minimum_percent × total` at `Y=64`, WASM `ABI v14` tag `11 | 128`, shared `4,166,073` positions/seed preflight ceiling) across native Rust, loopback HTTP, and browser WASM, with Inspector `nearestQualifying` / `nearestCoverageMiss` evidence, Nether `Y=64` map ring, and explicit single-slice / no-crossroad limitations. Documented in [docs/architecture.md](architecture.md#capability-table) and [tests/known_seeds/dimension-and-features.md](../tests/known_seeds/dimension-and-features.md#fortress-surround-biome-coverage-fixtures-y--64).
- **9. Fixed-footprint multi-structure AFK planner (Phase C — deployed & verified).** Java 1.21.1 and 1.21.4 support 2–4 Overworld structures around one AFK point. Exact horizontal footprints cover rotated 7 × 9 or 9 × 7 Swamp Huts and 58 × 58 Ocean Monuments. The rotated 15 × 15 Pillager Outpost watchtower core excludes variable jigsaw extensions. Check vertical clearance in game. The Workshop shows matched boxes, AFK rings, and nearest misses. Verified locally and on Cloudflare Pages ([public browser checks](verification.md#public-browser-checks)); see the [verified boundary cases](../tests/known_seeds/fixed-footprint-afk.md) and [ABI v15](architecture.md#wasm-abi-v15).

## Shipped behavior and engineering evidence

- **Recipe.** Start with a hut cluster plus an optional biome at the cluster center. Define coordinate rounding and sampling height. Support origin and custom X/Z, derive region bounds from the search area, and evaluate every eligible cluster until one satisfies the full recipe. Include diagonal double-hut pairs that satisfy the radius rules. Keep quad huts defined as a contiguous 2×2 region square for the initial preset. The native library, CLI, loopback API, and local web app now support custom X/Z and optional center biome sampling.
- **Village count.** `VillageCountFilter` in `SearchFilters` requires `min_villages` (1–256) and `village_radius` (1–4096 whole Overworld blocks). It counts biome-confirmed villages whose chunk centers fall in the inclusive horizontal circle around the target, confirmed with Cubiomes `isViableStructurePos(Village, ...)`. Java 1.21.1 and 1.21.4 behavior is checked against vanilla fixtures; the loopback API accepts both values as query parameters.
- **Overworld structure count & clusters.** `StructureCountFilter` generalizes the compatible village filter for `OverworldStructure` values `village`, `igloo`, and `pillager_outpost`, using `structure`, `min_structures` (1–256), and `structure_radius` (1–4096). `StructureClusterFilter` adds confirmed structure clusters (`cluster_structure`, `cluster_count` 2–32, `cluster_radius` 1–4096, and `cluster_search_radius` 1–4096) with a lower-48-bit geometry prefilter and enclosing cluster highlights on the inspection map. Local browser WASM uses ABI v10 with a 116-byte request header. `desert_pyramid` and `jungle_pyramid` remain excluded: vanilla's `SinglePieceStructure.findGenerationPoint` rejects starts whose lowest terrain is below sea level, while Cubiomes' `NP_DEPTH >= 0.48` terrain approximation can produce false positives (seed `28`, region `(1, -1)`, chunk `(49, -15)`). See the verified [Java 1.21.4](../tests/known_seeds/java-1.21.4.md#overworld-igloo-starts) and [Java 1.21.1](../tests/known_seeds/java-1.21.1.md#overworld-igloo-starts) fixtures.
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
