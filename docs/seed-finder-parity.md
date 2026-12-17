# Seed Finder feature comparison

[Roadmap](roadmap.md#next-work-in-order) · [SeedScope usage](usage.md) · [Public app](https://seedscope-ahc.pages.dev/)

Reviewed 17 December 2026 against SeedScope `c09881c` and the [Chunk Base Seed Finder guide](https://www.chunkbase.com/apps/seed-finder) dated 8 December 2026 (MC 26.4). The comparison covers searches and result inspection. It excludes standalone Chunk Base apps.

**Update for local builds** - [General mode](usage.md#general-searches) runs target filters independently of huts. The tables below describe the audited deployment at `c09881c`. Recheck the public bundle after deployment.

## Local verification

On 17 December 2026 the local ABI v9 build passed the locked Rust suites in debug and release. The WASM parity script matched 53 API cases, 6 CLI cases, 5 biome grids, 5 sets of structure pins and 36 validation failures. Positive and negative composed recipes covered General, double and quad on Java 1.21.1 and 1.21.4.

Chrome checked the static bundle under root and subpath hosting. The UI suite exercised browser workers, native loopback and static pages using loopback. It covered repeated nearby rows, exact signed seeds, pause and resume, replacement searches, result caps, CSV and inspection after edits. These checks apply to the local build. The public deployment still needs a separate check.

## What a player can search for

| Example | Audited deployment | Missing step |
| --- | --- | --- |
| Two huts near origin plus a nearby plains biome | Supported on both Java profiles within the biome radius limit | None for this recipe |
| Three villages near estimated spawn | A hut cluster is mandatory | Run the village count alone |
| Forest or taiga at the target with a minimum connected area | One target biome, no area threshold | Multi-selection and target component size |
| A large patch with just one edge inside the search area | Only biome presence inside the circle | Measure the intersecting component across the boundary |
| An island start near a village | Village filter available with huts | Independent conditions and island measurement |
| A flat building site near spawn | Unavailable | Verified terrain samples and a defined flatness metric |
| Overworld village plus Nether fortress | Unavailable | Nether generation, feature checks and joint evaluation |

## Coverage by workflow

The reference column summarizes the official [setup and conditions](https://www.chunkbase.com/apps/seed-finder) and [search, results and troubleshooting guide](https://www.chunkbase.com/apps/seed-finder). “Available” describes the user action. It does not establish identical generation, rounding, sampling or results.

| Area | Chunk Base reference | SeedScope status and limits |
| --- | --- | --- |
| Editions and versions | Java and Bedrock with version selection | **Partial** · Java 1.21.1 and 1.21.4 only. The guide's release label does not enumerate every supported version. |
| Starting a recipe | Editable presets and custom conditions | **Missing** · Preset selector disabled. Fixed fields require two or four huts. |
| Target | Origin, estimated spawn, custom location | **Available** · Same three choices. Spawn is approximate. Custom Nether coordinates project to Overworld blocks. |
| Dimensions | Conditions in both dimensions must pass | **Missing** · Every check runs in the Overworld. Coordinate conversion alone cannot find Nether structures. |
| Area controls | Per-condition circle or square up to 2,048 blocks, configurable sample spacing for many scans | **Partial** · Exact circular nearby and diversity scans up to 128 blocks at Y=64. Structure radii reach 4,096. No general shape or spacing selector. |
| Biome predicates | Selection sets with all, any, only and exclusion rules, optional height | **Partial** · One target, one AFK-center and one nearby biome field at Y=64. Diversity supports a minimum of 2–32 distinct biomes. |
| Connected biomes | Minimum area in chunks at the target or for patches intersecting the area | **Missing** · Counting distinct IDs or finding one matching block cannot establish connectivity. |
| Islands and terrain | Overworld island size, point height, regional median height and flatness where supported | **Missing** · A biome slice cannot establish surface elevation or shoreline. |
| Features | Counts, biome restrictions and compact groups | **Partial** · Village, igloo and pillager outpost counts (1–256) and clusters (2–32), plus specialized huts. No per-feature biome selection. |
| Running a search | Thread control, live matches, limits, stop and extend | **Partial** · Worker choice, live progress, match and time caps, Stop and Continue within a range. Extending a completed capped run with a fresh budget is separate work. |
| Editing | Indicate changes, undo to last run, clear conditions | **Missing** · Saved recipes can be reopened. No equivalent edit-and-undo flow. |
| Inspection | Step through seeds, highlight matches, change layers, dimension and height, expand map, open Seed Map | **Partial** · Pan, zoom, read biomes and inspect confirmed pins, radii and hut geometry on a Y=64 Overworld map. Missing the broader view controls and external handoff. |
| Saving and copying | Current-search favorites, list copy and automatic local restoration | **Partial** · Persistent cross-search favorites, saved sessions, individual seed and favorites copy, CSV and recipe links. Restoring a snapshot does not guarantee a resumable engine job. |
| Shortcuts and support | Keyboard actions, diagnostics download and app reset | **Missing** · Separate clear actions exist for saved data. No equivalent shortcut set or diagnostic export. |

## Evidence and limits

- The [form](../web/index.html), [browser state](../web/app.js), [runner](../web/search-runner.mjs) and [ABI codec](../web/wasm-abi.mjs) matched the corresponding public deployment files byte for byte on the review date. This check did not exercise the deployed WASM binary.
- The [Rust evaluator](../src/lib.rs) applies optional conditions after hut selection. [Spawn evaluation](../src/spawn.rs) also relies on hut candidates. [Biome and structure checks](../src/biome/mod.rs) define the engine limits. See the [fixture directory](../tests/known_seeds/) and [browser checks](../scripts/verify-web-ui.mjs).
- The comparison uses published behavior and source inspection. It does not establish numerical equivalence on identical seeds. The guide does not specify all connectivity, island, cluster or terrain algorithms. Record SeedScope's own definitions and compare known worlds before claiming agreement.
- Keep exact signed seed ranges, CLI automation, CSV, shareable recipes, durable favorites and AFK geometry when expanding coverage. Native/WASM agreement is a separate test from feature coverage.

## Recheck after a release

Record the reference update date, SeedScope commit and deployed files checked. Run each example with a known positive and negative seed on each supported profile and engine. Record the target, shape, height, sample spacing and selected features. Distinguish missing controls from incorrect results and from expected differences in approximation. Update the table and [next milestone](roadmap.md#next-work-in-order) together.
