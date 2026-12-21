# WASM SIMD and worker throughput study (Phase 2B)

This study compares four `wasm32-wasip1` release builds of `mc_seed_finder.wasm`
and sweeps browser Web Worker counts and batch sizes on desktop and emulated
phone (`4×` CPU throttle) in headless Chrome.

All four builds used `rustc 1.98.1`, `wasi-sdk-34.0`, and `binaryen 134`
(`wasm-opt -O3`). Every build passed all 483 native parity checks in
`scripts/verify-wasm-parity.mjs` and returned bit-identical ordered matches
across every benchmark recipe.

## Build variant comparison

Median of 3 measured trials (after 1 warm-up) in headless Chrome on Windows
(Java 1.21.4):

- `double_origin`: Double witch huts, origin, seeds `0..199,999`, radius 512 / 128 (153 matches)
- `double_spawn`: Double witch huts, estimated spawn, seeds `0..9,999`, radius 512 / 128 (14 matches)
- `general_villages`: General, estimated spawn, seeds `0..127`, ≥ 3 villages within 1,024 blocks (67 matches)
- `general_nearby`: General, origin, seeds `0..255`, nearby `mushroom_fields` (r=128) + biome diversity ≥ 4 (r=128)

| Variant | Raw / Gzip | Startup (compile + init) | `double_origin` 1t / 4t | `double_spawn` 1t / 4t | `general_villages` 1t / 4t | `general_nearby` 1t / 4t |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `scalar` (baseline) | 738.3 / 291.8 KiB | 10.4 ms (2.6 ms compile) | 188.8k / 739.1k /s | 8,095 / 31,221 /s | 426 / 1,664 /s | 31 / 119 /s |
| `scalar` + `wasm-opt -O3` | 672.5 / 277.5 KiB | 8.7 ms (1.8 ms compile) | 194.4k / 741.3k /s | 7,509 / 29,231 /s (-7%) | 374 / 1,438 /s (-13%) | 29 / 112 /s (-6%) |
| `+simd128` (Rust + C) | 743.7 / 294.9 KiB | 9.6 ms (2.3 ms compile) | **204.5k / 761.3k /s** (+8% / +3%) | **8,249 / 32,175 /s** (+2% / +3%) | **428 / 1,673 /s** (+0.5%) | **31 / 120 /s** (+0.7%) |
| `+simd128` + `wasm-opt -O3` | 682.4 / 280.7 KiB | 9.1 ms (2.0 ms compile) | 202.8k / 745.4k /s | 7,452 / 29,326 /s (-9%) | 371 / 1,451 /s (-13%) | 29 / 111 /s (-7%) |

### Variant decisions

- **Ship `+simd128` (`mc_seed_finder.simd.wasm`) with automatic scalar fallback (`mc_seed_finder.wasm`):**
  Wins or matches across every workload (+8.3% single-thread fixed double huts,
  +3.1% 4-thread estimated-spawn huts, faster startup, +3.1 KiB gzip) with full
  native parity. `web/search-runner.mjs` probes `WebAssembly.validate` for SIMD
  support and falls back to `mc_seed_finder.wasm` if unsupported or unavailable.
- **Reject `wasm-opt -O3`:** Although it trims ~14 KiB gzip, it regresses
  biome/Cubiomes throughput by 6–13% across both scalar and SIMD builds.

## Worker scaling and batch-size sweep (`+simd128`)

### Worker scaling (seeds/s, median of 3 trials)

| Profile | Workers | `double_origin` (100k) | `double_spawn` (5k) | `general_villages` (64) | `general_nearby` (32) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Desktop | 1 | 202,716 /s | 7,895 /s | 430 /s | 31 /s |
| Desktop | 2 | 399,202 /s | 15,328 /s | 827 /s | 60 /s |
| Desktop | 4 | 777,605 /s | 28,835 /s | 1,527 /s | 114 /s |
| Desktop | 8 | 1,264,223 /s | 50,302 /s | 2,963 /s | 205 /s |
| Desktop | 12 | 1,438,849 /s | 64,103 /s | 3,556 /s | 241 /s |
| Phone (`4×` CPU) | 1 | 193,050 /s | 7,635 /s | 416 /s | 31 /s |
| Phone (`4×` CPU) | 2 | 378,072 /s | 14,762 /s | 817 /s | 59 /s |
| Phone (`4×` CPU) | 4 | 688,705 /s | 29,053 /s | 1,637 /s | 106 /s |
| Phone (`4×` CPU) | 8 | 1,176,471 /s | 47,985 /s | 2,807 /s | 184 /s |

### Batch size & worker pause-drain latency (`chunk / subChunk`)

Runner-side `AbortController` pause resolves in `0.0–0.1 ms`; worker drain
latency measures the time for an active worker to finish its current sub-chunk
and acknowledge cancellation.

| Recipe class | `chunk / subChunk` | Desktop (8t) throughput / drain | Phone `4×` (4t) throughput / drain | Decision |
| --- | --- | ---: | ---: | --- |
| `FIXED` (`double_origin`) | `2048 / 1024` | 1,335k /s · 4.2 ms | 747k /s · 4.3 ms | |
| `FIXED` (`double_origin`) | **`4096 / 2048`** | 1,289k /s · 11.1 ms | **762k /s · 10.8 ms** | Keep |
| `FIXED` (`double_origin`) | `8192 / 4096` | 1,145k /s · 20.2 ms | 759k /s · 20.0 ms | Worse |
| `SPAWN` (`double_spawn`) | `128 / 32` | 53.3k /s · 6.3 ms | 28.5k /s · 6.4 ms | |
| `SPAWN` (`double_spawn`) | **`256 / 64`** | 50.3k /s · 3.9 ms | **28.8k /s · 4.1 ms** | Keep |
| `SPAWN` (`double_spawn`) | `512 / 128` | 39.5k /s · 15.1 ms | 25.9k /s · 14.3 ms | Worse |
| `NEARBY_BIOME` (`general_villages`) | **`8 / 2`** | **2,783 /s · 4.7 ms** | 1,662 /s · 4.6 ms | **Ship** (-50% drain) |
| `NEARBY_BIOME` (`general_villages`) | `16 / 4` (prior) | 2,771 /s · 9.3 ms | 1,667 /s · 9.2 ms | |
| `NEARBY_BIOME` (`general_nearby`) | `4 / 1` | 201 /s · 26.2 ms | 100 /s · 26.4 ms (-12%) | Phone loss |
| `NEARBY_BIOME` (`general_nearby`) | **`8 / 2`** | 201 /s · **70.3 ms** | **114 /s · 75.0 ms** | **Ship** (-31–35% drain) |
| `NEARBY_BIOME` (`general_nearby`) | `16 / 4` (prior) | 202 /s · 108.2 ms | 114 /s · 108.2 ms | |
| `NEARBY_BIOME` (`general_nearby`) | `32 / 8` | 181 /s · 278.8 ms | 113 /s · 303.9 ms | Worse |

### Tuning summary

- Keep `FIXED_CHUNK / FIXED_SUBCHUNK = 4096 / 2048` and `SPAWN_CHUNK / SPAWN_SUBCHUNK = 256 / 64`.
- Lower `NEARBY_BIOME_CHUNK / NEARBY_BIOME_SUBCHUNK` from `16 / 4` to `8 / 2` in
  `web/search-runner.mjs`, cutting worker pause-drain latency by 31–50% with
  virtually identical desktop and phone throughput.
- Keep `#threads` default at `8` (clamped by `navigator.hardwareConcurrency`, with
  `1, 2, 4, 8, 16` selectable in Advanced settings).
