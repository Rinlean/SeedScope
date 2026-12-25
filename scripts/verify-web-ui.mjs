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
window.__starts = 0;
const interceptStart = send => {
  window.__starts++;
  const action = sessionStorage.testRunner;
  delete sessionStorage.testRunner;
  if (action === "fail") throw Error("Runner unavailable");
  if (action === "delay") return new Promise(resolve => { window.__release = () => resolve(send()); });
  return send();
};
const originalFetch = window.fetch;
window.fetch = async (...args) => ["/api/jobs/start", "/api/search"].includes(new URL(args[0], location.href).pathname)
  ? interceptStart(() => originalFetch(...args)) : originalFetch(...args);
window.__copied = [];
Object.defineProperty(navigator, "clipboard", {
  value: { writeText: async (text) => { window.__copied.push(text); } },
  configurable: true,
});
const blobs = new Map();
const createObjectURL = URL.createObjectURL.bind(URL);
URL.createObjectURL = (blob) => { const url = createObjectURL(blob); blobs.set(url, blob); return url; };
window.__downloads = [];
const clickAnchor = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  if (!this.download) return clickAnchor.call(this);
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
    if (message?.type === "validate") return interceptStart(() => super.postMessage(message, ...rest));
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
      if (key === "surround" && value) {
        const toggle = row.querySelector('[data-surround-key="enabled"]');
        toggle.checked = true;
        toggle.dispatchEvent(new Event("change", { bubbles: true }));
        const setSurround = (k, v) => {
          const el = row.querySelector('[data-surround-key="' + k + '"]');
          el.value = Array.isArray(v) ? v.join(", ") : String(v);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        };
        setSurround("radius", value.radius);
        setSurround("minimum_percent", value.minimum_percent);
        setSurround("biomes", value.biomes);
      } else if (key !== "kind") {
        set(row.querySelector('[data-key="' + key + '"]').id, Array.isArray(value) ? value.join(", ") : value);
      }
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
      plot: $("coordinate-plot").innerHTML + $("inspector-coordinates").innerHTML,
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
window.__drivePauseContinue = async (cfg, pauseCount = 2, pauseWaitMs = 150, verifyUrl) => {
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
    if (verifyUrl) {
      const frame = document.createElement("iframe");
      frame.src = verifyUrl;
      document.body.append(frame);
      const tab = frame.contentWindow;
      try {
        for (let i = 0; i < 500; i++) {
          if (tab.document.getElementById("engine-notice")?.textContent.includes("Verified linked seed 2.")) break;
          await sleep(20);
        }
        if (tab.document.getElementById("inspection-seed")?.textContent !== "2" ||
            !tab.document.getElementById("engine-notice").textContent.includes("Verified linked seed 2.")) {
          throw Error("Verification failed during pause");
        }
      } finally { frame.remove(); }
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
    const wasmResponses = responses.filter(({ response }) => new URL(response.url).pathname.endsWith(".wasm"));
    const wasmResponse = wasmResponses.find(({ response }) => response.status === 200) ?? wasmResponses[0];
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
      assert.equal(wasmResponses.length, 0, `${targetName}/${label}: must not load WASM`);
    }
    return result.value.out;
  }

  await command("Emulation.setFocusEmulationEnabled", {enabled: true});
  // Fresh profiles, followed by a reload that must honor explicit preferences.
  for (const [width, height, scheme] of [[1366, 768, "light"], [390, 844, "dark"]]) {
    await command("Emulation.setDeviceMetricsOverride", {width, height, mobile: width === 390, deviceScaleFactor: 1});
    await command("Emulation.setEmulatedMedia", { features: [{name: "prefers-color-scheme", value: scheme}] });
    await openTarget("wasm");
    const other = scheme === "dark" ? "light" : "dark";
    await evalExpr("first visit " + width, `(async () => {
      const $ = id => document.getElementById(id);
      const check = (ok, message) => { if (!ok) throw Error(message); };
      const coach = $("tour-coachmark");
      const next = () => $("tour-next").click();
      const segment = name => $("theme").querySelector('[data-theme="' + name + '"]');
      check(segment("${scheme}").ariaPressed === "true" && !coach.hidden, "System theme or tour");
      for (const id of ["recipe-panel", "result-inspection", "results", "theme"]) {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const rect = coach.getBoundingClientRect();
        check($(id).classList.contains("tour-target") && $(id).offsetHeight, "Missing anchor " + id);
        check(rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight, "Tour bounds");
        next();
      }
      check(coach.hidden && document.activeElement === $("open-guide"), "Done must restore focus");
      segment("${other}").click();
      check(segment("${other}").ariaPressed === "true" && segment("${scheme}").ariaPressed === "false", "Theme toggle");
    })()`);
    await openTarget("wasm", {clearStorage: false});
    await evalExpr("return visit " + width, `(async () => {
      const $ = id => document.getElementById(id);
      const wait = async predicate => {
        for (let i = 0; i < 250; i++) {
          if (predicate()) return;
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        throw Error("Timeout " + predicate);
      };
      const coach = $("tour-coachmark");
      if (!coach.hidden || document.documentElement.dataset.theme !== "${other}") throw Error("Persistence");
      const grid = document.querySelector(".plot-grid");
      const bounds = grid.getBoundingClientRect();
      if (bounds.width !== innerWidth || bounds.height !== innerHeight ||
        document.documentElement.scrollWidth !== innerWidth || document.documentElement.scrollHeight !== innerHeight)
        throw Error("Scope bounds " + JSON.stringify(bounds));
      $("tab-inspector").click();
      $("telemetry-toggle").click();
      if ($("telemetry-body").offsetHeight) throw Error("Telemetry did not collapse");
      $("telemetry-toggle").click();
      const first = () => document.querySelector(".landmarks .plot-coordinate-btn");
      await wait(first);
      first().dispatchEvent(new MouseEvent("mouseenter"));
      if (!document.querySelector(".bearing-vector") || !document.querySelector(".bearing-label").textContent.includes("SW"))
        throw Error("Missing village bearing");
      first().dispatchEvent(new MouseEvent("mouseleave"));
      if (document.querySelector(".bearing-vector")) throw Error("Stale bearing");
      first().focus();
      if (!document.querySelector(".bearing-vector")) throw Error("Keyboard bearing");
      const highlights = document.querySelector("[data-map-action=toggle-highlights]");
      highlights.click();
      if (!first() || first() !== document.activeElement) throw Error("Highlights removed focused landmark");
      highlights.click();
      const canvas = grid.querySelector("canvas");
      if (Math.abs(canvas.width / canvas.height - bounds.width / bounds.height) > 0.005)
        throw Error("Distorted biome canvas");
      if (innerWidth === 390) {
        const field = document.querySelector(".plot-field");
        const landmarks = () => document.querySelectorAll(".landmarks .plot-coordinate-btn");
        for (let i = 0; i < 3; i++) grid.dispatchEvent(new KeyboardEvent("keydown", {key: "+"}));
        await wait(() => field.dataset.structureState === "ready" && landmarks().length === 2);
        landmarks()[1].click();
        await wait(() => field.dataset.structureState === "ready" && landmarks().length === 1);
        if ($("finder").dataset.tab !== "map" || !document.querySelector(".bearing-vector"))
          throw Error("Tapping a landmark must show its bearing on the map");
        $("tab-inspector").click();
        document.querySelector(".plot-coordinate-btn[data-point-index='0']").click();
        if ($("finder").dataset.tab !== "map" || document.querySelector(".bearing-vector"))
          throw Error("Tapping the target must return to the map without a stale bearing");
      }
      $("tab-recipe").click();
      $("seed-count").value = "256";
      $("start-search").click();
      $("open-guide").click();
      if (!__isRunning() || coach.hidden || $("seed-count").value !== "256") throw Error("Guide interrupted scan");
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));
      if (!coach.hidden) throw Error("Escape");
      location.hash = "favorites";
      await new Promise(resolve => addEventListener("hashchange", resolve, {once:true}));
      if (!$("favorites").open || $("favorites").hidden || !__isRunning()) throw Error("Favorites interrupted scan");
      $("favorites").querySelector(".dialog-close").click();
      await wait(() => !$("favorites").open);
      await __waitSettled();
      if (!$("results-body").rows.length) throw Error("Missing results after Favorites");
      if (JSON.parse(localStorage.getItem("seedscope.workspace.v1")).seed !== "2")
        throw Error("Auto-inspection missing from workspace");
      $("inspect-seed-0").click();
      $("favorite-selected").click();
      location.hash = "favorites";
      await wait(() => $("favorites").open);
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {key: "]", bubbles: true}));
      if ($("inspection-seed").textContent !== "2") throw Error("Favorites changed the hidden selection");
      $("inspect-favorite-0").click();
      await wait(() => !$("favorites").open);
      $("inspection-back").click();
      await wait(() => $("favorites").open && document.activeElement === $("inspect-favorite-0"));
      location.hash = "finder";
      await wait(() => !$("favorites").open);
      location.hash = "sessions";
      await wait(() => $("sessions").open);
      $("sessions").querySelector(".dialog-close").click();
      await wait(() => !$("sessions").open);
      location.hash = "about";
      await wait(() => $("about").open && !!document.getElementById("report-mismatch-link"));
      $("about").querySelector(".dialog-close").click();
      await wait(() => !$("about").open);
      localStorage.removeItem("seedscope.guide.dismissed.v1");
      $("open-guide").click();
      $("skip-tour").click();
    })()`);
    await openTarget("wasm", {clearStorage: false});
    assert.equal(await evalExpr("skip persistence", 'document.getElementById("tour-coachmark").hidden'), true);
    console.log("ok Living World Scope, bearings, Guide, Favorites and " + scheme + " preference " + width);
  }
  for (const [width, height] of [[2560, 720], [683, 384]]) {
    await command("Emulation.setDeviceMetricsOverride", {width, height, mobile: false, deviceScaleFactor: 1});
    await openTarget("wasm");
    await evalExpr("zoom bounds " + width, `(async () => {
      document.getElementById("skip-tour").click();
      document.getElementById("tab-map").click();
      const grid = document.querySelector(".plot-grid");
      const field = document.querySelector(".plot-field");
      for (let i = 0; i < 12; i++) grid.dispatchEvent(new KeyboardEvent("keydown", {key: "-"}));
      for (let i = 0; i < 400; i++) {
        if (field.dataset.biomeState === "ready" && field.dataset.structureState === "ready") break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      const ring = grid.querySelector(".plot-ring--structure").getBoundingClientRect();
      if (grid.clientWidth !== innerWidth || grid.clientHeight !== innerHeight || Math.abs(ring.width - ring.height) > 1 ||
        field.dataset.biomeState !== "ready" || field.dataset.structureState !== "ready" ||
        document.documentElement.scrollWidth > innerWidth) throw Error("Map bounds " + JSON.stringify(field.dataset));
    })()`);
  }
  await command("Emulation.setFocusEmulationEnabled", {enabled: false});
  await command("Emulation.setEmulatedMedia", {features: []});
  await command("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  for (const width of [1366, 390]) {
    await command("Emulation.setDeviceMetricsOverride", { width, height: 844, mobile: width === 390, deviceScaleFactor: 2 });
    await openTarget("wasm");
    for (const type of ["keyDown", "keyUp"]) {
      await command("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    }
    await evalExpr("accessibility " + width, `(async () => {
      const $ = id => document.getElementById(id);
      const root = document.documentElement;
      $("skip-tour").click();
      root.style.fontSize = "200%";
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const check = (ok, message) => { if (!ok) throw Error(message); };
      const luminance = color => color.match(/[0-9.]+/g).slice(0,3).reduce((sum, value, i) => {
        const c = value / 255;
        return sum + [0.2126,0.7152,0.0722][i] * (c <= 0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
      }, 0);
      const reachable = el => {
        el.scrollIntoView({block:"center", inline:"center"});
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        let surface = el;
        while (surface.parentElement && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") {
          surface = surface.parentElement;
        }
        const fg = luminance(style.color), bg = luminance(getComputedStyle(surface).backgroundColor);
        const contrast = (Math.max(fg,bg)+0.05)/(Math.min(fg,bg)+0.05);
        check(contrast >= 4.5, "Low text contrast " + (el.id || el.textContent) + " " + contrast);
        check(!el.disabled && r.width && r.height && r.left >= -1 && r.right <= innerWidth + 1 &&
          el.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2)) &&
          style.color !== style.backgroundColor && style.visibility === "visible",
          "Unreachable " + (el.id || el.textContent) + " " + JSON.stringify(r));
      };
      check(matchMedia("(prefers-reduced-motion: reduce)").matches &&
        getComputedStyle($("start-search")).transitionDuration === "0s" &&
        !document.getAnimations().length, "Motion still enabled");
      check($("target-spawn").ariaPressed === "true" && $("target-origin").ariaPressed === "false", "Target state");
      for (const expanded of [false,true]) {
        $("recipe-toggle").click();
        check($("recipe-toggle").ariaExpanded === String(expanded) &&
          !!$("search-form").getClientRects().length === expanded, "Disclosure state");
      }
      const notice = $("engine-notice");
      let completions = 0;
      new MutationObserver(() => { if (notice.textContent.startsWith("Search complete")) completions++; })
        .observe(notice,{childList:true});
      for (const theme of ["light","dark"]) {
        const segment = $("theme").querySelector('[data-theme="' + theme + '"]');
        segment.click();
        reachable(segment);
        check(root.dataset.theme === theme && segment.ariaPressed === "true" && segment.title.includes(theme === "light" ? "Daylight" : "Candlelight"), "Theme");
        if (${width} === 390) {
          for (const tab of ["tab-inspector","tab-map","tab-recipe"]) {
            reachable($(tab));
            $(tab).click();
            check($(tab).ariaSelected === "true" && document.querySelectorAll('[role=tab][aria-selected=true]').length === 1, tab);
            if (tab === "tab-map") reachable(document.querySelector('[data-map-action=reset]'));
          }
        } else reachable(document.querySelector('[data-map-action=reset]'));
        for (const id of ["version","goal-villages","share-recipe","start-search"]) reachable($(id));
        $("start-search").focus();
        const focus = getComputedStyle($("start-search"));
        check(document.activeElement === $("start-search") && parseFloat(focus.outlineWidth) >= 2 &&
          focus.outlineStyle !== "none", "Missing focus indicator");
        $("seed-count").value = "256";
        $("start-search").click();
        location.hash = "about";
        await new Promise(resolve => addEventListener("hashchange", resolve, {once:true}));
        check($("about").open && !$("about").hidden && __isRunning(), "About interrupted scan");
        await __waitSettled();
        check(notice.role === "status" && completions === (theme === "light" ? 1 : 2) &&
          $("inline-progress").role === "progressbar" && Number($("inline-progress").ariaValueNow) === 100,
          "Progress/announcement " + completions + " " + notice.textContent);
        location.hash = "finder";
        await new Promise(resolve => addEventListener("hashchange", resolve, {once:true}));
        $("inspect-seed-0").click();
        if (${width} === 390) $("tab-recipe").click();
      }
    })()`);
    console.log("ok accessibility themes, reduced motion and enlarged text " + width);
  }
  await command("Emulation.setEmulatedMedia", { features: [] });
  await command("Emulation.clearDeviceMetricsOverride");
  for (const name of Object.keys(targets)) {
    await openTarget(name);
    const source = new URL(targets[name]);
    source.searchParams.set("runner", name === "wasm" ? "wasm" : "http");
    await navigateUrl(source.href);
    const run = body => evalExpr(name + "/sharing", `(async () => {
      const $ = id => document.getElementById(id);
      const sessions = "seedscope.sessions.v2";
      const minimum = () => document.querySelector('[data-key="minimum"]');
      const wait = async predicate => {
        for (let i = 0; i < 500; i++) {
          if (predicate()) return;
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        throw Error($("engine-notice").textContent + " / " + $("recipe-error").textContent);
      };
      ${body}
    })()`);
    const links = await run(`
      await __driveSearch({target:"spawn",mode:"general",startSeed:"0",count:"8",
        minVillages:3,villageRadius:1024,maxResults:8,maxTime:60});
      $("inspect-seed-0").click();
      minimum().value = "5";
      minimum().dispatchEvent(new Event("input",{bubbles:true}));
      $("share-result").click();
      $("share-recipe").click();
      const generated = __copied.slice(-2);
      navigator.clipboard.writeText = async () => { throw Error("Denied"); };
      for (const [index,id] of ["share-result","share-recipe"].entries()) {
        $(id).click();
        await wait(() => $("share-dialog").open);
        if ($("manual-share").value !== generated[index]) throw Error("Incomplete fallback URL");
        $("share-dialog").close();
      }
      const saved = JSON.parse(localStorage.getItem(sessions));
      Object.assign(saved.items[0], {status:"paused",scanned:4,completionReason:null});
      localStorage.clear();
      return [__copied.at(-2),__copied.at(-1),JSON.stringify(saved)];
    `);
    const [world, draft, paused] = links;
    const params = new URL(world).searchParams;
    assert.deepEqual(JSON.parse(params.get("result_v1")), {seed:"2",x:-24,z:8});
    for (const key of ["runner","api"]) assert.equal(params.get(key), source.searchParams.get(key));
    assert.equal(new URL(draft).searchParams.has("result_v1"), false);
    // Open real same-origin tabs without the harness's injected clipboard or runner hooks.
    for (const [tab, link] of [["worldTab", world], ["draftTab", draft]]) {
      const opened = await command("Runtime.evaluate", {
        expression: `!!(window.${tab} = window.open(${JSON.stringify(link)}))`, userGesture: true,
      });
      assert.equal(opened.result.value, true, "Chrome blocked " + tab);
    }
    const clean = await run(`
      const world = window.worldTab;
      const draft = window.draftTab;
      try {
        await wait(() => world.document.getElementById("inspection-counts")?.textContent &&
          draft.document.querySelector('[data-key="minimum"]'));
        const field = tab => tab.document.querySelector('[data-key="minimum"]').value;
        return [field(world),world.document.getElementById("inspection-seed").textContent,
          world.document.getElementById("inspection-counts").textContent,field(draft),
          draft.document.getElementById("inspection-details").hidden,localStorage.getItem(sessions)];
      } finally {
        world?.close();
        draft?.close();
      }
    `);
    assert.match(clean.splice(2,1)[0], /4 qualifying centers.*estimated spawn/);
    assert.deepEqual(clean, ["3","2","5",true,null]);
    const verify = `await wait(() => !$("share-result").hidden && $("inspection-counts").textContent);
      $("share-result").click();
      return [$("inspection-seed").textContent,minimum().value,$("inspection-counts").textContent,
        __copied.at(-1),localStorage.getItem(sessions)];`;
    for (const stored of [null, paused]) {
      if (stored) await run(`localStorage.setItem(sessions,${JSON.stringify(stored)});`);
      if (!stored) await command("Emulation.setDeviceMetricsOverride", {width:390,height:844,mobile:true,deviceScaleFactor:1});
      await navigateUrl(world);
      const [seed,min,summary,reshared,after] = await run(verify);
      if (!stored) {
        assert.equal(await run('return $("tour-coachmark").hidden && $("finder").dataset.tab === "inspector";'), true);
        await command("Emulation.clearDeviceMetricsOverride");
      }
      assert.deepEqual([seed,min,reshared,after], ["2","3",world,stored]);
      assert.match(summary,/4 qualifying centers.*estimated spawn \(-24, 8\)/);
      await navigateUrl(draft);
      assert.deepEqual(await run(`return [minimum().value,$("start-seed").value,$("seed-count").value,
        $("inspection-details").hidden,localStorage.getItem(sessions)];`), ["5","0","8",true,stored]);
    }
    for (const seed of ["-1", "8"]) {
      const url = new URL(world);
      url.searchParams.set("result_v1", JSON.stringify({seed,x:-24,z:8}));
      await navigateUrl(url.href);
      assert.deepEqual(await run(`return [$("engine-notice").textContent.includes("outside"),
        $("inspection-details").hidden, __starts, localStorage.getItem(sessions)];`), [true,true,0,paused]);
    }
    const invalid = [
      ["result_v1","{"],["result_v1",'{"seed":2,"x":-24,"z":8}'],
      ["result_v1",'{"seed":"9223372036854775808","x":-24,"z":8}'],
      ["result_v1",'{"seed":"2","x":0,"x":-24,"z":8}'],
      ["result_v1",'{"seed":"2","x":1e999,"z":8}'],
      ["result_v1",null],["min_villages","3"],["max_time","oops"],["count","0"]
    ];
    for (const [key,value] of invalid) {
      const url = new URL(world);
      if (value === null) url.searchParams.append(key,params.get(key));
      else url.searchParams.set(key,value);
      await navigateUrl(url.href);
      assert.deepEqual(await run(`return [!!$("recipe-error").textContent,$("inspection-details").hidden,
        window.__starts,localStorage.getItem(sessions)];`),[true,true,0,paused],url.href);
    }
    for (const [seed,x,reason] of [["2",0,"coordinates"],["0",-24,"does not match"]]) {
      const url = new URL(world);
      url.searchParams.set("result_v1",JSON.stringify({seed,x,z:8}));
      await navigateUrl(url.href);
      assert.deepEqual(await run(`await wait(() => $("engine-notice").textContent.includes("${reason}"));
        return [$("inspection-details").hidden,localStorage.getItem(sessions)];`),[true,paused]);
    }
    await run('sessionStorage.testRunner = "fail";');
    await navigateUrl(world);
    assert.deepEqual(await run(`await wait(() => !$("retry-verification").hidden);
      if (!$("inspection-details").hidden) throw Error("Unverified selection");
      $("retry-verification").click();
      ${verify}`).then(([seed,,,url,saved]) => [seed,url,saved]),["2",world,paused]);
    await run('$("favorite-selected").click(); sessionStorage.testRunner = "delay";');
    await navigateUrl(world);
    assert.deepEqual(await run(`await wait(() => window.__release);
      $("inspect-favorite-0").click();
      window.__release();
      await new Promise(resolve => setTimeout(resolve,150));
      return [$("inspect-favorite-0").ariaPressed, $("inspection-details").hidden,
        $("results-body").rows.length,localStorage.getItem(sessions)];`), ["true",false,0,paused]);
    await run('sessionStorage.testRunner = "delay";');
    await navigateUrl(world);
    assert.deepEqual(await run(`await wait(() => window.__release);
      location.hash = "about";
      await wait(() => $("about").open);
      location.hash = "finder";
      await wait(() => !$("about").open);
      window.__release();
      await new Promise(resolve => setTimeout(resolve,150));
      return [$("engine-notice").textContent.includes("canceled"), $("inspection-details").hidden,
        $("results-body").rows.length,localStorage.getItem(sessions)];`), [true,true,0,paused]);
    await run('sessionStorage.testRunner = "delay";');
    await navigateUrl(world);
    assert.deepEqual(await run(`await wait(() => window.__release);
      minimum().value = "5";
      $("start-search").click();
      await __waitSettled();
      window.__release();
      await new Promise(resolve => setTimeout(resolve,150));
      return [$("inspection-details").hidden,$("results-body").rows.length];`),[true,0]);
    for (const startSeed of ["-9007199254754573","9007199254740992"]) {
      await navigateUrl(source.href);
      const [seed,link,manual] = await run(`
        await __driveSearch({target:"origin",mode:"double",startSeed:"${startSeed}",
          count:"${startSeed.startsWith("-") ? 1 : 20000}",maxResults:100,maxTime:60});
        const row = [...$("results-body").rows].find(r => BigInt(r.cells[0].textContent)%2n !== 0n);
        row.querySelector(".inspect-result").click();
        $("share-result").click();
        navigator.clipboard.writeText = async () => { throw Error("Denied"); };
        $("share-result").click();
        await wait(() => !$("manual-share").hidden);
        return [row.cells[0].textContent,__copied.at(-1),$("manual-share").value];
      `);
      assert.equal(link,manual);
      const query = new URL(link).searchParams;
      assert.equal(JSON.parse(query.get("result_v1")).seed,seed);
      assert.equal(query.get("max_results"),"100");
      assert.equal(query.get("max_time"),"60");
      await navigateUrl(link);
      assert.equal(await run('await wait(() => !$("share-result").hidden); return $("inspection-seed").textContent;'),seed);
    }
    if (name !== "wasm") {
      await openTarget(name);
      const resumed = await run(`return __drivePauseContinue(
        {target:"origin",mode:"double",threads:4,startSeed:"0",count:"200000"},1,0,${JSON.stringify(world)});`);
      assert.ok(resumed.pauses[0].pausedScanned > 0 && resumed.pauses[0].pausedScanned < 200000);
      assert.equal(await run('return $("scanned-label").textContent;'), "200,000");
      assert.ok(!responses.some(({response}) => response.status === 409));
    }
    console.log("ok sharing-" + name);
  }
  for (const runner of ["wasm", "native"]) {
    await openTarget(runner);
    assert.deepEqual(await evalExpr("first visit clean start", `(() => {
      const $ = id => document.getElementById(id);
      const versions = [...$("version").options].map(o => o.value);
      const shareResultHiddenOrDisabled = !$("share-result") || $("share-result").hidden || $("share-result").disabled;
      const snap = () => [
        $("result-inspection-heading").textContent,
        $("inspection-seed").textContent,
        $("mode").value,
        $("results-body").rows.length,
        $("export-results").disabled,
        $("sessions-count").textContent,
        window.__workerLog.scans.length,
        !$("share-result") || $("share-result").hidden || $("share-result").disabled,
      ];
      const initial = snap();
      const defaults = [$("version").value, $("preset").value, $("start-seed").value,
        $("seed-count").value, $("target-spawn").getAttribute("aria-pressed"),
        $("advanced-settings").open, $("toggle-search").hidden,
        ["villages", "double", "quad", "custom"].every(goal => $("goal-" + goal)?.getClientRects().length)];
      const goalDouble = $("goal-double");
      const goalVillages = $("goal-villages");
      if (!goalDouble || !goalVillages) {
        return { error: "Missing goal buttons #goal-villages / #goal-double", initial, versionsVisible: $("version").getClientRects().length > 0, versions };
      }
      goalDouble.click();
      const afterDouble = snap();
      const hutDistances = Array.from(document.querySelectorAll(".hut-distance"), el => el.textContent);
      goalVillages.click();
      const afterVillages = snap();
      return {
        versionsVisible: $("version").getClientRects().length > 0,
        versions,
        shareResultHiddenOrDisabled,
        initial, defaults,
        afterDouble,
        hutDistances,
        afterVillages,
      };
    })()`), {
      versionsVisible: true,
      versions: ["26.4", "26.3", "26.2", "1.21.5", "1.21.4", "1.21.1"],
      shareResultHiddenOrDisabled: true,
      defaults: ["1.21.4", "villages", "0", "10000", "true", false, true, true],
      initial: ["Example seed", "2", "general", 0, true, "0", 0, true],
      afterDouble: ["Example seed", "2120", "double", 0, true, "0", 0, true],
      hutDistances: ["108.8 / 128 blocks from AFK", "108.8 / 128 blocks from AFK"],
      afterVillages: ["Example seed", "2", "general", 0, true, "0", 0, true],
    });
    assert.ok(!responses.some(({ response }) => new URL(response.url).pathname.startsWith("/api/jobs/")));
    await evalExpr("select real match", `window.__driveSearch({
      mode: "quad", target: "spawn", hutRadius: 256, startSeed: "54382", count: "1"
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
    const explicit = new URL(targets[runner]);
    explicit.searchParams.set("mode", "double");
    explicit.searchParams.set("start_seed", "2120");
    explicit.searchParams.set("count", "8");
    await navigateUrl(explicit.href, "explicit recipe over session");
    assert.deepEqual(await evalExpr("explicit recipe", `(() => {
      const $ = id => document.getElementById(id);
      return [$("mode").value, $("start-seed").value, $("advanced-settings").open,
        $("inspection-details").hidden, $("results-body").rows.length, $("sessions-count").textContent];
    })()`), ["double", "2120", true, true, 0, "1"]);
  }

  await command("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, mobile: true, deviceScaleFactor: 1 });
  for (const runner of Object.keys(targets)) {
    await openTarget(runner);
    const journey = await evalExpr("phone village search", `(async () => {
      const $ = id => document.getElementById(id);
      const field = key => $("condition-rows").querySelector('[data-key="' + key + '"]');
      const edit = (input, value) => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const seeds = () => [...$("results-body").rows].map(row => row.cells[0].textContent);
      const visible = id => $(id)?.getClientRects().length > 0;
      const announcements = [];
      const observer = new MutationObserver(() => {
        const notice = $("engine-notice").textContent;
        if (notice.startsWith("Search complete")) announcements.push(notice);
      });
      observer.observe($("engine-notice"), {childList:true});
      $("advanced-settings").open = true;
      edit($("seed-count"), "8");
      $("start-search").click();
      await window.__waitSettled();
      observer.disconnect();
      const result = { seeds: seeds(), announcements, live: $("engine-notice").role,
        progress: $("inline-progress").textContent };
      if (!visible("view-matches")) return result;
      const cards = $("specimen-strip").children;
      if (cards.length !== 2 || cards[1].querySelector("code").textContent !== "3") throw Error("Village strip");
      cards[1].click();
      if ($("inspection-seed").textContent !== "3" || $("inspect-seed-1").ariaPressed !== "true")
        throw Error("Specimen selection");
      $("expand-results").click();
      edit($("match-query"), "2");
      $("inspect-seed-0").click();
      $("expand-results").click();
      edit($("match-query"), "");
      $("expand-results").click();
      if (cards.length !== 2 || cards[0].ariaPressed !== "true" || cards[1].ariaPressed !== "false")
        throw Error("Clearing a filter must restore only the current selection");
      $("tab-recipe").click();
      result.distance = Math.abs($("view-matches").getBoundingClientRect().top -
        $("engine-notice").getBoundingClientRect().bottom);
      $("view-matches").click();
      result.entry = document.activeElement.id;
      $("inspect-seed-0").click();
      $("tab-recipe")?.click();
      edit(field("minimum"), "5");
      result.edited = [$("inspection-seed").textContent, $("inspection-recipe").textContent,
        $("draft-status").textContent];
      $("restore-run").click();
      result.restored = [field("minimum").value, $("draft-status").textContent];
      edit(field("minimum"), "5");
      $("start-search").click();
      await window.__waitSettled();
      result.zero = [seeds(), $("engine-notice").textContent, visible("edit-radius"),
        visible("edit-range"), visible("reopen-session")];
      $("edit-radius").click();
      result.radius = document.activeElement.dataset.key;
      $("advanced-settings").open = false;
      $("edit-range").click();
      result.range = document.activeElement.id;
      $("reopen-session").click();
      if ($("inspection-seed").textContent !== "2" || !document.querySelector(".plot-grid"))
        throw Error("Reopening a session must restore the first match on the map");
      result.reopened = [seeds(), field("minimum").value, $("sessions-count").textContent];
      return result;
    })()`);
    assert.deepEqual(journey.seeds, ["2", "3"]);
    assert.equal(journey.live, "status");
    assert.equal(journey.announcements.length, 1);
    assert.match(journey.announcements[0], /2 confirmed matches/);
    assert.match(journey.progress, /8 of 8/);
    assert.equal(journey.entry, "inspect-seed-0");
    assert.ok(journey.distance < 80);
    assert.equal(journey.edited[0], "2");
    assert.match(journey.edited[1], /At least 3 villages within 1024/);
    assert.equal(journey.edited[2], "Changed since last run");
    assert.deepEqual(journey.restored, ["3", ""]);
    assert.match(journey.zero[1], /0 confirmed matches/);
    assert.deepEqual(journey.zero.slice(2), [true, true, true]);
    assert.deepEqual(journey.zero[0], []);
    assert.equal(journey.radius, "radius");
    assert.equal(journey.range, "seed-count");
    assert.deepEqual(journey.reopened, [["2", "3"], "3", "2"]);
    console.log("ok phone-village-search-" + runner);
  }
  for (const [width, height] of [[390, 844], [1366, 768]]) {
    const phone = width === 390;
    await command("Emulation.setDeviceMetricsOverride", { width, height, mobile: phone, deviceScaleFactor: 1 });
    for (const runner of Object.keys(targets)) {
      await openTarget(runner);
      const check = await evalExpr("compare villages", `(async () => {
        const $ = id => document.getElementById(id);
        const one = selector => document.querySelector(selector);
        const click = id => $(id).click();
        const wait = async predicate => {
          for (let i = 0; i < 250; i++) {
            if (predicate()) return;
            await new Promise(resolve => setTimeout(resolve, 20));
          }
          throw Error("Timeout " + predicate + " " + $("inspection-counts")?.textContent);
        };
        const edit = (id, value) => {
          $(id).value = value;
          $(id).dispatchEvent(new Event("input", { bubbles: true }));
        };
        edit("seed-count", "128");
        click("start-search");
        await window.__waitSettled();
        await wait(() => one(".strata span"));
        if ($("specimen-strip").children.length !== 67 || !one(".specimen-card").textContent.includes("453 blocks"))
          throw Error("Missing strata or primary metric");
        const lastCard = $("specimen-strip").lastElementChild;
        lastCard.scrollIntoView({block:"nearest", inline:"nearest"});
        await wait(() => lastCard.querySelector(".strata span"));
        click("view-matches");
        click("inspect-seed-0");
        const out = { total: $("results-body").rows.length, summary: $("inspection-counts")?.textContent };
        if (!$("inspection-counts")) return out;
        const summary = () => $("inspection-counts").textContent;
        await wait(() => summary().includes("nearest"));
        out.summary = summary();
        out.target = $("inspection-target").textContent;
        out.guide = $("minecraft-guide").textContent;
        const tab = () => one('[role=tab][aria-selected=true]').textContent;
        out.open = tab();
        const inspector = () => [
          one(".breakdown-verdict").textContent.match(/Spawn biome at Y=64 · [^.]+/)?.[0],
          ...Array.from(document.querySelectorAll("#inspection-breakdown .eval-detail"), el => el.textContent)
        ];
        const pinned = inspector();
        click("pin-seed");
        click("next-match");
        await wait(() => $("comparison-detail").textContent.includes("886") && one(".breakdown-verdict"));
        out.comparison = $("comparison-detail").textContent;
        out.consistent = [pinned, inspector()].every((values, i) => values.length > 1 &&
          values.every(value => value && !value.includes("undefined") &&
            $("comparison-detail").children[i].textContent.includes(value)));
        out.step = tab();
        click("previous-match");
        await wait(() => summary().includes("nearest"));
        if (${phone}) click("tab-map");
        const grid = one(".plot-grid");
        const field = one(".plot-field").dataset;
        const action = name => one('[data-map-action="' + name + '"]').click();
        const view = () => [field.mapCenterX, field.mapCenterZ, field.mapHalfSpan];
        const key = key => grid.dispatchEvent(new KeyboardEvent("keydown", {key}));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const ring = one(".plot-ring--structure").getBoundingClientRect();
        out.shape = [grid.clientWidth, grid.clientHeight, ring.width, ring.height];
        out.fit = view();
        key("ArrowRight");
        key("+");
        out.pan = view();
        click("expand-map");
        await new Promise(requestAnimationFrame);
        click("expand-map");
        out.focus = document.activeElement.id;
        click("inspector");
        click("inspector");
        out.restore = view();
        key("-");
        key("0");
        out.reset = view();
        action("zoom-in");
        action("zoom-out");
        action("reset");
        out.tap = view();
        await wait(() => field.structureState === "ready");
        action("layers");
        // Recreate the original square reference viewport from the dry run.
        const chip = one('.plot-structure-chip[data-structure-kind=village]');
        grid.style.width = grid.clientHeight + "px";
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        action("reset");
        await wait(() => chip.textContent.includes("10 visible") && field.structureState === "ready");
        out.pins = chip.textContent;
        grid.style.removeProperty("width");
        out.invariant = [];
        for (const name of ["toggle-structures", "toggle-biomes", "toggle-highlights"]) {
          action(name);
          out.invariant.push(summary());
          action(name);
        }
        chip.click();
        if (chip.getAttribute("aria-pressed") !== "false" || chip.querySelector(".plot-structure-count").textContent !== "0 visible")
          throw Error("Disabled village layer: " + chip.textContent);
        out.invariant.push(summary());
        const notices = [];
        const observer = new MutationObserver(() => notices.push($("result-count").textContent));
        observer.observe($("result-count"), {childList:true});
        edit("match-query", "3");
        await Promise.resolve();
        observer.disconnect();
        out.filtered = [notices, $("inspection-seed").textContent, $("outside-filter").innerText];
        click("clear-filter");
        out.rows = document.querySelectorAll("#results-body tr:not([hidden])").length;
        const drawer = () => [$("results").dataset.drawer, $("ledger-toggle").ariaExpanded];
        click("ledger-toggle");
        out.collapsed = drawer();
        click("ledger-toggle");
        out.preview = drawer();
        click("expand-results");
        out.expanded = drawer();
        one("[data-sort=seed]").click();
        out.sort = one("[data-sort=seed]").closest("th").ariaSort;
        const list = $("results-table-wrap");
        const row = $("inspect-seed-40");
        row.scrollIntoView({block:"center"});
        const offset = list.scrollTop;
        row.click();
        click("inspection-back");
        out.back = [offset, list.scrollTop, document.activeElement.id];
        const sort = key => {
          $("ledger-sort").value = key;
          $("ledger-sort").dispatchEvent(new Event("change"));
        };
        const rows = () => Array.from($("results-body").rows).filter(r => !r.hidden);
        const verify = (key, descending) => {
          const data = rows().map(r => {
            const text = r.querySelector(".metric-cell").textContent;
            return [key === "target_biome" ? text : parseFloat(text), Number(r.dataset.index)];
          });
          if (!data.every(([x, index], i) => {
            if (x === "" || Number.isNaN(x)) return false;
            if (!i) return true;
            const [prev, prior] = data[i - 1];
            return prev === x ? prior < index : descending ? prev > x : prev < x;
          })) throw Error("Bad sort " + key + JSON.stringify(data));
        };
        sort("nearest_0");
        if (!$("measurement-status").textContent.includes("Measuring")) throw Error("Missing progress");
        sort("");
        const started = performance.now();
        for (const key of ["target_biome", "nearest_0", "count_0"]) {
          sort(key);
          await wait(() => !$("measurement-status").textContent);
          if (key === "target_biome") out.sortMs = Math.round(performance.now() - started);
          verify(key, false);
          click("sort-direction");
          verify(key, true);
        }
        sort("");
        if (!rows().every((r,i) => Number(r.dataset.index) === i)) throw Error("Scan order");
        sort("seed");
        click("sort-direction");
        edit("match-query", "1");
        const buttons = rows().map(r => r.querySelector(".inspect-result"));
        const press = (key, altKey = false) =>
          document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, altKey, bubbles:true, cancelable:true }));
        buttons[0].focus();
        for (const [key,i] of [["ArrowDown",1],["ArrowUp",0],["End",buttons.length-1],["Home",0]]) {
          press(key);
          if (document.activeElement !== buttons[i]) throw Error("Focus " + key);
        }
        buttons[0].click();
        for (const [key,i] of [["]",1],["[",0],["ArrowRight",1],["ArrowLeft",0]]) {
          press(key, key.startsWith("Arrow"));
          if ($("inspection-seed").textContent !== rows()[i].cells[0].textContent ||
            one(".specimen-card[aria-pressed=true] code").textContent !== $("inspection-seed").textContent)
            throw Error("Step " + key);
        }
        click("expand-results");
        $("match-query").focus();
        if (!press("]") || !press("ArrowRight", true) || $("inspection-seed").textContent !== rows()[0].cells[0].textContent)
          throw Error("Intercepted editable shortcut");
        one("#theme button[aria-pressed=false]").click();
        out.overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        return out;
      })()`);
      assert.equal(check.total, 67);
      assert.match(check.summary, /4 qualifying centers within 1,024 blocks of estimated spawn \(-24, 8\).*3 required.*nearest.*453 blocks.*\(-408, 248\)/);
      assert.match(check.target, /climate-selected chunk center.*terrain/);
      assert.match(check.guide, /Java 1.21.4.*seed 2/);
      assert.ok(check.consistent, check.comparison);
      assert.match(check.comparison, /453 blocks.*886 blocks/);
      if (phone) assert.deepEqual([check.open, check.step], ["Inspector", "Inspector"]);
      const [w, h, rx, rz] = check.shape;
      assert.ok(w === width && rx > 0 && Math.abs(rx - rz) < 1, JSON.stringify(check.shape));
      assert.notEqual(check.pan[0], check.fit[0]);
      assert.notEqual(check.pan[2], check.fit[2]);
      assert.equal(check.focus, "expand-map");
      assert.deepEqual(check.restore, check.pan);
      assert.deepEqual(check.reset, check.fit);
      assert.deepEqual(check.tap, check.fit);
      assert.match(check.pins, /10 visible/);
      assert.deepEqual(check.invariant, Array(4).fill(check.summary));
      assert.deepEqual(check.filtered.slice(0, 2), [["10 of 67"], "2"]);
      assert.match(check.filtered[2], /Seed 2.*filter.*Clear filter/s);
      assert.equal(check.rows, 67);
      assert.deepEqual(check.collapsed, ["collapsed", "false"]);
      assert.deepEqual(check.preview, ["preview", "true"]);
      assert.deepEqual(check.expanded, ["expanded", "true"]);
      assert.equal(check.sort, "ascending");
      assert.ok(check.back[0] > 0);
      assert.deepEqual(check.back.slice(1), [check.back[0], "inspect-seed-40"]);
      assert.equal(check.overflow, 0);
      console.log("ok compare-villages-" + width + "-" + runner + " 67-row biome sort " + check.sortMs + " ms");
    }
  }
  await command("Emulation.clearDeviceMetricsOverride");

  await openTarget("wasm");
  await evalExpr("invalid workspace", 'localStorage.setItem("seedscope.workspace.v1", "broken")');
  await openTarget("wasm", { clearStorage: false });
  assert.deepEqual(await evalExpr("preserve invalid workspace", `(() => {
    const $ = id => document.getElementById(id);
    $("target-spawn").click();
    return [$("inspection-seed").textContent, localStorage.getItem("seedscope.workspace.v1"),
      Boolean($("storage-warning").textContent)];
  })()`), ["2", "broken", true]);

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
      $("recipe-editor").open = true;
      if (!$("add-row").getClientRects().length) throw Error("Recipe did not open");
    })()`);
  }

  for (const targetName of Object.keys(targets)) {
    await openTarget(targetName);
    await openRecipe();
    await evalExpr(targetName + "/terrain", `(async () => {
      const $ = id => document.getElementById(id);
      const wait = async (predicate, label) => {
        for (let i = 0; i < 200; i++) {
          if (predicate()) return;
          await new Promise(resolve => setTimeout(resolve, 30));
        }
        throw Error(label + ": " + $("inspection-breakdown").textContent + $("engine-notice").textContent);
      };
      const fill = (maxSpread, min = 64, max = 68, count = 1) => window.__fillForm({
        target:"custom", x:-12800, z:-9088, mode:"general", startSeed:"0", count,
        conditions:[
          {kind:"height", min_y:min, max_y:max},
          {kind:"elevation", radius:32, min_y:min, max_y:max},
          {kind:"flatness", radius:32, max_spread:maxSpread}
        ]
      });
      const labels = ["Surface height", "Median elevation", "Terrain spread"];
      const expected = ["66.34", "66.19", "3.83"];
      for (const limit of [4, 3]) {
        fill(limit);
        for (const row of $("condition-rows").children) {
          if (!row.querySelector("[data-key=dimension]").disabled ||
              !row.querySelector("option[value=nether]").disabled ||
              !row.textContent.includes("unavailable in the Nether")) throw Error(row.textContent);
        }
        $("check-seed-input").value = "0";
        $("check-seed-button").click();
        const verdict = limit === 4 ? "Match" : "Missed";
        await wait(() => $("result-inspection-heading").textContent.includes("Checked seed · " + verdict) &&
          $("inspection-breakdown").textContent.includes("≤" + limit + " blocks"), verdict);
        const rows = $("inspection-breakdown").querySelectorAll(".condition-eval-row");
        expected.forEach((value, i) => {
          const text = rows[i].textContent;
          if (!text.includes(labels[i]) || !text.includes(value + " blocks") ||
              !text.includes("Cubiomes spline surface estimate") ||
              !rows[i].querySelector(i === 2 && limit === 3 ? ".fail" : ".pass") ||
              (i && !text.includes("Min Y=64.14, max Y=67.97")) ||
              (i && !text.includes("208 samples"))) throw Error(text);
        });
        $("start-search").click();
        await window.__waitSettled();
        if ($("results-body").rows.length !== (limit === 4 ? 1 : 0)) throw Error("Terrain search " + verdict);
      }

      fill(384, -64, 320, 8);
      $("start-search").click();
      await window.__waitSettled();
      $("view-matches").click();
      $("inspect-seed-0").click();
      await wait(() => $("inspection-breakdown").textContent.includes("≤384 blocks"), "Inspect match");
      $("pin-seed").click();
      $("next-match").click();
      await wait(() => $("comparison-detail").children.length === 2 &&
        expected.every(value => $("comparison-detail").firstElementChild.textContent.includes(value + " blocks")), "Pinned terrain");
      const sort = $("ledger-sort");
      for (const [i, key] of ["height_0", "elevation_1", "flatness_2"].entries()) {
        sort.value = key;
        if (!sort.selectedOptions[0]?.textContent.includes(labels[i])) throw Error(key);
        sort.dispatchEvent(new Event("change"));
        await wait(() => !$("measurement-status").textContent, key);
        const rows = [...$("results-body").rows];
        const values = rows.map(row => parseFloat(row.querySelector(".metric-cell").textContent));
        if (rows.length !== 8 || !values.every((v, j) => Number.isFinite(v) && (!j || values[j-1] <= v)) ||
            !rows.find(row => row.dataset.index === "0").querySelector(".metric-cell").textContent.includes(expected[i] + " blocks"))
          throw Error(key + ": " + values);
      }
    })()`);
    console.log("ok terrain-" + targetName);
  }

  // Fixed-footprint AFK farms, including the one-block boundary miss on seed 242.
  for (const targetName of ["wasm", "native"]) {
    for (const width of [1366, 390]) {
      await command("Emulation.setDeviceMetricsOverride", {width, height:844, mobile:width === 390, deviceScaleFactor:2});
      await openTarget(targetName);
      await openRecipe();
      const link = await evalExpr(targetName + "/farm/" + width, `(async () => {
        const $ = id => document.getElementById(id);
        const plot = $("coordinate-plot");
        const detail = $("inspection-breakdown");
        const wait = async (predicate, label) => {
          for (let i = 0; i < 200; i++) {
            if (predicate()) return;
            await new Promise(resolve => setTimeout(resolve, 30));
          }
          throw Error(label + " " + detail.textContent + $("engine-notice").textContent);
        };
        __fillForm({target:"origin", mode:"general", startSeed:"242", count:2000,
          conditions:[{kind:"afk_farm"}]});
        const row = $("condition-rows").firstElementChild;
        const field = key => row.querySelector('[data-key="' + key + '"]');
        const edit = (input, value) => {
          input.value = value;
          input.dispatchEvent(new Event("input", {bubbles:true}));
        };
        if (field("monument").value !== "2" || !field("dimension").options[1].disabled ||
            !row.textContent.includes("Overworld only")) throw Error("AFK defaults");
        edit(field("monument"), 1);
        if (!row.querySelector(".row-error").textContent) throw Error("One structure accepted");
        edit(row.querySelector(".farmPreset select"), "mixed");
        edit(field("afk_radius"), 91);
        $("check-seed-input").value = "242";
        $("check-seed-button").click();
        await wait(() => detail.textContent.includes("Nearest miss AFK"), "miss");
        if (plot.querySelector(".plot-farm-box")) throw Error("Miss rendered as a match");
        edit(field("afk_radius"), 92);
        $("start-search").click();
        await __waitSettled();
        $("view-matches").click();
        $("inspect-seed-0").click();
        await wait(() => detail.textContent.includes("Candidate AFK (-248.5, -883.5)") &&
          plot.querySelectorAll(".plot-farm-box").length === 2, "farm overlay");
        for (const text of ["9 × 7 exact full box", "15 × 15 watchtower core", "vertical clearance", "Jigsaw"])
          if (!detail.textContent.includes(text)) throw Error(detail.textContent);
        if (innerWidth <= 900) $("tab-map").click();
        for (const cls of ["plot-ring--afk-inner", "plot-ring--afk-despawn", "plot-ring--afk", "plot-farm-box--core"])
          if (!plot.querySelector("." + cls)?.getBoundingClientRect().width) throw Error(cls);
        const toggle = plot.querySelector('[data-map-action="toggle-highlights"]');
        toggle.click();
        await wait(() => !plot.querySelector(".plot-farm-box"), "highlights off");
        toggle.click();
        $("map-dimension").value = "nether";
        $("map-dimension").dispatchEvent(new Event("change", {bubbles:true}));
        await wait(() => !plot.querySelector(".plot-farm-box, .plot-ring--afk-inner, [data-farm-afk]"), "Nether overlay");
        $("favorite-selected").click();
        $("share-recipe").click();
        $("pin-seed").click();
        $("next-match").click();
        await wait(() => $("comparison-detail").textContent.includes("Enclosing radius"), "comparison");
        const sort = $("ledger-sort");
        sort.value = "afk_radius_0";
        sort.dispatchEvent(new Event("change", {bubbles:true}));
        await wait(() => !$("measurement-status").textContent, "sort");
        const values = [...$("results-body").rows].map(r => parseFloat(r.querySelector(".metric-cell").textContent));
        if (values.length < 2 || !values.every((v,i) => Number.isFinite(v) && (!i || v >= values[i-1])))
          throw Error("AFK sort " + values);
        return __copied.at(-1);
      })()`);
      assert.equal(JSON.parse(new URL(link).searchParams.get("conditions_v1"))[0].requirements.length, 2);
      await openTarget(targetName, {clearStorage:false});
      assert.equal(await evalExpr("farm session", `document.querySelector('[data-key="afk_radius"]')?.value`), "92");
      assert.ok(await evalExpr("farm favorite", `!!document.querySelector(".inspect-favorite")`));
      await evalExpr("clear farm storage", "localStorage.clear()");
      await navigateUrl(link);
      assert.equal(await evalExpr("farm URL", `document.querySelector('[data-key="pillager_outpost"]')?.value`), "1");
      console.log("ok fixed-footprint AFK", targetName, width);
    }
  }
  await command("Emulation.clearDeviceMetricsOverride");

  // Milestone 7: Slime chunk cluster search, single-seed check, map layer, shared AFK rings, pinning, and ledger sort
  for (const targetName of ["wasm", "native"]) {
    await openTarget(targetName);
    await openRecipe();
    await evalExpr(targetName + "/slime-cluster", `(async () => {
      const $ = id => document.getElementById(id);
      const wait = async (predicate, label) => {
        for (let i = 0; i < 200; i++) {
          if (predicate()) return;
          await new Promise(resolve => setTimeout(resolve, 30));
        }
        throw Error(label + ": " + $("inspection-breakdown").textContent + " | " + $("engine-notice").textContent);
      };
      const fillSlime = (clusterRadius, startSeed = "2120", count = 1) => window.__fillForm({
        target: "origin", mode: "general", startSeed, count,
        conditions: [{ kind: "slime_cluster", minimum: 4, radius: 128, cluster_radius: clusterRadius }],
      });

      // 1. Workshop editor gating (Nether option disabled with explanation) + pass/miss single-seed & search on 2120
      for (const limit of [26, 25]) {
        fillSlime(limit);
        const row = $("condition-rows").querySelector('[data-kind="slime_cluster"]');
        const dim = row?.querySelector('[data-key="dimension"]');
        const netherOpt = dim?.querySelector('option[value="nether"]');
        if (!row || !dim?.disabled || !netherOpt?.disabled || !netherOpt.textContent.includes("Overworld-only")) {
          throw Error("Expected slime_cluster Nether option disabled with Overworld-only explanation");
        }
        $("check-seed-input").value = "2120";
        $("check-seed-button").click();
        const verdict = limit === 26 ? "Match" : "Missed";
        await wait(() =>
          $("result-inspection-heading").textContent.includes("Checked seed · " + verdict) &&
          $("inspection-breakdown").textContent.includes("/ " + limit + " blocks"),
          "slime check " + verdict,
        );
        const evalRow = $("inspection-breakdown").querySelector(".condition-eval-row");
        const text = evalRow?.textContent ?? "";
        const expectedQualifying = limit === 26 ? "4 qualifying slime chunks (4 required)" : "0 qualifying slime chunks (4 required)";
        if (!text.includes("Slime chunk cluster") ||
            !text.includes(expectedQualifying) ||
            !text.includes("15 total in 128-block search radius") ||
            !text.includes("candidate AFK (32, -16)") ||
            !text.includes("enclosing radius 25.30 / " + limit + " blocks") ||
            !evalRow.querySelector(limit === 26 ? ".pass" : ".fail")) {
          throw Error("Unexpected slime breakdown (" + verdict + "): " + text);
        }

        if (limit === 26) {
          // 2. Overworld Slime chunks layer auto-enables, renders matched chunks + shared 24/128 AFK rings, disables in Nether
          await wait(() =>
            $("coordinate-plot").querySelector(".plot-field")?.dataset.slimeState === "ready",
            "slime layer ready",
          );
          const slimeBtn = () => $("coordinate-plot").querySelector('[data-map-action="toggle-slime"]');
          if (!slimeBtn() || slimeBtn().disabled || slimeBtn().getAttribute("aria-pressed") !== "true") {
            throw Error("Expected Slime chunks layer auto-enabled in Overworld");
          }
          const allSlime = $("coordinate-plot").querySelectorAll(".plot-slime-chunk").length;
          const matchSlime = $("coordinate-plot").querySelectorAll(".plot-slime-chunk--match").length;
          const innerRings = $("coordinate-plot").querySelectorAll(".plot-ring--afk-inner").length;
          const despawnRings = $("coordinate-plot").querySelectorAll(".plot-ring--afk-despawn").length;
          if (allSlime < 4 || matchSlime !== 4 || innerRings !== 1 || despawnRings !== 1) {
            throw Error("Unexpected Overworld slime map overlay: " + JSON.stringify({ allSlime, matchSlime, innerRings, despawnRings }));
          }

          // Issue #26 regression: map grid, scale bar, and rulers stay aligned to 16-block chunk boundaries.
          const assertChunkAlignedGrid = (requireExactChunkEdges) => {
            const plot = $("coordinate-plot");
            const scaleMatch = plot.querySelector(".plot-scale")?.textContent.match(/^(\\d+) blocks$/);
            if (!scaleMatch) throw Error("Missing plot scale label: " + plot.querySelector(".plot-scale")?.textContent);
            const scaleBlocks = Number(scaleMatch[1]);
            const chunksPerGrid = scaleBlocks / 16;
            if (scaleBlocks < 16 || scaleBlocks % 16 !== 0 || (chunksPerGrid & (chunksPerGrid - 1)) !== 0) {
              throw Error("Map grid scale must be a power-of-two multiple of 16 blocks, got " + scaleBlocks);
            }
            const lines = [...plot.querySelectorAll(".plot-grid-line, .plot-grid-axis")];
            const vLines = lines
              .filter(el => el.getAttribute("x1") === el.getAttribute("x2"))
              .map(el => Number(el.getAttribute("x1")));
            const hLines = lines
              .filter(el => el.getAttribute("y1") === el.getAttribute("y2"))
              .map(el => Number(el.getAttribute("y1")));
            if (vLines.length < 2 || hLines.length < 2) {
              throw Error("Expected visible vertical and horizontal grid lines");
            }
            const ticks = [...plot.querySelectorAll(".survey-rulers .tick-x, .survey-rulers .tick-z")];
            for (const tick of ticks) {
              const value = Number(tick.textContent);
              if (!Number.isInteger(value) || value % 16 !== 0 || value % (2 * scaleBlocks) !== 0) {
                throw Error("Ruler tick not aligned to chunk grid (" + scaleBlocks + "b): " + tick.textContent);
              }
            }
            const slimeRects = [...plot.querySelectorAll(".plot-slime-chunk")];
            const eps = 0.02;
            for (const rect of slimeRects) {
              const x0 = Number(rect.getAttribute("x"));
              const x1 = x0 + Number(rect.getAttribute("width"));
              const y0 = Number(rect.getAttribute("y"));
              const y1 = y0 + Number(rect.getAttribute("height"));
              if (vLines.some(gx => gx > x0 + eps && gx < x1 - eps)) {
                throw Error("Vertical grid line bisects a slime chunk at scale " + scaleBlocks);
              }
              if (hLines.some(gy => gy > y0 + eps && gy < y1 - eps)) {
                throw Error("Horizontal grid line bisects a slime chunk at scale " + scaleBlocks);
              }
              if (requireExactChunkEdges) {
                for (const edge of [x0, x1]) {
                  if (edge > 0.5 && edge < 99.5 && !vLines.some(gx => Math.abs(gx - edge) <= eps)) {
                    throw Error("Slime chunk X edge " + edge.toFixed(3) + " not aligned to 16-block vertical grid line");
                  }
                }
                for (const edge of [y0, y1]) {
                  if (edge > 0.5 && edge < 99.5 && !hLines.some(gy => Math.abs(gy - edge) <= eps)) {
                    throw Error("Slime chunk Z edge " + edge.toFixed(3) + " not aligned to 16-block horizontal grid line");
                  }
                }
              }
            }
            return { scaleBlocks, tickCount: ticks.length };
          };
          const expandBtn = $("expand-map");
          expandBtn.click();
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const fittedGrid = assertChunkAlignedGrid(false);
          if (fittedGrid.tickCount === 0) throw Error("Expected visible chunk-aligned ruler ticks when map is expanded");
          const zoomInBtn = $("coordinate-plot").querySelector('[data-map-action="zoom-in"]');
          const zoomOutBtn = $("coordinate-plot").querySelector('[data-map-action="zoom-out"]');
          const resetBtn = $("coordinate-plot").querySelector('[data-map-action="reset"]');
          for (let z = 0; z < 6 && !zoomInBtn.disabled; z++) {
            zoomInBtn.click();
            const state = assertChunkAlignedGrid(false);
            if (state.scaleBlocks === 16) break;
          }
          const chunkGrid = assertChunkAlignedGrid(true);
          if (chunkGrid.scaleBlocks !== 16) {
            throw Error("Expected 16-block chunk grid when zoomed in, got " + chunkGrid.scaleBlocks);
          }
          for (let z = 0; z < 6 && !zoomOutBtn.disabled; z++) {
            zoomOutBtn.click();
            assertChunkAlignedGrid(false);
          }
          resetBtn.click();
          expandBtn.click();
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

          // Switch to Nether view: Slime chunks button disables and slime/AFK overlays clear
          $("map-dimension").value = "nether";
          $("map-dimension").dispatchEvent(new Event("change", { bubbles: true }));
          await wait(() => slimeBtn()?.disabled === true, "nether slime disabled");
          if (slimeBtn().getAttribute("aria-pressed") !== "false" ||
              $("coordinate-plot").querySelectorAll(".plot-slime-chunk").length !== 0 ||
              $("coordinate-plot").querySelectorAll(".plot-ring--afk-inner").length !== 0 ||
              $("coordinate-plot").querySelectorAll(".plot-ring--afk-despawn").length !== 0) {
            throw Error("Slime chunks and AFK rings must be disabled/hidden in Nether view");
          }
          $("map-dimension").value = "overworld";
          $("map-dimension").dispatchEvent(new Event("change", { bubbles: true }));
          await wait(() =>
            $("coordinate-plot").querySelector(".plot-field")?.dataset.slimeState === "ready" &&
            $("coordinate-plot").querySelectorAll(".plot-slime-chunk--match").length === 4,
            "overworld slime restored",
          );
        }

        $("start-search").click();
        await window.__waitSettled();
        if ($("results-body").rows.length !== (limit === 26 ? 1 : 0)) {
          throw Error("Unexpected slime search count for limit " + limit + ": " + $("results-body").rows.length);
        }
      }

      // 3. Pinned comparison and ledger sorting by slime_cluster metric
      fillSlime(128, "2118", 6);
      $("start-search").click();
      await window.__waitSettled();
      $("view-matches").click();
      $("inspect-seed-0").click();
      await wait(() => $("inspection-breakdown").textContent.includes("Slime chunk cluster"), "inspect slime match");
      $("pin-seed").click();
      $("next-match").click();
      await wait(() =>
        $("comparison-detail").children.length === 2 &&
        $("comparison-detail").textContent.includes("Slime chunk cluster"),
        "pinned slime comparison",
      );

      const sort = $("ledger-sort");
      sort.value = "slime_radius_0";
      if (!sort.selectedOptions[0]?.textContent.includes("Slime cluster radius")) {
        throw Error("Missing Slime cluster radius sort option");
      }
      sort.dispatchEvent(new Event("change", { bubbles: true }));
      await wait(() => !$("measurement-status").textContent, "slime sort settled");
      const rows = [...$("results-body").rows];
      const values = rows.map(r => parseFloat(r.querySelector(".metric-cell").textContent));
      if (rows.length < 2 || !values.every((v, j) => Number.isFinite(v) && (!j || values[j - 1] <= v))) {
        throw Error("Slime ledger sort out of order: " + JSON.stringify(values));
      }
      const row2120 = rows.find(r => r.cells[0].textContent === "2120");
      if (!row2120 || !row2120.querySelector(".metric-cell").textContent.includes("25.30 blocks")) {
        throw Error("Expected seed 2120 metric cell '25.30 blocks', got: " + row2120?.querySelector(".metric-cell")?.textContent);
      }
      if (!sort.querySelector('option[value="slime_chunks_0"]')) {
        throw Error("Missing Slime chunks in cluster sort option");
      }

      // 4. Shared 24-block and 128-block AFK rings also draw for witch-hut (2120) inspection
      window.__fillForm({ target: "origin", mode: "double", startSeed: "2120", count: 1 });
      $("start-search").click();
      await window.__waitSettled();
      $("inspect-seed-0").click();
      await wait(() =>
        $("inspection-seed").textContent === "2120" &&
        $("coordinate-plot").querySelectorAll(".plot-ring--afk-inner").length === 1 &&
        $("coordinate-plot").querySelectorAll(".plot-ring--afk-despawn").length === 1,
        "witch-hut 2120 shared AFK rings",
      );
    })()`);
    console.log("ok slime-cluster-" + targetName);
  }

  let referenceMap;
  for (const targetName of Object.keys(targets)) {
    await openTarget(targetName);
    const result = await evalExpr(targetName + "/dimensions", `(async () => {
      const $ = id => document.getElementById(id);
      const all = selector => [...document.querySelectorAll(selector)];
      const wait = async predicate => {
        for (let i = 0; i < 300; i++) {
          if (predicate()) return;
          await new Promise(resolve => setTimeout(resolve, 30));
        }
        throw Error($("inspection-breakdown").textContent + $("engine-notice").textContent);
      };
      const cfg = (biome, radius) => ({
        target: "custom", x: "1", z: "-1", version: "1.21.4", mode: "general", startSeed: "2", count: 1,
        conditions: [
          { kind: "count", structure: "village", biomes: [biome], minimum: 1, radius: 479 },
          { kind: "count", dimension: "nether", structure: "fortress", minimum: 1, radius },
        ],
      });
      const matches = [(await window.__driveSearch(cfg("plains", 336))).rows.length];
      $("inspect-seed-0").click();
      $("share-result").click();
      $("share-recipe").click();
      const shared = window.__copied.slice(-2).map(link =>
        JSON.parse(new URL(link).searchParams.get("conditions_v1")));
      for (const recipe of [cfg("taiga", 336), cfg("plains", 335)]) {
        matches.push((await window.__driveSearch(recipe)).rows.length);
      }
      $("check-seed-input").value = "2";
      $("check-seed-button").click();
      await wait(() => $("result-inspection-heading").textContent.includes("Checked seed · Missed") &&
        $("inspection-breakdown").textContent.includes("335.08") && $("map-dimension"));
      const rows = all("#inspection-breakdown .condition-eval-row").map(el => el.textContent);
      const verdict = $("inspection-breakdown").textContent;
      const change = (id, value) => {
        $(id).value = value;
        $(id).dispatchEvent(new Event("change", {bubbles:true}));
      };
      const snapshot = async () => {
        const field = document.querySelector("#coordinate-plot .plot-field");
        await wait(() => field.dataset.biomeState === "ready" && field.dataset.structureState === "ready");
        const canvas = field.querySelector("canvas");
        const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        return {
          hash: pixels.reduce((h, n) => Math.imul(h ^ n, 16777619), 2166136261),
          pins: all(".plot-structure-pin").map(el => el.title.split(")")[0] + ")").sort(),
          chips: all(".plot-structure-chip").map(el => el.dataset.structureKind),
          bounds: [$("map-y").min, $("map-y").max],
          target: field.querySelector(".plot-marker").title,
          readout: $("coordinate-plot").querySelector(".plot-readout").textContent,
        };
      };
      const original = await snapshot();
      change("map-dimension", "nether");
      const nether = await snapshot();
      change("map-y", 12);
      const lower = await snapshot();
      change("map-dimension", "overworld");
      const restored = await snapshot();
      change("map-y", -32);
      const cave = await snapshot();
      const end = $("map-dimension").querySelector("option[value=end]");
      $("row-kind").value = "patch";
      $("add-row").click();
      const unsupported = document.querySelector('[data-kind=patch] [data-key=dimension] option[value=nether]');
      return { matches, shared, rows, verdict, original, nether, lower, restored, cave,
        gated: end.disabled && end.textContent.includes("unsupported") &&
          unsupported.disabled && unsupported.textContent.includes("Overworld") };
    })()`);
    assert.deepEqual(result.matches, [1, 0, 0]);
    assert.equal(result.shared.length, 2);
    for (const rows of result.shared) {
      assert.deepEqual(rows[0].biomes, ["plains"]);
      assert.equal(rows[1].dimension, "nether");
      assert.equal(rows[1].structure, "fortress");
    }
    assert.match(result.rows[0], /Pass.*Overworld blocks.*Allowed biomes: plains/);
    assert.match(result.rows[1], /Miss.*Nether blocks.*335\.08 blocks/);
    assert.ok(result.verdict.includes("Nether target (0.125, -0.125)"));
    assert.ok(result.gated);
    assert.deepEqual(result.original.bounds, ["-64", "319"]);
    assert.deepEqual(result.nether.bounds, ["0", "127"]);
    assert.deepEqual(result.nether.chips, ["fortress", "bastion", "ruined_portal_n"]);
    assert.ok(result.nether.pins.some(pin => pin.startsWith("Fortress")));
    assert.deepEqual(result.nether.pins, result.lower.pins);
    assert.match(result.nether.target, /X 0\.125, Z -0\.125/);
    assert.match(result.lower.readout, /Y=12/);
    assert.notEqual(result.original.hash, result.cave.hash);
    assert.deepEqual(result.restored, result.original);
    const maps = [result.original, result.nether, result.lower, result.cave];
    referenceMap ??= maps;
    assert.deepEqual(maps, referenceMap);
    console.log("ok dimension search, inspection and map parity " + targetName);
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
      $("center-biome").value = "swamp";
      $("center-biome").dispatchEvent(new Event("input", {bubbles:true}));
      if (!$("recipe-summary").textContent.includes("AFK biome swamp")) throw Error("Missing AFK biome");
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
      {dimension:"overworld",kind:"target",biomes:"swamp",rule:"any",y:"64"},
      {dimension:"overworld",kind:"nearby",biomes:"plains",rule:"any",y:"64",step:"1",radius:"85",shape:"circle"},
      {dimension:"overworld",kind:"count",biomes:"",structure:"village",minimum:"1",radius:"904"},
      {dimension:"overworld",kind:"count",biomes:"",structure:"pillager_outpost",minimum:"1",radius:"389"},
      {dimension:"overworld",kind:"cluster",biomes:"",structure:"village",minimum:"2",cluster_radius:"273",radius:"1601"},
      {dimension:"overworld",kind:"diversity",minimum:"2",y:"64",step:"1",radius:"85",shape:"circle"},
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
    assert.match(favAfterReload.inspectedRecipe, /Java Edition 1\.21\.4 \(Overworld\) — Double witch huts/);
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
    const filter = value => {
      $("match-query").value = value;
      $("match-query").dispatchEvent(new Event("input"));
    };
    filter("no matches");
    if (!$("copy-visible-results").disabled) throw Error("Empty copy enabled");
    const digit = [..."0123456789"].find(d => {
      const n = seeds.filter(seed => seed.includes(d)).length;
      return n > 1 && n < seeds.length;
    });
    if (!digit) throw Error("Need a partial filter");
    filter(digit);
    $("copy-visible-results").click();
    const copied = __copied.at(-1);
    filter(seeds[0]);
    $("match-query").dispatchEvent(new Event("input"));
    const visible = rows.filter(row => !row.hidden).length;
    $("export-results").click();
    const csv = await window.__downloads.at(-1).blob.text();
    return { seeds, inspected, visible, csv, copied, digit };
  })()`);
  assert.deepEqual(sortedView.seeds, bigUninterrupted.rows.map(row => row[0]).reverse());
  assert.equal(sortedView.inspected, sortedView.seeds[1]);
  assert.equal(sortedView.visible, 1);
  assert.equal(sortedView.copied, sortedView.seeds.filter(seed => seed.includes(sortedView.digit)).join("\n"));
  assert.deepEqual(sortedView.csv.trimEnd().split("\n").slice(1).map(row => row.split(",")[0]), [...sortedView.seeds].reverse());
  console.log(`ok saved-session-reload-resume (paused at ${pausedBeforeReload.pausedScanned}/160000 -> reloaded -> resumed exact ${bigUninterrupted.rows.length} >2^53 matches)`);

  const extensionRecipe = { target: "origin", mode: "general", startSeed: "9007199254740993",
    count: "12", minVillages: 1, villageRadius: 1024, threads: 1 };
  for (const name of ["wasm", "native"]) {
    await openTarget(name);
    const baseline = await evalExpr(name + "/uncapped", `(async () => {
      const out = await __driveSearch(${JSON.stringify(extensionRecipe)});
      document.querySelectorAll(".favorite-result")[3].click();
      document.getElementById("reset-sessions").click();
      return out.rows.map(row => row[0]);
    })()`);
    assert.ok(baseline.length > 3);
    const initial = await evalExpr(name + "/capped", `(async () => {
      await __driveSearch(${JSON.stringify({ ...extensionRecipe, maxResults: 2 })});
      document.querySelector(".favorite-result").click();
      return JSON.parse(localStorage.getItem("seedscope.sessions.v2")).items[0];
    })()`);
    assert.equal(initial.completionReason, "max_results");
    assert.equal(initial.scanned, Number(BigInt(baseline[1]) - BigInt(extensionRecipe.startSeed) + 1n));
    await openTarget(name, { clearStorage: false });
    const extended = await evalExpr(name + "/extend", `(async () => {
      const $ = id => document.getElementById(id);
      const sizes = [];
      while (!$("toggle-search").hidden && sizes.length < 12) {
        $("toggle-search").click();
        await __waitSettled();
        sizes.push($("results-body").rows.length);
      }
      const saved = JSON.parse(localStorage.getItem("seedscope.sessions.v2"));
      return { sizes, ids: saved.items.map(item => item.id), scanned: saved.items[0].scanned,
        rows: [...$("results-body").rows].map(row => row.cells[0].textContent),
        stars: [...document.querySelectorAll('.favorite-result[aria-pressed="true"]')].map(b => b.dataset.resultIndex),
        favorites: $("favorites-count").textContent };
    })()`);
    assert.equal(extended.sizes[0], 4);
    assert.deepEqual(extended.rows, baseline);
    assert.equal(extended.scanned, Number(extensionRecipe.count));
    assert.deepEqual(extended.ids, [initial.id]);
    assert.deepEqual(extended.stars, ["0", "3"]);
    assert.equal(extended.favorites, "2");
    console.log("ok restored-capped-extension-" + name);
  }

  await evalExpr("break sessions", 'localStorage.setItem("seedscope.sessions.v2", "broken")');
  await openTarget("native", { clearStorage: false });
  assert.deepEqual(await evalExpr("review and repair sessions", `(async () => {
    const $ = id => document.getElementById(id);
    const key = "seedscope.sessions.v2";
    const favorites = localStorage.getItem("seedscope.favorites.v2");
    document.querySelector("#storage-warning a").click();
    const preview = $("diagnostics-preview").value;
    const { storage } = JSON.parse(preview);
    $("copy-diagnostics").click();
    $("export-diagnostics").click();
    const exported = await __downloads.at(-1).blob.text();
    const before = localStorage.getItem(key);
    $("reset-sessions").click();
    const removed = localStorage.getItem(key);
    await __driveSearch(${JSON.stringify(extensionRecipe)});
    return [$("storage-diagnostics").open, storage.sessions.status, storage.favorites.status,
      preview === exported, preview === __copied.at(-1), before, removed,
      JSON.parse(localStorage.getItem(key)).items.length, $("favorites-count").textContent,
      favorites === localStorage.getItem("seedscope.favorites.v2")];
  })()`), [true, "malformed", "ok", true, true, "broken", null, 1, "2", true]);

  await evalExpr("invalid favorites and future workspace", `(() => {
    localStorage.setItem("seedscope.favorites.v2", "[null]");
    localStorage.setItem("seedscope.workspace.v1", JSON.stringify({ schemaVersion: 99 }));
  })()`);
  await openTarget("native", { clearStorage: false });
  assert.deepEqual(await evalExpr("isolate malformed favorites", `(() => {
    const $ = id => document.getElementById(id);
    const { storage } = JSON.parse($("diagnostics-preview").value);
    const sessions = localStorage.getItem("seedscope.sessions.v2");
    $("reset-favorites").click();
    const workspace = localStorage.getItem("seedscope.workspace.v1");
    $("reset-workspace").click();
    return [storage.favorites.status, storage.workspace.status, JSON.parse(workspace).schemaVersion,
      localStorage.getItem("seedscope.favorites.v2"), localStorage.getItem("seedscope.workspace.v1"),
      localStorage.getItem("seedscope.sessions.v2") === sessions];
  })()`), ["malformed", "unsupported", 99, null, null, true]);

  for (const [error, expected] of [["SecurityError", "unavailable"], ["QuotaExceededError", "quota_exceeded"]]) {
    await openTarget("wasm");
    const { identifier } = await command("Page.addScriptToEvaluateOnNewDocument", { source: `
      Storage.prototype.setItem = () => { throw new DOMException("blocked", "${error}"); };
      if ("${error}" === "SecurityError") Storage.prototype.getItem = Storage.prototype.setItem;
    ` });
    await openTarget("wasm", { clearStorage: false });
    await command("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    assert.deepEqual(await evalExpr(error, `(async () => {
      document.getElementById("open-guide").click();
      document.getElementById("skip-tour").click();
      if (!document.getElementById("tour-coachmark").hidden) throw Error("Blocked guide storage");
      const out = await __driveSearch(${JSON.stringify(extensionRecipe)});
      const report = JSON.parse(document.getElementById("diagnostics-preview").value);
      return [report.availability, report.storage.sessions.status, out.rows.length > 0, !!out.csv.text];
    })()`), [expected, "unavailable", true, true]);
  }
  console.log("ok storage diagnostics, scoped reset and blocked storage");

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
    assert.equal(timeLimitOut.toggleHidden, false);
    if (targetName === "native") await openTarget(targetName, { clearStorage: false });
    const extension = await evalExpr(targetName + "/extend-time", `(async () => {
      const started = performance.now();
      document.getElementById("toggle-search").click();
      await __waitSettled(20000);
      const session = JSON.parse(localStorage.getItem("seedscope.sessions.v2")).items[0];
      return [performance.now() - started, session.elapsedSeconds, session.completionReason];
    })()`);
    assert.ok(extension[0] >= 900 && extension[1] >= 1.8, JSON.stringify(extension));
    assert.equal(extension[2], "max_time");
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
      const pointBiomes = [...$("inspector-coordinates").querySelectorAll(".plot-point-biome")].map((el) => el.textContent);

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
      const hut1Btn = $("inspector-coordinates").querySelectorAll(".plot-coordinate-btn")[2];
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
    assert.equal(m.initialRings, 4, `${targetName}: expected target + AFK inner/despawn/configured match rings`);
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

  // Milestone 2: Single-seed exploration, per-condition breakdown, and descriptive saved session titles
  for (const targetName of ["wasm", "native"]) {
    await openTarget(targetName);
    await openRecipe();
    const m2 = await evalExpr(`m2-single-seed-${targetName}`, `(async () => {
      const $ = id => document.getElementById(id);
      const waitFor = async (fn, msg) => {
        for (let i = 0; i < 120; i++) {
          if (fn()) return;
          await new Promise(r => setTimeout(r, 30));
        }
        throw new Error("Timed out waiting for: " + msg);
      };

      // 1. Boundary pass: seed 2, 1 village within 453 blocks of estimated spawn
      window.__fillForm({
        target: "spawn", version: "1.21.4", mode: "general", startSeed: "0", count: 8,
        conditions: [{ kind: "count", structure: "village", minimum: 1, radius: 453 }],
      });
      $("check-seed-input").value = "2";
      $("check-seed-button").click();
      await waitFor(() => $("result-inspection-heading").textContent.includes("Checked seed · Match") && $("inspection-breakdown").textContent.includes("452.83"), "boundary pass");
      const passHeading = $("result-inspection-heading").textContent;
      const passShareHidden = $("share-result").hidden;
      const passTarget = $("inspection-target").textContent;
      const passBreakdown = $("inspection-breakdown").textContent;

      // 2. Shrink radius by 1 block -> boundary miss with nearest excluded distance
      window.__fillForm({
        target: "spawn", version: "1.21.4", mode: "general", startSeed: "0", count: 8,
        conditions: [{ kind: "count", structure: "village", minimum: 1, radius: 452 }],
      });
      $("check-seed-input").value = "2";
      $("check-seed-button").click();
      await waitFor(() => $("result-inspection-heading").textContent.includes("Checked seed · Missed") && $("inspection-breakdown").textContent.includes("Nearest excluded"), "boundary miss");
      const missHeading = $("result-inspection-heading").textContent;
      const missShareHidden = $("share-result").hidden;
      const missBreakdown = $("inspection-breakdown").textContent;

      // 3. Multi-condition non-short-circuiting: row 1 fails (452), row 2 passes (3+ villages within 1024)
      window.__fillForm({
        target: "spawn", version: "1.21.4", mode: "general", startSeed: "0", count: 8,
        conditions: [
          { kind: "count", structure: "village", minimum: 1, radius: 452 },
          { kind: "count", structure: "village", minimum: 3, radius: 1024 },
        ],
      });
      $("check-seed-input").value = "2";
      $("check-seed-button").click();
      await waitFor(() => document.querySelectorAll("#inspection-breakdown .condition-eval-row").length === 2, "multi-condition breakdown");
      const badges = [...document.querySelectorAll("#inspection-breakdown .eval-badge")].map(el => el.textContent);
      const multiText = $("inspection-breakdown").textContent;

      // 4. Draft edit after check retains evaluated seed & breakdown, offers restore
      document.querySelector('[data-key="radius"]').value = "900";
      document.querySelector('[data-key="radius"]').dispatchEvent(new Event("input", { bubbles: true }));
      const draftStatusAfterEdit = $("draft-status").textContent;
      const restoreDisabledAfterEdit = $("restore-run").disabled;
      const seedKeptAfterEdit = $("inspection-seed").textContent;
      $("restore-run").click();
      const restoredRadius = document.querySelector('[data-key="radius"]').value;

      // 5. Invalid seed input shows error without disturbing current inspection
      $("check-seed-input").value = "not-a-seed";
      $("check-seed-button").click();
      const invalidErr = $("check-seed-error").textContent;
      const seedAfterInvalid = $("inspection-seed").textContent;

      // 6. Descriptive saved session titles for two identically ranged searches (0-7)
      window.__fillForm({
        target: "spawn", version: "1.21.4", mode: "general", startSeed: "0", count: 8,
        conditions: [{ kind: "count", structure: "village", minimum: 3, radius: 1024 }],
      });
      $("start-search").click();
      await window.__waitSettled();
      const firstMatchCount = $("results-body").children.length;

      window.__fillForm({
        target: "origin", version: "1.21.4", mode: "general", startSeed: "0", count: 8,
        conditions: [{ kind: "count", structure: "village", minimum: 1, radius: 1024 }],
      });
      $("start-search").click();
      await window.__waitSettled();
      const secondMatchCount = $("results-body").children.length;

      const sessionTitles = [...document.querySelectorAll("#sessions-list .session-item-top strong")].map(el => el.textContent);
      // Restore the older session (index 1) and verify its settings and results recover
      document.querySelectorAll("#sessions-list .load-session")[1].click();
      const restoredMin = document.querySelector('[data-key="minimum"]').value;
      const restoredMatchCount = $("results-body").children.length;

      return {
        passHeading, passShareHidden, passTarget, passBreakdown,
        missHeading, missShareHidden, missBreakdown,
        badges, multiText,
        draftStatusAfterEdit, restoreDisabledAfterEdit, seedKeptAfterEdit, restoredRadius,
        invalidErr, seedAfterInvalid,
        firstMatchCount, secondMatchCount, sessionTitles, restoredMin, restoredMatchCount,
      };
    })()`);

    assert.equal(m2.passHeading, "Checked seed · Match");
    assert.equal(m2.passShareHidden, false, `${targetName}: Share result must be enabled for a matched checked seed`);
    assert.match(m2.passTarget, /^Evaluated target: Estimated spawn\./);
    assert.match(m2.passBreakdown, /Estimated spawn \(-24, 8\)/);
    assert.match(m2.passBreakdown, /452\.83 blocks/);
    assert.equal(m2.missHeading, "Checked seed · Missed");
    assert.equal(m2.missShareHidden, true, `${targetName}: Share result must be hidden for a missed checked seed`);
    assert.match(m2.missBreakdown, /Nearest excluded: \(-408, 248\), 452\.83 blocks/);
    assert.deepEqual(m2.badges, ["Miss", "Pass"]);
    assert.match(m2.multiText, /4 villages within 1,024 blocks/);
    assert.equal(m2.draftStatusAfterEdit, "Changed since last run");
    assert.equal(m2.restoreDisabledAfterEdit, false);
    assert.equal(m2.seedKeptAfterEdit, "2");
    assert.equal(m2.restoredRadius, "452");
    assert.match(m2.invalidErr, /signed 64-bit/i);
    assert.equal(m2.seedAfterInvalid, "2");
    assert.equal(m2.sessionTitles.length, 2);
    assert.notEqual(m2.sessionTitles[0], m2.sessionTitles[1], `${targetName}: identically ranged sessions must have distinct titles`);
    assert.match(m2.sessionTitles[0], /1\+ village ≤1,024 — Origin \(Java 1\.21\.4\)/);
    assert.match(m2.sessionTitles[1], /3\+ villages ≤1,024 — Estimated spawn \(Java 1\.21\.4\)/);
    assert.equal(m2.restoredMin, "3");
    assert.equal(m2.restoredMatchCount, m2.firstMatchCount);
    console.log(`ok m2-single-seed-and-sessions-${targetName}`);
  }

  // Milestone 8: Fortress biome surround controls, validation, Inspector evidence, Nether map circle, and Stop/Continue.
  for (const targetName of ["wasm", "native"]) {
    await openTarget(targetName);
    const m8 = await evalExpr(`m8-fortress-surround-${targetName}`, `(async () => {
      const $ = id => document.getElementById(id);
      const waitCheckDone = async () => {
        const deadline = Date.now() + 20000;
        while (Date.now() < deadline) {
          if (!$("check-seed-button").disabled && $("inspection-breakdown").textContent !== "Evaluating conditions…") {
            await new Promise(r => setTimeout(r, 80));
            return;
          }
          await new Promise(r => setTimeout(r, 30));
        }
        throw new Error("Timed out waiting for fortress surround check");
      };

      // 1. Add Nether Fortress count row, toggle surround ON -> defaults (128, 95, soul_sand_valley, warped_forest).
      $("mode").value = "general";
      $("mode").dispatchEvent(new Event("change", { bubbles: true }));
      $("clear-conditions").click();
      $("row-kind").value = "count";
      $("add-row").click();
      const dimSel = document.querySelector('[data-key="dimension"]');
      dimSel.value = "nether";
      dimSel.dispatchEvent(new Event("input", { bubbles: true }));
      const structSel = document.querySelector('[data-key="structure"]');
      structSel.value = "fortress";
      structSel.dispatchEvent(new Event("change", { bubbles: true }));
      const toggle = document.querySelector('[data-surround-key="enabled"]');
      const initiallyChecked = toggle.checked;
      toggle.checked = true;
      toggle.dispatchEvent(new Event("change", { bubbles: true }));
      const defaults = [
        document.querySelector('[data-surround-key="radius"]').value,
        document.querySelector('[data-surround-key="minimum_percent"]').value,
        document.querySelector('[data-surround-key="biomes"]').value,
      ];

      // Switching structure to bastion must hide/disable and uncheck surround.
      structSel.value = "bastion";
      structSel.dispatchEvent(new Event("change", { bubbles: true }));
      const hiddenOnBastion = toggle.disabled && !toggle.checked;

      // Switch back to fortress and verify invalid bound rejection (129).
      structSel.value = "fortress";
      structSel.dispatchEvent(new Event("change", { bubbles: true }));
      toggle.checked = true;
      toggle.dispatchEvent(new Event("change", { bubbles: true }));
      document.querySelector('[data-surround-key="radius"]').value = "129";
      $("start-search").click();
      await new Promise(r => setTimeout(r, 40));
      const invalidBoundErr = document.querySelector(".row-error").textContent || $("recipe-error").textContent;

      // 2. Passing fortress surround check on seed 11 (min 1, R=512, center=soul_sand_valley, r=128, 95%).
      window.__fillForm({
        target: "origin", version: "1.21.4", mode: "general", startSeed: "11", count: 1,
        conditions: [{
          kind: "count", dimension: "nether", structure: "fortress", minimum: 1, radius: 512,
          biomes: ["soul_sand_valley"],
          surround: { radius: 128, minimum_percent: 95, biomes: ["soul_sand_valley", "warped_forest"] },
        }],
      });
      $("check-seed-input").value = "11";
      $("check-seed-button").click();
      await waitCheckDone();
      const passBreakdown = $("inspection-breakdown").textContent;
      const passNote = document.querySelector(".surround-limitation-note")?.textContent ?? "";

      // Map starts on Overworld -> no surround ring; switch to Nether -> surround pass ring + Y=64 label!
      const overworldRings = document.querySelectorAll(".plot-ring--surround-pass, .plot-ring--surround-miss").length;
      const mapDim = document.getElementById("map-dimension");
      mapDim.value = "nether";
      mapDim.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise(r => setTimeout(r, 80));
      const netherPassRings = document.querySelectorAll(".plot-ring--surround-pass").length;
      const netherLabelBeforeY = document.querySelector(".plot-ring-label")?.textContent ?? "";
      const mapY = document.getElementById("map-y");
      mapY.value = "32";
      mapY.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise(r => setTimeout(r, 80));
      const netherLabelAfterY = document.querySelector(".plot-ring-label")?.textContent ?? "";

      // Share recipe URL preserves surround.
      $("share-recipe").click();
      await new Promise(r => setTimeout(r, 40));
      const sharedUrl = window.__copied.at(-1) ?? "";

      // 3. Failed row with 1 pass + 1 coverage miss (seed 11, min 2).
      window.__fillForm({
        target: "origin", version: "1.21.4", mode: "general", startSeed: "11", count: 1,
        conditions: [{
          kind: "count", dimension: "nether", structure: "fortress", minimum: 2, radius: 512,
          biomes: ["soul_sand_valley"],
          surround: { radius: 128, minimum_percent: 95, biomes: ["soul_sand_valley", "warped_forest"] },
        }],
      });
      $("check-seed-input").value = "11";
      $("check-seed-button").click();
      await waitCheckDone();
      const missBreakdown = $("inspection-breakdown").textContent;

      // 4. Outside-only fortress (seed 0, R=200) -> coverage untested, no surround ring.
      window.__fillForm({
        target: "origin", version: "1.21.4", mode: "general", startSeed: "0", count: 1,
        conditions: [{
          kind: "count", dimension: "nether", structure: "fortress", minimum: 1, radius: 200,
          surround: { radius: 128, minimum_percent: 95, biomes: ["nether_wastes"] },
        }],
      });
      $("check-seed-input").value = "0";
      $("check-seed-button").click();
      await waitCheckDone();
      const outsideBreakdown = $("inspection-breakdown").textContent;
      const outsideRings = document.querySelectorAll(".plot-ring--surround-pass, .plot-ring--surround-miss").length;

      return {
        initiallyChecked, defaults, hiddenOnBastion, invalidBoundErr,
        passBreakdown, passNote, overworldRings, netherPassRings,
        netherLabelBeforeY, netherLabelAfterY, sharedUrl,
        missBreakdown, outsideBreakdown, outsideRings,
      };
    })()`);

    assert.equal(m8.initiallyChecked, false);
    assert.deepEqual(m8.defaults, ["128", "95", "soul_sand_valley, warped_forest"]);
    assert.equal(m8.hiddenOnBastion, true);
    assert.match(m8.invalidBoundErr, /128/);
    assert.match(m8.passBreakdown, /51,433\/51,433 \(100\.00%, required ≥95%/);
    assert.match(m8.passNote, /Y=64.*crossroad.*perimeter-free/i);
    assert.equal(m8.overworldRings, 0, `${targetName}: Overworld map must not draw Nether surround ring`);
    assert.equal(m8.netherPassRings, 1, `${targetName}: Nether map must draw surround pass ring`);
    assert.match(m8.netherLabelBeforeY, /Y=64 · 100\.00%/);
    assert.match(m8.netherLabelAfterY, /Y=64 · 100\.00%/, `${targetName}: surround Y=64 label must stay independent of map slice Y`);
    assert.match(decodeURIComponent(m8.sharedUrl), /"surround":\{"radius":128,"minimum_percent":95,"biomes":\["soul_sand_valley","warped_forest"\]\}/);
    assert.match(m8.missBreakdown, /Nearest qualifying: \(-328, 136\).*51,433\/51,433/);
    assert.match(m8.missBreakdown, /Nearest coverage miss: \(-328, -376\).*18,849\/51,433 \(36\.64%/);
    assert.match(m8.outsideBreakdown, /Nearest excluded: \(248, 40\).*coverage untested/);
    assert.equal(m8.outsideRings, 0);

    // 5. Stop/Continue under load on fortress surround matches uninterrupted results with no gaps or duplicates.
    const surroundScanCfg = {
      target: "origin", version: "1.21.4", mode: "general", threads: 2, startSeed: "0", count: "25",
      conditions: [{
        kind: "count", dimension: "nether", structure: "fortress", minimum: 1, radius: 512,
        surround: { radius: 128, minimum_percent: 95, biomes: ["soul_sand_valley", "warped_forest"] },
      }],
    };
    const uninterrupted = await evaluateOnTarget(targetName, `m8-surround-scan-${targetName}`, `window.__driveSearch(${JSON.stringify(surroundScanCfg)})`);
    const paused = await evaluateOnTarget(targetName, `m8-surround-pause-${targetName}`, `window.__drivePauseContinue(${JSON.stringify(surroundScanCfg)}, 1)`);
    assert.deepEqual(paused.out.rows, uninterrupted.rows, `${targetName}: Pause/Continue must match uninterrupted surround scan`);
    assert.ok(uninterrupted.rows.some(([seed]) => seed === "11"), `${targetName}: seed 11 must match default fortress surround`);
    console.log(`ok m8-fortress-surround-${targetName} (${uninterrupted.rows.length} matches in 0..25, pause ${paused.pauses[0].pauseMs.toFixed(1)} ms)`);

    // Issue #29: one-click landmark coordinate & /tp copy actions + quick CSV/JSON export + mobile fit.
    const issue29 = await evaluateOnTarget(targetName, `issue-29-tp-export-${targetName}`, `(async () => {
      const $ = (id) => document.getElementById(id);
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const doubleCfg = {
        target: "origin", version: "1.21.4", mode: "double", threads: 2, startSeed: "2120", count: "1",
        spawnRadius: 512, hutRadius: 128, conditions: [],
      };
      await window.__driveSearch(doubleCfg);
      const quickDisabledAfter = [$("quick-export-csv").disabled, $("quick-export-json").disabled, $("export-results-json").disabled];
      const drawerBefore = $("results").dataset.drawer;

      // Quick CSV & JSON export in preview mode (without expanding full table)
      $("quick-export-csv").click();
      const quickCsvDl = window.__downloads.at(-1);
      const quickCsvText = await quickCsvDl.blob.text();
      $("quick-export-json").click();
      const quickJsonDl = window.__downloads.at(-1);
      const quickJson = JSON.parse(await quickJsonDl.blob.text());

      // Inspect first result (seed 2120) -> Target, Candidate AFK, Hut 1, Hut 2
      document.querySelector(".inspect-result").click();
      await sleep(120);
      const rows = [...$("inspector-coordinates").querySelectorAll(".plot-coordinate-row")];
      const nestedCount = $("inspector-coordinates").querySelectorAll(".plot-coordinate-btn button").length;
      const targetCoordsBtn = rows[0]?.querySelector('[data-copy-kind="coords"]');
      const targetTpBtn = rows[0]?.querySelector('[data-copy-kind="tp"]');
      const hut1TpBtn = rows[2]?.querySelector('[data-copy-kind="tp"]');
      const hut2CoordsBtn = rows[3]?.querySelector('[data-copy-kind="coords"]');

      const rectOf = (el) => {
        const r = el.getBoundingClientRect();
        return { w: Math.round(r.width), h: Math.round(r.height) };
      };
      const sizes = [targetCoordsBtn, targetTpBtn, hut1TpBtn, hut2CoordsBtn].map(rectOf);

      targetCoordsBtn.focus();
      targetCoordsBtn.click();
      await sleep(40);
      const copiedTargetCoords = window.__copied.at(-1);
      const targetCoordsStatus = $("copy-coord-status").textContent.trim();
      const focusPreserved = document.activeElement === targetCoordsBtn && !targetCoordsBtn.disabled;
      const copiedAttrSet = targetCoordsBtn.hasAttribute("data-copied");

      hut1TpBtn.click();
      await sleep(40);
      const copiedHut1Tp = window.__copied.at(-1);
      const hut1TpStatus = $("copy-coord-status").textContent.trim();

      // Simulate clipboard rejection -> data-failed + "Copy failed"
      const origWrite = navigator.clipboard.writeText;
      navigator.clipboard.writeText = () => Promise.reject(new Error("denied"));
      hut2CoordsBtn.click();
      await sleep(40);
      const failedAttrSet = hut2CoordsBtn.hasAttribute("data-failed");
      const failedStatus = $("copy-coord-status").textContent.trim();
      navigator.clipboard.writeText = origWrite;

      const desktopOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      return {
        quickDisabledAfter, drawerBefore,
        quickCsvName: quickCsvDl.download, quickCsvText,
        quickJsonName: quickJsonDl.download, quickJson,
        rowCount: rows.length, nestedCount, sizes,
        copiedTargetCoords, targetCoordsStatus, focusPreserved, copiedAttrSet,
        copiedHut1Tp, hut1TpStatus, failedAttrSet, failedStatus, desktopOverflow,
      };
    })()`);

    assert.deepEqual(issue29.quickDisabledAfter, [false, false, false]);
    assert.equal(issue29.quickCsvName, "double-hut-results.csv");
    assert.match(issue29.quickCsvText, /^seed,afk_x,afk_z,huts\n2120,/);
    assert.equal(issue29.quickJsonName, "double-hut-results.json");
    assert.equal(issue29.quickJson.version, "1.21.4");
    assert.equal(issue29.quickJson.mode, "double");
    assert.equal(issue29.quickJson.results.length, 1);
    assert.equal(issue29.quickJson.results[0].seed, "2120");
    assert.ok(issue29.rowCount >= 4, `${targetName}: expected Target, AFK, Hut 1, Hut 2 rows`);
    assert.equal(issue29.nestedCount, 0, `${targetName}: copy buttons must not be nested inside .plot-coordinate-btn`);
    for (const s of issue29.sizes) {
      assert.ok(s.w >= 24 && s.h >= 24, `${targetName}: copy button ${s.w}x${s.h} below 24x24px`);
    }
    assert.equal(issue29.copiedTargetCoords, "0, 0");
    assert.match(issue29.targetCoordsStatus, /Copied Target coordinates/);
    assert.equal(issue29.focusPreserved, true);
    assert.equal(issue29.copiedAttrSet, true);
    assert.match(issue29.copiedHut1Tp, /^\/tp @s -?\d+ ~ -?\d+$/);
    assert.match(issue29.hut1TpStatus, /Copied \/tp for Hut 1/);
    assert.equal(issue29.failedAttrSet, true);
    assert.match(issue29.failedStatus, /Copy failed/);
    assert.equal(issue29.desktopOverflow, 0);

    // Check 390x844 phone header overflow with quick CSV/JSON buttons visible
    await command("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, mobile: true, deviceScaleFactor: 1 });
    const phoneOverflow = await evalExpr(`issue-29-phone-${targetName}`, `(() => {
      const $ = (id) => document.getElementById(id);
      const r = $("results").getBoundingClientRect();
      const csv = $("quick-export-csv").getBoundingClientRect();
      const json = $("quick-export-json").getBoundingClientRect();
      return {
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        csvInside: csv.left >= r.left - 1 && csv.right <= r.right + 1,
        jsonInside: json.left >= r.left - 1 && json.right <= r.right + 1,
      };
    })()`);
    await command("Emulation.setDeviceMetricsOverride", { width: 1366, height: 768, mobile: false, deviceScaleFactor: 1 });
    assert.equal(phoneOverflow.overflow, 0, `${targetName}: phone 390px horizontal overflow`);
    assert.equal(phoneOverflow.csvInside, true, `${targetName}: quick CSV button clipped on phone`);
    assert.equal(phoneOverflow.jsonInside, true, `${targetName}: quick JSON button clipped on phone`);
    console.log(`ok issue-29-tp-export-${targetName}`);
  }

  console.log(
    `PASS: headless Chrome (crossOriginIsolated=false) verified ${scenarios.length} parity scenarios plus live progress, exact Pause/Continue, immediate Cancel, shareable recipe URLs, favorites persistence, saved session reload/resume, scan time limits, interactive biome map + structure pin parity, and Milestone 2 single-seed inspection + descriptive session titles across browser WASM Workers, native /app/, and static ?api= loopback.`,
  );
} finally {
  native.kill();
  staticServer.close();
  await chrome.close();
}
