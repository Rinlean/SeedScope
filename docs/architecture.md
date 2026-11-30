# Architecture and API

[Project overview](../README.md) · [User guide](usage.md) · [Roadmap](roadmap.md)

## Execution paths

| Entry point | Execution |
| --- | --- |
| Native CLI | `src/cli.rs` parses arguments and `src/main.rs` runs a geometry benchmark, a full search, or the API. |
| Local web UI | `web/app.js` sends the form to the loopback API in `src/server.rs`. The API runs one synchronous search at a time and sends back completed results. |
| WASM prototype | `spikes/wasm-double-hut/search.rs` compiles the existing double-hut evaluator and Cubiomes shim for the browser. Independent Web Workers each search a contiguous subrange with their own generator and WASM instance. |

The Rust library in `src/lib.rs` connects the native search passes. The CLI and API share the evaluators. The API creates a dedicated Rayon pool per request, while the CLI uses its configured global pool.

## Search pipeline

1. **Place candidate huts.** `src/structures/` defines the swamp-hut spacing, chunk range, and placement salt. `src/placement/` mixes the seed, region coordinates, and salt. `src/rng/` supplies the Java-compatible 48-bit linear congruential generator. The modern swamp-hut salt is `14357620`, as defined by the vendored Cubiomes configuration.
2. **Filter by geometry.** `src/conditions/` checks cardinally adjacent region pairs for double huts and a 2×2 region square for quad huts. It compares horizontal distances from the midpoint or centroid to hut chunk centers. A second radius limits how far the candidate AFK point can be from origin. `src/search/` evaluates the seed range in parallel.
3. **Check biome viability.** `src/biome/` calls the C shim in `oracle/cubiomes/shim.c` through an opaque generator handle. Cubiomes checks the hut coordinates via `isViableStructurePos`. The native pipeline checks geometry survivors sequentially using one generator. `build.rs` compiles the vendored C sources into the executable.

Native `bench` stops after geometry. Native `search` reports both stages and total time. The WASM prototype does the geometry and biome check together in each worker's loop. Its benchmark also builds that loop as a native executable for the comparison.

## Accuracy and coverage

| Area | Current behavior |
| --- | --- |
| Target | Origin `(0, 0)`. The web UI now labels the target **Origin (0, 0)** while the API query parameter remains `spawn_radius`. The engine does not find or estimate spawn. |
| Version and edition | The Cubiomes shim selects the bundled `MC_NEWEST`, which resolves to `MC_1_21_WD` in this snapshot. The web UI's version field is disabled and labeled as the bundled Cubiomes version. Bedrock and later Java versions have no verified coverage here. |
| Region bounds | Evaluators use fixed region windows. Increasing a radius does not expand the enumerated regions. |
| Candidate selection | Geometry returns the first qualifying candidate per seed. If Cubiomes rejects that candidate, the engine can miss another viable cluster in the same seed. |
| AFK evidence | The reported point describes horizontal geometry around hut chunk centers. An in-game farm also depends on vertical placement, structure bounds, and spawning conditions. |
| Seed precision | Rust uses signed 64-bit seeds. The native web UI sends and reads JavaScript numbers, which are exact only within the safe integer range. A result outside that range can round even when the start value was safe. The WASM spike transfers seeds using `BigInt` and strings. |
| Progress and timing | The API blocks until both passes finish. `elapsedSeconds` now measures total end-to-end search time (both Pass 1 geometry and Pass 2 Cubiomes biome validation), so the web UI's reported completion time and scan rate account for both passes. |

## Local HTTP API

The development API binds to loopback and uses the query string rather than a JSON request body. Keep it local. The WASM static prototype is a separate build and needs no native API.

| Route | Result |
| --- | --- |
| `GET /api/health` | `{"ok":true}` |
| `GET /api/search?…` | A completed search, or HTTP 400 for a rejected interval, numeric range, or thread count |

This request runs the known-seed smoke test.

```text
http://127.0.0.1:7878/api/search?start_seed=0&count=10000&mode=double&spawn_radius=512&hut_radius=128&threads=2
```

| Parameter | Behavior |
| --- | --- |
| `start_seed` | Signed 64-bit start seed. Defaults to 0 when omitted. Malformed values (or ranges where `start_seed + count` overflows `i64`) return HTTP 400 instead of falling back to the default. Negative values and zero are valid. |
| `count` | Positive signed 64-bit count. Required. The exclusive end must fit in a signed 64-bit integer. |
| `mode` | `double` selects pairs. Other values and omission select `quad`. |
| `spawn_radius` | Finite positive distance from origin, default 512 blocks. Malformed or non-positive values return HTTP 400 instead of falling back to the default. |
| `hut_radius` | Finite positive distance from the candidate AFK point to the hut centers, default 128 blocks. Malformed or non-positive values return HTTP 400 instead of falling back to the default. |
| `threads` | Positive thread count for the request's Rayon pool, default 1. Malformed or non-positive values return HTTP 400 instead of falling back to the default. |

The response includes `startSeed`, `requested`, `scanned`, `elapsedSeconds`, and a `results` array. Each result contains `seed`, `afkX`, `afkZ`, and `huts` as two or four X/Z pairs. The API sends numeric seeds today. Web recipe and job changes should use decimal strings at the transport boundary.
