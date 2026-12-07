import { renderCoordinatePlot } from "./coordinate-plot.mjs";
import { selectRunner } from "./search-runner.mjs";

const $ = (id) => document.getElementById(id);
const targetButtons = { spawn: $("target-spawn"), origin: $("target-origin"), custom: $("target-custom") };
const spawnEstimateNote = "The estimate uses the climate-selected chunk center. Actual spawn depends on terrain.";
const biomeName = /^[a-z][a-z0-9_]*$/;
const state = {
  results: [], job: null, running: false, stopping: false, resultConfig: null,
  targetKind: "origin", seedCountEdited: false, selectedButton: null,
  runId: 0, pauseController: null, cancelController: null,
};
const runner = selectRunner(window.location);

function readConfig() {
  const rawStartSeed = $("start-seed").value.trim();
  const rawCount = $("seed-count").value.trim();
  const rawSpawnRadius = $("spawn-radius").value.trim();
  const rawHutRadius = $("hut-radius").value.trim();
  const maxResultsInput = $("max-results");
  const maxResultsText = maxResultsInput.value.trim();
  const maxResults = Number(maxResultsText);
  if (!rawStartSeed || !rawCount || !rawSpawnRadius || !rawHutRadius) {
    throw new Error("Start seed, seed count, target radius, and hut radius are required.");
  }
  if (maxResultsInput.validity.badInput ||
      (maxResultsText && (!/^[0-9]+$/.test(maxResultsText) || maxResults < 1 || maxResults > 10000))) {
    throw new Error("Enter a max matches limit from 1 to 10000.");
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
  if (state.targetKind === "custom") {
    const rawX = $("target-x").value.trim();
    const rawZ = $("target-z").value.trim();
    const x = Number(rawX);
    const z = Number(rawZ);
    if (!rawX || !rawZ || !Number.isFinite(x) || !Number.isFinite(z)) {
      throw new Error("Enter finite X and Z coordinates for the custom target.");
    }
    target = { x, z, dimension: $("target-dimension").value };
  }

  const targetBiome = $("target-biome").value.trim();
  if (targetBiome && !biomeName.test(targetBiome)) {
    throw new Error("Enter a lowercase target biome name such as ocean or dark_forest.");
  }
  const centerBiome = $("center-biome").value.trim();
  if (centerBiome && !biomeName.test(centerBiome)) {
    throw new Error("Enter a lowercase biome name such as swamp or dark_forest.");
  }
  const nearbyBiome = $("nearby-biome").value.trim();
  const radiusInput = $("nearby-biome-radius");
  const radiusText = radiusInput.value;
  const nearbyRadius = Number(radiusText);
  if (radiusInput.validity.badInput ||
      (radiusText && (!/^[0-9]+$/.test(radiusText) || nearbyRadius < 1 || nearbyRadius > 128))) {
    throw new Error("Enter a nearby radius from 1 to 128 whole blocks.");
  }
  if (Boolean(nearbyBiome) !== Boolean(radiusText)) {
    throw new Error("Enter both a nearby biome and its radius.");
  }
  if (nearbyBiome && !biomeName.test(nearbyBiome)) {
    throw new Error("Enter a lowercase nearby biome name such as plains or dark_forest.");
  }

  const minVillagesInput = $("min-villages");
  const minVillagesText = minVillagesInput.value.trim();
  const minVillages = Number(minVillagesText);
  if (minVillagesInput.validity.badInput ||
      (minVillagesText && (!/^[0-9]+$/.test(minVillagesText) || minVillages < 1 || minVillages > 256))) {
    throw new Error("Enter a minimum village count from 1 to 256.");
  }
  const villageRadiusInput = $("village-radius");
  const villageRadiusText = villageRadiusInput.value.trim();
  const villageRadius = Number(villageRadiusText);
  if (villageRadiusInput.validity.badInput ||
      (villageRadiusText && (!/^[0-9]+$/.test(villageRadiusText) || villageRadius < 1 || villageRadius > 4096))) {
    throw new Error("Enter a village radius from 1 to 4096 whole blocks.");
  }
  if (Boolean(minVillagesText) !== Boolean(villageRadiusText)) {
    throw new Error("Enter both a minimum village count and a village radius.");
  }

  const structure = $("structure-type").value;
  if (!["", "village", "igloo", "pillager_outpost"].includes(structure)) {
    throw new Error("Select a valid Overworld structure type.");
  }
  const minStructuresInput = $("min-structures");
  const minStructuresText = minStructuresInput.value.trim();
  const minStructures = Number(minStructuresText);
  if (minStructuresInput.validity.badInput ||
      (minStructuresText && (!/^[0-9]+$/.test(minStructuresText) || minStructures < 1 || minStructures > 256))) {
    throw new Error("Enter a minimum structure count from 1 to 256.");
  }
  const structureRadiusInput = $("structure-radius");
  const structureRadiusText = structureRadiusInput.value.trim();
  const structureRadius = Number(structureRadiusText);
  if (structureRadiusInput.validity.badInput ||
      (structureRadiusText && (!/^[0-9]+$/.test(structureRadiusText) || structureRadius < 1 || structureRadius > 4096))) {
    throw new Error("Enter a structure radius from 1 to 4096 whole blocks.");
  }
  if ((structure || minStructuresText || structureRadiusText) &&
      (!structure || !minStructuresText || !structureRadiusText)) {
    throw new Error("Select a structure type and enter both a minimum count and radius.");
  }

  const minBiomesInput = $("min-biomes");
  const minBiomesText = minBiomesInput.value.trim();
  const minBiomes = Number(minBiomesText);
  if (minBiomesInput.validity.badInput ||
      (minBiomesText && (!/^[0-9]+$/.test(minBiomesText) || minBiomes < 2 || minBiomes > 32))) {
    throw new Error("Enter a minimum distinct biome count from 2 to 32.");
  }
  const biomeDiversityRadiusInput = $("biome-diversity-radius");
  const biomeDiversityRadiusText = biomeDiversityRadiusInput.value.trim();
  const biomeDiversityRadius = Number(biomeDiversityRadiusText);
  if (biomeDiversityRadiusInput.validity.badInput ||
      (biomeDiversityRadiusText && (!/^[0-9]+$/.test(biomeDiversityRadiusText) ||
        biomeDiversityRadius < 1 || biomeDiversityRadius > 128))) {
    throw new Error("Enter a biome diversity radius from 1 to 128 whole blocks.");
  }
  if (Boolean(minBiomesText) !== Boolean(biomeDiversityRadiusText)) {
    throw new Error("Enter both a minimum distinct biome count and a diversity radius.");
  }

  return {
    mode,
    version: $("version").value,
    startSeed: startSeed.toString(),
    count,
    maxResults: maxResultsText ? maxResults : 0,
    spawnRadius,
    hutRadius,
    threads,
    targetKind: state.targetKind,
    target,
    targetBiome,
    centerBiome,
    nearbyBiome,
    nearbyRadius,
    minVillages: minVillagesText ? minVillages : 0,
    villageRadius: villageRadiusText ? villageRadius : 0,
    structure,
    minStructures: structure ? minStructures : 0,
    structureRadius: structure ? structureRadius : 0,
    minBiomes: minBiomesText ? minBiomes : 0,
    biomeDiversityRadius: biomeDiversityRadiusText ? biomeDiversityRadius : 0,
  };
}

function syncTargetLabel() {
  const nether = state.targetKind === "custom" && $("target-dimension").value === "nether";
  $("target-nether-hint").hidden = !nether;
  let label = "Origin (0, 0)";
  if (state.targetKind === "spawn") {
    label = "Estimated spawn";
  } else if (nether) {
    label = "the projected Overworld target";
  } else if (state.targetKind === "custom") {
    const x = $("target-x").value;
    const z = $("target-z").value;
    label = x && z ? `Custom (${x}, ${z})` : "the custom target";
  }
  $("search-target-label").textContent = label;
}

function selectTarget(kind) {
  state.targetKind = kind;
  for (const [target, button] of Object.entries(targetButtons)) {
    button.classList.toggle("active", target === kind);
    button.setAttribute("aria-pressed", String(target === kind));
  }
  const custom = kind === "custom";
  $("target-coordinates").hidden = !custom;
  $("target-dimension").disabled = !custom;
  $("target-x").disabled = !custom;
  $("target-z").disabled = !custom;
  $("target-spawn-hint").hidden = kind !== "spawn";
  syncDefaultSeedCount();
  syncTargetLabel();
}

function syncDefaultSeedCount() {
  if (state.seedCountEdited) return;
  const count = $("seed-count");
  const nearby = $("nearby-biome").value.trim() || $("nearby-biome-radius").value ||
    $("min-biomes").value.trim() || $("biome-diversity-radius").value;
  count.value = state.targetKind === "spawn" || nearby ? "10000" : count.defaultValue;
}

function syncConditionCount() {
  let count = 1;
  if ($("target-biome").value.trim()) count += 1;
  if ($("center-biome").value.trim()) count += 1;
  if ($("nearby-biome").value.trim() && $("nearby-biome-radius").value) count += 1;
  if ($("min-villages").value.trim() && $("village-radius").value.trim()) count += 1;
  if ($("structure-type").value && $("min-structures").value.trim() && $("structure-radius").value.trim()) count += 1;
  if ($("min-biomes").value.trim() && $("biome-diversity-radius").value.trim()) count += 1;
  $("overworld-count").textContent = `${count} required condition${count === 1 ? "" : "s"}`;
}

function syncModeLabel() {
  const mode = state.resultConfig?.mode ?? $("mode").value;
  $("mode-label").textContent = mode === "double" ? "Double hut" : "Quad hut";
}

function setProgress(scanned, total, rate = null) {
  const percent = total ? Math.min(100, scanned / total * 100) : 0;
  $("progress-bar").style.width = `${percent}%`;
  $("progress-label").textContent = `${percent.toFixed(1)}%`;
  $("scanned-label").textContent = scanned.toLocaleString();
  if (rate !== null) $("rate-label").textContent = `${Math.round(rate).toLocaleString()} seeds/sec`;
}

function appendResults(results) {
  if (results.length === 0) return;
  const rows = document.createDocumentFragment();
  for (const [index, result] of results.entries()) {
    const row = document.createElement("tr");
    const huts = result.huts.map(([x, z]) => `(${x}, ${z})`).join(" · ");
    for (const value of [result.seed, result.afkX, result.afkZ, huts]) {
      row.insertCell().textContent = value;
    }
    const resultIndex = state.results.length + index;
    const inspect = document.createElement("button");
    inspect.type = "button";
    inspect.id = "inspect-seed-" + resultIndex;
    inspect.dataset.resultIndex = resultIndex;
    inspect.className = "inspect-result";
    inspect.textContent = "Inspect";
    inspect.setAttribute("aria-label", "Inspect seed " + result.seed);
    inspect.setAttribute("aria-controls", "result-inspection");
    inspect.setAttribute("aria-pressed", "false");
    row.insertCell().append(inspect);
    rows.append(row);
  }
  $("results-body").append(rows);
  for (const result of results) state.results.push(result);
  updateResultCount();
}

function inspectResult(button) {
  const result = state.results[Number(button.dataset.resultIndex)];
  const { mode, version, targetKind, target, spawnRadius, hutRadius, targetBiome, centerBiome, nearbyBiome, nearbyRadius, minVillages, villageRadius, structure, minStructures, structureRadius, minBiomes, biomeDiversityRadius, maxResults } = state.resultConfig;
  state.selectedButton?.setAttribute("aria-pressed", "false");
  state.selectedButton = button;
  button.setAttribute("aria-pressed", "true");
  $("inspection-seed").textContent = result.seed;
  $("inspection-back").href = "#" + button.id;
  $("copy-seed-status").textContent = "";
  const cluster = mode === "double" ? "Double witch huts" : "Quad witch huts";
  const targetBiomeLabel = targetBiome ? ` · Target biome ${targetBiome} at Y=64` : "";
  const centerBiomeLabel = centerBiome ? `Center biome ${centerBiome} at Y=64` : "Any center biome";
  const nearbyBiomeLabel = nearbyBiome ? ` · ${nearbyBiome} within ${nearbyRadius} Overworld blocks at Y=64` : "";
  const villageLabel = minVillages ? ` · At least ${minVillages} village${minVillages === 1 ? "" : "s"} within ${villageRadius} Overworld blocks` : "";
  const structureNames = {
    village: ["village", "villages"],
    igloo: ["igloo", "igloos"],
    pillager_outpost: ["pillager outpost", "pillager outposts"],
  };
  const structureLabel = structure
    ? ` · At least ${minStructures} ${structureNames[structure][minStructures === 1 ? 0 : 1]} within ${structureRadius} Overworld blocks`
    : "";
  const diversityLabel = minBiomes ? ` · At least ${minBiomes} distinct biomes within ${biomeDiversityRadius} Overworld blocks at Y=64` : "";
  const limitLabel = maxResults ? ` · Limit ${maxResults} match${maxResults === 1 ? "" : "es"}` : "";
  $("inspection-recipe").textContent = `Java Edition ${version} Overworld · ${cluster} · Target radius ${spawnRadius} blocks · Hut radius ${hutRadius} blocks${targetBiomeLabel} · ${centerBiomeLabel}${nearbyBiomeLabel}${villageLabel}${structureLabel}${diversityLabel}${limitLabel}`;
  const estimatedSpawn = targetKind === "spawn";
  const nether = target?.dimension === "nether";
  const targetDetail = $("inspection-target");
  targetDetail.hidden = !estimatedSpawn && !nether;
  if (estimatedSpawn) {
    targetDetail.textContent = `Evaluated target: Estimated spawn. ${spawnEstimateNote}`;
  } else if (nether) {
    targetDetail.textContent = `Nether input (X ${target.x}, Z ${target.z}). Evaluated Overworld target (X ${result.targetX}, Z ${result.targetZ}).`;
  }
  let targetCoordinates = target ? [target.x, target.z] : [0, 0];
  if (estimatedSpawn || nether) targetCoordinates = [result.targetX, result.targetZ];
  renderCoordinatePlot($("coordinate-plot"), {
    target: targetCoordinates,
    afk: [result.afkX, result.afkZ],
    huts: result.huts,
  });
  $("inspection-empty").hidden = true;
  $("inspection-details").hidden = false;
  $("result-inspection-heading").focus();
}

async function copySelectedSeed() {
  const button = state.selectedButton;
  if (!button) return;
  const { seed } = state.results[Number(button.dataset.resultIndex)];
  let message = "Seed copied.";
  try {
    await navigator.clipboard.writeText(seed);
  } catch {
    message = "Clipboard unavailable. Select the seed text to copy it.";
  }
  if (state.selectedButton === button) $("copy-seed-status").textContent = message;
}

function updateResultCount() {
  $("matches-label").textContent = state.results.length.toLocaleString();
  $("result-count").textContent = state.results.length.toLocaleString();
  $("export-results").disabled = state.results.length === 0;
  $("empty-state").hidden = state.results.length !== 0;
  $("results-table-wrap").hidden = state.results.length === 0;
}

function showSearchStatus(notice, resultsStatus, emptyTitle, emptyDetail) {
  $("engine-notice").textContent = notice;
  $("results-status").textContent = resultsStatus;
  $("empty-title").textContent = emptyTitle;
  $("empty-detail").textContent = emptyDetail;
}

function syncSearchButtons() {
  const toggle = $("toggle-search");
  const search = $("start-search");
  const focused = document.activeElement;
  $("reset-search").disabled = state.running;
  $("results").setAttribute("aria-busy", String(state.running));
  toggle.hidden = state.job === null;
  toggle.setAttribute("aria-disabled", String(state.stopping));
  toggle.textContent = state.stopping ? "Stopping…" : state.running ? "Stop" : "Continue";
  if (toggle.hidden && focused === toggle) search.focus();
}

function clearResults(config) {
  const focus = document.activeElement;
  const focusWasInResults = $("results-body").contains(focus) || $("inspection-details").contains(focus);
  state.results = [];
  state.resultConfig = config;
  state.selectedButton = null;
  $("results-body").replaceChildren();
  $("coordinate-plot").replaceChildren();
  $("inspection-details").hidden = true;
  $("inspection-empty").hidden = false;
  setProgress(0, 0);
  $("rate-label").textContent = "Waiting to start";
  updateResultCount();
  syncModeLabel();
  if (focusWasInResults) $(state.running ? "toggle-search" : "start-search").focus();
}

function reset() {
  if (state.running) return;
  state.job = null;
  clearResults(null);
  showSearchStatus(
    "Ready. Searches use the selected target and conditions.",
    "Confirmed matches from the current search",
    "No seeds found yet",
    "Matching seeds will appear as the local search engine reports them."
  );
  syncSearchButtons();
}

function showPausedStatus(job) {
  showSearchStatus(
    `Search paused after ${job.scanned.toLocaleString()} of ${job.config.count.toLocaleString()} seeds. Continue uses the original settings.`,
    "Search paused",
    "No matches so far",
    "Select Continue to scan the rest of the original seed range."
  );
}

function startSearch(event) {
  event.preventDefault();
  let config;
  try {
    config = readConfig();
  } catch (error) {
    $("engine-notice").textContent = error.message;
    return;
  }

  const previousJob = state.job?.started ? state.job : state.job?.previousJob ?? null;
  if (state.running) {
    state.cancelController?.abort("cancel");
    state.stopping = false;
  }

  const id = crypto.randomUUID().replaceAll("-", "");
  state.job = {
    id, config, previousJob,
    started: false, scanned: 0, elapsedSeconds: 0,
  };
  runSearch();
}

async function runSearch() {
  const job = state.job;
  let limitReached = false;
  const runId = ++state.runId;
  const pauseController = new AbortController();
  const cancelController = new AbortController();
  const pauseSignal = pauseController.signal;
  const cancelSignal = cancelController.signal;
  state.pauseController = pauseController;
  state.cancelController = cancelController;
  state.running = true;
  state.stopping = false;
  syncSearchButtons();
  const isCurrent = () => state.runId === runId;

  try {
    if (!job.started) {
      $("engine-notice").textContent = "Starting search…";
      const startResult = await runner.start(job, { pauseSignal, cancelSignal });
      if (!isCurrent()) return;
      if (startResult?.aborted || pauseSignal.aborted || cancelSignal.aborted) {
        showPausedStatus(job);
        return;
      }
      job.started = true;
      job.previousJob = null;
      clearResults(job.config);
    }
    if (!state.stopping) {
      showSearchStatus(
        `Scanning ${job.config.count.toLocaleString()} seeds with ${runner.engineName}…`,
        "Search in progress",
        "No matches so far",
        "Matching seeds will appear as the local search engine reports them."
      );
    }
    const outcome = await runner.run(job, {
      pauseSignal,
      cancelSignal,
      onProgress(batch) {
        if (!isCurrent()) return;
        if (job.config.maxResults > 0) {
          const remaining = Math.max(0, job.config.maxResults - state.results.length);
          const toAppend = remaining < batch.results.length ? batch.results.slice(0, remaining) : batch.results;
          appendResults(toAppend);
        } else {
          appendResults(batch.results);
        }
        job.scanned = batch.scanned;
        job.elapsedSeconds += batch.elapsedSeconds;
        setProgress(job.scanned, batch.requested, job.elapsedSeconds ? job.scanned / job.elapsedSeconds : null);
        if (job.config.maxResults > 0 && state.results.length >= job.config.maxResults) {
          limitReached = true;
          cancelController.abort("limit");
        }
      },
    });
    if (!isCurrent()) return;
    if (limitReached) {
      state.job = null;
      showSearchStatus(
        `Search complete in ${job.elapsedSeconds.toFixed(2)}s. Reached limit of ${state.results.length.toLocaleString()} confirmed match${state.results.length === 1 ? "" : "es"} after scanning ${job.scanned.toLocaleString()} seeds.`,
        "Search complete",
        "No matches found",
        "The full seed range was scanned without a confirmed match."
      );
      return;
    }
    if (outcome.done) {
      const matches = state.results.length;
      state.job = null;
      showSearchStatus(
        `Search complete in ${job.elapsedSeconds.toFixed(2)}s. ${matches.toLocaleString()} confirmed match${matches === 1 ? "" : "es"} found.`,
        "Search complete",
        "No matches found",
        "The full seed range was scanned without a confirmed match."
      );
      return;
    }
    showPausedStatus(job);
  } catch (error) {
    if (!isCurrent()) return;
    if (limitReached) {
      state.job = null;
      showSearchStatus(
        `Search complete in ${job.elapsedSeconds.toFixed(2)}s. Reached limit of ${state.results.length.toLocaleString()} confirmed match${state.results.length === 1 ? "" : "es"} after scanning ${job.scanned.toLocaleString()} seeds.`,
        "Search complete",
        "No matches found",
        "The full seed range was scanned without a confirmed match."
      );
      return;
    }
    if (pauseSignal.aborted || cancelSignal.aborted) {
      showPausedStatus(job);
      return;
    }
    const rejected = error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
    const reason = error.unreachable ? runner.unreachableMessage : error.message;
    if (!job.started) {
      if (rejected) state.job = job.previousJob;
      const next = !rejected ? " Select Continue to retry."
        : state.job ? " Select Continue to resume the previous search." : "";
      $("engine-notice").textContent = reason + next;
      return;
    }
    if (rejected) {
      state.job = null;
      const message = error.status === 409 ? "The local engine can no longer resume this search." : reason;
      showSearchStatus(
        `${message} Start a new search to try again.`,
        "Search ended early",
        "No confirmed matches",
        "The search ended before the full seed range was scanned."
      );
    } else {
      showSearchStatus(
        `${reason} Select Continue to retry.`,
        "Search interrupted",
        "No matches so far",
        "Select Continue to retry the search from the last confirmed progress."
      );
    }
  } finally {
    if (isCurrent()) {
      state.running = false;
      state.stopping = false;
      state.pauseController = null;
      state.cancelController = null;
      syncSearchButtons();
    }
  }
}

function buildShareUrl(config) {
  const currentParams = new URLSearchParams(window.location.search);
  const url = new URL(window.location.href);
  url.search = "";
  for (const key of ["api", "runner"]) {
    for (const value of currentParams.getAll(key)) url.searchParams.append(key, value);
  }

  const params = url.searchParams;
  params.set("version", config.version);
  params.set("mode", config.mode);
  params.set("start_seed", config.startSeed);
  params.set("count", String(config.count));
  params.set("spawn_radius", String(config.spawnRadius));
  params.set("hut_radius", String(config.hutRadius));
  if (config.targetKind === "spawn") {
    params.set("target", "estimated_spawn");
  } else if (config.target) {
    params.set("target_x", String(config.target.x));
    params.set("target_z", String(config.target.z));
    if (config.target.dimension === "nether") params.set("target_dimension", "nether");
  }
  if (config.targetBiome) params.set("target_biome", config.targetBiome);
  if (config.centerBiome) params.set("center_biome", config.centerBiome);
  if (config.nearbyBiome) {
    params.set("nearby_biome", config.nearbyBiome);
    params.set("nearby_biome_radius", String(config.nearbyRadius));
  }
  if (config.minVillages) {
    params.set("min_villages", String(config.minVillages));
    params.set("village_radius", String(config.villageRadius));
  }
  if (config.structure) {
    params.set("structure", config.structure);
    params.set("min_structures", String(config.minStructures));
    params.set("structure_radius", String(config.structureRadius));
  }
  if (config.minBiomes) {
    params.set("min_biomes", String(config.minBiomes));
    params.set("biome_diversity_radius", String(config.biomeDiversityRadius));
  }
  if (config.maxResults) params.set("max_results", String(config.maxResults));
  return url.toString();
}

async function shareRecipe() {
  let config;
  try {
    config = readConfig();
  } catch (error) {
    $("engine-notice").textContent = error.message;
    return;
  }
  const url = buildShareUrl(config);
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText(url);
    $("engine-notice").textContent = "Recipe link copied to clipboard.";
  } catch {
    $("engine-notice").textContent = `Clipboard unavailable. Copy link: ${url}`;
  }
}

function hydrateFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const version = params.get("version");
  if (version === "1.21.1" || version === "1.21.4") $("version").value = version;
  const mode = params.get("mode");
  if (mode === "double" || mode === "quad") $("mode").value = mode;
  const structure = params.get("structure");
  if (["village", "igloo", "pillager_outpost"].includes(structure)) $("structure-type").value = structure;

  const startSeed = params.get("start_seed");
  if (startSeed) $("start-seed").value = startSeed;
  const count = params.get("count");
  if (count) {
    $("seed-count").value = count;
    state.seedCountEdited = true;
  }
  for (const [param, id] of [
    ["spawn_radius", "spawn-radius"],
    ["hut_radius", "hut-radius"],
    ["target_biome", "target-biome"],
    ["center_biome", "center-biome"],
    ["nearby_biome", "nearby-biome"],
    ["nearby_biome_radius", "nearby-biome-radius"],
    ["min_villages", "min-villages"],
    ["village_radius", "village-radius"],
    ["min_structures", "min-structures"],
    ["structure_radius", "structure-radius"],
    ["min_biomes", "min-biomes"],
    ["biome_diversity_radius", "biome-diversity-radius"],
    ["max_results", "max-results"],
  ]) {
    const value = params.get(param);
    if (value !== null) $(id).value = value;
  }

  if (params.get("target") === "estimated_spawn") {
    selectTarget("spawn");
  } else if (params.has("target_x") && params.has("target_z")) {
    selectTarget("custom");
    $("target-x").value = params.get("target_x");
    $("target-z").value = params.get("target_z");
    $("target-dimension").value = params.get("target_dimension") === "nether" ? "nether" : "overworld";
  }
  syncConditionCount();
  syncTargetLabel();
  syncModeLabel();
}

function toggleSearch() {
  if (!state.job || state.stopping) return;
  if (state.running) {
    state.stopping = true;
    syncSearchButtons();
    $("engine-notice").textContent = runner.stopNotice;
    state.pauseController?.abort("pause");
  } else {
    runSearch();
  }
}

$("engine-badge").lastChild.textContent = ` ${runner.badgeLabel}`;
$("mode").addEventListener("change", syncModeLabel);
for (const [kind, button] of Object.entries(targetButtons)) {
  button.addEventListener("click", () => selectTarget(kind));
}
$("target-spawn-hint").textContent = `${spawnEstimateNote} Estimated spawn searches take longer.`;
$("seed-count").addEventListener("input", () => { state.seedCountEdited = true; });
$("target-dimension").addEventListener("change", syncTargetLabel);
$("target-x").addEventListener("input", syncTargetLabel);
$("target-z").addEventListener("input", syncTargetLabel);
$("target-biome").addEventListener("input", syncConditionCount);
$("center-biome").addEventListener("input", syncConditionCount);
for (const id of ["min-villages", "village-radius"]) {
  $(id).addEventListener("input", syncConditionCount);
}
for (const id of ["structure-type", "min-structures", "structure-radius"]) {
  $(id).addEventListener("input", syncConditionCount);
  $(id).addEventListener("change", syncConditionCount);
}
for (const id of ["nearby-biome", "nearby-biome-radius"]) {
  $(id).addEventListener("input", () => {
    syncConditionCount();
    syncDefaultSeedCount();
  });
}
for (const id of ["min-biomes", "biome-diversity-radius"]) {
  $(id).addEventListener("input", () => {
    syncConditionCount();
    syncDefaultSeedCount();
  });
}
$("search-form").addEventListener("submit", startSearch);
$("toggle-search").addEventListener("click", toggleSearch);
$("reset-search").addEventListener("click", reset);
$("share-recipe").addEventListener("click", shareRecipe);
$("results-body").addEventListener("click", (event) => {
  const button = event.target.closest(".inspect-result");
  if (button) inspectResult(button);
});
$("copy-seed").addEventListener("click", copySelectedSeed);
$("export-results").addEventListener("click", () => {
  const csv = ["seed,afk_x,afk_z,huts", ...state.results.map((r) => `${r.seed},${r.afkX},${r.afkZ},"${r.huts.join(";")}"`)].join("\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = `${state.resultConfig.mode}-hut-results.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
});

hydrateFromUrl();
reset();
