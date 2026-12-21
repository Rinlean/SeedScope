// Verifies a built self-contained static SeedScope directory by serving ONLY that directory
// (without COOP/COEP headers, with application/wasm MIME type) under `/` and `/seedscope/`
// in headless Chrome, asserting relative asset resolution, zero /api/* calls, crossOriginIsolated === false,
// multi-worker WASM search execution, and known-seed parity.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { launchChrome } from "./chrome-cdp.mjs";
import { assertKnownSearches, drivePage } from "./static-browser-smoke.mjs";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log("Usage: node scripts/verify-static-site.mjs [site-dir] [chrome-path]");
  console.log("  site-dir     Built static site directory (default: target/static-site)");
  console.log("  chrome-path  Chrome executable path (default: C:/Program Files/Google/Chrome/Application/chrome.exe)");
  process.exit(0);
}

const siteDir = resolve(process.argv[2] ?? "target/static-site");
const chromePath = process.argv[3] ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";

const EXPECTED_FILES = [
  "Cubiomes-LICENSE.txt",
  "LICENSE.txt",
  "app.js",
  "coordinate-plot.mjs",
  "index.html",
  "mc_seed_finder.simd.wasm",
  "mc_seed_finder.wasm",
  "search-runner.mjs",
  "search-worker.mjs",
  "styles.css",
  "wasm-abi.mjs",
  "workshop-art.js",
  "workshop.js",
];

const MIME_BY_EXT = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
};

// 1. Validate static output directory contents and relative HTML asset references.
const entries = (await readdir(siteDir, { withFileTypes: true }))
  .map((entry) => {
    assert.ok(entry.isFile(), `Expected only files in static output directory, found non-file: ${entry.name}`);
    return entry.name;
  })
  .sort();
assert.deepEqual(entries, EXPECTED_FILES, `Static site file list mismatch in ${siteDir}`);

const files = new Map();
for (const name of EXPECTED_FILES) {
  const bytes = await readFile(join(siteDir, name));
  assert.ok(bytes.byteLength > 0, `Static asset is empty: ${name}`);
  files.set(name, bytes);
}

const wasmBytes = files.get("mc_seed_finder.wasm");
assert.deepEqual([...wasmBytes.subarray(0, 4)], [0x00, 0x61, 0x73, 0x6d], "mc_seed_finder.wasm missing WASM magic header");
const simdWasmBytes = files.get("mc_seed_finder.simd.wasm");
assert.deepEqual([...simdWasmBytes.subarray(0, 4)], [0x00, 0x61, 0x73, 0x6d], "mc_seed_finder.simd.wasm missing WASM magic header");

// Surface missing WASI imports directly before Chrome reports a generic worker failure.
const { createWasiImports, instantiateWasmEngine } = await import(pathToFileURL(join(siteDir, "wasm-abi.mjs")));
await instantiateWasmEngine(wasmBytes);
await instantiateWasmEngine(simdWasmBytes);
const memory = new WebAssembly.Memory({ initial: 1 });
const { clock_time_get } = createWasiImports(() => memory).wasi_snapshot_preview1;
const time = new DataView(memory.buffer);
const before = BigInt(Date.now()) * 1_000_000n;
assert.equal(clock_time_get(0, 1n, 8), 0);
assert.ok(time.getBigUint64(8, true) >= before && time.getBigUint64(8, true) <= BigInt(Date.now()) * 1_000_000n);
const start = performance.now();
assert.equal(clock_time_get(1, 1n, 8), 0);
const monotonic = Number(time.getBigUint64(8, true));
assert.ok(monotonic >= Math.floor(start * 1e6) && monotonic <= performance.now() * 1e6);
assert.equal(clock_time_get(99, 1n, 8), 28);

const indexHtml = files.get("index.html").toString("utf8");
assert.deepEqual(files.get("LICENSE.txt"), await readFile(new URL("../LICENSE", import.meta.url)));
assert.ok(indexHtml.includes('href="./LICENSE.txt"'));
assert.ok(indexHtml.includes("Lucide Contributors 2022") && indexHtml.includes("ISC License"),
  "Missing Lucide notice");
for (const id of ["spyglass", "theme", "open-guide", "tour-coachmark", "inspector-coordinates", "specimen-strip"]) {
  assert.ok(indexHtml.includes(`id="${id}"`), `Missing scope control #${id}`);
}
const icons = await readFile(new URL("../docs/design-references/pixelarticons/LICENSE", import.meta.url), "utf8");
assert.ok(indexHtml.replace(/\r/g, "").includes(icons.trim().replace(/\r/g, "")), "Missing Pixelarticons MIT notice");
assert.match(indexHtml, /href="https:\/\/github\.com\/Rinlean\/SeedScope\/tree\/[a-f0-9]{40}"/);
assert.doesNotMatch(indexHtml, /\b(?:src|href)\s*=\s*["']\//i, "index.html must not contain root-absolute asset URLs");

// The default static bundle uses independent Web Workers and must not use shared-memory primitives.
// If an optional shared-memory threading mode is added later, gate it on self.crossOriginIsolated === true
// and add runtime tests verifying both isolated execution and non-isolated fallback.
const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
for (const [name, bytes] of files) {
  if (!/\.m?js$/.test(name)) continue;
  const code = stripComments(bytes.toString("utf8"));
  assert.doesNotMatch(
    code,
    /\bSharedArrayBuffer\b|\bAtomics\b|\bshared\s*:\s*true\b/,
    `${name}: default independent-worker bundle must not use shared-memory primitives; gate any future threaded mode on crossOriginIsolated and test non-isolated fallback`,
  );
}

// Inventory check: keep docs/static-hosting.md's asset list and optional header separation aligned with the bundle.
const hostingDoc = await readFile(new URL("../docs/static-hosting.md", import.meta.url), "utf8");
const [defaultDoc, optionalDoc = ""] = hostingDoc.split(/^## Optional future shared-memory threading$/m);
assert.ok(optionalDoc.length > 0, "docs/static-hosting.md must have an 'Optional future shared-memory threading' section");
for (const name of EXPECTED_FILES) {
  assert.ok(defaultDoc.includes(`\`${name}\``), `docs/static-hosting.md default section must list ${name}`);
}
assert.doesNotMatch(
  defaultDoc,
  /Cross-Origin-Opener-Policy\s*:\s*same-origin|Cross-Origin-Embedder-Policy\s*:\s*require-corp/i,
  "docs/static-hosting.md default section must not include COOP/COEP header directives",
);
for (const header of [
  "Cross-Origin-Opener-Policy: same-origin",
  "Cross-Origin-Embedder-Policy: require-corp",
]) {
  assert.ok(optionalDoc.includes(header), `docs/static-hosting.md optional section must document ${header}`);
}

// 2. Start two isolated static file servers (WITHOUT COOP/COEP headers):
//    - rootMount serves siteDir only at `/`
//    - subpathMount serves siteDir only under `/seedscope/` (301 redirecting `/seedscope` -> `/seedscope/`)
//      and returns 404 for any path outside `/seedscope/`, catching root-absolute leaks.
async function startStaticServer(mountPrefix) {
  const requests = [];
  const prefixNoSlash = mountPrefix.endsWith("/") && mountPrefix.length > 1
    ? mountPrefix.slice(0, -1)
    : mountPrefix;

  const server = createServer((req, res) => {
    const pathname = new URL(req.url, "http://127.0.0.1").pathname;
    if (mountPrefix !== "/" && pathname === prefixNoSlash) {
      const location = `${prefixNoSlash}/`;
      requests.push({ method: req.method, pathname, status: 301, contentType: null });
      res.writeHead(301, { Location: location }).end();
      return;
    }
    if (!pathname.startsWith(mountPrefix)) {
      requests.push({ method: req.method, pathname, status: 404, contentType: null });
      res.writeHead(404).end("Not Found");
      return;
    }
    const rel = pathname.slice(mountPrefix.length) || "index.html";
    if (rel.includes("/") || !files.has(rel)) {
      requests.push({ method: req.method, pathname, status: 404, contentType: null });
      res.writeHead(404).end("Not Found");
      return;
    }
    const contentType = MIME_BY_EXT[extname(rel)];
    requests.push({ method: req.method, pathname, status: 200, contentType });
    // Intentionally omit Cross-Origin-Opener-Policy and Cross-Origin-Embedder-Policy.
    res.writeHead(200, { "Content-Type": contentType }).end(files.get(rel));
  });

  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  return {
    server,
    origin: `http://127.0.0.1:${server.address().port}`,
    requests,
  };
}

function closeServer(server) {
  if (!server) return Promise.resolve();
  return new Promise((resolveClose) => server.close(() => resolveClose()));
}

let rootMount;
let subpathMount;
let chrome;

try {
  rootMount = await startStaticServer("/");
  subpathMount = await startStaticServer("/seedscope/");
  chrome = await launchChrome(chromePath, "seedscope-static-");

  await chrome.command("Page.enable");
  await chrome.command("Page.setLifecycleEventsEnabled", { enabled: true });
  await chrome.command("Network.enable");
  await chrome.command("Network.setCacheDisabled", { cacheDisabled: true });
  await chrome.command("Runtime.enable");
  await chrome.command("Page.addScriptToEvaluateOnNewDocument", { source: drivePage });

  let activeSink = null;
  chrome.onEvent((event) => activeSink?.(event));

  async function verifyMount({ name, navigateUrl, expectedFinalUrl, mountPrefix, mount }) {
    mount.requests.length = 0;
    const requestedUrls = new Map();
    const responses = [];
    const failedRequests = [];
    const exceptions = [];
    const loaded = new Set();

    activeSink = ({ method, params }) => {
      if (method === "Network.requestWillBeSent") {
        requestedUrls.set(params.requestId, params.request.url);
      }
      if (method === "Network.responseReceived") responses.push(params);
      if (method === "Network.loadingFailed") failedRequests.push(params);
      if (method === "Runtime.exceptionThrown") exceptions.push(params.exceptionDetails);
      if (method === "Page.lifecycleEvent" && params.name === "load") loaded.add(params.loaderId);
    };

    try {
      const navigation = await chrome.command("Page.navigate", { url: navigateUrl });
      assert.equal(navigation.errorText, undefined, `${name}: Chrome navigation failed`);
      if (!loaded.has(navigation.loaderId)) {
        await chrome.receive(
          ({ method, params }) =>
            method === "Page.lifecycleEvent" && params.name === "load" && params.loaderId === navigation.loaderId,
        );
      }

      const docResponse = responses.find(
        ({ type, loaderId }) => type === "Document" && loaderId === navigation.loaderId,
      )?.response;
      assert.ok(docResponse, `${name}: Chrome did not record document response`);
      assert.equal(docResponse.status, 200, `${name}: expected 200 document response`);
      const docHeaders = new Headers(docResponse.headers);
      assert.equal(docHeaders.get("cross-origin-opener-policy"), null, `${name}: COOP must not be set`);
      assert.equal(docHeaders.get("cross-origin-embedder-policy"), null, `${name}: COEP must not be set`);

      const { result, exceptionDetails } = await chrome.command("Runtime.evaluate", {
        expression: "window.__runStaticCheck()",
        awaitPromise: true,
        returnByValue: true,
      });
      if (exceptionDetails) {
        throw new Error(`${name}: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
      }
      assert.equal(exceptions.length, 0, `${name}: uncaught runtime exceptions: ${JSON.stringify(exceptions)}`);

      const out = result.value;
      assert.equal(out.href, expectedFinalUrl, `${name}: unexpected final document URL`);
      assert.equal(out.crossOriginIsolated, false, `${name}: expected crossOriginIsolated === false`);
      assert.equal(out.badge, "In-browser engine", `${name}: static site must select in-browser WASM runner`);
      assert.equal(out.stylesheets, 1, `${name}: styles.css did not load`);
      assert.notEqual(out.bodyBg, "rgba(0, 0, 0, 0)", `${name}: CSS styles were not applied`);

      assertKnownSearches(out, name);

      // CDP-observed request checks (catches external origins, /api/* attempts, and blocked requests)
      const prefixNoSlash = mountPrefix.length > 1 ? mountPrefix.slice(0, -1) : mountPrefix;
      for (const rawUrl of requestedUrls.values()) {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
        if (parsed.origin === mount.origin && parsed.pathname === "/favicon.ico") continue;
        assert.equal(parsed.origin, mount.origin, `${name}: unexpected external request to ${rawUrl}`);
        assert.equal(parsed.pathname.includes("/api/"), false, `${name}: page attempted /api/* request: ${rawUrl}`);
        if (mountPrefix !== "/") {
          assert.ok(
            parsed.pathname.startsWith(mountPrefix) || parsed.pathname === prefixNoSlash,
            `${name}: browser request escaped ${mountPrefix}: ${rawUrl}`,
          );
        }
      }

      const realFailures = failedRequests.filter((f) => {
        const url = requestedUrls.get(f.requestId);
        return !(url && new URL(url).pathname === "/favicon.ico");
      });
      assert.deepEqual(realFailures, [], `${name}: failed network requests: ${JSON.stringify(realFailures)}`);

      // CDP-observed WASM MIME delivery from the expected mount prefix (SIMD on modern Chrome, scalar fallback)
      const simdWasmUrl = new URL("./mc_seed_finder.simd.wasm", expectedFinalUrl).href;
      const scalarWasmUrl = new URL("./mc_seed_finder.wasm", expectedFinalUrl).href;
      const wasmResponse =
        responses.find(({ response }) => response.url === simdWasmUrl)?.response ??
        responses.find(({ response }) => response.url === scalarWasmUrl)?.response;
      assert.ok(wasmResponse, `${name}: Chrome did not record ${simdWasmUrl} or ${scalarWasmUrl}`);
      assert.equal(wasmResponse.status, 200, `${name}: expected 200 for ${wasmResponse.url}`);
      assert.match(
        new Headers(wasmResponse.headers).get("content-type") ?? "",
        /^application\/wasm(?:\s*;|$)/i,
        `${name}: Chrome did not receive application/wasm MIME type`,
      );
      const loadedWasmAsset = new URL(wasmResponse.url).pathname.endsWith("mc_seed_finder.simd.wasm")
        ? "mc_seed_finder.simd.wasm"
        : "mc_seed_finder.wasm";

      // Verify the scalar fallback endpoint is also served cleanly with application/wasm MIME type.
      const fallbackCheck = await fetch(scalarWasmUrl);
      assert.equal(fallbackCheck.status, 200, `${name}: expected 200 for scalar fallback ${scalarWasmUrl}`);
      assert.match(
        fallbackCheck.headers.get("content-type") ?? "",
        /^application\/wasm(?:\s*;|$)/i,
        `${name}: wrong MIME type for scalar fallback ${scalarWasmUrl}`,
      );

      // Server-observed request checks (covers page + Web Worker fetches)
      const appRequests = mount.requests.filter((r) => r.pathname !== "/favicon.ico");
      assert.equal(
        appRequests.some((r) => r.pathname.includes("/api/")),
        false,
        `${name}: static bundle must not make /api/* requests`,
      );
      const badStatus = appRequests.filter((r) => r.status !== 200 && r.status !== 301);
      assert.deepEqual(badStatus, [], `${name}: unexpected non-200 static requests: ${JSON.stringify(badStatus)}`);

      for (const asset of [
        "styles.css",
        "app.js",
        "coordinate-plot.mjs",
        "search-runner.mjs",
        "search-worker.mjs",
        "wasm-abi.mjs",
        loadedWasmAsset,
      ]) {
        const expectedPath = `${mountPrefix}${asset}`;
        const match = appRequests.find((r) => r.pathname === expectedPath && r.status === 200);
        assert.ok(match, `${name}: expected 200 request for ${expectedPath}`);
        if (asset.endsWith(".wasm")) {
          assert.match(match.contentType ?? "", /^application\/wasm(?:\s*;|$)/i, `${name}: wrong WASM MIME type`);
        } else if (/\.m?js$/.test(asset)) {
          assert.match(match.contentType ?? "", /^text\/javascript(?:\s*;|$)/i, `${name}: wrong JS MIME type for ${asset}`);
        }
      }

      if (mountPrefix !== "/") {
        const escapedPrefix = appRequests.filter(
          (r) => !r.pathname.startsWith(mountPrefix) && r.pathname !== prefixNoSlash,
        );
        assert.deepEqual(escapedPrefix, [], `${name}: requests escaped ${mountPrefix}: ${JSON.stringify(escapedPrefix)}`);
      }
    } finally {
      activeSink = null;
    }
  }

  await verifyMount({
    name: "root (/)",
    navigateUrl: `${rootMount.origin}/`,
    expectedFinalUrl: `${rootMount.origin}/`,
    mountPrefix: "/",
    mount: rootMount,
  });

  await verifyMount({
    name: "subpath (/seedscope/)",
    navigateUrl: `${subpathMount.origin}/seedscope/`,
    expectedFinalUrl: `${subpathMount.origin}/seedscope/`,
    mountPrefix: "/seedscope/",
    mount: subpathMount,
  });

  await verifyMount({
    name: "subpath index (/seedscope/index.html)",
    navigateUrl: `${subpathMount.origin}/seedscope/index.html`,
    expectedFinalUrl: `${subpathMount.origin}/seedscope/index.html`,
    mountPrefix: "/seedscope/",
    mount: subpathMount,
  });

  await verifyMount({
    name: "subpath redirect (/seedscope -> /seedscope/)",
    navigateUrl: `${subpathMount.origin}/seedscope`,
    expectedFinalUrl: `${subpathMount.origin}/seedscope/`,
    mountPrefix: "/seedscope/",
    mount: subpathMount,
  });

  console.log(
    `PASS: static site ${siteDir} verified (${EXPECTED_FILES.length} self-contained assets, crossOriginIsolated=false, application/wasm, zero /api/* calls, multi-worker known-seed parity under /, /seedscope/, /seedscope/index.html, and /seedscope redirect).`,
  );
} finally {
  const results = await Promise.allSettled([
    chrome?.close(),
    closeServer(rootMount?.server),
    closeServer(subpathMount?.server),
  ]);
  const failed = results.find((r) => r.status === "rejected");
  if (failed) console.error("Cleanup warning:", failed.reason);
}
