const $ = (id) => document.getElementById(id);
const state = { results: [], running: false, resultMode: null, customTarget: false };
const API_BASE = new URLSearchParams(window.location.search).get("api") || "http://127.0.0.1:7878";

function readConfig() {
  const rawStartSeed = $("start-seed").value.trim();
  const rawCount = $("seed-count").value.trim();
  const rawSpawnRadius = $("spawn-radius").value.trim();
  const rawHutRadius = $("hut-radius").value.trim();
  if (!rawStartSeed || !rawCount || !rawSpawnRadius || !rawHutRadius) {
    throw new Error("Start seed, seed count, target radius, and hut radius are required.");
  }

  const mode = $("mode").value;
  if (mode !== "double" && mode !== "quad") {
    throw new Error("Select a valid witch-hut search mode.");
  }

  const count = Number(rawCount);
  if (!/^[+-]?[0-9]+$/.test(rawStartSeed)) {
    throw new Error("Enter a signed 64-bit start seed in decimal.");
  }
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new Error("Enter a valid seed count greater than zero.");
  }
  const startSeed = BigInt(rawStartSeed);
  const minSeed = -(2n ** 63n);
  const maxSeed = 2n ** 63n - 1n;
  if (startSeed < minSeed || startSeed > maxSeed) {
    throw new Error("Start seed is outside the signed 64-bit range.");
  }
  if (startSeed + BigInt(count) - 1n > maxSeed) {
    throw new Error("The last seed is outside the signed 64-bit range.");
  }

  const spawnRadius = Number(rawSpawnRadius);
  const hutRadius = Number(rawHutRadius);
  if (!Number.isFinite(spawnRadius) || spawnRadius <= 0 || !Number.isFinite(hutRadius) || hutRadius <= 0) {
    throw new Error("Target radius and hut radius must be finite numbers greater than zero.");
  }

  const threads = Number($("threads").value);
  if (!Number.isSafeInteger(threads) || threads < 1) {
    throw new Error("Select a valid thread count.");
  }

  let target = null;
  if (state.customTarget) {
    const rawX = $("target-x").value.trim();
    const rawZ = $("target-z").value.trim();
    const x = Number(rawX);
    const z = Number(rawZ);
    if (!rawX || !rawZ || !Number.isFinite(x) || !Number.isFinite(z)) {
      throw new Error("Enter finite X and Z coordinates for the custom target.");
    }
    target = { x, z };
  }

  const centerBiome = $("center-biome").value.trim();
  if (centerBiome && !/^[a-z][a-z0-9_]*$/.test(centerBiome)) {
    throw new Error("Enter a lowercase biome name such as swamp or dark_forest.");
  }

  return {
    mode,
    startSeed: startSeed.toString(),
    count,
    spawnRadius,
    hutRadius,
    threads,
    target,
    centerBiome,
  };
}

function syncTargetLabel() {
  let label = "Origin (0, 0)";
  if (state.customTarget) {
    const x = $("target-x").value;
    const z = $("target-z").value;
    label = x && z ? `Custom (${x}, ${z})` : "the custom target";
  }
  $("search-target-label").textContent = label;
}

function selectTarget(custom) {
  state.customTarget = custom;
  $("target-origin").classList.toggle("active", !custom);
  $("target-origin").setAttribute("aria-pressed", String(!custom));
  $("target-custom").classList.toggle("active", custom);
  $("target-custom").setAttribute("aria-pressed", String(custom));
  $("target-coordinates").hidden = !custom;
  $("target-x").disabled = !custom;
  $("target-z").disabled = !custom;
  syncTargetLabel();
}

function syncConditionCount() {
  $("overworld-count").textContent = $("center-biome").value.trim()
    ? "2 required conditions"
    : "1 required condition";
}

function syncModeLabel() {
  const mode = state.resultMode ?? $("mode").value;
  $("mode-label").textContent = mode === "double" ? "Double hut" : "Quad hut";
}

function setProgress(scanned, total, rate = null) {
  const percent = total ? Math.min(100, scanned / total * 100) : 0;
  $("progress-bar").style.width = `${percent}%`;
  $("progress-label").textContent = `${percent.toFixed(1)}%`;
  $("scanned-label").textContent = scanned.toLocaleString();
  if (rate !== null) $("rate-label").textContent = `${Math.round(rate).toLocaleString()} seeds/sec`;
}

function renderResults() {
  $("matches-label").textContent = state.results.length.toLocaleString();
  $("result-count").textContent = state.results.length.toLocaleString();
  $("export-results").disabled = state.results.length === 0;
  $("empty-state").hidden = state.results.length !== 0;
  $("results-table-wrap").hidden = state.results.length === 0;
  const rows = document.createDocumentFragment();
  for (const result of state.results) {
    const row = document.createElement("tr");
    const huts = result.huts.map(([x, z]) => `(${x}, ${z})`).join(" · ");
    for (const value of [result.seed, result.afkX, result.afkZ, huts]) {
      row.insertCell().textContent = value;
    }
    rows.append(row);
  }
  $("results-body").replaceChildren(rows);
}

function reset() {
  state.results = [];
  state.resultMode = null;
  setProgress(0, 0);
  $("rate-label").textContent = "Waiting to start";
  renderResults();
  syncModeLabel();
  $("engine-notice").textContent = "Ready. Searches use the selected target and conditions.";
  $("start-search").disabled = false;
  $("start-search").innerHTML = '<span aria-hidden="true">⌕</span> Search';
}

async function runSearch(event) {
  event.preventDefault();
  if (state.running) return;
  try {
    const config = readConfig();
    syncModeLabel();
    state.running = true;
    $("start-search").disabled = true;
    $("reset-search").disabled = true;
    $("start-search").textContent = "Searching…";
    setProgress(0, config.count);
    $("engine-notice").textContent = `Scanning ${config.count.toLocaleString()} seeds with the Rust engine…`;
    const params = new URLSearchParams({
      mode: config.mode,
      start_seed: config.startSeed,
      count: config.count,
      spawn_radius: config.spawnRadius,
      hut_radius: config.hutRadius,
      threads: config.threads,
    });
    if (config.target) {
      params.set("target_x", config.target.x);
      params.set("target_z", config.target.z);
    }
    if (config.centerBiome) params.set("center_biome", config.centerBiome);
    const response = await fetch(`${API_BASE}/api/search?${params}`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "The local engine rejected this search.");
    state.results = payload.results;
    state.resultMode = config.mode;
    syncModeLabel();
    setProgress(payload.scanned, payload.requested, payload.elapsedSeconds ? payload.scanned / payload.elapsedSeconds : null);
    renderResults();
    $("engine-notice").textContent = `Search complete in ${payload.elapsedSeconds.toFixed(2)}s. ${state.results.length.toLocaleString()} confirmed match${state.results.length === 1 ? "" : "es"} found.`;
  } catch (error) {
    $("engine-notice").textContent = error instanceof TypeError
      ? "Could not connect to the Rust engine. Start it with: cargo run -- serve"
      : error.message;
  } finally {
    $("start-search").disabled = false;
    $("reset-search").disabled = false;
    $("start-search").innerHTML = '<span aria-hidden="true">⌕</span> Search';
    state.running = false;
  }
}

$("mode").addEventListener("change", syncModeLabel);
$("target-origin").addEventListener("click", () => selectTarget(false));
$("target-custom").addEventListener("click", () => selectTarget(true));
$("target-x").addEventListener("input", syncTargetLabel);
$("target-z").addEventListener("input", syncTargetLabel);
$("center-biome").addEventListener("input", syncConditionCount);
$("search-form").addEventListener("submit", runSearch);
$("reset-search").addEventListener("click", reset);
$("export-results").addEventListener("click", () => {
  const csv = ["seed,afk_x,afk_z,huts", ...state.results.map((r) => `${r.seed},${r.afkX},${r.afkZ},"${r.huts.join(";")}"`)].join("\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = `${state.resultMode}-hut-results.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
});

reset();
