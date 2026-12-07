<p align="center">
  <img src="docs/assets/hero-banner.png" alt="SeedScope — Find biome-confirmed witch-hut clusters for Minecraft Java 1.21.1 and 1.21.4" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Minecraft%20Java-1.21.1%20%26%201.21.4-b8d86d?style=flat-square&labelColor=19231f" alt="Minecraft Java 1.21.1 & 1.21.4" />
  <img src="https://img.shields.io/badge/Engine-Rust%20%2B%20Rayon-e5a15b?style=flat-square&labelColor=19231f" alt="Rust + Rayon" />
  <img src="https://img.shields.io/badge/Biome%20Oracle-Cubiomes-b8d86d?style=flat-square&labelColor=19231f" alt="Cubiomes" />
  <img src="https://img.shields.io/badge/Runtimes-CLI%20%C2%B7%20Web%20UI%20%C2%B7%20WASM-93a79a?style=flat-square&labelColor=19231f" alt="CLI, Web UI, WASM" />
</p>

<p align="center">
  <a href="#showcase">Showcase</a> ·
  <a href="#capabilities">Capabilities</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#how-it-works">How It Works</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#contribute">Contribute</a>
</p>

---

**SeedScope** is a local-first Minecraft seed search tool that began as a school project demo based on [Furina-star/mc-seed-finder](https://github.com/Furina-star/mc-seed-finder).

SeedScope searches Minecraft Java Edition seeds for double and quad witch-hut clusters. Rust and Rayon scan candidate placements in parallel, and Cubiomes checks whether each hut location is biome-viable. Every match returns a signed 64-bit seed, confirmed hut chunk coordinates, and a candidate AFK point.

The native executable serves its browser UI and loopback HTTP API directly from one binary, while a separate WebAssembly prototype runs double-hut searches entirely in the browser. Over time, the project aims for the search and result-inspection capabilities of [Chunk Base Seed Finder](https://www.chunkbase.com/apps/seed-finder), including support for both editions.

---

## Showcase

<p align="center">
  <img src="docs/assets/demo.gif" alt="SeedScope animated product walkthrough: recipe setup, parallel scan, and Seed 54382 quad witch-hut coordinate plot" width="100%" />
</p>

<p align="center">
  <sub>Animated walkthrough of the SeedScope search flow — configuring a Java 1.21.4 quad witch-hut recipe, scanning with Rayon, and inspecting verified fixture <code>Seed 54382</code>. Full 1080p launch video with audio is available in <a href="brag-output/brag.mp4"><code>brag-output/brag.mp4</code></a>.</sub>
</p>

<br />

<p align="center">
  <img src="docs/assets/ui-showcase.png" alt="SeedScope local web app inspecting verified quad witch-hut Seed 54382 with its equal-scale coordinate plot and matching seeds table" width="100%" />
</p>

---

## Capabilities

<p align="center">
  <img src="docs/assets/features-bento.png" alt="SeedScope feature overview: double and quad clusters, biome and village filters, flexible targets, 64-bit seed precision, shareable recipes, and CLI/Web/WASM runtimes" width="100%" />
</p>

---

## Quick start

Install Rust and a C toolchain. See the [user guide](docs/usage.md#prerequisites) for setup by platform.

```sh
git clone https://github.com/Rinlean/SeedScope.git
cd SeedScope
cargo run --release --locked -- serve
```

Open [the local web app](http://127.0.0.1:7878/app/), select **Witch Hut ×2** in the condition row, and scan 10,000 seeds from `0`. With the default radii (`512` and `128`), seed **`2120`** should appear.

For the CLI alone:

```sh
cargo run --release --locked -- search 10000 --mode double --threads 2
```

---

## How it works

<p align="center">
  <img src="docs/assets/pipeline-architecture.png" alt="SeedScope 4-stage search pipeline: Candidate Placement, Parallel Geometry Filter, Cubiomes Biome Validation, and Confirmed Output" width="100%" />
</p>

### Current scope

The CLI and local web app support Java 1.21.1 and 1.21.4 Overworld searches around world origin `(0, 0)`, estimated spawn, or custom X/Z coordinates. Custom targets accept Overworld or Nether coordinates (Nether X/Z are multiplied by 8 into Overworld blocks). Optional biome filters check the evaluated target and cluster center independently, alongside optional nearby-biome, village-count, and biome-diversity filters. The local web app plots confirmed coordinates for each selected seed. See the [accuracy limits](docs/architecture.md#accuracy-and-coverage) before using a result in Minecraft.

---

## Documentation

| Guide | Covers |
| --- | --- |
| [User guide](docs/usage.md) | Install, run, verify, and troubleshoot the CLI and local web app |
| [Architecture and API](docs/architecture.md) | Search geometry, biome validation, code map, API behavior, and accuracy limits |
| [Roadmap](docs/roadmap.md) | Recommended implementation order, acceptance checks, and remaining parity work |
| [Contributing](CONTRIBUTING.md) | Branch workflow, checks, and how to report bugs or benchmarks |
| [Static hosting](docs/static-hosting.md) | Host requirements for the static browser app, subpath redirects, and optional shared-memory headers |
| [Browser prototype and benchmarks](spikes/wasm-double-hut/README.md) | Rebuild the WASM prototype, reproduce the benchmarks, and verify a static preview |

---

## Contribute

Bug reports, verified seed fixtures, documentation fixes, and pull requests are welcome. See the [contributing guide](CONTRIBUTING.md) for the fork and review workflow, and browse [GitHub Issues](https://github.com/Rinlean/rust-mc-seed-finder-web/issues) for work in progress.

---

## Acknowledgments

Biome validation uses [Cubiomes by Cubitect](https://github.com/Cubitect/cubiomes). Its MIT notice is included with the [vendored source](oracle/cubiomes/LICENSE).
