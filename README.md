<p align="center">
  <img src="docs/assets/hero-banner.png" alt="SeedScope — Find your next world" width="100%" />
</p>

# SeedScope

[Open SeedScope](https://seedscope-ahc.pages.dev/) to search Minecraft Java 1.21.1 and 1.21.4 Overworld seeds. Searches run locally in your browser using WebAssembly and Web Workers.

Use [General mode](docs/usage.md#general-searches) to combine biome, village count and structure conditions. For a witch farm, search for two or four huts and inspect their distances from a candidate AFK point.

SeedScope helps players reproduce a search and check why a seed matched. We verify generation claims against versioned Minecraft worlds and label estimates such as spawn.

SeedScope began as a school project based on [Furina-star/mc-seed-finder](https://github.com/Furina-star/mc-seed-finder).

## Quick start

Try SeedScope immediately in your browser at [seedscope-ahc.pages.dev](https://seedscope-ahc.pages.dev/), or run the native binary locally with Rust and a C toolchain. See the [user guide](docs/usage.md#prerequisites) for setup by platform.

```sh
git clone https://github.com/Rinlean/SeedScope.git
cd SeedScope
cargo run --release --locked -- serve
```

Open [the local web app](http://127.0.0.1:7878/app/), select **Witch Hut ×2** under **Search mode**, and scan 10,000 seeds from 0. With the default radii, seed **2120** should appear.

For the CLI alone, run `cargo run --release --locked -- search 10000 --mode double --threads 2`.

## Compare two seeds

Inspect a match, pin it, then step through the results with the arrows. In the default 10,000-seed search, seed **2142** has a farthest hut 8.6 blocks closer to its candidate AFK point than seed **2120** does.

![Daylight map with seed 2142 and pinned comparison against seed 2120](brag-output/composition/assets/captures/comparison.png)

## Showcase

Cartographer’s Workshop opens with seed **2120**. Use **Find seed** to filter matches, sort by farthest hut and pin one result for comparison. [Watch the 20-second walkthrough](brag-output/brag.mp4).

<p align="center">
  <img src="docs/assets/demo.gif" alt="A live million-seed search and the results of a separate 10,000-seed run" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/ui-showcase.png" alt="Seed 2120 in Daylight with both witch huts marked on the biome map" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/features-bento.png" alt="Field guide to seed 2120 and its double hut layout" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/pipeline-architecture.png" alt="Browser, native web and CLI searches share the Rust evaluator" width="100%" />
</p>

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

Bug reports, verified seed fixtures, documentation fixes, and pull requests are welcome. See the [contributing guide](CONTRIBUTING.md) for the fork and review workflow, and browse [GitHub Issues](https://github.com/Rinlean/SeedScope/issues) for work in progress.

## Current scope

The CLI, local web app and browser build support Java 1.21.1 and 1.21.4 Overworld searches around world origin `(0, 0)`, estimated spawn, or custom X/Z coordinates. Custom targets accept Overworld or Nether coordinates. Optional biome filters check the evaluated target and cluster center independently. The map plots confirmed coordinates for each selected seed. See the [accuracy limits](docs/architecture.md#accuracy-and-coverage) before using a result in Minecraft.

## License and credits

SeedScope's original software, including the Rust engine and browser client, is licensed under the [Mozilla Public License 2.0](LICENSE) (SPDX `MPL-2.0`). This grant covers code only. Documentation, artwork and branding are outside its scope.

Thanks to the [original school project contributors](https://github.com/Furina-star/mc-seed-finder/graphs/contributors) and [SeedScope contributors](https://github.com/Rinlean/SeedScope/graphs/contributors). Third-party code retains its own license.

The interface uses [Pixelarticons 2.4.2 by Gerrit Halfmann](docs/design-references/pixelarticons/LICENSE). See [Credits](CREDITS.md) for the map palette, original artwork, walkthrough and Rust dependencies.

Biome validation uses [Cubiomes by Cubitect](https://github.com/Cubitect/cubiomes). Its MIT notice is included with the [vendored source](oracle/cubiomes/LICENSE).
