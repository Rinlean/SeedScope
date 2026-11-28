import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);
const dist = resolve("target/wasm-double-hut-site");
const chrome = process.argv[2] ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const native = resolve("target/wasm-spike-native.exe");
const files = {
  "/": ["index.html", "text/html"],
  "/worker.js": ["worker.js", "text/javascript"],
  "/search.wasm": ["search.wasm", "application/wasm"],
};
const server = createServer(async (request, response) => {
  const file = files[request.url];
  if (!file) return response.writeHead(404).end();
  try {
    const contents = await readFile(resolve(dist, file[0]));
    response.writeHead(200, {
      "Content-Type": file[1],
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    }).end(contents);
  } catch {
    response.writeHead(500).end();
  }
});

const targetDirectory = await realpath("target");
const profilePrefix = join(targetDirectory, "wasm-chrome-");
const profile = await mkdtemp(profilePrefix);
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const site = `http://127.0.0.1:${server.address().port}/`;
const browser = spawn(chrome, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=0",
  `--user-data-dir=${profile}`, site,
], { stdio: "ignore", windowsHide: true });
const exited = new Promise((done) => {
  browser.once("error", done);
  browser.once("exit", done);
});

async function eventually(read) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try { return await read(); } catch { await setTimeout(100); }
  }
  throw new Error("Timed out waiting for Chrome");
}

let socket;
try {
  const port = await eventually(async () => (await readFile(resolve(profile, "DevToolsActivePort"), "utf8")).split("\n")[0].trim());
  const target = await eventually(async () => {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find((entry) => entry.url === site);
    if (!page) throw new Error("Page still loading");
    return page;
  });
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ready, reject) => {
    socket.addEventListener("open", ready, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let requestId = 0;
  async function evaluate(expression) {
    const id = ++requestId;
    return new Promise((done, reject) => {
      function receive(event) {
        const reply = JSON.parse(event.data);
        if (reply.id !== id) return;
        socket.removeEventListener("message", receive);
        const error = reply.error ?? reply.result?.exceptionDetails;
        if (error) reject(new Error(error.exception?.description ?? JSON.stringify(error)));
        else done(reply.result.result.value);
      }
      socket.addEventListener("message", receive);
      socket.send(JSON.stringify({
        id, method: "Runtime.evaluate",
        params: { expression, awaitPromise: true, returnByValue: true },
      }));
    });
  }

  await eventually(async () => assert.equal(await evaluate("typeof window.runSearch"), "function"));
  console.log(`Wasm bytes: ${(await stat(resolve(dist, "search.wasm"))).size}`);
  const configs = [
    ["0", 1_000_000, 3],
    ["-50000", 100_000, 1],
    ["9007199254740992", 100_000, 1],
  ];
  for (const [start, count, repeats] of configs) {
    for (let run = 1; run <= repeats; run++) {
      const reference = await exec(native, [start, String(count)]);
      const expected = reference.stdout.trim().split(/\r?\n/).filter(Boolean);
      if (start === "0") {
        assert.equal(expected.length, 672);
        assert.equal(expected[0], "2120,-96,-360,-200,-392,8,-328");
      } else {
        assert.ok(expected.length > 0);
      }
      const nativeMs = Number(reference.stderr.trim().split("=")[1]);
      const parallelStarted = performance.now();
      const parallel = await Promise.all(Array.from({ length: 4 }, (_, index) => {
        const from = Math.floor(count * index / 4);
        const to = Math.floor(count * (index + 1) / 4);
        return exec(native, [(BigInt(start) + BigInt(from)).toString(), String(to - from)]);
      }));
      const parallelMs = performance.now() - parallelStarted;
      assert.deepEqual(parallel.flatMap(({ stdout }) => stdout.trim().split(/\r?\n/).filter(Boolean)), expected);
      for (const workers of [1, 4]) {
        const actual = await evaluate(`window.runSearch(${JSON.stringify(start)}, ${count}, ${workers})`);
        assert.equal(actual.crossOriginIsolated, true);
        assert.deepEqual(actual.matches, expected);
        const memoryMiB = (actual.memoryBytes / 1048576).toFixed(2);
        const baselineMs = workers === 1 ? nativeMs : parallelMs;
        console.log(`${start} + ${count}, run ${run}, ${workers} worker(s): ${expected.length} exact matches, native ${baselineMs.toFixed(0)} ms, browser ${actual.searchMs.toFixed(0)} ms, WASM ${memoryMiB} MiB`);
      }
    }
  }
} finally {
  socket?.close();
  server.close();
  browser.kill();
  await exited;
  const resolvedProfile = await realpath(profile);
  if (resolvedProfile.startsWith(profilePrefix)) {
    await rm(resolvedProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
