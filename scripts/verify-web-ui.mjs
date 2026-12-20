// Drives the real SeedScope UI in headless Chrome against three runners and requires identical output:
//   wasm       static bundle served WITHOUT COOP/COEP, searching in browser WASM Web Workers
//   native     the Rust loopback server's bundled /app/ (HTTP API)
//   static-api static bundle pointed at the loopback API with ?api=
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve } from "node:path";
import { launchChrome } from "./chrome-cdp.mjs";

const wasmPath = resolve(process.argv[2] ?? "target/wasm32-wasip1/release/mc_seed_finder.wasm");
const chromePath = process.argv[3] ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const nativePath = resolve(process.argv[4] ?? "target/release/mc-seed-finder.exe");

const mimeByExtension = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
};

// Intentionally serve WITHOUT Cross-Origin-Opener-Policy or Cross-Origin-Embedder-Policy.
const webFiles = new Map(
  (await readdir("web"))
    .filter((name) => extname(name) in mimeByExtension)
    .map((name) => [name === "index.html" ? "/" : `/${name}`, { file: resolve("web", name), mime: mimeByExtension[extname(name)] }]),
);
webFiles.set("/mc_seed_finder.wasm", { file: wasmPath, mime: "application/wasm" });
const staticServer = createServer(async (req, res) => {
  const entry = webFiles.get(new URL(req.url, "http://127.0.0.1").pathname);
  if (!entry) return void res.writeHead(404).end("Not Found");
  res.writeHead(200, { "Content-Type": entry.mime }).end(await readFile(entry.file));
});
await new Promise((ready) => staticServer.listen(0, "127.0.0.1", ready));
const staticOrigin = `http://127.0.0.1:${staticServer.address().port}`;

const native = spawn(nativePath, ["serve", "--port", "0"], { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });
const nativeOrigin = await new Promise((resolveOrigin, rejectOrigin) => {
  const timer = setTimeout(() => rejectOrigin(new Error("Timed out starting native server")), 10_000);
  native.once("error", rejectOrigin);
  native.stdout.on("data", (chunk) => {
    const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/);
    if (match) {
      clearTimeout(timer);
      resolveOrigin(match[0]);
    }
  });
});

const targets = {
  wasm: `${staticOrigin}/`,
  native: `${nativeOrigin}/app/`,
  "static-api": `${staticOrigin}/?api=${encodeURIComponent(nativeOrigin)}`,
};

// Installed before page scripts: captures clipboard writes, CSV downloads, worker cancel traffic, and UI drivers.
const pageHook = `
window.__copied = [];
Object.defineProperty(navigator, "clipboard", {
  value: { writeText: async (text) => { window.__copied.push(text); } },
  configurable: true,
});
const blobs = new Map();
const createObjectURL = URL.createObjectURL.bind(URL);
URL.createObjectURL = (blob) => { const url = createObjectURL(blob); blobs.set(url, blob); return url; };
window.__downloads = [];
HTMLAnchorElement.prototype.click = function () {
  window.__downloads.push({ download: this.download, blob: blobs.get(this.href) });
};
window.__workerLog = { nextId: 0, scans: [], cancels: [], perWorkerAfterCancel: new Map() };
const NativeWorker = window.Worker;
window.Worker = class TrackedWorker extends NativeWorker {
  constructor(...args) {
    super(...args);
    this.__workerId = window.__workerLog.nextId++;
    this.addEventListener("message", ({ data }) => {
      if (!data || typeof data !== "object" || !data.jobId) return;
      const key = data.jobId + "#" + this.__workerId;
      const entry = window.__workerLog.perWorkerAfterCancel.get(key);
      if (entry && data.type === "progress") entry.progress += 1;
      if (entry && data.type === "cancelled") entry.cancelled += 1;
    });
  }
  postMessage(message, ...rest) {
    if (message && message.type === "scan" && message.jobId) {
      window.__workerLog.scans.push({
        workerId: this.__workerId,
        jobId: message.jobId,
        taskId: message.taskId,
        startSeed: message.params.startSeed,
        count: message.params.count,
      });
    }
    if (message && message.type === "cancel" && message.jobId) {
      window.__workerLog.cancels.push({ workerId: this.__workerId, jobId: message.jobId, at: performance.now() });
      const key = message.jobId + "#" + this.__workerId;
      if (!window.__workerLog.perWorkerAfterCancel.has(key)) {
        window.__workerLog.perWorkerAfterCancel.set(key, {
          jobId: message.jobId,
          workerId: this.__workerId,
          progress: 0,
          cancelled: 0,
        });
      }
    }
    return super.postMessage(message, ...rest);
  }
};
window.__isRunning = () => {
  const results = document.getElementById("results");
  const start = document.getElementById("start-search");
  return results.getAttribute("aria-busy") === "true" || start.disabled;
};
window.__fillForm = (cfg) => {
  const $ = (id) => document.getElementById(id);
  const set = (id, value) => {
    const element = $(id);
    element.value = value;
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  };
  $("target-" + cfg.target).click();
  if (cfg.target === "custom") {
    set("target-dimension", cfg.dimension ?? "overworld");
    set("target-x", cfg.x);
    set("target-z", cfg.z);
  }
  set("version", cfg.version ?? "1.21.4");
  set("mode", cfg.mode);
  set("threads", cfg.threads ?? 4);
  set("spawn-radius", cfg.spawnRadius ?? 512);
  set("hut-radius", cfg.hutRadius ?? 128);
  set("center-biome", cfg.centerBiome ?? "");
  $("clear-conditions").click();
  const add = (kind, fields) => {
    set("row-kind", kind);
    $("add-row").click();
    const row = $("condition-rows").lastElementChild;
    for (const [key, value] of Object.entries(fields)) {
      if (key !== "kind") set(row.querySelector('[data-key="' + key + '"]').id, value);
    }
  };
  if (cfg.targetBiome) add("target", { biomes: cfg.targetBiome });
  if (cfg.nearbyBiome) add("nearby", { biomes: cfg.nearbyBiome, radius: cfg.nearbyRadius });
  if (cfg.minVillages) add("count", { minimum: cfg.minVillages, radius: cfg.villageRadius });
  if (cfg.structure) add("count", { structure: cfg.structure, minimum: cfg.minStructures, radius: cfg.structureRadius });
  if (cfg.clusterStructure) add("cluster", { structure: cfg.clusterStructure, minimum: cfg.clusterCount,
    cluster_radius: cfg.clusterRadius, radius: cfg.clusterSearchRadius });
  if (cfg.minBiomes) add("diversity", { minimum: cfg.minBiomes, radius: cfg.biomeDiversityRadius });
  for (const row of cfg.conditions ?? []) add(row.kind, row);
  set("max-results", cfg.maxResults ?? "");
  set("max-time", cfg.maxTime ?? "");
  set("start-seed", cfg.startSeed);
  set("seed-count", cfg.count);
};
window.__snapshot = async (inspect = []) => {
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const text = (id) => $(id).textContent;
  const out = {
    notice: text("engine-notice"),
    resultsStatus: text("results-status"),
    count: text("result-count"),
    matches: text("matches-label"),
    progress: text("progress-label"),
    scanned: text("scanned-label"),
    mode: text("mode-label"),
    exportDisabled: $("export-results").disabled,
    rows: [...$("results-body").rows].map((row) => [...row.cells].slice(0, 4).map((cell) => cell.textContent)),
    inspections: [],
  };
  for (const index of inspect) {
    const button = [...document.querySelectorAll(".inspect-result")].at(index);
    if (!button) throw new Error("No result row " + index + ". Notice: " + text("engine-notice"));
    button.click();
    const inspection = {
      pressed: button.getAttribute("aria-pressed"),
      seed: text("inspection-seed"),
      recipe: text("inspection-recipe"),
      targetHidden: $("inspection-target").hidden,
      target: text("inspection-target"),
      plot: $("coordinate-plot").innerHTML,
    };
    $("copy-seed").click();
    await sleep(50);
    inspection.copyStatus = text("copy-seed-status");
    inspection.copied = window.__copied.at(-1);
    out.inspections.push(inspection);
  }
  if (!out.exportDisabled) {
    $("export-results").click();
    const download = window.__downloads.at(-1);
    out.csv = { filename: download.download, text: await download.blob.text() };
  }
  return out;
};
window.__waitSettled = async (timeoutMs = 120000) => {
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const deadline = Date.now() + timeoutMs;
  do {
    await sleep(25);
    if (Date.now() > deadline) throw new Error("Search did not finish: " + $("engine-notice").textContent);
  } while (window.__isRunning());
};
window.__driveSearch = async (cfg) => {
  window.__fillForm(cfg);
  document.getElementById("start-search").click();
  await window.__waitSettled();
  return window.__snapshot(cfg.inspect ?? []);
};
window.__driveLiveProgress = async (cfg) => {
  const $ = (id) => document.getElementById(id);
  const parseNum = (s) => Number(s.replace(/[^0-9]/g, ""));
  const samples = [];
  let outOfOrder = false;
  let lastCount = 0;
  const scannedObserver = new MutationObserver(() => {
    const val = parseNum($("scanned-label").textContent);
    if (samples.at(-1) !== val) samples.push(val);
  });
  const rowsObserver = new MutationObserver(() => {
    const rows = [...$("results-body").rows];
    if (rows.length < lastCount) { lastCount = rows.length; return; }
    lastCount = rows.length;
    for (let i = 1; i < rows.length; i++) {
      if (BigInt(rows[i - 1].cells[0].textContent) >= BigInt(rows[i].cells[0].textContent)) {
        outOfOrder = true;
      }
    }
  });
  scannedObserver.observe($("scanned-label"), { childList: true, characterData: true, subtree: true });
  rowsObserver.observe($("results-body"), { childList: true });
  try {
    window.__fillForm(cfg);
    $("start-search").click();
    await window.__waitSettled();
  } finally {
    scannedObserver.disconnect();
    rowsObserver.disconnect();
  }
  const out = await window.__snapshot();
  return { samples, outOfOrder, out };
};
window.__drivePauseContinue = async (cfg, pauseCount = 2, pauseWaitMs = 150) => {
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const parseNum = (s) => Number(s.replace(/[^0-9]/g, ""));
  const total = Number(cfg.count);
  const pauses = [];
  window.__fillForm(cfg);
  $("start-search").click();

  for (let p = 0; p < pauseCount; p++) {
    const minNext = p === 0 ? 1 : pauses[p - 1].pausedScanned + 1;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { obs.disconnect(); reject(new Error("Timed out waiting to pause")); }, 30000);
      const check = () => {
        const scanned = parseNum($("scanned-label").textContent);
        if (!window.__isRunning() || (scanned >= minNext && scanned < total)) {
          clearTimeout(timer);
          obs.disconnect();
          resolve();
        }
      };
      const obs = new MutationObserver(check);
      obs.observe($("scanned-label"), { childList: true, characterData: true, subtree: true });
      obs.observe($("results"), { attributes: true, attributeFilter: ["aria-busy"] });
      check();
    });
    if (!window.__isRunning()) break;
    const stopAt = performance.now();
    $("toggle-search").click();
    await window.__waitSettled(30000);
    const pauseMs = performance.now() - stopAt;
    const pausedScanned = parseNum($("scanned-label").textContent);
    const pausedRows = $("results-body").rows.length;
    const toggleText = $("toggle-search").textContent;
    const toggleHidden = $("toggle-search").hidden;
    const statusText = $("results-status").textContent;
    const noticeText = $("engine-notice").textContent;
    if (pauseWaitMs > 0) await sleep(pauseWaitMs);
    const afterWaitScanned = parseNum($("scanned-label").textContent);
    const afterWaitRows = $("results-body").rows.length;
    const scanIndexBeforeResume = window.__workerLog.scans.length;
    if (toggleHidden || pausedScanned >= total) {
      pauses.push({
        pauseMs, pausedScanned, pausedRows, afterWaitScanned, afterWaitRows,
        toggleText, toggleHidden, statusText, noticeText, firstResumedStart: null,
      });
      break;
    }
    // Edit form while paused: Continue must still keep the original job settings.
    $("clear-conditions").click();
    if (cfg.mode === "general") {
      $("start-search").click();
      if (!$("engine-notice").textContent.includes("at least one")) throw new Error("Accepted invalid draft");
    }
    $("restore-run").click();
    if ($("draft-status").textContent || parseNum($("scanned-label").textContent) !== pausedScanned ||
        $("results-body").rows.length !== pausedRows || window.__isRunning()) throw new Error("Restore changed paused job");
    $("clear-conditions").click();
    $("start-seed").value = "999999";
    $("toggle-search").click();
    pauses.push({
      pauseMs, pausedScanned, pausedRows, afterWaitScanned, afterWaitRows,
      toggleText, toggleHidden, statusText, noticeText, scanIndexBeforeResume,
    });
  }
  await window.__waitSettled();
  for (const pause of pauses) {
    if (pause.scanIndexBeforeResume !== undefined) {
      const resumed = window.__workerLog.scans.slice(pause.scanIndexBeforeResume).find((s) => s.taskId === 0);
      pause.firstResumedStart = resumed ? resumed.startSeed : null;
    }
  }
  const out = await window.__snapshot();
  return {
    pauses,
    cancelCount: window.__workerLog.cancels.length,
    out,
  };
};
window.__driveCancelWithNewSearch = async (firstCfg, secondCfg, waitForProgress = true) => {
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const parseNum = (s) => Number(s.replace(/[^0-9]/g, ""));
  const firstTotal = Number(firstCfg.count);
  window.__fillForm(firstCfg);
  $("start-search").click();

  if (waitForProgress) {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { obs.disconnect(); reject(new Error("First scan did not start")); }, 30000);
      const check = () => {
        const scanned = parseNum($("scanned-label").textContent);
        if (scanned > 0 && scanned < firstTotal) {
          clearTimeout(timer);
          obs.disconnect();
          resolve();
        }
      };
      const obs = new MutationObserver(check);
      obs.observe($("scanned-label"), { childList: true, characterData: true, subtree: true });
      check();
    });
  }

  const searchEnabledWhileRunning = !$("start-search").disabled;
  const startedSecondAt = performance.now();
  window.__fillForm(secondCfg);
  $("start-search").click();
  await window.__waitSettled(30000);
  const secondElapsedMs = performance.now() - startedSecondAt;
  await sleep(200);
  const out = await window.__snapshot();
  const perWorkerCancel = [...window.__workerLog.perWorkerAfterCancel.values()];
  return {
    searchEnabledWhileRunning,
    secondElapsedMs,
    cancelCount: window.__workerLog.cancels.length,
    perWorkerCancel,
    out,
  };
};
window.__testAbandonedInitIsolation = async () => {
  const { createWasmRunner } = await import("./search-runner.mjs");
  const OriginalWorker = window.Worker;
  let spawnCount = 0;
  let failThirdInit;
  window.Worker = class FlakyThirdWorker extends OriginalWorker {
    postMessage(msg, ...rest) {
      // The example map has a separate map-init worker outside the search pool.
      if (msg?.type === "init" && msg.requestId.startsWith("init-") && ++spawnCount === 3) {
        failThirdInit = () => {
          this.dispatchEvent(new MessageEvent("message", {
            data: { type: "error", requestId: msg.requestId, errorName: "InitError", error: "Simulated late init failure" },
          }));
        };
        return;
      }
      return super.postMessage(msg, ...rest);
    }
  };
  try {
    const runner = createWasmRunner({ maxThreads: 4 });
    const job1 = {
      id: "abandoned3",
      scanned: 0,
      config: { mode: "double", version: "1.21.4", startSeed: "0", count: 10, spawnRadius: 512, hutRadius: 128, threads: 3, targetKind: "origin", target: null, centerBiome: "", conditions: [] },
    };
    const job2 = {
      id: "replacement1",
      scanned: 0,
      config: { mode: "double", version: "1.21.4", startSeed: "2120", count: 1, spawnRadius: 512, hutRadius: 128, threads: 1, targetKind: "origin", target: null, centerBiome: "", conditions: [] },
    };
    const cancel1 = new AbortController();
    const start1 = runner.start(job1, { cancelSignal: cancel1.signal });
    const deadline = performance.now() + 5000;
    while (!failThirdInit) {
      if (performance.now() > deadline) throw Error("Third search worker did not start");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    cancel1.abort("cancel");
    const r1 = await start1;
    // Start 1-worker replacement, then trigger late init failure from the abandoned 3rd worker.
    const start2 = runner.start(job2, {});
    failThirdInit();
    const r2 = await start2;
    const matches = [];
    const run2 = await runner.run(job2, { onProgress: (b) => matches.push(...b.results) });
    return { r1Aborted: r1.aborted, r2Aborted: r2.aborted, run2Done: run2.done, seeds: matches.map((m) => m.seed) };
  } finally {
    window.Worker = OriginalWorker;
  }
};
`;

const generalCfg = {
  target: "custom", dimension: "nether", x: "-21", z: "19", mode: "general",
  startSeed: "-9007199254754573", count: "1", minVillages: "1", villageRadius: "64", inspect: [0],
};
const scenarios = [
  {
    name: "general-village",
    cfg: generalCfg,
    expect(out) {
      assert.equal(out.mode, "General");
      assert.deepEqual(out.rows, [[generalCfg.startSeed, "-168", "152", "custom"]]);
      assert.equal(out.csv.filename, "general-results.csv");
      assert.ok(out.csv.text.startsWith("seed,target_x,target_z,recipe\n-9007199254754573,-168,152,"));
      assert.doesNotMatch(out.inspections[0].plot, /Candidate AFK|Hut 1|NaN/);
      assert.match(out.inspections[0].recipe, /General .*1 village within 64/);
      assert.equal(out.inspections[0].copied, generalCfg.startSeed);
    },
  },
  {
    name: "double-origin",
    cfg: { target: "origin", mode: "double", startSeed: "0", count: "10000", inspect: [0, -1] },
    expect(out) {
      assert.equal(out.rows.length, 12);
      assert.deepEqual(out.rows[0], ["2120", "-96", "-360", "(-200, -392) · (8, -328)"]);
      assert.equal(out.mode, "Double hut");
      assert.equal(out.progress, "100.0%");
      assert.deepEqual(out.csv.text.split("\n").slice(0, 2), [
        "seed,afk_x,afk_z,huts",
        '2120,-96,-360,"-200,-392;8,-328"',
      ]);
      assert.equal(out.csv.filename, "double-hut-results.csv");
      assert.equal(out.inspections[0].copied, "2120");
      assert.equal(out.inspections[1].copied, out.rows.at(-1)[0]);
      assert.equal(out.inspections[0].targetHidden, true);
      assert.match(out.inspections[0].plot, /Hut 2<\/strong> <code>X 8, Z -328<\/code>/);
    },
  },
  {
    name: "quad-spawn-biomes",
    cfg: {
      target: "spawn", mode: "quad", startSeed: "54382", count: "1", spawnRadius: 512, hutRadius: 256,
      targetBiome: "forest", centerBiome: "swamp", nearbyBiome: "forest", nearbyRadius: "1", inspect: [0],
    },
    expect(out) {
      assert.equal(out.rows.length, 1);
      assert.equal(out.rows[0][0], "54382");
      assert.equal(out.mode, "Quad hut");
      assert.equal(out.inspections[0].targetHidden, false);
      assert.match(out.inspections[0].target, /^Evaluated target: Estimated spawn\./);
      assert.match(out.inspections[0].recipe, /Quad witch huts .*Center biome swamp at Y=64 .*Target biome any forest .*any forest within 1 /);
      assert.equal(out.csv.filename, "quad-hut-results.csv");
      assert.match(out.csv.text.split("\n")[1], /^54382,.*,"[^"]+(;[^"]+){3}","Java .*any forest within 1 .*"$/);
    },
  },
  ...[84, 85].map((radius) => ({
    name: `nether-nearby-${radius}`,
    cfg: {
      target: "custom", dimension: "nether", x: "500", z: "490", mode: "double", startSeed: "257", count: "1",
      spawnRadius: 16, targetBiome: "swamp", centerBiome: "swamp", nearbyBiome: "plains", nearbyRadius: String(radius),
      inspect: radius === 85 ? [0] : [],
    },
    expect(out) {
      assert.equal(out.rows.length, radius === 85 ? 1 : 0);
      if (radius === 85) {
        assert.equal(
          out.inspections[0].target,
          "Nether input (X 500, Z 490). Evaluated Overworld target (X 4000, Z 3920).",
        );
      } else {
        assert.equal(out.exportDisabled, true);
      }
    },
  })),
  {
    name: "seed-above-2^53",
    cfg: { target: "origin", mode: "double", startSeed: "9007199254740992", count: "20000", inspect: [-1] },
    expect(out) {
      assert.ok(out.rows.some(([seed]) => BigInt(seed) % 2n === 1n), "odd seeds above 2^53 must stay exact");
      assert.equal(out.inspections[0].copied, out.rows.at(-1)[0]);
      assert.ok(out.csv.text.includes(`\n${out.rows.at(-1)[0]},`));
    },
  },
  {
    name: "negative-seed",
    cfg: { target: "origin", mode: "double", startSeed: "-9007199254754573", count: "1", inspect: [0] },
    expect(out) {
      assert.deepEqual(out.rows.map(([seed]) => seed), ["-9007199254754573"]);
      assert.equal(out.inspections[0].copied, "-9007199254754573");
    },
  },
  {
    name: "three-batches-16-threads",
    cfg: { target: "origin", mode: "double", threads: 16, startSeed: "0", count: "120000", inspect: [0] },
    expect(out) {
      assert.ok(out.rows.length > 12);
      assert.equal(out.scanned, (120000).toLocaleString());
    },
  },
  {
    name: "two-batches-1-thread",
    cfg: { target: "origin", mode: "double", threads: 1, startSeed: "0", count: "60000" },
    expect(out) {
      assert.ok(out.rows.length > 12);
    },
  },
  {
    name: "rejected-recipe",
    cfg: { target: "origin", mode: "double", version: "1.21.1", startSeed: "0", count: "100", targetBiome: "pale_garden" },
    expect(out) {
      assert.equal(out.rows.length, 0);
      assert.match(out.notice, /^Row 1:/);
    },
  },
  ...[479, 480].map((radius) => ({
    name: `village-boundary-${radius}`,
    cfg: {
      target: "custom", dimension: "overworld", x: "24", z: "-280", mode: "double", startSeed: "2120", count: "1",
      minVillages: "1", villageRadius: String(radius),
      inspect: radius === 480 ? [0] : [],
    },
    expect(out) {
      assert.equal(out.rows.length, radius === 480 ? 1 : 0);
      if (radius === 480) {
        assert.equal(out.rows[0][0], "2120");
        assert.match(out.inspections[0].recipe, /At least 1 village within 480 Overworld blocks/);
      }
    },
  })),
  ...[1, 85].map((radius) => ({
    name: `biome-diversity-${radius}`,
    cfg: {
      target: "custom", dimension: "nether", x: "500", z: "490", mode: "double", startSeed: "257", count: "1",
      spawnRadius: 16, minBiomes: "2", biomeDiversityRadius: String(radius),
      inspect: radius === 85 ? [0] : [],
    },
    expect(out) {
      assert.equal(out.rows.length, radius === 85 ? 1 : 0);
      if (radius === 85) {
        assert.equal(out.rows[0][0], "257");
        assert.match(out.inspections[0].recipe, /At least 2 distinct biomes within 85 Overworld blocks at Y=64/);
      }
    },
  })),
  ...[1913, 1914].map((radius) => ({
    name: `igloo-boundary-${radius}`,
    cfg: {
      target: "origin", mode: "double", startSeed: "2120", count: "1",
      structure: "igloo", minStructures: "1", structureRadius: String(radius),
      inspect: radius === 1914 ? [0] : [],
    },
    expect(out) {
      assert.equal(out.rows.length, radius === 1914 ? 1 : 0);
      if (radius === 1914) {
        assert.equal(out.rows[0][0], "2120");
        assert.match(out.inspections[0].recipe, /At least 1 igloo within 1914 Overworld blocks/);
      }
    },
  })),
  ...[388, 389].map((radius) => ({
    name: `outpost-nether-${radius}`,
    cfg: {
      target: "custom", dimension: "nether", x: "500", z: "490", mode: "double", startSeed: "257", count: "1",
      spawnRadius: 16, structure: "pillager_outpost", minStructures: "1", structureRadius: String(radius),
      inspect: radius === 389 ? [0] : [],
    },
    expect(out) {
      assert.equal(out.rows.length, radius === 389 ? 1 : 0);
      if (radius === 389) {
        assert.equal(out.rows[0][0], "257");
        assert.match(out.inspections[0].recipe, /At least 1 pillager outpost within 389 Overworld blocks/);
      }
    },
  })),
  ...[272, 273].map((radius) => ({
    name: `structure-cluster-village-${radius}`,
    cfg: {
      target: "origin", mode: "double", startSeed: "2120", count: "1",
      clusterStructure: "village", clusterCount: "2", clusterRadius: String(radius), clusterSearchRadius: "1601",
      inspect: radius === 273 ? [0] : [],
    },
    expect(out) {
      assert.equal(out.rows.length, radius === 273 ? 1 : 0);
      if (radius === 273) {
        assert.equal(out.rows[0][0], "2120");
        assert.match(out.inspections[0].recipe, /Cluster of 2 villages within 273 blocks inside 1601 Overworld blocks/);
      }
    },
  })),
  {
    name: "max-results-limit-3",
    cfg: { target: "origin", mode: "double", startSeed: "0", count: "10000", maxResults: "3", inspect: [0] },
    expect(out) {
      assert.equal(out.rows.length, 3);
      assert.equal(out.rows[0][0], "2120");
      assert.equal(out.resultsStatus, "Search complete");
      assert.match(out.notice, /Reached limit of 3 confirmed matches/);
      assert.match(out.inspections[0].recipe, /Limit 3 matches/);
      assert.equal(out.csv.text.split("\n").length, 4);
    },
  },
  {
    name: "max-time-inspection-label",
    cfg: { target: "origin", mode: "double", startSeed: "2120", count: "1", maxTime: "60", inspect: [0] },
    expect(out) {
      assert.equal(out.rows.length, 1);
      assert.equal(out.rows[0][0], "2120");
      assert.equal(out.resultsStatus, "Search complete");
      assert.match(out.inspections[0].recipe, /Time limit 60s/);
    },
  },
];

  const normalize = (out) => ({
    ...out,
    notice: out.notice
      .replace(/in \d+(\.\d+)?s\./, "in <time>.")
      .replace(/after scanning [\d,]+ seeds\./, "after scanning <n> seeds."),
    progress: out.notice.includes("Reached limit of") ? "<stopped>" : out.progress,
    scanned: out.notice.includes("Reached limit of") ? "<stopped>" : out.scanned,
  });

const chrome = await launchChrome(chromePath, "seedscope-ui-");
try {
  const { command, receive, onEvent } = chrome;
  await command("Page.enable");
  await command("Page.setLifecycleEventsEnabled", { enabled: true });
  await command("Network.enable");
  await command("Network.setCacheDisabled", { cacheDisabled: true });
  await command("Page.addScriptToEvaluateOnNewDocument", { source: pageHook });

  let responses = [];
  const loaded = new Set();
  onEvent(({ method, params }) => {
    if (method === "Network.responseReceived") responses.push(params);
    if (method === "Page.lifecycleEvent" && params.name === "load") loaded.add(params.loaderId);
  });

  async function navigateUrl(url, label = url) {
    responses = [];
    const navigation = await command("Page.navigate", { url });
    assert.equal(navigation.errorText, undefined, `${label}: Chrome failed to navigate`);
    if (!loaded.has(navigation.loaderId)) {
      await receive(
        ({ method, params }) =>
          method === "Page.lifecycleEvent" && params.name === "load" && params.loaderId === navigation.loaderId,
      );
    }
    return navigation;
  }

  async function evalExpr(label, expression) {
    const { result, exceptionDetails } = await command("Runtime.evaluate", {
      expression: `Promise.resolve(${expression})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) {
      throw new Error(`${label}: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    }
    return result.value;
  }

  async function openTarget(targetName, { clearStorage = true } = {}) {
    const navigation = await navigateUrl(targets[targetName], targetName);
    const doc = responses.find(({ type, loaderId }) => type === "Document" && loaderId === navigation.loaderId);
    const headers = new Headers(doc.response.headers);
    assert.equal(headers.get("cross-origin-opener-policy"), null);
    assert.equal(headers.get("cross-origin-embedder-policy"), null);
    if (clearStorage) {
      const hadStorage = await evalExpr(
        `${targetName}/clearStorage`,
        `(() => { const had = localStorage.length > 0; localStorage.clear(); return had; })()`,
      );
      if (hadStorage) {
        const cleanNav = await navigateUrl(targets[targetName], `${targetName}:clean`);
        const cleanDoc = responses.find(({ type, loaderId }) => type === "Document" && loaderId === cleanNav.loaderId);
        const cleanHeaders = new Headers(cleanDoc.response.headers);
        assert.equal(cleanHeaders.get("cross-origin-opener-policy"), null);
        assert.equal(cleanHeaders.get("cross-origin-embedder-policy"), null);
      }
    }
  }

  async function evaluateOnTarget(targetName, label, expression) {
    await openTarget(targetName);
    const { result, exceptionDetails } = await command("Runtime.evaluate", {
      expression: `Promise.resolve(${expression}).then((out) => ({ isolated: self.crossOriginIsolated, out }))`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) {
      throw new Error(`${targetName}/${label}: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    }
    assert.equal(result.value.isolated, false, `${targetName}: page must not be crossOriginIsolated`);
    const paths = responses.map(({ response }) => new URL(response.url).pathname);
    const usedApi = paths.some((path) => path.startsWith("/api/jobs/"));
    const wasmResponse = responses.find(({ response }) => new URL(response.url).pathname.endsWith(".wasm"));
    if (label === "rejected-recipe") {
      assert.equal(usedApi, false);
      // The first-visit biome map may load WASM. Rejection must never scan.
      assert.equal(await evalExpr(label, "window.__workerLog.scans.length"), 0);
    } else if (targetName === "wasm") {
      assert.equal(usedApi, false, `wasm/${label}: must not call /api/*`);
      assert.equal(wasmResponse?.response.status, 200, `wasm/${label}: .wasm not fetched`);
      assert.match(new Headers(wasmResponse.response.headers).get("content-type") ?? "", /^application\/wasm/);
    } else {
      assert.ok(usedApi, `${targetName}/${label}: expected /api/jobs/* calls`);
      assert.equal(wasmResponse, undefined, `${targetName}/${label}: must not load WASM`);
    }
    return result.value.out;
  }

  for (const runner of ["wasm", "native"]) {
    await openTarget(runner);
    assert.deepEqual(await evalExpr("first visit", `(() => {
      const $ = id => document.getElementById(id);
      return [$("result-inspection-heading").textContent, $("inspection-seed").textContent,
        $("mode").value, $("start-seed").value, $("seed-count").value,
        $("results-body").rows.length, $("export-results").disabled, $("sessions-count").textContent,
        window.__workerLog.scans.length];
    })()`), ["Example seed", "2120", "double", "0", "10000", 0, true, "0", 0]);
    assert.ok(!responses.some(({ response }) => new URL(response.url).pathname.startsWith("/api/jobs/")));
    assert.deepEqual(await evalExpr("example hut measurements", `Array.from(
      document.querySelectorAll(".hut-distance"), el => el.textContent
    )`), ["108.8 / 128 blocks from AFK", "108.8 / 128 blocks from AFK"]);
    await evalExpr("select real match", `window.__driveSearch({
      mode: "quad", target: "spawn", hutRadius: 256, startSeed: "54382", count: "1", inspect: [0]
    })`);
    await evalExpr("edit draft", `(() => {
      const start = document.getElementById("start-seed");
      start.value = "-9007199254754573";
      start.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await openTarget(runner, { clearStorage: false });
    assert.deepEqual(await evalExpr("restored selection and draft", `(() => {
      const $ = id => document.getElementById(id);
      return [$("inspection-seed").textContent, $("inspection-details").hidden,
        $("start-seed").value, $("results-body").rows.length, window.__workerLog.scans.length];
    })()`), ["54382", false, "-9007199254754573", 1, 0]);
  }

  await openTarget("wasm");
  await evalExpr("invalid workspace", 'localStorage.setItem("seedscope.workspace.v1", "broken")');
  await openTarget("wasm", { clearStorage: false });
  assert.deepEqual(await evalExpr("preserve invalid workspace", `(() => {
    const $ = id => document.getElementById(id);
    $("target-spawn").click();
    return [$("inspection-seed").textContent, localStorage.getItem("seedscope.workspace.v1"),
      Boolean($("storage-warning").textContent)];
  })()`), ["2120", "broken", true]);

  async function runScenario(targetName, scenario) {
    const out = await evaluateOnTarget(
      targetName,
      scenario.name,
      `window.__driveSearch(${JSON.stringify(scenario.cfg)})`,
    );
    return normalize(out);
  }

  async function openRecipe() {
    await evalExpr("open recipe", `(() => {
      const $ = id => document.getElementById(id);
      const toggle = $("recipe-toggle");
      if (toggle.getAttribute("aria-expanded") === "false") toggle.click();
      if (!$("add-row").getClientRects().length) throw Error("Recipe did not open");
    })()`);
  }

  for (const width of [1280, 375]) {
    await command("Emulation.setDeviceMetricsOverride", { width, height: 800, mobile: width < 500, deviceScaleFactor: 1 });
    await openTarget("wasm");
    await openRecipe();
    for (const kind of ["patch", "island"]) {
      await evalExpr("area keyboard", `(() => {
        document.getElementById("clear-conditions").click();
        document.getElementById("row-kind").value = "${kind}";
        document.getElementById("add-row").focus();
      })()`);
      for (const type of ["keyDown", "keyUp"]) await command("Input.dispatchKeyEvent", {type, key:" ", code:"Space", windowsVirtualKeyCode:32});
      assert.deepEqual(await evalExpr("area fields", `(() => {
        const row = document.getElementById("condition-rows").lastElementChild;
        const focused = document.activeElement.dataset.key;
        const set = (key, value) => {
          const field = row.querySelector('[data-key="' + key + '"]');
          field.value = value;
          field.dispatchEvent(new Event("input", {bubbles:true}));
        };
        if (row.dataset.kind === "patch") {
          set("biomes", "forest, plains");
          set("scope", "nearby");
          set("radius", 128);
        } else {
          set("minimum", 30);
          set("maximum", 29);
        }
        return [row.dataset.kind, focused, !!row.querySelector(".row-error").textContent,
          row.textContent.includes("257"), row.scrollWidth <= row.clientWidth + 1];
      })()`), [kind, kind === "patch" ? "biomes" : "minimum", true, true, true]);
    }
    await openTarget("wasm");
    await openRecipe();
    await evalExpr("preset", `(() => {
      const $ = id => document.getElementById(id);
      $("preset").value = "villages";
      $("preset").dispatchEvent(new Event("change"));
      if ($("mode").value !== "general" || $("target-spawn").getAttribute("aria-pressed") !== "true" ||
          document.querySelector('[data-key="minimum"]').value !== "3" || !$("restore-run").disabled) throw Error("Preset");
      $("add-row").focus();
    })()`);
    for (const type of ["keyDown", "keyUp"]) await command("Input.dispatchKeyEvent", {type, key:" ", code:"Space", windowsVirtualKeyCode:32});
    assert.deepEqual(await evalExpr("keyboard-row", `(() => {
      const $ = id => document.getElementById(id);
      const rows = $("condition-rows");
      const focused = document.activeElement.dataset.key;
      const step = rows.querySelector('[data-key="step"]');
      step.value = "4";
      step.dispatchEvent(new Event("input", { bubbles:true }));
      const error = rows.lastElementChild.querySelector(".row-error").textContent;
      const warning = rows.lastElementChild.querySelector(".sample-warning").textContent;
      rows.firstElementChild.querySelector("button").click();
      const kept = rows.firstElementChild.querySelector('[data-key="step"]').value;
      const custom = $("preset").value;
      $("preset").value = "villages";
      $("preset").dispatchEvent(new Event("change"));
      return [focused, custom, error.startsWith("Row 2:"), warning.includes("miss"), kept, rows.children.length,
        rows.querySelector('[data-key="minimum"]').value, rows.scrollWidth <= rows.clientWidth + 1];
    })()`), ["biomes", "custom", true, true, "4", 1, "3", true]);
  }
  await command("Emulation.clearDeviceMetricsOverride");
  for (const targetName of ["wasm", "native"]) {
    await openTarget(targetName);
    await openRecipe();
    const areaLink = await evalExpr("share areas", `(async () => {
      window.__fillForm({ target:"custom", x:"-0.1875", z:"-0.0625", dimension:"nether", mode:"general",
        startSeed:"945", count:1, conditions:[
          {kind:"patch", biomes:"snowy_beach, snowy_plains", scope:"target", minimum:11},
          {kind:"patch", biomes:"snowy_plains", scope:"nearby", radius:127, minimum:5},
          {kind:"island", minimum:29, maximum:30}
        ] });
      const radii = document.querySelectorAll('[data-kind="patch"] [data-key="radius"]');
      if (radii[0].getClientRects().length || !radii[1].getClientRects().length) throw Error("Patch radius visibility");
      document.getElementById("share-recipe").click();
      await new Promise(resolve => setTimeout(resolve, 50));
      return window.__copied.at(-1);
    })()`);
    const areas = JSON.parse(new URL(areaLink).searchParams.get("conditions_v1"));
    assert.equal(areas[0].radius, undefined);
    assert.equal(areas[1].radius, 127);
    await navigateUrl(areaLink);
    assert.deepEqual(await evalExpr("accepted areas", `(async () => {
      const $ = id => document.getElementById(id);
      $("start-search").click();
      await window.__waitSettled();
      $("clear-conditions").click();
      const out = await window.__snapshot([0]);
      const measurements = $("inspection-areas");
      for (let i = 0; i < 100 && !measurements.textContent.includes("7,484"); i++)
        await new Promise(resolve => setTimeout(resolve, 30));
      if (measurements.hidden || !measurements.textContent.includes("7,484 blocks") ||
          !measurements.textContent.includes("29.23 chunk equivalents")) throw Error(measurements.textContent);
      $("restore-run").click();
      return [out.rows[0][0], ...[out.inspections[0].recipe, out.csv.text].map(text =>
        /snowy_beach.*127.*29–30/.test(text)), $("condition-rows").children.length, $("draft-status").textContent];
    })()`), ["945", true, true, 3, ""]);
    await openTarget(targetName, {clearStorage:false});
    assert.equal(await evalExpr("saved island", `document.querySelector('[data-key="maximum"]')?.value`), "30");
    await evalExpr("restored area measurements", `(async () => {
      const panel = document.getElementById("inspection-areas");
      document.querySelector(".inspect-result").click();
      for (let i = 0; i < 100 && !panel.textContent.includes("7,484"); i++)
        await new Promise(resolve => setTimeout(resolve, 30));
      if (!/1. Target patch · 2,994 blocks.*2. Largest observed nearby patch · at least 1,401 blocks.*3. Island estimate · 7,484/.test(panel.textContent))
        throw Error(panel.textContent);
    })()`);
    await evalExpr("edge patch", `(async () => {
      document.getElementById("favorite-selected").click();
      window.__fillForm({target:"spawn", version:"1.21.1", mode:"general", startSeed:"0", count:1,
        conditions:[{kind:"patch", biomes:"forest", scope:"target", minimum:128}]});
      document.getElementById("start-search").click();
      await window.__waitSettled();
      const result = document.querySelector(".inspect-result");
      const favorite = document.querySelector(".inspect-favorite");
      result.click();
      favorite.click();
      result.click();
      const panel = document.getElementById("inspection-areas");
      for (let i = 0; i < 100 && !panel.textContent.includes("at least"); i++)
        await new Promise(resolve => setTimeout(resolve, 30));
      if (!/at least 32,\\d{3} blocks/.test(panel.textContent) || panel.textContent.includes("Island estimate"))
        throw Error(panel.textContent);
      favorite.click();
      for (let i = 0; i < 100 && !panel.textContent.includes("7,484"); i++)
        await new Promise(resolve => setTimeout(resolve, 30));
      if (!panel.textContent.includes("7,484 blocks")) throw Error(panel.textContent);
    })()`);
    await openTarget(targetName);
    const repeated = await evalExpr("share repeated", `(async () => {
      window.__fillForm({ target: "custom", x: "500", z: "490", dimension: "nether", mode: "general",
        startSeed: "257", count: 1, conditions: [
          {kind:"nearby", biomes:"plains", radius:85},
          {kind:"nearby", biomes:"ocean", rule:"none", radius:4, shape:"square", y:80, step:4},
        ] });
      document.getElementById("share-recipe").click();
      await new Promise(resolve => setTimeout(resolve, 50));
      return window.__copied.at(-1);
    })()`);
    assert.equal(JSON.parse(new URL(repeated).searchParams.get("conditions_v1")).length, 2);
    await navigateUrl(repeated);
    const accepted = await evalExpr("run repeated", `(async () => {
      const $ = id => document.getElementById(id);
      $("start-search").click();
      await window.__waitSettled();
      $("clear-conditions").click();
      const out = await window.__snapshot([0]);
      $("favorite-selected").click();
      $("restore-run").click();
      return [out.rows[0][0], out.inspections[0].recipe, out.csv.text, $("condition-rows").children.length, $("draft-status").textContent];
    })()`);
    assert.equal(accepted[0], "257");
    for (const value of accepted.slice(1,3)) assert.match(value, /any plains within 85 .*none ocean within 4 .*Y=80 .*square, step 4, sampled/);
    assert.deepEqual(accepted.slice(3), [2, ""]);
    await openTarget(targetName, {clearStorage:false});
    assert.match(await evalExpr("saved repeated", `(() => {
      document.querySelector(".inspect-favorite").click();
      return document.getElementById("inspection-recipe").textContent;
    })()`), /any plains .*none ocean/);
    await openTarget(targetName);
    assert.match(await evalExpr("invalid AFK share", `(() => {
      const $ = id => document.getElementById(id);
      $("mode").value = "double";
      $("version").value = "1.21.1";
      $("center-biome").value = "pale_garden";
      $("share-recipe").click();
      return $("engine-notice").textContent;
    })()`), /supported AFK biome/);
    for (const query of ["target_x=4", "target_x=4&target_z=5&target_dimension=end", "target=estimated_spawn&target_x=4&target_z=5"]) {
      const invalid = new URL(targets[targetName]);
      for (const [key,value] of new URLSearchParams(query)) invalid.searchParams.set(key,value);
      await navigateUrl(invalid.href);
      assert.ok(await evalExpr("invalid target", '!!document.getElementById("recipe-error").textContent'));
    }
    const legacy = new URL(targets[targetName]);
    legacy.searchParams.set("nearby_biome", "plains");
    legacy.searchParams.set("nearby_biome_radius", "85");
    await navigateUrl(legacy.href);
    assert.equal(await evalExpr("legacy", `document.querySelector('[data-key="step"]').value`), "1");
    for (const [key, value] of [["conditions_v2","[]"],["conditions_v1","{"],["conditions_v1","[]"]]) {
      const bad = new URL(key === "conditions_v1" && value === "[]" ? legacy.href : targets[targetName]);
      bad.searchParams.set(key, value);
      await navigateUrl(bad.href);
      assert.ok(await evalExpr("malformed", `!!document.getElementById("recipe-error").textContent &&
        document.getElementById("results-body").rows.length === 0`));
    }
  }
  const seen = new Map();
  for (const scenario of scenarios) {
    const outputs = {};
    for (const targetName of Object.keys(targets)) {
      outputs[targetName] = await runScenario(targetName, scenario);
    }
    scenario.expect(outputs.wasm);
    assert.deepEqual(outputs.native, outputs.wasm, `${scenario.name}: WASM UI output differs from native /app/`);
    assert.deepEqual(outputs["static-api"], outputs.wasm, `${scenario.name}: ?api= UI output differs from WASM UI`);
    seen.set(scenario.name, outputs.wasm);
    console.log(`ok ${scenario.name} (${outputs.wasm.rows.length} matches)`);
  }

  await openTarget("wasm");
  const generalLink = await evalExpr("general-share", `(async () => {
    const $ = (id) => document.getElementById(id);
    window.__fillForm({ mode: "general", target: "origin", count: "1", startSeed: "0" });
    $("start-search").click();
    if (!$("engine-notice").textContent.includes("at least one")) throw new Error("Empty general search accepted");
    await window.__driveSearch(${JSON.stringify(generalCfg)});
    $("favorite-selected").click();
    $("share-recipe").click();
    await new Promise(resolve => setTimeout(resolve, 50));
    return window.__copied.at(-1);
  })()`);
  assert.match(generalLink, /mode=general/);
  assert.doesNotMatch(generalLink, /spawn_radius|hut_radius|center_biome/);
  await openTarget("wasm", { clearStorage: false });
  const restoredGeneral = await evalExpr("general-restore", `(() => {
    const $ = (id) => document.getElementById(id);
    return ["results-body", "favorites-body"].map(id => [...$(id).rows[0].cells].slice(0, 3).map(cell => cell.textContent));
  })()`);
  for (const row of restoredGeneral) assert.deepEqual(row, [generalCfg.startSeed, "-168", "152"]);
  await navigateUrl(generalLink);
  assert.equal(await evalExpr("general-hydrate", `document.getElementById("hut-fields").hidden &&
    document.querySelector('[data-key="radius"]').value === "64"`), true);

  const denseCfg = { mode: "general", target: "origin", threads: 1, startSeed: "0", count: "500",
    minVillages: "1", villageRadius: "1024" };
  const dense = JSON.stringify(denseCfg);
  const denseReference = await evaluateOnTarget("wasm", "dense-general", `window.__driveSearch(${dense})`);
  assert.ok(denseReference.rows.length >= 250);
  for (const target of ["wasm", "native"]) {
    const paused = await evaluateOnTarget(target, "dense-general-pause", `window.__drivePauseContinue(${dense}, 1)`);
    assert.ok(paused.pauses[0].pausedScanned > 0 && paused.pauses[0].pausedScanned < 500);
    assert.deepEqual(paused.out.rows, denseReference.rows);
    const replaced = await evaluateOnTarget(target, "dense-general-cancel",
      `window.__driveCancelWithNewSearch(${dense}, ${JSON.stringify(generalCfg)})`);
    assert.deepEqual(replaced.out.rows, seen.get("general-village").rows);
    assert.ok(replaced.secondElapsedMs < 5000);
    console.log(`ok dense-general-${target} (${paused.out.rows.length} rows, pause ${paused.pauses[0].pauseMs.toFixed(1)} ms, cancel through replacement completion ${replaced.secondElapsedMs.toFixed(1)} ms)`);
  }

  // Pausing a larger range at any batch boundary must not change results: 60000 is a prefix of 120000.
  const prefix = seen.get("three-batches-16-threads").rows.filter(([seed]) => BigInt(seed) < 60000n);
  assert.deepEqual(prefix, seen.get("two-batches-1-thread").rows, "thread count / range length must not change results");

  // Task 2.3: Live incremental progress & strictly ordered live results in WASM worker pool.
  const liveCfg = { target: "origin", mode: "double", threads: 4, startSeed: "0", count: "200000" };
  const live = await evaluateOnTarget("wasm", "live-progress", `window.__driveLiveProgress(${JSON.stringify(liveCfg)})`);
  const intermediate = live.samples.filter((n) => n > 0 && n < 200000);
  assert.ok(
    intermediate.length >= 6,
    `expected fine-grained live progress updates, got ${JSON.stringify(live.samples)}`,
  );
  assert.ok(
    intermediate.some((n) => n < 50000),
    `expected sub-50k live progress before first native-sized batch, got ${JSON.stringify(live.samples)}`,
  );
  assert.equal(live.outOfOrder, false, "live rows must always arrive in strictly ascending seed order");
  assert.equal(live.out.scanned, (200000).toLocaleString());
  console.log(`ok live-progress (${intermediate.length} intermediate ticks, ${live.out.rows.length} ordered matches)`);

  // Task 2.3: Pause/Continue at exact seed boundaries matches uninterrupted run (WASM origin, WASM > 2^53, native HTTP).
  const pausedWasm = await evaluateOnTarget(
    "wasm",
    "pause-continue-wasm",
    `window.__drivePauseContinue(${JSON.stringify(liveCfg)}, 2)`,
  );
  assert.ok(pausedWasm.pauses.length >= 1, "expected at least one pause before completion");
  for (const pause of pausedWasm.pauses) {
    assert.ok(pause.pausedScanned > 0 && pause.pausedScanned < 200000, `expected mid-scan pause, got ${pause.pausedScanned}`);
    assert.equal(pause.toggleText, "Continue");
    assert.equal(pause.toggleHidden, false);
    assert.equal(pause.statusText, "Search paused");
    assert.equal(pause.afterWaitScanned, pause.pausedScanned, "paused scan must emit zero stale progress updates");
    assert.equal(pause.afterWaitRows, pause.pausedRows, "paused scan must emit zero stale result rows");
    assert.equal(
      pause.firstResumedStart,
      String(pause.pausedScanned),
      "Continue must resume from the exact next unchecked seed boundary with zero skips or overlap",
    );
  }
  assert.ok(pausedWasm.cancelCount >= 1, "Pause on WASM must send cancel message to active workers");
  assert.deepEqual(
    pausedWasm.out.rows,
    live.out.rows,
    "WASM Pause/Continue must match uninterrupted run with zero skips or duplicates",
  );
  assert.deepEqual(pausedWasm.out.csv, live.out.csv, "WASM Pause/Continue CSV must match uninterrupted run");
  console.log(
    `ok pause-continue-wasm (${pausedWasm.pauses.map((p) => p.pausedScanned).join(" -> ")} / 200000, ${pausedWasm.out.rows.length} exact matches)`,
  );

  // Rapid 0ms Pause -> immediate Continue (no idle delay between Stop and Continue).
  const rapidPaused = await evaluateOnTarget(
    "wasm",
    "pause-continue-rapid",
    `window.__drivePauseContinue(${JSON.stringify(liveCfg)}, 2, 0)`,
  );
  assert.ok(rapidPaused.pauses.length >= 1, "expected mid-scan pause in rapid Pause/Continue");
  assert.equal(rapidPaused.pauses[0].firstResumedStart, String(rapidPaused.pauses[0].pausedScanned));
  assert.deepEqual(rapidPaused.out.rows, live.out.rows, "Rapid 0ms Pause/Continue must match uninterrupted run");
  console.log(`ok pause-continue-rapid (${rapidPaused.pauses.map((p) => p.pausedScanned).join(" -> ")} / 200000)`);

  const bigCfg = { target: "origin", mode: "double", threads: 4, startSeed: "9007199254740992", count: "160000" };
  const bigUninterrupted = await evaluateOnTarget("wasm", "big-uninterrupted", `window.__driveSearch(${JSON.stringify(bigCfg)})`);
  const bigPaused = await evaluateOnTarget("wasm", "pause-continue-64bit", `window.__drivePauseContinue(${JSON.stringify(bigCfg)}, 2)`);
  assert.ok(bigPaused.pauses.length >= 1, "expected mid-scan pause on > 2^53 range");
  assert.ok(bigPaused.pauses[0].pausedScanned > 0 && bigPaused.pauses[0].pausedScanned < 160000);
  assert.equal(
    bigPaused.pauses[0].firstResumedStart,
    (9007199254740992n + BigInt(bigPaused.pauses[0].pausedScanned)).toString(),
    "Continue above 2^53 must resume at the exact BigInt seed boundary",
  );
  assert.deepEqual(bigPaused.out.rows, bigUninterrupted.rows, "WASM > 2^53 Pause/Continue must preserve exact i64 boundaries");
  console.log(`ok pause-continue-64bit (${bigPaused.out.rows.length} exact matches above 2^53)`);

  const httpPauseCfg = { target: "origin", mode: "double", threads: 4, startSeed: "0", count: "200000" };
  const httpPaused = await evaluateOnTarget("native", "pause-continue-native", `window.__drivePauseContinue(${JSON.stringify(httpPauseCfg)}, 1)`);
  assert.ok(httpPaused.pauses.length >= 1, "expected mid-scan pause on native /app/");
  assert.ok(httpPaused.pauses[0].pausedScanned > 0 && httpPaused.pauses[0].pausedScanned < 200000);
  assert.equal(httpPaused.pauses[0].afterWaitScanned, httpPaused.pauses[0].pausedScanned);
  assert.deepEqual(httpPaused.out.rows, live.out.rows, "native /app/ Pause/Continue must match uninterrupted run");
  console.log(`ok pause-continue-native (${httpPaused.pauses[0].pausedScanned} / 200000, ${httpPaused.out.rows.length} exact matches)`);

  // Task 2.3: Immediate cancellation when starting a new Search while a scan is actively running or starting up.
  const hugeWasmCfg = { target: "origin", mode: "double", threads: 4, startSeed: "0", count: "2000000" };
  const replacementCfg = { target: "origin", mode: "double", threads: 1, startSeed: "-9007199254754573", count: "1" };
  const cancelledWasm = await evaluateOnTarget(
    "wasm",
    "cancel-new-search-wasm",
    `window.__driveCancelWithNewSearch(${JSON.stringify(hugeWasmCfg)}, ${JSON.stringify(replacementCfg)}, true)`,
  );
  assert.equal(cancelledWasm.searchEnabledWhileRunning, true, "Search button must stay enabled while running to allow immediate new search");
  assert.ok(cancelledWasm.cancelCount >= 1, "Starting a new search must cancel active WASM workers");
  assert.ok(
    cancelledWasm.secondElapsedMs < 5000,
    `Replacement search should finish promptly without waiting for cancelled 2M scan (took ${cancelledWasm.secondElapsedMs.toFixed(0)}ms)`,
  );
  assert.deepEqual(
    cancelledWasm.out.rows.map(([seed]) => seed),
    ["-9007199254754573"],
    "Cancelled WASM job must not leak stale rows into replacement search",
  );
  assert.equal(cancelledWasm.out.scanned, "1", "Cancelled WASM job must not leak stale progress");
  assert.equal(cancelledWasm.out.progress, "100.0%");
  for (const workerStat of cancelledWasm.perWorkerCancel) {
    assert.ok(
      workerStat.progress <= 2,
      `Expected cancelled worker ${workerStat.workerId} to stop promptly (<= 2 in-flight sub-chunks), saw ${workerStat.progress}`,
    );
  }
  console.log(
    `ok cancel-new-search-wasm (replacement done in ${cancelledWasm.secondElapsedMs.toFixed(0)}ms, ${cancelledWasm.cancelCount} worker cancels)`,
  );

  // Replace immediately during startup (before first progress arrives).
  const cancelledStartup = await evaluateOnTarget(
    "wasm",
    "cancel-startup-wasm",
    `window.__driveCancelWithNewSearch(${JSON.stringify(hugeWasmCfg)}, ${JSON.stringify(replacementCfg)}, false)`,
  );
  assert.deepEqual(cancelledStartup.out.rows.map(([seed]) => seed), ["-9007199254754573"]);
  assert.equal(cancelledStartup.out.scanned, "1");
  console.log(`ok cancel-startup-wasm (replacement done in ${cancelledStartup.secondElapsedMs.toFixed(0)}ms)`);

  // Regression test: late init failure from an abandoned 3-worker startup must not terminate/hang a 1-worker replacement.
  const isolatedInit = await evaluateOnTarget("wasm", "abandoned-init-isolation", "window.__testAbandonedInitIsolation()");
  assert.deepEqual(isolatedInit, { r1Aborted: true, r2Aborted: false, run2Done: true, seeds: ["2120"] });
  console.log("ok abandoned-init-isolation (late unused worker init failure did not disrupt replacement)");

  const hugeNativeCfg = { target: "origin", mode: "double", threads: 4, startSeed: "0", count: "500000" };
  const cancelledNative = await evaluateOnTarget(
    "native",
    "cancel-new-search-native",
    `window.__driveCancelWithNewSearch(${JSON.stringify(hugeNativeCfg)}, ${JSON.stringify(replacementCfg)}, true)`,
  );
  assert.equal(cancelledNative.searchEnabledWhileRunning, true, "Search button must stay enabled while running on native /app/");
  assert.deepEqual(
    cancelledNative.out.rows.map(([seed]) => seed),
    ["-9007199254754573"],
    "Cancelled native job must not leak stale rows into replacement search",
  );
  assert.equal(cancelledNative.out.scanned, "1");
  console.log(`ok cancel-new-search-native (replacement done in ${cancelledNative.secondElapsedMs.toFixed(0)}ms)`);

  // Shareable recipe URL roundtrip: copy link with exact 64-bit seed + all filters + max_results + max_time,
  // and verify URL hydration takes strict precedence over a stored session in localStorage!
  await openTarget("wasm");
  // First seed localStorage with a completed session so URL precedence is verified against real persisted data.
  await evalExpr(
    "seed-stored-session-for-url-precedence",
    `window.__driveSearch({ target: "origin", mode: "double", startSeed: "0", count: "10000" })`,
  );
  const shareUrl = await evalExpr("build-share-url", `(async () => {
    window.__fillForm({
      target: "custom", dimension: "nether", x: "500", z: "490", version: "1.21.1", mode: "double",
      spawnRadius: 16, hutRadius: 128, targetBiome: "swamp", centerBiome: "swamp",
      nearbyBiome: "plains", nearbyRadius: "85", minVillages: "1", villageRadius: "904",
      structure: "pillager_outpost", minStructures: "1", structureRadius: "389",
      clusterStructure: "village", clusterCount: "2", clusterRadius: "273", clusterSearchRadius: "1601",
      minBiomes: "2", biomeDiversityRadius: "85", maxResults: "5", maxTime: "30",
      startSeed: "-9007199254754573", count: "25",
    });
    document.getElementById("share-recipe").click();
    await new Promise((r) => setTimeout(r, 50));
    return { notice: document.getElementById("engine-notice").textContent, url: window.__copied.at(-1) };
  })()`);
  assert.equal(shareUrl.notice, "Recipe link copied to clipboard.");
  assert.ok(shareUrl.url.includes("start_seed=-9007199254754573"), shareUrl.url);
  assert.ok(shareUrl.url.includes("max_results=5"), shareUrl.url);
  assert.ok(shareUrl.url.includes("max_time=30"), shareUrl.url);
  await navigateUrl(shareUrl.url, "share-url-hydration");
  const hydrated = await evalExpr("read-hydrated-url", `({
    version: document.getElementById("version").value,
    mode: document.getElementById("mode").value,
    customPressed: document.getElementById("target-custom").getAttribute("aria-pressed"),
    dimension: document.getElementById("target-dimension").value,
    x: document.getElementById("target-x").value,
    z: document.getElementById("target-z").value,
    spawnRadius: document.getElementById("spawn-radius").value,
    centerBiome: document.getElementById("center-biome").value,
    rows: [...document.querySelectorAll("#condition-rows fieldset")].map(row => ({
      kind: row.dataset.kind,
      ...Object.fromEntries([...row.querySelectorAll("[data-key]")].map(el => [el.dataset.key, el.value]))
    })),
    maxResults: document.getElementById("max-results").value,
    maxTime: document.getElementById("max-time").value,
    startSeed: document.getElementById("start-seed").value,
    count: document.getElementById("seed-count").value,
    conditionCount: document.getElementById("overworld-count").textContent,
    activeRows: document.getElementById("results-body").rows.length,
    savedSessionsCount: document.getElementById("sessions-count").textContent,
  })`);
  assert.deepEqual(hydrated, {
    version: "1.21.1",
    mode: "double",
    customPressed: "true",
    dimension: "nether",
    x: "500",
    z: "490",
    spawnRadius: "16",
    centerBiome: "swamp",
    rows: [
      {kind:"target",biomes:"swamp",rule:"any",y:"64"},
      {kind:"nearby",biomes:"plains",rule:"any",y:"64",step:"1",radius:"85",shape:"circle"},
      {kind:"count",structure:"village",minimum:"1",radius:"904"},
      {kind:"count",structure:"pillager_outpost",minimum:"1",radius:"389"},
      {kind:"cluster",structure:"village",minimum:"2",cluster_radius:"273",radius:"1601"},
      {kind:"diversity",minimum:"2",y:"64",step:"1",radius:"85",shape:"circle"},
    ],
    maxResults: "5",
    maxTime: "30",
    startSeed: "-9007199254754573",
    count: "25",
    conditionCount: "6 conditions",
    activeRows: 0,
    savedSessionsCount: "1",
  });
  console.log("ok shareable-recipe-url (exact 64-bit seed, filters, max_results, max_time, and URL precedence over stored session)");

  // Browser favorites: star from results table + inspection panel, filter, persist across reload, inspect, copy, CSV export, remove, clear.
  for (const targetName of ["wasm", "native"]) {
    await openTarget(targetName);
    const favSetup = await evalExpr(`${targetName}/favorites-setup`, `(async () => {
      const $ = (id) => document.getElementById(id);
      await window.__driveSearch({ target: "origin", mode: "double", startSeed: "0", count: "10000" });
      // Star first match (2120) from table, star second match (2142) from inspection panel
      const tableStars = [...$("results-body").querySelectorAll(".favorite-result")];
      tableStars[0].click();
      document.querySelectorAll(".inspect-result")[1].click();
      $("favorite-selected").click();
      const selectedPressed = $("favorite-selected").getAttribute("aria-pressed");
      const tableSecondPressed = tableStars[1].getAttribute("aria-pressed");
      // Active results "Starred only" filter
      $("filter-favorites").click();
      const visibleAfterFilter = [...$("results-body").rows].filter((r) => !r.hidden).map((r) => r.cells[0].textContent);
      $("filter-favorites").click();
      // Also run exact negative 64-bit seed and star it
      await window.__driveSearch({ target: "origin", mode: "double", startSeed: "-9007199254754573", count: "1" });
      $("results-body").querySelector(".favorite-result").click();
      return {
        selectedPressed,
        tableSecondPressed,
        visibleAfterFilter,
        favCount: $("favorites-count").textContent,
      };
    })()`);
    assert.equal(favSetup.selectedPressed, "true");
    assert.equal(favSetup.tableSecondPressed, "true");
    assert.deepEqual(favSetup.visibleAfterFilter, ["2120", "2142"]);
    assert.equal(favSetup.favCount, "3");

    // Reload WITHOUT clearing localStorage and verify favorites persistence + inspect + filter + copy + CSV + remove + clear.
    await openTarget(targetName, { clearStorage: false });
    const favAfterReload = await evalExpr(`${targetName}/favorites-reload`, `(async () => {
      const $ = (id) => document.getElementById(id);
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const allFavSeeds = [...$("favorites-body").rows].map((r) => r.cells[0].textContent);
      // Filter favorites by exact 64-bit seed substring
      $("favorites-filter").value = "-9007199254754573";
      $("favorites-filter").dispatchEvent(new Event("input", { bubbles: true }));
      const filteredSeeds = [...$("favorites-body").rows].map((r) => r.cells[0].textContent);
      // Inspect saved favorite directly
      $("favorites-body").querySelector(".inspect-favorite").click();
      const inspectedSeed = $("inspection-seed").textContent;
      const inspectedRecipe = $("inspection-recipe").textContent;
      const inspectedFavPressed = $("favorite-selected").getAttribute("aria-pressed");
      // Clear filter, copy all favorite seeds, export CSV
      $("favorites-filter").value = "";
      $("favorites-filter").dispatchEvent(new Event("input", { bubbles: true }));
      $("copy-favorites").click();
      await sleep(50);
      const copiedSeeds = window.__copied.at(-1);
      $("export-favorites").click();
      const dl = window.__downloads.at(-1);
      const csvText = await dl.blob.text();
      // Remove middle favorite (2142) individually
      $("favorites-body").querySelectorAll(".remove-favorite")[1].click();
      const afterRemove = [...$("favorites-body").rows].map((r) => r.cells[0].textContent);
      return {
        allFavSeeds,
        filteredSeeds,
        inspectedSeed,
        inspectedRecipe,
        inspectedFavPressed,
        copiedSeeds,
        csvFilename: dl.download,
        csvText,
        afterRemove,
      };
    })()`);
    assert.deepEqual(favAfterReload.allFavSeeds, ["2120", "2142", "-9007199254754573"]);
    assert.deepEqual(favAfterReload.filteredSeeds, ["-9007199254754573"]);
    assert.equal(favAfterReload.inspectedSeed, "-9007199254754573");
    assert.match(favAfterReload.inspectedRecipe, /Java Edition 1\.21\.4 Overworld · Double witch huts/);
    assert.equal(favAfterReload.inspectedFavPressed, "true");
    assert.equal(favAfterReload.copiedSeeds, "2120\n2142\n-9007199254754573");
    assert.equal(favAfterReload.csvFilename, "seedscope-favorites.csv");
    assert.ok(favAfterReload.csvText.startsWith("seed,version,mode,afk_x,afk_z,huts,recipe\n"));
    assert.ok(favAfterReload.csvText.includes("\n-9007199254754573,1.21.4,double,"));
    assert.deepEqual(favAfterReload.afterRemove, ["2120", "-9007199254754573"]);

    // Verify individual removal persisted across reload, then clear all favorites
    await openTarget(targetName, { clearStorage: false });
    const favCleared = await evalExpr(`${targetName}/favorites-clear`, `(() => {
      const $ = (id) => document.getElementById(id);
      const beforeClear = [...$("favorites-body").rows].map((r) => r.cells[0].textContent);
      $("clear-favorites").click();
      return {
        beforeClear,
        afterClearCount: $("favorites-count").textContent,
        emptyHidden: $("favorites-empty").hidden,
      };
    })()`);
    assert.deepEqual(favCleared.beforeClear, ["2120", "-9007199254754573"]);
    assert.equal(favCleared.afterClearCount, "0");
    assert.equal(favCleared.emptyHidden, false);
    console.log(`ok favorites-${targetName} (star/unstar, filter, reload persistence, inspect, copy, CSV, remove, clear)`);
  }

  // Persistent saved sessions: pause WASM >2^53 search, reload page, verify exact state restored, Continue to completion with zero skips/duplicates!
  await openTarget("wasm");
  const pausedBeforeReload = await evalExpr("session-pause-before-reload", `(async () => {
    const $ = (id) => document.getElementById(id);
    const parseNum = (s) => Number(s.replace(/[^0-9]/g, ""));
    window.__fillForm(${JSON.stringify(bigCfg)});
    $("start-search").click();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { obs.disconnect(); reject(new Error("Timed out waiting for progress")); }, 30000);
      const check = () => {
        const scanned = parseNum($("scanned-label").textContent);
        if (!window.__isRunning() || (scanned > 0 && scanned < 160000)) {
          clearTimeout(timer);
          obs.disconnect();
          resolve();
        }
      };
      const obs = new MutationObserver(check);
      obs.observe($("scanned-label"), { childList: true, characterData: true, subtree: true });
      obs.observe($("results"), { attributes: true, attributeFilter: ["aria-busy"] });
      check();
    });
    if (window.__isRunning()) {
      $("toggle-search").click();
      await window.__waitSettled(30000);
    }
    return {
      pausedScanned: parseNum($("scanned-label").textContent),
      pausedRows: [...$("results-body").rows].map((row) => [...row.cells].slice(0, 4).map((c) => c.textContent)),
      toggleText: $("toggle-search").textContent,
      toggleHidden: $("toggle-search").hidden,
    };
  })()`);
  assert.ok(
    pausedBeforeReload.pausedScanned > 0 && pausedBeforeReload.pausedScanned < 160000,
    `expected mid-scan pause before reload, got ${pausedBeforeReload.pausedScanned}`,
  );
  assert.equal(pausedBeforeReload.toggleText, "Continue");
  assert.equal(pausedBeforeReload.toggleHidden, false);

  // Reload page without clearing localStorage, verify restoration, then click Continue!
  await openTarget("wasm", { clearStorage: false });
  const resumedAfterReload = await evalExpr("session-resume-after-reload", `(async () => {
    const $ = (id) => document.getElementById(id);
    const parseNum = (s) => Number(s.replace(/[^0-9]/g, ""));
    const restored = {
      startSeed: $("start-seed").value,
      count: $("seed-count").value,
      scanned: parseNum($("scanned-label").textContent),
      rows: [...$("results-body").rows].map((row) => [...row.cells].slice(0, 4).map((c) => c.textContent)),
      toggleText: $("toggle-search").textContent,
      toggleHidden: $("toggle-search").hidden,
      resultsStatus: $("results-status").textContent,
      sessionsCount: $("sessions-count").textContent,
    };
    const scanIdx = window.__workerLog.scans.length;
    $("toggle-search").click();
    await window.__waitSettled();
    const firstResumed = window.__workerLog.scans.slice(scanIdx).find((s) => s.taskId === 0);
    const out = await window.__snapshot([0]);
    return { restored, firstResumedStart: firstResumed ? firstResumed.startSeed : null, out };
  })()`);
  assert.equal(resumedAfterReload.restored.startSeed, "9007199254740992");
  assert.equal(resumedAfterReload.restored.count, "160000");
  assert.equal(resumedAfterReload.restored.scanned, pausedBeforeReload.pausedScanned);
  assert.deepEqual(resumedAfterReload.restored.rows, pausedBeforeReload.pausedRows);
  assert.equal(resumedAfterReload.restored.toggleText, "Continue");
  assert.equal(resumedAfterReload.restored.toggleHidden, false);
  assert.equal(resumedAfterReload.restored.resultsStatus, "Search paused");
  assert.equal(resumedAfterReload.restored.sessionsCount, "1");
  assert.equal(
    resumedAfterReload.firstResumedStart,
    (9007199254740992n + BigInt(pausedBeforeReload.pausedScanned)).toString(),
    "Reloaded Continue must resume at exact BigInt seed boundary",
  );
  assert.deepEqual(
    resumedAfterReload.out.rows,
    bigUninterrupted.rows,
    "Reload + Continue on >2^53 WASM search must match uninterrupted run with zero skips or duplicates",
  );

  // Reload again after completion and verify completed session revisits exact 64-bit matches + saved sessions load/delete
  await openTarget("wasm", { clearStorage: false });
  const completedReloaded = await evalExpr("session-completed-reload", `(async () => {
    const $ = (id) => document.getElementById(id);
    const restoredComplete = {
      status: $("results-status").textContent,
      toggleHidden: $("toggle-search").hidden,
      rows: [...$("results-body").rows].map((row) => [...row.cells].slice(0, 4).map((c) => c.textContent)),
    };
    // Run a second distinct search so 2 sessions exist, then load the first session back from Saved sessions
    await window.__driveSearch({ target: "origin", mode: "double", startSeed: "-9007199254754573", count: "1" });
    const countWithTwo = $("sessions-count").textContent;
    $("sessions-list").querySelectorAll(".load-session")[1].click();
    const reloadedFirstRows = [...$("results-body").rows].map((row) => [...row.cells].slice(0, 4).map((c) => c.textContent));
    return { restoredComplete, countWithTwo, reloadedFirstRows };
  })()`);
  assert.equal(completedReloaded.restoredComplete.status, "Search complete");
  assert.equal(completedReloaded.restoredComplete.toggleHidden, true);
  assert.deepEqual(completedReloaded.restoredComplete.rows, bigUninterrupted.rows);
  assert.equal(completedReloaded.countWithTwo, "2");
  assert.deepEqual(completedReloaded.reloadedFirstRows, bigUninterrupted.rows);
  // A view sort must never truncate exact i64 seeds or change session/CSV order.
  const sortedView = await evalExpr("sort and filter exact seeds", `(async () => {
    const $ = id => document.getElementById(id);
    const sort = document.querySelector('[data-sort="seed"]');
    sort.click();
    sort.click();
    const rows = Array.from($("results-body").rows);
    const seeds = rows.map(row => row.cells[0].textContent);
    rows[0].querySelector(".inspect-result").click();
    $("next-match").click();
    const inspected = $("inspection-seed").textContent;
    $("match-query").value = seeds[0];
    $("match-query").dispatchEvent(new Event("input"));
    const visible = rows.filter(row => !row.hidden).length;
    $("export-results").click();
    const csv = await window.__downloads.at(-1).blob.text();
    return { seeds, inspected, visible, csv };
  })()`);
  assert.deepEqual(sortedView.seeds, bigUninterrupted.rows.map(row => row[0]).reverse());
  assert.equal(sortedView.inspected, sortedView.seeds[1]);
  assert.equal(sortedView.visible, 1);
  assert.deepEqual(sortedView.csv.trimEnd().split("\n").slice(1).map(row => row.split(",")[0]), [...sortedView.seeds].reverse());
  console.log(`ok saved-session-reload-resume (paused at ${pausedBeforeReload.pausedScanned}/160000 -> reloaded -> resumed exact ${bigUninterrupted.rows.length} >2^53 matches)`);

  // Optional scan time limit (max_time): validation + clean stop without stale worker chunks across WASM, native /app/, and static ?api=
  for (const targetName of Object.keys(targets)) {
    await openTarget(targetName);
    const timeLimitOut = await evalExpr(`${targetName}/max-time-limit`, `(async () => {
      const $ = (id) => document.getElementById(id);
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const parseNum = (s) => Number(s.replace(/[^0-9]/g, ""));
      // Invalid max_time validation check
      window.__fillForm({ target: "origin", mode: "double", startSeed: "0", count: "100", maxTime: "3601" });
      $("start-search").click();
      const invalidNotice = $("engine-notice").textContent;
      // Valid 1-second time limit on an estimated-spawn scan (takes >10s unbounded on both WASM and native)
      const startedAt = performance.now();
      window.__fillForm({ target: "spawn", mode: "double", threads: 2, startSeed: "0", count: "200000", maxTime: "1" });
      $("start-search").click();
      await window.__waitSettled(20000);
      const elapsedMs = performance.now() - startedAt;
      const scannedAtStop = parseNum($("scanned-label").textContent);
      const rowsAtStop = $("results-body").rows.length;
      const notice = $("engine-notice").textContent;
      const resultsStatus = $("results-status").textContent;
      const toggleHidden = $("toggle-search").hidden;
      await sleep(250);
      return {
        invalidNotice,
        elapsedMs,
        scannedAtStop,
        afterWaitScanned: parseNum($("scanned-label").textContent),
        rowsAtStop,
        afterWaitRows: $("results-body").rows.length,
        notice,
        resultsStatus,
        toggleHidden,
        cancelCount: window.__workerLog.cancels.length,
      };
    })()`);
    assert.equal(timeLimitOut.invalidNotice, "Enter a max time limit from 1 to 3600 seconds.");
    assert.equal(timeLimitOut.resultsStatus, "Search complete");
    assert.equal(timeLimitOut.toggleHidden, true);
    assert.match(timeLimitOut.notice, /Reached time limit of 1s after scanning [\d,]+ of 200,000 seeds\./);
    assert.ok(timeLimitOut.scannedAtStop < 200_000, `${targetName}: expected stop before 200k, got ${timeLimitOut.scannedAtStop}`);
    assert.equal(timeLimitOut.afterWaitScanned, timeLimitOut.scannedAtStop, `${targetName}: stale progress after time limit`);
    assert.equal(timeLimitOut.afterWaitRows, timeLimitOut.rowsAtStop, `${targetName}: stale rows after time limit`);
    if (targetName === "wasm") {
      assert.ok(timeLimitOut.cancelCount >= 1, "WASM time limit must cancel active workers");
    }
    console.log(`ok max-time-limit-${targetName} (stopped cleanly in ${timeLimitOut.elapsedMs.toFixed(0)}ms at ${timeLimitOut.scannedAtStop.toLocaleString()}/200,000 seeds)`);
  }

  // Interactive biome map: generated biome-layer rendering, pixel parity across runners, navigation, and highlighted matches.
  const mapResults = {};
  for (const targetName of Object.keys(targets)) {
    await openTarget(targetName);
    mapResults[targetName] = await evalExpr(`${targetName}/interactive-biome-map`, `(async () => {
      const $ = (id) => document.getElementById(id);
      const waitBiomeReady = async (timeoutMs = 15000) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          const field = $("coordinate-plot").querySelector(".plot-field");
          if (field?.dataset.biomeState === "ready") return field;
          await new Promise((r) => setTimeout(r, 25));
        }
        throw new Error("Timed out waiting for biome layer ready: " + $("coordinate-plot").querySelector(".plot-field")?.dataset.biomeState);
      };
      const sampleCanvasHash = () => {
        const canvas = $("coordinate-plot").querySelector(".plot-biome-canvas");
        const ctx = canvas.getContext("2d");
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let hash = 2166136261 >>> 0;
        let nonZeroAlpha = 0;
        const colors = new Set();
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] > 0) nonZeroAlpha++;
          if ((i / 4) % 16 === 0) colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
          hash = Math.imul(hash ^ data[i], 16777619) >>> 0;
          hash = Math.imul(hash ^ data[i + 1], 16777619) >>> 0;
          hash = Math.imul(hash ^ data[i + 2], 16777619) >>> 0;
        }
        return { hash, nonZeroAlpha, distinctColors: colors.size };
      };

      await window.__driveSearch({
        target: "spawn",
        mode: "quad",
        threads: 2,
        spawnRadius: 512,
        hutRadius: 256,
        targetBiome: "forest",
        centerBiome: "swamp",
        startSeed: "54382",
        count: "1",
      });
      document.querySelector(".inspect-result").click();
      const field = await waitBiomeReady();

      const initialCanvas = sampleCanvasHash();
      const initialHalfSpan = Number(field.dataset.mapHalfSpan);
      const initialCenterX = Number(field.dataset.mapCenterX);
      const initialCenterZ = Number(field.dataset.mapCenterZ);
      const initialRings = $("coordinate-plot").querySelectorAll(".plot-ring").length;
      const initialLinks = $("coordinate-plot").querySelectorAll(".plot-match-link").length;
      const pointBiomes = [...$("coordinate-plot").querySelectorAll(".plot-point-biome")].map((el) => el.textContent);

      // Highlight matched recipe biomes
      const select = $("coordinate-plot").querySelector(".plot-highlight-select");
      const hasRecipeOption = [...select.options].some((opt) => opt.value === "__recipe__");
      select.value = "__recipe__";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      const highlightedCanvas = sampleCanvasHash();
      select.value = "";
      select.dispatchEvent(new Event("change", { bubbles: true }));

      // Toggle Highlights off/on
      const highlightsBtn = $("coordinate-plot").querySelector('[data-map-action="toggle-highlights"]');
      highlightsBtn.click();
      const ringsWhenHidden = $("coordinate-plot").querySelectorAll(".plot-ring").length;
      highlightsBtn.click();

      // Zoom in and verify halfSpan shrinks + biome layer updates cleanly
      $("coordinate-plot").querySelector('[data-map-action="zoom-in"]').click();
      await new Promise((r) => setTimeout(r, 200));
      await waitBiomeReady();
      const zoomedHalfSpan = Number(field.dataset.mapHalfSpan);

      // Click Hut 1 in exact coordinates list to highlight & center on it
      const hut1Btn = $("coordinate-plot").querySelectorAll(".plot-coordinate-btn")[2];
      hut1Btn.click();
      await new Promise((r) => setTimeout(r, 150));
      await waitBiomeReady();
      const hut1CenterX = Number(field.dataset.mapCenterX);
      const hut1CenterZ = Number(field.dataset.mapCenterZ);
      const hut1Highlighted = $("coordinate-plot").querySelectorAll(".plot-grid .plot-marker")[2].classList.contains("is-highlighted");

      // Keyboard pan right and then Reset (Fit)
      const grid = $("coordinate-plot").querySelector(".plot-grid");
      grid.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      const pannedCenterX = Number(field.dataset.mapCenterX);
      $("coordinate-plot").querySelector('[data-map-action="reset"]').click();
      await new Promise((r) => setTimeout(r, 150));
      await waitBiomeReady();
      const resetHalfSpan = Number(field.dataset.mapHalfSpan);
      const resetCenterX = Number(field.dataset.mapCenterX);
      const resetCenterZ = Number(field.dataset.mapCenterZ);

      // Toggle Biomes off and back on
      const biomesBtn = $("coordinate-plot").querySelector('[data-map-action="toggle-biomes"]');
      biomesBtn.click();
      const stateWhenHidden = field.dataset.biomeState;
      biomesBtn.click();
      await waitBiomeReady();
      const stateWhenShown = field.dataset.biomeState;

      // Confirmed structure pins on seed 2120 with active village filter (24, -280, radius 480)
      const waitStructuresReady = async (timeoutMs = 15000) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          const f = $("coordinate-plot").querySelector(".plot-field");
          if (f && f.dataset.structureState === "ready") return f;
          await new Promise((r) => setTimeout(r, 25));
        }
        throw new Error("Timed out waiting for structure pins ready");
      };

      await window.__driveSearch({
        target: "custom",
        x: "24",
        z: "-280",
        mode: "double",
        threads: 2,
        spawnRadius: 512,
        hutRadius: 128,
        minVillages: "1",
        villageRadius: "480",
        startSeed: "2120",
        count: "1",
      });
      document.querySelector(".inspect-result").click();
      await waitBiomeReady();
      const structField = await waitStructuresReady();

      // Zoom out so the full 480-block village radius fits inside the viewport
      for (let i = 0; i < 4; i++) {
        $("coordinate-plot").querySelector('[data-map-action="zoom-out"]').click();
      }
      await new Promise((r) => setTimeout(r, 200));
      await waitBiomeReady();
      await waitStructuresReady();

      const pinSnapshot = () =>
        [...$("coordinate-plot").querySelectorAll(".plot-structure-pin")].map((el) => ({
          kind: el.dataset.structureKind,
          title: el.title,
          matched: el.classList.contains("is-recipe-match"),
        }));
      const initialPins = pinSnapshot();
      const villageChip = $("coordinate-plot").querySelector('.plot-structure-chip[data-structure-kind="village"]');
      const villageChipActive = villageChip.classList.contains("is-recipe-active");

      // Click first village pin and verify readout displays exact coordinates
      const firstVillagePin = $("coordinate-plot").querySelector('.plot-structure-pin[data-structure-kind="village"]');
      let pinReadout = "";
      if (firstVillagePin) {
        firstVillagePin.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, pointerType: "mouse" }));
        firstVillagePin.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1, pointerType: "mouse" }));
        pinReadout = $("coordinate-plot").querySelector(".plot-readout").textContent;
      }

      // Toggle village filter chip off and back on
      villageChip.click();
      const villagesAfterFilterOff = $("coordinate-plot").querySelectorAll('.plot-structure-pin[data-structure-kind="village"]').length;
      villageChip.click();
      const villagesAfterFilterOn = $("coordinate-plot").querySelectorAll('.plot-structure-pin[data-structure-kind="village"]').length;

      // Toggle Pins toolbar button off and back on
      const pinsBtn = $("coordinate-plot").querySelector('[data-map-action="toggle-structures"]');
      pinsBtn.click();
      const pinsStateHidden = structField.dataset.structureState;
      const pinsCountHidden = $("coordinate-plot").querySelectorAll(".plot-structure-pin").length;
      pinsBtn.click();
      await waitStructuresReady();
      const pinsStateShown = structField.dataset.structureState;
      const pinsCountShown = $("coordinate-plot").querySelectorAll(".plot-structure-pin").length;

      // Verify structure-cluster map ring and matched cluster pins on seed 2120
      await window.__driveSearch({
        target: "origin",
        mode: "double",
        threads: 2,
        spawnRadius: 512,
        hutRadius: 128,
        clusterStructure: "village",
        clusterCount: "2",
        clusterRadius: "273",
        clusterSearchRadius: "1601",
        startSeed: "2120",
        count: "1",
      });
      document.querySelector(".inspect-result").click();
      await waitBiomeReady();
      await waitStructuresReady();
      for (let i = 0; i < 6; i++) {
        $("coordinate-plot").querySelector('[data-map-action="zoom-out"]').click();
      }
      await new Promise((r) => setTimeout(r, 200));
      await waitBiomeReady();
      await waitStructuresReady();
      const clusterRings = $("coordinate-plot").querySelectorAll(".plot-ring--cluster").length;
      const clusterMatchedPins = $("coordinate-plot").querySelectorAll('.plot-structure-pin.is-recipe-match[data-structure-kind="village"]').length;

      return {
        initialCanvas,
        highlightedCanvas,
        initialHalfSpan,
        initialCenterX,
        initialCenterZ,
        initialRings,
        initialLinks,
        pointBiomes,
        hasRecipeOption,
        ringsWhenHidden,
        zoomedHalfSpan,
        hut1CenterX,
        hut1CenterZ,
        hut1Highlighted,
        pannedCenterX,
        resetHalfSpan,
        resetCenterX,
        resetCenterZ,
        stateWhenHidden,
        stateWhenShown,
        initialPins,
        villageChipActive,
        pinReadout,
        villagesAfterFilterOff,
        villagesAfterFilterOn,
        pinsStateHidden,
        pinsCountHidden,
        pinsStateShown,
        pinsCountShown,
        clusterRings,
        clusterMatchedPins,
      };
    })()`);

    const m = mapResults[targetName];
    assert.ok(m.initialCanvas.nonZeroAlpha > 0, `${targetName}: biome canvas must be drawn`);
    assert.ok(m.initialCanvas.distinctColors >= 3, `${targetName}: expected multiple biome colors, got ${m.initialCanvas.distinctColors}`);
    assert.equal(m.hasRecipeOption, true, `${targetName}: recipe biome highlight option missing`);
    assert.notEqual(m.highlightedCanvas.hash, m.initialCanvas.hash, `${targetName}: biome highlight must visually update canvas`);
    assert.equal(m.initialRings, 2, `${targetName}: expected target + AFK match rings`);
    assert.equal(m.initialLinks, 4, `${targetName}: expected 4 AFK-to-hut connector lines for quad`);
    assert.equal(m.ringsWhenHidden, 0, `${targetName}: hiding highlights must remove rings`);
    assert.deepEqual(m.pointBiomes.slice(1), ["swamp", "swamp", "swamp", "swamp", "swamp"], `${targetName}: expected swamp at AFK + all 4 huts`);
    assert.ok(m.zoomedHalfSpan < m.initialHalfSpan, `${targetName}: zoom-in must reduce halfSpan`);
    assert.equal(m.hut1CenterX, -184, `${targetName}: clicking Hut 1 must center X on -184`);
    assert.equal(m.hut1CenterZ, 168, `${targetName}: clicking Hut 1 must center Z on 168`);
    assert.equal(m.hut1Highlighted, true, `${targetName}: clicking Hut 1 must highlight its marker`);
    assert.ok(m.pannedCenterX > m.hut1CenterX, `${targetName}: ArrowRight must pan center X east`);
    assert.equal(m.resetHalfSpan, m.initialHalfSpan, `${targetName}: reset must restore halfSpan`);
    assert.equal(m.resetCenterX, m.initialCenterX, `${targetName}: reset must restore centerX`);
    assert.equal(m.resetCenterZ, m.initialCenterZ, `${targetName}: reset must restore centerZ`);
    assert.equal(m.stateWhenHidden, "hidden");
    assert.equal(m.stateWhenShown, "ready");
    assert.equal(m.villageChipActive, true, `${targetName}: village chip must emphasize active recipe structure`);
    assert.ok(m.initialPins.some((p) => p.kind === "village" && p.matched), `${targetName}: expected matched village pin inside radius 480`);
    assert.match(m.pinReadout, /^Village · X -?\d+, Z -?\d+/, `${targetName}: clicking village pin must show coordinates in readout`);
    assert.equal(m.villagesAfterFilterOff, 0, `${targetName}: disabling village chip must hide village pins`);
    assert.ok(m.villagesAfterFilterOn >= 1, `${targetName}: re-enabling village chip must restore village pins`);
    assert.equal(m.pinsStateHidden, "hidden");
    assert.equal(m.pinsCountHidden, 0);
    assert.equal(m.pinsStateShown, "ready");
    assert.equal(m.pinsCountShown, m.initialPins.length);
    assert.equal(m.clusterRings, 1, `${targetName}: expected 1 structure cluster highlight ring`);
    assert.equal(m.clusterMatchedPins, 2, `${targetName}: expected 2 matched village pins in seed 2120 cluster`);
    console.log(`ok interactive-biome-map-${targetName} (${m.initialCanvas.distinctColors} biomes, ${m.initialPins.length} structure pins, hash=${m.initialCanvas.hash}, zoom/pan/center/reset/highlights/pins verified)`);
  }
  assert.deepEqual(mapResults.wasm, mapResults.native, "WASM and native biome maps and structure pins must render identically");
  assert.deepEqual(mapResults["static-api"], mapResults.native, "static-api and native biome maps and structure pins must render identically");

  console.log(
    `PASS: headless Chrome (crossOriginIsolated=false) verified ${scenarios.length} parity scenarios plus live progress, exact Pause/Continue, immediate Cancel, shareable recipe URLs, favorites persistence, saved session reload/resume, scan time limits, and interactive biome map + structure pin parity across browser WASM Workers, native /app/, and static ?api= loopback.`,
  );
} finally {
  native.kill();
  staticServer.close();
  await chrome.close();
}
