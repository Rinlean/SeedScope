import assert from "node:assert/strict";

// Native Java 1.21.4 reference rows: seed, AFK X/Z, and ordered hut chunk centers.
const DOUBLE_ORIGIN_ROWS = [
  ["2120", "-96", "-360", "(-200, -392) · (8, -328)"],
  ["2142", "-80", "72", "(-168, 24) · (8, 120)"],
  ["2260", "-72", "-296", "(-184, -312) · (40, -280)"],
  ["2566", "-72", "-248", "(-168, -280) · (24, -216)"],
  ["3564", "456", "64", "(376, 40) · (536, 88)"],
  ["3621", "80", "448", "(24, 376) · (136, 520)"],
  ["4558", "312", "-16", "(280, -136) · (344, 104)"],
  ["5122", "240", "448", "(280, 376) · (200, 520)"],
  ["7859", "464", "112", "(376, 200) · (552, 24)"],
  ["9063", "-384", "-72", "(-328, -184) · (-440, 40)"],
  ["9487", "-96", "80", "(-216, 88) · (24, 72)"],
  ["9717", "440", "-224", "(344, -200) · (536, -248)"],
];

const QUAD_SPAWN_ROW = ["54382", "-68", "380", "(-184, 168) · (-184, 584) · (72, 168) · (24, 600)"];

export function assertKnownSearches({ doubleOrigin, quadSpawnBiomes }, name) {
  assert.equal(doubleOrigin.status, "Search complete", `${name}: ${doubleOrigin.notice}`);
  assert.equal(doubleOrigin.count, "12");
  assert.ok(
    doubleOrigin.workersScanned >= 2 && doubleOrigin.workersCompleted >= 2,
    `${name}: expected multi-worker execution (>=2 workers), got scanned=${doubleOrigin.workersScanned}, completed=${doubleOrigin.workersCompleted}`,
  );
  assert.deepEqual(doubleOrigin.rows, DOUBLE_ORIGIN_ROWS, `${name}: double-hut origin rows differ from native results`);
  assert.deepEqual(doubleOrigin.inspected, { seed: "2120", markers: 4 });

  assert.equal(quadSpawnBiomes.status, "Search complete", `${name}: ${quadSpawnBiomes.notice}`);
  assert.equal(quadSpawnBiomes.count, "1");
  assert.deepEqual(quadSpawnBiomes.rows, [QUAD_SPAWN_ROW], `${name}: filtered quad-hut spawn row differs from native results`);
  assert.deepEqual(quadSpawnBiomes.inspected, { seed: "54382", markers: 6 });
}

export const drivePage = `
Object.defineProperty(navigator, "hardwareConcurrency", { value: 4, configurable: true });
window.__workerStats = { nextId: 0, created: 0, scannedWorkers: new Set(), completedWorkers: new Set() };
const NativeWorker = window.Worker;
window.Worker = class TrackedWorker extends NativeWorker {
  constructor(...args) {
    super(...args);
    this.__workerId = window.__workerStats.nextId++;
    window.__workerStats.created += 1;
    this.addEventListener("message", ({ data }) => {
      if (data && data.type === "done") window.__workerStats.completedWorkers.add(this.__workerId);
    });
  }
  postMessage(message, ...rest) {
    if (message && message.type === "scan") window.__workerStats.scannedWorkers.add(this.__workerId);
    return super.postMessage(message, ...rest);
  }
};

window.__runStaticCheck = async () => {
  const $ = (id) => document.getElementById(id);
  if ($("engine-badge")?.textContent.trim() !== "In-browser engine" || !$("start-search")) {
    throw new Error("Expected the full SeedScope static app with the in-browser engine");
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const set = (id, value) => {
    const el = $(id);
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const run = async (cfg) => {
    window.__workerStats.scannedWorkers.clear();
    window.__workerStats.completedWorkers.clear();
    $("target-" + cfg.target).click();
    set("version", cfg.version ?? "1.21.4");
    set("mode", cfg.mode);
    set("threads", cfg.threads ?? 4);
    set("spawn-radius", cfg.spawnRadius ?? 512);
    set("hut-radius", cfg.hutRadius ?? 128);
    set("center-biome", cfg.centerBiome ?? "");
    $("clear-conditions").click();
    for (const [kind, name] of [["target", cfg.targetBiome], ["nearby", cfg.nearbyBiome]]) {
      if (!name) continue;
      set("row-kind", kind);
      $("add-row").click();
      const row = $("condition-rows").lastElementChild;
      set(row.querySelector('[data-key="biomes"]').id, name);
      if (kind === "nearby") set(row.querySelector('[data-key="radius"]').id, cfg.nearbyRadius);
    }
    set("start-seed", cfg.startSeed);
    set("seed-count", cfg.count);
    const started = performance.now();
    $("start-search").click();
    const deadline = Date.now() + 60_000;
    do {
      await sleep(25);
      if (Date.now() > deadline) throw new Error("Search timed out: " + $("engine-notice").textContent);
    } while ($("results").getAttribute("aria-busy") === "true");
    const rows = [...$("results-body").rows].map((row) => [...row.cells].slice(0, 4).map((cell) => cell.textContent));
    let inspected = null;
    if (cfg.inspectFirst && rows.length > 0) {
      document.querySelector(".inspect-result").click();
      inspected = {
        seed: $("inspection-seed").textContent,
        markers: $("coordinate-plot").querySelectorAll(".plot-grid .plot-marker").length,
      };
    }
    return {
      clickToResultsMs: performance.now() - started,
      status: $("results-status").textContent,
      notice: $("engine-notice").textContent,
      count: $("result-count").textContent,
      rows,
      inspected,
      workersScanned: window.__workerStats.scannedWorkers.size,
      workersCompleted: window.__workerStats.completedWorkers.size,
    };
  };

  const doubleOrigin = await run({
    target: "origin",
    mode: "double",
    threads: 4,
    startSeed: "0",
    count: "10000",
    inspectFirst: true,
  });

  const quadSpawnBiomes = await run({
    target: "spawn",
    mode: "quad",
    threads: 2,
    spawnRadius: 512,
    hutRadius: 256,
    targetBiome: "forest",
    centerBiome: "swamp",
    nearbyBiome: "forest",
    nearbyRadius: 1,
    startSeed: "54382",
    count: "1",
    inspectFirst: true,
  });

  return {
    href: location.href,
    crossOriginIsolated: Boolean(self.crossOriginIsolated),
    badge: $("engine-badge").textContent.trim(),
    stylesheets: document.styleSheets.length,
    bodyBg: getComputedStyle(document.body).backgroundColor,
    doubleOrigin,
    quadSpawnBiomes,
  };
};
`;
