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

For each release, record the date, deployed build if known, browser and actual results. These checks exercise the deployed UI. They do not establish which commit was deployed or verify actual in-game spawn.

## Workshop checks

1. Open a fresh browser profile. Verify that the Java 1.21.4 example shows seed 2120 with no matches counted. Switch themes and open About. Check the project credits and source link.
2. Search 10,000 seeds from 0 in Witch Hut ×2 at Origin with radii 512 and 128. Inspect 2120 and pin it. Inspect 2142 and check that its farthest hut is 8.6 blocks closer to its own candidate AFK point.
3. Filter by seed digits and sort by farthest hut. Step through the visible results. Export CSV and compare with the original 12 matches in scan order. Switching map styles should preserve marker coordinates.
4. Start another run. Check that the comparison pin clears and that the example is absent from the new results. Repeat at a phone width with the recipe panel collapsed.

## Local verification

On 18 December 2026, 139 release tests passed with one ignored. The Workshop UI passed 22 comparison scenarios across browser workers, the native app and a static page using the loopback API. The static verifier checked all 12 files, including the MPL text, source link and embedded icon notice, under root and subpath hosting. These results describe the local build.

On 17 December 2026 the local ABI v9 build passed the locked Rust suites in debug and release. The WASM parity script matched 53 API cases, 6 CLI cases, 5 biome grids, 5 sets of structure pins and 36 validation failures. Positive and negative recipes covered General, double and quad on both Java profiles.

Chrome checks covered root and subpath hosting, browser workers and native loopback. They exercised repeated conditions, signed seeds, pause and resume, replacement searches, result caps, CSV and inspection after edits.
