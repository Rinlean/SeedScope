# SeedScope

SeedScope is a Minecraft seed search tool that began as a school project demo based on [Furina-star/mc-seed-finder](https://github.com/Furina-star/mc-seed-finder).

SeedScope currently searches Minecraft Java Edition seeds for double and quad witch-hut clusters. Rust and Rayon scan candidate placements, and Cubiomes checks whether the hut locations are biome-viable. A match provides a seed, hut coordinates, and a candidate AFK point.

The working app uses a local Rust API and a browser UI. A separate WebAssembly prototype runs double-hut searches entirely in the browser. The project aims for the search and result-inspection capabilities of [Chunk Base Seed Finder](https://www.chunkbase.com/apps/seed-finder), including support for both editions over time.

## Quick start

Install Rust and a C toolchain. Python 3 serves the web files locally. See the [user guide](docs/usage.md#prerequisites) for setup by platform.

```sh
git clone https://github.com/Rinlean/rust-mc-seed-finder-web.git
cd rust-mc-seed-finder-web
cargo run --release --locked -- serve
```

Run this in a second terminal from the repo root.

```sh
python -m http.server 4173 --bind 127.0.0.1 --directory web
```

Open [the local web app](http://127.0.0.1:4173), select **Witch Hut ×2** in the condition row, and scan 10,000 seeds from 0. With the default radii, seed **2120** should appear.

For the CLI alone, run `cargo run --release --locked -- search 10000 --mode double --threads 2`.

## Documentation

| Guide | Covers |
| --- | --- |
| [User guide](docs/usage.md) | Install, run, verify, and troubleshoot the CLI and local web app |
| [Architecture and API](docs/architecture.md) | Search geometry, biome validation, code map, API behavior, and accuracy limits |
| [Roadmap](docs/roadmap.md) | Recommended implementation order, acceptance checks, and remaining parity work |
| [Contributing](CONTRIBUTING.md) | Branch workflow, checks, and how to report bugs or benchmarks |
| [Browser prototype and benchmarks](spikes/wasm-double-hut/README.md) | Rebuild the WASM prototype, reproduce the benchmarks, and verify a static preview |

## Contribute

Bug reports, verified seed fixtures, documentation fixes, and pull requests are welcome. See the [contributing guide](CONTRIBUTING.md) for the fork and review workflow, and browse [GitHub Issues](https://github.com/Rinlean/rust-mc-seed-finder-web/issues) for work in progress.

## Current scope

The CLI and local web app search around world origin `(0, 0)` or a custom X/Z target, with an optional biome filter at the cluster center. The version is fixed to the bundled Java 1.21.4 Cubiomes profile. Presets, additional conditions, and the map remain placeholders. See the [accuracy limits](docs/architecture.md#accuracy-and-coverage) before choosing a seed for a specific Minecraft version.

Biome validation uses [Cubiomes by Cubitect](https://github.com/Cubitect/cubiomes). Its MIT notice is included with the [vendored source](oracle/cubiomes/LICENSE).
