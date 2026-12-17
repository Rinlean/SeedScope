# SeedScope — Cartographer’s Workshop

**Approved on 2026-12-17.**

Technical Minecraft players need to tell whether a layout works at a glance. Give the map the most room and let players adjust conditions while checking distances and exact coordinates. Open directly into the tool.

## Workspace

On desktop, dock the recipe and search controls on the left. Place the map above a results ledger on the right. The collapsible inspector shares the map row, with room reserved for it so pins remain reachable. Preserve map center and scale when toggling it. Show exact signed seed strings, X/Z coordinates, biome and applicable structure distances with units. Label candidate AFK points explicitly. Keep existing modes, recipe editing, run controls, progress, CSV export, favorites, saved sessions and map interactions available.

On small screens, put the map above the ledger and make the recipe and inspector expandable in the page flow. Allow wide tables to scroll inside their own region. Keep copy actions and full coordinate values accessible by touch and keyboard.

## First visit and return

Show a labeled example on Java 1.21.4 using seed 2120. Render real terrain and hut centers (−200, −392) and (8, −328), with a candidate AFK point at (−96, −360). Prefill an editable double hut search from seed 0 over 10,000 seeds with radii 512 and 128 blocks. Start scanning only on request. Keep example data out of live results, counts, saved sessions and exports. Replace it when a search starts. If terrain fails, retain coordinates and offer retry.

Restore the last valid local workspace on return, including draft conditions and selected result where available. Keep only the draft and selection reference alongside existing sessions. Recover the ledger from the active saved session and restore a selection only when that result still exists. Do not duplicate unsaved rows. Respect explicit session loads and existing storage formats. Never silently restart a scan. If storage is unavailable or invalid, keep the app usable with the example and leave saved data intact.

## About

Turn the existing #about link into a dedicated illustrated view with a workshop panorama, a short guide to conditions and result inspection, feature examples, documentation links, project origins and credits. Include a clear return to search. Keep the workspace mounted and searches running, including across browser back and forward navigation. Restore focus and map layout on return. Support direct links at the static root, relative subpaths and native /app/ without changing runner selection.

## Art and interaction

Use an original brass and leather spyglass with a landscape lens, simplified for the favicon. Pair a custom pixel wordmark and pixel headings with conventional sans-serif controls and monospace numbers. Use crisp 16 px structure silhouettes, 24–32 px tool sprites, 64 px feature art and larger original workshop scenes. Keep dense clusters legible at low zoom. Give wood frames, stitched leather and brass fittings space at the edges. Keep textures faint behind text.

Daylight uses honey oak, cream parchment, brown ink and forest green. Candlelight uses walnut, charcoal paper, ivory and amber lantern light. Follow system preference until manually overridden, then save the choice locally. Preserve biome colors across themes. Use tactile button presses, a sliding inspector and brief marker stamps. Reserve richer scenes for About, empty states and promotional work. Stop decorative motion during searches and honor reduced motion throughout.

## Delivery and checks

Integrate current main into readme-marketing-assets before implementation. Retain the draft assets and reconcile README instructions with current capabilities. Leave the separate connected-area worktree untouched. Share local assets across static and native builds. Keep search algorithms, API and deployment unchanged.

Check both themes at desktop and phone sizes, keyboard navigation, focus, contrast, reduced motion, storage failures, exact 64-bit seeds and the known example. Exercise About during a live search and verify selection, progress and map interaction on return. Run existing UI, native and static hosting checks. Compare search throughput with the same recipe before and after.

After UI verification, refresh the README banner, feature grid, architecture diagram, UI showcase, demo GIF and Brag composition, poster, video and share copy. Show the verified example, a real scan and inspection in both themes. Use Candlelight for the opening shot. Use actual captures for product claims and label local-only features accurately. Keep animation and audio sources reproducible with credits. Check links, playback and readability at README width before delivery.
