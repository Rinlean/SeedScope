# Static hosting

[Project overview](../README.md) · [Roadmap](roadmap.md) · [Architecture](architecture.md)

The public SeedScope app is a folder of static files. Each visitor's browser runs searches in its own Web Workers. By default, no server code runs and the app makes no `/api/*` requests (local loopback API mode is only chosen at the exact path `/app/` or when opened with `?api=<url>` or `?runner=http`).

## Default requirements

Build the folder with `pwsh -NoProfile -File scripts/build-static-site.ps1`. It writes `target/static-site/` with thirteen files:

| File | Role |
| --- | --- |
| `index.html` | Page |
| `styles.css` | Styles |
| `app.js` | UI |
| `coordinate-plot.mjs` | Result plot |
| `search-runner.mjs` | Chooses the browser Worker runner or the loopback API |
| `search-worker.mjs` | Independent Worker that loads its own WASM instance |
| `workshop-art.js` | Original pixel art and favicon |
| `workshop.js` | Theme, navigation and panel controls |
| `wasm-abi.mjs` | Binary interface between the UI and the WASM module |
| `mc_seed_finder.wasm` | Search engine (compatible scalar fallback) |
| `mc_seed_finder.simd.wasm` | Search engine (WebAssembly SIMD build selected when supported) |
| `LICENSE.txt` | SeedScope MPL-2.0 license |
| `Cubiomes-LICENSE.txt` | Cubiomes MIT notice |

The About page credits Pixelarticons and Cubiomes and links to the license and the Git revision used for the build. Publish from a clean, publicly accessible commit. If supplying `-WasmPath`, use a binary built from that same revision. Forks should update the source URL to their own repository.

A static host needs to satisfy four defaults:

- Serve public deployments over HTTPS (`http://127.0.0.1` or `localhost` is fine for local checks).
- Serve `.wasm` files (`mc_seed_finder.simd.wasm` and `mc_seed_finder.wasm`) with `Content-Type: application/wasm`. Browsers refuse streaming compilation for other MIME types.
- Serve `.js` and `.mjs` files with a JavaScript MIME type (such as `text/javascript; charset=utf-8`), as required for ES modules and module Web Workers.
- Serve all thirteen files from one directory using the relative paths above. All runtime asset URLs in the bundle are relative, so root mounts and subpath mounts both work. Do not mount the static bundle at `/app/`, which `search-runner.mjs` reserves for the native loopback server unless `?runner=wasm` is passed.

The default app does not require `Cross-Origin-Opener-Policy` or `Cross-Origin-Embedder-Policy`. Every Worker owns its own WASM memory and exchanges messages with the page, so the app works with `crossOriginIsolated === false`. The build output contains no `_headers` file.

## Subpath hosts

Hosts such as GitHub Pages serve the app under a repository subpath, for example `https://<user>.github.io/seedscope/`. For a bare directory URL (`/seedscope`), relative URLs resolve inside the folder only after redirecting to a trailing slash (`/seedscope/`). Direct file URLs such as `/seedscope/index.html` already resolve against `/seedscope/`. GitHub Pages and Cloudflare Pages both redirect bare directory paths to a trailing slash when the directory contains `index.html`; do not add a rule that strips it.

Cloudflare Pages and Cloudflare Workers Static Assets normally serve the folder from the domain root and need no subpath handling.

## Verify

```powershell
pwsh -NoProfile -File scripts/build-static-site.ps1 -Verify
node scripts/verify-static-site.mjs target/static-site
```

The verifier serves the folder in headless Chrome without isolation headers across `/`, `/seedscope/`, `/seedscope/index.html`, and the `/seedscope` -> `/seedscope/` redirect. It checks that:

- the folder holds exactly the thirteen files above, and this page's default section lists the same thirteen filenames (an inventory check, not a prose lint);
- Chrome receives `application/wasm` for `.wasm`, a JavaScript MIME type for `.js` and `.mjs`, and no COOP or COEP header;
- `crossOriginIsolated === false`, at least two Workers finish scans, and the page makes no `/api/*` request;
- the 12 double-hut origin rows and the filtered quad-hut spawn row match the native seeds, AFK points, and hut coordinates;
- the default JS/MJS bundle contains no `SharedArrayBuffer`, `Atomics`, or shared WASM memory calls.

### Verify a served URL

Run the deployment verifier from the repository root with Node 22 or later and Chrome. Supply the Chrome executable as the last argument if Chrome is installed outside the default Windows location.

For a local check, serve the built folder in one terminal:

```powershell
python -m http.server 8080 --bind 127.0.0.1 --directory target/static-site
```

Run both modes from another terminal:

```powershell
node scripts/verify-static-deployment.mjs http://127.0.0.1:8080/ desktop
node scripts/verify-static-deployment.mjs http://127.0.0.1:8080/ mobile
```

For a hosted check, pass the HTTPS URL that serves the full bundle:

```powershell
node scripts/verify-static-deployment.mjs https://<preview-host>/ desktop
node scripts/verify-static-deployment.mjs https://<preview-host>/ mobile
```

Each run starts with a fresh Chrome profile and disables the browser cache. It checks the WASM response MIME type, the app's streaming compilation, completed work from at least two Workers, and the native reference rows. It also checks page and Worker traffic for `/api/*` requests. Both values of `crossOriginIsolated` are accepted and reported.

`coldLoadMs` measures navigation through WASM readiness. SeedScope compiles when the verifier first clicks Search, so this includes the page load and first-click setup. `wasmCompileMs` measures the streaming compile call, including any remaining download time. The mobile mode emulates a phone viewport and touch in desktop Chrome. Record physical-device measurements separately.

### Automatic Cloudflare Pages deployment

[Checks](../.github/workflows/checks.yml) builds and verifies the static site on Windows after the Linux and Windows tests pass. Pull requests run the build without Cloudflare credentials. Only the current tip of `Rinlean/SeedScope` main can publish to the existing `seedscope` Pages project. Production runs are serialized.

Configure [repository Actions secrets](https://github.com/Rinlean/SeedScope/settings/secrets/actions) once. Set `CLOUDFLARE_ACCOUNT_ID` to the account hosting the project and `CLOUDFLARE_API_TOKEN` to a [Cloudflare API token](https://dash.cloudflare.com/profile/api-tokens) with **Account / Cloudflare Pages / Edit** restricted to that account. See the [Cloudflare Direct Upload guide](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/).

Missing credentials produce a warning and a deployment skip in the run summary. After adding or rotating a secret, open [Checks](https://github.com/Rinlean/SeedScope/actions/workflows/checks.yml), choose **Run workflow** on **main**, and confirm that the production verification step ran. Subsequent pushes to main deploy automatically. The workflow compares the published WASM hash with the build and runs desktop and mobile smoke tests. A post-upload failure requires investigation because the upload has already occurred.

### Manual Cloudflare Pages deployment

Publish a verified `target/static-site/` build to the `seedscope` Cloudflare Pages project (`https://seedscope-ahc.pages.dev/`):

```powershell
pwsh -NoProfile -File scripts/build-static-site.ps1 -Verify
wrangler pages deploy target/static-site --project-name seedscope --branch main
node scripts/verify-static-deployment.mjs https://seedscope-ahc.pages.dev/ desktop
node scripts/verify-static-deployment.mjs https://seedscope-ahc.pages.dev/ mobile
```

The live public deployment at [seedscope-ahc.pages.dev](https://seedscope-ahc.pages.dev/) serves the full 9-file static bundle verified by `verify-static-deployment.mjs`. The earlier [Workers preview](https://seedscope-wasm-preview.rinlean.workers.dev/) serves the historical single-recipe prototype (verified separately by [spikes/wasm-double-hut/verify-preview.mjs](../spikes/wasm-double-hut/verify-preview.mjs)).

## Optional future shared-memory threading

A shared-memory WASM threads build is not part of the app. If one is added later, it must stay optional:

- Gate it on `self.crossOriginIsolated === true` and fall back to independent Workers whenever isolation is unavailable.
- Add automated browser tests confirming that the threaded path activates only when `crossOriginIsolated === true` and falls back cleanly when `crossOriginIsolated === false`.
- The host must send both headers on the page document, and send `Cross-Origin-Embedder-Policy: require-corp` on the dedicated Worker entry script (`search-worker.mjs`) as well:

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

- Under `require-corp`, every subresource must be same-origin or opt in with a matching `Cross-Origin-Resource-Policy` header or CORS as appropriate. Keeping all assets inside the static bundle avoids cross-origin subresources.
- Cloudflare Pages and Workers Static Assets can apply both headers to the page and Worker responses through a `_headers` file in the published folder:

```text
/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
```

- GitHub Pages cannot set custom response headers, so deployments there always use independent Workers.

The earlier [browser prototype](../spikes/wasm-double-hut/README.md) ships a `_headers` file with these values. It uses independent Workers and works without them; the production static build does not copy that file.
