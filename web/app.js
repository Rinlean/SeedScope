const $ = (id) => document.getElementById(id);
const state = { results: [], running: false };
const API_BASE = new URLSearchParams(window.location.search).get("api") || "http://127.0.0.1:7878";

function readConfig() {
  const startSeed = Number($("start-seed").value);
  const count = Number($("seed-count").value);
  if (!Number.isSafeInteger(startSeed) || !Number.isSafeInteger(count) || count < 1) {
    throw new Error("Enter a valid integer start seed and a seed count greater than zero.");
  }
  return {
    version: $("version").value,
    mode: $("mode").value,
    startSeed,
    count,
    spawnRadius: Number($("spawn-radius").value),
    hutRadius: Number($("hut-radius").value),
    threads: Number($("threads").value),
  };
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
  $("results-body").innerHTML = state.results.map((result) => `
    <tr>
      <td>${result.seed}</td>
      <td>${result.afkX}</td>
      <td>${result.afkZ}</td>
      <td>${result.huts.map(([x, z]) => `(${x}, ${z})`).join(" · ")}</td>
    </tr>
  `).join("");
}

function reset() {
  state.results = [];
  state.running = false;
  setProgress(0, 0);
  renderResults();
  $("engine-notice").textContent = "Ready when you are. Search runs through the local Rust engine.";
  $("start-search").disabled = false;
  $("start-search").innerHTML = "<span>▶</span> Start searching";
}

async function runSearch() {
  try {
    const config = readConfig();
    state.running = true;
    $("start-search").disabled = true;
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
    const response = await fetch(`${API_BASE}/api/search?${params}`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "The local engine rejected this search.");
    state.results = payload.results;
    setProgress(payload.scanned, payload.requested, payload.elapsedSeconds ? payload.scanned / payload.elapsedSeconds : null);
    renderResults();
    $("engine-notice").textContent = `Search complete in ${payload.elapsedSeconds.toFixed(2)}s. ${state.results.length.toLocaleString()} confirmed match${state.results.length === 1 ? "" : "es"} found.`;
  } catch (error) {
    $("engine-notice").textContent = error instanceof TypeError
      ? "Could not connect to the Rust engine. Start it with: cargo run -- serve"
      : error.message;
    $("start-search").disabled = false;
    $("start-search").innerHTML = "<span>▶</span> Start searching";
    state.running = false;
  }
}

$("start-search").addEventListener("click", runSearch);

document.querySelectorAll(".add-condition").forEach((button) => {
  button.addEventListener("click", () => {
    const target = $(button.dataset.target);
    target.querySelector(".no-conditions")?.remove();
    const item = document.createElement("div");
    item.className = "future-condition";
    item.innerHTML = `<span>＋</span><strong>${button.dataset.kind}</strong><small>future condition</small><button class="remove-condition" aria-label="Remove condition">×</button>`;
    item.querySelector(".remove-condition").addEventListener("click", () => {
      item.remove();
      updateConditionCount();
    });
    target.append(item);
    updateConditionCount();
  });
});

document.querySelectorAll(".remove-condition").forEach((button) => {
  button.addEventListener("click", () => button.closest(".condition-line")?.remove());
});

function updateConditionCount() {
  const count = document.querySelectorAll(".condition-list > *:not(.no-conditions)").length;
  $("overworld-count").textContent = `${count} condition${count === 1 ? "" : "s"}`;
}

$("reset-search").addEventListener("click", reset);
$("export-results").addEventListener("click", () => {
  const csv = ["seed,afk_x,afk_z,huts", ...state.results.map((r) => `${r.seed},${r.afkX},${r.afkZ},"${r.huts.join(";")}"`)].join("\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = "quad-hut-results.csv";
  link.click();
  URL.revokeObjectURL(link.href);
});

reset();
