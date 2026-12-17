<p align="center">
  <img src="docs/assets/hero-banner.png" alt="SeedScope — Find biome-confirmed witch-hut clusters for Minecraft Java 1.21.1 and 1.21.4" width="100%" />
</p>

# SeedScope

SeedScope is a Minecraft seed search tool that began as a school project demo based on [Furina-star/mc-seed-finder](https://github.com/Furina-star/mc-seed-finder).

Search Minecraft Java 1.21.1 and 1.21.4 Overworld seeds by biome, village count or structure cluster with [General mode](docs/usage.md#general-searches). The double and quad witch-hut modes also report hut coordinates and a candidate AFK point. General mode is available in local builds pending deployment.

The public browser app is live at [seedscope-ahc.pages.dev](https://seedscope-ahc.pages.dev/) and runs the supported Java witch-hut searches entirely in your browser via WebAssembly and Web Workers (no hosted search API or local install). The native executable also serves the same browser UI and API on loopback. The project aims for the search and result-inspection capabilities of [Chunk Base Seed Finder](https://www.chunkbase.com/apps/seed-finder), including support for both editions over time.

## Quick start

Try SeedScope immediately in your browser at [seedscope-ahc.pages.dev](https://seedscope-ahc.pages.dev/), or run the native binary locally with Rust and a C toolchain. See the [user guide](docs/usage.md#prerequisites) for setup by platform.

```sh
git clone https://github.com/Rinlean/SeedScope.git
cd SeedScope
cargo run --release --locked -- serve
```

Open [the local web app](http://127.0.0.1:7878/app/), select **Witch Hut ×2** in the condition row, and scan 10,000 seeds from 0. With the default radii, seed **2120** should appear.

For the CLI alone, run `cargo run --release --locked -- search 10000 --mode double --threads 2`.

## Showcase

These draft visuals show an earlier version of the local witch-hut search. [Watch the walkthrough with audio](brag-output/brag.mp4).

<p align="center">
  <img src="docs/assets/demo.gif" alt="SeedScope animated product walkthrough: recipe setup, parallel scan, and Seed 54382 quad witch-hut coordinate plot" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/ui-showcase.png" alt="SeedScope local web app inspecting verified quad witch-hut Seed 54382 with its equal-scale coordinate plot and matching seeds table" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/features-bento.png" alt="SeedScope feature overview: double and quad clusters, biome and village filters, flexible targets, 64-bit seed precision, shareable recipes, and CLI/Web/WASM runtimes" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/pipeline-architecture.png" alt="SeedScope 4-stage search pipeline: Candidate Placement, Parallel Geometry Filter, Cubiomes Biome Validation, and Confirmed Output" width="100%" />
</p>

## Documentation

| Guide | Covers |
| --- | --- |
| [User guide](docs/usage.md) | Install, run, verify, and troubleshoot the CLI and local web app |
| [Architecture and API](docs/architecture.md) | Search geometry, biome validation, code map, API behavior, and accuracy limits |
| [Roadmap](docs/roadmap.md) · [Feature comparison](docs/seed-finder-parity.md) | Recommended implementation order, acceptance checks, and remaining parity work |
| [Contributing](CONTRIBUTING.md) | Branch workflow, checks, and how to report bugs or benchmarks |
| [Static hosting](docs/static-hosting.md) | Host requirements for the static browser app, subpath redirects, and optional shared-memory headers |
| [Browser prototype and benchmarks](spikes/wasm-double-hut/README.md) | Rebuild the WASM prototype, reproduce the benchmarks, and verify a static preview |

## Contribute

Bug reports, verified seed fixtures, documentation fixes, and pull requests are welcome. See the [contributing guide](CONTRIBUTING.md) for the fork and review workflow, and browse [GitHub Issues](https://github.com/Rinlean/rust-mc-seed-finder-web/issues) for work in progress.

## Current scope

The CLI and local web app support Java 1.21.1 and 1.21.4 Overworld searches around world origin `(0, 0)`, estimated spawn, or custom X/Z coordinates. Custom targets accept Overworld or Nether coordinates. Optional biome filters check the evaluated target and cluster center independently. The local web app plots confirmed coordinates for each selected seed. See the [accuracy limits](docs/architecture.md#accuracy-and-coverage) before using a result in Minecraft.

Biome validation uses [Cubiomes by Cubitect](https://github.com/Cubitect/cubiomes). Its MIT notice is included with the [vendored source](oracle/cubiomes/LICENSE).
