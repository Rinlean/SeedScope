# Chart

Stack: Plain HTML, CSS, and vanilla ES module JavaScript (`web/`, no frontend build step) backed by WebAssembly workers (`mc_seed_finder.wasm`) and an optional Rust loopback HTTP API
Platforms: web (desktop and mobile viewports, 375–1920+ px, Overworld Noon Light and Midnight Scope Dark)
Visits: on

## Top tasks
1. Pick a Minecraft Java seed preset or custom condition recipe, run a local browser search, and explain why a matching world qualifies (`#finder` — Recipe pod, full-bleed World Map, and Inspector telemetry).
2. Compare confirmed worlds, inspect biome/structure coordinates and AFK rings, and share reproducible result or draft links (`#results` Specimen strip / Full table, `#favorites`, `?result_v1=` links).

## Users and context
Casual Minecraft Java seed hunters and technical farm planners on desktop laptops/monitors and mobile phones, working directly over an interactive biome-and-structure canvas.

## Brand
- Color: Overworld Noon Light (`--accent: #086b53`, `--solid: #fcfdfc`, `--raised: #eaf0ed`) and Midnight Scope Dark (`--accent: #52e2ae`, `--solid: #111718`, `--raised: #202b2c`), defined in `web/styles.css`.
- Type: Display `"Space Grotesk", "Segoe UI", sans-serif`; body `"IBM Plex Sans", "Segoe UI", sans-serif`; coordinates/seeds `"JetBrains Mono", Consolas, monospace` with `tabular-nums`.
- Keep:
  - `#spyglass` 24×24 pixel-art spyglass mark and the matching 16×16 brass-rimmed spyglass lens tab favicon (`#favicon` in `web/index.html` and `lens` sprite in `web/workshop-art.js`).
  - Original Minecraft structure sprites (`--hut-art`, structure pin badges) and the About desk scene (`#workshop-scene`).
  - Pixelarticons 2.4.2 (MIT) for Minecraft goals/landmarks and 16px Lucide inline SVGs for quiet UI chrome.
  - Living World Scope layout: full-bleed live world map behind frosted floating instrument pods (`.pod`, `backdrop-filter: blur(16px)`).
- Style: none (approved Living World Scope design; do not apply `unslop-anything` style presets over it)

## Accepted
- `tracked-caps-label` (`web/styles.css`, `#seed-label`, `#tour-step`, `#search-form > strong`): Compact instrument micro-labels (`SEED`, `GUIDE · 1 OF 4`, `PRESETS`) fit the cartographic instrument hierarchy; scoped via inline ignore comment so unintended eyebrow pills elsewhere are still caught. Approved in Phase 1.5 roadmap, 2026-12-21.
- `status-dot` (`web/styles.css`, `.engine-dot i`): Always paired with live status text (`In-browser engine` / `Local engine ready`) indicating the active search runner, never color-only; scoped via inline ignore comment. Approved in Phase 1.5 roadmap, 2026-12-21.
- `invented-stat` (`web/index.html`, `#progress-label` initial `0%`): Initial zero-progress state updated live by `app.js` as WASM/native workers report scanned seeds, not a hard-coded marketing claim; scoped via inline ignore comment. Approved in Phase 1.5 roadmap, 2026-12-21.
- Frosted floating pods (`.pod`), `#spyglass`, 16×16 spyglass lens tab favicon, Minecraft structure sprites, and Pixelarticons: Intentional SeedScope visual identity from the Living World Scope redesign and Cartographer's Workshop art. Approved in Phase 1 / Phase 1.5 roadmap, 2026-12-21.

## Off limits
- No frontend bundler, framework, or build step in `web/`.
- Preserve existing share URL parameters (`?result_v1=`, recipe query params, `#finder`, `#results`, `#favorites`, `#about`) and `localStorage` keys (`seedscope.*`) across upgrades.
- Retain MPL-2.0, Cubiomes MIT, Pixelarticons MIT, and Lucide ISC/MIT license notices in `web/index.html` and static builds.
