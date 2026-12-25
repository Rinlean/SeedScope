// Generate workshop stills from the real Living World Scope WASM UI. Run from the repository root.
import { access, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { launchChrome } from "./chrome-cdp.mjs";

const wasm = process.argv[2] ?? "target/static-site/mc_seed_finder.wasm";
const chrome = process.argv[3] ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const simdWasm = wasm.replace(/\.wasm$/, ".simd.wasm");
const output = "target/captures";
const mime = { ".js": "text/javascript", ".mjs": "text/javascript", ".html": "text/html", ".css": "text/css" };
const files = new Map();
for (const name of await readdir("web")) {
  const type = mime[extname(name)];
  if (type) files.set(name === "index.html" ? "/" : "/" + name, [type, await readFile("web/" + name)]);
}
files.set("/mc_seed_finder.wasm", ["application/wasm", await readFile(wasm)]);
try {
  await access(simdWasm);
  files.set("/mc_seed_finder.simd.wasm", ["application/wasm", await readFile(simdWasm)]);
} catch {}
const server = createServer((req, res) => {
  const entry = files.get(new URL(req.url, "http://127.0.0.1").pathname);
  if (!entry) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": entry[0] }).end(entry[1]);
});

await mkdir(output, { recursive: true });
const browser = await launchChrome(chrome);
const { command } = browser;
async function evaluate(expression) {
  const { result, exceptionDetails } = await command("Runtime.evaluate", { expression, returnByValue: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}
async function waitFor(expression, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (!await evaluate(expression)) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for " + expression);
    await sleep(40);
  }
}
const resize = (width, height) => command("Emulation.setDeviceMetricsOverride", {
  width, height, deviceScaleFactor: 1, mobile: width < 500,
});
async function setTheme(name) {
  await evaluate(`document.querySelector('#theme [data-theme="${name}"]').click()`);
  await waitFor(`document.documentElement.dataset.theme === '${name}'`);
}
async function capture(name, delay = 400) {
  if (delay) await sleep(delay);
  const { data } = await command("Page.captureScreenshot", { format: "png" });
  await writeFile(output + "/" + name + ".png", Buffer.from(data, "base64"));
  const overflow = await evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth");
  if (overflow > 0) throw new Error(name + " overflow " + overflow);
  console.log(name, "OK");
}

try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  await command("Page.enable");
  await resize(1440, 1000);
  await command("Emulation.setEmulatedMedia", { features: [
    { name: "prefers-color-scheme", value: "light" },
    { name: "prefers-reduced-motion", value: "reduce" },
  ] });
  const ready = browser.receive(message => message.method === "Page.loadEventFired");
  await command("Page.navigate", { url: "http://127.0.0.1:" + server.address().port + "/" });
  await ready;
  const mapReady = "!!document.querySelector('[data-biome-state=ready]')";
  await waitFor(mapReady);
  // Dismiss first-visit coachmark so captures show the unobstructed workspace.
  await evaluate("if (!document.getElementById('tour-coachmark').hidden) document.getElementById('skip-tour').click()");
  await waitFor("document.getElementById('tour-coachmark').hidden");

  // 1. Living World Scope showcase: Villages near spawn (0..127 -> 67 matches) with bearing vector on seed 2.
  await setTheme("light");
  await evaluate(`{
    const $ = id => document.getElementById(id);
    const set = (id, val) => { const el = $(id); el.value = String(val); el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); };
    $("goal-villages").click();
    set("version", "1.21.4");
    set("start-seed", 0);
    set("seed-count", 128);
    $("start-search").click();
  }`);
  await waitFor("document.getElementById('results').ariaBusy === 'false' && document.getElementById('result-count').textContent === '67'");
  await evaluate("document.getElementById('inspect-seed-0').click()");
  await waitFor(mapReady);
  await waitFor("!!document.querySelector('.landmarks .plot-coordinate-btn')");
  await evaluate(`{
    const first = document.querySelector(".landmarks .plot-coordinate-btn");
    if (!first) throw Error("No village landmark found");
    first.dispatchEvent(new MouseEvent("mouseenter"));
  }`);
  await waitFor("!!document.querySelector('.bearing-vector')");
  await capture("living-world-scope");

  // Phone showcase on the Map tab with the bearing vector visible.
  await resize(390, 844);
  await evaluate(`{
    document.getElementById("tab-map").click();
    const first = document.querySelector(".landmarks .plot-coordinate-btn");
    if (first) first.dispatchEvent(new MouseEvent("mouseenter"));
  }`);
  await waitFor(mapReady);
  await capture("living-world-phone", 600);
  await resize(1440, 1000);

  // Verify primary search action stays reachable across desktop and narrow viewports.
  for (const [width, height] of [[1280, 720], [390, 740], [320, 640]]) {
    await resize(width, height);
    if (width <= 900) await evaluate("document.getElementById('tab-recipe').click()");
    const reachable = await evaluate(`(() => {
      const button = document.getElementById("start-search");
      const box = button.getBoundingClientRect();
      return box.height >= 32 && box.bottom <= innerHeight &&
        button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) &&
        document.documentElement.scrollWidth <= innerWidth;
    })()`);
    if (!reachable) throw Error("Search out of reach at " + width);
  }
  await resize(1440, 1000);

  // 2. Capture #spyglass sprite and About overlay (#workshop-scene).
  const spyglassData = await evaluate("document.getElementById('spyglass').toDataURL().split(',')[1]");
  await writeFile(output + "/spyglass.png", Buffer.from(spyglassData, "base64"));
  await setTheme("dark");
  await evaluate("location.hash = 'about'");
  await waitFor("document.getElementById('workshop-scene').offsetHeight > 0");
  await capture("about");
  const sceneData = await evaluate("document.getElementById('workshop-scene').toDataURL().split(',')[1]");
  await writeFile(output + "/scene.png", Buffer.from(sceneData, "base64"));
  await evaluate("history.back()");
  await waitFor("location.hash !== '#about' && document.getElementById('about').hidden");

  // 3. Double witch huts (10,000 seeds from 0): capture seed 2120 in dark & light, results ledger, and 2120 vs 2142 comparison.
  await evaluate(`{
    const $ = id => document.getElementById(id);
    const set = (id, val) => { const el = $(id); el.value = String(val); el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); };
    $("goal-double").click();
    set("version", "1.21.4");
    set("start-seed", 0);
    set("seed-count", 10000);
    $("start-search").click();
  }`);
  await waitFor("document.getElementById('results').ariaBusy === 'false' && document.querySelectorAll('.inspect-result').length > 0");
  await evaluate("document.getElementById('inspect-seed-0').click()");
  await waitFor(mapReady + " && document.getElementById('inspection-seed').textContent === '2120'");
  await capture("dark");

  await setTheme("light");
  await waitFor(mapReady);
  await capture("light");

  // Expand full table and sort by distance ascending for the results shot.
  await setTheme("dark");
  await evaluate(`{
    const $ = id => document.getElementById(id);
    if ($("results").dataset.drawer !== "expanded") $("expand-results").click();
    const sort = document.querySelector('[data-sort="distance"]');
    sort.click();
    const distances = Array.from($("results-body").rows, r => Number(r.dataset.distance));
    if (!distances.length || distances.some((n, i) => i && n < distances[i - 1])) throw Error("Distance order");
  }`);
  await capture("results");

  // Restore scan order, pin seed 2120, advance to seed 2142, and capture comparison in Overworld Noon Light.
  await evaluate(`{
    const $ = id => document.getElementById(id);
    const sort = document.querySelector('[data-sort="distance"]');
    sort.click();
    sort.click();
    const rows = Array.from($("results-body").rows).filter(r => !r.hidden);
    if (rows[0].cells[0].textContent !== "2120") throw Error("Scan order");
    $("inspect-seed-0").click();
    $("pin-seed").click();
    $("next-match").click();
    if ($("results").dataset.drawer === "expanded") $("expand-results").click();
  }`);
  await waitFor("document.getElementById('inspection-seed').textContent === '2142' && document.getElementById('pinned-label').textContent.includes('2120') && document.getElementById('comparison-detail').children.length === 2");
  await setTheme("light");
  await waitFor(mapReady);
  await capture("comparison");

  // 4. Separate 1,000,000-seed scan in progress for the walkthrough Search chapter.
  await setTheme("dark");
  await evaluate(`{
    const $ = id => document.getElementById(id);
    $("unpin").click();
    if ($("results").dataset.drawer !== "expanded") $("expand-results").click();
    const input = $("seed-count");
    input.value = "1000000";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    $("start-search").click();
  }`);
  await waitFor("document.getElementById('results').ariaBusy === 'true' && parseFloat(document.getElementById('progress-label').textContent) > 0 && parseFloat(document.getElementById('progress-label').textContent) < 100");
  await capture("scan", 0);
  await evaluate("if (!document.getElementById('toggle-search').hidden) document.getElementById('toggle-search').click()");
} finally {
  server.close();
  await browser.close();
}
