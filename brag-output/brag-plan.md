# Brag Plan: SeedScope

## What is this app?
SeedScope is a local-first Minecraft Java Edition seed finder that pairs parallel Rust + Rayon geometry scanning with Cubiomes biome validation to locate double and quad witch-hut clusters and plot their exact AFK and hut coordinates.

## The angle
Precision engineering for technical Minecraft players: configure a recipe, scan at native Rust speed, watch a real verified quad witch-hut cluster (`Seed 54382`) lock onto an equal-scale coordinate grid with all four swamp huts confirmed.

## Hook (first 2–3 seconds)
Atmospheric voxel swamp backdrop emerging behind the `✦ SeedScope` mark and the app's own hero line — **"Build a seed search."** — immediately grounding the viewer in SeedScope's dark moss-and-chartreuse world.

## Key moments (the middle)
- Simulated **Search** click inside the actual SeedScope recipe flow (`Java 1.21.4` · `Origin (0, 0)` · `Witch Hut ×4` · `8 threads`) driving a live progress sweep to `100%` and locking onto verified fixture **Seed 54382**.
- Real **Selected result** equal-scale coordinate grid (`−Z ↑ · +X →`) plotting Target `(0, 0)`, Candidate AFK `(-68, 380)`, and all four confirmed swamp huts sequentially onto the grid.
- Clean grounded capability strip showing the three real execution paths: **Native CLI**, **Local Web UI**, and **Browser WASM**.

## Outro / punchline
`✦ SeedScope` lockup with the real one-liner `"Local-first Minecraft seed finder · Rust + Rayon + Cubiomes"` and the quick-start command `cargo run --release --locked -- serve`.

## User flow worth showing
Entry (`Java 1.21.4` + `Origin (0, 0)` + `Witch Hut ×4` recipe) → Key action (Click **Search**, live batch progress sweep) → Result (Verified match `Seed 54382` inspected on the equal-scale coordinate plot with exact AFK & hut coordinates).

## Tone
- Preset: `polished`
- Creative direction: quiet precision instrument film for technical Minecraft players
- Interpretation: restrained dark-mode typography, crisp linear progress and coordinate-grid locks, clean ease-outs with generous holds for reading, zero gimmicky hype.

## Format: landscape — 1920x1080
## Duration: 18s (30fps)

## Visual identity (from the project)
- Background: `#111916` (panels `#19231f`, `#202d27`, border `#30433a`)
- Accent: `#b8d86d` (chartreuse green) and `#e5a15b` (warm amber for target markers)
- Text: `#f3f4e9` (primary) and `#a9bcb0` (muted, adjusted slightly brighter where needed for WCAG AA contrast)
- Display font: `Inter`
- Body font: `Inter` / `JetBrains Mono` (bundled Hyperframes fonts)
- Strongest visual element: The equal-scale coordinate plot (`plot-grid`) with amber Target circle, chartreuse rotated AFK diamond, and crisp white Hut squares.

## Share copy (draft)
SeedScope scans Minecraft Java 1.21.1 and 1.21.4 seeds for biome-confirmed double and quad witch-hut clusters using Rust, Rayon, and Cubiomes — complete with a local web UI, coordinate inspector, CLI, and browser WASM prototype.

## Audio direction
- Role: steady, clean ambient bed with sparse motion-matched UI accents
- Music: `happy-beats-business-moves-vol-12-by-ende-dot-app.mp3`
- Music treatment: start at `0s`, `data-volume="0.30"`, gentle `data-fade-in="0.6"` and `data-fade-out="1.8"` under the final logo lockup
- Music cue guidance: bundled preset read (`happy-beats-business-moves-vol-12-by-ende-dot-app.music-cues.md`, 109.96 BPM). Strong cues targeted: `8.74s` (Seed 54382 confirmed payoff), `13.11s` (inspection summary / scene handoff), `17.47s` (final chime hold). Beat grid window for sequential hut markers on the plot: `9.29s`, `9.83s`, `10.37s`, `10.93s`.
- Audio-reactive treatment: subtle; smooth deterministic ambient glow breathing aligned to track energy without waveform bars or strobing.
- SFX posture: sparse, low/medium high-frequency risk only
- Audio-coupled moments: button click on Search, soft reveal on Seed 54382 confirmation, soft ticks/clicks for hut markers locking onto the grid, subtle bell on final SeedScope lockup.
- Restraint rule: never stack loud percussion or bright glassy pings; keep SFX gentle (`0.55–0.70`) and motion-matched.

## Storyboard

### Scene 1 — Hook & Identity — 3.5s (`0.0s → 3.5s`)
Deep `#111916` canvas with the bespoke voxel swamp witch-hut artwork softly revealed on the right. `✦ SeedScope` brand lockup enters cleanly, followed by the project's hero headline `"Build a seed search."` (`seed search.` in `#b8d86d`) and subtitle `"Find biome-confirmed double or quad witch-hut clusters near a selected target."` Holds settled >1.6s for effortless reading.
Sequential/interaction: none (clean staggered brand → headline → subtitle reveal)
Audio intent: steady music bed fades in cleanly with one soft reveal accent
Audio-coupled idea: soft low-risk drop on headline lock
Music: `happy-beats-business-moves-vol-12-by-ende-dot-app.mp3`
Transition mood: clean → Scene 2

### Scene 2 — Recipe Builder & Parallel Scan — 5.3s (`3.5s → 8.8s`)
Recreated SeedScope web UI card showing real controls (`Java 1.21.4`, `Origin (0, 0)`, `Witch Hut ×4`, `512 / 256 blocks`, `8 threads`). A crisp cursor moves to the `#b8d86d` **Search** button and clicks (`4.6s`). The live progress bar sweeps `0% → 100%` as scanned seeds tick up (`1,000` scanned, `Rust + Rayon + Cubiomes`), culminating at `8.74s` (beat-locked strong cue) with the confirmed match row: **Seed 54382 · AFK (-68, 380) · 4/4 Swamp Confirmed**.
Sequential/interaction: yes — cursor clicks Search button; progress bar fills; match card locks in
Audio intent: crisp mechanical click on Search, warm soft thud when Seed 54382 confirms
Audio-coupled idea: simulated button click + beat-locked match confirmation at `8.74s`
Transition mood: clean → Scene 3

### Scene 3 — Coordinate Plot Inspector — 4.7s (`8.8s → 13.5s`)
The real SeedScope **Selected result** coordinate view for verified fixture **Seed 54382** (`Java Edition 1.21.4 Overworld · Quad witch huts`). Equal-scale grid (`−Z ↑ · +X →`, `100 blocks` scale bar) on the left; exact coordinate legend on the right. Target `(0, 0)`, Candidate AFK `(-68, 380)`, and Huts 1–4 (`(-184, 168)`, `(-184, 584)`, `(72, 168)`, `(24, 600)`) lock onto the grid in sequence along the beat grid (`9.29s`, `9.83s`, `10.37s`, `10.93s`) and hold fully legible for >2.0s.
Sequential/interaction: yes — target, AFK diamond, and 4 hut markers appear one by one with their coordinate rows
Audio intent: subtle low-risk selection ticks on coordinate locks
Audio-coupled idea: beat-grid sequential plot locks (`9.29s`–`10.93s`)
Transition mood: soft → Scene 4

### Scene 4 — Runtimes & Outro — 4.5s (`13.5s → 18.0s`)
Three clean capability pills (`Native CLI` · `Local Web App` · `Browser WASM`) plus filter highlights (`Biomes · Villages · 64-bit Exact Seeds`), resolving into the centered `✦ SeedScope` lockup with `cargo run --release --locked -- serve` and `github.com/Rinlean/SeedScope`, holding steady for >2.4s until the end.
Sequential/interaction: yes — 3 runtime pills arrive cleanly then hold behind the logo lockup
Audio intent: resonant bell payoff near the final beat while music gently fades out
Audio-coupled idea: soft bell accent on logo lockup
Transition mood: end

**Music mood for this video:** polished
**Audio summary:** A steady, clean electronic-minimal bed with a crisp click on Search, a warm confirmation thud on Seed 54382, delicate coordinate ticks, and a resonant bell resolving the final SeedScope lockup.
