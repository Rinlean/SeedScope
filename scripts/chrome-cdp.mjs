// Minimal headless Chrome DevTools Protocol session shared by browser verifiers.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function launchChrome(chrome, prefix = "seedscope-cdp-") {
  const tempDirectory = await realpath(tmpdir());
  const profile = await mkdtemp(join(tempDirectory, prefix));
  const browser = spawn(
    chrome,
    ["--headless=new", "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"],
    { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] },
  );
  const closed = new Promise((resolveClose) => browser.once("close", resolveClose));
  let socket;

  async function close() {
    socket?.close();
    browser.kill();
    const shutdown = new AbortController();
    try {
      await Promise.race([
        closed,
        delay(10_000, undefined, { signal: shutdown.signal }).then(() => {
          throw new Error(`Chrome did not close within 10s; profile remains at ${profile}`);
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

  try {
    const endpoint = await new Promise((resolveEndpoint, rejectEndpoint) => {
      let output = "";
      const timer = setTimeout(() => rejectEndpoint(new Error(`Timed out starting Chrome\n${output}`)), 10_000);
      const done = (error, url) => {
        clearTimeout(timer);
        if (error) rejectEndpoint(error);
        else resolveEndpoint(url);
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
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }

  const listeners = new Set();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    for (const listener of listeners) listener(message);
  });

  function receive(predicate, timeoutMs = 60_000) {
    return new Promise((resolveMessage, rejectMessage) => {
      const timer = setTimeout(() => {
        listeners.delete(onMessage);
        rejectMessage(new Error("Timed out waiting for Chrome DevTools"));
      }, timeoutMs);
      function onMessage(message) {
        if (!predicate(message)) return;
        clearTimeout(timer);
        listeners.delete(onMessage);
        resolveMessage(message);
      }
      listeners.add(onMessage);
    });
  }

  let requestId = 0;
  async function command(method, params = {}, sessionId) {
    const id = ++requestId;
    const response = receive((message) => message.id === id);
    socket.send(JSON.stringify({ id, method, params, sessionId }));
    const { result, error } = await response;
    if (error) throw new Error(`${method}: ${error.message}`);
    return result;
  }

  return {
    command,
    receive,
    onEvent(listener) {
      listeners.add(listener);
    },
    close,
  };
}
