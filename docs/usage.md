# User guide

[Project overview](../README.md) · [Architecture and API](architecture.md)

## Living World Scope

The map fills the window. The left **World recipe** panel holds presets, a live summary and **Search seeds**. Open the summary to edit the target, search mode and conditions, including terrain and farm rules. The right panel shows the selected world’s telemetry. Collapse either panel with its chevron to expose more of the map. At widths up to 900 px or heights up to 540 px, switch between **Recipe**, **Map** and **Inspector** instead.

On your first visit, **Guide** highlights the recipe, telemetry, matched worlds and theme controls. Opening a shared result takes you straight to the Inspector and saves the walkthrough for your next visit to the main view. Use **Back** and **Next**, then **Done**, or dismiss it with **Skip** or Escape. Reopen **Guide** during a scan to review the steps. The browser remembers dismissal in `seedscope.guide.dismissed.v1` when storage is available.

The first visit opens a verified Java 1.21.4 example for **Villages near spawn** (seed **2**, with four qualifying village centers within 1,024 blocks of estimated spawn `(−24, 8)`). Switching to **Double witch huts** before running previews seed **2120**, showing two witch huts (each 108.8 blocks from the candidate AFK point within a 128-block radius). Examples never start a scan, count as search results, or offer **Share result**. Both Java versions (**1.21.4** and **1.21.1**) remain visible in the top-left island, while seed range, worker threads, and scan limits live under **Advanced settings**.

The header follows your system theme until you choose **Light** (Overworld Noon) or **Dark** (Midnight Scope). The highlighted segment shows the active choice, stored in `seedscope.theme`. The browser remembers your choice, the last valid recipe and the selected result when its saved session is available (explicit URLs take precedence over stored sessions, which take precedence over examples). Opening **Favorites** or **About** keeps the current search running and cancels any transient result-link verification. About also links to the [credits](../CREDITS.md), source and license. Return to **Scope** to check progress.

### Compare search results

The **Matched worlds** dock previews matches in a horizontal Specimen Strip. Pick a card to inspect its seed. Each Biome Strata bar shows the relative frequency of sampled Overworld biomes at Y=64 in a 512-block square around the evaluated target (estimated spawn for the village preset) or candidate AFK point for hut searches. Visible cards load after scanning. A neutral bar means the sample is pending or unavailable. These previews do not affect qualification.

Under **Coordinates**, hover, focus or tap a landmark to draw a line from the evaluated target and read the compass direction, bearing and horizontal distance. Selecting a coordinate recenters the map. Each landmark row (**Target**, **Candidate AFK**, **Hut 1–4**, **Farm/Slime AFK**, and qualifying structures) also provides one-click copy buttons for raw `x, z` coordinates and `/tp @s <x> ~ <z>`. Open **Layers** to toggle pins, highlights, biomes and slime chunks. Use **Fit** or `0` to reset the view. **World details** includes the accepted recipe and Minecraft instructions.

Select **Matched worlds** to collapse or reopen the strip, or use the quick **CSV** / **JSON** buttons in the header to export all confirmed matches in scan order without expanding the table. Choose **Expand results** to open the ledger and **Specimen strip** to return to the cards. Use **Find seed** to filter by part of a seed number, or combine it with **Starred only**. If the active filter hides your currently inspected seed, the map keeps that world open, explains why it is hidden from the list, and offers **Clear filter**. Use the **Seed** / **Farthest hut** headers or the **Sort by** selector to order displayed rows by seed, farthest hut distance, target/spawn biome (`Y=64`), or active condition measurements (nearest qualifying structure distance, qualifying count, cluster count and enclosing radius, distinct biomes, or connected patch/island area), computing unmeasured rows asynchronously with progress feedback.

Use `ArrowUp`/`ArrowDown`/`Home`/`End` inside the results table or `[` / `]` (`Alt+←` / `Alt+→`) outside text fields to step through the filtered, sorted view while keeping the active **Inspector** tab open. **Copy visible** copies the exact signed 64-bit decimal seeds of currently visible matches in their displayed order, whereas **Export CSV** and **Export JSON** always include all matches from the run in original scan order using the evaluated recipe. A new search resets the view and clears the example map. When the scan stops, the map shows the first match unless you already selected another. Select **Inspect** to open a match. Returning to the list restores scroll position and focus to the selected row. Reloading restores your last selected match when available. Loading a saved session manually opens its first match.

Select **Pin seed** in the inspector to compare worlds. The comparison panel displays the resolved target/spawn biome (`Y=64`), farthest hut distance (in hut modes), and every active condition measurement for both the pinned seed and the selected seed, matching the Inspector values verbatim (for example, `453` blocks on seed `2` vs `886` blocks on seed `3`). A pin lasts until you unpin, replace it, start a new run or reload. Use favorites to save seeds for later.

When a search stops because it reached **Max matches** or **Max time (s)** with unchecked seeds remaining in the range, **Continue** stays available (both live and after restoring the saved session) and extends the scan with a fresh match or time budget from the exact next unchecked seed without skipping seeds, duplicating rows, or losing favorites.

If browser storage is unavailable, full, or contains malformed/unsupported records, open **Storage & diagnostics** (also linked from any storage warning) to inspect per-slice health (`sessions`, `favorites`, `workspace`), review the non-sensitive JSON diagnostics before copying or exporting, and reset only the affected slice without losing unrelated data.

Open **Layers** in the map toolbar to toggle **Biomes**, **Pins**, per-structure chips, **Slime chunks** (Overworld only; disabled in the Nether), **Highlights**, **Highlight biome**, and **Map style** (**Field atlas** or **Cubiomes colors**). When **Highlights** is enabled on a witch-hut match or a passing **Slime chunk cluster** match, the map also draws shared horizontal **24-block** (no-spawn) and **128-block** (despawn) AFK reference rings around the candidate AFK point. Use the map toolbar's **Dimension** (**Overworld** / **Nether**) and **Y** height controls (`−64..319` in Overworld, `0..127` in Nether) to inspect biomes and confirmed structures across dimensions without altering the evaluated qualifying counts. Unsupported options (such as **End** or connected areas in the Nether) stay disabled with an explanation. Use **Expand** / **Restore** to enlarge the rectangular equal-scale map while preserving center and zoom, and open **Coordinates** to view expandable coordinates and brief Minecraft usage guidance.

### Check any single seed & saved sessions

Use **Check a seed** in World recipe to evaluate any signed 64-bit decimal seed against the current recipe without running a range scan or interrupting a saved or paused search. The Inspector labels passing checks (**Checked seed · Match**, with **Share result** enabled) separately from misses (**Checked seed · Missed**, with **Share result** hidden) and evaluates every condition in the recipe without stopping at the first failure. Each row shows pass/miss status, measured values versus thresholds, qualifying and nearest excluded structure distances, sampling limits (`Y`, `step`, or `±128` blocks), and whether the resolved target is an estimated spawn or a fixed coordinate. Editing the recipe afterward leaves the evaluated seed and breakdown intact and enables **Restore last run**. Saved sessions in the sidebar are named after their conditions, target, and Java version so searches with identical seed ranges stay distinguishable and independently recoverable.

## Prerequisites

- Git and a stable [Rust toolchain](https://rustup.rs/) with Cargo.
- A native C toolchain. On Windows, use the MSVC Rust toolchain and install the **Desktop development with C++** workload from [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/). On macOS, install the Xcode command-line tools with `xcode-select --install`. On Debian or Ubuntu, install `build-essential`.
- A browser for the local web UI.

Cargo builds the included C source through `build.rs`. The browser prototype has its own [WASI SDK and browser requirements](../spikes/wasm-double-hut/README.md#build-and-verify).

## Windows ZIP

Run `./scripts/package-windows.ps1` from PowerShell with the Windows build
prerequisites installed. The script builds the x64 executable with the
Visual C++ runtime linked in and writes `target/SeedScope-windows-x64.zip`.
The archive includes the MPL, Cubiomes, Lucide and Pixelarticons notices, Rust dependency licenses and a source link in `README.txt`. Build releases from a clean, published Git commit so the link matches the executable.
Extract it, run `./SeedScope.exe serve`, and open the printed address.

## Local web app

Run this from the repository root and leave it running.

```sh
cargo run --release --locked -- serve
```

1. Open [the local UI](http://127.0.0.1:7878/app/).
2. Choose Java **1.21.1** or **1.21.4**, then **General (no huts required)** or a witch-hut mode. Enter the seed range. Open **Advanced settings** to adjust the worker count, maximum matches or time limit. Set both radii for hut modes only.
3. Start the search. Progress and confirmed results update after each batch. You can export the matches found so far at any time.
4. Select **Stop** to pause after the current batch. Larger search radii can make that batch take longer. **Continue** resumes the same search and keeps its matches, even if you edited the form. Select **Search seeds** to start a new run with the current settings. Keep the page and Rust server open while paused.
5. Select **Inspect** on a matching row to open the interactive Overworld biome map with the resolved target, applicable hut and AFK overlays, confirmed `village`/`igloo`/`pillager_outpost` structure pins, and exact coordinates. Drag or use arrow keys to pan, scroll or click **＋**/**−** to zoom, use **Highlight biome** to emphasize recipe or visible biomes, toggle **Pins** or individual structure chips to inspect nearby confirmed starts, and click any coordinate row or structure pin to inspect its coordinates and biome. Use **Copy seed** to copy the exact seed.

Choose **Estimated spawn** to evaluate a different target for each seed. The
estimate is the center of the chunk selected by the climate search. Actual
spawn also depends on terrain. This mode starts at 10,000 seeds when the
count is left at its default. Inspection shows each match's estimated X/Z.

Choose **Custom** and **Nether** if your target coordinates come from the
Nether. For example, Nether `(500, 490)` sets the Overworld target to
`(4000, 3920)`. The search radius, hut cluster, and candidate AFK point
are in Overworld blocks. Inspection shows both the input and evaluated target.

### Edit and restore conditions

Choose **Villages near estimated spawn** to start a General search for at least three confirmed villages within 1,024 blocks. The preset preserves your version, seed range, limits and thread count. Editing its target, mode or rows switches the selector to **Custom**. Choose the preset again to reset those rows.

[View an example with two nearby biome conditions](condition-editor.png).

Choose a **Condition type** and select **Add condition**. Repeat as needed. Each row must pass independently. For example, add two **Nearby biomes** rows. Require **Any of** `plains` in a 32-block circle at Y=64, then **None of** `ocean` in a 128-block square at Y=80. Use lowercase names separated by commas. For `forest, taiga`, **All of** requires both and allows other biomes. **Only** allows either or both and excludes every other biome.

**Target biome** checks one block. Nearby and diversity scans use a radius of 1–128 blocks, including the boundary, centered on the floored Overworld target. Choose Y from −64 through 319. Step 1 checks every block. Steps 4 and 16 sample a grid anchored at the center and can miss biomes, including exclusions. The inspection map always displays Y=64. Hut modes can also check the AFK center biome at Y=64.

**Clear conditions** removes all rows. **Restore last run** brings back the accepted recipe, range and limits without restarting the job or changing the results. **Share search** copies the current editable draft (never including a selected result). **Share result** (in the inspector) copies the exact 64-bit seed, accepted recipe, and resolved Overworld coordinates (`result_v1`); opening a result link verifies that single world against the supplied rule without modifying saved sessions or paused searches, and offers a manual copy fallback if clipboard access is blocked. Inspection, favorites, CSV and **Continue** use the accepted run. Encoded condition lists must fit within 4,096 bytes. Older links and saved searches open with their original exact settings.

### General searches

Choose **General (no huts required)** and at least one condition. Combine biome, patch, island and structure conditions as needed. All enabled checks must pass. Results and CSV identify each seed and its evaluated Overworld target.

**Biome patch** counts blocks of the selected biomes that share sides at Y=64. Choose the target block or a circle of radius 1–127 blocks. A patch touching the circle can extend beyond it. One patch must reach the minimum of 1–258 chunk equivalents, each 256 blocks.

**Island size** estimates connected land at the target using the same height. Oceans stop the count. Rivers and frozen rivers connect land. Choose a minimum of 1–254 and a maximum up to 255 chunk equivalents. This measures biomes, so it cannot guarantee dry ground.

**Point height**, **Median elevation**, and **Terrain flatness** evaluate Overworld approximate surface heights using Cubiomes `mapApproxHeight` (1:4 quart-block grid, sea level ≈ `Y=63`; unavailable in the Nether). Point height checks the target quart cell against `[min_y, max_y]`; Median elevation and Terrain flatness (`max − min` spread) sample all quart cells whose centers fall inside the inclusive circle of radius `4–128` blocks around the floored Overworld target. See [terrain-measurements.md](../tests/known_seeds/terrain-measurements.md) for the exact convention, formulas, and coast/mountain/plains fixtures.

**Slime chunk cluster** (`slime_cluster`, Overworld only) finds at least `1–64` slime chunks whose centers `(cx * 16 + 8, cz * 16 + 8)` lie within a `16–512`-block search radius of the resolved Overworld target and fit inside a `16–128`-block horizontal cluster circle around a candidate AFK point, using the exact Java 1.21.1–1.21.11 `WorldgenRandom.seedSlimeChunk` formula. Inspecting a match shows the qualifying chunk count, candidate AFK coordinates, measured enclosing radius, and total slime chunks in the search area, automatically enables the Overworld **Slime chunks** map overlay, and displays the shared 24-block no-spawn / 128-block despawn horizontal AFK rings. See [slime-chunks.md](../tests/known_seeds/slime-chunks.md) for the formula and boundary fixtures.

Both rules sample 128 blocks each way from the floored Overworld target. A patch reaching the sample edge can prove a minimum. An island must fit inside the sample. Incomplete measurements do not pass. Try [seed 945 and the seed 1 counterexample](../tests/known_seeds/connected-areas.md).

Select a match or favorite to measure each area in the accepted recipe. The inspector shows blocks and chunk equivalents in row order. A nearby row reports the largest qualifying patch observed within the sample. If two patches tie, the inspector prefers one enclosed by the sample. **At least** means the patch reaches the edge and may continue beyond it. The inspector rounds those chunk values down to two decimal places. For seed 945 the nearby snowy plains patch covers at least 1,401 blocks, and the island estimate is 7,484 blocks (29.23 chunk equivalents).

Try a village within 1,024 blocks of estimated spawn, or check the biome at a projected Nether coordinate.

```sh
cargo run --release --locked -- search 8 --mode general --estimated-spawn --min-villages 1 --village-radius 1024
cargo run --release --locked -- search 1 --mode general --start-seed=257 --target-dimension nether --target-x 500 --target-z 490 --target-biome swamp
```

On Java 1.21.4 the first example includes seed 0 at estimated spawn (-24, 8). The second finds seed 257 at (4000, 3920). Omit `--spawn-radius`, `--hut-radius` and `--center-biome` in General mode. Start with a small range or set **Max matches** in the browser, since common conditions can return almost every seed.

### Witch-hut smoke test

For a quick check, use double huts, start seed **0**, a count of **10,000**, and radii **512** and **128**. Look for seed **2120**, with AFK X/Z **(-96, -360)** and hut chunk centers **(-200, -392)** and **(8, -328)**.

The app and API use `127.0.0.1:7878` by default. To move them together, run `cargo run --release --locked -- serve --port 7879` and open [the app on port 7879](http://127.0.0.1:7879/app/).

For UI development, run `python -m http.server 4173 --bind 127.0.0.1 --directory web` alongside the Rust API to serve changes without rebuilding. A separately served page searches in browser WebAssembly Workers by default and needs `mc_seed_finder.wasm` next to `app.js`. Add [`?runner=http`](http://127.0.0.1:4173/?runner=http) to use the Rust API on port 7878 instead, or use [the API URL override](http://127.0.0.1:4173/?api=http%3A%2F%2F127.0.0.1%3A7879) (which implies the Rust API) if the Rust port differs.

## CLI

```sh
cargo run --release --locked -- search 10000 --start-seed 0 --mode double --threads 2
cargo run --release --locked -- bench 1000000 --start-seed 0 --mode quad --threads 4
```

| Argument | Meaning |
| --- | --- |
| `search` | Evaluates the selected conditions and prints the first ten confirmed matches. |
| `bench` | Times geometry checks only. Use `search` for complete search timing. |
| Count | Number of consecutive seeds including the start seed. Defaults to 10,000 for general or estimated-spawn searches and 10,000,000 otherwise. |
| `--start-seed` | First signed integer seed, defaulting to 0. Use `--start-seed=-50000` for a negative example. |
| `--mode` | `double`, `quad` or `general` (search only), defaulting to `double` in the CLI. |
| `--threads` | Rayon worker count for geometry and estimated-spawn confirmation. Defaults to the detected logical CPU count. |
| `--java-version` | Selects the Java `1.21.1`, `1.21.4`, `1.21.5` (`1.21.5–26.1.2`), `26.2`, `26.3`, or `26.4` (`26.4–26.4.1`) profile for `search`. Defaults to `1.21.4`. |
| `--estimated-spawn` | Search around a climate-based estimate for each seed. Omit `--target-x` and `--target-z`. Defaults to 10,000 seeds when count is omitted. |
| `--target-dimension` | Input coordinate system for a custom target, either `overworld` or `nether`. Requires both `--target-x` and `--target-z`. |
| `--target-biome` | Requires a Java Overworld biome at the evaluated target, sampled at block Y=64. |
| `--nearby-biome`, `--nearby-biome-radius` | Require a Java Overworld biome within an inclusive circle of 1–128 blocks around the evaluated target. Supply both flags together. |
| `--cluster-structure`, `--cluster-count`, `--cluster-radius`, `--cluster-search-radius` | Require `cluster-count` (2–32) confirmed `village`, `igloo`, or `pillager_outpost` starts within `cluster-search-radius` (1–4096 blocks) of the target that all fit inside a closed horizontal circle of radius `cluster-radius` (1–4096 blocks). Supply all four flags together. |

For a custom-target search, supply both coordinates. `--spawn-radius`
sets the radius from that target. The optional `--center-biome` filters
the cluster's midpoint or centroid at block Y=64.

```sh
cargo run --release --locked -- search 1 --start-seed=257 --mode double --java-version=1.21.1 --target-x=4000 --target-z=3920 --spawn-radius=16 --hut-radius=128 --center-biome=swamp
```

To find the same seed with plains nearby, add the paired flags below. A
radius of 84 excludes this seed. Its nearest sampled plains is at
`(3999, 3836)`, about 84.006 blocks from the target.

```sh
cargo run --release --locked -- search 1 --start-seed=257 --mode double --java-version=1.21.1 --target-x=4000 --target-z=3920 --spawn-radius=16 --hut-radius=128 --center-biome=swamp --nearby-biome=plains --nearby-biome-radius=85
```

Use `cargo run --release --locked -- --help` for the command list. The CLI and web app both accept signed 64-bit seeds. The last included seed must fit in the same range. The API returns `startSeed` and `results[].seed` as decimal strings, and the web table and CSV preserve the exact digits. See [seed precision](architecture.md#accuracy-and-coverage).

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Cargo reports that `cl.exe`, `cc`, or a linker is missing | Install the native C toolchain. On Windows, try the VS Developer PowerShell to confirm that the C++ workload is available. |
| Browser cannot connect to the engine | Keep `serve` running and open [the health endpoint](http://127.0.0.1:7878/api/health). It should return `{"ok":true}`. Check the `api` URL override if you changed the port. |
| Port is already in use | Run `serve --port 7879` and open the new app URL printed by SeedScope. |
| Quad search returns zero matches | Run the double-hut fixture above to verify the setup. Quad matches are rarer, and an empty result can be correct for the chosen range. |
| A structure is missing in the game | Verify the edition, exact seed, Minecraft version, and X/Z coordinates. Check the [engine's coverage limits](architecture.md#accuracy-and-coverage). |
