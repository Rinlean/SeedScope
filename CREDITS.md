# SeedScope credits

[Project overview](README.md) · [Software license](LICENSE) · [Contributing](CONTRIBUTING.md)

SeedScope grew out of [Furina-star/mc-seed-finder](https://github.com/Furina-star/mc-seed-finder). Thank you to the [school project contributors](https://github.com/Furina-star/mc-seed-finder/graphs/contributors) and [SeedScope contributors](https://github.com/Rinlean/SeedScope/graphs/contributors). The [MPL-2.0 license](LICENSE) applies to SeedScope’s original software. Third-party materials keep their own terms.

## Browser and native app

| Component | Source and use | Notice |
| --- | --- | --- |
| Generation library | [Cubiomes](https://github.com/Cubitect/cubiomes) by Cubitect (pinned at upstream `e61f90580c`, plus SeedScope's vanilla-verified `btree215.h`, Pale Garden Woodland Mansion patch, and `26.2`/`26.3`/`26.4` climate B-trees `btree262.h`, `btree263.h`, `btree264.h`) supplies the C code for biome sampling, spawn estimates and structure checks. SeedScope compiles it into both engines. | [MIT](oracle/cubiomes/LICENSE) |
| Biome colors | The optional Cubiomes colors layer follows [Cubiomes’ palette](oracle/cubiomes/util.c), which credits the [AMIDST biome color table](https://github.com/toolbox4minecraft/amidst/wiki/Biome-Color-Table) as inspiration. | Covered by the Cubiomes notice for the implementation. |
| Interface icons | [Pixelarticons 2.4.2](https://github.com/halfmage/pixelarticons) by Gerrit Halfmann appears in controls and UI captures. The [HTML](web/index.html) includes the notice. | [MIT](docs/design-references/pixelarticons/LICENSE) |
| Workshop artwork | SeedScope contributors created the [canvas artwork and favicon](web/workshop-art.js) and [Field atlas decorations](web/coordinate-plot.mjs). The [Living World Scope reference](docs/design-references/living-world-scope.html) shows the planned interface. | The software license does not grant rights to standalone artwork or branding. |

## Rust dependencies

The native app uses [Rayon](https://github.com/rayon-rs/rayon) for parallel work, [clap](https://github.com/clap-rs/clap) for command parsing, [Serde](https://github.com/serde-rs/serde) and [serde_json](https://github.com/serde-rs/json) for data exchange. [cc](https://github.com/rust-lang/cc-rs) builds the vendored C library.

[Cargo.lock](Cargo.lock) records direct and transitive dependencies. Run `cargo tree --locked` for the current target. The [Windows packager](scripts/package-windows.ps1) copies license and notice files from the resolved crates into the archive’s `licenses/` folder, including the Unicode data license for `unicode-ident`.

## Screenshots and walkthrough

The [capture script](scripts/capture-workshop.mjs) records SeedScope’s interface. The [renderer](scripts/render-media.py) uses [Pillow](https://python-pillow.org/) and [FFmpeg](https://ffmpeg.org/) to create the README graphics and video. It draws text using locally installed Georgia, Calibri and Consolas and synthesizes the soundtrack. The repository does not bundle those font files. See [Rebuilding the showcase](docs/media.md) for the capture and rendering steps.

SeedScope is an independent Minecraft utility. Mojang and Microsoft do not sponsor or endorse it.

## Lucide icons

The interface includes inline SVGs from [Lucide 0.468.0](https://github.com/lucide-icons/lucide/tree/0.468.0) by Lucide contributors and Cole Bemis (ISC and MIT). The full license notice is included in [the web page](web/index.html).
