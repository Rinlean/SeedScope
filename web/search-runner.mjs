// Search runners used by app.js. A runner exposes the same job lifecycle whether seeds are scanned by
// the local loopback HTTP API or by independent browser WASM Web Workers:
//   runner.start(job)  validates the recipe; rejects with error.status 400 when it is invalid
//   runner.batch(job)  scans the next batch at job.scanned and resolves with
//                      { results, scanned, requested, elapsedSeconds, nextSeed }
// A job is { id, config, scanned }, where config comes from readConfig() in app.js.

const FIXED_BATCH = 50_000n;
const SPAWN_BATCH = 5_000n;
const NEARBY_BIOME_BATCH = 100n;
const REJECTED_MESSAGE = "Invalid search job parameters";

export function selectRunner({ search, pathname, origin }) {
  const query = new URLSearchParams(search);
  const bundledByNativeServer = pathname === "/app/";
  const kind = query.get("runner");
  if (kind === "http" || (kind !== "wasm" && (query.has("api") || bundledByNativeServer))) {
    return createHttpRunner(query.get("api") || (bundledByNativeServer ? origin : "http://127.0.0.1:7878"));
  }
  return createWasmRunner();
}

export function createHttpRunner(apiBase) {
  async function post(endpoint, params) {
    let response;
    try {
      response = await fetch(`${apiBase}/api/jobs/${endpoint}?${params}`, { method: "POST" });
    } catch (error) {
      error.unreachable = true;
      throw error;
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      const error = new Error(payload.error || "The local engine rejected this request.");
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  return {
    engineName: "the Rust engine",
    badgeLabel: "Local engine ready",
    unreachableMessage: "Could not connect to the local SeedScope server. Check that it is running.",
    start({ id, config }) {
      const params = new URLSearchParams({
        job: id,
        mode: config.mode,
        version: config.version,
        start_seed: config.startSeed,
        count: config.count,
        spawn_radius: config.spawnRadius,
        hut_radius: config.hutRadius,
        threads: config.threads,
      });
      if (config.targetKind === "spawn") {
        params.set("target", "estimated_spawn");
      } else if (config.target) {
        params.set("target_x", config.target.x);
        params.set("target_z", config.target.z);
        if (config.target.dimension === "nether") params.set("target_dimension", "nether");
      }
      if (config.targetBiome) params.set("target_biome", config.targetBiome);
      if (config.centerBiome) params.set("center_biome", config.centerBiome);
      if (config.nearbyBiome) {
        params.set("nearby_biome", config.nearbyBiome);
        params.set("nearby_biome_radius", config.nearbyRadius);
      }
      return post("start", params);
    },
    batch({ id, scanned }) {
      return post("batch", new URLSearchParams({ job: id, offset: scanned }));
    },
  };
}

function wasmParams(config) {
  const { target } = config;
  let targetKind = "origin";
  if (config.targetKind === "spawn") targetKind = "estimated_spawn";
  else if (target) targetKind = target.dimension === "nether" ? "nether" : "overworld";
  return {
    mode: config.mode,
    version: config.version,
    targetKind,
    targetX: target?.x,
    targetZ: target?.z,
    targetRadius: config.spawnRadius,
    hutRadius: config.hutRadius,
    targetBiome: config.targetBiome,
    centerBiome: config.centerBiome,
    nearbyBiome: config.nearbyBiome,
    nearbyBiomeRadius: config.nearbyBiome ? config.nearbyRadius : undefined,
  };
}

function batchSize(config) {
  let size = config.targetKind === "spawn" ? SPAWN_BATCH : FIXED_BATCH;
  if (config.nearbyBiome && size > NEARBY_BIOME_BATCH) size = NEARBY_BIOME_BATCH;
  return size;
}

export function createWasmRunner({
  workerUrl = new URL("./search-worker.mjs", import.meta.url),
  wasmUrl = new URL("./mc_seed_finder.wasm", import.meta.url),
  maxThreads = globalThis.navigator?.hardwareConcurrency ?? 4,
} = {}) {
  let compiled = null;
  let pool = [];
  let nextRequest = 0;

  // Each worker owns its own instance and linear memory; the compiled module is shared to fetch it once.
  function compile() {
    compiled ??= WebAssembly.compileStreaming(fetch(wasmUrl)).catch((error) => {
      compiled = null;
      throw error;
    });
    return compiled;
  }

  function request(worker, message, doneTypes, onProgress) {
    const key = message.requestId ?? message.jobId;
    return new Promise((resolve, reject) => {
      const onMessage = ({ data }) => {
        if ((data.requestId ?? data.jobId) !== key) return;
        if (data.type === "progress") return void onProgress?.(data);
        cleanup();
        if (data.type === "error") reject(Object.assign(new Error(data.error), { errorName: data.errorName }));
        else if (doneTypes.includes(data.type)) resolve(data);
      };
      const onError = (event) => {
        cleanup();
        reject(new Error(event.message || "Search worker failed"));
      };
      const cleanup = () => {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
      };
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
      worker.postMessage(message);
    });
  }

  async function ensurePool(size) {
    const wasmModule = await compile();
    if (pool.length >= size) return;
    const created = Array.from({ length: size - pool.length }, () => new Worker(workerUrl, { type: "module" }));
    pool.push(...created);
    await Promise.all(
      created.map((worker) => request(worker, { type: "init", requestId: `init-${nextRequest++}`, wasmModule }, ["ready"])),
    );
  }

  function resetPool() {
    for (const worker of pool) worker.terminate();
    pool = [];
  }

  async function prepare(job) {
    const size = Math.max(1, Math.min(job.config.threads, maxThreads));
    try {
      await ensurePool(size);
      return pool.slice(0, size);
    } catch (error) {
      resetPool();
      error.unreachable = true;
      throw error;
    }
  }

  return {
    engineName: "the in-browser WASM engine",
    badgeLabel: "In-browser engine",
    unreachableMessage: "Could not load the in-browser search engine. Check that mc_seed_finder.wasm is available.",
    async start(job) {
      const [worker] = await prepare(job);
      const params = { ...wasmParams(job.config), startSeed: job.config.startSeed, count: job.config.count };
      const validated = await request(worker, { type: "validate", requestId: `validate-${nextRequest++}`, params }, ["validated"]).catch(
        (error) => {
          throw Object.assign(new Error(REJECTED_MESSAGE), { status: 400, cause: error });
        },
      );
      if (!validated.ok) throw Object.assign(new Error(REJECTED_MESSAGE), { status: 400 });
    },
    async batch(job) {
      const available = await prepare(job);
      const { config } = job;
      const total = BigInt(config.count);
      const done = BigInt(job.scanned);
      const size = batchSize(config);
      const count = total - done < size ? total - done : size;
      const workers = available.slice(0, Number(count < BigInt(available.length) ? count : BigInt(available.length)));
      const base = count / BigInt(workers.length);
      const extra = count % BigInt(workers.length);
      const params = wasmParams(config);
      const started = performance.now();
      let cursor = BigInt(config.startSeed) + done;
      try {
        const slices = await Promise.all(
          workers.map((worker, index) => {
            const sliceCount = base + (BigInt(index) < extra ? 1n : 0n);
            const message = {
              type: "scan",
              jobId: `${job.id}-${nextRequest++}`,
              params: { ...params, startSeed: cursor.toString(), count: sliceCount.toString() },
            };
            const matches = [];
            cursor += sliceCount;
            return request(worker, message, ["done"], (data) => matches.push(...data.matches)).then(() => matches);
          }),
        );
        const scanned = done + count;
        return {
          results: slices.flat(),
          scanned: Number(scanned),
          requested: Number(total),
          elapsedSeconds: (performance.now() - started) / 1000,
          nextSeed: scanned === total ? null : (BigInt(config.startSeed) + scanned).toString(),
        };
      } catch (error) {
        resetPool();
        throw error;
      }
    },
  };
}
