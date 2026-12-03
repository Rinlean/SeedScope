# Estimated-spawn search probe

This probe compares a direct Java Overworld reference with the production
engine. The reference estimates spawn for every seed before checking
clusters. The engine uses a
broader origin-centered scan to identify seeds with a viable cluster. It
then estimates spawn for those seeds and evaluates each original recipe
around the estimate. It compares ordered results including the estimated
target, candidate AFK point, and hut coordinates.

The vendored estimator searches within 2,048 blocks of origin, then within
512 blocks of its first choice. It snaps both axes to the chunk center,
moving at most 8 blocks on each axis. An origin radius of 2,576 blocks
contains the estimate. By the triangle inequality, a cluster within
512 blocks of that estimate also lies within 3,088 blocks of origin.
The broad scan only checks whether a viable cluster exists. The second
scan chooses the final qualifying cluster around the estimate.

## Run on Windows

Run from the repository root using the native build prerequisites.

```powershell
cargo build --release --locked
rustc --edition 2021 -C opt-level=3 -C lto=fat -L dependency=target/release/deps --extern mc_seed_finder=target/release/libmc_seed_finder.rlib -o target/estimated-spawn.exe spikes/estimated-spawn/coverage.rs
./target/estimated-spawn.exe
```

## Results

One worker on Windows, Ryzen 7 5700X, with a 512-block target radius.

| Java version | Search | Start and count | Hut radius | Exact matches | Reference | Production |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| 1.21.4 | Double | 0 + 10,000 | 128 | 14 | 25.229 s | 1.278 s |
| 1.21.1 | Double | −2,500 + 5,000 | 128 | 10 | 12.931 s | 0.731 s |
| 1.21.4 | Quad | 54,000 + 1,200 | 256 | 1 | 3.016 s | 0.015 s |

Both methods also returned identical empty result sets for 100-seed windows
starting at `i64::MIN` and ending at `i64::MAX`. These are bounded
measurements for the estimated climate position. Actual world spawn depends
on terrain as well.

### Parallel confirmation

The production engine uses the selected workers for both passes. Before and
after this change, we ran the release executables on separate loopback ports
on the same Ryzen 7 5700X. Each case gets one warm-up per build and five
measured trials with alternating build order. The table uses the median
`elapsedSeconds` from the one-shot API. All ordered results, including their
target, AFK, and hut coordinates, agreed in every run.

| Java 1.21.4 estimated-spawn workload | Workers | Matches | Sequential | Parallel |
| --- | ---: | ---: | ---: | ---: |
| Double, seed 0 + 20,000 | 8 | 27 | 2,464 ms | 378 ms |
| Double, seed 0 + 10,000 | 1 | 14 | 1,273 ms | 1,272 ms |
| Quad, seed 45,000 + 20,000, radius 256, swamp center | 8 | 1 | 88.5 ms | 19.8 ms |

```text
/api/search?mode=double&target=estimated_spawn&count=20000&threads=8
/api/search?mode=double&target=estimated_spawn&count=10000&threads=1
/api/search?mode=quad&target=estimated_spawn&start_seed=45000&count=20000&hut_radius=256&center_biome=swamp&threads=8
```

## Vanilla climate checks

In both official Java versions, the chunk containing vanilla's pre-terrain
climate result had the same center reported by Cubiomes for these seeds.

| Seed | Vanilla climate position (X, Z) | Cubiomes estimate (X, Z) |
| ---: | --- | --- |
| 0 | (−31, 6) | (−24, 8) |
| 2120 | (0, 0) | (8, 8) |
| 257 | (−96, −359) | (−88, −360) |
| 54382 | (116, 5) | (120, 8) |

Set up each official server fixture using the [Java 1.21.1](../../tests/known_seeds/java-1.21.1.md)
or [Java 1.21.4](../../tests/known_seeds/java-1.21.4.md) commands. Use the same
class and classpath with the arguments `--spawn-climate 257` (or another
seed in the table).

## Use the app

Select **Estimated spawn** in the local app, or pass `--estimated-spawn`
to the native CLI. Inspect a match to see the estimated target alongside
the hut centers and candidate AFK point.
