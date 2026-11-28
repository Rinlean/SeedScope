# Local web UI

This folder contains the HTML, CSS, and JavaScript for the native-backed app. The browser uses the loopback Rust API to search seeds and exports completed results as CSV.

- [Start the API and web server](../docs/usage.md#local-web-app)
- [Check the known seed and troubleshoot setup](../docs/usage.md#troubleshooting)
- [Read the API contract and search limits](../docs/architecture.md#local-http-api)
- [Build the standalone WASM prototype](../spikes/wasm-double-hut/README.md)

The form wiring is in `app.js`. Keep new controls in sync with the fields the engine actually evaluates. The [roadmap](../docs/roadmap.md#1-make-the-existing-search-controls-accurate) tracks the current placeholder controls.
