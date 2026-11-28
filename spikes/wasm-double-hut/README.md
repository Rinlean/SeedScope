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

The build outputs four static files in `target/wasm-double-hut-site/`. Deploy that directory to a static host such as Cloudflare Workers Static Assets. The search code runs on the user's device. The bundled `_headers` applies `COOP: same-origin` and `COEP: require-corp` through the full header names. [Static Assets setup](https://developers.cloudflare.com/workers/static-assets/get-started/) · [Header configuration](https://developers.cloudflare.com/workers/static-assets/headers/)

Verify that the preview loads over HTTPS, serves the WASM MIME type, and returns 672 matches with the known first seed `2120`. Confirm `crossOriginIsolated` is true in the browser console if the host applied the headers. Record desktop and mobile results separately. A public deployment and mobile performance have yet to be verified.
