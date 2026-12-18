# Historical Seed Finder comparison

> **Archived 18 December 2026.** This record preserves earlier research. Its proposed priorities and instructions to repeat comparisons are retired. Use the [roadmap](roadmap.md) for scope and the [verification guide](verification.md) for release checks.

18 December 2026 · [Roadmap](roadmap.md#next-work-in-order) · [Usage](usage.md) · [Live SeedScope](https://seedscope-ahc.pages.dev/)

**SeedScope already finds new seeds without huts.** The live Java 1.21.4 village preset returned seeds 2 and 3 in an eight-seed scan. The biggest open questions are how to compare spawn-relative results fairly and how to measure connected patches. A separate known-seed atlas would serve a different use case.

## Which Chunk Base tool?

Searched [Google for chunkbase seed finder](https://www.google.com/search?q=chunkbase+seed+finder) in the shared desktop browser. Verified names against the [Apps directory](https://www.chunkbase.com/apps/) and the apps themselves. Seed Finder and Seed Map displayed 8 December 2026 (MC 26.4).

| Tool | Input and purpose | Browser check |
| --- | --- | --- |
| [Seed Finder](https://www.chunkbase.com/apps/seed-finder) | Choose criteria and generate matching seeds. | Ran the Village Cluster preset, inspected matches and extended the run. |
| [Seed Map](https://www.chunkbase.com/apps/seed-map) | Explore one supplied or random seed across many layers. | Loaded the [first result’s exact map link](https://www.chunkbase.com/apps/seed-map#seed=-4817250021834066211&platform=java_1_21_4&dimension=overworld&x=-16&z=16). Verified the signed seed and Java profile, toggled Village and switched to Nether. Fortress and bastion controls appeared. Selected The End, but did not verify End markers. |
| [Village Finder](https://www.chunkbase.com/apps/village-finder) | Locate villages within a world. | The same seed and version carried over. Entered X 400, Z −320, clicked Go! and zoomed. The immediate URL still had the previous center. |
| [Biome Finder](https://www.chunkbase.com/apps/biome-finder) | Explore biome distribution within a world. | Selected At Y and saw the Y=40 control. A marker showed River at X 400, Y 55, Z −320. Marker height and slice setting are separate readings. |
| [Seed Finder for Slime Chunks](https://www.chunkbase.com/apps/seed-finder-slimes) | Separate legacy search for a pattern of required, excluded and ignored chunks. | Opened the grid and read its instructions. Page dated 2014 (MC 1.8). No search or current compatibility check. |

The directory calls the focused maps **Chunk Finders**. Their existence does not establish that every mapped feature is available as a Seed Finder condition. Randomizing a map also gives no guarantee that it meets a recipe.

## Reproducible browser checks

1. In Seed Finder select Java 1.21.4, Any seed, Village Cluster and Spawn. The editor showed one nearby Feature row requiring three villages within 220 m in any biome. Despite the preset name, this used a count, separate from the Feature Cluster control. Search returned 10 matches after roughly 15.6k candidates. Next seed showed `-6057329237113480412`. Favorited it, used Search more and Stop, and saw 11 total after the last update with one favorite retained. Removed the test star. Random runs will vary.
2. Opened Settings and Map settings. Concurrency offered Auto and a thread control. The preview offered dimension, biome height, shading, dimming, feature visibility, jump to anchor and expansion. Switched the draft to Speedrun. Results remained labeled Changed. The Overworld required a Plains Village within 112 m. The Nether tab required a fortress and a bastion remnant within 192 m each. Added a Feature Cluster row and saw separate search and flat cluster radii. Did not run this draft.
3. On live SeedScope choose Java 1.21.4, Villages near estimated spawn, start 0, scan 8. Inspect seed 2 at (−24, 8). Seed 3 showed (8, 8). The preset requires at least three villages within 1,024 blocks. Inspection showed Y=64, pins, layers and biome highlighting.
4. With the same Java profile, choose double huts, Origin, no optional conditions, radii 512 and 128, start 2120, scan 1. Inspect returned candidate AFK (−96, −360) and hut centers (−200, −392) and (8, −328). This works on main without the parked example screen.

### A result that depends on the target

Replayed the first Chunk Base match, `-4817250021834066211`, as a one-seed General scan with at least three villages on live SeedScope. Keep the seed as decimal text throughout.

| App and target | Radius in blocks | Outcome |
| --- | ---: | --- |
| Chunk Base Spawn | 220 | Match. Open in Seed Map linked to (−16, 16). |
| SeedScope Estimated spawn | 220 | No match |
| SeedScope Estimated spawn | 1,024 | Match. Inspect reported (−8, 24). |
| SeedScope Custom Overworld (−16, 16) | 220 | Match. Inspect confirmed the edited recipe. |

Changing only the SeedScope target changed the verdict at 220. The link records a map center. It cannot establish the exact point used internally by Chunk Base. SeedScope estimates a climate-selected chunk center and counts viable village chunk centers in an inclusive circle. Check actual spawn, village reference points and distances in a generated world before deciding whether either calculation needs correction.

## Baselines and evidence

- **Main** started clean on `main...origin/main` at `2527521` (PR #19). Checked the [form](../web/index.html), [app](../web/app.js), [usage](usage.md), [roadmap](roadmap.md), and the live workflows above. This supersedes the 17 December huts-only deployment comparison. Browser behavior does not prove byte identity with main.
- **Parked** worktree `readme-marketing-assets...origin/readme-marketing-assets` was clean at `5a728b5`. Read its diff and [branch usage guide](https://github.com/Rinlean/SeedScope/blob/5a728b5/docs/usage.md). The latest vault handoff `2026-12-18-chatgpt-seedscope-shuffle-polish-pushed` confirms no deployment from this branch. It adds a 2120 example, themes, styled maps and rulers, seed substring filtering, sorting by seed or farthest hut, ordered navigation and temporary comparison pins. CSV retains full scan order. Starting a search clears the example until Inspect. Persistent map display and automatic first selection were suggestions. No branch UI retest or changes.
- **In progress** · `connected-area-fixtures` had 17 changed or untracked files on the same base. The handoff reports 5/8 tasks previously verified. Excluded from main and production claims.

## Coverage by workflow

Supported means the named action exists. Partial means the available scope or semantics differ. Missing means no equivalent identified on main. The [Seed Finder guide](https://www.chunkbase.com/apps/seed-finder) supplements the observed controls. Only the steps above were exercised end to end.

| Capability | Chunk Base | SeedScope main | Remaining difference |
| --- | --- | --- | --- |
| New seed discovery | Presets and editable conditions | **Supported** · General, double and quad modes, repeated AND rows, clear and restore last run | One named village preset. Add examples only for executable recipes. |
| Candidate source | Opened Default, Pattern, Sister and Anomaly panels. Sister lists 65,535 alternatives and warns of repeats. | **Partial** · Explicit signed start and scan count | No equivalent pattern, sister or anomaly generators. |
| Edition and profile | Selector included Java, Java Large Biomes and Bedrock, including Java 26.4 and Bedrock 26.70 | **Partial** · Java 1.21.1 and 1.21.4 | Verify each profile and feature independently. Menu entries alone prove no accuracy. |
| Target | Spawn, origin, custom | **Supported** · Estimated spawn, origin, custom X/Z | Spawn and distance conventions need explicit comparison. |
| Dimensions | Joint Overworld and Nether search. Seed Map also lists End. | **Partial** · Overworld generation only. Custom Nether X/Z multiply by eight. | No Nether evaluation or End atlas. |
| Biome filters | Target Biome, nearby Biomes and Biome Variance | **Partial** · Target, nearby sets with Any, All, Only, None and minimum distinct count | Distinct count does not demonstrate identical variance semantics. |
| Sampling | Guide describes circle or square, up to 2,048 m and grids as fine as 4 m | **Partial** · Nearby and diversity radius 1–128, circle or square, Y −64…319, step 1, 4 or 16 | Step 1 checks every block. Coarser grids can miss exclusions. Inspection stays at Y=64. |
| Connected area | Target minimum size and nearby Biome Patch in chunks | **Missing** | Measure an entire connected set even if only its edge enters the search area. |
| Island and terrain | Island, point height, nearby median height and Flatness where supported | **Missing** | Separate biome-derived islands from verified surface measurements. |
| Structures | Feature counts with biome restrictions and Feature Cluster | **Partial** · Village, igloo, pillager outpost counts 1–256 and clusters 2–32, radii up to 4,096. Dedicated hut geometry. | Limited catalog, no per-feature biome constraint. Avoid enabling terrain-dependent starts on placement alone. |
| Run control | Concurrency, live totals, Stop and Search more | **Partial** · Threads, progress, time and match caps, Stop and Continue within a job | Extending a finished budget and resuming a saved snapshot need separate guarantees. |
| Review and export | Next/previous, favorites, Copy all, recipe link | **Partial** · Inspect, copy one, starred filter, persistent searchable favorites with bulk copy, CSV, saved sessions and draft link | Full result list copy and keyboard traversal remain distinct from favorites. |
| Result map | Preview layers, height, dimensions, expansion and Seed Map handoff | **Partial** · Pan, zoom, fit, highlight biome, pins, radii and AFK geometry | No independent atlas, arbitrary Y view or equivalent full-map transfer. |
| Known seed lookup | Seed Map and dedicated finders | **Missing** as an unconditional viewer | A scan of one seed still requires a passing recipe. |
| Recovery | Download diagnostics and Reset app data controls | **Partial** · Saved data clear actions | No comparable reviewed diagnostic bundle. |

## Priorities and acceptance checks

Priorities below are recommendations. The [roadmap](roadmap.md#next-work-in-order) sets the confirmed sequence. A parity gap alone creates no commitment.

| Priority and status | Work | Acceptance check |
| --- | --- | --- |
| P0 proposed | Preserve the signed village example as a regression case | Record both targets, distances and village coordinates. Check radius boundaries against vanilla and replay on native and WASM. Explain any disagreement before changing spawn logic. |
| P1 roadmap step 1 | Connected target sets, intersecting patches and island estimates | Test mixed sets, diagonal contact, one-block intersection, continuation outside the radius and incomplete measurements. Define chunk conversion and river treatment. |
| P1 roadmap workflow | Extend runs and improve inspection | Compare split and uninterrupted scans for gaps and duplicates after restore. Keep selected seed, favorites, accepted version and target through edits, keyboard navigation, copy and expanded map. |
| P2 roadmap step 2 | Feature-specific biomes, more verified starts and profiles, then Nether and joint filters. Investigate Bedrock separately. | Require positive and rejected fixtures per capability. Reject a joint recipe when only one dimension passes. Disable unsupported combinations. |
| P2 roadmap workflow | Diagnostics and targeted recovery | Preview exported fields and test denied storage and corrupted data without losing unrelated favorites. |
| P3 roadmap step 3 | Point height, median and flatness | Define surface, grid and formula. Compare coast, plain and mountain samples with generated worlds at thresholds above and below the cutoff. |
| P2 proposed extra | Inspect any signed seed without a recipe | Open a rejected seed directly, jump to X/Z, change supported layers and reopen a link with exact seed, version and view. Reuse the inspector before building separate finder pages. |
| P2 proposed extra | Explain matches and near misses | For one seed show per-row pass/fail, nearest eligible features, measured distance and sampling warnings. Reproduce the 220-block case without rerunning a broad search. |
| P3 proposed extra | Optional alternate candidate sources | Start with deterministic sister enumeration. Test uniqueness, exhaustion and resume. Label version-specific limitations before considering pattern or anomaly modes. |

**Advantages worth preserving** include reproducible signed intervals, exact step-1 small-area scans, CLI and loopback automation, CSV, favorites tied to accepted recipes and hut-specific AFK geometry. These are concrete SeedScope strengths. This review did not exhaustively test whether other tools offer equivalents.

## Local verification

On 17 December 2026 the local ABI v9 build passed the locked Rust suites in debug and release. The WASM parity script matched 53 API cases, 6 CLI cases, 5 biome grids, 5 sets of structure pins and 36 validation failures. Positive and negative composed recipes covered General, double and quad on Java 1.21.1 and 1.21.4.

Chrome checked the static bundle under root and subpath hosting. The UI suite exercised browser workers, native loopback and static pages using loopback. It covered repeated nearby rows, exact signed seeds, pause and resume, replacement searches, result caps, CSV and inspection after edits. These checks apply to the local build. The public deployment still needs a separate check.

## Evidence and limits

The earlier suite results above are historical. This audit did not rerun native tests, verify vanilla worlds, benchmark engines, exercise mobile, test Bedrock or Large Biomes generation, validate all presets or specialized finders, or test downloads, reset, reload persistence and clipboard contents. No numerical equivalence claim follows from similarly named controls.

## Recheck after a release

Record the reference update date, SeedScope commit and deployed files checked. Run each example with a known positive and negative seed on each supported profile and engine. Record the target, shape, height, sample spacing and selected features. Distinguish missing controls from incorrect results and from expected differences in approximation. Update the table and [next milestone](roadmap.md#next-work-in-order) together.
