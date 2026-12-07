# Hyperframes Composition Brief: SeedScope

## Objective
Create a short 18-second launch-style brag video for SeedScope, suitable both as a standalone shareable MP4 and as the source for an animated README demo GIF.

## Output
- Composition directory: `brag-output/composition/`
- Rendered video: `brag-output/brag.mp4`
- Format: landscape — 1920x1080 at 30fps
- Duration: 18s

## Source Material
- Project root: `C:\Users\Rin\.t3\worktrees\SeedScope\t3-2ad1e22b-9b202386ec640380`
- Primary files read: `web/index.html`, `web/styles.css`, `web/coordinate-plot.mjs`, `README.md`, `docs/architecture.md`, `tests/known_seeds/java-1.21.4.md`
- Product name: SeedScope
- Tagline / strongest claim: "Build a seed search. Find biome-confirmed double or quad witch-hut clusters near a selected target."
- Key UI or visual moment to recreate: Recipe builder (`Java 1.21.4` · `Origin (0, 0)` · `Witch Hut ×4`) → live search progress → **Selected result** equal-scale coordinate plot for verified fixture **Seed 54382** (`AFK -68, 380` and 4 confirmed swamp huts).
- Copy that must appear verbatim:
  - `SeedScope`
  - `Build a seed search.`
  - `Find biome-confirmed double or quad witch-hut clusters near a selected target.`
  - `Seed 54382`
  - `cargo run --release --locked -- serve`

## Creative Direction
- Tone preset: `polished`
- Creative direction: quiet precision instrument film for technical Minecraft players
- Interpretation: restrained dark forest surfaces, razor-sharp typography, crisp UI interaction, readable holds (>1.6s settled per beat), zero hype filler.
- Angle: Show SeedScope actually working on a real verified Java 1.21.4 quad witch-hut seed (`54382`) — from recipe setup to parallel scan to equal-scale coordinate inspection.
- Hook: Bespoke voxel swamp artwork + `✦ SeedScope` + `"Build a seed search."`
- Outro / punchline: `✦ SeedScope` + `Native CLI · Local Web App · Browser WASM` + `cargo run --release --locked -- serve`.
- Avoid:
  - Generic SaaS language
  - Abstract filler visuals
  - Unrelated visual redesign
  - Unverified seed numbers or hallucinated stats

## Visual Identity
- Background: `#111916` (deep `#0c120f`, panels `#19231f`, `#202d27`, border `#30433a`)
- Text: `#f3f4e9` (muted `#a9bcb0` for strong WCAG AA contrast on dark panels)
- Accent: `#b8d86d` (chartreuse) and `#e5a15b` (amber)
- Display font: `Inter`
- Body font: `Inter` and `JetBrains Mono`
- Visual references from the project: `web/styles.css` `:root` tokens, `web/coordinate-plot.mjs` markers (orange target ring, chartreuse rotated AFK diamond, white hut squares), bespoke swamp background `assets/hero-bg.jpg`.

## Storyboard
Use the storyboard in `brag-output/brag-plan.md` as the creative contract.

Scene summary:
1. Hook & Identity (`0.0s–3.5s`) — Voxel swamp backdrop + `✦ SeedScope` + `"Build a seed search."`
2. Recipe Builder & Parallel Scan (`3.5s–8.8s`) — Real UI recipe (`Java 1.21.4`, `Origin (0,0)`, `Witch Hut ×4`), simulated click on Search, progress sweep `0% → 100%`, beat-locked `Seed 54382` confirmation at `8.74s` (within ±0.15s).
3. Coordinate Plot Inspector (`8.8s–13.5s`) — Equal-scale coordinate plot (`−Z ↑ · +X →`) with Target `(0, 0)`, Candidate AFK `(-68, 380)`, and Huts 1–4 locking in on the beat grid (`9.29s`–`10.93s`).
4. Runtimes & Outro (`13.5s–18.0s`) — `Native CLI · Local Web App · Browser WASM`, `Rust + Rayon + Cubiomes`, `✦ SeedScope`, `cargo run --release --locked -- serve`.

## Audio
- Audio role: steady clean bed with sparse motion-matched UI cues
- Audio arc: subtle fade-in → crisp Search click → warm match confirmation → light plot ticks → resonant final bell + smooth fade-out
- Music: `assets/music/happy-beats-business-moves-vol-12-by-ende-dot-app.mp3`
- Music treatment: `data-volume="0.30"`, `data-fade-in="0.6"`, `data-fade-out="1.8"`
- Music cue guidance: bundled preset (`happy-beats-business-moves-vol-12-by-ende-dot-app.music-cues.md`, 109.96 BPM). Target strong cues at `8.74s`, `13.11s`, `17.47s`; beat grid for plot markers at `9.29s`, `9.83s`, `10.37s`, `10.93s`.
- Audio-reactive treatment: subtle ambient glow breathing tied to timeline beat cadence (deterministic, no waveform bars).
- SFX selection: low/medium HF risk from `sfx-analysis.md`:
  - `assets/sfx/interface/click_003.ogg` (Search button click)
  - `assets/sfx/impact/impactSoft_medium_001.ogg` (Seed 54382 confirmed payoff)
  - `assets/sfx/interface/bong_001.ogg` (subtle scene handoff / plot confirm)
  - `assets/sfx/impact/impactBell_heavy_000.ogg` (final SeedScope lockup)
- Audio files copied into `brag-output/composition/assets/`.
