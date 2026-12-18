// Generate workshop stills from the real WASM UI. Run from the repository root.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { launchChrome } from "./chrome-cdp.mjs";

const wasm = process.argv[2] ?? "target/wasm32-wasip1/release/mc_seed_finder.wasm";
const chrome = process.argv[3] ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const output = "target/captures";
const mime = { ".js": "text/javascript", ".mjs": "text/javascript", ".html": "text/html", ".css": "text/css" };
const files = new Map();
for (const name of await readdir("web")) {
  const type = mime[extname(name)];
  if (type) files.set(name === "index.html" ? "/" : "/" + name, [type, await readFile("web/" + name)]);
}
files.set("/mc_seed_finder.wasm", ["application/wasm", await readFile(wasm)]);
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
async function waitFor(expression) {
  const deadline = Date.now() + 30000;
  while (!await evaluate(expression)) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for " + expression);
    await sleep(40);
  }
}
const resize = (width, height) => command("Emulation.setDeviceMetricsOverride", {
  width, height, deviceScaleFactor: 1, mobile: width < 500,
});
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
    { name: "prefers-color-scheme", value: "dark" },
    { name: "prefers-reduced-motion", value: "reduce" },
  ] });
  const ready = browser.receive(message => message.method === "Page.loadEventFired");
  await command("Page.navigate", { url: "http://127.0.0.1:" + server.address().port + "/" });
  await ready;
  const mapReady = "!!document.querySelector('[data-biome-state=ready]')";
  await waitFor(mapReady);
  if (await evaluate("document.documentElement.dataset.theme !== 'dark'")) {
    await evaluate("document.getElementById('theme').click()");
  }
  await waitFor("document.documentElement.dataset.theme === 'dark'");
  await capture("dark");
  await evaluate(`{
    const palette = document.getElementById("palette");
    const image = () => document.querySelector(".plot-biome-canvas").toDataURL();
    const atlas = image();
    const coordinates = document.getElementById("coordinates").textContent;
    for (const choice of ["canonical","atlas"]) {
      palette.value = choice;
      palette.dispatchEvent(new Event("change"));
      if ((choice === "atlas") !== (atlas === image())) throw Error("Map palette did not round trip");
      if (coordinates !== document.getElementById("coordinates").textContent) throw Error("Map style changed coordinates");
    }
  }`);
  // A long recipe must never push the primary action below a short viewport.
  for (const [width, height] of [[1280, 720], [390, 740], [320, 640]]) {
    await resize(width, height);
    const reachable = await evaluate(`(() => {
      const button = document.getElementById("start-search");
      const box = button.getBoundingClientRect();
      return box.height >= 40 && box.bottom <= innerHeight &&
        button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) &&
        document.documentElement.scrollWidth <= innerWidth;
    })()`);
    if (!reachable) throw Error("Search out of reach at " + width);
  }
  await resize(1440, 1000);
  for (const id of ["workshop-scene", "wordmark", "spyglass"]) {
    const data = await evaluate("document.getElementById('" + id + "').toDataURL().split(',')[1]");
    await writeFile(output + "/" + id.replace("workshop-", "") + ".png", Buffer.from(data, "base64"));
  }
  await evaluate("document.getElementById('theme').click()");
  await waitFor("document.documentElement.dataset.theme === 'light'");
  await capture("light");
  await resize(390, 844);
  await evaluate("document.getElementById('recipe-toggle').click(); document.getElementById('inspector').click()");
  await waitFor(mapReady);
  await capture("phone", 800);
  await evaluate("document.getElementById('recipe-toggle').click(); document.getElementById('inspector').click()");
  await resize(1440, 1000);
  await evaluate("document.getElementById('theme').click(); location.hash = 'about'");
  await waitFor("document.getElementById('workshop-scene').offsetHeight > 0");
  await capture("about");
  await evaluate("history.back()");
  await waitFor("location.hash !== '#about' && document.getElementById('finder').offsetHeight > 0");
  await evaluate("document.getElementById('start-search').click()");
  await waitFor("document.getElementById('results').ariaBusy === 'false' && document.querySelectorAll('.inspect-result').length > 0");
  await evaluate("document.getElementById('results').scrollIntoView({block:'center'})");
  await evaluate(`{
    const sort = document.querySelector('[data-sort="distance"]');
    sort.click();
    const distances = Array.from(document.getElementById('results-body').rows, r => Number(r.dataset.distance));
    if (!distances.length || distances.some((n,i) => i && n < distances[i-1])) throw Error("Distance order");
  }`);
  await capture("results");
  await resize(390, 844);
  await evaluate("document.getElementById('results').scrollIntoView()");
  await capture("results-phone");
  await resize(1440, 1000);
  await evaluate(`{
    const $ = id => document.getElementById(id);
    const sort = document.querySelector('[data-sort="distance"]');
    const query = $("match-query");
    const rows = () => Array.from($("results-body").rows).filter(r => !r.hidden);
    sort.click();
    if (rows().some((r,i,a) => i && Number(r.dataset.distance) > Number(a[i-1].dataset.distance))) throw Error("Descending order");
    sort.click();
    if (rows()[0].cells[0].textContent !== "2120") throw Error("Scan order");
    query.value = "2120";
    query.dispatchEvent(new Event("input"));
    if (rows().length !== 1 || rows()[0].cells[0].textContent !== "2120") throw Error("Seed filter");
    query.value = "999999999999999";
    query.dispatchEvent(new Event("input"));
    if ($("empty-state").hidden || rows().length) throw Error("Empty seed filter");
    query.value = "";
    query.dispatchEvent(new Event("input"));
  }`);
  await evaluate(`{
    const $ = id => document.getElementById(id);
    $("inspect-seed-0").click();
    $("pin-seed").click();
    $("next-match").click();
    if ($("inspection-seed").textContent !== "2142" || !$("pinned-label").textContent.includes("2120") ||
        !$("comparison-detail").textContent.includes("closer")) throw Error("Comparison mismatch");
    $("ledger-toggle").click();
    if ($("results-table-wrap").offsetHeight) throw Error("Open drawer after collapse");
    $("result-inspection").scrollIntoView();
  }`);
  await waitFor(mapReady);
  await evaluate("document.getElementById('theme').click()");
  await capture("comparison");
  await resize(390, 844);
  await capture("comparison-phone");
  await evaluate("document.getElementById('theme').click()");
  await resize(1440, 1000);
  await evaluate(`{
    const $ = id => document.getElementById(id);
    $("ledger-toggle").click();
    $("previous-match").click();
    if ($("inspection-seed").textContent !== "2120") throw Error("Cannot return to pinned seed");
    $("unpin").click();
    $("inspect-seed-0").closest("tr").querySelector(".favorite-result").click();
    $("inspect-seed-2").closest("tr").querySelector(".favorite-result").click();
    $("filter-favorites").click();
    $("next-match").click();
    if ($("inspection-seed").textContent !== "2260") throw Error("Filtered match was not skipped");
    $("filter-favorites").click();
    document.querySelectorAll(".favorite-result[aria-pressed=true]").forEach(button => button.click());
  }`);

  // Use a larger range so a fast machine can still capture real worker progress.
  await evaluate(`{
    const input = document.getElementById("seed-count");
    input.value = "1000000";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.getElementById("start-search").click();
    document.getElementById("results").scrollIntoView({block:"center"});
  }`);
  await waitFor("document.getElementById('results').ariaBusy === 'true' && parseFloat(document.getElementById('progress-label').textContent) > 0 && parseFloat(document.getElementById('progress-label').textContent) < 100");
  await capture("scan", 0);
  const progress = "parseFloat(document.getElementById('progress-label').textContent)";
  const beforeAbout = await evaluate(progress);
  await evaluate("location.hash = 'about'");
  await waitFor("!document.getElementById('about').hidden");
  await waitFor(progress + " > " + beforeAbout);
  await evaluate("history.back()");
  await waitFor("!document.getElementById('finder').hidden");
  await waitFor("parseFloat(document.getElementById('progress-label').textContent) > 0");
  await evaluate("document.getElementById('theme').click()");
  const reloaded = browser.receive(message => message.method === "Page.loadEventFired");
  await command("Page.reload");
  await reloaded;
  await waitFor("document.documentElement.dataset.theme === 'light'");
  await resize(320, 740);
  await evaluate("if (document.getElementById('recipe-toggle').ariaExpanded !== 'true') document.getElementById('recipe-toggle').click()");
  await capture("narrow");
} finally {
  server.close();
  await browser.close();
}
