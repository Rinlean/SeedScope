import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { cpus, platform, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

const [url, mode = "desktop", chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe"] = process.argv.slice(2);
assert.ok(url && ["desktop", "mobile"].includes(mode), "Usage: node verify-preview.mjs <site URL> [desktop|mobile] [Chrome executable]");
const site = new URL(url);
const allowLoopback = site.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(site.hostname);
assert.ok(site.protocol === "https:" || allowLoopback, "Hosted previews must use HTTPS");

const tempDirectory = await realpath(tmpdir());
const profile = await mkdtemp(join(tempDirectory, "seedscope-preview-"));
const browser = spawn(chrome, [
  "--headless=new", "--no-first-run", "--remote-debugging-port=0",
  `--user-data-dir=${profile}`, "about:blank",
], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
const closed = new Promise((resolve) => browser.once("close", resolve));

let socket;
try {
  const endpoint = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`Timed out starting Chrome\n${output}`)), 10_000);
    const done = (error, port) => {
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(port);
    };
    browser.once("error", done);
    browser.once("exit", (code) => done(new Error(`Chrome exited (${code})\n${output}`)));
    browser.stderr.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (match) done(null, `http://127.0.0.1:${match[1]}`);
    });
  });
  const targets = await (await fetch(`${endpoint}/json/list`, { signal: AbortSignal.timeout(10_000) })).json();
  const target = targets.find((entry) => entry.type === "page");
  assert.ok(target, "Chrome did not open a page");
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await once(socket, "open", { signal: AbortSignal.timeout(10_000) });

  function receive(predicate) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.removeEventListener("message", onMessage);
        reject(new Error("Timed out waiting for Chrome DevTools"));
      }, 60_000);
      function onMessage(event) {
        const message = JSON.parse(event.data);
        if (!predicate(message)) return;
        clearTimeout(timer);
        socket.removeEventListener("message", onMessage);
        resolve(message);
      }
      socket.addEventListener("message", onMessage);
    });
  }

  let requestId = 0;
  async function command(method, params = {}) {
    const id = ++requestId;
    const response = receive((message) => message.id === id);
    socket.send(JSON.stringify({ id, method, params }));
    const { result, error } = await response;
    if (error) throw new Error(`${method}: ${error.message}`);
    return result;
  }

  // Record the page's own compilation promise so cold load includes WASM readiness.
  function trackCompilation() {
    const compile = WebAssembly.compileStreaming;
    let compiled;
    let failed;
    window.previewWasmReady = new Promise((resolve, reject) => {
      compiled = resolve;
      failed = reject;
    });
    WebAssembly.compileStreaming = (source) => {
      const ready = compile(source);
      ready.then(() => {
        performance.mark("preview-wasm-ready");
        compiled();
      }, failed);
      return ready;
    };
  }

  async function measureClick() {
    const button = document.querySelector("#search");
    const output = document.querySelector('[role="status"]');
    const runSearch = window.runSearch;
    if (!button || !output || typeof runSearch !== "function" || !window.previewWasmReady) {
      throw new Error("The page did not load the double witch-hut prototype");
    }
    await window.previewWasmReady;
    const navigation = performance.getEntriesByType("navigation")[0];
    const coldLoadMs = Math.max(navigation.loadEventEnd, performance.getEntriesByName("preview-wasm-ready")[0].startTime);
    let search;
    window.runSearch = (...args) => (search = runSearch(...args));
    const clickStarted = performance.now();
    const rendered = new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        if (button.disabled) return;
        observer.disconnect();
        resolve({ clickToResultsMs: performance.now() - clickStarted, output: output.textContent });
      });
      observer.observe(output, { childList: true, characterData: true, subtree: true });
    });
    button.click();
    const { matches, searchMs, memoryBytes, crossOriginIsolated } = await search;
    return {
      userAgent: navigator.userAgent,
      viewport: [innerWidth, innerHeight],
      coldLoadMs,
      ...(await rendered),
      matches: matches.length,
      firstMatch: matches[0],
      searchMs,
      memoryBytes,
      crossOriginIsolated,
    };
  }

  await command("Page.enable");
  await command("Page.setLifecycleEventsEnabled", { enabled: true });
  await command("Network.enable");
  await command("Network.setCacheDisabled", { cacheDisabled: true });
  if (mode === "mobile") {
    await command("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await command("Emulation.setTouchEmulationEnabled", { enabled: true });
  }
  await command("Page.addScriptToEvaluateOnNewDocument", { source: `(${trackCompilation})()` });
  const responses = [];
  const loaded = new Set();
  socket.addEventListener("message", (event) => {
    const { method, params } = JSON.parse(event.data);
    if (method === "Network.responseReceived") responses.push(params);
    if (method === "Page.lifecycleEvent" && params.name === "load") loaded.add(params.loaderId);
  });
  const navigation = await command("Page.navigate", { url: site.href });
  assert.equal(navigation.errorText, undefined, "Chrome failed to navigate");
  if (!loaded.has(navigation.loaderId)) {
    await receive(({ method, params }) =>
      method === "Page.lifecycleEvent" && params.name === "load" && params.loaderId === navigation.loaderId,
    );
  }
  const documentResponse = responses.find(({ type, loaderId }) => type === "Document" && loaderId === navigation.loaderId)?.response;
  assert.ok(documentResponse, "Chrome did not record a page response");
  const pageUrl = new URL(documentResponse.url);
  assert.equal(pageUrl.origin, site.origin, "Preview redirected to another origin");
  assert.equal(documentResponse.status, 200);

  const { result, exceptionDetails } = await command("Runtime.evaluate", {
    expression: `(${measureClick})()`, awaitPromise: true, returnByValue: true,
  });
  if (exceptionDetails) {
    throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  }
  const { output, ...measurements } = result.value;
  const wasmResponse = responses.find(({ response }) => response.url === new URL("./search.wasm", pageUrl).href)?.response;
  assert.ok(wasmResponse, "Chrome did not record a search.wasm response");
  const headers = (response) => new Headers(response.headers);
  const coop = headers(documentResponse).get("cross-origin-opener-policy");
  const coep = headers(documentResponse).get("cross-origin-embedder-policy");
  const wasmMime = headers(wasmResponse).get("content-type");
  assert.equal(wasmResponse.status, 200);
  assert.equal(coop, "same-origin");
  assert.equal(coep, "require-corp");
  assert.match(wasmMime ?? "", /^application\/wasm(?:\s*;|$)/i);
  assert.equal(measurements.crossOriginIsolated, true);
  assert.equal(measurements.matches, 672);
  assert.equal(measurements.firstMatch, "2120,-96,-360,-200,-392,8,-328");
  assert.match(output, /^672 matches in [\d.]+ s\n2120,-96,-360,-200,-392,8,-328(?:\n|$)/);
  assert.ok(measurements.memoryBytes > 0);

  console.log(JSON.stringify({
    site: pageUrl.href,
    deviceType: mode === "mobile" ? "Mobile viewport and touch emulation on desktop" : "Desktop hardware (headless)",
    hostPlatform: platform(),
    hostCpu: cpus()[0]?.model,
    https: pageUrl.protocol === "https:",
    wasmMime,
    coop,
    coep,
    ...measurements,
    wasmMemoryMiB: measurements.memoryBytes / 1048576,
    measurementDefinitions: {
      coldLoadMs: "Navigation through page load and WASM compilation in a fresh Chrome profile with the browser cache disabled.",
      clickToResultsMs: "Search button activation after WASM compilation through the results DOM update, before paint.",
      wasmMemoryMiB: "Sum of the four workers' final WASM linear memory sizes, excluding JavaScript and browser memory.",
    },
  }, null, 2));
} finally {
  socket?.close();
  browser.kill();
  const shutdown = new AbortController();
  try {
    await Promise.race([
      closed,
      delay(10_000, undefined, { signal: shutdown.signal }).then(() => {
        throw new Error(`Chrome did not close within 10 seconds. Its profile remains at ${profile}`);
      }),
    ]);
  } finally {
    shutdown.abort();
  }
  const resolvedProfile = await realpath(profile);
  assert.equal(dirname(resolvedProfile), tempDirectory);
  assert.equal(resolvedProfile, profile);
  await rm(resolvedProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
