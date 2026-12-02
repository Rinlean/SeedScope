# Roadmap

[Project overview](../README.md) · [Current architecture](architecture.md) · [Browser benchmark](../spikes/wasm-double-hut/README.md)

The goal is a standalone seed finder with the search and result-inspection capabilities of Chunk Base Seed Finder. A player should be able to describe a world, search for it, and inspect why each seed matched. Keep the engine in Rust, verify version-specific results, and show performance gains on repeatable workloads. [Reference workflow](https://www.chunkbase.com/apps/seed-finder)

## Status

| Capability | Status |
| --- | --- |
| Java double and quad witch-hut searches, coordinate results, CSV | Working through the CLI and local web app around **Origin (0, 0)** with end-to-end Pass 1 + Pass 2 timing. See the [coverage limits](architecture.md#accuracy-and-coverage). |
| Public browser delivery | The Windows Chrome WASM spike reproduced native results for one double-hut recipe. A hosted preview and mobile measurements are pending. |
| Version selection, true spawn, custom targets, recipe conditions, map rendering | Disabled placeholders or planned capabilities in the local web UI (with the map preview explicitly labeled as a static placeholder). |
| Live results, stop and continue, saved searches | Planned. |
| Bedrock | Part of the parity goal. A generation provider and fixture coverage remain open. |

Native Rust was the initial release direction. The WASM results justify a public preview experiment. The release packaging decision is open. Keep the native CLI as a reference and performance baseline during the experiment.

## Next work in order

### 1. Make the existing search controls accurate

**Status: Done** (branch `accurate-search-controls`). The web UI labels the target **Origin (0, 0)**, disables unsupported controls (`Version`, `Preset`, `Spawn`, `Custom`, `The Nether`, extra condition builders, and map zoom tools), removes the inert `flat` dropdown and remove-condition control, labels the map preview as a static placeholder, and requires valid hut and range inputs. `elapsedSeconds` now measures both Pass 1 geometry and Pass 2 Cubiomes checks, malformed API parameters return HTTP `400`, [architecture.md](architecture.md) is updated, and the 10,000-seed double-hut smoke test confirmed seed `2120` in both the CLI and HTTP API (a live rendered browser check remains optional before merge).

Start with one small PR. Label the current target **Origin (0, 0)**, mark version selection, other targets, presets, and additional conditions as unavailable, and explain that the map is a placeholder. Require the hut inputs for a search. Make completed timing include both geometry and Cubiomes checks, and update the API and docs together if the response contract changes.

**Done when** the 10,000-seed double-hut smoke test still finds seed `2120`, no active-looking control silently changes nothing, and the reported completion time accounts for both search passes.

### 2. Establish the correctness baseline and run a hosted preview

- **Search baseline.** Verified the Java 1.21.4 Overworld implementation against [representative vanilla structure starts](../tests/known_seeds/java-1.21.4.md). The native engine pins Cubiomes to that profile, checks valid clusters in deterministic order, and preserves signed 64-bit seeds through the loopback API, table, and CSV. In the 10,000-seed origin double-hut smoke run, the CLI, HTTP API, and bounded reference agreed on all 12 results and their hut coordinates, including seed `2120`. A two-worker Windows run took 47.76 ms in the CLI and 47.10 ms through HTTP. The pre-change CLI run took 46.53 ms with the same 12 matches.
- **Hosting experiment.** The [WASM preview](https://seedscope-wasm-preview.budgetquestapis.workers.dev/) is live. Public HTTPS checks passed on desktop Chrome and in mobile viewport and touch emulation. All six runs returned the known 672 matches. [Measurements and method](../spikes/wasm-double-hut/README.md#hosted-results)

The recorded matrix covers Windows desktop Chrome and desktop mobile emulation.
The native loopback remains the development path for the complete workflow
while physical phone performance and first-release packaging are pending.

### 3. Ship one complete Java search workflow

- **Recipe.** Start with a hut cluster plus an optional biome at the cluster center. Define coordinate rounding and sampling height. Support origin and custom X/Z, derive region bounds from the search area, and evaluate every eligible cluster until one satisfies the full recipe. Include diagonal double-hut pairs that satisfy the radius rules. Keep quad huts defined as a contiguous 2×2 region square for the initial preset. The native library, CLI, loopback API, and local web app now support custom X/Z and optional center biome sampling.
- **Job.** Process bounded seed batches off the UI thread, emit sweep progress and confirmed results, and stop at a completed batch boundary. Continue with the same recipe and next unchecked interval. Changing the recipe starts a new search. The native batch runner and resume cursor are verified. Browser job controls are pending.
- **Result inspection.** Plot the target, hut centers, and candidate AFK point on a scaled coordinate view. Display the evaluated edition, version, and recipe. Preserve the exact seed through copy and CSV export.

**Done when** adding the biome condition changes the expected fixture's result set, stop and continue match the uninterrupted result set with no skips or duplicates, and the complete workflow works on the chosen delivery target.

### 4. Improve performance against the verified workflow

Start with cheap geometry rejection, reuse placements across nearby checks, and reuse generation state within each worker where valid. Benchmark before and after on the same machine, release build settings, seed intervals, and worker counts. Include common double-hut and rare quad-hut workloads. Record wall time, time to first verified match, CPU time, and the memory metric used.

For eligible quad recipes, experiment with Cubiomes' lower-48-bit candidate generation. Prove that the candidate strategy covers every eligible seed in the requested interval, then run full world-seed biome checks. Compare exact result sets against the exhaustive reference over bounded ranges. Keep exhaustive scanning for recipes where no valid shortcut exists.

**Done when** a reproducible workload improves in wall time or CPU time while producing identical results. Keep cold-start measurements separate from warm scan timings.

## Path to parity

| Area | Work after the first complete Java workflow |
| --- | --- |
| Java version and dimension coverage | Add a tested matrix for editions, versions, and dimensions. Implement estimated spawn and coordinate conversion for Overworld and Nether targets. Surface unsupported combinations. |
| Recipe coverage | Add structure counts and clusters, nearby biome rules, biome patches and diversity, island sizing, terrain height, and flatness. Record sampling step and model limits where they affect results. |
| Exploration and repeat searches | Add generated biome layers, map navigation, highlighted matches, favorites, persistent sessions, time and result limits, and shareable recipes. |
| Bedrock | Investigate generation providers early. Treat biome, structure, spawn, and terrain coverage as separate milestones. Verify each supported combination against fixtures before exposing it. |

The parity scope is the Seed Finder workflow and its map-based result inspection. Other standalone Chunk Base tools are outside this roadmap.
