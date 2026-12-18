# Contributing

[Project overview](README.md) · [Architecture](docs/architecture.md) · [Roadmap](docs/roadmap.md)

## Find work

Documentation fixes, verified seed fixtures, and reproducible bug reports are good first contributions. Browse [open issues](https://github.com/Rinlean/rust-mc-seed-finder-web/issues) and the [roadmap](docs/roadmap.md#next-work-in-order). For a larger change, open or comment on an issue so contributors can agree on the expected behavior before writing code.

## Code contributions

By submitting original code to SeedScope, you agree to license it under the [Mozilla Public License 2.0](LICENSE). Identify any third-party code in your pull request and retain its license and attribution notices.

## Make a pull request

1. Use GitHub's **Fork** button to create your copy. Install the [native build prerequisites](docs/usage.md#prerequisites).
2. Clone your fork, add this repository as `upstream`, and branch from `upstream/main`. Replace `YOUR_GITHUB_USERNAME` with your GitHub username.

```sh
git clone https://github.com/YOUR_GITHUB_USERNAME/rust-mc-seed-finder-web.git
cd rust-mc-seed-finder-web
git remote add upstream https://github.com/Rinlean/rust-mc-seed-finder-web.git
git fetch upstream
git switch -c short-topic upstream/main
```

3. Make and test one focused change. Commit it and push the branch to your fork.

```sh
git push -u origin short-topic
```

4. Open a pull request from your fork's `short-topic` branch to `Rinlean/rust-mc-seed-finder-web:main`. Use **compare across forks** if GitHub does not show your branch. Fill in the PR template with the linked issue, changes, test results, and anything that still needs verification.
5. Respond to review in the pull request. Push follow-up commits to the same branch so the PR updates in place.

Contributors with write access can create a branch in this repository and open the same kind of pull request. A maintainer reviews and merges changes through GitHub.

## Verify the change

| Change | Check |
| --- | --- |
| Rust engine, CLI, or API | Run `cargo test --release --locked`. For touched Rust files, check formatting with `cargo fmt --check` and keep unrelated formatting changes out of the PR. |
| Placement, Java RNG, or filters | Check exact coordinates and both accepted and rejected fixtures. Add a regression fixture under `tests/known_seeds/` when existing tests miss the behavior. |
| Web UI or API | Run `node --check web/app.js` if Node is available, then follow the [local web smoke test](docs/usage.md#local-web-app). Confirm the displayed seed and coordinates match the API. |
| WASM or C shim | Run the [browser verification](spikes/wasm-double-hut/README.md#build-and-verify) and compare full result sets, including the large signed-seed cases. |
| Documentation | Check relative links and anchors. Run changed commands where possible and document any environment-specific steps. |

The **Checks** workflow runs the Rust tests and JavaScript syntax checks on Windows and Linux. GitHub may ask a maintainer to approve the first workflow run for a fork contributor. Run the relevant checks locally before requesting review.

Keep `Cargo.lock` tracked. Include a lockfile update when you intentionally change dependencies. Generated files under `target/` are ignored.

## Report a search bug

Include the exact signed seed or seed interval, Minecraft edition and version, mode, target, radii, worker count, and expected versus actual coordinates. If the game differs from the finder, include the in-game evidence and say how the world was generated. Identify whether you ran the CLI, local web UI, or WASM prototype.

## Report a performance change

Record the commit, device and OS, Rust build profile, browser version if relevant, seed interval, recipe, worker count, and result count. Compare the same workload before and after. Report wall time and the statistic used across repeats. If you report memory, name the metric, since process working set, JavaScript heap, and WASM linear memory measure different things.

## Vendored Cubiomes

Preserve [Cubiomes' MIT notice](oracle/cubiomes/LICENSE). The Rust boundary lives in `src/biome/` and the project-owned wrapper is `oracle/cubiomes/shim.c`. A vendor update should identify the upstream revision, document any local patches, and rerun native and WASM fixtures on the generation versions it affects.
