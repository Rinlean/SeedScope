// Search runners used by app.js. A runner exposes the same job lifecycle whether seeds are scanned by
// the local loopback HTTP API or by independent browser WASM Web Workers:
//   runner.start(job, { pauseSignal, cancelSignal })            validates the recipe; rejects with status 400 if invalid
//   runner.run(job, { pauseSignal, cancelSignal, onProgress })  streams ordered batches via onProgress and resolves { done }
// A job is { id, config, scanned }, where config comes from readConfig() in app.js.

const FIXED_CHUNK = 4_096n;
const FIXED_SUBCHUNK = 2_048n;
const SPAWN_CHUNK = 256n;
const SPAWN_SUBCHUNK = 64n;
const NEARBY_BIOME_CHUNK = 8n;
const NEARBY_BIOME_SUBCHUNK = 2n;
const FORTRESS_SURROUND_CHUNK = 4n;
const FORTRESS_SURROUND_SUBCHUNK = 1n;
const REJECTED_MESSAGE = "Invalid search job parameters";

// Minimal valid WASM module exercising v128.splat + i8x16.abs to detect SIMD support.
const WASM_SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0,
  1, 5, 1, 96, 0, 1, 123,
  3, 2, 1, 0,
  10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

export function supportsWasmSimd() {
  try {
    return typeof WebAssembly?.validate === "function" && WebAssembly.validate(WASM_SIMD_PROBE);
  } catch {
    return false;
  }
}

function combineSignals(pauseSignal, cancelSignal) {
  const signals = [pauseSignal, cancelSignal].filter(Boolean);
  if (signals.length === 0) return undefined;
  if (signals.length === 1) return signals[0];
  return AbortSignal.any(signals);
}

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
  function searchParams(config) {
    const params = new URLSearchParams({
      mode: config.mode,
      version: config.version,
      start_seed: config.startSeed,
      count: config.count,
      ...(config.mode === "general" ? {} : {
        spawn_radius: config.spawnRadius,
        hut_radius: config.hutRadius,
      }),
      threads: config.threads,
    });
    if (config.targetKind === "spawn") {
      params.set("target", "estimated_spawn");
    } else if (config.target) {
      params.set("target_x", config.target.x);
      params.set("target_z", config.target.z);
      if (config.target.dimension === "nether") params.set("target_dimension", "nether");
    }
    if (config.centerBiome) params.set("center_biome", config.centerBiome);
    params.set("conditions_v1", JSON.stringify(config.conditions));
    return params;
  }

  async function post(endpoint, params, fetchSignal) {
    let response;
    try {
      response = await fetch(`${apiBase}/api/${endpoint}?${params}`, {
        method: "POST",
        signal: fetchSignal,
      });
    } catch (error) {
      if (fetchSignal?.aborted) throw error;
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
    kind: "http",
    engineName: "the Rust engine",
    badgeLabel: "Local engine ready",
    stopNotice: "Stopping after the current request finishes…",
    unreachableMessage: "Could not connect to the local SeedScope server. Check that it is running.",
    async verifySeed(config, { signal } = {}) {
      const batch = await post("search", searchParams({ ...config, count: 1 }), signal);
      return batch.results.find(row => row.seed === config.startSeed);
    },
    async start({ id, config }, { pauseSignal, cancelSignal } = {}) {
      const signal = combineSignals(pauseSignal, cancelSignal);
      if (signal?.aborted) return { aborted: true };
      const params = searchParams(config);
      params.set("job", id);
      try {
        await post("jobs/start", params, signal);
        return { aborted: false };
      } catch (error) {
        if (signal?.aborted) return { aborted: true };
        throw error;
      }
    },
    async run(job, { pauseSignal, cancelSignal, onProgress }) {
      try {
        let retried = false;
        // Pause lets the in-flight loopback batch finish cleanly; Cancel (new Search) aborts fetch immediately.
        while (!pauseSignal?.aborted && !cancelSignal?.aborted) {
          const { config, scanned } = job;
          if (scanned >= config.count) return { done: true };
          if (job.needsRestart) {
            const id = crypto.randomUUID().replaceAll("-", "");
            const startSeed = (BigInt(config.startSeed) + BigInt(scanned)).toString();
            const continuation = { ...config, startSeed, count: config.count - scanned };
            const result = await this.start({ id, config: continuation }, { pauseSignal, cancelSignal });
            if (result.aborted) return { done: false };
            Object.assign(job, { runnerJobId: id, baseScanned: scanned, needsRestart: false });
          }
          const base = job.baseScanned ?? 0;
          let batch;
          try {
            batch = await post(
              "jobs/batch",
              new URLSearchParams({ job: job.runnerJobId ?? job.id, offset: scanned - base }),
              cancelSignal,
            );
          } catch (error) {
            // Retry a missing or advanced job once at the last committed cursor.
            if (![404, 409].includes(error.status) || retried) throw error;
            retried = job.needsRestart = true;
            continue;
          }
          retried = false;
          if (cancelSignal?.aborted) return { done: false };
          // The server already returns nextSeed as an absolute decimal seed.
          onProgress({ ...batch, scanned: base + batch.scanned, requested: config.count });
          if (batch.nextSeed === null) return { done: true };
        }
        return { done: false };
      } catch (error) {
        if (cancelSignal?.aborted) return { done: false };
        throw error;
      }
    },
    async measureAreas({ seed, version, x, z, conditions }, { signal } = {}) {
      const params = new URLSearchParams({
        mode: "general", version, start_seed: String(seed), count: "1",
        target_x: String(x), target_z: String(z), conditions_v1: JSON.stringify(conditions),
      });
      const response = await fetch(`${apiBase}/api/areas?${params}`, { signal });
      if (!response.ok) throw new Error("Failed to measure areas.");
      return checkedAreas(await response.json(), conditions.length);
    },
    async inspectSeed(config, { signal } = {}) {
      const params = searchParams({ ...config, count: 1 });
      const response = await fetch(`${apiBase}/api/inspect?${params}`, { signal });
      if (!response.ok) {
        let message = "Failed to inspect seed.";
        try {
          const body = await response.json();
          if (body?.error) message = body.error;
        } catch {}
        throw new Error(message);
      }
      const report = await response.json();
      if (!report || typeof report !== "object") throw new Error("Invalid inspection response.");
      return report;
    },
    async sampleBiomes({ seed, version, dimension = "overworld", y = 64, scale, x, z, width, height }, { signal } = {}) {
      const params = new URLSearchParams({
        seed: String(seed),
        version, dimension, y: String(y),
        scale: String(scale),
        x: String(x),
        z: String(z),
        width: String(width),
        height: String(height),
      });
      let response;
      try {
        response = await fetch(`${apiBase}/api/biomes?${params}`, { signal });
      } catch (error) {
        if (signal?.aborted) throw error;
        error.unreachable = true;
        throw error;
      }
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        const error = new Error(payload.error || "Failed to generate biome map.");
        error.status = response.status;
        throw error;
      }
      const biomes = new Uint8Array(await response.arrayBuffer());
      if (biomes.byteLength !== width * height) {
        throw new Error("Biome map response size mismatch.");
      }
      return { width, height, scale, biomes };
    },
    async sampleStructures({ seed, version, dimension = "overworld", y = 64, minX, maxX, minZ, maxZ, structures }, { signal } = {}) {
      const params = new URLSearchParams({
        seed: String(seed),
        version, dimension, y: String(y),
        min_x: String(minX),
        max_x: String(maxX),
        min_z: String(minZ),
        max_z: String(maxZ),
      });
      if (Array.isArray(structures) && structures.length > 0) {
        params.set("structures", structures.join(","));
      }
      let response;
      try {
        response = await fetch(`${apiBase}/api/structures?${params}`, { signal });
      } catch (error) {
        if (signal?.aborted) throw error;
        error.unreachable = true;
        throw error;
      }
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        const error = new Error(payload.error || "Failed to load structures.");
        error.status = response.status;
        throw error;
      }
      const payload = await response.json();
      if (!Array.isArray(payload.structures)) {
        throw new Error("Structure map response payload malformed.");
      }
      return { structures: payload.structures };
    },
  };
}

function checkedAreas(areas, count) {
  if (!Array.isArray(areas) || areas.length !== count || areas.some(area =>
    area !== null && (!Number.isInteger(area.blocks) || area.blocks < 1 || area.blocks > 257 * 257 ||
      typeof area.lowerBound !== "boolean"))) {
    throw new Error("Invalid area measurements.");
  }
  return areas;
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
    centerBiome: config.centerBiome,
    conditions_v1: JSON.stringify(config.conditions),
  };
}

function chunkLimits(config) {
  if (config.conditions.some((row) => row.kind === "count" && row.surround)) {
    return { chunk: FORTRESS_SURROUND_CHUNK, subChunk: FORTRESS_SURROUND_SUBCHUNK };
  }
  if (
    config.mode === "general" ||
    config.conditions.some(
      (row) =>
        row.kind === "nearby" ||
        row.kind === "diversity" ||
        row.kind === "patch" ||
        row.kind === "island",
    )
  ) {
    return { chunk: NEARBY_BIOME_CHUNK, subChunk: NEARBY_BIOME_SUBCHUNK };
  }
  if (config.targetKind === "spawn") return { chunk: SPAWN_CHUNK, subChunk: SPAWN_SUBCHUNK };
  return { chunk: FIXED_CHUNK, subChunk: FIXED_SUBCHUNK };
}

function raceAbort(promise, signal) {
  if (!signal) return promise.then((value) => ({ aborted: false, value }));
  if (signal.aborted) return Promise.resolve({ aborted: true });
  return new Promise((resolve, reject) => {
    const onAbort = () => resolve({ aborted: true });
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve({ aborted: false, value });
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

export function createWasmRunner({
  workerUrl = new URL("./search-worker.mjs", import.meta.url),
  wasmUrl,
  simdWasmUrl = new URL("./mc_seed_finder.simd.wasm", import.meta.url),
  maxThreads = globalThis.navigator?.hardwareConcurrency ?? 4,
} = {}) {
  const explicitWasmUrl = wasmUrl !== undefined;
  const fallbackWasmUrl = wasmUrl ?? new URL("./mc_seed_finder.wasm", import.meta.url);
  let compiled = null;
  let pool = []; // Array<{ worker: Worker, ready: Promise<void> }>
  let mapSlot = null; // Dedicated worker for interactive biome map rendering
  let poolAbort = new AbortController();
  let nextRequest = 0;

  async function compileFrom(url) {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to fetch WASM module (${response.status}): ${url}`);
    }
    return WebAssembly.compileStreaming(response);
  }

  // Each worker owns its own instance and linear memory; the compiled module is shared to fetch it once.
  function compile() {
    compiled ??= (async () => {
      if (!explicitWasmUrl && simdWasmUrl && supportsWasmSimd()) {
        try {
          return await compileFrom(simdWasmUrl);
        } catch {
          // Fall back cleanly to the compatible scalar module when SIMD binary is absent or unsupported.
        }
      }
      return compileFrom(fallbackWasmUrl);
    })().catch((error) => {
      compiled = null;
      throw error;
    });
    return compiled;
  }

  function request(worker, message, doneTypes, signal, { abortOnPoolReset = true } = {}) {
    const key = message.requestId ?? message.jobId;
    const resetSignal = abortOnPoolReset ? poolAbort.signal : null;
    return new Promise((resolve, reject) => {
      const onMessage = ({ data }) => {
        if ((data.requestId ?? data.jobId) !== key) return;
        cleanup();
        if (data.type === "error") reject(Object.assign(new Error(data.error), { errorName: data.errorName }));
        else if (doneTypes.includes(data.type)) resolve(data);
      };
      const onError = (event) => {
        cleanup();
        reject(new Error(event.message || "Search worker failed"));
      };
      const onAbort = () => {
        cleanup();
        resolve({ aborted: true });
      };
      const onReset = () => {
        cleanup();
        reject(new Error("Search worker was terminated"));
      };
      const cleanup = () => {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        signal?.removeEventListener("abort", onAbort);
        resetSignal?.removeEventListener("abort", onReset);
      };
      if (signal?.aborted) return void resolve({ aborted: true });
      if (resetSignal?.aborted) return void reject(new Error("Search worker was terminated"));
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
      signal?.addEventListener("abort", onAbort, { once: true });
      resetSignal?.addEventListener("abort", onReset, { once: true });
      worker.postMessage(message);
    });
  }

  async function ensureMapWorker() {
    const wasmModule = await compile();
    if (!mapSlot) {
      const worker = new Worker(workerUrl, { type: "module" });
      const slot = { worker, ready: null };
      slot.ready = request(
        worker,
        { type: "init", requestId: `map-init-${nextRequest++}`, wasmModule },
        ["ready"],
        undefined,
        { abortOnPoolReset: false },
      ).catch((error) => {
        if (mapSlot === slot) mapSlot = null;
        worker.terminate();
        throw error;
      });
      mapSlot = slot;
    }
    await mapSlot.ready;
    return mapSlot.worker;
  }

  async function ensurePool(size) {
    const wasmModule = await compile();
    while (pool.length < size) {
      const worker = new Worker(workerUrl, { type: "module" });
      const slot = { worker, ready: null };
      slot.ready = request(worker, { type: "init", requestId: `init-${nextRequest++}`, wasmModule }, ["ready"]).catch(
        (error) => {
          const index = pool.indexOf(slot);
          if (index !== -1) pool.splice(index, 1);
          worker.terminate();
          throw error;
        },
      );
      pool.push(slot);
    }
    const target = pool.slice(0, size);
    await Promise.all(target.map((slot) => slot.ready));
    return target.map((slot) => slot.worker);
  }

  function resetPool() {
    poolAbort.abort(new Error("Search worker pool reset"));
    poolAbort = new AbortController();
    for (const slot of pool) slot.worker.terminate();
    pool = [];
  }

  async function prepare(job) {
    const size = Math.max(1, Math.min(job.config.threads, maxThreads));
    try {
      return await ensurePool(size);
    } catch (error) {
      // Failed slots already removed and terminated themselves in ensurePool so healthy workers stay usable.
      error.unreachable = true;
      throw error;
    }
  }

  return {
    kind: "wasm",
    engineName: "the in-browser WASM engine",
    badgeLabel: "In-browser engine",
    stopNotice: "Stopping search…",
    unreachableMessage: "Could not load the in-browser search engine. Check that mc_seed_finder.wasm is available.",
    async verifySeed(config, { signal } = {}) {
      const job = {
        id: "verify-" + nextRequest++, scanned: 0,
        config: { ...config, count: 1, maxResults: 0, maxTimeSeconds: 0 },
      };
      if ((await this.start(job, { cancelSignal: signal })).aborted) return;
      let match;
      await this.run(job, {
        cancelSignal: signal,
        onProgress(batch) { match = batch.results.find(row => row.seed === config.startSeed); },
      });
      return match;
    },
    async start(job, { pauseSignal, cancelSignal } = {}) {
      const signal = combineSignals(pauseSignal, cancelSignal);
      const prepared = await raceAbort(prepare(job), signal);
      if (prepared.aborted) return { aborted: true };
      const [worker] = prepared.value;
      const params = { ...wasmParams(job.config), startSeed: job.config.startSeed, count: job.config.count };
      const validated = await request(
        worker,
        { type: "validate", requestId: `validate-${nextRequest++}`, params },
        ["validated"],
        signal,
      ).catch((error) => {
        if (error.errorName) throw Object.assign(new Error(REJECTED_MESSAGE), { status: 400, cause: error });
        throw error;
      });
      if (validated.aborted || signal?.aborted) return { aborted: true };
      if (!validated.ok) throw Object.assign(new Error(REJECTED_MESSAGE), { status: 400 });
      return { aborted: false };
    },
    async run(job, { pauseSignal, cancelSignal, onProgress }) {
      const signal = combineSignals(pauseSignal, cancelSignal);
      const prepared = await raceAbort(prepare(job), signal);
      if (prepared.aborted) return { done: false };
      const workers = prepared.value;
      const { config } = job;
      const startSeed = BigInt(config.startSeed);
      const total = BigInt(config.count);
      let committed = BigInt(job.scanned);
      if (committed >= total) return { done: true };

      const params = wasmParams(config);
      const remaining = total - committed;
      const { chunk, subChunk } = chunkLimits(config);
      const perWorker = (remaining + BigInt(workers.length) - 1n) / BigInt(workers.length);
      const dispatchSize = perWorker < chunk ? perWorker : chunk;
      const workerSubChunk = dispatchSize < subChunk ? dispatchSize : subChunk;

      const runJobId = `${job.id}-r${nextRequest++}`;
      const maxBuffered = workers.length * 4;
      let nextDispatchOffset = committed;
      let nextChunkIndex = 0;
      let nextCommitIndex = 0;
      let lastReportAt = performance.now();
      const completed = new Map();
      const activeWorkers = new Map();

      return new Promise((resolve, reject) => {
        let settled = false;

        function detach(worker) {
          const slot = activeWorkers.get(worker);
          if (!slot) return;
          activeWorkers.delete(worker);
          worker.removeEventListener("message", slot.onMessage);
          worker.removeEventListener("error", slot.onError);
        }

        function stopAll(sendCancel) {
          signal?.removeEventListener("abort", onAbort);
          for (const worker of [...activeWorkers.keys()]) {
            detach(worker);
            if (sendCancel) worker.postMessage({ type: "cancel", jobId: runJobId });
          }
          // Discard uncommitted lookahead chunks past the contiguous frontier so job.scanned stays an exact boundary.
          completed.clear();
        }

        function finish(result) {
          if (settled) return;
          settled = true;
          stopAll(false);
          resolve(result);
        }

        function fail(error) {
          if (settled) return;
          settled = true;
          stopAll(true);
          resetPool();
          reject(error);
        }

        function onAbort() {
          if (settled) return;
          settled = true;
          stopAll(true);
          resolve({ done: false });
        }

        function flushCommitted() {
          const matches = [];
          let count = 0n;
          while (completed.has(nextCommitIndex)) {
            const entry = completed.get(nextCommitIndex);
            completed.delete(nextCommitIndex);
            count += entry.count;
            for (const match of entry.matches) matches.push(match);
            nextCommitIndex += 1;
          }
          if (count > 0n) {
            committed += count;
            const now = performance.now();
            const elapsedSeconds = (now - lastReportAt) / 1000;
            lastReportAt = now;
            onProgress({
              results: matches,
              scanned: Number(committed),
              requested: Number(total),
              elapsedSeconds,
              nextSeed: committed === total ? null : (startSeed + committed).toString(),
            });
          }
          if (committed === total) finish({ done: true });
        }

        function dispatch(worker) {
          if (settled || activeWorkers.has(worker)) return;
          if (nextDispatchOffset >= total || completed.size >= maxBuffered) return;

          const taskId = nextChunkIndex++;
          const left = total - nextDispatchOffset;
          const count = left < dispatchSize ? left : dispatchSize;
          const chunkStart = startSeed + nextDispatchOffset;
          nextDispatchOffset += count;

          const matches = [];
          const onMessage = ({ data }) => {
            if (settled || data.jobId !== runJobId || data.taskId !== taskId) return;
            if (data.type === "progress") {
              for (const match of data.matches) matches.push(match);
              return;
            }
            detach(worker);
            if (data.type === "done") {
              completed.set(taskId, { count, matches });
              flushCommitted();
              fillIdle();
            } else if (data.type === "error") {
              fail(Object.assign(new Error(data.error), { errorName: data.errorName }));
            }
          };
          const onError = (event) => {
            if (settled) return;
            detach(worker);
            fail(new Error(event.message || "Search worker failed"));
          };

          activeWorkers.set(worker, { onMessage, onError });
          worker.addEventListener("message", onMessage);
          worker.addEventListener("error", onError);
          worker.postMessage({
            type: "scan",
            jobId: runJobId,
            taskId,
            chunkSize: workerSubChunk.toString(),
            params: {
              ...params,
              startSeed: chunkStart.toString(),
              count: count.toString(),
            },
          });
        }

        function fillIdle() {
          if (settled) return;
          for (const worker of workers) {
            if (nextDispatchOffset >= total || completed.size >= maxBuffered) break;
            if (!activeWorkers.has(worker)) dispatch(worker);
          }
        }

        signal?.addEventListener("abort", onAbort, { once: true });
        if (signal?.aborted) {
          onAbort();
          return;
        }
        fillIdle();
      });
    },
    async measureAreas({ seed, version, x, z, conditions }, { signal } = {}) {
      const prepared = await raceAbort(ensureMapWorker(), signal);
      if (prepared.aborted) throw new DOMException("Area measurement aborted", "AbortError");
      const res = await request(
        prepared.value,
        {
          type: "areas",
          requestId: `areas-${nextRequest++}`,
          params: {
            ...wasmParams({ mode: "general", version, target: { x, z }, conditions }),
            startSeed: String(seed), count: 1,
          },
        },
        ["areas"],
        signal,
        { abortOnPoolReset: false },
      );
      if (res.aborted || signal?.aborted) throw new DOMException("Area measurement aborted", "AbortError");
      return checkedAreas(res.areas, conditions.length);
    },
    async inspectSeed(config, { signal } = {}) {
      const prepared = await raceAbort(ensureMapWorker(), signal);
      if (prepared.aborted) throw new DOMException("Seed inspection aborted", "AbortError");
      const res = await request(
        prepared.value,
        {
          type: "inspect",
          requestId: `inspect-${nextRequest++}`,
          params: {
            ...wasmParams(config),
            startSeed: String(config.startSeed),
            count: 1,
          },
        },
        ["inspect"],
        signal,
        { abortOnPoolReset: false },
      );
      if (res.aborted || signal?.aborted) throw new DOMException("Seed inspection aborted", "AbortError");
      if (!res.inspection || typeof res.inspection !== "object") {
        throw new Error("Invalid seed inspection response.");
      }
      return res.inspection;
    },
    async sampleBiomes({ seed, version, dimension = "overworld", y = 64, scale, x, z, width, height }, { signal } = {}) {
      const prepared = await raceAbort(ensureMapWorker(), signal);
      if (prepared.aborted) throw new DOMException("Biome sample aborted", "AbortError");
      const worker = prepared.value;
      const res = await request(
        worker,
        {
          type: "biomes",
          requestId: `biomes-${nextRequest++}`,
          params: { seed: String(seed), version, dimension, y, scale, x, z, width, height },
        },
        ["biomes"],
        signal,
        { abortOnPoolReset: false },
      );
      if (res.aborted || signal?.aborted) {
        throw new DOMException("Biome sample aborted", "AbortError");
      }
      return {
        width: res.width,
        height: res.height,
        scale: res.scale,
        biomes: res.biomes,
      };
    },
    async sampleStructures({ seed, version, dimension = "overworld", y = 64, minX, maxX, minZ, maxZ, structures }, { signal } = {}) {
      const prepared = await raceAbort(ensureMapWorker(), signal);
      if (prepared.aborted) throw new DOMException("Structure sample aborted", "AbortError");
      const worker = prepared.value;
      const res = await request(
        worker,
        {
          type: "structures",
          requestId: `structures-${nextRequest++}`,
          params: { seed: String(seed), version, dimension, y, minX, maxX, minZ, maxZ, structures },
        },
        ["structures"],
        signal,
        { abortOnPoolReset: false },
      );
      if (res.aborted || signal?.aborted) {
        throw new DOMException("Structure sample aborted", "AbortError");
      }
      return { structures: res.structures };
    },
  };
}
