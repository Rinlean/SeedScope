import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ABI_VERSION } from "../web/wasm-abi.mjs";

const wasmPath = resolve(
  process.argv[2] ?? "target/wasm32-wasip1/release/mc_seed_finder.wasm",
);
const chrome =
  process.argv[3] ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";

const harnessHtml = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>SeedScope Worker Verification Harness</title>
<script type="module">
  const WORKER_URL = new URL("./search-worker.mjs", import.meta.url);
  const WASM_URL = new URL("./mc_seed_finder.wasm", import.meta.url);

  function createWorker() {
    return new Worker(WORKER_URL, { type: "module" });
  }

  function sendAndWait(worker, message, expectedTypes) {
    return new Promise((resolve, reject) => {
      const onMessage = ({ data }) => {
        if (expectedTypes.includes(data.type)) {
          cleanup();
          resolve(data);
        }
      };
      const onError = (event) => {
        cleanup();
        reject(new Error(event.message || "Worker error"));
      };
      function cleanup() {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
      }
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
      worker.postMessage(message);
    });
  }

  function runWorkerScan(worker, { jobId, taskId, params, chunkSize, cancelAfterFirstProgress = false }) {
    return new Promise((resolve, reject) => {
      const progressEvents = [];
      const matches = [];
      let cancelSent = false;
      const onMessage = ({ data }) => {
        if (data.jobId !== jobId) return;
        if (data.type === "progress") {
          progressEvents.push({
            chunkStart: data.chunkStart,
            chunkCount: data.chunkCount,
            scanned: data.scanned,
            total: data.total,
            nextSeed: data.nextSeed,
            matchCount: data.matches.length,
            hasExplicitTarget: data.hasExplicitTarget,
            memoryBytes: data.memoryBytes,
          });
          matches.push(...data.matches);
          if (cancelAfterFirstProgress && !cancelSent) {
            cancelSent = true;
            worker.postMessage({ type: "cancel", jobId });
          }
          return;
        }
        if (data.type === "done" || data.type === "cancelled" || data.type === "error") {
          cleanup();
          resolve({ terminal: data, progressEvents, matches });
        }
      };
      const onError = (event) => {
        cleanup();
        reject(new Error(event.message || "Worker error"));
      };
      function cleanup() {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
      }
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
      worker.postMessage({ type: "scan", jobId, taskId, params, chunkSize });
    });
  }

  window.runWorkerSuite = async () => {
    const out = {
      windowCrossOriginIsolated: self.crossOriginIsolated,
      hasSharedArrayBuffer: typeof SharedArrayBuffer !== "undefined",
    };

    // 1. Single independent worker initialized via relative URL (streaming compile, no COOP/COEP)
    const worker1 = createWorker();
    try {
      out.readyByUrl = await sendAndWait(worker1, { type: "init", requestId: "init-url" }, ["ready", "error"]);

      const mapParams = { dimension: "nether", y: 32, seed: "0", version: "1.21.4" };
      const grid = await sendAndWait(worker1, { type: "biomes", requestId: "nether-grid",
        params: { ...mapParams, scale: 1, x: 248, z: 40, width: 1, height: 1 } }, ["biomes", "error"]);
      out.netherBiome = grid.biomes[0];
      const pins = await sendAndWait(worker1, { type: "structures", requestId: "nether-pins",
        params: { ...mapParams, minX: 248, maxX: 248, minZ: 40, maxZ: 40 } }, ["structures", "error"]);
      out.netherPins = pins.structures;

      // Incremental progress + confirmed matches across 4 bounded chunks of 0..10000
      out.chunkedOrigin = await runWorkerScan(worker1, {
        jobId: "origin-chunked",
        taskId: "t1",
        chunkSize: 2500,
        params: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "10000",
          targetRadius: 512,
          hutRadius: 128,
        },
      });

      out.general = await runWorkerScan(worker1, {
        jobId: "general",
        params: {
          mode: "general", version: "1.21.4", targetKind: "nether",
          targetX: 500, targetZ: 490, targetBiome: "swamp", startSeed: "257", count: "1",
        },
      });

      const composed = {
        mode: "general", version: "1.21.4", targetKind: "estimated_spawn",
        startSeed: "-9007199254754573", count: "8",
        conditions_v1: JSON.stringify([
          { kind: "nearby", radius: 32, rule: "none", biomes: ["mushroom_fields"] },
          { kind: "nearby", radius: 128, y: 80, step: 4, shape: "square", rule: "none", biomes: ["badlands"] },
        ]),
      };
      out.composed = await runWorkerScan(worker1, { jobId: "composed", params: composed, chunkSize: 2 });
      out.replay = await runWorkerScan(worker1, { jobId: "replay", params: composed, chunkSize: 8 });
      out.terrain = [];
      out.areas = [];
      for (const version of ["1.21.1", "1.21.4"]) {
        for (const [targetX, targetZ, height, median, spread] of [
          [-12800, -11136, 64, 63, 17], [-12800, -9088, 66, 66, 4], [-12544, -7040, 196, 194, 14],
        ]) {
          const rows = [
            { kind: "height", min_y: height, max_y: height + 1 },
            { kind: "elevation", radius: 32, min_y: median, max_y: median + 1 },
            { kind: "flatness", radius: 32, max_spread: spread },
          ];
          for (const index of [-1, 0, 1, 2]) {
            const conditions = structuredClone(rows);
            if (index >= 0) conditions[index][index === 2 ? "max_spread" : "max_y"]--;
            out.terrain.push(await runWorkerScan(worker1, {
              jobId: "terrain-" + out.terrain.length, chunkSize: 1,
              params: { ...composed, version, startSeed: "0", count: "1", targetKind: "overworld",
                targetX, targetZ, conditions_v1: JSON.stringify(conditions) },
            }));
          }
        }
        for (const startSeed of ["945", "1"]) {
          out.areas.push(await runWorkerScan(worker1, {
            jobId: "areas-" + version + "-" + startSeed, chunkSize: 1,
            params: { ...composed, version, startSeed, count: "1", targetKind: "nether",
              targetX: -0.1875, targetZ: -0.0625, conditions_v1: JSON.stringify([
                { kind: "patch", scope: "nearby", radius: 127, minimum: 5, biomes: ["snowy_plains"] },
                { kind: "island", minimum: 29, maximum: 30 },
              ]) },
          }));
        }
      }
      out.netherTerrain = await runWorkerScan(worker1, {
        jobId: "nether-terrain", chunkSize: 1,
        params: { ...composed, conditions_v1: JSON.stringify([
          { kind: "height", dimension: "nether", min_y: -64, max_y: 320 },
        ]) },
      });
      // Exact negative 64-bit seed
      out.negativeSeed = await runWorkerScan(worker1, {
        jobId: "neg-64",
        params: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "-9007199254754573",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
        },
      });

      // Seeds above 2^53 (must keep exact odd/even 64-bit decimal strings)
      out.above2p53 = await runWorkerScan(worker1, {
        jobId: "above-2p53",
        chunkSize: 5000,
        params: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "9007199254740992",
          count: "20000",
          targetRadius: 512,
          hutRadius: 128,
        },
      });

      // i64::MAX inclusive upper endpoint (must finish with nextSeed === null without overflow)
      out.i64Max = await runWorkerScan(worker1, {
        jobId: "i64-max",
        chunkSize: 2,
        params: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "9223372036854775805",
          count: "3",
          targetRadius: 512,
          hutRadius: 128,
        },
      });

      // Quad-hut + estimated spawn + all 3 biome filters (Cubiomes generator in worker)
      out.quadSpawnBiomes = await runWorkerScan(worker1, {
        jobId: "quad-spawn-biomes",
        params: {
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
      });

      // Nether + nearby biome boundary (radius 84 rejected vs radius 85 matched)
      out.netherRadius84 = await runWorkerScan(worker1, {
        jobId: "nether-84",
        params: {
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
      });
      out.netherRadius85 = await runWorkerScan(worker1, {
        jobId: "nether-85",
        params: {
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
      });

      // Village count boundary (radius 479 rejected vs radius 480 matched)
      out.village479 = await runWorkerScan(worker1, {
        jobId: "village-479",
        params: {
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
      });
      out.village480 = await runWorkerScan(worker1, {
        jobId: "village-480",
        params: {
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
      });

      // Generalized structure count boundaries (igloo 1913 vs 1914; pillager_outpost 1432 vs 1433)
      out.igloo1913 = await runWorkerScan(worker1, {
        jobId: "igloo-1913",
        params: {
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
      });
      out.igloo1914 = await runWorkerScan(worker1, {
        jobId: "igloo-1914",
        params: {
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
      });
      out.outpost1432 = await runWorkerScan(worker1, {
        jobId: "outpost-1432",
        params: {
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
      });
      out.outpost1433 = await runWorkerScan(worker1, {
        jobId: "outpost-1433",
        params: {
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
      });

      // Structure cluster boundaries on seed 2120 (village cluster r=272 vs r=273 inside 1601)
      out.clusterVillage272 = await runWorkerScan(worker1, {
        jobId: "cluster-village-272",
        params: {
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
      });
      out.clusterVillage273 = await runWorkerScan(worker1, {
        jobId: "cluster-village-273",
        params: {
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
      });

      // Validation errors (validate message + scan overflow + unsafe JS Number)
      out.validateBadBiome = await sendAndWait(
        worker1,
        {
          type: "validate",
          requestId: "val-1",
          params: {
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
        ["validated", "error"],
      );
      out.scanOverflow = await runWorkerScan(worker1, {
        jobId: "scan-overflow",
        params: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "9223372036854775807",
          count: "2",
          targetRadius: 512,
          hutRadius: 128,
        },
      });
      out.scanUnsafeNumber = await runWorkerScan(worker1, {
        jobId: "scan-unsafe-number",
        params: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: 9007199254740992,
          count: 1,
          targetRadius: 512,
          hutRadius: 128,
        },
      });

      // Cooperative cancel between chunks without SharedArrayBuffer, then reuse same worker
      out.cancelledArea = await runWorkerScan(worker1, {
        jobId: "cancel-area", chunkSize: 2, cancelAfterFirstProgress: true,
        params: { ...composed, startSeed: "0", count: "1000", targetKind: "origin",
          conditions_v1: JSON.stringify([
            { kind: "patch", scope: "target", minimum: 1, biomes: ["forest", "plains"] },
            { kind: "island", minimum: 1, maximum: 255 },
          ]) },
      });
      out.cancelledScan = await runWorkerScan(worker1, {
        jobId: "cancel-me",
        chunkSize: 1000,
        cancelAfterFirstProgress: true,
        params: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "0",
          count: "500000",
          targetRadius: 512,
          hutRadius: 128,
        },
      });
      out.afterCancel = await runWorkerScan(worker1, {
        jobId: "after-cancel",
        params: {
          mode: "double",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "2120",
          count: "1",
          targetRadius: 512,
          hutRadius: 128,
        },
      });

      // Superseding an active multi-chunk scan with a new scan on the same worker
      // must cleanly cancel the first scan and complete the second.
      out.superseded = await new Promise((resolve, reject) => {
        let firstDone = null;
        let secondDone = null;
        let startedSecond = false;
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error(\`Timed out waiting for superseded scans (first=\${firstDone?.type}, second=\${secondDone?.type})\`));
        }, 5_000);
        const onMessage = ({ data }) => {
          if (data.jobId === "supersede-a") {
            if (data.type === "progress" && !startedSecond) {
              startedSecond = true;
              worker1.postMessage({
                type: "scan",
                jobId: "supersede-b",
                chunkSize: 1000,
                params: {
                  mode: "double",
                  version: "1.21.4",
                  targetKind: "origin",
                  startSeed: "2100",
                  count: "3000",
                  targetRadius: 512,
                  hutRadius: 128,
                },
              });
            } else if (data.type === "cancelled" || data.type === "done" || data.type === "error") {
              firstDone = data;
            }
          } else if (data.jobId === "supersede-b") {
            if (data.type === "done" || data.type === "cancelled" || data.type === "error") {
              secondDone = data;
            }
          }
          if (firstDone && secondDone) {
            cleanup();
            resolve({ firstDone, secondDone });
          }
        };
        const onError = (event) => {
          cleanup();
          reject(new Error(event.message || "Worker error"));
        };
        function cleanup() {
          clearTimeout(timer);
          worker1.removeEventListener("message", onMessage);
          worker1.removeEventListener("error", onError);
        }
        worker1.addEventListener("message", onMessage);
        worker1.addEventListener("error", onError);
        worker1.postMessage({
          type: "scan",
          jobId: "supersede-a",
          chunkSize: 1000,
          params: {
            mode: "double",
            version: "1.21.4",
            targetKind: "origin",
            startSeed: "0",
            count: "500000",
            targetRadius: 512,
            hutRadius: 128,
          },
        });
      });
    } finally {
      worker1.terminate();
    }

    // 2. Four independent workers sharing a compiled WebAssembly.Module (separate linear memories)
    const compiledModule = await WebAssembly.compileStreaming(fetch(WASM_URL));
    const pool = Array.from({ length: 4 }, () => createWorker());
    try {
      out.poolReady = await Promise.all(
        pool.map((worker, index) =>
          sendAndWait(
            worker,
            { type: "init", requestId: "pool-" + index, wasmModule: compiledModule },
            ["ready", "error"],
          ),
        ),
      );
      const ranges = [
        ["0", "2500"],
        ["2500", "2500"],
        ["5000", "2500"],
        ["7500", "2500"],
      ];
      out.poolScans = await Promise.all(
        pool.map((worker, index) =>
          runWorkerScan(worker, {
            jobId: "pool-origin",
            taskId: "slice-" + index,
            chunkSize: 1250,
            params: {
              mode: "double",
              version: "1.21.4",
              targetKind: "origin",
              startSeed: ranges[index][0],
              count: ranges[index][1],
              targetRadius: 512,
              hutRadius: 128,
            },
          }),
        ),
      );
      const slimeRanges = [
        ["2118", "2"],
        ["2120", "1"],
        ["2121", "1"],
        ["2122", "2"],
      ];
      out.poolSlimeScans = await Promise.all(
        pool.map((worker, index) =>
          runWorkerScan(worker, {
            jobId: "pool-slime",
            taskId: "slime-slice-" + index,
            chunkSize: 1,
            params: {
              mode: "general",
              version: "1.21.4",
              targetKind: "origin",
              startSeed: slimeRanges[index][0],
              count: slimeRanges[index][1],
              conditions_v1: JSON.stringify([
                { kind: "slime_cluster", minimum: 4, radius: 128, cluster_radius: 26 },
              ]),
            },
          }),
        ),
      );
      out.poolSlimeMiss = await runWorkerScan(pool[0], {
        jobId: "pool-slime-miss",
        taskId: "slime-miss",
        chunkSize: 1,
        params: {
          mode: "general",
          version: "1.21.4",
          targetKind: "origin",
          startSeed: "2120",
          count: "1",
          conditions_v1: JSON.stringify([
            { kind: "slime_cluster", minimum: 4, radius: 128, cluster_radius: 25 },
          ]),
        },
      });
    } finally {
      for (const worker of pool) worker.terminate();
    }

    return out;
  };
</script>
</html>`;

const routes = new Map([
  ["/", { body: Buffer.from(harnessHtml, "utf8"), mime: "text/html; charset=utf-8" }],
  ["/coordinate-plot.mjs", { file: resolve("web/coordinate-plot.mjs"), mime: "text/javascript; charset=utf-8" }],
  ["/wasm-abi.mjs", { file: resolve("web/wasm-abi.mjs"), mime: "text/javascript; charset=utf-8" }],
  ["/search-worker.mjs", { file: resolve("web/search-worker.mjs"), mime: "text/javascript; charset=utf-8" }],
  ["/mc_seed_finder.wasm", { file: wasmPath, mime: "application/wasm" }],
]);

// Intentionally serve WITHOUT Cross-Origin-Opener-Policy or Cross-Origin-Embedder-Policy.
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const entry = routes.get(url.pathname);
  if (!entry) {
    res.writeHead(404).end("Not Found");
    return;
  }
  try {
    const body = entry.body ?? (await readFile(entry.file));
    res.writeHead(200, { "Content-Type": entry.mime }).end(body);
  } catch (err) {
    res.writeHead(err.code === "ENOENT" ? 404 : 500).end(err.message);
  }
});

await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const site = `http://127.0.0.1:${server.address().port}/`;

const tempDirectory = await realpath(tmpdir());
const profile = await mkdtemp(join(tempDirectory, "seedscope-worker-"));
const browser = spawn(
  chrome,
  [
    "--headless=new",
    "--no-first-run",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ],
  { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] },
);
const closed = new Promise((resolveClose) => browser.once("close", resolveClose));

let socket;
try {
  const endpoint = await new Promise((resolveEndpoint, rejectEndpoint) => {
    let output = "";
    const timer = setTimeout(
      () => rejectEndpoint(new Error(`Timed out starting Chrome\n${output}`)),
      10_000,
    );
    const done = (error, url) => {
      clearTimeout(timer);
      if (error) rejectEndpoint(error);
      else resolveEndpoint(url);
    };
    browser.once("error", done);
    browser.once("exit", (code) => done(new Error(`Chrome exited (${code})\n${output}`)));
    browser.stderr.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (match) done(null, `http://127.0.0.1:${match[1]}`);
    });
  });

  const targets = await (
    await fetch(`${endpoint}/json/list`, { signal: AbortSignal.timeout(10_000) })
  ).json();
  const target = targets.find((entry) => entry.type === "page");
  assert.ok(target, "Chrome did not open a page");

  socket = new WebSocket(target.webSocketDebuggerUrl);
  await once(socket, "open", { signal: AbortSignal.timeout(10_000) });

  function receive(predicate) {
    return new Promise((resolveMsg, rejectMsg) => {
      const timer = setTimeout(() => {
        socket.removeEventListener("message", onMessage);
        rejectMsg(new Error("Timed out waiting for Chrome DevTools"));
      }, 60_000);
      function onMessage(event) {
        const message = JSON.parse(event.data);
        if (!predicate(message)) return;
        clearTimeout(timer);
        socket.removeEventListener("message", onMessage);
        resolveMsg(message);
      }
      socket.addEventListener("message", onMessage);
    });
  }

  let requestId = 0;
  async function command(method, params = {}) {
    const id = ++requestId;
    const response = receive((message) => message.id === id);
    socket.send(JSON.stringify({ id, method, params }));
    const { result, error } = await response;
    if (error) throw new Error(`${method}: ${error.message}`);
    return result;
  }

  await command("Page.enable");
  await command("Page.setLifecycleEventsEnabled", { enabled: true });
  await command("Network.enable");
  await command("Network.setCacheDisabled", { cacheDisabled: true });

  const responses = [];
  const loaded = new Set();
  socket.addEventListener("message", (event) => {
    const { method, params } = JSON.parse(event.data);
    if (method === "Network.responseReceived") responses.push(params);
    if (method === "Page.lifecycleEvent" && params.name === "load") loaded.add(params.loaderId);
  });

  const navigation = await command("Page.navigate", { url: site });
  assert.equal(navigation.errorText, undefined, "Chrome failed to navigate");
  if (!loaded.has(navigation.loaderId)) {
    await receive(
      ({ method, params }) =>
        method === "Page.lifecycleEvent" &&
        params.name === "load" &&
        params.loaderId === navigation.loaderId,
    );
  }

  const docResponse = responses.find(
    ({ type, loaderId }) => type === "Document" && loaderId === navigation.loaderId,
  )?.response;
  assert.ok(docResponse, "Chrome did not record document response");
  const docHeaders = new Headers(docResponse.headers);
  assert.equal(docHeaders.get("cross-origin-opener-policy"), null, "COOP must not be set");
  assert.equal(docHeaders.get("cross-origin-embedder-policy"), null, "COEP must not be set");

  const { result, exceptionDetails } = await command("Runtime.evaluate", {
    expression: "window.runWorkerSuite()",
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails) {
    throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  }
  const suite = result.value;

  // Verify non-isolated execution context (crossOriginIsolated === false everywhere)
  assert.equal(suite.windowCrossOriginIsolated, false, "window must not be crossOriginIsolated");
  assert.equal(suite.readyByUrl.type, "ready", `worker init failed: ${JSON.stringify(suite.readyByUrl)}`);
  assert.equal(suite.readyByUrl.abiVersion, ABI_VERSION);
  assert.equal(suite.netherBiome, 8);
  assert.deepEqual(suite.netherPins, [{ kind: "fortress", x: 248, z: 40 }]);
  assert.equal(suite.readyByUrl.crossOriginIsolated, false, "worker must not be crossOriginIsolated");
  assert.ok(suite.readyByUrl.memoryBytes > 0, "worker must report positive WASM linear memory");

  // Verify incremental progress and confirmed matches on 0..10000
  assert.equal(suite.general.terminal.type, "done");
  assert.deepEqual(suite.general.matches, [{ seed: "257", targetX: 4000, targetZ: 3920 }]);
  assert.equal(suite.terrain.length, 24);
  for (const [index, result] of suite.terrain.entries()) {
    assert.equal(result.terminal.type, "done");
    assert.equal(result.matches.length, index % 4 === 0 ? 1 : 0);
  }
  assert.equal(suite.netherTerrain.terminal.type, "error");
  assert.equal(suite.netherTerrain.terminal.errorName, "RangeError");
  for (const result of suite.areas) assert.equal(result.terminal.type, "done");
  const island = [{ seed: "945", targetX: -1.5, targetZ: -0.5 }];
  assert.deepEqual(suite.areas.map(result => result.matches), [island, [], island, []]);
  assert.equal(suite.composed.terminal.type, "done");
  assert.equal(suite.composed.progressEvents.length, 4);
  assert.ok(suite.composed.matches.length > 0);
  assert.deepEqual(suite.composed.matches, suite.replay.matches);
  const origin = suite.chunkedOrigin;
  assert.equal(origin.terminal.type, "done");
  assert.equal(origin.terminal.scanned, "10000");
  assert.equal(origin.terminal.total, "10000");
  assert.equal(origin.terminal.nextSeed, null);
  assert.equal(origin.terminal.matchCount, 12);
  assert.equal(origin.progressEvents.length, 4, "expected 4 incremental progress messages");
  assert.deepEqual(
    origin.progressEvents.map((p) => [p.chunkStart, p.chunkCount, p.scanned, p.nextSeed]),
    [
      ["0", "2500", "2500", "2500"],
      ["2500", "2500", "5000", "5000"],
      ["5000", "2500", "7500", "7500"],
      ["7500", "2500", "10000", null],
    ],
  );
  assert.equal(origin.matches.length, 12);
  assert.deepEqual(origin.matches[0], {
    seed: "2120",
    targetX: 0,
    targetZ: 0,
    afkX: -96,
    afkZ: -360,
    huts: [[-200, -392], [8, -328]],
  });

  // Verify exact signed 64-bit seeds (negative, > 2^53 odd seeds, i64::MAX endpoint)
  assert.equal(suite.negativeSeed.terminal.type, "done");
  assert.equal(suite.negativeSeed.matches.length, 1);
  assert.equal(suite.negativeSeed.matches[0].seed, "-9007199254754573");
  assert.deepEqual(suite.negativeSeed.matches[0].huts, [[-136, -456], [88, -424]]);

  assert.equal(suite.above2p53.terminal.type, "done");
  assert.equal(suite.above2p53.progressEvents.length, 4);
  assert.ok(suite.above2p53.matches.length > 0, "expected matches above 2^53");
  assert.ok(
    suite.above2p53.matches.some((m) => (BigInt(m.seed) & 1n) === 1n),
    "expected at least one odd seed > 2^53 preserved without IEEE-754 rounding",
  );

  assert.equal(suite.i64Max.terminal.type, "done");
  assert.equal(suite.i64Max.terminal.scanned, "3");
  assert.equal(suite.i64Max.terminal.nextSeed, null);
  assert.deepEqual(
    suite.i64Max.progressEvents.map((p) => [p.chunkStart, p.chunkCount, p.nextSeed]),
    [
      ["9223372036854775805", "2", "9223372036854775807"],
      ["9223372036854775807", "1", null],
    ],
  );

  // Verify Cubiomes biome filters + quad + estimated spawn + Nether inside worker
  assert.equal(suite.quadSpawnBiomes.terminal.type, "done");
  assert.equal(suite.quadSpawnBiomes.matches.length, 1);
  assert.equal(suite.quadSpawnBiomes.matches[0].seed, "54382");
  assert.equal(suite.quadSpawnBiomes.matches[0].targetX, 120);
  assert.equal(suite.quadSpawnBiomes.matches[0].targetZ, 8);
  assert.equal(suite.quadSpawnBiomes.matches[0].huts.length, 4);
  assert.equal(suite.quadSpawnBiomes.progressEvents[0].hasExplicitTarget, true);

  assert.equal(suite.netherRadius84.terminal.type, "done");
  assert.equal(suite.netherRadius84.matches.length, 0);
  assert.equal(suite.netherRadius85.terminal.type, "done");
  assert.equal(suite.netherRadius85.matches.length, 1);
  assert.equal(suite.netherRadius85.matches[0].targetX, 4000);
  assert.equal(suite.netherRadius85.matches[0].targetZ, 3920);

  assert.equal(suite.village479.terminal.type, "done");
  assert.equal(suite.village479.matches.length, 0);
  assert.equal(suite.village480.terminal.type, "done");
  assert.equal(suite.village480.matches.length, 1);
  assert.equal(suite.village480.matches[0].seed, "2120");

  assert.equal(suite.igloo1913.terminal.type, "done");
  assert.equal(suite.igloo1913.matches.length, 0);
  assert.equal(suite.igloo1914.terminal.type, "done");
  assert.equal(suite.igloo1914.matches.length, 1);
  assert.equal(suite.igloo1914.matches[0].seed, "2120");

  assert.equal(suite.outpost1432.terminal.type, "done");
  assert.equal(suite.outpost1432.matches.length, 0);
  assert.equal(suite.outpost1433.terminal.type, "done");
  assert.equal(suite.outpost1433.matches.length, 1);
  assert.equal(suite.outpost1433.matches[0].seed, "2120");

  assert.equal(suite.clusterVillage272.terminal.type, "done");
  assert.equal(suite.clusterVillage272.matches.length, 0);
  assert.equal(suite.clusterVillage273.terminal.type, "done");
  assert.equal(suite.clusterVillage273.matches.length, 1);
  assert.equal(suite.clusterVillage273.matches[0].seed, "2120");

  // Verify validation & error reporting keep worker alive
  assert.equal(suite.validateBadBiome.type, "validated");
  assert.equal(suite.validateBadBiome.ok, false);
  assert.equal(suite.validateBadBiome.errorName, "InvalidTargetBiome");

  assert.equal(suite.scanOverflow.terminal.type, "error");
  assert.equal(suite.scanOverflow.terminal.errorName, "InvalidSeedInterval");

  assert.equal(suite.scanUnsafeNumber.terminal.type, "error");
  assert.equal(suite.scanUnsafeNumber.terminal.errorName, "RangeError");

  // Verify cooperative cancellation between chunks without SharedArrayBuffer
  const cancelledArea = suite.cancelledArea.terminal;
  assert.equal(cancelledArea.type, "cancelled");
  assert.ok(BigInt(cancelledArea.scanned) >= 2n && BigInt(cancelledArea.scanned) < 1000n);
  assert.equal(cancelledArea.nextSeed, cancelledArea.scanned);
  assert.equal(suite.cancelledScan.terminal.type, "cancelled");
  assert.ok(
    BigInt(suite.cancelledScan.terminal.scanned) < 500000n,
    `expected early cancel, scanned ${suite.cancelledScan.terminal.scanned}`,
  );
  assert.equal(
    suite.cancelledScan.terminal.nextSeed,
    suite.cancelledScan.terminal.scanned,
  );
  assert.equal(suite.afterCancel.terminal.type, "done");
  assert.equal(suite.afterCancel.matches.length, 1);
  assert.equal(suite.afterCancel.matches[0].seed, "2120");

  assert.equal(suite.superseded.firstDone.type, "cancelled");
  assert.equal(suite.superseded.secondDone.type, "done");
  assert.ok(suite.superseded.secondDone.matchCount >= 1);

  // Verify WASM MIME delivery and zero backend /api/* network calls
  const wasmResponse = responses.find(
    ({ response }) => response.url === new URL("./mc_seed_finder.wasm", site).href,
  )?.response;
  assert.ok(wasmResponse, "Chrome did not record mc_seed_finder.wasm response");
  assert.equal(wasmResponse.status, 200);
  assert.match(
    new Headers(wasmResponse.headers).get("content-type") ?? "",
    /^application\/wasm(?:\s*;|$)/i,
  );
  assert.equal(
    responses.some(({ response }) => new URL(response.url).pathname.startsWith("/api/")),
    false,
    "worker execution must not call /api/* routes",
  );

  // Verify 4 independent workers in parallel without COOP/COEP
  assert.equal(suite.poolReady.length, 4);
  for (const ready of suite.poolReady) {
    assert.equal(ready.type, "ready");
    assert.equal(ready.crossOriginIsolated, false);
    assert.ok(ready.memoryBytes > 0);
  }
  const mergedPoolMatches = suite.poolScans.flatMap((slice) => {
    assert.equal(slice.terminal.type, "done");
    assert.equal(slice.progressEvents.length, 2);
    return slice.matches;
  });
  assert.deepEqual(
    mergedPoolMatches,
    origin.matches,
    "4 independent workers must match single-worker ordered results exactly",
  );
  const mergedSlimeMatches = suite.poolSlimeScans.flatMap((slice) => {
    assert.equal(slice.terminal.type, "done");
    return slice.matches;
  });
  assert.ok(
    mergedSlimeMatches.some((m) => m.seed === "2120" && m.targetX === 0 && m.targetZ === 0),
    `expected seed 2120 to match slime_cluster in worker pool, got ${JSON.stringify(mergedSlimeMatches)}`,
  );
  assert.equal(suite.poolSlimeMiss.terminal.type, "done");
  assert.equal(suite.poolSlimeMiss.matches.length, 0, "seed 2120 must miss at cluster_radius=25");

  const totalPoolMemoryMiB = (
    suite.poolReady.reduce((sum, r) => sum + r.memoryBytes, 0) / 1048576
  ).toFixed(2);
  console.log(
    `PASS: headless Chrome (crossOriginIsolated=false) verified independent Web Workers (single URL-init + 4-worker parallel pool, ${totalPoolMemoryMiB} MiB total WASM memory), incremental chunk progress, exact i64 seeds, Cubiomes biome filters, validation errors, and cooperative cancellation.`,
  );
} finally {
  socket?.close();
  server.close();
  browser.kill();
  const shutdown = new AbortController();
  try {
    await Promise.race([
      closed,
      delay(10_000, undefined, { signal: shutdown.signal }).then(() => {
        throw new Error(`Chrome did not close within 10s; profile remains at ${profile}`);
      }),
    ]);
  } finally {
    shutdown.abort();
  }
  const resolvedProfile = await realpath(profile);
  assert.equal(dirname(resolvedProfile), tempDirectory);
  assert.equal(resolvedProfile, profile);
  await rm(resolvedProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
