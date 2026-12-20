# Slime-Chunk Cluster Fixtures

These fixtures verify SeedScope's Overworld slime-chunk evaluator and `slime_cluster` condition across Java **1.21.1** and **1.21.4** in both the native Rust engine (`cargo test --locked`, loopback API, CLI), browser WASM (`ABI v13`, `scripts/verify-wasm-parity.mjs`), and the browser map overlay (`web/coordinate-plot.mjs`).

## Formula, cluster rule, and AFK rings

- **Exact Java formula (`WorldgenRandom.seedSlimeChunk`):** Identical across Java 1.21.1 and 1.21.4, independent of biomes or terrain, and valid in the Overworld only. Each chunk `(cx, cz)` preserves Java's 32-bit signed `int` multiplication wrapping before widening to 64-bit signed `long` addition, XORing with `987234911L`, and testing `JavaLcg::next_int(10) == 0`:

  ```rust
  let a = cx.wrapping_mul(cx).wrapping_mul(4_987_142) as i64;
  let b = cx.wrapping_mul(5_947_611) as i64;
  let c = (cz.wrapping_mul(cz) as i64).wrapping_mul(4_392_871);
  let d = cz.wrapping_mul(389_711) as i64;
  let slime_seed = world_seed
      .wrapping_add(a)
      .wrapping_add(b)
      .wrapping_add(c)
      .wrapping_add(d)
      ^ 987_234_911_i64;
  JavaLcg::new(slime_seed).next_int(10) == 0
  ```

- **`slime_cluster` condition (`Overworld` only):**
  - `minimum`: `1..=64` slime chunks required in the cluster.
  - `radius`: `16..=512` whole Overworld blocks around the resolved Overworld target `(target_x, target_z)`.
  - `cluster_radius`: `16..=128` whole Overworld blocks for the enclosing horizontal cluster circle.
  - **Chunk centers:** Candidate slime chunks are every `(cx, cz)` whose block center `(cx * 16 + 8, cz * 16 + 8)` lies inside the inclusive horizontal circle `(cx * 16 + 8 - target_x)^2 + (cz * 16 + 8 - target_z)^2 <= radius^2`.
  - **Pass rule:** At least `minimum` qualifying slime chunk centers must fit inside some closed horizontal circle of radius `cluster_radius` around a candidate AFK point `(afk_x, afk_z)`.
  - **Nether:** Unsupported; Nether `slime_cluster` rows are rejected before scanning.
- **Horizontal AFK reference rings:** When inspecting a witch-hut match or a passing `slime_cluster` match, the map plots shared horizontal **24-block** (inner no-spawn) and **128-block** (outer despawn) reference rings around the candidate AFK point. These describe horizontal geometry only; in-game slime farms also depend on vertical AFK height, spawning platforms below `Y=40`, lighting, and mob caps.

## Verified Boundary Fixtures (Target `(0, 0)`, Radius `128`)

Identical across Java **1.21.1** and **1.21.4**, native Rust and browser WASM (`ABI v13`):

| Seed | `minimum` | `totalInSearch` | `measuredRadius` | Candidate AFK `(X, Z)` | Cluster chunks `(cx, cz)` | Boundary check |
| --- | ---: | ---: | ---: | --- | --- | --- |
| `0` | `4` | `16` | `41.2063` | `(85.71, 1.14)` | `(4, 2)`, `(5, -3)`, `(6, -1)`, `(7, 1)` | Passes at `cluster_radius = 42`; rejects at `41` |
| `2120` | `4` | `15` | `25.2982` (`sqrt(640)`) | `(32.00, -16.00)` | `(1, -3)`, `(1, 0)`, `(2, -3)`, `(3, -2)` | Passes at `cluster_radius = 26`; rejects at `25` |
| `-9007199254754573` | `5` | `19` | `43.5187` | `(18.29, -34.29)` | `(-2, -2)`, `(0, 0)`, `(1, -2)`, `(2, -2)`, `(3, -4)` | Passes at `cluster_radius = 44`; rejects at `43` |

- **Seed `0`:** Four slime chunks inside `radius = 128` (`16` total slime chunks in search area) enclose at `measuredRadius = 41.2063` around `(85.71, 1.14)`. Passes with `cluster_radius = 42` and rejects with `cluster_radius = 41`.
- **Seed `2120`:** Four slime chunks inside `radius = 128` (`15` total slime chunks in search area) enclose at exact `sqrt(640) ≈ 25.2982` around `(32.00, -16.00)`. Passes with `cluster_radius = 26` and rejects with `cluster_radius = 25`.
- **Seed `-9007199254754573` (signed 64-bit seed beyond `±2^53`):** Five slime chunks inside `radius = 128` (`19` total slime chunks in search area) enclose at `measuredRadius = 43.5187` around `(18.29, -34.29)`. Passes with `cluster_radius = 44` and rejects with `cluster_radius = 43`.
