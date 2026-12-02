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
2. **Filter by geometry.** `src/conditions/` checks all unordered pairs of distinct regions for double huts and contiguous 2×2 region squares for quad huts. The midpoint or centroid must be within the target radius, and each hut chunk center must be within the hut radius of that point. Both squared-distance checks include equality. For double huts, the second hut can only lie within twice the hut radius of the first, so the evaluator narrows the second region range accordingly. `src/search/` evaluates the seed range in parallel.
3. **Check biome viability.** `src/biome/` calls the C shim in `oracle/cubiomes/shim.c` through an opaque generator handle. Cubiomes checks the hut coordinates via `isViableStructurePos`. The native pipeline checks geometry survivors sequentially, seeding the generator once per survivor and checking eligible clusters until one passes. `build.rs` compiles the vendored C sources into the executable.

Native `bench` stops after geometry. Native `search` reports both stages and total time. The WASM prototype does the geometry and biome check together in each worker's loop. Its benchmark also builds that loop as a native executable for the comparison.

## Accuracy and coverage

| Area | Current behavior |
| --- | --- |
| Target | The CLI and local web app default to origin `(0, 0)` and accept a custom X/Z target. The API keeps the `spawn_radius` parameter for the distance from the selected target. |
| Version and edition | The native engine pins Java 1.21.4 Overworld via Cubiomes `MC_1_21_WD`. The [fixture record](../tests/known_seeds/java-1.21.4.md) compares representative double and quad hut starts with vanilla. Cubiomes uses a fixed biome sampling height, while vanilla samples the generated surface. The preview keeps its existing bundled profile selection. |
| Region bounds | The evaluator covers the square extending target radius plus hut radius in each axis. It uses floor division to locate the edge regions, including at negative coordinates. The API rejects a search area outside the signed block coordinate range. |
| Candidate selection | The native engine returns at most one cluster per seed. It selects the first viable cluster in lexicographic order of sorted region X/Z pairs, regardless of worker count. |
| AFK evidence | The reported point describes horizontal geometry around hut chunk centers. An in-game farm also depends on vertical placement, structure bounds, and spawning conditions. |
| Seed precision | Rust uses signed 64-bit seeds. The local web app validates seeds as `BigInt` and sends and reads decimal strings. It keeps the exact digits in the results table and CSV. |
| Progress and timing | The API blocks until both passes finish. `elapsedSeconds` now measures total end-to-end search time (both Pass 1 geometry and Pass 2 Cubiomes biome validation), so the web UI's reported completion time and scan rate account for both passes. |

## Native recipe API

Call `find_confirmed_double_with_recipe` or
`find_confirmed_quad_with_recipe` with a `HutSearchRecipe` to choose the
target X/Z, both radii, and an optional center biome. Use a canonical Java
1.21.4 Overworld biome name such as `"forest".parse()?` to construct the
condition. The engine floors the midpoint or centroid X and Z individually
and samples the resulting block at Y=64. That sample has its own biome check
after hut viability. If it fails, the search continues to the next candidate.
[Vanilla center samples](../tests/known_seeds/java-1.21.4.md#cluster-center-biomes)

### Bounded native jobs

`jobs::SearchJob` holds one recipe, mode, seed interval, and batch size.
Each `run_next_batch` call completes both search passes for that batch,
then returns matches, the total scanned, and the next unchecked seed.
Pause between calls and resume with the same job. Completed jobs return
no further batches. Job scheduling and progress controls are pending in
the loopback app.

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
| `start_seed` | Signed 64-bit start seed. Defaults to 0 when omitted. Malformed values and ranges whose last seed exceeds `i64::MAX` return HTTP 400. Negative values and zero are valid. |
| `count` | Positive signed 64-bit count. Required. The last included seed is `start_seed + count - 1` and must fit in a signed 64-bit integer. |
| `mode` | `double` selects pairs. Other values and omission select `quad`. |
| `target_x`, `target_z` | Optional block coordinates for a custom target. Supply both with finite values and a search area within the signed block coordinate range. Omit both for origin. |
| `center_biome` | Optional canonical Java 1.21.4 Overworld biome name such as `swamp` or `forest`. The API returns HTTP 400 for an unknown or empty value. |
| `spawn_radius` | Finite positive distance from the selected target, default 512 blocks. Malformed or non-positive values return HTTP 400 instead of falling back to the default. |
| `hut_radius` | Finite positive distance from the candidate AFK point to the hut centers, default 128 blocks. Malformed or non-positive values return HTTP 400 instead of falling back to the default. |
| `threads` | Positive thread count for the request's Rayon pool, default 1. Malformed or non-positive values return HTTP 400 instead of falling back to the default. |

The response includes `startSeed`, `requested`, `scanned`, `elapsedSeconds`, and a `results` array. Each result contains `seed`, `afkX`, `afkZ`, and `huts` as two or four X/Z pairs. Both `startSeed` and `results[].seed` are canonical signed decimal strings. Clients should keep them as text to preserve all 64 bits. Counts and coordinates remain numbers.
