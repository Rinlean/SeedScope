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
  set("target-biome", cfg.targetBiome ?? "");
  set("center-biome", cfg.centerBiome ?? "");
  set("nearby-biome", cfg.nearbyBiome ?? "");
  set("nearby-biome-radius", cfg.nearbyRadius ?? "");
  set("min-villages", cfg.minVillages ?? "");
  set("village-radius", cfg.villageRadius ?? "");
  set("structure-type", cfg.structure ?? "");
  set("min-structures", cfg.minStructures ?? "");
  set("structure-radius", cfg.structureRadius ?? "");
  set("min-biomes", cfg.minBiomes ?? "");
  set("biome-diversity-radius", cfg.biomeDiversityRadius ?? "");
  set("max-results", cfg.maxResults ?? "");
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
    constructor(...args) {
      super(...args);
      this.__idx = spawnCount++;
      this.__fail = this.__idx === 2;
    }
    postMessage(msg, ...rest) {
      if (this.__fail && msg && msg.type === "init") {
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
      config: { mode: "double", version: "1.21.4", startSeed: "0", count: 10, spawnRadius: 512, hutRadius: 128, threads: 3, targetKind: "origin", target: null, targetBiome: "", centerBiome: "", nearbyBiome: "", nearbyRadius: 0 },
    };
    const job2 = {
      id: "replacement1",
      scanned: 0,
      config: { mode: "double", version: "1.21.4", startSeed: "2120", count: 1, spawnRadius: 512, hutRadius: 128, threads: 1, targetKind: "origin", target: null, targetBiome: "", centerBiome: "", nearbyBiome: "", nearbyRadius: 0 },
    };
    const cancel1 = new AbortController();
    const start1 = runner.start(job1, { cancelSignal: cancel1.signal });
    await new Promise((r) => setTimeout(r, 50));
    cancel1.abort("cancel");
    const r1 = await start1;
    // Start 1-worker replacement, then trigger late init failure from the abandoned 3rd worker.
    const start2 = runner.start(job2, {});
    if (failThirdInit) failThirdInit();
    const r2 = await start2;
    const matches = [];
    const run2 = await runner.run(job2, { onProgress: (b) => matches.push(...b.results) });
    return { r1Aborted: r1.aborted, r2Aborted: r2.aborted, run2Done: run2.done, seeds: matches.map((m) => m.seed) };
  } finally {
    window.Worker = OriginalWorker;
  }
};
`;

const scenarios = [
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
      assert.match(out.inspections[0].recipe, /Quad witch huts .* Target biome forest .* Center biome swamp at Y=64 · forest within 1 /);
      assert.equal(out.csv.filename, "quad-hut-results.csv");
      assert.match(out.csv.text.split("\n")[1], /^54382,.*,"[^"]+(;[^"]+){3}"$/);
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
      assert.match(out.notice, /^Invalid search job parameters/);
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

  async function openTarget(targetName) {
    responses = [];
    const navigation = await command("Page.navigate", { url: targets[targetName] });
    assert.equal(navigation.errorText, undefined, `${targetName}: Chrome failed to navigate`);
    if (!loaded.has(navigation.loaderId)) {
      await receive(
        ({ method, params }) =>
          method === "Page.lifecycleEvent" && params.name === "load" && params.loaderId === navigation.loaderId,
      );
    }
    const doc = responses.find(({ type, loaderId }) => type === "Document" && loaderId === navigation.loaderId);
    const headers = new Headers(doc.response.headers);
    assert.equal(headers.get("cross-origin-opener-policy"), null);
    assert.equal(headers.get("cross-origin-embedder-policy"), null);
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
    if (targetName === "wasm") {
      assert.equal(usedApi, false, `wasm/${label}: must not call /api/*`);
      assert.equal(wasmResponse?.response.status, 200, `wasm/${label}: .wasm not fetched`);
      assert.match(new Headers(wasmResponse.response.headers).get("content-type") ?? "", /^application\/wasm/);
    } else {
      assert.ok(usedApi, `${targetName}/${label}: expected /api/jobs/* calls`);
      assert.equal(wasmResponse, undefined, `${targetName}/${label}: must not load WASM`);
    }
    return result.value.out;
  }

  async function runScenario(targetName, scenario) {
    const out = await evaluateOnTarget(
      targetName,
      scenario.name,
      `window.__driveSearch(${JSON.stringify(scenario.cfg)})`,
    );
    return normalize(out);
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

  // Shareable recipe URL roundtrip: copy link with exact 64-bit seed + all filters + max_results, reload URL, verify hydration.
  await openTarget("wasm");
  const shareUrl = await (async () => {
    const { result, exceptionDetails } = await command("Runtime.evaluate", {
      expression: `(async () => {
        window.__fillForm({
          target: "custom", dimension: "nether", x: "500", z: "490", version: "1.21.1", mode: "double",
          spawnRadius: 16, hutRadius: 128, targetBiome: "swamp", centerBiome: "swamp",
          nearbyBiome: "plains", nearbyRadius: "85", minVillages: "1", villageRadius: "904",
          structure: "pillager_outpost", minStructures: "1", structureRadius: "389",
          minBiomes: "2", biomeDiversityRadius: "85", maxResults: "5",
          startSeed: "-9007199254754573", count: "25",
        });
        document.getElementById("share-recipe").click();
        await new Promise((r) => setTimeout(r, 50));
        return { notice: document.getElementById("engine-notice").textContent, url: window.__copied.at(-1) };
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    assert.equal(result.value.notice, "Recipe link copied to clipboard.");
    assert.ok(result.value.url.includes("start_seed=-9007199254754573"), result.value.url);
    assert.ok(result.value.url.includes("max_results=5"), result.value.url);
    return result.value.url;
  })();
  responses = [];
  const navShare = await command("Page.navigate", { url: shareUrl });
  assert.equal(navShare.errorText, undefined);
  if (!loaded.has(navShare.loaderId)) {
    await receive(
      ({ method, params }) =>
        method === "Page.lifecycleEvent" && params.name === "load" && params.loaderId === navShare.loaderId,
    );
  }
  const hydrated = await (async () => {
    const { result, exceptionDetails } = await command("Runtime.evaluate", {
      expression: `({
        version: document.getElementById("version").value,
        mode: document.getElementById("mode").value,
        customPressed: document.getElementById("target-custom").getAttribute("aria-pressed"),
        dimension: document.getElementById("target-dimension").value,
        x: document.getElementById("target-x").value,
        z: document.getElementById("target-z").value,
        spawnRadius: document.getElementById("spawn-radius").value,
        targetBiome: document.getElementById("target-biome").value,
        centerBiome: document.getElementById("center-biome").value,
        nearbyBiome: document.getElementById("nearby-biome").value,
        nearbyRadius: document.getElementById("nearby-biome-radius").value,
        minVillages: document.getElementById("min-villages").value,
        villageRadius: document.getElementById("village-radius").value,
        structure: document.getElementById("structure-type").value,
        minStructures: document.getElementById("min-structures").value,
        structureRadius: document.getElementById("structure-radius").value,
        minBiomes: document.getElementById("min-biomes").value,
        biomeDiversityRadius: document.getElementById("biome-diversity-radius").value,
        maxResults: document.getElementById("max-results").value,
        startSeed: document.getElementById("start-seed").value,
        count: document.getElementById("seed-count").value,
        conditionCount: document.getElementById("overworld-count").textContent,
      })`,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  })();
  assert.deepEqual(hydrated, {
    version: "1.21.1",
    mode: "double",
    customPressed: "true",
    dimension: "nether",
    x: "500",
    z: "490",
    spawnRadius: "16",
    targetBiome: "swamp",
    centerBiome: "swamp",
    nearbyBiome: "plains",
    nearbyRadius: "85",
    minVillages: "1",
    villageRadius: "904",
    structure: "pillager_outpost",
    minStructures: "1",
    structureRadius: "389",
    minBiomes: "2",
    biomeDiversityRadius: "85",
    maxResults: "5",
    startSeed: "-9007199254754573",
    count: "25",
    conditionCount: "7 required conditions",
  });
  console.log("ok shareable-recipe-url (exact 64-bit seed, Nether target, all filters, and max_results roundtripped)");

  console.log(
    `PASS: headless Chrome (crossOriginIsolated=false) verified ${scenarios.length} parity scenarios plus live progress, exact Pause/Continue, immediate Cancel, and shareable recipe URLs across browser WASM Workers, native /app/, and static ?api= loopback.`,
  );
} finally {
  native.kill();
  staticServer.close();
  await chrome.close();
}
