# Double witch-hut WebAssembly prototype

[Project overview](../../README.md) · [Roadmap](../../docs/roadmap.md)

This standalone experiment compiles the Rust double-hut evaluator and vendored Cubiomes biome check for Windows and WebAssembly. Each Web Worker scans one subrange with its own WASM instance and Cubiomes generator. The prototype uses independent memories and works without shared-memory WASM threads. Its automated test serves isolation headers to exercise the intended hosting configuration.

## Build and verify

Use Windows with the [native toolchain](../../docs/usage.md#prerequisites), Node 22 or later, Chrome, and the Windows x86-64 [WASI SDK 34](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-34). Extract the SDK and replace the example path below with the extracted folder.

```powershell
rustup target add wasm32-wasip1
./spikes/wasm-double-hut/build.ps1 -WasiSdk 'C:/path/to/wasi-sdk-34.0-x86_64-windows'
node spikes/wasm-double-hut/verify.mjs
```

Run from the repository root. The verifier starts a loopback server and temporary Chrome profile. Add the Chrome executable path after the script path if Chrome is installed outside the default location. The verifier compares each row's exact seed, hut coordinates, and AFK point against the native build.

Serve the build locally to try the search button.

```sh
python -m http.server 4174 --bind 127.0.0.1 --directory target/wasm-double-hut-site
```

Open [the local prototype](http://127.0.0.1:4174) and click **Search one million seeds**. The server needs to serve `search.wasm` as `application/wasm`. The manual Python server supports this independent-worker prototype. Use the automated verifier for the cross-origin isolation check.

## Desktop benchmark

| Workers | Native median | Chrome WASM median | WASM linear memory |
| --- | ---: | ---: | ---: |
| 1 | 4.64 s | 4.86 s | 1.44 MiB |
| 4 | 1.21 s | 1.32 s | 5.75 MiB |

These figures are from three runs on Windows desktop Chrome using seeds 0 through 999,999. Each run matched all 672 native results. Two smaller verification intervals produced 83 matches from start seed `-50000` and 81 from `9007199254740992`, with exact results in both builds.

Browser times begin after module download and compilation. The four-way native baseline uses four processes and includes process startup. WASM linear memory is the sum of instance memory at completion and excludes the browser and JavaScript overhead. A separate one-worker native run peaked at 4.05 MiB of process working set. The raw WASM file was 2.56 MiB.

## Static hosting preview

Build the four files in `target/wasm-double-hut-site/`, then use the included
Cloudflare Workers Static Assets configuration. It serves only that directory,
with no server-side search or bindings. The bundled `_headers` sets COOP to
`same-origin` and COEP to `require-corp`. [Static Assets setup](https://developers.cloudflare.com/workers/static-assets/) · [Header configuration](https://developers.cloudflare.com/workers/static-assets/headers/)

From the repository root, verify the package and deploy the preview from an
authenticated Wrangler session.

```powershell
wrangler deploy --config spikes/wasm-double-hut/wrangler.toml --dry-run
wrangler deploy --config spikes/wasm-double-hut/wrangler.toml
```

Pass the HTTPS URL returned by Wrangler to the preview verifier. For a local
rehearsal, run `wrangler dev --config spikes/wasm-double-hut/wrangler.toml`
and pass its loopback URL instead.

```powershell
$previewUrl = 'https://seedscope-wasm-preview.budgetquestapis.workers.dev'
node spikes/wasm-double-hut/verify-preview.mjs $previewUrl desktop
node spikes/wasm-double-hut/verify-preview.mjs $previewUrl mobile
```

The verifier checks the document's isolation headers, the WASM MIME type,
browser isolation, and the button's 672 rendered results beginning with seed
`2120`. It records cold load through WASM compilation using a fresh browser
profile with the browser cache disabled. The click measurement begins after
compilation and ends when the result text is updated. The memory figure sums
the four workers' reported WASM linear memory at completion.

The second command emulates a mobile viewport and touch in desktop Chrome.
For the physical-device matrix, open the HTTPS URL on a phone and record the
device, browser, result count, cold-load and click-to-result times, and memory
where measurable. Keep physical-device and emulation results labeled separately.

### Local Wrangler rehearsal

A fresh build served by Wrangler on loopback returned 672 matches, with seed
`2120` first, in both runs. It served `application/wasm` and both isolation
headers. Chrome reported an isolated page.

| Chrome 158 on Windows Ryzen 7 5700X | Cold load through compilation | Click to result text | Final WASM linear memory |
| --- | ---: | ---: | ---: |
| Desktop | 366 ms | 1,818 ms | 5.75 MiB |
| Mobile viewport and touch emulation | 269 ms | 1,759 ms | 5.75 MiB |

These are single local runs.

### Hosted results

The [Cloudflare preview](https://seedscope-wasm-preview.budgetquestapis.workers.dev/)
served the verified WASM build over HTTPS with `application/wasm`,
COOP `same-origin`, and COEP `require-corp`. Chrome reported
`crossOriginIsolated` and 672 matches beginning with seed `2120` in all
six runs on December 3, 2026.

| Chrome 158 on Windows Ryzen 7 5700X | Median cold load | Median click to result text | Final WASM linear memory |
| --- | ---: | ---: | ---: |
| Desktop | 390 ms | 1,424 ms | 5.75 MiB |
| Mobile viewport and touch emulation | 376 ms | 1,388 ms | 5.75 MiB |

Each row is the median of three fresh Chrome profiles with the browser cache
disabled. The slowest desktop cold load was 1,326 ms. Mobile emulation used
the same desktop CPU. Physical phone measurements remain pending.
