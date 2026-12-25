import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import {
  ABI_VERSION,
  encodeRequest,
  instantiateWasmEngine,
  parseSignedI64,
  parseConditionsV1,
} from "../web/wasm-abi.mjs";
import { isSlimeChunk } from "../web/coordinate-plot.mjs";

const execFileAsync = promisify(execFile);
const wasmPath = resolve(
  process.argv[2] ?? "target/wasm32-wasip1/release/mc_seed_finder.wasm",
);
const nativeBin = resolve(
  process.argv[3] ??
    (process.platform === "win32"
      ? "target/release/mc-seed-finder.exe"
      : "target/release/mc-seed-finder"),
);

async function startNativeServer(binaryPath) {
  const child = spawn(binaryPath, ["serve", "--port", "0", "--threads", "2"], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  const url = await new Promise((done, reject) => {
    let stdout = "";
    let stderr = "";
    const timeout = setTimeout(() => {
      reject(new Error(`Timed out waiting for native server.\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, 10_000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
      const match = stdout.match(/http:\/\/127\.0\.0\.1:(\d+)\/app\//);
      if (match) {
        clearTimeout(timeout);
        done(`http://127.0.0.1:${match[1]}`);
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.once("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
    child.once("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error(`Native server exited early with code ${code}.\nstderr: ${stderr}`));
    });
  });

  return {
    url,
    async stop() {
      if (child.exitCode === null) {
        child.kill();
        await new Promise((done) => child.once("exit", done));
      }
    },
  };
}

function buildApiQuery(req) {
  const params = new URLSearchParams({
    mode: req.mode,
    version: req.version,
    start_seed: String(req.startSeed),
    count: String(req.count),
    ...(req.mode === "general" ? {} : {
      spawn_radius: String(req.targetRadius),
      hut_radius: String(req.hutRadius),
    }),
    threads: "2",
  });
  if (req.targetKind === "estimated_spawn") {
    params.set("target", "estimated_spawn");
  } else if (req.targetKind === "overworld") {
    params.set("target_x", String(req.targetX));
    params.set("target_z", String(req.targetZ));
  } else if (req.targetKind === "nether") {
    params.set("target_x", String(req.targetX));
    params.set("target_z", String(req.targetZ));
    params.set("target_dimension", "nether");
  }
  if (req.conditions_v1) params.set("conditions_v1", req.conditions_v1);
  if (req.targetBiome) params.set("target_biome", req.targetBiome);
  if (req.centerBiome) params.set("center_biome", req.centerBiome);
  if (req.nearbyBiome) params.set("nearby_biome", req.nearbyBiome);
  if (req.nearbyBiomeRadius !== undefined && req.nearbyBiomeRadius !== null) {
    params.set("nearby_biome_radius", String(req.nearbyBiomeRadius));
  }
  if (req.minVillages !== undefined && req.minVillages !== null) {
    params.set("min_villages", String(req.minVillages));
  }
  if (req.villageRadius !== undefined && req.villageRadius !== null) {
    params.set("village_radius", String(req.villageRadius));
  }
  if (req.structure !== undefined && req.structure !== null) {
    params.set("structure", String(req.structure));
  }
  if (req.minStructures !== undefined && req.minStructures !== null) {
    params.set("min_structures", String(req.minStructures));
  }
  if (req.structureRadius !== undefined && req.structureRadius !== null) {
    params.set("structure_radius", String(req.structureRadius));
  }
  if (req.clusterStructure !== undefined && req.clusterStructure !== null) {
    params.set("cluster_structure", String(req.clusterStructure));
  }
  if (req.clusterCount !== undefined && req.clusterCount !== null) {
    params.set("cluster_count", String(req.clusterCount));
  }
  if (req.clusterRadius !== undefined && req.clusterRadius !== null) {
    params.set("cluster_radius", String(req.clusterRadius));
  }
  if (req.clusterSearchRadius !== undefined && req.clusterSearchRadius !== null) {
    params.set("cluster_search_radius", String(req.clusterSearchRadius));
  }
  if (req.minBiomes !== undefined && req.minBiomes !== null) {
    params.set("min_biomes", String(req.minBiomes));
  }
  if (req.biomeDiversityRadius !== undefined && req.biomeDiversityRadius !== null) {
    params.set("biome_diversity_radius", String(req.biomeDiversityRadius));
  }
  return params.toString();
}

function parseCliMatches(stdout) {
  const matches = [];
  let current = null;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    const seedMatch = line.match(/^Match #\d+: seed (-?\d+)$/);
    if (seedMatch) {
      if (current) matches.push(current);
      current = { seed: seedMatch[1], target: null, afk: null, huts: [] };
      continue;
    }
    if (!current) continue;
    const spawnMatch = line.match(/^Estimated spawn: X: (-?\d+), Z: (-?\d+)$/);
    if (spawnMatch) {
      current.target = [Number(spawnMatch[1]), Number(spawnMatch[2])];
      continue;
    }
    const afkMatch = line.match(/^AFK spot\s*:\s*X: (-?\d+(?:\.\d+)?), Z: (-?\d+(?:\.\d+)?)$/);
    if (afkMatch) {
      current.afk = [Number(afkMatch[1]), Number(afkMatch[2])];
      continue;
    }
    const hutMatch = line.match(/^Hut \d+\s*:\s*X: (-?\d+(?:\.\d+)?), Z: (-?\d+(?:\.\d+)?)$/);
    if (hutMatch) {
      current.huts.push([Number(hutMatch[1]), Number(hutMatch[2])]);
    }
  }
  if (current) matches.push(current);
  return matches;
}

function assertMatchesApi(label, wasmRes, apiJson, req) {
  assert.equal(
    wasmRes.ok,
    true,
    `${label}: expected ok, got ${wasmRes.errorName ?? "error"}: ${wasmRes.error ?? ""}`,
  );
  assert.equal(wasmRes.abiVersion, ABI_VERSION, label);
  assert.equal(wasmRes.scanned, BigInt(apiJson.scanned), `${label}: scanned mismatch`);
  assert.equal(
    wasmRes.results.length,
    apiJson.results.length,
    `${label}: match count mismatch (wasm=${wasmRes.results.length}, api=${apiJson.results.length})`,
  );

  const expectedTarget =
    req.targetKind === "nether"
      ? [req.targetX * 8, req.targetZ * 8]
      : req.targetKind === "overworld"
        ? [req.targetX, req.targetZ]
        : [0, 0];

  for (let i = 0; i < wasmRes.results.length; i++) {
    const w = wasmRes.results[i];
    const a = apiJson.results[i];
    assert.equal(w.seed, a.seed, `${label}[${i}]: seed mismatch`);
    assert.equal(w.seedBigInt, BigInt(a.seed), `${label}[${i}]: seedBigInt mismatch`);
    assert.equal(w.afkX, a.afkX, `${label}[${i}]: afkX mismatch`);
    assert.equal(w.afkZ, a.afkZ, `${label}[${i}]: afkZ mismatch`);
    assert.deepEqual(w.huts, a.huts, `${label}[${i}]: huts mismatch`);
    if (req.mode === "general" || req.targetKind === "nether" || req.targetKind === "estimated_spawn") {
      assert.equal(wasmRes.hasExplicitTarget, true, `${label}: hasExplicitTarget`);
      assert.equal(w.targetX, a.targetX, `${label}[${i}]: targetX mismatch`);
      assert.equal(w.targetZ, a.targetZ, `${label}[${i}]: targetZ mismatch`);
    } else {
      assert.equal(wasmRes.hasExplicitTarget, false, `${label}: hasExplicitTarget`);
      assert.equal(w.targetX, expectedTarget[0], `${label}[${i}]: fixed targetX mismatch`);
      assert.equal(w.targetZ, expectedTarget[1], `${label}[${i}]: fixed targetZ mismatch`);
    }
  }
}

async function main() {
  // 1. JS boundary refuses IEEE-754 unsafe numbers for i64 seeds
  assert.throws(() => parseSignedI64(9007199254740992, "startSeed"), RangeError);
  assert.throws(() => parseSignedI64(-9007199254740992, "startSeed"), RangeError);
  assert.equal(parseSignedI64("9007199254740992", "startSeed"), 9007199254740992n);
  assert.equal(parseSignedI64(9007199254740993n, "startSeed"), 9007199254740993n);
  assert.equal(parseSignedI64("-9223372036854775808", "startSeed"), -(2n ** 63n));
  assert.equal(parseSignedI64("9223372036854775807", "startSeed"), 2n ** 63n - 1n);
  assert.throws(() => parseSignedI64("9223372036854775808", "startSeed"), RangeError);
  assert.throws(() => parseSignedI64("-9223372036854775809", "startSeed"), RangeError);

  // 2. Instantiate real compiled wasm32 module using browser-compatible minimal WASI imports
  const wasmBytes = await readFile(wasmPath);
  const engine = await instantiateWasmEngine(wasmBytes);
  assert.equal(engine.abiVersion, 17);
  // Minimal stale module exporting wasm_abi_version() -> i32.const 16.
  await assert.rejects(instantiateWasmEngine(Uint8Array.of(
    0, 97, 115, 109, 1, 0, 0, 0,
    1, 5, 1, 96, 0, 1, 127, 3, 2, 1, 0,
    7, 20, 1, 16, ...Buffer.from("wasm_abi_version"), 0, 0,
    10, 6, 1, 4, 0, 65, 16, 11,
  )), /Expected WASM ABI version 17, got 16/);

  // 2b. Verify JS isSlimeChunk() against verified Java Edition 1.21.1 / 1.21.4 fixtures in [-4..=4]^2
  const slimeChunkFixtures = [
    { seed: 0n, expected: [[-2, 0], [1, -3], [2, -3], [2, 2], [2, 4], [4, 2]] },
    { seed: 2120n, expected: [[-4, -2], [-3, 2], [1, -3], [1, 0], [2, -3], [3, -2]] },
    { seed: -9007199254754573n, expected: [[-2, -2], [0, 0], [1, -2], [2, -2], [3, -4], [4, -4], [4, 2]] },
  ];
  for (const { seed, expected } of slimeChunkFixtures) {
    const actual = [];
    for (let cx = -4; cx <= 4; cx++) {
      for (let cz = -4; cz <= 4; cz++) {
        if (isSlimeChunk(seed, cx, cz)) actual.push([cx, cz]);
      }
    }
    assert.deepEqual(actual, expected, `isSlimeChunk mismatch for seed ${seed}`);
  }

  const server = await startNativeServer(nativeBin);
  try {
    // 3. Parity cases comparing WASM binary ABI vs live native loopback HTTP API
    const cases = [
      {
        label: "default-double-0-10000-v1.21.4 (seed 2120 + 12 matches)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "10000",
          targetRadius: 512,
          hutRadius: 128,
        },
        check(res) {
          assert.equal(res.results.length, 12);
          assert.equal(res.results[0].seed, "2120");
          assert.equal(res.results[0].afkX, -96);
          assert.equal(res.results[0].afkZ, -360);
          assert.deepEqual(res.results[0].huts, [[-200, -392], [8, -328]]);
        },
      },
      {
        label: "default-double-0-10000-v1.21.1",
        req: {
          mode: "double",
          version: "1.21.1",
          targetKind: "origin",
          startSeed: 0n,
          count: 10000n,
          targetRadius: 512,
          hutRadius: 128,
        },
        check(res) {
          assert.equal(res.results[0].seed, "2120");
        },
      },
      {
        label: "negative-64bit-seed (-9007199254754573)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "-9007199254754573",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
        },
        check(res) {
          assert.equal(res.results.length, 1);
          assert.equal(res.results[0].seed, "-9007199254754573");
          assert.deepEqual(res.results[0].huts, [[-136, -456], [88, -424]]);
        },
      },
      {
        label: "negative-range (-50000 + 10000)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "-50000",
          count: "10000",
          targetRadius: 512,
          hutRadius: 128,
        },
        check(res) {
          assert.ok(res.results.length > 0, "expected negative-seed matches");
          assert.ok(res.results.every((r) => r.seedBigInt < 0n));
        },
      },
      {
        label: "above-2^53-range (9007199254740992 + 20000)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "9007199254740992",
          count: "20000",
          targetRadius: 512,
          hutRadius: 128,
        },
        check(res) {
          assert.ok(res.results.length > 0, "expected matches above 2^53");
          // Confirm at least one odd seed > 2^53 would have been corrupted by IEEE-754 Number
          assert.ok(
            res.results.some((r) => (r.seedBigInt & 1n) === 1n),
            "expected at least one odd seed above 2^53",
          );
        },
      },
      {
        label: "quad-above-2^53 (26298249187672994)",
        req: {
          mode: "quad",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "26298249187672994",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
        },
        check(res) {
          assert.equal(res.results.length, 1);
          assert.equal(res.results[0].seed, "26298249187672994");
          assert.equal(res.results[0].huts.length, 4);
        },
      },
      {
        label: "signed-i64-min-endpoint",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "-9223372036854775808",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
        },
      },
      {
        label: "signed-i64-max-endpoint",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "9223372036854775805",
          count: "3",
          targetRadius: 512,
          hutRadius: 128,
        },
      },
      {
        label: "nether-double-all-biomes-radius-84 (rejected)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "nether",
          startSeed: "257",
          count: "1",
          targetX: 500,
          targetZ: 490,
          targetRadius: 16,
          hutRadius: 128,
          targetBiome: "swamp",
          centerBiome: "swamp",
          nearbyBiome: "plains",
          nearbyBiomeRadius: 84,
        },
        check(res) {
          assert.equal(res.results.length, 0);
        },
      },
      {
        label: "nether-double-all-biomes-radius-85 (matched)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "nether",
          startSeed: "257",
          count: "1",
          targetX: 500,
          targetZ: 490,
          targetRadius: 16,
          hutRadius: 128,
          targetBiome: "swamp",
          centerBiome: "swamp",
          nearbyBiome: "plains",
          nearbyBiomeRadius: 85,
        },
        check(res) {
          assert.equal(res.results.length, 1);
          assert.equal(res.results[0].targetX, 4000);
          assert.equal(res.results[0].targetZ, 3920);
        },
      },
      {
        label: "nether-quad-fractional-all-biomes-v1.21.1",
        req: {
          mode: "quad",
          version: "1.21.1",
          targetKind: "nether",
          startSeed: "54382",
          count: "1",
          targetX: -23.0625,
          targetZ: 45.53125,
          targetRadius: 120,
          hutRadius: 256,
          targetBiome: "plains",
          centerBiome: "swamp",
          nearbyBiome: "plains",
          nearbyBiomeRadius: 1,
        },
        check(res) {
          assert.equal(res.results.length, 1);
          assert.equal(res.results[0].targetX, -184.5);
          assert.equal(res.results[0].targetZ, 364.25);
        },
      },
      {
        label: "estimated-spawn-negative-and-positive-with-biomes",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "estimated_spawn",
          startSeed: "-1400",
          count: "3550",
          targetRadius: 512,
          hutRadius: 128,
          targetBiome: "swamp",
          centerBiome: "swamp",
        },
        check(res) {
          assert.deepEqual(
            res.results.map((r) => r.seed),
            ["-1356", "1304", "2120", "2142"],
          );
        },
      },
      {
        label: "estimated-spawn-quad-with-all-biomes",
        req: {
          mode: "quad",
          version: "1.21.4",
          targetKind: "estimated_spawn",
          startSeed: "54382",
          count: "1",
          targetRadius: 512,
          hutRadius: 256,
          targetBiome: "forest",
          centerBiome: "swamp",
          nearbyBiome: "forest",
          nearbyBiomeRadius: 1,
        },
        check(res) {
          assert.equal(res.results.length, 1);
          assert.equal(res.results[0].targetX, 120);
          assert.equal(res.results[0].targetZ, 8);
        },
      },
      {
        label: "version-divergent-pale_garden-v1.21.4",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "overworld",
          startSeed: "257",
          count: "1",
          targetX: -4320,
          targetZ: -11200,
          targetRadius: 512,
          hutRadius: 128,
          targetBiome: "pale_garden",
        },
      },
      {
        label: "village-count-exact-edge-479 (rejected)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "overworld",
          startSeed: "2120",
          count: "1",
          targetX: 24,
          targetZ: -280,
          targetRadius: 512,
          hutRadius: 128,
          minVillages: 1,
          villageRadius: 479,
        },
        check(res) {
          assert.equal(res.results.length, 0);
        },
      },
      {
        label: "village-count-exact-edge-480 (matched)",
        req: {
          mode: "double",
          version: "1.21.1",
          targetKind: "overworld",
          startSeed: "2120",
          count: "1",
          targetX: 24,
          targetZ: -280,
          targetRadius: 512,
          hutRadius: 128,
          minVillages: 1,
          villageRadius: 480,
        },
        check(res) {
          assert.equal(res.results.length, 1);
          assert.equal(res.results[0].seed, "2120");
        },
      },
      {
        label: "village-count-nether-257-r903 (rejected)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "nether",
          startSeed: "257",
          count: "1",
          targetX: 500,
          targetZ: 490,
          targetRadius: 16,
          hutRadius: 128,
          minVillages: 1,
          villageRadius: 903,
        },
        check(res) {
          assert.equal(res.results.length, 0);
        },
      },
      {
        label: "village-count-nether-257-r904 (matched)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "nether",
          startSeed: "257",
          count: "1",
          targetX: 500,
          targetZ: 490,
          targetRadius: 16,
          hutRadius: 128,
          minVillages: 1,
          villageRadius: 904,
        },
        check(res) {
          assert.equal(res.results.length, 1);
          assert.equal(res.results[0].targetX, 4000);
          assert.equal(res.results[0].targetZ, 3920);
        },
      },
      {
        label: "village-count-estimated-spawn-window",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "estimated_spawn",
          startSeed: "2000",
          count: "550",
          targetRadius: 512,
          hutRadius: 128,
          minVillages: 1,
          villageRadius: 512,
        },
        check(res) {
          assert.ok(res.results.length > 0, "expected estimated-spawn village matches");
        },
      },
      {
        label: "biome-diversity-nether-257-r1 (rejected)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "nether",
          startSeed: "257",
          count: "1",
          targetX: 500,
          targetZ: 490,
          targetRadius: 16,
          hutRadius: 128,
          minBiomes: 2,
          biomeDiversityRadius: 1,
        },
        check(res) {
          assert.equal(res.results.length, 0);
        },
      },
      {
        label: "biome-diversity-nether-257-r85 (matched)",
        req: {
          mode: "double",
          version: "1.21.1",
          targetKind: "nether",
          startSeed: "257",
          count: "1",
          targetX: 500,
          targetZ: 490,
          targetRadius: 16,
          hutRadius: 128,
          minBiomes: 2,
          biomeDiversityRadius: 85,
        },
        check(res) {
          assert.equal(res.results.length, 1);
          assert.equal(res.results[0].seed, "257");
        },
      },
      {
        label: "structure-igloo-boundary-1913 (rejected)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "2120",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          structure: "igloo",
          minStructures: 1,
          structureRadius: 1913,
        },
        check(res) {
          assert.equal(res.results.length, 0);
        },
      },
      {
        label: "structure-igloo-boundary-1914 (matched)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "2120",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          structure: "igloo",
          minStructures: 1,
          structureRadius: 1914,
        },
        check(res) {
          assert.equal(res.results.length, 1);
          assert.equal(res.results[0].seed, "2120");
        },
      },
      {
        label: "structure-outpost-boundary-1432 (rejected)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "2120",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          structure: "pillager_outpost",
          minStructures: 1,
          structureRadius: 1432,
        },
        check(res) {
          assert.equal(res.results.length, 0);
        },
      },
      {
        label: "structure-outpost-boundary-1433 (matched)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "2120",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          structure: "pillager_outpost",
          minStructures: 1,
          structureRadius: 1433,
        },
        check(res) {
          assert.equal(res.results.length, 1);
          assert.equal(res.results[0].seed, "2120");
        },
      },
      {
        label: "structure-outpost-nether-257-388-v1.21.1 (rejected)",
        req: {
          mode: "double",
          version: "1.21.1",
          targetKind: "nether",
          startSeed: "257",
          count: "1",
          targetX: 500,
          targetZ: 490,
          targetRadius: 16,
          hutRadius: 128,
          minVillages: 1,
          villageRadius: 904,
          structure: "pillager_outpost",
          minStructures: 1,
          structureRadius: 388,
        },
        check(res) {
          assert.equal(res.results.length, 0);
        },
      },
      {
        label: "structure-outpost-nether-257-389-v1.21.1 (matched)",
        req: {
          mode: "double",
          version: "1.21.1",
          targetKind: "nether",
          startSeed: "257",
          count: "1",
          targetX: 500,
          targetZ: 490,
          targetRadius: 16,
          hutRadius: 128,
          minVillages: 1,
          villageRadius: 904,
          structure: "pillager_outpost",
          minStructures: 1,
          structureRadius: 389,
        },
        check(res) {
          assert.equal(res.results.length, 1);
          assert.equal(res.results[0].seed, "257");
        },
      },
      {
        label: "structure-cluster-village-2120-r272 (rejected)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "2120",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          clusterStructure: "village",
          clusterCount: 2,
          clusterRadius: 272,
          clusterSearchRadius: 1601,
        },
        check(res) {
          assert.equal(res.results.length, 0);
        },
      },
      {
        label: "structure-cluster-village-2120-s1600 (rejected)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "2120",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          clusterStructure: "village",
          clusterCount: 2,
          clusterRadius: 273,
          clusterSearchRadius: 1600,
        },
        check(res) {
          assert.equal(res.results.length, 0);
        },
      },
      {
        label: "structure-cluster-village-2120-r273-s1601 (matched)",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "2120",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          clusterStructure: "village",
          clusterCount: 2,
          clusterRadius: 273,
          clusterSearchRadius: 1601,
        },
        check(res) {
          assert.equal(res.results.length, 1);
          assert.equal(res.results[0].seed, "2120");
        },
      },
      {
        label: "structure-cluster-outpost-2120-r330-v1.21.1 (matched)",
        req: {
          mode: "double",
          version: "1.21.1",
          targetKind: "origin",
          startSeed: "2120",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          clusterStructure: "pillager_outpost",
          clusterCount: 2,
          clusterRadius: 330,
          clusterSearchRadius: 1500,
        },
        check(res) {
          assert.equal(res.results.length, 1);
          assert.equal(res.results[0].seed, "2120");
        },
      },
      {
        label: "structure-cluster-triple-village-0-10000",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "10000",
          targetRadius: 512,
          hutRadius: 128,
          clusterStructure: "village",
          clusterCount: 3,
          clusterRadius: 550,
          clusterSearchRadius: 2000,
        },
        check(res) {
          assert.equal(res.results.length, 9);
          assert.equal(res.results[0].seed, "2142");
        },
      },
      {
        label: "structure-cluster-estimated-spawn-2000-550",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "estimated_spawn",
          startSeed: "2000",
          count: "550",
          targetRadius: 512,
          hutRadius: 128,
          clusterStructure: "village",
          clusterCount: 2,
          clusterRadius: 320,
          clusterSearchRadius: 1500,
        },
        check(res) {
          assert.deepEqual(
            res.results.map((r) => r.seed),
            ["2142", "2260", "2491"],
          );
        },
      },
    ];

    for (const version of ["1.21.1", "1.21.4"]) {
      const general = { mode: "general", version, startSeed: "257", count: "1" };
      for (const startSeed of ["945", "1"]) {
        cases.push({
          label: `vanilla island ${version} seed=${startSeed}`,
          req: { ...general, startSeed, targetKind: "nether", targetX: -0.1875, targetZ: -0.0625,
            conditions_v1: JSON.stringify([
              { kind: "patch", scope: "nearby", radius: 127, minimum: 5, biomes: ["snowy_plains"] },
              { kind: "island", minimum: 29, maximum: 30 },
            ]) },
          check(res) { assert.deepEqual(res.results.map(r => r.seed), startSeed === "945" ? ["945"] : []); },
        });
      }
      for (const reject of [false, true]) {
        cases.push({
          label: `spawn patches ${version} reject=${reject}`,
          req: { ...general, startSeed: "0", targetKind: "estimated_spawn", conditions_v1: JSON.stringify([
            { kind: "patch", scope: "target", minimum: reject ? 129 : 128, biomes: ["forest"] },
            { kind: "patch", scope: "nearby", radius: 127, minimum: 11, biomes: ["plains"] },
          ]) },
          check(res) { assert.equal(res.results.length, reject ? 0 : 1); },
        }, {
          label: `projected island ${version} reject=${reject}`,
          req: { ...general, startSeed: "945", targetKind: "nether", targetX: -0.1875, targetZ: -0.0625,
            conditions_v1: JSON.stringify([
              { kind: "target", biomes: ["snowy_beach"] },
              { kind: "patch", scope: "nearby", radius: 127, minimum: 5, biomes: ["snowy_plains"] },
              { kind: "island", minimum: 29, maximum: reject ? 29 : 30 },
            ]) },
          check(res) { assert.equal(res.results.length, reject ? 0 : 1); },
        });
      }
      for (const [mode, startSeed] of [["general", "257"], ["double", "2120"], ["quad", "26298249187672994"]]) {
        for (const reject of [false, true]) {
          const rows = [
            { kind: "nearby", radius: 16, step: 4, biomes: ["mushroom_fields"], rule: "none" },
            { kind: "nearby", radius: 5, step: 16, shape: "square", y: 319, biomes: ["mushroom_fields"], rule: reject ? "any" : "none" },
            { kind: "target", biomes: ["mushroom_fields", "badlands"], rule: "none", y: -64 },
          ];
          cases.push({
            label: `composed ${mode} ${version} reject=${reject}`,
            req: { mode, startSeed, count: "1", version, targetKind: "origin",
              ...(mode === "general" ? {} : { targetRadius: 512, hutRadius: 128 }),
              conditions_v1: JSON.stringify(rows) },
            check(res) { assert.equal(res.results.length, reject ? 0 : 1); },
          });
        }
      }
      cases.push({
        label: "estimated spawn with count, cluster and diversity " + version,
        req: { ...general, targetKind: "estimated_spawn", count: "3", conditions_v1: JSON.stringify([
          { kind: "count", structure: "village", minimum: 1, radius: 2048 },
          { kind: "cluster", structure: "village", minimum: 2, radius: 4096, cluster_radius: 1024 },
          { kind: "diversity", minimum: 2, radius: 128, shape: "square", step: 16 },
        ]) },
        check(res) { assert.ok(res.results.length > 0); },
      });
      cases.push({
        label: "general projected target " + version,
        req: { ...general, targetKind: "nether", targetX: 500, targetZ: 490, targetBiome: "swamp" },
        check(res) {
          assert.deepEqual(res.results, [{ seed: "257", seedBigInt: 257n, targetX: 4000, targetZ: 3920 }]);
        },
      }, {
        label: "general village near estimated spawn " + version,
        req: { ...general, targetKind: "estimated_spawn", minVillages: 1, villageRadius: 2048 },
        check(res) { assert.equal(res.results.length, 1); },
      }, {
        label: "general exact signed origin " + version,
        req: { ...general, targetKind: "origin", startSeed: "-9007199254754573", minVillages: 1, villageRadius: 2048 },
        check(res) {
          assert.deepEqual(res.results, [{
            seed: "-9007199254754573", seedBigInt: -9007199254754573n, targetX: 0, targetZ: 0,
          }]);
        },
      });
      assert.equal(engine.validate(general).ok, false);
      assert.throws(() => encodeRequest({ ...general, targetRadius: 0 }), /hut radii/);
    }

    const coverage = [];
    const feature = (version, seed, rows, expected, targetX = 0, targetZ = 0) => {
      const req = { mode: "general", version, targetKind: "overworld", targetX, targetZ,
        startSeed: String(seed), count: "1", conditions_v1: JSON.stringify(rows) };
      const label = version + " seed " + seed + " " + req.conditions_v1;
      const terrain = rows.some(row => ["height", "elevation", "flatness"].includes(row.kind));
      cases.push({ label, req, terrain, check(res) {
        if (expected !== undefined) assert.equal(res.results.length, Number(expected), label);
      } });
      coverage.push({ label, req, qs: buildApiQuery(req), terrain, rows, expected });
    };
    for (const version of ["1.21.1", "1.21.4"]) {
      const monuments = [{ structure: "monument", count: 2 }];
      const mixed = [{ structure: "pillager_outpost", count: 1 }, { structure: "swamp_hut", count: 1 }];
      for (const [seed, requirements, afk_radius, pass] of [
        [162, monuments, 121, true], [162, monuments, 120, false],
        [242, mixed, 92, true], [242, mixed, 91, false],
      ]) feature(version, seed, [{ kind: "afk_farm", radius: 1024, requirements, afk_radius }], pass);
      // Additional radius-4 fixtures have integral observations exactly at the thresholds.
      for (const delta of [0, 1]) {
        feature(version, 0, [
          { kind: "height", min_y: 66 + delta, max_y: 320 },
          { kind: "elevation", radius: 4, min_y: -64, max_y: 66 - delta },
        ], !delta, -398, -118);
        feature(version, 0, [{ kind: "flatness", radius: 4, max_spread: 4 - delta }], !delta, -398, 226);
      }
      for (const [x, z, height, median, spread] of [
        [-12800, -11136, 64, 63, 17], [-12800, -9088, 66, 66, 4], [-12544, -7040, 196, 194, 14],
      ]) {
        const rows = [
          { kind: "height", min_y: height, max_y: height + 1 },
          { kind: "elevation", radius: 32, min_y: median, max_y: median + 1 },
          { kind: "flatness", radius: 32, max_spread: spread },
        ];
        feature(version, 0, rows, true, x, z);
        for (const [index, key, delta] of [[0, "min_y", 1], [0, "max_y", -1],
          [1, "min_y", 1], [1, "max_y", -1], [2, "max_spread", -1]]) {
          const miss = structuredClone(rows);
          miss[index][key] += delta;
          feature(version, 0, miss, false, x, z);
        }
      }
      for (const [structure, pass, miss, radius, biome] of [
        ["monument", 4, 5, 420, "deep_frozen_ocean"], ["mansion", 8, 9, 584, "dark_forest"],
        ["ancient_city", 2, 3, 751, "deep_dark"], ["trial_chambers", 0, 1, 249, "beach"],
        ["fortress", 0, 2, 252, "nether_wastes"], ["bastion", 0, 2, 284, "nether_wastes"],
        ["ruined_portal_n", 0, 1, 360, "nether_wastes"],
      ]) {
        const dimension = biome === "nether_wastes" ? "nether" : "overworld";
        const row = { kind: "count", structure, dimension, radius, minimum: 1 };
        feature(version, pass, [{ ...row, biomes: [biome] }], true);
        feature(version, miss, [row], false);
      }
      for (const radius of [335, 336]) {
        feature(version, 2, [
          { kind: "count", structure: "village", minimum: 1, radius: 479, biomes: ["plains"] },
          { kind: "count", structure: "fortress", minimum: 1, radius, dimension: "nether" },
        ], radius === 336, 1, -1);
      }
      for (const biome of ["nether_wastes", "basalt_deltas"]) {
        feature(version, 0, [{ kind: "cluster", structure: "bastion", dimension: "nether",
          minimum: 2, radius: 800, cluster_radius: 500, biomes: [biome] }], biome === "nether_wastes");
      }
      const biomes = ["nether_wastes", "soul_sand_valley", "crimson_forest", "warped_forest", "basalt_deltas"];
      feature(version, 0, [
        { kind: "target", dimension: "nether", biomes },
        { kind: "nearby", dimension: "nether", biomes, radius: 16, y: 0 },
        { kind: "diversity", dimension: "nether", minimum: 2, radius: 128, step: 4, y: 127 },
      ]);
      for (const [seed, minimum, passRadius, missRadius] of [
        ["0", 4, 42, 41],
        ["2120", 4, 26, 25],
        ["-9007199254754573", 5, 44, 43],
      ]) {
        feature(version, seed, [{ kind: "slime_cluster", minimum, radius: 128, cluster_radius: passRadius }], true);
        feature(version, seed, [{ kind: "slime_cluster", minimum, radius: 128, cluster_radius: missRadius }], false);
      }
    }

    for (const testCase of cases) {
      const apiResp = await fetch(`${server.url}/api/search?${buildApiQuery(testCase.req)}`);
      assert.equal(apiResp.status, 200, `${testCase.label}: native API returned ${apiResp.status}`);
      const apiJson = await apiResp.json();
      const wasmValidated = engine.validate(testCase.req);
      assert.equal(wasmValidated.ok, true, `${testCase.label}: wasm validate failed`);
      const wasmRes = engine.scan(testCase.req);
      assertMatchesApi(testCase.label, wasmRes, apiJson, testCase.req);
      testCase.check?.(wasmRes);
      if (testCase.terrain) {
        const job = cases.indexOf(testCase).toString(16).padStart(32, "0");
        const url = server.url + "/api/jobs/";
        const start = await fetch(url + "start?job=" + job + "&" + buildApiQuery(testCase.req), { method: "POST" });
        assert.equal(start.status, 200, testCase.label);
        const batch = await fetch(url + "batch?job=" + job + "&offset=0", { method: "POST" });
        assert.equal(batch.status, 200, testCase.label);
        assert.deepEqual((await batch.json()).results, apiJson.results);
      }
    }

    // 4. Native CLI parity on known seeds (2120, negative -9007199254754573, and 9007199254740992 window)
    const cliChecks = [
      {
        label: "cli-seed-2120",
        args: ["search", "1", "--start-seed", "2120", "--mode", "double", "--threads", "2"],
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "2120",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
        },
      },
      {
        label: "cli-negative-64bit",
        args: [
          "search",
          "1",
          "--start-seed=-9007199254754573",
          "--mode",
          "double",
          "--threads",
          "2",
        ],
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "-9007199254754573",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
        },
      },
      {
        label: "cli-9007199254740992-window",
        args: [
          "search",
          "10000",
          "--start-seed",
          "9007199254740992",
          "--mode",
          "double",
          "--threads",
          "2",
        ],
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "9007199254740992",
          count: "10000",
          targetRadius: 512,
          hutRadius: 128,
        },
      },
      {
        label: "cli-estimated-spawn-54382-quad",
        args: [
          "search",
          "1",
          "--start-seed",
          "54382",
          "--mode",
          "quad",
          "--estimated-spawn",
          "--hut-radius",
          "256",
          "--center-biome",
          "swamp",
          "--target-biome",
          "forest",
          "--threads",
          "2",
        ],
        req: {
          mode: "quad",
          version: "1.21.4",
          targetKind: "estimated_spawn",
          startSeed: "54382",
          count: "1",
          targetRadius: 512,
          hutRadius: 256,
          centerBiome: "swamp",
          targetBiome: "forest",
        },
      },
      {
        label: "cli-village-count-2120-edge-480",
        args: [
          "search",
          "1",
          "--start-seed",
          "2120",
          "--mode",
          "double",
          "--target-x",
          "24",
          "--target-z",
          "-280",
          "--min-villages",
          "1",
          "--village-radius",
          "480",
          "--threads",
          "2",
        ],
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "overworld",
          startSeed: "2120",
          count: "1",
          targetX: 24,
          targetZ: -280,
          targetRadius: 512,
          hutRadius: 128,
          minVillages: 1,
          villageRadius: 480,
        },
      },
      {
        label: "cli-structure-outpost-2120-1433",
        args: [
          "search",
          "1",
          "--start-seed",
          "2120",
          "--mode",
          "double",
          "--structure",
          "pillager_outpost",
          "--min-structures",
          "1",
          "--structure-radius",
          "1433",
          "--threads",
          "2",
        ],
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "2120",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          structure: "pillager_outpost",
          minStructures: 1,
          structureRadius: 1433,
        },
      },
    ];

    for (const { req, label } of coverage) {
      const { stdout } = await execFileAsync(nativeBin, [
        "search", req.count, "--mode", "general", "--threads", "1", "--java-version", req.version,
        "--start-seed=" + req.startSeed, "--target-x=" + req.targetX, "--target-z=" + req.targetZ,
        "--conditions-v1", req.conditions_v1,
      ], { windowsHide: true });
      const matches = [...stdout.matchAll(/^Match #\d+: seed (-?\d+)  Target: X: (.*), Z: (.*)$/gm)]
        .map(([, seed, x, z]) => [seed, Number(x), Number(z)]);
      assert.deepEqual(matches, engine.scan(req).results.map(hit => [hit.seed, hit.targetX, hit.targetZ]), label);
    }
    for (const check of cliChecks) {
      const { stdout } = await execFileAsync(nativeBin, check.args, { windowsHide: true });
      const cliMatches = parseCliMatches(stdout);
      const wasmRes = engine.scan(check.req);
      assert.equal(wasmRes.ok, true, check.label);
      const wasmFirst10 = wasmRes.results.slice(0, 10);
      assert.equal(wasmFirst10.length, cliMatches.length, `${check.label}: CLI match count`);
      for (let i = 0; i < cliMatches.length; i++) {
        assert.equal(wasmFirst10[i].seed, cliMatches[i].seed, `${check.label}[${i}]: seed`);
        assert.deepEqual(
          [wasmFirst10[i].afkX, wasmFirst10[i].afkZ],
          cliMatches[i].afk,
          `${check.label}[${i}]: afk`,
        );
        assert.deepEqual(wasmFirst10[i].huts, cliMatches[i].huts, `${check.label}[${i}]: huts`);
        if (cliMatches[i].target) {
          assert.deepEqual(
            [wasmFirst10[i].targetX, wasmFirst10[i].targetZ],
            cliMatches[i].target,
            `${check.label}[${i}]: target`,
          );
        }
      }
    }

    // 5. Validation error parity between WASM binary ABI and native HTTP API (HTTP 400)
    const invalidCases = [
      {
        label: "overflowing-i64-interval",
        expectedError: "InvalidSeedInterval",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "9223372036854775807",
          count: "2",
          targetRadius: 512,
          hutRadius: 128,
        },
      },
      {
        label: "zero-count",
        expectedError: "InvalidSeedInterval",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "0",
          targetRadius: 512,
          hutRadius: 128,
        },
      },
      {
        label: "pale_garden-on-1.21.1-target",
        expectedError: "InvalidTargetBiome",
        req: {
          mode: "double",
          version: "1.21.1",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          targetBiome: "pale_garden",
        },
      },
      {
        label: "unknown-center-biome",
        expectedError: "InvalidCenterBiome",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          centerBiome: "unknown_biome",
        },
      },
      {
        label: "nearby-radius-0",
        expectedError: "InvalidNearbyBiomeRadius",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          nearbyBiome: "plains",
          nearbyBiomeRadius: 0,
        },
      },
      {
        label: "nearby-radius-129",
        expectedError: "InvalidNearbyBiomeRadius",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          nearbyBiome: "plains",
          nearbyBiomeRadius: 129,
        },
      },
      {
        label: "nearby-radius-fractional-84.5",
        expectedError: "InvalidNearbyBiomeRadius",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          nearbyBiome: "plains",
          nearbyBiomeRadius: 84.5,
        },
      },
      {
        label: "nearby-radius-u16-wraparound-65536",
        expectedError: "InvalidNearbyBiomeRadius",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          nearbyBiome: "plains",
          nearbyBiomeRadius: 65536,
        },
      },
      {
        label: "unsupported-java-version-1.21.2",
        expectedError: "InvalidJavaVersion",
        req: {
          mode: "double",
          version: "1.21.2",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
        },
      },
      {
        label: "nearby-incomplete-biome-only",
        expectedError: "IncompleteNearbyBiome",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          nearbyBiome: "plains",
        },
      },
      {
        label: "nether-overflow",
        expectedError: "InvalidSearchArea",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "nether",
          startSeed: "0",
          count: "1",
          targetX: 268435456,
          targetZ: 0,
          targetRadius: 512,
          hutRadius: 128,
        },
      },
      {
        label: "nearby-area-out-of-bounds",
        expectedError: "InvalidNearbyBiomeArea",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "overworld",
          startSeed: "0",
          count: "1",
          targetX: -2147483640,
          targetZ: 0,
          targetRadius: 1,
          hutRadius: 1,
          nearbyBiome: "plains",
          nearbyBiomeRadius: 85,
        },
      },
      {
        label: "village-incomplete-min-only",
        expectedError: "IncompleteVillageCount",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          minVillages: 1,
        },
      },
      {
        label: "village-min-0",
        expectedError: "InvalidMinVillages",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          minVillages: 0,
          villageRadius: 512,
        },
      },
      {
        label: "village-radius-4097",
        expectedError: "InvalidVillageRadius",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          minVillages: 1,
          villageRadius: 4097,
        },
      },
      {
        label: "village-area-out-of-bounds",
        expectedError: "InvalidVillageCountArea",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "overworld",
          startSeed: "0",
          count: "1",
          targetX: 2147483500,
          targetZ: 0,
          targetRadius: 1,
          hutRadius: 1,
          minVillages: 1,
          villageRadius: 512,
        },
      },
      {
        label: "biome-diversity-incomplete",
        expectedError: "IncompleteBiomeDiversity",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          minBiomes: 2,
        },
      },
      {
        label: "biome-diversity-min-1",
        expectedError: "InvalidMinBiomes",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          minBiomes: 1,
          biomeDiversityRadius: 64,
        },
      },
      {
        label: "biome-diversity-radius-129",
        expectedError: "InvalidBiomeDiversityRadius",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          minBiomes: 2,
          biomeDiversityRadius: 129,
        },
      },
      {
        label: "biome-diversity-area-out-of-bounds",
        expectedError: "InvalidBiomeDiversityArea",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "overworld",
          startSeed: "0",
          count: "1",
          targetX: -2147483640,
          targetZ: 0,
          targetRadius: 1,
          hutRadius: 1,
          minBiomes: 2,
          biomeDiversityRadius: 85,
        },
      },
      {
        label: "structure-incomplete",
        expectedError: "IncompleteStructureCount",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          structure: "igloo",
          minStructures: 1,
        },
      },
      {
        label: "structure-unsupported-desert-pyramid",
        expectedError: "InvalidStructureType",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          structure: "desert_pyramid",
          minStructures: 1,
          structureRadius: 1024,
        },
      },
      {
        label: "structure-min-0",
        expectedError: "InvalidMinStructures",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          structure: "igloo",
          minStructures: 0,
          structureRadius: 1024,
        },
      },
      {
        label: "structure-radius-4097",
        expectedError: "InvalidStructureRadius",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          structure: "igloo",
          minStructures: 1,
          structureRadius: 4097,
        },
      },
      {
        label: "structure-outpost-area-out-of-bounds",
        expectedError: "InvalidStructureCountArea",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "overworld",
          startSeed: "0",
          count: "1",
          targetX: 2147483136,
          targetZ: 0,
          targetRadius: 1,
          hutRadius: 1,
          structure: "pillager_outpost",
          minStructures: 1,
          structureRadius: 1,
        },
      },
      {
        label: "cluster-incomplete",
        expectedError: "IncompleteStructureCluster",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          clusterStructure: "village",
          clusterCount: 2,
          clusterRadius: 273,
        },
      },
      {
        label: "cluster-unsupported-structure",
        expectedError: "InvalidClusterStructure",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          clusterStructure: "desert_pyramid",
          clusterCount: 2,
          clusterRadius: 273,
          clusterSearchRadius: 1601,
        },
      },
      {
        label: "cluster-count-1",
        expectedError: "InvalidClusterCount",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          clusterStructure: "village",
          clusterCount: 1,
          clusterRadius: 273,
          clusterSearchRadius: 1601,
        },
      },
      {
        label: "cluster-radius-0",
        expectedError: "InvalidClusterRadius",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          clusterStructure: "village",
          clusterCount: 2,
          clusterRadius: 0,
          clusterSearchRadius: 1601,
        },
      },
      {
        label: "cluster-search-radius-4097",
        expectedError: "InvalidClusterSearchRadius",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
          clusterStructure: "village",
          clusterCount: 2,
          clusterRadius: 273,
          clusterSearchRadius: 4097,
        },
      },
      {
        label: "cluster-outpost-area-out-of-bounds",
        expectedError: "InvalidStructureClusterArea",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "overworld",
          startSeed: "0",
          count: "1",
          targetX: 2147483136,
          targetZ: 0,
          targetRadius: 1,
          hutRadius: 1,
          clusterStructure: "pillager_outpost",
          clusterCount: 2,
          clusterRadius: 256,
          clusterSearchRadius: 1,
        },
      },
    ];

    for (const invalid of invalidCases) {
      const apiResp = await fetch(`${server.url}/api/search?${buildApiQuery(invalid.req)}`);
      assert.equal(apiResp.status, 400, `${invalid.label}: expected API 400`);
      const wasmVal = engine.validate(invalid.req);
      const wasmScan = engine.scan(invalid.req);
      for (const res of [wasmVal, wasmScan]) {
        assert.equal(res.ok, false, `${invalid.label}: expected WASM error`);
        assert.equal(res.errorName, invalid.expectedError, `${invalid.label}: errorName`);
        assert.ok(res.error.length > 0, `${invalid.label}: non-empty error message`);
      }
    }

    // Malformed raw wire bytes (truncated + wrong ABI version) do not trap WASM
    const truncated = engine.scan(new Uint8Array(8));
    assert.equal(truncated.ok, false);
    assert.equal(truncated.errorName, "MalformedRequest");

    const row = { kind: "target", biomes: ["swamp"] };
    const params = { mode: "general", count: 1, conditions_v1: JSON.stringify([row, row]) };
    assert.throws(() => parseConditionsV1('[{"kind":"target","ki\\u006ed":"target","biomes":["swamp"]}]'), /Duplicate/);
    assert.throws(() => parseConditionsV1(JSON.stringify([row, { ...row, extra: 1 }])), /Row 2/);
    assert.throws(() => parseConditionsV1(JSON.stringify([{ ...row, biomes: ["pale_garden"] }]), "1.21.1"), /Row 1/);
    assert.throws(() => encodeRequest({ ...params, targetBiome: "swamp" }), /mix/);
    const patch = { kind: "patch", scope: "target", minimum: 258, biomes: ["forest", "plains"] };
    const island = { kind: "island", minimum: 254, maximum: 255 };
    for (const invalid of [
      { ...patch, radius: null }, { ...patch, scope: "nearby" }, { ...patch, scope: "nearby", radius: 128 },
      { ...patch, minimum: 259 }, { ...patch, biomes: [] }, { ...patch, rule: "any" },
      { ...island, minimum: 255 }, { ...island, maximum: 253 }, { ...island, maximum: 256 },
    ]) assert.throws(() => parseConditionsV1(JSON.stringify([invalid])), /Row 1/);
    const area = encodeRequest({ ...params, conditions_v1: JSON.stringify([patch, island]) });
    assert.equal(engine.validate(area).ok, true);
    assert.deepEqual([...area.slice(116)], [2, 0, 8, 0, 5, 0, 0, 2, 1, 2, 4, 1, 5, 0, 6, 254, 0, 255, 0]);
    const wire = encodeRequest(params);
    assert.equal(wire.length, 134);
    for (const [offset, value] of [
      [112, 255], [115, 255], [116, 255], [118, 255], [119, 255],
      [126, 0], [128, 255], [131, 255], [132, 255], [133, 255],
    ]) {
      const invalid = wire.slice();
      invalid[offset] = value;
      for (const result of [engine.validate(invalid), engine.scan(invalid)]) {
        assert.equal(result.ok, false, `bad condition wire at ${offset}`);
        if (offset >= 126) assert.match(result.error, /row 2/);
      }
    }
    for (let end = 117; end < wire.length; end++) {
      const cut = wire.slice(0, end);
      cut[112] = end - 116;
      assert.equal(engine.scan(cut).ok, false, `truncated row at ${end}`);
    }

    const wrongVersion = encodeRequest(cases[0].req);
    new DataView(wrongVersion.buffer, wrongVersion.byteOffset, wrongVersion.byteLength).setUint32(
      0,
      8,
      true,
    );
    const badVer = engine.scan(wrongVersion);
    assert.equal(badVer.ok, false);
    assert.equal(badVer.errorName, "UnsupportedAbiVersion");

    // Biome grid byte-for-byte parity between WASM wasm_biomes and native GET /api/biomes
    const invalidRows = [
      { kind: "height", dimension: "nether", min_y: -64, max_y: 320 },
      { kind: "elevation", dimension: "nether", radius: 32, min_y: 0, max_y: 64 },
      { kind: "flatness", dimension: "nether", radius: 32, max_spread: 17 },
      { kind: "height", min_y: -65, max_y: 320 },
      { kind: "height", min_y: 64, max_y: 63 },
      { kind: "elevation", radius: 3, min_y: 0, max_y: 64 },
      { kind: "elevation", radius: 128, min_y: 0, max_y: 321 },
      { kind: "flatness", radius: 129, max_spread: 0 },
      { kind: "flatness", radius: 4, max_spread: 385 },
      { kind: "slime_cluster", dimension: "nether", minimum: 4, radius: 128, cluster_radius: 42 },
      { kind: "slime_cluster", minimum: 0, radius: 128, cluster_radius: 42 },
      { kind: "slime_cluster", minimum: 65, radius: 128, cluster_radius: 42 },
      { kind: "slime_cluster", minimum: 4, radius: 15, cluster_radius: 42 },
      { kind: "slime_cluster", minimum: 4, radius: 513, cluster_radius: 42 },
      { kind: "slime_cluster", minimum: 4, radius: 128, cluster_radius: 15 },
      { kind: "slime_cluster", minimum: 4, radius: 128, cluster_radius: 129 },
      { ...row, dimension: "end" }, { ...patch, dimension: "nether" }, { ...island, dimension: "nether" },
      { ...row, dimension: "nether" }, { ...row, biomes: ["warped_forest"] },
      ...["fortress", "village", "village"].map((structure, index) => ({
        kind: "count", structure, radius: 64, minimum: 1, biomes: [["plains"], ["nether_wastes"], ["pale_garden"]][index],
      })),
    ];
    for (const invalid of invalidRows) {
      const req = { ...params, startSeed: "0", version: "1.21.1", conditions_v1: JSON.stringify([invalid]) };
      assert.throws(() => encodeRequest(req), /Row 1/);
      assert.equal((await fetch(server.url + "/api/search?" + buildApiQuery(req))).status, 400);
    }
    const biomeCases = [
      ...["1.21.1", "1.21.4", "1.21.5"].flatMap(version => [["nether", 127, 1], ["nether", 0, 4], ["overworld", -51, 4], ["overworld", 319, 1]]
        .map(([dimension, y, scale]) => ({ label: dimension + y + version, seed: "2", version, dimension, y, scale, x: -80, z: -80, width: 64, height: 48 }))),
      { label: "biome-2120-s4-1.21.4", seed: "2120", version: "1.21.4", scale: 4, x: -60, z: -110, width: 64, height: 48 },
      { label: "biome-257-s1-1.21.1", seed: "257", version: "1.21.1", scale: 1, x: -4324, z: -11204, width: 16, height: 16 },
      { label: "biome-257-s1-1.21.4", seed: "257", version: "1.21.4", scale: 1, x: -4324, z: -11204, width: 16, height: 16 },
      { label: "biome-1155-s1-1.21.4", seed: "1155", version: "1.21.4", scale: 1, x: -8, z: -8, width: 16, height: 16 },
      { label: "biome-1155-s1-1.21.5", seed: "1155", version: "1.21.5", scale: 1, x: -8, z: -8, width: 16, height: 16 },
      { label: "biome-129-cave-26.2", seed: "129", version: "26.2", dimension: "overworld", y: -32, scale: 1, x: -8, z: -8, width: 16, height: 16 },
      { label: "biome-316-s1-26.3", seed: "316", version: "26.3", scale: 1, x: -8, z: -8, width: 16, height: 16 },
      { label: "biome-168-cave-26.4", seed: "168", version: "26.4", dimension: "overworld", y: -32, scale: 1, x: -8, z: -8, width: 16, height: 16 },
      { label: "biome-neg64-s16-1.21.4", seed: "-9007199254754573", version: "1.21.4", scale: 16, x: -16, z: -16, width: 32, height: 32 },
      { label: "biome-big64-s64-1.21.1", seed: "9007199254740993", version: "1.21.1", scale: 64, x: -8, z: -8, width: 16, height: 16 },
    ];
    for (const bc of biomeCases) {
      const qs = new URLSearchParams({
        seed: bc.seed, dimension: bc.dimension ?? "overworld", y: bc.y ?? 64,
        version: bc.version,
        scale: String(bc.scale),
        x: String(bc.x),
        z: String(bc.z),
        width: String(bc.width),
        height: String(bc.height),
      });
      const apiResp = await fetch(`${server.url}/api/biomes?${qs}`);
      assert.equal(apiResp.status, 200, `${bc.label}: expected /api/biomes 200`);
      const apiBytes = new Uint8Array(await apiResp.arrayBuffer());
      const wasmRes = engine.biomes(bc);
      assert.equal(wasmRes.ok, true, `${bc.label}: expected WASM biomes ok`);
      assert.equal(wasmRes.abiVersion, ABI_VERSION, bc.label);
      assert.equal(wasmRes.width, bc.width, bc.label);
      assert.equal(wasmRes.height, bc.height, bc.label);
      assert.equal(wasmRes.scale, bc.scale, bc.label);
      assert.deepEqual(wasmRes.biomes, apiBytes, `${bc.label}: WASM biome bytes differ from native /api/biomes`);
    }

    const invalidMaps = [["end", 64], ["nether", -1], ["nether", 128], ["overworld", -65], ["overworld", 320]];
    for (const [dimension, y] of invalidMaps) {
      const req = { seed: "0", dimension, y, scale: 1, x: 0, z: 0, width: 1, height: 1 };
      assert.throws(() => engine.biomes(req), RangeError);
      assert.equal((await fetch(server.url + "/api/biomes?" + new URLSearchParams(req))).status, 400);
    }
    const badBiomeScale = engine.biomes({ seed: "2120", version: "1.21.4", scale: 8, x: 0, z: 0, width: 16, height: 16 });
    assert.equal(badBiomeScale.ok, false);
    assert.equal(badBiomeScale.errorName, "InvalidBiomeMapRequest");

    // Structure pins exact parity between WASM wasm_structures and native GET /api/structures
    const structureCases = [
      ...["1.21.1", "1.21.4", "1.21.5"].map(version => ({ label: "nether-pins-" + version, seed: "0", version,
        dimension: "nether", minX: -800, maxX: 800, minZ: -800, maxZ: 800, structures: ["fortress", "bastion", "ruined_portal_n"] })),
      { label: "struct-2120-all-1.21.4", seed: "2120", version: "1.21.4", minX: -1500, maxX: 1500, minZ: -1500, maxZ: 1500 },
      { label: "struct-2120-all-1.21.1", seed: "2120", version: "1.21.1", minX: -1500, maxX: 1500, minZ: -1500, maxZ: 1500 },
      { label: "struct-34-mansion-1.21.4", seed: "34", version: "1.21.4", minX: 500, maxX: 700, minZ: 2900, maxZ: 3100, structures: ["mansion"] },
      { label: "struct-34-mansion-1.21.5", seed: "34", version: "1.21.5", minX: 500, maxX: 700, minZ: 2900, maxZ: 3100, structures: ["mansion"] },
      { label: "struct-34-mansion-26.4", seed: "34", version: "26.4", minX: 500, maxX: 700, minZ: 2900, maxZ: 3100, structures: ["mansion"] },
      { label: "struct-257-outpost-1.21.4", seed: "257", version: "1.21.4", minX: 4000, maxX: 4500, minZ: 4000, maxZ: 4500, structures: ["pillager_outpost"] },
      { label: "struct-neg64-outpost-1.21.4", seed: "-9007199254754573", version: "1.21.4", minX: 800, maxX: 900, minZ: -900, maxZ: -800, structures: ["pillager_outpost"] },
      { label: "struct-2120-village-igloo-1.21.4", seed: "2120", version: "1.21.4", minX: -2000, maxX: 2000, minZ: -2000, maxZ: 2000, structures: ["village", "igloo"] },
    ];
    for (const sc of structureCases) {
      const qs = new URLSearchParams({
        seed: sc.seed, dimension: sc.dimension ?? "overworld",
        version: sc.version,
        min_x: String(sc.minX),
        max_x: String(sc.maxX),
        min_z: String(sc.minZ),
        max_z: String(sc.maxZ),
      });
      if (sc.structures) qs.set("structures", sc.structures.join(","));
      const apiResp = await fetch(`${server.url}/api/structures?${qs}`);
      assert.equal(apiResp.status, 200, `${sc.label}: expected /api/structures 200`);
      const apiPayload = await apiResp.json();
      assert.equal(apiPayload.seed, sc.seed, `${sc.label}: exact seed string`);
      const wasmRes = engine.structures(sc);
      assert.equal(wasmRes.ok, true, `${sc.label}: expected WASM structures ok`);
      assert.equal(wasmRes.abiVersion, ABI_VERSION, sc.label);
      assert.deepEqual(wasmRes.structures, apiPayload.structures, `${sc.label}: WASM structures differ from native /api/structures`);
    }

    const badStructEmpty = engine.structures({ seed: "2120", version: "1.21.4", minX: -100, maxX: 100, minZ: -100, maxZ: 100, structures: [] });
    assert.equal(badStructEmpty.ok, false);
    assert.equal(badStructEmpty.errorName, "InvalidStructureMapRequest");
    const badStructSpan = engine.structures({ seed: "2120", version: "1.21.4", minX: 0, maxX: 16385, minZ: 0, maxZ: 100 });
    assert.equal(badStructSpan.ok, false);
    assert.equal(badStructSpan.errorName, "InvalidStructureMapRequest");
    const badStructApi = await fetch(`${server.url}/api/structures?seed=2120&min_x=0&max_x=16385&min_z=0&max_z=100`);
    assert.equal(badStructApi.status, 400);

    // Single-seed inspection parity between WASM wasm_inspect and native GET /api/inspect
    const inspectCases = [
      ...coverage,
      {
        label: "inspect-seed-2-boundary-pass",
        req: {
          mode: "general",
          version: "1.21.4",
          targetKind: "estimated_spawn",
          startSeed: "2",
          count: "1",
          conditions_v1: JSON.stringify([{ kind: "count", structure: "village", minimum: 1, radius: 453 }]),
        },
        qs: "mode=general&version=1.21.4&target=estimated_spawn&start_seed=2&count=1&conditions_v1=" +
          encodeURIComponent(JSON.stringify([{ kind: "count", structure: "village", minimum: 1, radius: 453 }])),
      },
      {
        label: "inspect-seed-2-boundary-miss",
        req: {
          mode: "general",
          version: "1.21.4",
          targetKind: "estimated_spawn",
          startSeed: "2",
          count: "1",
          conditions_v1: JSON.stringify([
            { kind: "count", structure: "village", minimum: 1, radius: 452 },
            { kind: "count", structure: "village", minimum: 3, radius: 1024 },
          ]),
        },
        qs: "mode=general&version=1.21.4&target=estimated_spawn&start_seed=2&count=1&conditions_v1=" +
          encodeURIComponent(JSON.stringify([
            { kind: "count", structure: "village", minimum: 1, radius: 452 },
            { kind: "count", structure: "village", minimum: 3, radius: 1024 },
          ])),
      },
      {
        label: "inspect-seed-2120-double-origin",
        req: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "2120",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
        },
        qs: "mode=double&version=1.21.4&start_seed=2120&count=1&spawn_radius=512&hut_radius=128",
      },
      {
        label: "inspect-neg64-general-origin",
        req: {
          mode: "general",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "-9007199254754573",
          count: "1",
          conditions_v1: JSON.stringify([{ kind: "count", structure: "village", minimum: 1, radius: 256 }]),
        },
        qs: "mode=general&version=1.21.4&start_seed=-9007199254754573&count=1&conditions_v1=" +
          encodeURIComponent(JSON.stringify([{ kind: "count", structure: "village", minimum: 1, radius: 256 }])),
      },
    ];
    for (const ic of inspectCases) {
      const apiResp = await fetch(`${server.url}/api/inspect?${ic.qs}`);
      assert.equal(apiResp.status, 200, `${ic.label}: expected /api/inspect 200`);
      const apiPayload = await apiResp.json();
      assert.equal(
        Number.isInteger(apiPayload.targetBiomeId) && apiPayload.targetBiomeId >= 0,
        true,
        `${ic.label}: expected non-negative integer targetBiomeId`,
      );
      if (ic.terrain) {
        assert.equal(apiPayload.conditions.length, ic.rows.length);
        assert.equal(apiPayload.matched, ic.expected);
        for (const [index, row] of apiPayload.conditions.entries()) {
          const input = ic.rows[index];
          assert.equal(row.kind, input.kind);
          if (input.radius) assert.equal(row.sampleCount, input.radius === 4 ? 5 : 208);
          const y = row.observedY ?? row.medianY;
          assert.equal(row.passed, row.kind === "flatness" ? row.spread <= input.max_spread
            : y >= input.min_y && y <= input.max_y);
        }
      }
      const wasmPayload = engine.inspect(ic.req);
      assert.deepEqual(wasmPayload, apiPayload, `${ic.label}: WASM inspect differs from native /api/inspect`);
      const slimeExpectedBySeed = {
        "0": { totalInSearch: 16, measuredRadius: 41.2063, afk: [85.7143, 1.1429], chunks: [[4, 2], [5, -3], [6, -1], [7, 1]] },
        "2120": { totalInSearch: 15, measuredRadius: 25.2982, afk: [32, -16], chunks: [[1, -3], [1, 0], [2, -3], [3, -2]] },
        "-9007199254754573": { totalInSearch: 19, measuredRadius: 43.5187, afk: [18.2857, -34.2857], chunks: [[-2, -2], [0, 0], [1, -2], [2, -2], [3, -4]] },
      };
      for (const cond of wasmPayload.conditions ?? []) {
        if (cond.kind === "slime_cluster") {
          const seedBig = BigInt(ic.req.startSeed);
          const expected = slimeExpectedBySeed[ic.req.startSeed];
          if (expected) {
            assert.equal(cond.totalInSearch, expected.totalInSearch, `${ic.label}: totalInSearch`);
            assert.ok(Math.abs(cond.measuredRadius - expected.measuredRadius) < 1e-3, `${ic.label}: measuredRadius ${cond.measuredRadius}`);
            assert.ok(Math.abs(cond.afk[0] - expected.afk[0]) < 1e-3 && Math.abs(cond.afk[1] - expected.afk[1]) < 1e-3, `${ic.label}: afk ${JSON.stringify(cond.afk)}`);
            assert.deepEqual(cond.chunks, expected.chunks, `${ic.label}: chunks`);
          }
          for (const [cx, cz] of cond.chunks ?? []) {
            assert.equal(isSlimeChunk(seedBig, cx, cz), true, `${ic.label}: chunk (${cx},${cz}) must be a slime chunk`);
          }
        }
      }
    }
    const badInspectApi = await fetch(`${server.url}/api/inspect?mode=general&start_seed=2&count=2`);
    assert.equal(badInspectApi.status, 400);

    // Fortress biome surround parity across both Java profiles (HTTP, WASM, inspect, and validation).
    const surroundCases = [];
    for (const version of ["1.21.1", "1.21.4"]) {
      surroundCases.push(
        {
          label: `surround-seed200-95-pass-${version}`,
          version,
          seed: "200",
          targetKind: "origin",
          rows: [{ kind: "count", dimension: "nether", structure: "fortress", minimum: 1, radius: 64, surround: { radius: 5, minimum_percent: 95, biomes: ["soul_sand_valley"] } }],
          expectedMatch: true,
          expectedHits: 77,
          expectedTotal: 81,
        },
        {
          label: `surround-seed200-96-fail-${version}`,
          version,
          seed: "200",
          targetKind: "origin",
          rows: [{ kind: "count", dimension: "nether", structure: "fortress", minimum: 1, radius: 64, surround: { radius: 5, minimum_percent: 96, biomes: ["soul_sand_valley"] } }],
          expectedMatch: false,
          expectedMissHits: 77,
          expectedTotal: 81,
        },
        {
          label: `surround-seed11-min2-fail-${version}`,
          version,
          seed: "11",
          targetKind: "origin",
          rows: [{ kind: "count", dimension: "nether", structure: "fortress", minimum: 2, radius: 512, biomes: ["soul_sand_valley"], surround: { radius: 128, minimum_percent: 95, biomes: ["soul_sand_valley", "warped_forest"] } }],
          expectedMatch: false,
          expectedHits: 51433,
          expectedMissHits: 18849,
          expectedTotal: 51433,
        },
        {
          label: `surround-seed0-negfrac-pass-${version}`,
          version,
          seed: "0",
          targetKind: "overworld",
          targetX: -1,
          targetZ: -1,
          rows: [{ kind: "count", dimension: "nether", structure: "fortress", minimum: 1, radius: 252, surround: { radius: 128, minimum_percent: 95, biomes: ["nether_wastes"] } }],
          expectedMatch: true,
          expectedHits: 48874,
          expectedTotal: 51433,
        },
        {
          label: `surround-seed664-boundary-100-fail-${version}`,
          version,
          seed: "664",
          targetKind: "overworld",
          targetX: 1856,
          targetZ: -3088,
          rows: [{ kind: "count", dimension: "nether", structure: "fortress", minimum: 1, radius: 10, surround: { radius: 5, minimum_percent: 100, biomes: ["soul_sand_valley"] } }],
          expectedMatch: false,
          expectedMissHits: 80,
          expectedTotal: 81,
        },
      );
    }
    for (const sc of surroundCases) {
      const json = JSON.stringify(sc.rows);
      const req = {
        mode: "general",
        version: sc.version,
        targetKind: sc.targetKind,
        startSeed: sc.seed,
        count: "1",
        conditions_v1: json,
      };
      const qs = new URLSearchParams({
        mode: "general",
        version: sc.version,
        start_seed: sc.seed,
        count: "1",
        conditions_v1: json,
      });
      if (sc.targetKind === "overworld") {
        req.targetX = sc.targetX;
        req.targetZ = sc.targetZ;
        qs.set("target_x", String(sc.targetX));
        qs.set("target_z", String(sc.targetZ));
        qs.set("target_dim", "overworld");
      }
      const apiSearch = await (await fetch(`${server.url}/api/search?${qs}`)).json();
      const wasmSearch = engine.scan(req);
      assert.equal(wasmSearch.ok, true, sc.label);
      assert.equal(wasmSearch.results.length, sc.expectedMatch ? 1 : 0, `${sc.label}: WASM match count`);
      assert.equal(apiSearch.results.length, sc.expectedMatch ? 1 : 0, `${sc.label}: HTTP match count`);

      const apiInspect = await (await fetch(`${server.url}/api/inspect?${qs}`)).json();
      const wasmInspect = engine.inspect(req);
      assert.deepEqual(wasmInspect, apiInspect, `${sc.label}: WASM inspect differs from native /api/inspect`);
      const cond = wasmInspect.conditions[0];
      assert.equal(cond.passed, sc.expectedMatch, sc.label);
      if (sc.expectedHits !== undefined) {
        assert.equal(cond.nearestQualifying.coverage.hits, sc.expectedHits, sc.label);
        assert.equal(cond.nearestQualifying.coverage.total, sc.expectedTotal, sc.label);
      }
      if (sc.expectedMissHits !== undefined) {
        assert.equal(cond.nearestCoverageMiss.coverage.hits, sc.expectedMissHits, sc.label);
        assert.equal(cond.nearestCoverageMiss.coverage.total, sc.expectedTotal, sc.label);
      } else {
        assert.equal(cond.nearestCoverageMiss, undefined, `${sc.label}: expected no nearestCoverageMiss`);
      }
    }

    // Invalid surround & budget excess validation parity across JS codec and native HTTP.
    const invalidSurroundRows = [
      [{ kind: "count", dimension: "nether", structure: "fortress", minimum: 1, radius: 512, surround: null }],
      [{ kind: "count", dimension: "nether", structure: "fortress", minimum: 1, radius: 512, surround: [128, 95, ["nether_wastes"]] }],
      [{ kind: "count", dimension: "nether", structure: "fortress", minimum: 1, radius: 512, surround: { radius: 129, minimum_percent: 95, biomes: ["soul_sand_valley"] } }],
      [{ kind: "count", dimension: "nether", structure: "fortress", minimum: 1, radius: 512, surround: { radius: 128, minimum_percent: 101, biomes: ["soul_sand_valley"] } }],
      [{ kind: "count", dimension: "nether", structure: "bastion", minimum: 1, radius: 512, surround: { radius: 128, minimum_percent: 95, biomes: ["soul_sand_valley"] } }],
      [{ kind: "count", dimension: "nether", structure: "fortress", minimum: 1, radius: 4096, surround: { radius: 128, minimum_percent: 95, biomes: ["soul_sand_valley"] } }],
    ];
    for (const rows of invalidSurroundRows) {
      const json = JSON.stringify(rows);
      assert.throws(() => engine.scan({ mode: "general", version: "1.21.4", targetKind: "origin", startSeed: "0", count: "1", conditions_v1: json }), RangeError);
      const apiResp = await fetch(`${server.url}/api/search?mode=general&version=1.21.4&start_seed=0&count=1&conditions_v1=${encodeURIComponent(json)}`);
      assert.equal(apiResp.status, 400, `expected 400 for invalid surround ${json}`);
    }

    console.log(
      `PASS: ${cases.length} API parity cases, ${cliChecks.length + coverage.length} CLI parity cases, ${biomeCases.length} biome-grid parity cases, ${structureCases.length} structure-pin parity cases, ${inspectCases.length} inspect parity cases, ${surroundCases.length} fortress-surround parity cases, and ${invalidCases.length + invalidRows.length + invalidMaps.length + invalidSurroundRows.length + 6} validation error cases matched native output.`,
    );
  } finally {
    await server.stop();
  }
}

await main();
