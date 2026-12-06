# Local web UI

This folder contains the HTML, CSS, and JavaScript for the native-backed app. The browser uses the loopback Rust API to run, pause, and continue seed searches. Confirmed matches can be inspected on a coordinate plot or exported as CSV as soon as they arrive.

`search-runner.mjs` lets `app.js` run the same UI against either the loopback Rust API or browser WebAssembly Workers (`search-worker.mjs`, `wasm-abi.mjs`, `mc_seed_finder.wasm`). Pages served by the release executable at `/app/`, or opened with `?api=<url>` or `?runner=http`, use the Rust API. Any other page uses WebAssembly Workers (`?runner=wasm` forces this) and needs no COOP/COEP headers. `scripts/verify-web-ui.mjs` drives both paths in headless Chrome and requires identical results.

The release executable bundles the UI files at `/app/`. The user guide also describes serving them through Python when editing the UI.

- [Start the API and web server](../docs/usage.md#local-web-app)
- [Check the known seed and troubleshoot setup](../docs/usage.md#troubleshooting)
- [Read the API contract and search limits](../docs/architecture.md#local-http-api)
- [Host the static build](../docs/static-hosting.md)
- [Build the standalone WASM prototype](../spikes/wasm-double-hut/README.md)

The form wiring is in `app.js`. Keep new controls in sync with the fields the engine actually evaluates. The [roadmap](../docs/roadmap.md#1-make-the-existing-search-controls-accurate) tracks the current placeholder controls.
