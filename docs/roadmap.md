# SeedScope Master Development Plan (v1.0 & Beyond)

[Verification guide](verification.md) · [Architecture](architecture.md) · [Usage](usage.md) · [Static hosting](static-hosting.md)

## Shipped Baseline (Milestones 1–9 · WASM ABI v17)

SeedScope searches Minecraft Java 1.21.1, 1.21.4, 1.21.5–26.1 (`1.21.5–26.1.2`), 26.2, 26.3, and 26.4+ (`26.4–26.4.1`). The Rust CLI and loopback HTTP API provide the native reference for the browser’s [WASM workers](../web/). The [verification guide](verification.md) distinguishes local parity and UI checks from checks on the [public build](https://seedscope-ahc.pages.dev/).

- **Search and inspect.** Run General searches without huts, find Double or Quad Witch Huts, or inspect a single seed. Choose origin, custom coordinates or estimated spawn. Inspection distinguishes qualifying starts from other map pins.
- **Combine conditions.** Count or cluster seven Overworld structures (village, igloo, pillager outpost, ocean monument, woodland mansion, ancient city and trial chambers) and three Nether structures (fortress, bastion and ruined portal). Combine Overworld and Nether rules, filter by Nether biomes and measure biome coverage around a fortress.
- **Measure the landscape.** Search for nearby biomes, diversity, connected Overworld biome areas and islands. Spline-based `height`, `elevation` and `flatness` measure estimated terrain. Consult the [accuracy limits](architecture.md#accuracy-and-coverage) before planning a build.
- **Plan farms.** Inspect slime-chunk clusters and shared 24/128-block AFK rings. The Overworld multi-structure planner fits supported fixed footprints around a common AFK point. Check vertical distances, spawning conditions and any core-only footprints in game.
- **Keep and compare finds.** Pause, resume or extend a scan, restore saved sessions, keep persistent favorites, pin a comparison and export CSV. **Share result** preserves the inspected seed and evaluated recipe. **Share search** sends the current draft. Storage diagnostics help explain local persistence problems.

Use the [vanilla fixtures](../tests/known_seeds/) to check generation claims and the [nearby-biome probe](../spikes/nearby-biome/README.md) to reproduce sampling and radius boundaries.

## Product Vision & UX Principle

A casual seed hunter should be able to choose a preset, run it and explain why a world qualifies. A technical farm planner should be able to edit that same recipe in detail. Start with Presets and an editable Natural-Language Recipe Summary. Keep technical and farm sections collapsible, with active conditions visible in the summary even when collapsed.

Preserve the `#spyglass` mark, Minecraft structure sprites and [Pixelarticons 2.4.2 (MIT)](design-references/pixelarticons/LICENSE) for Minecraft goals and landmarks. Use 16px Lucide inline SVGs for quiet UI chrome. Keep `web/` free of a frontend build step, retain license notices and preserve existing URLs and `localStorage` data across upgrades.

## Phase 1 — Living World Scope UI/UX Redesign + Issue #21

Follow the [interactive reference](design-references/living-world-scope.html) and local OpenSpec change `redesign-workshop-v2-2-layout`. Keep the live world canvas full-bleed behind frosted floating instrument pods. Preserve equal block scale on both axes as panels resize.

1. Offer **Overworld Noon Light** and **Midnight Scope Dark** through a clearly labeled segmented **Light / Dark** toggle. Show the selected state in both themes.
2. Anchor a four-step first-visit walkthrough to the recipe, telemetry, specimen strip and theme controls. Allow skipping and reopening through **Guide**. Distinguish example worlds from completed searches.
3. Reveal detailed rules on demand. Hovering a landmark draws a bearing vector and shows distance and direction. Make the same information available by focus and touch.
4. Give every result a **Biome Strata** preview in the specimen strip. Expand to the full ledger for filtering, pinning and comparison. Preserve selection, scroll position and focus when returning from inspection.
5. At widths ≤ 900px, keep all baseline actions reachable and the map usable. Check phone layouts, laptop layouts, keyboard navigation and both themes with real searches, saved sessions and existing links.

Run the [cross-phase gates](#cross-phase-verification-gates) and verify the walkthrough and toggle on desktop and mobile. After Tasks 1–5 are implemented (and before the Phase 3 first-visit study), run `unslop-anything` in read-only `review` / `scan web/` mode (and `follow-up` after fixes) as a UX and accessibility QA pass for keyboard focus, 200% zoom, mobile clipping, contrast, and honest loading/error/empty states. Keep `unslop` for targeted visual polish only, and do not run `unslop-anything treat` or `style` presets over the approved Living World Scope design; waive intentional brand choices (`#spyglass`, Minecraft structure sprites, Pixelarticons, frosted floating pods) in `.unslop-anything/chart.md` if used. Sync the Quick start and Showcase steps in [README.md](../README.md) with the Living World Scope controls. After acceptance, close [Issue #21](https://github.com/Rinlean/SeedScope/issues/21) and archive `openspec/changes/redesign-workshop-v2-2-layout`.

## Phase 1.5 — Living World Scope Visual & Ergonomic Polish + Issue #29 *(shipped)*

Planned targeted UI/UX polish pass capturing all **Noticeable** and **Minor** findings from the post-Phase-1 read-only `unslop-anything review` (19/24 Outpatient; Specificity `4/4`, Truth `4/4`). Keep the approved Living World Scope architecture and tokens intact (no generic restyling or build step) and complete before the Phase 3 media refresh and first-visit study.

### Noticeable polish

1. **Structure pin layering (`web/styles.css`):** Give `.plot-structure-pin.is-recipe-match` an explicit `z-index` above non-matching pins (and consider mild visual de-emphasis on non-recipe pins while highlights are active) so non-recipe badges (`T`, `I`, etc.) never paint on top of matched recipe sprites.
2. **Phone Map tab vertical chrome (`web/styles.css` at `≤ 900px`):** Reclaim map viewport height on phones (where three stacked top bars, the scale pill, a two-row bottom map toolbar, and the Matched Worlds dock currently occupy ~45% of a `390×844` screen) by tightening the phone top chrome, condensing the bottom map toolbar toward a single compact row, and/or defaulting Matched Worlds collapsed on the phone Map tab.
3. **Axis ruler insets (`web/styles.css`, `web/coordinate-plot.mjs`):** Inset `.survey-rulers` labels inside the unobstructed map stage (or suppress edge ticks that collide with floating pods and narrow phone frames) so world-coordinate labels (`-1000`, `-2000`) are not sliced at the viewport perimeter.
4. **Telemetry action-row layout (`web/index.html`, `web/styles.css`):** Reflow the right **Selected result** action buttons (`Copy seed`, `Share result`, `Favorite`, `Pin seed`, `← n / N →`) from three uneven rows into two balanced rows so `Favorite` is not orphaned and more **Coordinates** landmarks remain visible without scrolling at `1366×768`.

### Minor polish & detector triage

5. **Desktop Recipe footer redundancy (`web/index.html`, `web/styles.css`):** Hide or suppress `#view-matches` inside the Recipe pod when the bottom **Matched worlds** dock is already visible on desktop, freeing vertical space and avoiding unnecessary inner scrolling in the Recipe pod at `1366×768`.
6. **Phone top-nav spacing (`web/styles.css`):** Even out horizontal spacing across `Scope`, `Favorites`, `About`, `Guide`, and `Light | Dark` in the narrow phone header so `Favorites`/`About` are not crowded next to a wider gap before `Guide`.
7. **Pin hover feedback (`web/styles.css`):** Replace `transform: scale(1.15)` hover growth on `.plot-structure-pin:hover` (`hover-scale`) with crisp surface/ring emphasis that preserves exact spatial positioning.
8. **Guide coachmark framing & metadata formatting (`web/styles.css`, `web/app.js`):** Revisit the 4px top accent stripe on `#tour-coachmark` (`edge-stripe`) in favor of a cohesive quiet border or header cue, and review middle-dot metadata joins (`template-punctuation` in recipe summaries and saved-session titles) where cleaner line/label separation improves scanability.
9. **Standing waivers:** Intentional SeedScope instrument decisions (`#spyglass`, Minecraft structure sprites, Pixelarticons, frosted floating pods, compact tracked-caps micro-labels, text-paired live `In-browser engine` status dot, and live-updated `0%` initial `#progress-label` markup) are kept via inline ignore comments where needed so future scans do not re-flag them.

### Issue #29 — One-click `/tp` & Quick Export

Folded into Phase 1.5 so Telemetry and Specimen Strip layout changes land together before Phase 3 media refresh ([Issue #29](https://github.com/Rinlean/SeedScope/issues/29)):

10. **Landmark coordinate & `/tp` copy actions (`web/index.html`, `web/coordinate-plot.mjs`, `web/styles.css`):** Added sibling one-click coordinate (`x, z`) and `/tp @s <x> ~ <z>` copy buttons next to **Target**, **Candidate AFK**, **Hut 1–4**, **Farm/Slime AFK**, and qualifying structure rows in `#inspector-coordinates`, with `type="button"`, descriptive `aria-label`s, `>= 24×24` CSS px hit targets, and `role="status"` live feedback (preserving focus and `renderLandmarks` in-place DOM reconciliation).
11. **Quick export (`web/index.html`, `web/app.js`, `web/styles.css`):** Extracted shared `exportResults(format)` (`csv` / `json`) using the evaluated recipe and surfaced compact **CSV** / **JSON** export buttons in the **Matched worlds** header beside **Expand results** (plus **Export JSON** beside **Export CSV** in the expanded ledger toolbar).

### Phase 1.5 verification gate

Run `unslop-anything follow-up` inspecting previously unchecked views (desktop Dark, phone Light, `200%` zoom, `Favorites`/`About` overlays, and active Guide coachmark) alongside desktop Light and phone Dark, then run `./scripts/build-static-site.ps1 -Verify`, `node scripts/verify-web-ui.mjs`, and `git diff --check`. Reference and close [Issue #29](https://github.com/Rinlean/SeedScope/issues/29) in the PR once verified.

## Phase 2 — Engine Performance & Coverage Upgrades (Pre-v1.0)

### 2A. Production estimated-spawn prefilter *(shipped)*

Promoted from the [estimated-spawn prototype](../spikes/estimated-spawn/README.md) into [src/spawn.rs](../src/spawn.rs) for eligible Double and Quad hut searches across native CLI, loopback HTTP jobs and browser WASM. Expands the origin radius by 2,576 blocks (`2,048 + 512 + chunk-center snap`), checks wide-cluster viability and re-evaluates survivors against each seed’s estimated spawn, returning bit-identical ordered results (`tests/estimated_spawn.rs`, `tests/wasm_abi.rs`).

### 2B. WASM SIMD and worker throughput *(shipped)*

Benchmarked `+simd128` and `wasm-opt -O3` separately against scalar WASM across desktop and emulated phone (`4×` CPU throttle) in [spikes/wasm-throughput/README.md](../spikes/wasm-throughput/README.md). Shipped `mc_seed_finder.simd.wasm` (`+simd128` Rust + C, +8.3% single-thread fixed double huts, +3.1% 4-thread estimated-spawn huts, full 483-case native parity) alongside the compatible `mc_seed_finder.wasm` scalar fallback selected via runtime `WebAssembly.validate` feature detection in `web/search-runner.mjs`. Rejected `wasm-opt -O3` after it regressed biome/Cubiomes throughput by 6–13%. Tuned `NEARBY_BIOME` worker batches from `16 / 4` to `8 / 2`, cutting pause-drain latency by 31–50% while preserving desktop and phone throughput.

### 2C. Newer Java versions and WASM ABI v17

- **Stage 1 (`1.21.5–1.21.11` & WASM ABI v16) *(shipped)*:** Audited Mojang's official `1.21.5` and `1.21.11` server jars against `1.21.4` (`overworld.json` and `nether.json` climate trees and all `structure_set`/`has_structure` tags are bit-identical across `1.21.5–1.21.11`). Pinned vendored Cubiomes (`e61f90580c`) with verified `tables/btree215.h` (all 20 expanded `25w02a` Pale Garden climate boxes) and `isViableFeatureBiome(Mansion)` support for `pale_garden`. Added `JavaVersion::V1_21_5` (`1.21.5`, now labeled `Java 1.21.5–26.1`), bumped WASM ABI to v16 (version code `2`), rebuilt scalar + SIMD WASM artifacts, and added vanilla-verified positive and rejected fixtures in [tests/known_seeds/java-1.21.5.md](../tests/known_seeds/java-1.21.5.md).
- **Stage 2 (`26.1–26.4.1` & WASM ABI v17) *(shipped)*:** Audited Mojang's official Java 25 server jars for `26.1`, `26.1.1`, `26.1.2`, `26.2`, `26.3`, `26.4`, and `26.4.1` against `1.21.11`. Confirmed `26.1–26.1.2` is worldgen-identical to `1.21.5–1.21.11` and `26.4.1` is bit-identical to `26.4`. Generated and cross-verified `btree262.h` (`sulfur_caves`), `btree263.h` (`dappled_forest`, 19-way R-tree), and `btree264.h` (`ice_caves` + tightened cave humidity) directly from Mojang's `Climate.RTree`, wired `MC_26_2`/`MC_26_3`/`MC_26_4` and biome IDs `187–189` across Cubiomes, Rust, WASM ABI v17 (version codes `3–5`), and `web/` palettes, and added vanilla-verified fixtures in [tests/known_seeds/java-26.md](../tests/known_seeds/java-26.md). Deferred `abandoned_camp` (`26.3+`) as a searchable structure to a follow-up.

## Phase 3 — v1.0 Launch Readiness, Media Refresh & Public Pilot

Refresh the README, screenshots, [walkthrough](assets/walkthrough.mp4) and [comparison image](assets/comparison.png) in `docs/assets/` using the working Living World Scope build. Follow the [media guide](media.md). Keep public promotion on hold until the release candidate passes the checks below.

### Pre-launch readiness

- [ ] Run the [first-visit study](#first-visit-study). Resolve and retest incorrect explanations, recovery failures and misdirected links.
- [ ] Check both themes on a laptop and physical phone. Test touch, zoomed text, keyboard focus and screen-reader announcements for completion and filtering with NVDA or VoiceOver.
- [x] On Java 1.21.4, search seeds 0–7 for three villages within 1,024 blocks of estimated spawn. Expect seeds 2 and 3. Confirm seed 2 has four qualifying centers and compare it with seed 3.
- [x] With seed 2 selected, change the minimum to five without rerunning. Open each link in a clean session. **Share result** must restore seed 2 with the three-village rule. **Share search** must load five. Rerunning the edited range should return no matches.
- [x] Repeat the original village search over seeds 0–127. Expect 67 matches. Select seed 2 and filter by `3`. Confirm 10 of 67 remain, seed 2 stays mapped and clearing the filter restores the list.
- [ ] Reproduce both the village example and double huts on seed 2120 on the public build and in vanilla. For huts use origin, target radius 512 and hut radius 128. Verify the shared link independently. Record version, settings, coordinates, limitations and in-game captures.
- [x] Test the in-app feedback and mismatch route. Ask for version, seed, recipe, expected behavior and observed result.
- [ ] Run a post-Phase-3 `unslop-anything follow-up` review after the first-visit study, physical-phone touch-target check, NVDA/VoiceOver pass, and media refresh to verify the release candidate (targeting a clean `24/24` with any remaining phone touch-target or screen-reader findings resolved).
- [ ] Check refreshed media and links against the release candidate. Optionally tag `v1.0.0` with release notes and tested downloads.

### First-visit study

Invite five to eight first-time users across desktop and physical phones, including casual and technical players. Start fresh with the guide closed. Give one prompt at a time without coaching. Retest recurring problems with fresh participants where possible.

| Player prompt | What to observe |
| --- | --- |
| “What are you looking at? What has happened so far?” | Distinguishes the example from a completed personal search. |
| “Find a world with villages near spawn.” | Identifies the Java version, starts the appropriate search within 60 seconds and notices completion without help. |
| “Pick a world. Why does it qualify?” | Explains the qualifying count, minimum and radius, and recognizes that spawn is estimated. |
| “Look at another world and decide which you prefer.” | Gives a concrete reason and returns to the same place in the list on a phone. |
| “How would you play in this world?” | Finds the seed, identifies the matching Java version and explains how to use the coordinates. |
| “Try another search, then send a friend the first world.” | Recovers the first search without rebuilding it. Predicts which seed and settings a recipient would receive. Verify delivery on the working build. |

Record device, build, first wrong turn, time to start, help given, completion and the player's own explanation. The 60-second target is provisional. Report outcomes by device with participant counts. Investigate recurring failures before widening promotion, especially a mistaken match count or a link to the wrong search.

### Four-week public pilot

| Week | Action | What to learn |
| --- | --- | --- |
| 1 | Prepare three reproducible finds. Lead with an in-game image, then show how to repeat the search. Record baseline traffic if available. | Can another player reproduce each find from the post? |
| 2 | Try one seed showcase in r/minecraftseeds. Address early problems before a separate farm-focused post in r/technicalminecraft. | Which players try a search, and where do they get stuck? |
| 3 | Turn the clearest example into a short video. Invite dream-world requests and reproduce a few within supported versions. | Which requests are hard to express with today's controls? |
| 4 | Group reports by frequency and impact. Publish a short follow-up with fixes and remaining limits where allowed. | Expand outreach, revise the examples or pause to fix the main obstacle? |

Check each community's current rules on self-promotion, links and flair. Ask moderators when unclear. Disclose that you maintain SeedScope. Share only where invited or permitted. Consider Minecraft Discord channels for follow-up and Rust or open-source communities for a separate engineering write-up about browser workers and verification.

Record weekly reproductions, confusing steps, accuracy reports, requests and changes by channel. Count visits and completed searches separately if available. Keep seeds and recipes out of analytics.

## Phase 4 — Post-v1.0 Exploratory Roadmap

### 4A. End dimension support

Investigate End biome and structure generation, dimension-specific coordinates and map inspection. Establish vanilla fixtures and native/browser parity before exposing search controls.

### 4B. Bedrock Edition feasibility and support

Assess available generation libraries, licensing and version coverage. Validate candidate features against Bedrock worlds independently of Java fixtures. Decide which features can be supported reliably before committing to an edition selector.

### 4C. Older Java Edition profiles

Evaluate older Java profiles already present in vendored Cubiomes in priority order:

- **Modern 3D multi-noise (`1.18.2`, `1.19.2`/`1.19.4`, `1.20.6`):** Lowest-friction expansion (same `Y = -64..319` Overworld, terrain splines, and 5 Nether biomes); requires per-version gating for newer biomes/structures (`pale_garden` 1.21.4+, `trial_chambers` 1.21+, `cherry_grove` 1.20+, `ancient_city`/`mangrove_swamp`/`deep_dark` 1.19+) and vanilla jar fixtures.
- **Nether Update (`1.16.1` / `1.16.5`):** Optional specialist target for technical/speedrunning players; requires `Y = 0..255` 2D biome layers, disabling 1.18+ terrain splines and newer structures, legacy biome names, and `1.16.1` Fortress/Bastion `30/26` spacing.
- **Legacy (`≤ 1.15`, e.g. `1.12.2`, `1.8.9`, `1.7.10`):** Deferred unless requested for a specific version, due to per-version biome ID/palette, structure, and vanilla-fixture maintenance overhead.

### 4D. Random seed search & duplicate-free traversal

Add a **Random** seed-order mode alongside the existing linear `start_seed..start_seed + count` scan (plus a one-click **Random seed** roll in the **Check a seed** control).

- **Minecraft random seed behavior:** When a player leaves the Java Edition seed box blank, `WorldOptions.randomSeed()` calls `RandomSource.create().nextLong()` (`LegacyRandomSource`, seeded via `RandomSupport.generateUniqueSeed()`), yielding a signed 64-bit `long` (`i64::MIN..=i64::MAX`) from a 48-bit LCG state space. World creation itself accepts any signed 64-bit `i64` seed, so SeedScope's random mode targets the full signed 64-bit domain with no 48-bit LCG bias.
- **Duplicate-free, allocation-free generator:** Avoid stateful PRNGs paired with a `HashSet` (which would bloat WASM memory and add cross-thread contention). Map `(run_key: u64, index: u64) -> i64` through a fixed-cost, allocation-free 64-bit bijection (Weyl-sequence step with odd constant `0x9E37_79B9_7F4A_7C15` followed by the SplitMix64 / Stafford Mix13 invertible finalizer). Define the traversal domain as `0..=u64::MAX` with checked advancement and an explicit exhaustion state (`u128` next-index or `u64` cursor + `exhausted` flag), guaranteeing **no repeats before traversal exhaustion** across native Rayon threads and browser Web Workers (benchmark throughput against linear scans during implementation).
- **Precision-safe wire contract & progress:** Serialize `run_key` and `cursor` as decimal strings in JSON, URLs, and `localStorage`, parse them as `BigInt` in JS, and pass fixed-width little-endian `u64` fields in the binary WASM ABI v18 request header (`src/wasm_abi.rs` + `web/wasm-abi.mjs`). Replace linear `next_seed` assumptions in job/worker progress with sequence-aware progress cursors rather than overloading `next_seed`.
- **Lifecycle, verification, and sharing:** **Continue / Resume / Extend** keep the same `run_key` and advance from the saved `cursor` (never revisiting checked seeds, rejecting extensions past exhaustion); starting a new **Search** rolls a fresh CSPRNG `run_key` (`crypto.getRandomValues` / OS entropy). Branch `result_v1` verification and `localStorage` quota recovery (`exactScannedAfterResult`) by `seed_order` so random runs verify pinned seeds directly against their recipe and derive progress from stored `cursor`/scanned counts instead of numeric seed intervals. Serialize `seed_order`, `run_key`, and starting `cursor` in **Share search** for reproducible random runs, show `"Random run"` metadata in saved sessions, and keep result sorting independent of traversal order.
- **Cross-layer rollout:** Introduce a `SeedSequence` abstraction (`Linear { start_seed }` | `Random { run_key, cursor, exhausted }`) across `src/search/`, `src/general.rs`, `src/jobs.rs`, `src/cli.rs`, `src/server.rs`, binary WASM ABI v18 (`src/wasm_abi.rs`, `src/wasm.rs`, rebuilt scalar/SIMD artifacts), `web/wasm-abi.mjs`, `web/search-runner.mjs`, `web/search-worker.mjs`, and `web/app.js`, with property-based bijection tests and `0` / `2^53−1` / `2^53` / `u64::MAX` / `i64::MIN` / `i64::MAX` parity tests.

## Cross-Phase Verification Gates

Run from the repository root. Check the public deployment after publishing the candidate.

```powershell
cargo test --locked
./scripts/build-wasm.ps1 -Test -Ui
node scripts/verify-wasm-parity.mjs
./scripts/build-static-site.ps1 -Verify
node scripts/verify-web-ui.mjs
openspec validate --all --strict
git diff --check
node scripts/verify-static-deployment.mjs
```
