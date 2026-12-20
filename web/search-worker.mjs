// Independent Web Worker that instantiates its own mc_seed_finder.wasm module
// and Cubiomes generator, scans bounded seed subranges, and posts incremental
// progress and confirmed matches without SharedArrayBuffer or COOP/COEP headers.

import { encodeRequest, instantiateWasmEngine, parseSignedI64 } from "./wasm-abi.mjs";

const DEFAULT_WASM_URL = new URL("./mc_seed_finder.wasm", import.meta.url).href;
const DEFAULT_CHUNK_SIZE = 4096n;

const yieldChannel = new MessageChannel();
const yieldQueue = [];
yieldChannel.port1.onmessage = () => yieldQueue.shift()?.();
let enginePromise = null;
let activeScan = null;

function yieldToEventLoop() {
  return new Promise((resolve) => {
    yieldQueue.push(resolve);
    yieldChannel.port2.postMessage(null);
  });
}

async function loadEngine(wasmModule, wasmUrl) {
  if (wasmModule !== undefined && wasmModule !== null) {
    return instantiateWasmEngine(wasmModule);
  }
  const url = new URL(wasmUrl ?? DEFAULT_WASM_URL, import.meta.url).href;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch WASM module (${response.status}): ${url}`);
  }
  return instantiateWasmEngine(response);
}

function ensureEngine(wasmModule, wasmUrl) {
  const hasExplicitSource = wasmModule !== undefined || wasmUrl !== undefined;
  if (!enginePromise || hasExplicitSource) {
    enginePromise = loadEngine(wasmModule, wasmUrl).catch((error) => {
      enginePromise = null;
      throw error;
    });
  }
  return enginePromise;
}

function serializeMatch(match) {
  return {
    seed: match.seed,
    targetX: match.targetX,
    targetZ: match.targetZ,
    ...(match.huts ? { afkX: match.afkX, afkZ: match.afkZ, huts: match.huts } : {}),
  };
}

function postError(meta, error) {
  self.postMessage({
    type: "error",
    ...meta,
    errorCode: error.errorCode,
    errorName: error.errorName ?? error.name ?? "Error",
    error: error.error ?? error.message ?? String(error),
  });
}

async function handleInit({ requestId, wasmModule, wasmUrl }) {
  try {
    const engine = await ensureEngine(wasmModule, wasmUrl);
    self.postMessage({
      type: "ready",
      requestId,
      abiVersion: engine.abiVersion,
      memoryBytes: engine.memory.buffer.byteLength,
      crossOriginIsolated: Boolean(self.crossOriginIsolated),
    });
  } catch (error) {
    postError({ requestId }, error);
  }
}

async function handleValidate({ requestId, params }) {
  try {
    const engine = await ensureEngine();
    const res = engine.validate(params);
    self.postMessage({ type: "validated", requestId, ...res });
  } catch (error) {
    postError({ requestId }, error);
  }
}

async function handleBiomes({ requestId, params }) {
  try {
    const engine = await ensureEngine();
    const res = engine.biomes(params);
    if (!res.ok) {
      postError({ requestId }, res);
      return;
    }
    self.postMessage(
      {
        type: "biomes",
        requestId,
        ok: true,
        dimension: params.dimension ?? "overworld",
        y: params.y ?? 64,
        width: res.width,
        height: res.height,
        scale: res.scale,
        biomes: res.biomes,
      },
      [res.biomes.buffer],
    );
  } catch (error) {
    postError({ requestId }, error);
  }
}

async function handleAreas({ requestId, params }) {
  try {
    const engine = await ensureEngine();
    self.postMessage({ type: "areas", requestId, areas: engine.areas(params) });
  } catch (error) {
    postError({ requestId }, error);
  }
}

async function handleInspect({ requestId, params }) {
  try {
    const engine = await ensureEngine();
    self.postMessage({ type: "inspect", requestId, inspection: engine.inspect(params) });
  } catch (error) {
    postError({ requestId }, error);
  }
}

async function handleStructures({ requestId, params }) {
  try {
    const engine = await ensureEngine();
    const res = engine.structures(params);
    if (!res.ok) {
      postError({ requestId }, res);
      return;
    }
    self.postMessage({
      type: "structures",
      requestId,
      ok: true,
      dimension: params.dimension ?? "overworld",
      structures: res.structures,
    });
  } catch (error) {
    postError({ requestId }, error);
  }
}

async function handleScan({ jobId, taskId, params, chunkSize }) {
  if (activeScan) activeScan.cancelled = true;
  const scan = { jobId, taskId, cancelled: false };
  activeScan = scan;
  const startedAt = performance.now();

  try {
    const engine = await ensureEngine();
    const startSeed = parseSignedI64(params.startSeed ?? 0n, "startSeed");
    const total = parseSignedI64(params.count, "count");
    const step =
      chunkSize === undefined || chunkSize === null
        ? DEFAULT_CHUNK_SIZE
        : parseSignedI64(chunkSize, "chunkSize");
    if (step <= 0n) {
      throw new RangeError("chunkSize must be a positive integer");
    }

    // Snapshot the full request once. Only the signed interval changes across chunks.
    const request = encodeRequest(params);
    const header = new DataView(request.buffer);
    const validated = engine.validate(request);
    if (!validated.ok) {
      postError({ jobId, taskId }, validated);
      return;
    }

    let scanned = 0n;
    let matchCount = 0;
    let hasExplicitTarget = validated.hasExplicitTarget;

    while (scanned < total) {
      if (scan.cancelled) {
        self.postMessage({
          type: "cancelled",
          jobId,
          taskId,
          scanned: scanned.toString(),
          total: total.toString(),
          nextSeed: (startSeed + scanned).toString(),
          elapsedMs: performance.now() - startedAt,
          memoryBytes: engine.memory.buffer.byteLength,
        });
        return;
      }

      const remaining = total - scanned;
      const chunkCount = remaining < step ? remaining : step;
      const chunkStart = startSeed + scanned;
      header.setBigInt64(8, chunkStart, true);
      header.setBigInt64(16, chunkCount, true);
      const res = engine.scan(request);
      if (!res.ok) {
        postError({ jobId, taskId }, res);
        return;
      }

      scanned += res.scanned;
      hasExplicitTarget = res.hasExplicitTarget;
      matchCount += res.results.length;
      const nextSeed = scanned === total ? null : (startSeed + scanned).toString();

      self.postMessage({
        type: "progress",
        jobId,
        taskId,
        chunkStart: chunkStart.toString(),
        chunkCount: res.scanned.toString(),
        scanned: scanned.toString(),
        total: total.toString(),
        nextSeed,
        hasExplicitTarget,
        matches: res.results.map(serializeMatch),
        elapsedMs: performance.now() - startedAt,
        memoryBytes: engine.memory.buffer.byteLength,
      });

      if (scanned < total) {
        await yieldToEventLoop();
      }
    }

    self.postMessage({
      type: "done",
      jobId,
      taskId,
      scanned: scanned.toString(),
      total: total.toString(),
      nextSeed: null,
      hasExplicitTarget,
      matchCount,
      elapsedMs: performance.now() - startedAt,
      memoryBytes: engine.memory.buffer.byteLength,
    });
  } catch (error) {
    postError({ jobId, taskId }, error);
  } finally {
    if (activeScan === scan) activeScan = null;
  }
}

self.onmessage = ({ data }) => {
  if (!data || typeof data !== "object") return;
  switch (data.type) {
    case "init":
      handleInit(data);
      break;
    case "validate":
      handleValidate(data);
      break;
    case "biomes":
      handleBiomes(data);
      break;
    case "areas":
      handleAreas(data);
      break;
    case "inspect":
      handleInspect(data);
      break;
    case "structures":
      handleStructures(data);
      break;
    case "scan":
      handleScan(data);
      break;
    case "cancel":
      if (activeScan && (data.jobId === undefined || activeScan.jobId === data.jobId)) {
        activeScan.cancelled = true;
      }
      break;
    default:
      postError(
        { requestId: data.requestId, jobId: data.jobId, taskId: data.taskId },
        { errorName: "UnknownMessageType", error: `Unsupported worker message type: ${String(data.type)}` },
      );
  }
};
