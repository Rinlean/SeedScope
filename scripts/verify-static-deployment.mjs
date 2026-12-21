import assert from "node:assert/strict";
import { launchChrome } from "./chrome-cdp.mjs";
import { assertKnownSearches, drivePage } from "./static-browser-smoke.mjs";

const usage = "Usage: node scripts/verify-static-deployment.mjs <site URL> [desktop|mobile] [Chrome executable]";
const [url, mode = "desktop", chromePath = "C:/Program Files/Google/Chrome/Application/chrome.exe"] = process.argv.slice(2);
if (url === "--help" || url === "-h") {
  console.log(usage);
  process.exit(0);
}
assert.ok(url && ["desktop", "mobile"].includes(mode) && process.argv.length <= 5, usage);
const site = new URL(url);
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(site.hostname);
assert.ok(site.protocol === "https:" || (site.protocol === "http:" && loopback), "Hosted previews must use HTTPS");

// The full app compiles on the first Search click. Record the app's own streaming compile.
function trackCompilation() {
  const compile = WebAssembly.compileStreaming;
  WebAssembly.compileStreaming = function (source) {
    const started = performance.now();
    const ready = compile.call(this, source);
    ready.then(async () => {
      const finished = performance.now();
      const navigation = performance.getEntriesByType("navigation")[0];
      const resolved = await Promise.resolve(source).catch(() => null);
      window.__wasmCompile = {
        coldLoadMs: Math.max(navigation.loadEventEnd, finished),
        wasmCompileMs: finished - started,
        compiledUrl: resolved?.url ?? null,
      };
    }, (error) => {
      window.__wasmCompile = { error: error.message };
    });
    return ready;
  };
}

const chrome = await launchChrome(chromePath, "seedscope-deployment-");
try {
  const { command, receive, onEvent } = chrome;
  const loaded = new Set();
  const responses = [];
  const cached = new Set();
  const apiRequests = new Set();
  const workerSessions = [];

  onEvent(({ method, params, sessionId }) => {
    if (method === "Network.requestWillBeSent") {
      const { url: requestedUrl } = params.request;
      if (new URL(requestedUrl).pathname.includes("/api/")) apiRequests.add(requestedUrl);
    }
    if (method === "Network.responseReceived" && !sessionId) responses.push(params);
    if (method === "Network.requestServedFromCache" && !sessionId) cached.add(params.requestId);
    if (method === "Page.lifecycleEvent" && params.name === "load") loaded.add(params.loaderId);
    if (method !== "Target.attachedToTarget") return;

    // Pause each worker at startup so network checks cover even its first request.
    const workerSessionId = params.sessionId;
    const monitor = (async () => {
      try {
        await command("Network.enable", {}, workerSessionId);
        await command("Network.setCacheDisabled", { cacheDisabled: true }, workerSessionId);
      } finally {
        await command("Runtime.runIfWaitingForDebugger", {}, workerSessionId);
      }
    })();
    workerSessions.push(monitor.catch((error) => error));
  });

  await command("Page.enable");
  await command("Page.setLifecycleEventsEnabled", { enabled: true });
  await command("Network.enable");
  await command("Network.setCacheDisabled", { cacheDisabled: true });
  await command("Network.setBypassServiceWorker", { bypass: true });
  await command("Target.setAutoAttach", {
    autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
    filter: [{ type: "worker" }, { exclude: true }],
  });
  if (mode === "mobile") {
    await command("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await command("Emulation.setTouchEmulationEnabled", { enabled: true });
  }
  await command("Page.addScriptToEvaluateOnNewDocument", { source: `(${trackCompilation})();\n${drivePage}` });
  const navigation = await command("Page.navigate", { url: site.href });
  assert.equal(navigation.errorText, undefined, `Chrome could not navigate to ${site.href}`);
  if (!loaded.has(navigation.loaderId)) {
    await receive(({ method, params }) =>
      method === "Page.lifecycleEvent" && params.name === "load" && params.loaderId === navigation.loaderId,
    );
  }
  const documentResponse = responses.find(({ type, loaderId }) =>
    type === "Document" && loaderId === navigation.loaderId,
  )?.response;
  assert.ok(documentResponse, "Chrome did not record a page response");
  const pageUrl = new URL(documentResponse.url);
  assert.equal(pageUrl.origin, site.origin, "Preview redirected to another origin");
  assert.equal(documentResponse.status, 200, `Expected HTTP 200 for ${pageUrl.href}`);

  const { result, exceptionDetails } = await command("Runtime.evaluate", {
    expression: `(async () => ({
      ...await window.__runStaticCheck(),
      compilation: window.__wasmCompile,
      viewport: [innerWidth, innerHeight],
    }))()`,
    awaitPromise: true,
    returnByValue: true,
  });
  const workerErrors = (await Promise.all(workerSessions)).filter(Boolean);
  assert.deepEqual(workerErrors, [], "Could not monitor worker network requests");
  assert.equal(apiRequests.size, 0, `Browser attempted /api/* request: ${[...apiRequests].join(", ")}`);
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);

  const simdWasmUrl = new URL("./mc_seed_finder.simd.wasm", pageUrl).href;
  const scalarWasmUrl = new URL("./mc_seed_finder.wasm", pageUrl).href;
  const wasm = responses.find(({ response }) => response.url === simdWasmUrl);
  assert.ok(wasm, `Chrome did not record a response for ${simdWasmUrl}`);
  assert.equal(wasm.response.status, 200, `Expected HTTP 200 for ${simdWasmUrl}`);
  assert.ok(
    !cached.has(wasm.requestId) && !wasm.response.fromDiskCache && !wasm.response.fromServiceWorker &&
      !wasm.response.fromPrefetchCache,
    "Expected a cold WASM response from the network",
  );
  const wasmMime = new Headers(wasm.response.headers).get("content-type");
  assert.match(wasmMime ?? "", /^application\/wasm(?:\s*;|$)/i, "Chrome did not receive application/wasm MIME type");
  assert.equal(
    responses.some(({ response }) => response.url === scalarWasmUrl),
    false,
    `SIMD-capable Chrome unexpectedly fell back to ${scalarWasmUrl}`,
  );
  const wasmVariant = "simd";

  const out = result.value;
  assert.ok(out.compilation && !out.compilation.error, `WASM compilation failed: ${out.compilation?.error ?? "no streaming compilation observed"}`);
  assert.equal(out.compilation.compiledUrl, simdWasmUrl, `Expected streaming compile of ${simdWasmUrl}, got ${out.compilation.compiledUrl}`);
  assertKnownSearches(out, pageUrl.href);
  assert.ok(workerSessions.length >= 2, "Expected to monitor at least two dedicated workers");
  const summarize = ({ rows, workersCompleted, clickToResultsMs }) =>
    ({ matches: rows.length, workersCompleted, clickToResultsMs });

  console.log(JSON.stringify({
    site: pageUrl.href,
    mode,
    deviceType: mode === "mobile" ? "Desktop Chrome with mobile viewport and touch emulation" : "Desktop Chrome",
    viewport: out.viewport,
    crossOriginIsolated: out.crossOriginIsolated,
    wasmVariant,
    wasmMime,
    ...out.compilation,
    apiRequests: apiRequests.size,
    doubleOrigin: summarize(out.doubleOrigin),
    quadSpawnBiomes: summarize(out.quadSpawnBiomes),
  }, null, 2));
} finally {
  await chrome.close();
}
