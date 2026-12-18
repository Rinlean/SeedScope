# SeedScope

SeedScope is a Minecraft seed search tool that began as a school project demo based on [Furina-star/mc-seed-finder](https://github.com/Furina-star/mc-seed-finder).

Search Minecraft Java 1.21.1 and 1.21.4 Overworld seeds by biome, village count or structure cluster with [General mode](docs/usage.md#general-searches). The double and quad witch-hut modes also report hut coordinates and a candidate AFK point.

The public browser app is live at [seedscope-ahc.pages.dev](https://seedscope-ahc.pages.dev/) and runs General and witch-hut searches entirely in your browser via WebAssembly and Web Workers (no hosted search API or local install). The native executable also serves the same browser UI and API on loopback. SeedScope helps players reproduce a search and check why a seed matched. We verify generation claims against versioned Minecraft worlds and label estimates such as spawn.

## Quick start

Try SeedScope immediately in your browser at [seedscope-ahc.pages.dev](https://seedscope-ahc.pages.dev/), or run the native binary locally with Rust and a C toolchain. See the [user guide](docs/usage.md#prerequisites) for setup by platform.

```sh
git clone https://github.com/Rinlean/SeedScope.git
cd SeedScope
cargo run --release --locked -- serve
```

Open [the local web app](http://127.0.0.1:7878/app/), select **Witch Hut ×2** in the condition row, and scan 10,000 seeds from 0. With the default radii, seed **2120** should appear.

For the CLI alone, run `cargo run --release --locked -- search 10000 --mode double --threads 2`.

## Documentation

| Guide | Covers |
| --- | --- |
| [User guide](docs/usage.md) | Install, run, verify, and troubleshoot the CLI and local web app |
| [Architecture and API](docs/architecture.md) | Search geometry, biome validation, code map, API behavior, and accuracy limits |
| [Roadmap](docs/roadmap.md) · [Verification guide](docs/verification.md) | Planned features, acceptance checks and reproducible searches |
| [Contributing](CONTRIBUTING.md) | Branch workflow, checks, and how to report bugs or benchmarks |
| [Static hosting](docs/static-hosting.md) | Host requirements for the static browser app, subpath redirects, and optional shared-memory headers |
| [Browser prototype and benchmarks](spikes/wasm-double-hut/README.md) | Rebuild the WASM prototype, reproduce the benchmarks, and verify a static preview |

## Contribute

Bug reports, verified seed fixtures, documentation fixes, and pull requests are welcome. See the [contributing guide](CONTRIBUTING.md) for the fork and review workflow, and browse [GitHub Issues](https://github.com/Rinlean/rust-mc-seed-finder-web/issues) for work in progress.

## Current scope

The CLI and local web app support Java 1.21.1 and 1.21.4 Overworld searches around world origin `(0, 0)`, estimated spawn, or custom X/Z coordinates. Custom targets accept Overworld or Nether coordinates. Optional biome filters check the evaluated target and cluster center independently. The local web app plots confirmed coordinates for each selected seed. See the [accuracy limits](docs/architecture.md#accuracy-and-coverage) before using a result in Minecraft.

## License and credits

SeedScope's original software, including the Rust engine and browser client, is licensed under the [Mozilla Public License 2.0](LICENSE) (SPDX `MPL-2.0`). This grant covers code only. Documentation, artwork and branding are outside its scope.

Thanks to the [original school project contributors](https://github.com/Furina-star/mc-seed-finder/graphs/contributors) and [SeedScope contributors](https://github.com/Rinlean/SeedScope/graphs/contributors). Third-party code retains its own license.

Biome validation uses [Cubiomes by Cubitect](https://github.com/Cubitect/cubiomes). Its MIT notice is included with the [vendored source](oracle/cubiomes/LICENSE).
