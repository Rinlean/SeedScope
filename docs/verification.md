# Verifying SeedScope searches

[Roadmap](roadmap.md#next-work-in-order) · [User guide](usage.md) · [Accuracy limits](architecture.md#accuracy-and-coverage)

Start with a question a player can check in Minecraft. For example, how many villages are within walking distance of the starting point? Record how SeedScope defines each endpoint before comparing the distance with a generated world.

## Sources of evidence

On 18 December 2026 we retired an earlier comparison of seed search tools. Its scope was seed discovery. Visits to other tools did not establish feature requests. We exclude those observations and outputs from requirements, benchmarks and test fixtures.

Record where each expected value came from. Synthetic grids test counting rules. Direct samples from the same generation library can catch mistakes in traversal or filtering. To check generation itself, keep observations from a world created in the stated Minecraft version. Mark checks that still lack world evidence.

## Verify a search rule

1. Record the edition, exact version, dimension, signed seed and generation settings. Use a world generated in that version. Follow the [Java 1.21.1](../tests/known_seeds/java-1.21.1.md) and [Java 1.21.4](../tests/known_seeds/java-1.21.4.md) fixture examples.
2. Save the recipe and resolved target coordinates. For a spawn search, record the estimate and observed world spawn separately. For biome samples, include the shape, radius, height and grid spacing.
3. Check the relevant structure starts or biome samples in the world. For villages, measure from the resolved target to each viable start chunk's center. Record a passing and a rejected seed. Test the inclusive radius with a center exactly on the boundary and then reduce the radius by one block.
4. Replay the same signed interval and recipe through the native engine and browser workers. Compare ordered seeds, coordinates and measurements. Both engines can share a generation error, so keep the world observations with the fixture.

If a spawn search surprises you, repeat it with fixed Overworld X/Z coordinates. Hold all other inputs constant. This isolates the effect of moving the target before you investigate structure placement or rounding.

## Public browser checks

These examples record observations from 18 December 2026 on the [public app](https://seedscope-ahc.pages.dev/). Select Java 1.21.4 and clear any extra conditions before each run.

| Search | Steps | Observed result |
| --- | --- | --- |
| Villages near estimated spawn | Choose General and the village preset. Require at least three villages within 1,024 blocks. Start at 0 and scan 8 seeds. | Seeds 2 and 3 matched. Inspect showed targets (−24, 8) and (8, 8), respectively. |
| Double witch hut | Choose Witch Hut ×2 and Origin. Set the target radius to 512 and hut radius to 128. Start at 2120 and scan one seed. | Inspect showed both hut centers and a candidate AFK point at (−96, −360). |

For each release, record the date, deployed build if known, browser and actual results. These checks exercise the deployed UI. They do not verify actual in-game spawn or terrain.

On 21 December 2026, the live Cloudflare Pages deployment (`https://seedscope-ahc.pages.dev/`, `index.html` revision `5dbf727f71ab5bea83c00b5ac7cc80f0d2930644`, WASM ABI v13, `application/wasm`, `crossOriginIsolated: false`, zero `/api/*` requests) passed GitHub Actions `Checks` (`50709500282`) plus local automated and interactive browser checks:

- **Automated smoke (`verify-static-deployment.mjs`, desktop Chrome):** Desktop (`764×485`) cold load `1411.1 ms`, WASM compile `448.2 ms`, Double Origin `12` matches across `4` workers (`620.4 ms`), Quad Spawn Biomes `1` match (`30.7 ms`). Mobile emulation (`390×844`) cold load `602.0 ms`, WASM compile `197.3 ms`, Double Origin `12` matches across `4` workers (`203.7 ms`), Quad Spawn Biomes `1` match (`29.7 ms`).
- **Interactive Milestone 7 checks (clean-profile desktop Chrome, `1366×900`, cache disabled):** Zero console, page, or network errors; Java `1.21.4` and `1.21.1` present; **Villages near estimated spawn** over seeds `0–7` returned seeds `2` and `3`. Added **Slime chunk cluster** (Overworld-only; Nether option disabled), verified boundary pass/miss checks at target `(0, 0)` with `radius = 128` on seed `2120` (`4` chunks, `15` total, AFK `(32, -16)`, `25.30` blocks: pass at `26`, miss at `25`), seed `0` (`4` chunks, `16` total, AFK `(85.7, 1.1)`, `41.21` blocks: pass at `42`, miss at `41`), and signed 64-bit seed `-9007199254754573` (`5` chunks, `19` total, AFK `(18.3, -34.3)`, `43.52` blocks: pass at `44`). Verified Overworld **Slime chunks** map overlay (`43` plotted, `4` matched) and shared 24-block/128-block AFK rings (`1` inner, `1` despawn), confirmed both disable/clear in Nether view, and ran a live Worker scan returning seed `2120`.

On 21 December 2026, the live Cloudflare Pages deployment (`https://seedscope-ahc.pages.dev/`, `index.html` revision `0cf2f2e2a332d8c57ff5f70dd7292340f78068d5`, WASM ABI v12, `application/wasm`, `crossOriginIsolated: false`, zero `/api/*` requests) passed both automated and interactive browser checks:

- **Automated smoke (`verify-static-deployment.mjs`, desktop Chrome):** Desktop (`764×485`) cold load `2665.9 ms`, WASM compile `1193.9 ms`, Double Origin `12` matches across `4` workers (`1618.0 ms`), Quad Spawn Biomes `1` match (`29.2 ms`). Mobile emulation (`390×844`) cold load `543.6 ms`, WASM compile `172.0 ms`, Double Origin `12` matches across `4` workers (`174.4 ms`), Quad Spawn Biomes `1` match (`30.3 ms`).
- **Interactive Workshop checks (incognito desktop Chrome):** Clean-visit load showed zero console or network errors, example seed `2`, both Java versions (`1.21.4` and `1.21.1`), Overworld/Nether/End (unsupported) dimension controls, all 7 Overworld structure layers, `Storage & diagnostics`, and Milestone 6 terrain conditions. Running Java 1.21.4 **Villages near estimated spawn** over seeds `0–7` returned seeds `2` (`(-24, 8)`) and `3` (`(8, 8)`). Checking seed `2` with **Point height** (`Y=64–68`) and **Terrain flatness** (`≤4` blocks within `32` blocks) reported spawn biome `forest` at `Y=64`, surface height `65.26` blocks (pass), and terrain spread `14.32` blocks across `208` samples (miss; min `52.72`, max `67.04`, median `64.60`).

## Workshop checks

1. Open a fresh browser profile. Verify that the Java 1.21.4 **Villages near spawn** example shows seed **2** with no matches counted and no confirmed result link. Switch goals to **Double witch huts** (example seed **2120**) and back to **Villages near spawn** (seed **2**). Verify both Java versions (**1.21.4** and **1.21.1**) are visible. Switch themes (**Daylight** / **Candlelight**) and open **About** to check the project credits and source link without stopping an active scan.
2. Run Java 1.21.4 **Villages near spawn** over seeds **0–7** (minimum 3 within 1,024 blocks of estimated spawn). Confirm seeds **2** and **3** match, seed **2** shows 4 qualifying centers within 1,024 blocks of `(-24, 8)` with nearest center `453` blocks at `(-408, 248)` (seed **3** nearest `886` blocks), and toggling map layers leaves the qualifying count unchanged while counting visible pins separately.
3. Edit minimum from 3 to 5 without scanning: confirm seed **2** retains its evaluated rule (minimum 3) alongside the draft difference and **Restore last run**. Open **Share result** and **Share search** in clean tabs: **Share result** verifies seed **2** under minimum 3 without altering saved sessions or paused cursors; **Share search** hydrates minimum 5 and range 0–7 with no confirmed result.
4. Run minimum 5 over **0–7** (zero matches) and verify zero-match recovery options (**Edit radius**, **Edit range**, and **Reopen** the earlier matching session).
5. Search 10,000 seeds from 0 in **Double witch huts** at Origin with radii 512 and 128. Inspect **2120** and pin it. Inspect **2142** and check that its farthest hut is 8.6 blocks closer to its own candidate AFK point.
6. Run **0–127** in **Villages near spawn** (67 matches) at desktop (`1366×768`) and emulated phone (`390×844`). Select seed **2**, filter by `3` (`10 of 67` announced, seed **2** stays mapped with an out-of-filter notice and **Clear filter**), pin seed **2** and step to seed **3** on the **Inspector** tab (`453` vs `886` blocks, tab stays on Inspector), test drawer states and scroll/focus restoration when returning from a scrolled row, and verify CSV export preserves all matches in original scan order.

## Local verification

On 21 December 2026 (Milestone 7 `plan-slime-chunk-farms` build):

- **Rust, WASM ABI v13, parity, worker, and UI suite (`./scripts/build-wasm.ps1 -Test -Parity -Worker -Ui`):** Passed across browser WASM Workers, native `/app/`, and static `?api=` loopback. Covered 178 passed (1 ignored) Rust tests; 443 native/WASM ABI v13 parity cases (159 API, 100 CLI, 13 biome grids, 7 structure maps, 98 inspections, 66 validation errors); exact Java 1.21.1/1.21.4 `WorldgenRandom.seedSlimeChunk` Rust/JS parity; `slime_cluster` (`ABI v13` tag 10) boundary pass/reject fixtures on seeds `0`, `2120`, and `-9007199254754573`; Overworld-only gating (rejecting Nether); and Workshop UI **Slime chunk cluster** search, single-seed inspection, Overworld **Slime chunks** overlay, shared 24-block/128-block AFK rings, pinned comparison, and ledger sorting.
- **Static site verification (`./scripts/build-static-site.ps1 -Verify`):** Passed for all 12 self-contained assets under root and subpath hosting.

On 21 December 2026 (Milestone 6 `verify-terrain-measurements` build):

- **Rust, WASM ABI v12, parity, worker, and UI suite (`./scripts/build-wasm.ps1 -Test -Parity -Worker -Ui`):** Passed across browser WASM Workers, native `/app/`, and static `?api=` loopback. Covered 168 passed (1 ignored) Rust tests; 400 native/WASM ABI v12 parity cases (147 API, 88 CLI, 13 biome grids, 7 structure maps, 86 inspections, 59 validation errors); coast (`beach`), mountain (`frozen_peaks`), and plains (`plains`) surface-height, median-elevation, and flatness-spread fixtures plus exact integer boundary pass/reject checks across Java 1.21.1 and 1.21.4; Overworld-only terrain gating (rejecting Nether); and Workshop UI terrain search, inspection breakdown, pinned comparison, and ledger sorting. Note: `mapApproxHeight` is a Cubiomes climate-noise spline estimate; live Minecraft world error measurements remain unverified until in-game world checks are recorded.
- **Static site verification (`./scripts/build-static-site.ps1 -Verify`):** Passed for all self-contained assets under root and subpath hosting.

On 21 December 2026 (Milestone 5 `expand-feature-and-dimension-coverage` build):

- **Rust, WASM ABI v11, parity, worker, and UI suite (`./scripts/build-wasm.ps1 -Test -Parity -Worker -Ui`):** Passed across browser WASM Workers, native `/app/`, and static `?api=` loopback. Covered 164 passed (1 ignored) Rust tests; 259 native/WASM ABI v11 parity cases (103 API, 44 CLI, 13 biome grids, 7 structure maps, 42 inspections, 50 validation errors); positive and rejected fixtures for `monument`, `mansion`, `ancient_city`, `trial_chambers`, `fortress`, `bastion`, and `ruined_portal_n`; biome-restricted structure counts/clusters; cross-dimension Overworld + Nether recipes where only one dimension passes; Nether and custom-`Y` map inspection controls; and disabled unsupported controls (`End`, Nether connected areas, `pale_garden` on Java 1.21.1).
- **Static site verification (`./scripts/build-static-site.ps1 -Verify`):** Passed for all self-contained assets under root and subpath hosting.

On 21 December 2026 (Milestone 4 `continue-search-and-compare-results` build):

- **Rust, WASM, parity, worker, and UI suite (`./scripts/build-wasm.ps1 -Test -Parity -Worker -Ui`):** Passed across browser WASM Workers, native `/app/`, and static `?api=` loopback. Covered `targetBiomeId` (`Y=64`) and measured enclosing `clusterRadius` (`measuredRadius`) parity between `GET /api/inspect` and `wasm_inspect`; restored and extended small-`max_results` and `max_time` scans matching uninterrupted scans with zero gaps, zero duplicates, and preserved favorites (including loopback HTTP 404/409 continuation recovery); pinned comparison and ledger sorting across target/spawn biome and measured conditions matching Inspector output verbatim; 67-row biome sort latency measured at **248 ms** (mobile WASM), **274 ms** (mobile native), and **292 ms** (desktop static API); keyboard navigation (`ArrowUp`/`ArrowDown`/`Home`/`End`, `[` / `]`, `Alt+Arrow*`) and **Copy visible** (exact signed 64-bit digits in visible order) vs. **Export CSV** (full scan order); and storage resilience under unavailable `localStorage` and malformed sessions with review-before-export diagnostics and scoped per-slice reset preserving valid favorites.
- **Static site verification (`./scripts/build-static-site.ps1 -Verify`):** Passed for all 12 self-contained assets under root and subpath hosting.

On 20 December 2026 (Milestone 2 `explore-single-seed` build):

- **Rust, WASM, parity, worker, and UI suite (`./scripts/build-wasm.ps1 -Test -Parity -Worker -Ui`):** Passed across browser WASM Workers, native `/app/`, and static `?api=` loopback. Covered 45 passed (1 ignored) unit tests including `inspect_seed` boundary radius (`453` pass vs `452` miss, exact `400` vs `399`), non-short-circuiting multi-condition evaluation, extreme signed 64-bit seeds (`i64::MIN`, `-9007199254754573`, `i64::MAX`), and double-hut gate inspection; 65 API parity cases + 4 `wasm_inspect` vs `GET /api/inspect` parity cases; worker isolation; and all 22 UI parity scenarios plus Milestone 2 single-seed checking, per-condition pass/miss breakdowns, draft-edit retention/restore, invalid-seed rejection, and descriptive saved session titles with independent restoration on both WASM and native targets.
- **Static site verification (`./scripts/build-static-site.ps1 -Verify`):** Passed for all 12 self-contained assets under root and subpath hosting.

On 20 December 2026 (Milestone 1 `guide-first-village-search` build):

- **Rust, WASM, parity, worker, and UI suite (`./scripts/build-wasm.ps1 -Test -Parity -Worker -Ui`):** Passed across browser WASM Workers, native `/app/`, and static `?api=` loopback. Covered 44 passed (1 ignored) unit tests, composed and connected-area fixtures (`seed 945` and `seed 1`), ABI v10 parity, worker cancellation/abandonment, and all 22 UI parity scenarios (General, Double hut, Quad hut, Custom Overworld/Nether targets, Java 1.21.1/1.21.4 profiles including `pale_garden` rejection on 1.21.1, repeated conditions, connected areas, exact signed 64-bit seeds `< 0` and `> 2^53`, `max_results`, and `max_time`).
- **Static site verification (`./scripts/build-static-site.ps1 -Verify`):** Passed for all 12 self-contained assets under `/`, `/seedscope/`, `/seedscope/index.html`, and `/seedscope` redirect (`crossOriginIsolated=false`, `application/wasm`, zero `/api/*` calls, multi-worker parity).
- **Production inventory walkthrough (automated headless Chrome across WASM, native `/app/`, and static `?api=`):**
  - *Search:* Both Java versions visible; goal buttons (`Villages near spawn`, `Double witch huts`, `Quad witch huts`, `Custom`); `Advanced settings` disclosure (seed range, threads, limits); clean-start example switching (`2 → 2120 → 2`) with URL > stored session > example precedence; ordered/repeated conditions, Biome patch & Island size connected areas, `Clear conditions`, `Restore last run`, and `Reset`; `Share search` vs `Share result` (`result_v1` transient one-seed verification via stateless `/api/search` on HTTP and transient scan on WASM, out-of-range/malformed/mismatched rejection, unavailable-runner retry, stale-response cancellation, and clipboard-denial manual fallback).
  - *Map:* Rectangular equal-scale fit, world-aligned grid/scale bar/rulers, pointer/wheel/button/keyboard (`Arrow*`, `+`, `-`, `0`) pan/zoom/Fit, grouped **Layers** toolbar (`Biomes`, `Pins`, per-structure chips, `Highlights`, `Highlight biome`, `Field atlas` / `Cubiomes colors`), disabled-layer pin count accuracy, qualifying vs viewport count separation, terrain uncertainty caveat, expandable coordinates, Minecraft usage guidance, and expand/restore map with focus return.
  - *Results & recovery:* Pause/Stop/Continue (including real paused native server cursor surviving `result_v1` verification without HTTP 409), replacement searches, saved sessions & workspace recovery, corrupt-storage protection, persistent favorites (star, filter, inspect, copy, CSV, remove, clear), temporary comparison pins (hut and General village nearest distance), seed filter + `Starred only` + `BigInt`/distance sort, out-of-filter notice & `Clear filter`, Collapsed/Preview/Expanded drawer states, phone `Recipe`/`Map`/`Inspector` tabs, scrolled-row focus/offset restoration, non-interrupting `About`, and both `Daylight` and `Candlelight` themes.
- **Accessibility & viewport evidence (20 December 2026, headless Chrome emulation):**
  - Verified visible focus indicators, `aria-pressed` / `aria-expanded` / `aria-selected` / `aria-sort` states, accessible progressbar semantics, single-announcement completion and filter counts, `prefers-reduced-motion: reduce`, and 200% enlarged text reachability in both Daylight and Candlelight themes at desktop (`1366×768`) and emulated phone (`390×844`).
  - **Unverified gaps (kept separate from emulation):** Physical phone touch ergonomics, manual screen-reader walkthroughs (NVDA/VoiceOver), and first-time player comprehension/discoverability remain unverified until participant testing resumes per [the launch plan](launch-plan.md).

On 18 December 2026, 139 release tests passed with one ignored. The Workshop UI passed 22 comparison scenarios across browser workers, the native app and a static page using the loopback API. The static verifier checked all 12 files, including the MPL text, source link and embedded icon notice, under root and subpath hosting. These results describe the local build.

On 17 December 2026 the local ABI v9 build passed the locked Rust suites in debug and release. The WASM parity script matched 53 API cases, 6 CLI cases, 5 biome grids, 5 sets of structure pins and 36 validation failures. Positive and negative recipes covered General, double and quad on both Java profiles.

Chrome checks covered root and subpath hosting, browser workers and native loopback. They exercised repeated conditions, signed seeds, pause and resume, replacement searches, result caps, CSV and inspection after edits.
