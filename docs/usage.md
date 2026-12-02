# User guide

[Project overview](../README.md) · [Architecture and API](architecture.md)

## Prerequisites

- Git and a stable [Rust toolchain](https://rustup.rs/) with Cargo.
- A native C toolchain. On Windows, use the MSVC Rust toolchain and install the **Desktop development with C++** workload from [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/). On macOS, install the Xcode command-line tools with `xcode-select --install`. On Debian or Ubuntu, install `build-essential`.
- Python 3 and a browser for the local web UI.

Cargo builds the included C source through `build.rs`. The browser prototype has its own [WASI SDK and browser requirements](../spikes/wasm-double-hut/README.md#build-and-verify).

## Local web app

Run these from the repository root in separate terminals and leave both running.

```sh
cargo run --release --locked -- serve
```

```sh
python -m http.server 4173 --bind 127.0.0.1 --directory web
```

1. Open [the local UI](http://127.0.0.1:4173).
2. In the condition row, choose **Witch Hut ×2** or **Witch Hut ×4**. Enter the first seed, number of seeds, two radii, and thread count.
3. Start the search. Results, totals, and the CSV export become available after the API completes the scan.

For a quick check, use double huts, start seed **0**, a count of **10,000**, and radii **512** and **128**. Look for seed **2120**, with AFK X/Z **(-96, -360)** and hut chunk centers **(-200, -392)** and **(8, -328)**.

The API listens on `127.0.0.1:7878` by default. To move it, run `cargo run --release --locked -- serve --port 7879` and open [the local UI with API port 7879](http://127.0.0.1:4173/?api=http%3A%2F%2F127.0.0.1%3A7879).

## CLI

```sh
cargo run --release --locked -- search 10000 --start-seed 0 --mode double --threads 2
cargo run --release --locked -- bench 1000000 --start-seed 0 --mode quad --threads 4
```

| Argument | Meaning |
| --- | --- |
| `search` | Runs geometry and Cubiomes biome checks and prints the first ten confirmed matches. |
| `bench` | Times geometry checks only. Use `search` for complete search timing. |
| Count | Number of consecutive seeds including the start seed. Defaults to 10,000,000. |
| `--start-seed` | First signed integer seed, defaulting to 0. Use `--start-seed=-50000` for a negative example. |
| `--mode` | `double` or `quad`, defaulting to `double` in the CLI. |
| `--threads` | Number of Rayon threads for the geometry scan. Defaults to the detected logical CPU count. |

For a custom-target search, supply both coordinates. `--spawn-radius`
sets the radius from that target. The optional `--center-biome` filters
the cluster's midpoint or centroid at block Y=64.

```sh
cargo run --release --locked -- search 1 --start-seed=257 --mode double --target-x=4000 --target-z=3920 --spawn-radius=16 --hut-radius=128 --center-biome=swamp
```

Use `cargo run --release --locked -- --help` for the command list. The CLI and web app both accept signed 64-bit seeds. The last included seed must fit in the same range. The API returns `startSeed` and `results[].seed` as decimal strings, and the web table and CSV preserve the exact digits. See [seed precision](architecture.md#accuracy-and-coverage).

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Cargo reports that `cl.exe`, `cc`, or a linker is missing | Install the native C toolchain. On Windows, try the VS Developer PowerShell to confirm that the C++ workload is available. |
| Browser cannot connect to the engine | Keep `serve` running and open [the health endpoint](http://127.0.0.1:7878/api/health). It should return `{"ok":true}`. Check the `api` URL override if you changed the port. |
| Port is already in use | Choose a different port and update the API URL or UI URL to match. |
| Quad search returns zero matches | Run the double-hut fixture above to verify the setup. Quad matches are rarer, and an empty result can be correct for the chosen range. |
| A structure is missing in the game | Verify the edition, exact seed, Minecraft version, and X/Z coordinates. Check the [engine's coverage limits](architecture.md#accuracy-and-coverage). |
