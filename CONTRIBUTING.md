# Contributing

[Project overview](README.md) · [Architecture](docs/architecture.md) · [Roadmap](docs/roadmap.md)

## Start a change

1. Clone the repo and install the [native build prerequisites](docs/usage.md#prerequisites).
2. Update your local `main` and branch from it.

```sh
git switch main
git pull --ff-only
git switch -c your-name/short-topic
```

3. Keep the change focused. The [roadmap](docs/roadmap.md#next-work-in-order) lists the next work and how to verify it.
4. Push the branch and open a pull request to `main`. Include the user-visible change, test results, and any accuracy or performance claims that still need verification. Have a teammate review the PR before merging.

## Verify the change

| Change | Check |
| --- | --- |
| Rust engine, CLI, or API | Run `cargo test --release --locked`. For touched Rust files, check formatting with `cargo fmt --check` and keep unrelated formatting changes out of the PR. |
| Placement, Java RNG, or filters | Check exact coordinates and both accepted and rejected fixtures. Add a regression fixture under `tests/known_seeds/` when existing tests miss the behavior. |
| Web UI or API | Run `node --check web/app.js` if Node is available, then follow the [local web smoke test](docs/usage.md#local-web-app). Confirm the displayed seed and coordinates match the API. |
| WASM or C shim | Run the [browser verification](spikes/wasm-double-hut/README.md#build-and-verify) and compare full result sets, including the large signed-seed cases. |
| Documentation | Check relative links and anchors. Run changed commands where possible and document any environment-specific steps. |

Keep `Cargo.lock` tracked. Include a lockfile update when you intentionally change dependencies. Generated files under `target/` are ignored.

## Report a search bug

Include the exact signed seed or seed interval, Minecraft edition and version, mode, target, radii, worker count, and expected versus actual coordinates. If the game differs from the finder, include the in-game evidence and say how the world was generated. Identify whether you ran the CLI, local web UI, or WASM prototype.

## Report a performance change

Record the commit, device and OS, Rust build profile, browser version if relevant, seed interval, recipe, worker count, and result count. Compare the same workload before and after. Report wall time and the statistic used across repeats. If you report memory, name the metric, since process working set, JavaScript heap, and WASM linear memory measure different things.

## Vendored Cubiomes

Preserve [Cubiomes' MIT notice](oracle/cubiomes/LICENSE). The Rust boundary lives in `src/biome/` and the project-owned wrapper is `oracle/cubiomes/shim.c`. A vendor update should identify the upstream revision, document any local patches, and rerun native and WASM fixtures on the generation versions it affects.
