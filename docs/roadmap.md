# Roadmap

[Project overview](../README.md) · [Current architecture](architecture.md) · [Browser benchmark](../spikes/wasm-double-hut/README.md)

The goal is a standalone seed finder with the search and result-inspection capabilities of Chunk Base Seed Finder. A player should be able to describe a world, search for it, and inspect why each seed matched. Keep the engine in Rust, verify version-specific results, and show performance gains on repeatable workloads. [Reference workflow](https://www.chunkbase.com/apps/seed-finder)

## Status

| Capability | Status |
| --- | --- |
| Java double and quad witch-hut searches | The CLI and local web app support origin, estimated spawn, and custom targets. Target, cluster-center, nearby-biome, village-count, generalized Overworld structure-count, Overworld structure-cluster, and biome-diversity conditions and end-to-end timing are available. See the [coverage limits](architecture.md#accuracy-and-coverage). |
| Public browser delivery | **Live on Cloudflare Pages:** [seedscope-ahc.pages.dev](https://seedscope-ahc.pages.dev/) serves the full-parity 9-file static WASM/Web Worker bundle (verified on Windows desktop Chrome, desktop Chrome mobile emulation, and physical Android hardware: Poco F5 / Fennec Firefox, 12 matches in ~0.14 s on the 10k origin double-hut run). Runs 100% on the visitor's CPU with no hosted search API or local install, and remains compatible with GitHub Pages. |
| Result inspection | The web app renders an interactive Overworld biome map at Y=64 with pan/zoom navigation, live biome readout, highlighted match rings/connectors, biome highlighting, and confirmed `village`/`igloo`/`pillager_outpost` structure pins alongside exact coordinates, seed copy, and CSV export. |
| Live results, stop and continue, saved searches | Live results, Stop, and Continue work while the page and engine are open. Shareable recipe URLs, optional confirmed-match and scan-time limits, browser favorites, and persistent `localStorage` sessions are available. |
| Bedrock | Part of the parity goal. A generation provider and fixture coverage remain open. |

### Public app delivery direction

- **Decided long-term public app goal:** Ship SeedScope as a statically hosted web application (Cloudflare Pages as the primary public deployment target, while remaining compatible with GitHub Pages). Each visitor's CPU performs seed scans and computes coordinates locally in the browser via WebAssembly and Web Workers. The public app has **no hosted search API** and requires **no local installation**.
- **Current live deployment:** [seedscope-ahc.pages.dev](https://seedscope-ahc.pages.dev/) serves the full-parity static browser app (built from `target/static-site`), covering Java 1.21.1 / 1.21.4 Overworld double and quad witch-hut searches, target/center/nearby/diversity biome filters, Overworld structure-count and structure-cluster filters, exact signed 64-bit seed handling, interactive biome map + confirmed structure pin inspection, CSV export, favorites, `localStorage` sessions, shareable recipe URLs, responsive progress, pause/continue, and cancellation. Automated deployment verification (`scripts/verify-static-deployment.mjs`) passed on desktop Chrome and desktop mobile emulation, and physical-device verification passed on a Poco F5 running Fennec (Firefox for Android, 12 matches in ~0.14 s on the default 10,000-seed origin double-hut run). The earlier single-recipe [Workers prototype preview](https://seedscope-wasm-preview.rinlean.workers.dev/) is retained only as a historical spike.
- **Worker memory & hosting headers:** The default public app uses **independent Web Workers** (each with its own WASM linear memory and Cubiomes generator), which runs on standard static hosts (including Cloudflare Pages and GitHub Pages) without cross-origin isolation headers. Any **optional future shared-memory WASM threading** mode is separate, gated on `crossOriginIsolated`, and requires hosts to serve `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` (supported through `_headers` on Cloudflare Pages and Workers Static Assets, unavailable on GitHub Pages). See [static hosting](static-hosting.md).
- **Native reference & local paths:** Retain the native Rust CLI and loopback HTTP API as the reference oracle, performance baseline, and local execution path.

## Next work in order

### 1. Make the existing search controls accurate

**Status: Done** (branch `accurate-search-controls`). The web UI labels the target **Origin (0, 0)**, disables unsupported controls (`Version`, `Preset`, `Spawn`, `Custom`, `The Nether`, extra condition builders, and map zoom tools), removes the inert `flat` dropdown and remove-condition control, labels the map preview as a static placeholder, and requires valid hut and range inputs. `elapsedSeconds` now measures both Pass 1 geometry and Pass 2 Cubiomes checks, malformed API parameters return HTTP `400`, [architecture.md](architecture.md) is updated, and the 10,000-seed double-hut smoke test confirmed seed `2120` in both the CLI and HTTP API (a live rendered browser check remains optional before merge).

Start with one small PR. Label the current target **Origin (0, 0)**, mark version selection, other targets, presets, and additional conditions as unavailable, and explain that the map is a placeholder. Require the hut inputs for a search. Make completed timing include both geometry and Cubiomes checks, and update the API and docs together if the response contract changes.

**Done when** the 10,000-seed double-hut smoke test still finds seed `2120`, no active-looking control silently changes nothing, and the reported completion time accounts for both search passes.

### 2. Establish the correctness baseline and run a hosted preview

- **Search baseline.** Verified the Java 1.21.4 Overworld implementation against [representative vanilla structure starts](../tests/known_seeds/java-1.21.4.md). The native engine pins Cubiomes to that profile, checks valid clusters in deterministic order, and preserves signed 64-bit seeds through the loopback API, table, and CSV. In the 10,000-seed origin double-hut smoke run, the CLI, HTTP API, and bounded reference agreed on all 12 results and their hut coordinates, including seed `2120`. A two-worker Windows run took 47.76 ms in the CLI and 47.10 ms through HTTP. The pre-change CLI run took 46.53 ms with the same 12 matches.
- **Hosting experiment.** The [WASM preview](https://seedscope-wasm-preview.rinlean.workers.dev/) is live. Public HTTPS checks passed on desktop Chrome and in mobile viewport and touch emulation. All six runs returned the known 672 matches. [Measurements and method](../spikes/wasm-double-hut/README.md#hosted-results)

The full-parity static bundle is now live on Cloudflare Pages at [seedscope-ahc.pages.dev](https://seedscope-ahc.pages.dev/) and verified across desktop Chrome, desktop mobile emulation, and physical Android hardware (Poco F5 / Fennec Firefox). The native loopback path remains the local reference oracle and performance baseline.

### 3. Ship one complete Java search workflow

- **Recipe.** Start with a hut cluster plus an optional biome at the cluster center. Define coordinate rounding and sampling height. Support origin and custom X/Z, derive region bounds from the search area, and evaluate every eligible cluster until one satisfies the full recipe. Include diagonal double-hut pairs that satisfy the radius rules. Keep quad huts defined as a contiguous 2×2 region square for the initial preset. The native library, CLI, loopback API, and local web app now support custom X/Z and optional center biome sampling.
- **Village count.** `VillageCountFilter` in `SearchFilters` requires `min_villages` (1–256) and `village_radius` (1–4096 whole Overworld blocks). It counts biome-confirmed villages whose chunk centers fall in the inclusive horizontal circle around the target, confirmed with Cubiomes `isViableStructurePos(Village, ...)`. Java 1.21.1 and 1.21.4 behavior is checked against vanilla fixtures; the loopback API accepts both values as query parameters.
- **Overworld structure count & clusters.** `StructureCountFilter` generalizes the compatible village filter for `OverworldStructure` values `village`, `igloo`, and `pillager_outpost`, using `structure`, `min_structures` (1–256), and `structure_radius` (1–4096). `StructureClusterFilter` adds confirmed structure clusters (`cluster_structure`, `cluster_count` 2–32, `cluster_radius` 1–4096, and `cluster_search_radius` 1–4096) with a lower-48-bit geometry prefilter and enclosing cluster highlights on the inspection map. Browser WASM uses ABI v7 with a 112-byte request header. `desert_pyramid` and `jungle_pyramid` remain excluded: vanilla's `SinglePieceStructure.findGenerationPoint` rejects starts whose lowest terrain is below sea level, while Cubiomes' `NP_DEPTH >= 0.48` terrain approximation can produce false positives (seed `28`, region `(1, -1)`, chunk `(49, -15)`). See the verified [Java 1.21.4](../tests/known_seeds/java-1.21.4.md#overworld-igloo-starts) and [Java 1.21.1](../tests/known_seeds/java-1.21.1.md#overworld-igloo-starts) fixtures.
- **Biome diversity.** `BiomeDiversityFilter` requires `min_biomes` (2–32) and `biome_diversity_radius` (1–128 whole Overworld blocks). It counts distinct biomes at Y=64 inside the closed horizontal circle around the floored resolved target. The loopback API accepts both values as query parameters and batches up to 100 seeds for these searches.
- **Job.** The loopback app processes bounded seed batches in Rust and shows progress and confirmed results as batches finish. Stop pauses at a completed batch boundary. Continue keeps the recipe and resumes at the next unchecked seed. Search starts a new job with the current settings.
- **Result inspection.** The selected-result view plots the target, hut centers, and candidate AFK point at a shared block scale. It shows the evaluated edition, version, and recipe. Seed copy and CSV preserve exact signed digits.

**Done when** adding the biome condition changes the expected fixture's result set, stop and continue match the uninterrupted result set with no skips or duplicates, and the complete workflow works on the chosen delivery target.

### 4. Improve performance against the verified workflow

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

## Path to parity

| Area | Work after the first complete Java workflow |
| --- | --- |
| Java version and dimension coverage | Java 1.21.1 and 1.21.4 support estimated spawn and Nether-coordinate projection for Overworld searches. The official dimension data in both versions specifies a coordinate scale of 1 for the Overworld and 8 for the Nether. Add verified generation conditions in additional versions and dimensions over time. |
| Recipe coverage | Target, cluster-center, and nearby biome filters sample at Y=64; verified Overworld structure counts, structure clusters, and biome diversity are available. Add biome patches, island sizing, terrain height, and flatness. Record sampling step and model limits where they affect results. |
| Exploration and repeat searches | Favorites, persistent `localStorage` sessions, optional confirmed-match and scan-time limits, shareable recipe URLs, generated biome layers, map navigation, confirmed structure pins, and highlighted matches are available. |
| Bedrock | Investigate generation providers early. Treat biome, structure, spawn, and terrain coverage as separate milestones. Verify each supported combination against fixtures before exposing it. |

The parity scope is the Seed Finder workflow and its map-based result inspection. Other standalone Chunk Base tools are outside this roadmap.

The [nearby-biome probe](../spikes/nearby-biome/README.md) compares exact
bulk and per-block sampling and provides a verified radius-boundary fixture.
