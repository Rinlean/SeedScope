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

// Installed before page scripts: captures clipboard writes and CSV downloads, and exposes the UI driver.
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
window.__driveSearch = async (cfg) => {
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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
  set("start-seed", cfg.startSeed);
  set("seed-count", cfg.count);
  $("start-search").click();
  const deadline = Date.now() + 120000;
  do {
    await sleep(25);
    if (Date.now() > deadline) throw new Error("Search did not finish: " + $("engine-notice").textContent);
  } while ($("start-search").disabled);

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
  for (const index of cfg.inspect ?? []) {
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
];

const normalize = (out) => ({
  ...out,
  notice: out.notice.replace(/in \d+(\.\d+)?s\./, "in <time>."),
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

  async function runScenario(targetName, scenario) {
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

    const { result, exceptionDetails } = await command("Runtime.evaluate", {
      expression: `Promise.resolve(window.__driveSearch(${JSON.stringify(scenario.cfg)})).then((out) => ({
        isolated: self.crossOriginIsolated, out }))`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) {
      throw new Error(`${targetName}/${scenario.name}: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    }
    assert.equal(result.value.isolated, false, `${targetName}: page must not be crossOriginIsolated`);

    const paths = responses.map(({ response }) => new URL(response.url).pathname);
    const usedApi = paths.some((path) => path.startsWith("/api/jobs/"));
    const wasmResponse = responses.find(({ response }) => new URL(response.url).pathname.endsWith(".wasm"));
    if (targetName === "wasm") {
      assert.equal(usedApi, false, `wasm/${scenario.name}: must not call /api/*`);
      assert.equal(wasmResponse?.response.status, 200, `wasm/${scenario.name}: .wasm not fetched`);
      assert.match(new Headers(wasmResponse.response.headers).get("content-type") ?? "", /^application\/wasm/);
    } else {
      assert.ok(usedApi, `${targetName}/${scenario.name}: expected /api/jobs/* calls`);
      assert.equal(wasmResponse, undefined, `${targetName}/${scenario.name}: must not load WASM`);
    }
    return normalize(result.value.out);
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

  console.log(
    `PASS: headless Chrome (crossOriginIsolated=false) ran ${scenarios.length} UI scenarios with identical table, inspection plot, exact seed copy and CSV output across browser WASM Workers, native /app/, and static ?api= loopback.`,
  );
} finally {
  native.kill();
  staticServer.close();
  await chrome.close();
}
