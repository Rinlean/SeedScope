import { parseConditionsV1, supportsBiome } from "./wasm-abi.mjs";
import { biomeStrata, OVERWORLD_BIOMES, NETHER_BIOMES, STRUCTURE_META, structureKinds, disposeCoordinatePlot, renderCoordinatePlot } from "./coordinate-plot.mjs";
import { selectRunner } from "./search-runner.mjs";

const $ = (id) => document.getElementById(id);
const targetButtons = { spawn: $("target-spawn"), origin: $("target-origin"), custom: $("target-custom") };
const spawnEstimateNote = "The estimate uses the climate-selected chunk center. Actual spawn depends on terrain.";
const MIN_SEED = -(2n ** 63n);
const MAX_SEED = 2n ** 63n - 1n;
const FAVORITES_STORAGE_KEY = "seedscope.favorites.v2";
const SESSIONS_STORAGE_KEY = "seedscope.sessions.v2";
const WORKSPACE_KEY = "seedscope.workspace.v1";
const MAX_SAVED_SESSIONS = 8;
const SESSION_SAVE_INTERVAL_MS = 500;
const URL_RECIPE_PARAMS = [
  "conditions_v1", "threads", "result_v1",
  "version", "mode", "start_seed", "count", "spawn_radius", "hut_radius",
  "target", "target_x", "target_z", "target_dimension",
  "target_biome", "center_biome", "nearby_biome", "nearby_biome_radius",
  "min_villages", "village_radius", "structure", "min_structures", "structure_radius",
  "cluster_structure", "cluster_count", "cluster_radius", "cluster_search_radius",
  "min_biomes", "biome_diversity_radius", "max_results", "max_time",
];

const state = {
  lastRun: null, linkError: "", results: [], job: null, running: false, stopping: false, resultConfig: null,
  targetKind: "origin", seedCountEdited: false, selectedButton: null, inspected: null,
  runId: 0, pauseController: null, cancelController: null, activeRunTiming: null,
  favorites: [], filterResultsFavorites: false,
  sessions: { activeId: null, items: [] }, currentSessionId: null, lastSessionSaveAt: 0,
  lastStatus: {
    notice: "Ready. Searches use the selected target and conditions.",
    resultsStatus: "Confirmed matches from the current search",
    emptyTitle: "No seeds found yet",
    emptyDetail: "Matching seeds will appear as the local search engine reports them.",
  },
};
const runner = selectRunner(window.location);

// Keep unreadable data for a compatible build. Never fall back to a stale v1
// session when a newer record exists but cannot be decoded.
const protectedStores = new Set();
const storageKeys = { sessions: SESSIONS_STORAGE_KEY, favorites: FAVORITES_STORAGE_KEY, workspace: WORKSPACE_KEY };
const storageHealth = state.storageHealth = Object.fromEntries(Object.entries(storageKeys).map(([name, key]) =>
  [name, { key, status: "ok", detail: null, protected: false }]));

function markStorage(key, status, detail = null) {
  const slice = Object.values(storageHealth).find(item => item.key === key);
  Object.assign(slice, { status, detail, protected: protectedStores.has(key) });
  renderDiagnostics();
}

function renderDiagnostics() {
  const failed = Object.values(storageHealth).find(slice => slice.status === "unavailable");
  const availability = failed?.detail ?? "available";
  const affected = [];
  for (const [name, slice] of Object.entries(storageHealth)) {
    const badge = $(name + "-health");
    badge.textContent = slice.status;
    badge.toggleAttribute("data-error", slice.status !== "ok");
    if (slice.status !== "ok") affected.push(name + " (" + slice.status + ")");
  }
  const warning = $("storage-warning");
  const status = availability === "quota_exceeded" ? "Storage quota exceeded" : "Storage " + availability;
  $("storage-status").textContent = status;
  if (affected.length) {
    const link = document.createElement("a");
    link.href = "#about";
    link.textContent = "Storage & diagnostics";
    link.onclick = () => { $("storage-diagnostics").open = true; };
    warning.replaceChildren(status + ". Check " + affected.join(", ") + ". Changes may only last in this tab. ", link);
  } else warning.replaceChildren();
  const config = state.resultConfig;
  $("diagnostics-preview").value = JSON.stringify({
    runner: runner.kind, availability, storage: storageHealth,
    counts: { sessions: state.sessions.items.length, favorites: state.favorites.length, matches: state.results.length },
    recipe: config && { mode: config.mode, version: config.version, target: config.targetKind,
      count: config.count, conditions: config.conditions?.length ?? 0,
      maxResults: config.maxResults, maxTimeSeconds: config.maxTimeSeconds },
  }, null, 2);
}

function protectStorage(key, status = "malformed") {
  protectedStores.add(key);
  markStorage(key, status);
}

function storageFailure(key, error) {
  markStorage(key, "unavailable", error.name === "QuotaExceededError" ? "quota_exceeded" : "unavailable");
}

function readStorage(key, legacyKey) {
  let raw;
  try {
    raw = localStorage.getItem(key) ?? (legacyKey && localStorage.getItem(legacyKey));
  } catch (error) {
    protectedStores.add(key);
    storageFailure(key, error);
    return null;
  }
  if (raw == null) return null;
  try {
    const data = JSON.parse(raw);
    if (data == null) protectStorage(key);
    if (data?.schemaVersion != null || data?.version != null || data?.schema != null) {
      protectStorage(key, "unsupported");
      return null;
    }
    return data;
  } catch {
    protectStorage(key);
    return null;
  }
}

function writeStorage(key, value) {
  if (protectedStores.has(key)) {
    renderDiagnostics();
    return false;
  }
  try {
    localStorage.setItem(key, JSON.stringify(value));
    markStorage(key, "ok");
    return true;
  } catch (error) {
    storageFailure(key, error);
    return false;
  }
}

const legacyStorageKeys = { sessions: "seedscope.sessions.v1", favorites: "seedscope.favorites.v1" };
for (const [name, key] of Object.entries(storageKeys)) {
  $("reset-" + name).onclick = () => {
    try {
      localStorage.removeItem(key);
      if (legacyStorageKeys[name]) localStorage.removeItem(legacyStorageKeys[name]);
    } catch (error) {
      storageFailure(key, error);
      $("diagnostics-feedback").textContent = "Could not reset " + name + ".";
      return;
    }
    protectedStores.delete(key);
    if (name === "sessions") {
      state.sessions = { activeId: null, items: [] };
      state.currentSessionId = null;
      syncSearchButtons();
    } else if (name === "favorites") {
      state.favorites = [];
      renderFavorites();
      syncResultFavoriteButtons();
      syncInspectionFavoriteButton();
      applyResultFilters();
    } else {
      lastValidDraft = null;
      if (state.resultConfig) applyConfigToForm(state.resultConfig);
      else {
        $("search-form").reset();
        chooseGoal("villages");
      }
    }
    markStorage(key, "ok");
    $("diagnostics-feedback").textContent = "Reset " + name + ".";
  };
}
$("storage-diagnostics").ontoggle = renderDiagnostics;
$("copy-diagnostics").onclick = async () => {
  const preview = $("diagnostics-preview");
  try {
    await navigator.clipboard.writeText(preview.value);
    $("diagnostics-feedback").textContent = "Diagnostics copied.";
  } catch {
    preview.select();
    $("diagnostics-feedback").textContent = "Copy the selected diagnostics manually.";
  }
};
$("export-diagnostics").onclick = () => {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([$("diagnostics-preview").value], { type: "application/json" }));
  link.download = "seedscope-diagnostics.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};

function isSigned64Decimal(value) {
  if (typeof value !== "string" || !/^-?(?:0|[1-9][0-9]*)$/.test(value)) return false;
  try {
    const seed = BigInt(value);
    return seed >= MIN_SEED && seed <= MAX_SEED;
  } catch {
    return false;
  }
}

function sanitizeResult(raw, mode) {
  if (!raw || typeof raw !== "object" || !isSigned64Decimal(raw.seed)) return null;
  if (mode === "general") {
    if (!Number.isFinite(raw.targetX) || !Number.isFinite(raw.targetZ)) return null;
    if ("afkX" in raw || "afkZ" in raw || "huts" in raw) return null;
    return { seed: raw.seed, targetX: raw.targetX, targetZ: raw.targetZ };
  }
  if (!Number.isFinite(raw.afkX) || !Number.isFinite(raw.afkZ)) return null;
  if (!Array.isArray(raw.huts) || (raw.huts.length !== 2 && raw.huts.length !== 4)) return null;
  const huts = [];
  for (const pair of raw.huts) {
    if (!Array.isArray(pair) || pair.length !== 2 || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1])) {
      return null;
    }
    huts.push([pair[0], pair[1]]);
  }
  const clean = { seed: raw.seed, afkX: raw.afkX, afkZ: raw.afkZ, huts };
  if (raw.targetX !== undefined || raw.targetZ !== undefined) {
    if (!Number.isFinite(raw.targetX) || !Number.isFinite(raw.targetZ)) return null;
    clean.targetX = raw.targetX;
    clean.targetZ = raw.targetZ;
  }
  return clean;
}

const legacyParams = {
  target_biome: "targetBiome", nearby_biome: "nearbyBiome", nearby_biome_radius: "nearbyRadius",
  min_villages: "minVillages", village_radius: "villageRadius",
  structure: "structure", min_structures: "minStructures", structure_radius: "structureRadius",
  cluster_structure: "clusterStructure", cluster_count: "clusterCount", cluster_radius: "clusterRadius",
  cluster_search_radius: "clusterSearchRadius", min_biomes: "minBiomes", biome_diversity_radius: "biomeDiversityRadius",
};
const legacyKeys = Object.values(legacyParams);

function legacyRows(raw) {
  const rows = [];
  if (raw.targetBiome) rows.push({kind: "target", biomes: [raw.targetBiome]});
  if (raw.nearbyBiome || raw.nearbyRadius) rows.push({kind: "nearby", biomes: [raw.nearbyBiome], radius: raw.nearbyRadius});
  if (raw.minVillages || raw.villageRadius) {
    rows.push({kind: "count", structure: "village", minimum: raw.minVillages, radius: raw.villageRadius});
  }
  if (raw.structure || raw.minStructures || raw.structureRadius) {
    rows.push({kind: "count", structure: raw.structure, minimum: raw.minStructures, radius: raw.structureRadius});
  }
  if (raw.clusterStructure || raw.clusterCount || raw.clusterSearchRadius || raw.clusterRadius) {
    rows.push({kind: "cluster", structure: raw.clusterStructure, minimum: raw.clusterCount,
      radius: raw.clusterSearchRadius, cluster_radius: raw.clusterRadius});
  }
  if (raw.minBiomes || raw.biomeDiversityRadius) {
    rows.push({kind: "diversity", minimum: raw.minBiomes, radius: raw.biomeDiversityRadius});
  }
  return rows;
}

const terrainMetrics = {
  height: { label: "Surface height", key: "observedY" },
  elevation: { label: "Median elevation", key: "medianY" },
  flatness: { label: "Terrain spread", key: "spread" },
};

const farmNames = {swamp_hut: "Swamp Hut", monument: "Ocean Monument", pillager_outpost: "Pillager Outpost"};

function farmSummary(requirements) {
  return requirements.map(({structure, count}) => `${count} × ${farmNames[structure]}`).join(" + ");
}

let nextRowId = 0;
function addRow({kind, ...values}, focus = false) {
  const row = document.createElement("fieldset");
  row.dataset.kind = kind;
  row.id = "condition-" + (++nextRowId);
  row.innerHTML = `<legend></legend><div class="row-fields"></div>
    <p class="sample-warning"></p><p class="row-error" role="alert"></p>
    <button type="button" class="button small">Remove</button>`;
  const error = row.querySelector(".row-error");
  error.id = row.id + "-error";
  row.setAttribute("aria-describedby", error.id);
  function field(key, text, initial, options, min, max) {
    const label = document.createElement("label");
    label.className = "field " + key;
    label.textContent = text;
    const input = document.createElement(options ? "select" : "input");
    input.id = row.id + "-" + key;
    input.dataset.key = key;
    if (options) {
      for (const [value, name] of Object.entries(options)) input.add(new Option(name, value));
    } else if (min !== undefined) {
      Object.assign(input, {type: "number", min, max, step: 1});
    } else {
      input.placeholder = "plains, forest";
      input.spellcheck = false;
    }
    input.value = key === "biomes" ? (values.biomes ?? []).join(", ") : values[key] ?? initial;
    label.append(input);
    row.querySelector(".row-fields").append(label);
    return input;
  }
  const terrain = terrainMetrics[kind];
  if (terrain) row.classList.add("terrain");
  const overworldOnly = !!terrain || kind === "patch" || kind === "island" || kind === "slime_cluster" || kind === "afk_farm";
  const dimension = field("dimension", "Dimension", "overworld", {
    overworld: "Overworld",
    nether: kind === "afk_farm" ? "Nether (AFK farms are Overworld-only)" : kind === "slime_cluster"
      ? "Nether (slime chunks are Overworld-only)"
      : overworldOnly
        ? "Nether (requires Overworld terrain)"
        : "Nether",
    end: "End (unsupported)",
  });
  dimension.options[2].disabled = true;
  dimension.options[1].disabled = overworldOnly;
  dimension.disabled = overworldOnly;
  if (terrain) {
    if (kind !== "height") field("radius", "Radius (blocks)", 32, null, 4, 128);
    if (kind === "flatness") {
      field("max_spread", "Max spread (blocks)", 4, null, 0, 384);
    } else {
      field("min_y", "Minimum Y", 64, null, -64, 320);
      field("max_y", "Maximum Y", 68, null, -64, 320);
    }
  } else if (kind === "afk_farm") {
    const starters = {double: {monument: 2}, mixed: {swamp_hut: 1, pillager_outpost: 1}};
    const preset = field("farmPreset", "Starter", "", {
      "": "Custom counts", double: "2 × Ocean Monument", mixed: "1 × Swamp Hut + 1 × Pillager Outpost",
    });
    delete preset.dataset.key;
    const counts = Object.entries(farmNames).map(([structure, name]) => {
      const initial = values.requirements
        ? values.requirements.find(req => req.structure === structure)?.count ?? 0
        : starters.double[structure] ?? 0;
      const input = field(structure, name, initial, null, 0, 4);
      input.oninput = () => { preset.value = ""; };
      return input;
    });
    preset.value = Object.keys(starters).find(key =>
      counts.every(input => input.valueAsNumber === (starters[key][input.dataset.key] ?? 0))) ?? "";
    preset.oninput = () => {
      if (preset.value) for (const input of counts) input.value = starters[preset.value][input.dataset.key] ?? 0;
    };
    field("radius", "Search radius", 1024, null, 16, 4096);
    field("afk_radius", "AFK radius", 128, null, 24, 128);
  } else if (kind === "slime_cluster") {
    field("minimum", "Minimum chunks", 4, null, 1, 64);
    field("radius", "Search radius", 256, null, 16, 512);
    field("cluster_radius", "Cluster radius", 64, null, 16, 128);
  } else if (kind === "patch") {
    field("biomes", "Connected biomes, comma-separated");
    field("scope", "Patch must touch", "target", {target: "Target block", nearby: "Search circle"});
    field("radius", "Radius (blocks)", 32, null, 1, 127);
    field("minimum", "Minimum (chunks)", 1, null, 1, 258);
    const scope = row.querySelector('[data-key="scope"]');
    const radius = row.querySelector('[data-key="radius"]');
    function syncRadius() {
      radius.disabled = radius.parentElement.hidden = scope.value !== "nearby";
    }
    scope.oninput = syncRadius;
    syncRadius();
  } else if (kind === "island") {
    field("minimum", "Minimum (chunks)", 1, null, 1, 254);
    field("maximum", "Maximum (chunks)", 255, null, 1, 255);
  } else if (kind === "count" || kind === "cluster") {
    const cluster = kind === "cluster";
    field("structure", "Structure", "", {});
    field("biomes", "Center biomes (optional, comma-separated)");
    field("minimum", "Minimum", cluster ? 2 : 1, null, cluster ? 2 : 1, cluster ? 32 : 256);
    field("radius", "Search radius", 1024, null, 1, 4096);
    if (cluster) field("cluster_radius", "Cluster radius", 320, null, 1, 4096);
    if (!cluster) {
      const toggleLabel = document.createElement("label");
      toggleLabel.className = "surround-toggle";
      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.dataset.surroundKey = "enabled";
      toggle.checked = Boolean(values.surround);
      toggleLabel.append(toggle, " Filter surrounding biomes (Y=64)");
      row.querySelector(".row-fields").append(toggleLabel);

      const surroundFields = [];
      const addSurroundField = (key, label, value, min, max, placeholder = "") => {
        const wrap = document.createElement("label");
        const input = document.createElement("input");
        input.dataset.surroundKey = key;
        if (min !== null) {
          input.type = "number";
          input.step = "1";
          input.min = String(min);
          input.max = String(max);
          input.value = String(value);
        } else {
          input.type = "text";
          input.value = value;
          if (placeholder) input.placeholder = placeholder;
        }
        input.oninput = customDraft;
        wrap.append(label, input);
        row.querySelector(".row-fields").append(wrap);
        surroundFields.push(input);
        return input;
      };
      const s = values.surround;
      const sRadius = addSurroundField("radius", "Surround radius (1–128)", s?.radius ?? 128, 1, 128);
      const sPct = addSurroundField("minimum_percent", "Minimum coverage (1–100%)", s?.minimum_percent ?? 95, 1, 100);
      const sBiomes = addSurroundField(
        "biomes",
        "Surround biomes (Nether)",
        s?.biomes?.join(", ") ?? "soul_sand_valley, warped_forest",
        null,
        null,
        "soul_sand_valley, warped_forest",
      );
      const syncSurround = (resetIfUnsupported) => {
        const structure = row.querySelector('[data-key="structure"]');
        const supported = dimension.value === "nether" && structure?.value === "fortress";
        if (!supported && resetIfUnsupported) toggle.checked = false;
        toggle.disabled = toggleLabel.hidden = !supported;
        const active = supported && toggle.checked;
        if (active) {
          if (!sRadius.value) sRadius.value = "128";
          if (!sPct.value) sPct.value = "95";
          if (!sBiomes.value.trim()) sBiomes.value = "soul_sand_valley, warped_forest";
        } else {
          sRadius.value = "";
          sPct.value = "";
          sBiomes.value = "";
        }
        for (const inp of surroundFields) {
          inp.disabled = inp.parentElement.hidden = !active;
        }
      };
      toggle.onchange = () => {
        syncSurround(false);
        customDraft();
      };
      row.__syncSurround = syncSurround;
    }
  } else {
    if (kind === "diversity") field("minimum", "Min distinct biomes", 2, null, 2, 32);
    else {
      field("biomes", "Biome names, comma-separated");
      field("rule", "Match", "any", {any: "Any of", all: "All of", only: "Only", none: "None of"});
    }
    field("y", "Height (Y)", 64, null, -64, 319);
    if (kind !== "target") {
      field("radius", "Radius", 32, null, 1, 128);
      field("shape", "Shape", "circle", {circle: "Circle", square: "Square"});
      field("step", "Step", 1, {1: "1 · Exact", 4: "4 · Sampled", 16: "16 · Sampled"});
    }
  }
  function syncDimension(initial) {
    const nether = dimension.value === "nether";
    const structure = row.querySelector('[data-key="structure"]');
    if (structure) {
      structure.replaceChildren(...structureKinds(dimension.value).map(kind => {
        const meta = STRUCTURE_META[kind];
        return new Option(meta.fullLabel ?? meta.label, kind);
      }));
      if (initial && values.structure) structure.value = values.structure;
      structure.onchange = () => {
        row.__syncSurround?.(true);
        customDraft();
      };
    }
    row.__syncSurround?.(!initial);
    const biomes = row.querySelector('[data-key="biomes"]');
    if (biomes) {
      biomes.placeholder = nether ? "nether_wastes, crimson_forest" : "plains, forest";
      if (!initial) biomes.value = "";
    }
    const y = row.querySelector('[data-key="y"]');
    if (y) {
      Object.assign(y, { min: nether ? 0 : -64, max: nether ? 127 : 319 });
      if (!initial && !y.validity.valid) y.value = 64;
    }
  }
  syncDimension(true);
  dimension.oninput = () => syncDimension(false);
  row.querySelector("button").onclick = () => {
    const next = row.nextElementSibling ?? row.previousElementSibling;
    row.remove();
    customDraft();
    (next?.querySelector("button") ?? $("add-row")).focus();
  };
  $("condition-rows").append(row);
  if (focus) row.querySelector('[data-key]:enabled:not([data-key="dimension"])').focus();
}

function setRows(rows) {
  state.linkError = "";
  $("recipe-error").textContent = "";
  $("condition-rows").replaceChildren();
  for (const row of rows) addRow(row);
  $("preset").value = "custom";
}

function readRows() {
  const fields = [...$("condition-rows").children];
  const rows = fields.map(fieldset => {
    fieldset.querySelector(".row-error").textContent = "";
    const row = {kind: fieldset.dataset.kind};
    for (const input of fieldset.querySelectorAll("[data-key]")) {
      if (input.disabled) continue;
      const key = input.dataset.key;
      if (key === "dimension" && input.value === "overworld") continue;
      if (key === "biomes" && !input.value.trim() && ["count", "cluster"].includes(row.kind)) continue;
      if (key === "biomes") row.biomes = input.value.split(",").map(name => name.trim());
      else if (input.type === "number" || key === "step") row[key] = input.value === "" ? null : Number(input.value);
      else row[key] = input.value;
    }
    if (row.kind === "afk_farm") {
      row.requirements = [];
      for (const structure of Object.keys(farmNames)) {
        const count = row[structure];
        if (count !== 0) row.requirements.push({structure, count});
        delete row[structure];
      }
    }
    const surroundToggle = fieldset.querySelector('[data-surround-key="enabled"]');
    if (row.kind === "count" && surroundToggle && !surroundToggle.disabled && surroundToggle.checked) {
      const sRadius = fieldset.querySelector('[data-surround-key="radius"]');
      const sPct = fieldset.querySelector('[data-surround-key="minimum_percent"]');
      const sBiomes = fieldset.querySelector('[data-surround-key="biomes"]');
      row.surround = {
        radius: sRadius.value === "" ? null : Number(sRadius.value),
        minimum_percent: sPct.value === "" ? null : Number(sPct.value),
        biomes: sBiomes.value.split(",").map(name => name.trim()).filter(Boolean),
      };
    }
    return row;
  });
  if (!state.linkError) $("recipe-error").textContent = "";
  try {
    return parseConditionsV1(JSON.stringify(rows), $("version").value);
  } catch (error) {
    const index = Number(error.message.match(/^Row (\d+)/)?.[1]) - 1;
    (fields[index]?.querySelector(".row-error") ?? $("recipe-error")).textContent = error.message;
    throw error;
  }
}

function customDraft() {
  $("preset").value = "custom";
  syncDefaultSeedCount();
  syncConditionCount();
}

function sanitizeConfig(raw) {
  if (!raw || typeof raw !== "object") return null;
  const general = raw.mode === "general";
  if (!general && raw.mode !== "double" && raw.mode !== "quad") return null;
  if (!["1.21.1", "1.21.4", "1.21.5", "26.2", "26.3", "26.4"].includes(raw.version)) return null;
  if (!isSigned64Decimal(raw.startSeed)) return null;
  if (!Number.isSafeInteger(raw.count) || raw.count < 1) return null;
  if (BigInt(raw.startSeed) + BigInt(raw.count) - 1n > MAX_SEED) return null;
  if (general) {
    if ("spawnRadius" in raw || "hutRadius" in raw || "centerBiome" in raw) return null;
  } else {
    if (!Number.isFinite(raw.spawnRadius) || raw.spawnRadius <= 0) return null;
    if (!Number.isFinite(raw.hutRadius) || raw.hutRadius <= 0) return null;
  }
  const threads = Number.isSafeInteger(raw.threads) && raw.threads >= 1 ? raw.threads : 8;
  const maxResults = Number.isSafeInteger(raw.maxResults) && raw.maxResults >= 0 && raw.maxResults <= 10000
    ? raw.maxResults : 0;
  const maxTimeSeconds = Number.isSafeInteger(raw.maxTimeSeconds) && raw.maxTimeSeconds >= 0 && raw.maxTimeSeconds <= 3600
    ? raw.maxTimeSeconds : 0;
  if (!["origin", "spawn", "custom"].includes(raw.targetKind)) return null;
  let target = null;
  if (raw.targetKind === "custom") {
    if (!raw.target || typeof raw.target !== "object") return null;
    if (!Number.isFinite(raw.target.x) || !Number.isFinite(raw.target.z)) return null;
    const dimension = raw.target.dimension === "nether" ? "nether" : "overworld";
    target = { x: raw.target.x, z: raw.target.z, dimension };
  }
  const centerBiome = raw.centerBiome ?? "";
  if (typeof centerBiome !== "string" || (centerBiome && !supportsBiome(centerBiome, raw.version))) return null;
  let conditions;
  try {
    if (Object.keys(raw).some(key => /^conditions/i.test(key) && key !== "conditions")) return null;
    if ("conditions" in raw && legacyKeys.some(key => key in raw)) return null;
    conditions = parseConditionsV1(JSON.stringify("conditions" in raw ? raw.conditions : legacyRows(raw)), raw.version);
    if (general && !conditions.length) return null;
  } catch {
    return null;
  }
  return {
    mode: raw.mode,
    version: raw.version,
    startSeed: raw.startSeed,
    count: raw.count,
    maxResults,
    maxTimeSeconds,
    ...(!general && { spawnRadius: raw.spawnRadius, hutRadius: raw.hutRadius, centerBiome }),
    threads,
    targetKind: raw.targetKind,
    target,
    conditions,
  };
}

function readConfig() {
  const mode = $("mode").value;
  const general = mode === "general";
  if (general && $("mode").dataset.invalidRecipe) {
    throw new Error("General links cannot include hut radii or a center biome. Change search mode to reset.");
  }
  const rawStartSeed = $("start-seed").value.trim();
  const rawCount = $("seed-count").value.trim();
  const rawSpawnRadius = $("spawn-radius").value.trim();
  const rawHutRadius = $("hut-radius").value.trim();
  const maxResultsInput = $("max-results");
  const maxResultsText = maxResultsInput.value.trim();
  const maxResults = Number(maxResultsText);
  const maxTimeInput = $("max-time");
  const maxTimeText = maxTimeInput.value.trim();
  const maxTimeSeconds = Number(maxTimeText);
  if (!rawStartSeed || !rawCount || (!general && (!rawSpawnRadius || !rawHutRadius))) {
    throw new Error(general ? "Start seed and seed count are required." : "Start seed, seed count, target radius, and hut radius are required.");
  }
  if (maxResultsInput.validity.badInput ||
      (maxResultsText && (!/^[0-9]+$/.test(maxResultsText) || maxResults < 1 || maxResults > 10000))) {
    throw new Error("Enter a max matches limit from 1 to 10000.");
  }
  if (maxTimeInput.validity.badInput ||
      (maxTimeText && (!/^[0-9]+$/.test(maxTimeText) || maxTimeSeconds < 1 || maxTimeSeconds > 3600))) {
    throw new Error("Enter a max time limit from 1 to 3600 seconds.");
  }

  if (!general && mode !== "double" && mode !== "quad") {
    throw new Error("Select a valid search mode.");
  }

  const count = Number(rawCount);
  if (!/^[+-]?[0-9]+$/.test(rawStartSeed)) {
    throw new Error("Enter a signed 64-bit start seed in decimal.");
  }
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new Error("Enter a valid seed count greater than zero.");
  }
  const startSeed = BigInt(rawStartSeed);
  if (startSeed < MIN_SEED || startSeed > MAX_SEED) {
    throw new Error("Start seed is outside the signed 64-bit range.");
  }
  if (startSeed + BigInt(count) - 1n > MAX_SEED) {
    throw new Error("The last seed is outside the signed 64-bit range.");
  }

  const spawnRadius = Number(rawSpawnRadius);
  const hutRadius = Number(rawHutRadius);
  if (!general && (!Number.isFinite(spawnRadius) || spawnRadius <= 0 || !Number.isFinite(hutRadius) || hutRadius <= 0)) {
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

  if (state.linkError) throw new Error(state.linkError);
  const centerBiome = general ? "" : $("center-biome").value.trim();
  if (centerBiome && !supportsBiome(centerBiome, $("version").value)) {
    throw new Error("Choose a supported AFK biome for this Java version.");
  }
  const conditions = readRows();
  if (general && !conditions.length) {
    throw new Error("General searches need at least one biome, structure or terrain condition.");
  }
  return {
    mode,
    version: $("version").value,
    startSeed: startSeed.toString(),
    count,
    maxResults: maxResultsText ? maxResults : 0,
    maxTimeSeconds: maxTimeText ? maxTimeSeconds : 0,
    ...(!general && { spawnRadius, hutRadius, centerBiome }),
    threads,
    targetKind: state.targetKind,
    target,
    conditions,
  };
}

function revealAdvancedSettings() {
  $("advanced-settings").open = Boolean($("max-time").value || $("max-results").value ||
    $("start-seed").value !== "0" || $("seed-count").value !== "10000");
}

function applyConfigToForm(config) {
  $("version").value = config.version;
  delete $("mode").dataset.invalidRecipe;
  $("mode").value = config.mode;
  const threadsSelect = $("threads");
  if ([...threadsSelect.options].some((o) => o.value === String(config.threads))) {
    threadsSelect.value = String(config.threads);
  }
  $("start-seed").value = config.startSeed;
  $("seed-count").value = String(config.count);
  state.seedCountEdited = true;
  $("spawn-radius").value = config.spawnRadius ?? $("spawn-radius").defaultValue;
  $("hut-radius").value = config.hutRadius ?? $("hut-radius").defaultValue;
  $("center-biome").value = config.centerBiome || "";
  setRows(config.conditions);
  $("max-results").value = config.maxResults ? String(config.maxResults) : "";
  $("max-time").value = config.maxTimeSeconds ? String(config.maxTimeSeconds) : "";
  revealAdvancedSettings();
  selectTarget(config.targetKind);
  if (config.targetKind === "custom" && config.target) {
    $("target-x").value = String(config.target.x);
    $("target-z").value = String(config.target.z);
    $("target-dimension").value = config.target.dimension === "nether" ? "nether" : "overworld";
  } else {
    $("target-x").value = "0";
    $("target-z").value = "0";
    $("target-dimension").value = "overworld";
  }
  syncConditionCount();
  syncTargetLabel();
  syncModeLabel();
}

function dimensionLabel(row) {
  return row.dimension === "nether" ? "Nether" : "Overworld";
}

function structureLabel(kind, count = 1) {
  const name = kind === "ruined_portal_n" ? "ruined portal" : kind.replaceAll("_", " ");
  if (kind === "trial_chambers") return count === 1 ? "trial chamber" : name;
  if (count === 1) return name;
  if (kind === "ancient_city") return "ancient cities";
  return name + (kind === "fortress" ? "es" : "s");
}

function describeRow(row) {
  const dim = dimensionLabel(row);
  if (row.kind === "height") return `Point height Y=${row.min_y}–${row.max_y} at target`;
  if (row.kind === "elevation") return `Median elevation Y=${row.min_y}–${row.max_y} within ${row.radius} blocks`;
  if (row.kind === "flatness") return `Terrain spread ≤${row.max_spread} blocks within ${row.radius} blocks`;
  if (row.kind === "afk_farm") {
    return `${farmSummary(row.requirements)} · AFK ≤${row.afk_radius} within ${row.radius} Overworld blocks`;
  }
  if (row.kind === "slime_cluster") {
    const unit = row.minimum === 1 ? "slime chunk" : "slime chunks";
    return `Cluster of ${row.minimum} ${unit} within ${row.cluster_radius} blocks inside ${row.radius} Overworld blocks`;
  }
  if (row.kind === "patch") {
    const scope = row.scope === "target" ? "at target" : `within ${row.radius} blocks`;
    return `Patch of ${row.biomes.join(", ")} ${scope}, at least ${row.minimum} chunk equivalents at Y=64`;
  }
  if (row.kind === "island") return `Estimated island at target, ${row.minimum}–${row.maximum} chunk equivalents at Y=64`;
  if (row.kind === "target") return `${dim} Target biome ${row.rule} ${row.biomes.join(", ")} at Y=${row.y}`;
  if (row.structure) {
    const name = structureLabel(row.structure, row.minimum);
    const restriction = row.biomes?.length ? " in " + row.biomes.join(", ") : "";
    const surround = row.kind === "count" && row.surround
      ? ` surrounded by ≥${row.surround.minimum_percent}% ${row.surround.biomes.join(" + ")} within ${row.surround.radius} blocks at Y=64`
      : "";
    return row.kind === "cluster"
      ? `Cluster of ${row.minimum} ${name} within ${row.cluster_radius} blocks inside ${row.radius} ${dim} blocks${restriction}`
      : `At least ${row.minimum} ${name} within ${row.radius} ${dim} blocks${restriction}${surround}`;
  }
  const rule = row.kind === "diversity" ? `At least ${row.minimum} distinct biomes` : `${row.rule} ${row.biomes.join(", ")}`;
  return `${rule} within ${row.radius} ${dim} blocks at Y=${row.y} (${row.shape}, step ${row.step}${row.step > 1 ? ", sampled" : ""})`;
}

function recipeSentence(config) {
  const target = config.targetKind === "spawn" ? "estimated spawn" :
    config.targetKind === "origin" ? "the origin" :
    `${config.target.dimension} (${config.target.x}, ${config.target.z})`;
  const [first] = config.conditions;
  const huts = config.mode !== "general";
  const extra = config.conditions.length - (huts ? 0 : 1);
  let sentence;
  if (huts) {
    const count = config.mode === "double" ? "Two" : "Four";
    sentence = `${count} witch huts within ${config.hutRadius} blocks of an AFK point up to ${config.spawnRadius} blocks from ${target}`;
    if (config.centerBiome) sentence += " with AFK biome " + config.centerBiome.replaceAll("_", " ") + " at Y=64";
  } else if (!first) {
    return "Add a condition around " + target + ".";
  } else if (first.kind === "count" && !first.biomes?.length && !first.surround && first.dimension !== "nether") {
    sentence = `At least ${first.minimum} ${structureLabel(first.structure, first.minimum)} within ${first.radius.toLocaleString("en-US")} blocks of ${target}`;
  } else {
    sentence = describeRow(first) + " · Target " + target;
  }
  return sentence + (extra ? " + " + extra + " more" : ".");
}

function formatRecipeSummary(config) {
  const {mode, version, spawnRadius, hutRadius, centerBiome, maxResults, maxTimeSeconds} = config;
  const cluster = mode === "double" ? "Double witch huts" : "Quad witch huts";
  const centerBiomeLabel = centerBiome ? `Center biome ${centerBiome} at Y=64` : "Any center biome";
  const targetLabel = config.targetKind === "custom"
    ? `${config.target.dimension} input (${config.target.x}, ${config.target.z})`
    : config.targetKind === "spawn" ? "Estimated spawn" : "Origin";
  const scope = config.conditions.some(row => row.dimension === "nether") ? "Overworld + Nether" : "Overworld";
  const parts = [
    `Java Edition ${version} (${scope})`,
    ...(mode === "general"
      ? [`General around ${targetLabel}`]
      : [`${cluster} around ${targetLabel}`, `Target radius ${spawnRadius} blocks`, `Hut radius ${hutRadius} blocks`, centerBiomeLabel]),
    ...config.conditions.map(describeRow),
  ];
  if (maxResults) parts.push(`Limit ${maxResults} match${maxResults === 1 ? "" : "es"}`);
  if (maxTimeSeconds) parts.push(`Time limit ${maxTimeSeconds}s`);
  return parts.join(" — ");
}

function surroundIdentity(config) {
  const parts = [];
  for (const [index, row] of (config?.conditions ?? []).entries()) {
    if (row?.kind === "count" && row.surround) {
      const biomes = [...row.surround.biomes].sort().join(",");
      parts.push(`${index}:${row.radius}:${row.minimum}:${row.surround.radius}:${row.surround.minimum_percent}:${biomes}`);
    }
  }
  return parts.join(";");
}

function favoriteKey(result, config) {
  const tx = result.targetX ?? config.target?.x ?? 0;
  const tz = result.targetZ ?? config.target?.z ?? 0;
  const dim = config.targetKind === "custom" ? (config.target?.dimension ?? "overworld") : config.targetKind;
  const base = config.mode === "general"
    ? `${result.seed}|${config.version}|general|${dim}|${tx}|${tz}`
    : `${result.seed}|${config.version}|${config.mode}|${dim}|${tx}|${tz}|${result.afkX}|${result.afkZ}`;
  const surroundSig = surroundIdentity(config);
  return surroundSig ? `${base}|surround:${surroundSig}` : base;
}

function loadFavorites() {
  const raw = readStorage(FAVORITES_STORAGE_KEY, "seedscope.favorites.v1");
  if (!Array.isArray(raw)) {
    if (raw !== null) protectStorage(FAVORITES_STORAGE_KEY);
    return [];
  }
  const seen = new Set();
  const list = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      protectStorage(FAVORITES_STORAGE_KEY);
      continue;
    }
    const result = sanitizeResult(item, item.recipe?.mode);
    const recipe = sanitizeConfig(item.recipe);
    if (!result || !recipe) {
      protectStorage(FAVORITES_STORAGE_KEY);
      continue;
    }
    const key = favoriteKey(result, recipe);
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({
      key,
      ...result,
      recipe,
      recipeLabel: formatRecipeSummary(recipe),
      savedAt: typeof item.savedAt === "string" ? item.savedAt : new Date().toISOString(),
    });
  }
  return list;
}

function saveFavorites() {
  return writeStorage(FAVORITES_STORAGE_KEY, state.favorites);
}

function isFavorited(result, config) {
  if (!result || !config) return false;
  const key = favoriteKey(result, config);
  return state.favorites.some((fav) => fav.key === key);
}

function syncInspectionFavoriteButton() {
  const button = $("favorite-selected");
  if (!state.inspected) {
    button.setAttribute("aria-pressed", "false");
    button.textContent = "☆ Favorite";
    return;
  }
  const starred = isFavorited(state.inspected.result, state.inspected.config);
  button.setAttribute("aria-pressed", String(starred));
  button.textContent = starred ? "★ Favorited" : "☆ Favorite";
}

function syncResultFavoriteButtons() {
  if (!state.resultConfig) return;
  for (const row of $("results-body").rows) {
    const button = row.querySelector(".favorite-result");
    if (!button) continue;
    const result = state.results[Number(button.dataset.resultIndex)];
    const starred = isFavorited(result, state.resultConfig);
    button.setAttribute("aria-pressed", String(starred));
    button.textContent = starred ? "★" : "☆";
    button.setAttribute("aria-label", `${starred ? "Remove favorite" : "Favorite"} seed ${result.seed}`);
  }
  applyResultFilters();
}

function filteredFavorites() {
  const query = $("favorites-filter").value.trim().toLowerCase();
  if (!query) return state.favorites;
  return state.favorites.filter((fav) =>
    fav.seed.toLowerCase().includes(query) ||
    fav.recipeLabel.toLowerCase().includes(query) ||
    fav.recipe.version.toLowerCase().includes(query) ||
    fav.recipe.mode.toLowerCase().includes(query)
  );
}

function renderFavorites() {
  const total = state.favorites.length;
  const items = filteredFavorites();
  $("favorites-count").textContent = total.toLocaleString();
  $("clear-favorites").disabled = total === 0;
  $("copy-favorites").disabled = items.length === 0;
  $("export-favorites").disabled = items.length === 0;

  const body = $("favorites-body");
  const rows = document.createDocumentFragment();
  const inspectedKey = state.inspected ? favoriteKey(state.inspected.result, state.inspected.config) : null;
  const inspectedFromFavorites = state.selectedButton?.classList.contains("inspect-favorite") ?? false;
  let newSelectedButton = null;

  for (const [index, fav] of items.entries()) {
    const row = document.createElement("tr");
    for (const value of resultCells(fav, fav.recipe)) {
      row.insertCell().textContent = value;
    }
    const recipeCell = row.insertCell();
    recipeCell.className = "favorite-recipe-cell";
    recipeCell.textContent = fav.recipeLabel;

    const actions = document.createElement("div");
    actions.className = "row-actions";
    const inspect = document.createElement("button");
    inspect.type = "button";
    inspect.id = "inspect-favorite-" + index;
    inspect.dataset.favoriteKey = fav.key;
    inspect.className = "button small inspect-favorite";
    inspect.textContent = "Inspect";
    inspect.setAttribute("aria-label", "Inspect favorite seed " + fav.seed);
    inspect.setAttribute("aria-controls", "result-inspection");
    const isSelected = inspectedFromFavorites && inspectedKey === fav.key;
    inspect.setAttribute("aria-pressed", String(isSelected));
    if (isSelected) newSelectedButton = inspect;

    const remove = document.createElement("button");
    remove.type = "button";
    remove.dataset.favoriteKey = fav.key;
    remove.className = "button small remove-favorite";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", "Remove favorite seed " + fav.seed);

    actions.append(inspect, remove);
    row.insertCell().append(actions);
    rows.append(row);
  }
  body.replaceChildren(rows);
  if (inspectedFromFavorites) state.selectedButton = newSelectedButton;

  $("favorites-table-wrap").hidden = items.length === 0;
  $("favorites-empty").hidden = items.length !== 0;
  if (total === 0) {
    $("favorites-empty-title").textContent = "No favorite seeds yet";
    $("favorites-empty-detail").textContent = "Star a confirmed match in the results table or inspection panel to keep it across reloads.";
  } else if (items.length === 0) {
    $("favorites-empty-title").textContent = "No matching favorites";
    $("favorites-empty-detail").textContent = "Adjust or clear the filter to view your saved favorite seeds.";
  }
}

function toggleFavorite(result, config) {
  if (!result || !config) return false;
  const key = favoriteKey(result, config);
  const existingIndex = state.favorites.findIndex((fav) => fav.key === key);
  let starred;
  if (existingIndex !== -1) {
    state.favorites.splice(existingIndex, 1);
    starred = false;
  } else {
    state.favorites.push({
      key,
      ...sanitizeResult(result, config.mode),
      recipe: structuredClone(config),
      recipeLabel: formatRecipeSummary(config),
      savedAt: new Date().toISOString(),
    });
    starred = true;
  }
  const persisted = saveFavorites();
  renderFavorites();
  syncResultFavoriteButtons();
  syncInspectionFavoriteButton();
  $("favorites-status").textContent = !persisted
    ? "Updated favorites for this tab, but browser storage rejected the write (changes will not survive reload)."
    : starred
      ? `Saved seed ${result.seed} to favorites.`
      : `Removed seed ${result.seed} from favorites.`;
  return starred;
}

function removeFavoriteByKey(key) {
  const index = state.favorites.findIndex((fav) => fav.key === key);
  if (index === -1) return;
  const [removed] = state.favorites.splice(index, 1);
  const persisted = saveFavorites();
  renderFavorites();
  syncResultFavoriteButtons();
  syncInspectionFavoriteButton();
  $("favorites-status").textContent = persisted
    ? `Removed seed ${removed.seed} from favorites.`
    : "Updated favorites for this tab, but browser storage rejected the write (changes will not survive reload).";
}

function clearFavorites() {
  if (state.favorites.length === 0) return;
  state.favorites = [];
  const persisted = saveFavorites();
  renderFavorites();
  syncResultFavoriteButtons();
  syncInspectionFavoriteButton();
  $("favorites-status").textContent = persisted
    ? "Cleared all saved favorites."
    : "Cleared favorites for this tab, but browser storage rejected the write (changes will not survive reload).";
}

async function copyFavoriteSeeds() {
  const items = filteredFavorites();
  if (items.length === 0) return;
  const text = items.map((fav) => fav.seed).join("\n");
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText(text);
    $("favorites-status").textContent = `Copied ${items.length.toLocaleString()} favorite seed${items.length === 1 ? "" : "s"}.`;
  } catch {
    $("favorites-status").textContent = "Clipboard unavailable. Export CSV or copy seeds individually.";
  }
}

function exportFavoritesCsv() {
  const items = filteredFavorites();
  if (items.length === 0) return;
  const hasGeneral = items.some((fav) => fav.recipe.mode === "general");
  const hasHuts = items.some((fav) => fav.recipe.mode !== "general");
  const header = ["seed", "version", "mode"];
  if (hasGeneral) header.push("target_x", "target_z");
  if (hasHuts) header.push("afk_x", "afk_z", "huts");
  const csv = [
    header.join(",") + ",recipe",
    ...items.map((fav) => {
      const row = [fav.seed, fav.recipe.version, fav.recipe.mode];
      if (hasGeneral) row.push(fav.targetX ?? "", fav.targetZ ?? "");
      if (hasHuts) row.push(fav.afkX ?? "", fav.afkZ ?? "", fav.huts ? `"${fav.huts.join(";")}"` : "");
      row.push(`"${fav.recipeLabel.replaceAll('"', '""')}"`);
      return row.join(",");
    }),
  ].join("\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = "seedscope-favorites.csv";
  link.click();
  URL.revokeObjectURL(link.href);
  $("favorites-status").textContent = `Exported ${items.length.toLocaleString()} favorite seed${items.length === 1 ? "" : "s"} to CSV.`;
}

function exactScannedAfterResult(result, config) {
  if (!result || !config) return 0;
  const offset = BigInt(result.seed) - BigInt(config.startSeed) + 1n;
  if (offset <= 0n) return 0;
  return Number(offset > BigInt(config.count) ? BigInt(config.count) : offset);
}

function sanitizeSession(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.id !== "string" || !/^[0-9a-f]{32}$/.test(raw.id)) return null;
  const config = sanitizeConfig(raw.config);
  if (!config) return null;
  if (!Number.isSafeInteger(raw.scanned) || raw.scanned < 0 || raw.scanned > config.count) return null;
  const elapsedSeconds = Number.isFinite(raw.elapsedSeconds) && raw.elapsedSeconds >= 0 ? raw.elapsedSeconds : 0;
  const status = ["running", "paused", "complete"].includes(raw.status) ? raw.status : "paused";
  const completionReason = ["range", "max_results", "max_time"].includes(raw.completionReason)
    ? raw.completionReason : null;
  const runnerKind = raw.runnerKind === "http" ? "http" : "wasm";
  const results = [];
  if (!Array.isArray(raw.results)) protectStorage(SESSIONS_STORAGE_KEY);
  else {
    for (const item of raw.results) {
      const clean = sanitizeResult(item, config.mode);
      if (clean) results.push(clean);
      else protectStorage(SESSIONS_STORAGE_KEY);
    }
  }
  return {
    id: raw.id,
    runnerKind,
    targetMaxResults: Number.isSafeInteger(raw.targetMaxResults) && raw.targetMaxResults > results.length &&
      raw.targetMaxResults <= results.length + config.maxResults ? raw.targetMaxResults : null,
    budgetStart: Number.isFinite(raw.budgetStart) && raw.budgetStart >= 0 && raw.budgetStart <= elapsedSeconds
      ? raw.budgetStart : null,
    status,
    completionReason,
    exactCursor: raw.exactCursor === true,
    config,
    scanned: raw.scanned,
    elapsedSeconds,
    results,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
  };
}

function loadSessions() {
  const raw = readStorage(SESSIONS_STORAGE_KEY, "seedscope.sessions.v1");
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.items)) {
    if (raw !== null) protectStorage(SESSIONS_STORAGE_KEY);
    return { activeId: null, items: [] };
  }
  const seen = new Set();
  const items = [];
  for (const entry of raw.items) {
    const clean = sanitizeSession(entry);
    if (!clean) {
      protectStorage(SESSIONS_STORAGE_KEY);
      continue;
    }
    if (seen.has(clean.id)) continue;
    seen.add(clean.id);
    items.push(clean);
    if (items.length >= MAX_SAVED_SESSIONS) break;
  }
  const activeId = typeof raw.activeId === "string" && items.some((item) => item.id === raw.activeId)
    ? raw.activeId : null;
  return { activeId, items };
}

function saveSessionsStore() {
  if (protectedStores.has(SESSIONS_STORAGE_KEY)) return renderDiagnostics();
  if (writeStorage(SESSIONS_STORAGE_KEY, state.sessions)) return;
  if (storageHealth.sessions.detail !== "quota_exceeded") return;
  // Quota fallback: drop oldest non-active sessions first, then cap stored results if needed.
  const trimmed = { activeId: state.sessions.activeId, items: [...state.sessions.items] };
  while (trimmed.items.length > 1) {
    const dropIndex = trimmed.items.findLastIndex((item) => item.id !== trimmed.activeId);
    trimmed.items.splice(dropIndex === -1 ? trimmed.items.length - 1 : dropIndex, 1);
    if (writeStorage(SESSIONS_STORAGE_KEY, trimmed)) {
      state.sessions = trimmed;
      return;
    }
  }
  if (trimmed.items.length === 1) {
    const base = trimmed.items[0];
    const kept = base.results.slice(0, 250);
    const compact = {
      ...base,
      results: kept,
      scanned: kept.length ? exactScannedAfterResult(kept.at(-1), base.config) : 0,
      exactCursor: true,
    };
    if (writeStorage(SESSIONS_STORAGE_KEY, { activeId: trimmed.activeId, items: [compact] })) {
      state.sessions = { activeId: trimmed.activeId, items: [compact] };
      storageFailure(SESSIONS_STORAGE_KEY, { name: "QuotaExceededError" });
      return;
    }
    const cursorOnly = { ...base, results: [], scanned: 0, exactCursor: true };
    if (writeStorage(SESSIONS_STORAGE_KEY, { activeId: trimmed.activeId, items: [cursorOnly] })) {
      storageFailure(SESSIONS_STORAGE_KEY, { name: "QuotaExceededError" });
    }
  }
}

function persistCurrentSession({ status, completionReason = null, force = false, scannedOverride = null, elapsedOverride = null }) {
  if (!state.currentSessionId || !state.resultConfig) return;
  const now = performance.now();
  if (!force && now - state.lastSessionSaveAt < SESSION_SAVE_INTERVAL_MS) return;
  state.lastSessionSaveAt = now;

  const scanned = scannedOverride ?? state.job?.scanned ?? 0;
  const elapsedSeconds = elapsedOverride ?? state.job?.elapsedSeconds ?? 0;
  const entry = {
    id: state.currentSessionId,
    runnerKind: runner.kind,
    targetMaxResults: state.job?.targetMaxResults,
    budgetStart: state.job?.budgetStart,
    status,
    completionReason,
    exactCursor: true,
    config: structuredClone(state.resultConfig),
    scanned,
    elapsedSeconds,
    results: state.results.map((r) => sanitizeResult(r, state.resultConfig.mode)).filter(Boolean),
    updatedAt: new Date().toISOString(),
  };
  const rest = state.sessions.items.filter((item) => item.id !== entry.id);
  state.sessions.items = [entry, ...rest].slice(0, MAX_SAVED_SESSIONS);
  state.sessions.activeId = entry.id;
  saveSessionsStore();
  renderSavedSessions();
}

function formatSessionTarget(config) {
  if (config.targetKind === "spawn") return "Estimated spawn";
  if (config.targetKind === "custom" && config.target) {
    const dim = config.target.dimension === "nether" ? "Nether" : "Overworld";
    return `${dim} (${config.target.x}, ${config.target.z})`;
  }
  return "Origin";
}

function formatCompactCondition(row) {
  if (row.kind === "count") {
    const name = structureLabel(row.structure, row.minimum);
    const surround = row.surround ? ` (${row.surround.minimum_percent}% ${row.surround.radius}b)` : "";
    return `${row.minimum}+ ${name} ≤${row.radius.toLocaleString("en-US")}${surround}`;
  }
  if (row.kind === "cluster") {
    const name = structureLabel(row.structure, row.minimum);
    return `${row.minimum} ${name} cluster ≤${row.cluster_radius}`;
  }
  if (row.kind === "slime_cluster") {
    return `${row.minimum} slime chunks ≤${row.cluster_radius}`;
  }
  if (row.kind === "afk_farm") return describeRow(row);
  if (row.kind === "target") return `Target ${row.rule} ${row.biomes.slice(0, 2).join(", ")}`;
  if (row.kind === "nearby") return `Nearby ${row.rule} ${row.biomes.slice(0, 2).join(", ")} ≤${row.radius}`;
  if (row.kind === "diversity") return `${row.minimum}+ biomes ≤${row.radius}`;
  if (row.kind === "patch") return `Patch ${row.biomes.slice(0, 2).join(", ")} ≥${row.minimum}ch`;
  if (row.kind === "island") return `Island ${row.minimum}–${row.maximum}ch`;
  if (terrainMetrics[row.kind]) return describeRow(row);
  return row.kind;
}

function formatSessionTitle(config) {
  const target = formatSessionTarget(config);
  const rows = config.conditions ?? [];
  let head;
  if (config.mode === "general") {
    head = rows.length
      ? formatCompactCondition(rows[0]) + (rows.length > 1 ? ` +${rows.length - 1} more` : "")
      : "General";
  } else {
    const hutLabel = config.mode === "double" ? "Double huts" : "Quad huts";
    head = `${hutLabel} (${config.spawnRadius}/${config.hutRadius})` + (rows.length ? ` +${rows.length}` : "");
  }
  if (rows.some(row => row.dimension === "nether" || (row.structure && row.biomes?.length))) {
    const prefix = config.mode === "general" ? "" : head + "; ";
    head = prefix + rows.map(describeRow).join("; ");
  }
  return `${head} — ${target} (Java ${config.version})`;
}

function renderSavedSessions() {
  const items = state.sessions.items;
  $("sessions-count").textContent = items.length.toLocaleString();
  $("clear-sessions").disabled = items.length === 0 || state.running;
  const list = $("sessions-list");
  const fragment = document.createDocumentFragment();

  for (const session of items) {
    const li = document.createElement("li");
    li.className = "session-item" + (session.id === state.currentSessionId ? " active" : "");

    const top = document.createElement("div");
    top.className = "session-item-top";
    const title = document.createElement("strong");
    title.textContent = formatSessionTitle(session.config);

    const effectivePaused = session.status !== "complete" && session.scanned < session.config.count;
    const badge = document.createElement("span");
    badge.className = "session-badge " + (effectivePaused ? "paused" : "complete");
    badge.textContent = effectivePaused ? "Paused" : "Complete";
    top.append(title, badge);

    const meta = document.createElement("div");
    meta.className = "session-item-meta";
    meta.textContent = `Start ${session.config.startSeed}, ${session.scanned.toLocaleString()}/${session.config.count.toLocaleString()} seeds, ${session.results.length.toLocaleString()} match${session.results.length === 1 ? "" : "es"}`;

    const actions = document.createElement("div");
    actions.className = "session-item-actions";
    const loadBtn = document.createElement("button");
    loadBtn.type = "button";
    loadBtn.className = "button small load-session";
    loadBtn.dataset.sessionId = session.id;
    loadBtn.disabled = state.running;
    loadBtn.textContent = effectivePaused ? "Resume / Load" : "Load";

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "button small delete-session";
    deleteBtn.dataset.sessionId = session.id;
    deleteBtn.disabled = state.running;
    deleteBtn.textContent = "Delete";

    actions.append(loadBtn, deleteBtn);
    li.append(top, meta, actions);
    fragment.append(li);
  }

  list.replaceChildren(fragment);
  list.hidden = items.length === 0;
  $("sessions-empty").hidden = items.length !== 0;
}

function restoreSession(session, { fromLoad = false, selectedSeed } = {}) {
  if (!session || state.running) return;
  applyConfigToForm(session.config);
  clearResults(structuredClone(session.config));
  appendResults(session.results);
  const effectiveScanned = session.completionReason === "max_results" &&
    !session.exactCursor && session.results.length > 0
    ? exactScannedAfterResult(session.results.at(-1), session.config)
    : session.scanned;
  setProgress(
    effectiveScanned,
    session.config.count,
    session.elapsedSeconds ? effectiveScanned / session.elapsedSeconds : null,
  );
  state.currentSessionId = session.id;
  state.sessions.activeId = session.id;
  saveSessionsStore();

  const isPaused = session.status !== "complete" && effectiveScanned < session.config.count;
  const capped = ["max_results", "max_time"].includes(session.completionReason);
  const verb = fromLoad ? "Restored" : "Loaded";

  if (isPaused || (capped && effectiveScanned < session.config.count)) {
    state.job = {
      id: session.id,
      config: structuredClone(session.config),
      previousJob: null,
      started: true,
      needsRestart: true,
      targetMaxResults: session.targetMaxResults,
      budgetStart: session.budgetStart,
      scanned: effectiveScanned,
      elapsedSeconds: session.elapsedSeconds,
    };
    showSearchStatus(
      `${verb} ${capped ? "limited" : "paused"} search at ${effectiveScanned.toLocaleString()} of ${session.config.count.toLocaleString()} seeds. ` +
        (capped ? "Continue starts a fresh limit with the same settings." : "Continue uses the original settings."),
      capped ? "Search complete" : "Search paused",
      "No matches so far",
      "Select Continue to scan the rest of the original seed range."
    );
  } else {
    state.job = null;
    const matches = session.results.length;
    let notice;
    if (session.completionReason === "max_results") {
      notice = `${verb} completed session (${session.elapsedSeconds.toFixed(2)}s). Reached limit of ${matches.toLocaleString()} confirmed match${matches === 1 ? "" : "es"} after scanning ${session.scanned.toLocaleString()} seeds.`;
    } else if (session.completionReason === "max_time" && session.config.maxTimeSeconds) {
      notice = `${verb} completed session (${session.elapsedSeconds.toFixed(2)}s). Reached time limit of ${session.config.maxTimeSeconds}s after scanning ${session.scanned.toLocaleString()} of ${session.config.count.toLocaleString()} seeds.`;
    } else {
      notice = `${verb} completed session (${session.elapsedSeconds.toFixed(2)}s). ${matches.toLocaleString()} confirmed match${matches === 1 ? "" : "es"} found.`;
    }
    showSearchStatus(
      notice,
      "Search complete",
      "No matches found",
      "The saved search ended without a confirmed match."
    );
  }
  syncSearchButtons();
  renderSavedSessions();
  if (state.results.length) {
    // Older workspaces and manually loaded sessions may have no saved selection.
    const index = Math.max(0, state.results.findIndex(result => result.seed === selectedSeed));
    inspectEntry(state.results[index], state.resultConfig, $("inspect-seed-" + index), { focus: false });
  }
  if (!fromLoad) saveWorkspace();
}

function deleteSavedSession(sessionId) {
  if (state.running) return;
  state.sessions.items = state.sessions.items.filter((item) => item.id !== sessionId);
  if (state.sessions.activeId === sessionId) state.sessions.activeId = null;
  if (state.currentSessionId === sessionId) state.currentSessionId = null;
  if (state.job?.id === sessionId) {
    state.job = null;
    $("engine-notice").textContent = "Deleted saved session.";
  }
  saveSessionsStore();
  syncSearchButtons();
}

function clearSavedSessions() {
  if (state.running) return;
  state.sessions = { activeId: null, items: [] };
  state.currentSessionId = null;
  if (state.job) {
    state.job = null;
    $("engine-notice").textContent = "Cleared saved sessions.";
  }
  saveSessionsStore();
  syncSearchButtons();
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
  const nearby = $("condition-rows").querySelector('[data-kind="nearby"],[data-kind="diversity"],[data-kind="elevation"],[data-kind="flatness"],[data-kind="patch"],[data-kind="island"]');
  count.value = state.targetKind === "spawn" || nearby || $("mode").value === "general" ? "10000" : count.defaultValue;
}

function evaluatedBaseline() {
  if (state.inspected && !state.inspected.example && state.inspected.checkedReport) {
    return state.inspected.config;
  }
  return state.lastRun;
}

function syncConditionCount() {
  const rows = [...$("condition-rows").children];
  rows.forEach((row, index) => {
    const name = $("row-kind").querySelector(`[value="${row.dataset.kind}"]`).textContent;
    row.querySelector("legend").textContent = `${index + 1}. ${name}`;
    row.querySelector("button").setAttribute("aria-label", `Remove condition ${index + 1}, ${name}`);
    const kind = row.dataset.kind;
    const warning = row.querySelector(".sample-warning");
    if (terrainMetrics[kind]) {
      warning.textContent = "Terrain measurements are unavailable in the Nether. " +
        (kind === "height" ? "Uses the estimated surface at the target."
          : "Samples a circle on a 4-block grid. Spread is the highest minus the lowest surface Y.");
    } else if (kind === "afk_farm") {
      warning.textContent = "Overworld only. Choose 2–4 structures in total. Outposts cover the watchtower core only. Check vertical clearance.";
    } else if (kind === "slime_cluster") {
      warning.textContent = "Slime chunks are Overworld-only. Cluster radius measures chunk centers around a candidate AFK point.";
    } else if (kind === "patch" || kind === "island") {
      const rule = kind === "patch"
        ? "Selected biomes connect along sides, even beyond the circle. A patch reaching the edge can prove a minimum."
        : "Island estimate only. Oceans bound land and rivers connect it.";
      warning.textContent = `${rule} At Y=64, one chunk equivalent is 256 blocks. We sample 128 blocks each way (257 × 257). Incomplete measurements do not pass.`;
    } else warning.textContent = row.querySelector('[data-key="step"]')?.value > 1
      ? "Sampled grid. Larger steps can miss biomes, including excluded ones." : "";
  });
  $("overworld-count").hidden = rows.length === 0;
  $("overworld-count").textContent = `${rows.length} condition${rows.length === 1 ? "" : "s"}`;
  $("condition-prompt").hidden = rows.length > 0 || $("mode").value !== "general";
  const baseline = evaluatedBaseline();
  $("restore-run").disabled = !baseline;
  $("edit-radius").hidden = !radiusField();
  let draft;
  try {
    draft = readConfig();
  } catch {
    // An incomplete edit is different from every accepted recipe.
  }
  const rule = draft?.conditions[0];
  const villages = draft?.mode === "general" && draft.targetKind === "spawn" &&
    draft.conditions.length === 1 && Object.keys(villageRule).every(key => rule[key] === villageRule[key]);
  const goal = $("mode").value === "general" ? (villages ? "villages" : "custom") : $("mode").value;
  $("preset").value = villages ? "villages" : "custom";
  for (const name of goals) $("goal-" + name).setAttribute("aria-pressed", String(name === goal));
  $("recipe-summary").textContent = draft ? recipeSentence(draft) : "Open the recipe to complete your conditions.";
  $("draft-status").textContent = baseline && JSON.stringify(draft) !== JSON.stringify(baseline)
    ? "Changed since last run" : "";
}

const hutTip = $("mode-tip").textContent;
function syncModeLabel() {
  const general = $("mode").value === "general";
  $("hut-fields").hidden = general;
  for (const field of $("hut-fields").querySelectorAll("input")) field.disabled = general;
  $("mode-tip").textContent = general ? "Choose at least one biome, structure or terrain condition. All selected conditions must match." : hutTip;
  syncConditionCount();
  const mode = state.resultConfig?.mode ?? $("mode").value;
  const headers = $("results-table-wrap").querySelectorAll("th");
  headers[1].textContent = mode === "general" ? "Target X" : "AFK X";
  headers[2].textContent = mode === "general" ? "Target Z" : "AFK Z";
  headers[3].textContent = mode === "general" ? "Target" : "Hut coordinates";
  $("mode-label").textContent = mode === "general" ? "General" : mode === "double" ? "Double hut" : "Quad hut";
}

function setProgress(scanned, total, rate = null) {
  const percent = total ? Math.min(100, scanned / total * 100) : 0;
  $("inline-progress").setAttribute("aria-valuenow", percent.toFixed(1));
  $("inline-progress").textContent = total
    ? `${scanned.toLocaleString()} of ${total.toLocaleString()} seeds checked (${percent.toFixed(1)}%)` : "";
  $("progress-bar").style.width = `${percent}%`;
  $("progress-label").textContent = `${percent.toFixed(1)}%`;
  $("scanned-label").textContent = scanned.toLocaleString();
  if (rate !== null) $("rate-label").textContent = `${Math.round(rate).toLocaleString()} seeds/sec`;
}

// Share completed reports and pending requests across all views of this run.
let runController = new AbortController();
let measurements = new WeakMap();
function measure(result, config, signal) {
  const cache = measurements;
  const existing = cache.get(result);
  if (existing?.report || (existing && !existing.signal.aborted)) return existing.promise;
  const entry = { signal };
  cache.set(result, entry);
  entry.promise = runner.inspectSeed({ ...config, startSeed: result.seed }, { signal })
    .then(report => {
      entry.report = report;
      return report;
    }).catch(error => {
      if (cache.get(result) === entry) cache.delete(result);
      throw error;
    });
  return entry.promise;
}

function centerSummary(report) {
  return report.conditions.filter(item => item.kind === "count").map(item => {
    const nether = item.dimension === "nether";
    const { x, z, estimatedSpawn } = nether ? report.netherTarget : report.target;
    const origin = nether ? "Nether target" : estimatedSpawn ? "estimated spawn" : "Overworld target";
    const first = item.nearestQualifying;
    const nearest = first ? ", nearest center " + Math.round(first.distance) +
      " blocks away at (" + first.x + ", " + first.z + ")" : "";
    return structureLabel(item.structure) + " · " + item.qualifyingCount +
      " qualifying centers within " + item.radius.toLocaleString("en-US") + " blocks of " +
      origin + " (" + x + ", " + z + "), " + item.minimum + " required" + nearest;
  }).join(" · ");
}

function targetBiome(report) {
  return (report.target.estimatedSpawn ? "Spawn" : "Target") +
    " biome at Y=64 · " + biomeLabel(report.targetBiomeId) +
    (report.netherTarget ? ` · Nether target (${report.netherTarget.x}, ${report.netherTarget.z})` : "");
}

function comparisonColumn(result, report) {
  const column = document.createElement("div");
  const heading = document.createElement("strong");
  heading.textContent = "Seed " + result.seed;
  column.append(heading);
  const lines = [targetBiome(report)];
  if (result.huts?.length) lines.push("Farthest hut " + maxHutDistance(result).toFixed(1) + " blocks from AFK");
  for (const item of report.conditions) {
    const { title, detail } = formatConditionEvaluation(item);
    lines.push(title + " · " + detail);
  }
  if (report.conditions.some(item => item.kind === "count")) lines.push(centerSummary(report));
  for (const text of lines) {
    const line = document.createElement("div");
    line.textContent = text;
    column.append(line);
  }
  return column;
}

let pinnedMatch = null;
let visibleMatches = [];

function maxHutDistance(result) {
  return Math.max(...result.huts.map(([x, z]) => Math.hypot(x - result.afkX, z - result.afkZ)));
}

function updateMatchTools() {
  const selected = state.selectedButton;
  const active = selected?.classList.contains("inspect-result");
  const activeCard = active && specimens.get(state.inspected.result);
  const previous = strip.querySelector('[aria-pressed="true"]');
  if (previous !== activeCard) {
    previous?.setAttribute("aria-pressed", "false");
    if (activeCard?.isConnected) {
      activeCard.ariaPressed = "true";
      activeCard.scrollIntoView({block: "nearest", inline: "nearest"});
    }
  }
  $("match-tools").hidden = !active;
  $("comparison").hidden = !active || !pinnedMatch;
  $("outside-filter").hidden = !active || !selected.closest("tr").hidden;
  if (!active) return;
  const result = state.inspected.result;
  $("filter-note").textContent = "Seed " + result.seed + " remains selected but is outside this filter.";
  const idx = visibleMatches.indexOf(Number(selected.dataset.resultIndex));
  $("match-position").textContent = idx < 0 ? "Filtered out" : (idx + 1) + " / " + visibleMatches.length;
  $("previous-match").disabled = idx <= 0;
  $("next-match").disabled = idx + 1 >= visibleMatches.length;
  const same = pinnedMatch === result;
  $("pin-seed").setAttribute("aria-pressed", String(same));
  $("pin-seed").querySelector("span").textContent = same ? "Pinned" : pinnedMatch ? "Replace pin" : "Pin seed";
  if (!pinnedMatch) return;
  $("pinned-label").textContent = "Pinned seed " + pinnedMatch.seed;
  const detail = $("comparison-detail");
  const base = measurements.get(pinnedMatch)?.report;
  const current = measurements.get(result)?.report;
  if (base && current) {
    detail.replaceChildren(comparisonColumn(pinnedMatch, base), comparisonColumn(result, current));
  } else {
    detail.textContent = "Evaluating seeds…";
  }
}

function stepMatch(direction) {
  const position = visibleMatches.indexOf(Number(state.selectedButton?.dataset.resultIndex));
  const index = visibleMatches[position + direction];
  if (index === undefined) return;
  const button = $("inspect-seed-" + index);
  inspectEntry(state.results[index], state.resultConfig, button, { focus: false });
  saveWorkspace();
  const wrap = $("results-table-wrap");
  const row = button.closest("tr");
  wrap.scrollTop += row.getBoundingClientRect().top - wrap.getBoundingClientRect().top - 44;
  if ($(direction > 0 ? "next-match" : "previous-match").disabled) {
    $(direction > 0 ? "previous-match" : "next-match").focus({ preventScroll: true });
  }
}

document.addEventListener("keydown", event => {
  if (document.querySelector("dialog[open]") || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey ||
      event.target.closest("input,textarea,select,[contenteditable]")) return;
  const row = event.target.closest("tr[data-index]");
  const rowIndex = row ? Number(row.dataset.index) : Number(event.target.closest(".inspect-result")?.dataset.resultIndex);
  const index = visibleMatches.indexOf(rowIndex);
  if (!event.altKey && visibleMatches.length && $("results-table-wrap").contains(event.target)) {
    const last = visibleMatches.length - 1;
    const position = { Home: 0, End: last, ArrowDown: Math.min(last, index + 1),
      ArrowUp: index < 0 ? last : Math.max(0, index - 1) }[event.key];
    if (Number.isInteger(position)) {
      event.preventDefault();
      $("inspect-seed-" + visibleMatches[position]).focus();
      return;
    }
  }
  if (!state.selectedButton?.classList.contains("inspect-result")) return;
  const direction = event.altKey ? { ArrowLeft: -1, ArrowRight: 1 } : { "[": -1, "]": 1 };
  if (Object.hasOwn(direction, event.key)) {
    event.preventDefault();
    stepMatch(direction[event.key]);
  }
});

$("copy-visible-results").onclick = async () => {
  const seeds = visibleMatches.map(i => state.results[i].seed);
  const status = $("copy-visible-status");
  try {
    await navigator.clipboard.writeText(seeds.join("\n"));
    status.textContent = "Copied " + seeds.length + " visible seeds.";
  } catch {
    status.textContent = "Clipboard unavailable. Select and copy the seed numbers manually.";
  }
};

$("previous-match").onclick = () => stepMatch(-1);
$("next-match").onclick = () => stepMatch(1);
$("pin-seed").onclick = () => {
  pinnedMatch = pinnedMatch === state.inspected.result ? null : state.inspected.result;
  updateMatchTools();
};
$("unpin").onclick = () => {
  pinnedMatch = null;
  updateMatchTools();
  $("pin-seed").focus();
};

// Sort the displayed rows only. Sessions, result IDs and CSV retain scan order.
let ledgerSort = null;
let sortController;
const metrics = new Map();

function configureMetrics(config) {
  metrics.clear();
  const select = $("ledger-sort");
  select.replaceChildren(new Option("Scan order", ""), new Option("Seed", "seed"));
  if (config?.mode !== "general") select.add(new Option("Farthest hut", "distance"));
  function add(key, label, value, format = String) {
    metrics.set(key, { label, value, format });
    select.add(new Option(label, key));
  }
  add("target_biome", config?.targetKind === "spawn" ? "Spawn biome (Y=64)" : "Target biome (Y=64)",
    report => biomeLabel(report.targetBiomeId));
  config?.conditions.forEach((rule, i) => {
    const restriction = rule.structure && rule.biomes?.length ? " in " + rule.biomes.join(", ") : "";
    const metric = (key, name, read, format) => add(key + "_" + i, (i + 1) + ". " + name + restriction + " · " + dimensionLabel(rule),
      report => read(report.conditions[i]), format);
    const structure = rule.structure && structureLabel(rule.structure);
    const terrain = terrainMetrics[rule.kind];
    if (terrain) {
      metric(rule.kind, terrain.label, item => item[terrain.key], value => value.toFixed(2) + " blocks");
      return;
    }
    switch (rule.kind) {
      case "count":
        metric("nearest", "Nearest " + structure, item => item.nearestQualifying?.distance ?? Infinity,
          value => Number.isFinite(value) ? value + " blocks" : "None");
        metric("count", structure + " count", item => item.qualifyingCount);
        break;
      case "cluster":
        metric("cluster", "Confirmed " + structure, item => item.confirmedInSearch);
        metric("radius", "Cluster radius", item => item.measuredRadius ?? Infinity,
          value => Number.isFinite(value) ? value.toFixed(2) + " blocks" : "None");
        break;
      case "afk_farm":
        metric("afk_radius", "Measured AFK radius", item => item.measuredRadius ?? Infinity,
          value => Number.isFinite(value) ? value.toFixed(2) + " blocks" : "—");
        break;
      case "slime_cluster":
        metric("slime_chunks", "Slime chunks in cluster", item => item.qualifyingCount);
        metric("slime_radius", "Slime cluster radius", item => item.measuredRadius ?? Infinity,
          value => Number.isFinite(value) ? value.toFixed(2) + " blocks" : "—");
        break;
      case "diversity": metric("diversity", "Distinct biomes", item => item.observedCount); break;
      case "target": metric("target", "Biome at Y=" + rule.y, item => biomeLabel(item.observedBiomeId)); break;
      case "nearby": metric("nearby", "Matched biomes", item => item.matchedBiomeIds.length); break;
      case "patch":
      case "island":
        metric(rule.kind, rule.kind === "patch" ? "Patch area" : "Island area", item => item.blocks,
          (value, report) => (report.conditions[i].lowerBound ? "at least " : "") + value.toLocaleString("en-US") + " blocks");
    }
  });
}

async function measureLedger() {
  if (sortController) return;
  const controller = sortController = new AbortController();
  const { signal } = controller;
  const status = $("measurement-status");
  const metric = metrics.get(ledgerSort.key);
  try {
    for (let i = 0; i < state.results.length; ) {
      const batch = state.results.slice(i, i + 8);
      if (batch.some(result => !measurements.get(result)?.report)) {
        status.textContent = "Measuring " + i + " / " + state.results.length + "…";
        await new Promise(resolve => setTimeout(resolve, 0));
        if (signal.aborted) return;
        await Promise.all(batch.map(result => measure(result, state.resultConfig, signal)));
        if (signal.aborted) return;
      }
      batch.forEach((result, offset) => {
        const report = measurements.get(result)?.report;
        const cell = $("inspect-seed-" + (i + offset))?.closest("tr")?.querySelector(".metric-cell");
        if (report && cell) {
          cell.textContent = metric.format(metric.value(report), report);
          cell.title = report.netherTarget
            ? `Overworld target (${report.target.x}, ${report.target.z}) · Nether target (${report.netherTarget.x}, ${report.netherTarget.z})`
            : "";
        }
      });
      i += batch.length;
    }
    status.textContent = "";
    orderLedger();
    applyResultFilters();
  } catch {
    if (!signal.aborted) status.textContent = "Measurement unavailable. Change sort to retry.";
  } finally {
    if (sortController === controller) sortController = null;
  }
}

const sortButtons = document.querySelectorAll("#results [data-sort]");
function orderLedger(firstNew = 0) {
  const body = $("results-body");
  const rows = Array.from(body.rows);
  const key = ledgerSort?.key;
  const direction = ledgerSort?.descending ? -1 : 1;
  const metric = metrics.get(key);
  const keys = key ? state.results.map(result => {
    if (!metric) return key === "seed" ? BigInt(result.seed) : maxHutDistance(result);
    const report = measurements.get(result)?.report;
    return report ? metric.value(report) : Infinity;
  }) : [];
  const focus = body.contains(document.activeElement) ? document.activeElement : null;
  rows.sort((left, right) => {
    const a = Number(left.dataset.index), b = Number(right.dataset.index);
    if (!key) return a - b;
    const x = keys[a], y = keys[b];
    return x === y ? a - b : (x < y ? -direction : direction);
  });
  // Only move incoming rows during a live scan so existing controls retain focus.
  let next = null;
  for (const row of rows.reverse()) {
    if (Number(row.dataset.index) >= firstNew && row.nextElementSibling !== next) {
      body.insertBefore(row, next);
    }
    next = row;
  }
  focus?.focus();
}

function setLedgerSort(sort) {
  sortController?.abort();
  sortController = null;
  $("measurement-status").textContent = "";
  ledgerSort = sort;
  $("ledger-sort").value = sort?.key ?? "";
  $("sort-direction").disabled = !sort;
  $("sort-direction").textContent = sort?.descending ? "Descending" : "Ascending";
  const metric = metrics.get(sort?.key);
  const header = $("metric-header");
  header.hidden = !metric;
  header.textContent = metric?.label ?? "";
  header.setAttribute("aria-sort", sort?.descending ? "descending" : "ascending");
  for (const cell of $("results-body").querySelectorAll(".metric-cell")) {
    cell.hidden = !metric;
    cell.textContent = "";
  }
  for (const button of sortButtons) {
    const th = button.closest("th");
    if (button.dataset.sort === sort?.key) {
      th.setAttribute("aria-sort", sort.descending ? "descending" : "ascending");
    } else th.removeAttribute("aria-sort");
  }
  $("results-table-wrap").scrollTop = 0;
  if (metric) measureLedger();
  else {
    orderLedger();
    applyResultFilters();
  }
}

$("ledger-sort").onchange = event => setLedgerSort(event.target.value
  ? { key: event.target.value, descending: false } : null);
$("sort-direction").onclick = () => setLedgerSort({ ...ledgerSort, descending: !ledgerSort.descending });

for (const button of sortButtons) {
  button.addEventListener("click", () => {
    const key = button.dataset.sort;
    const repeat = key === ledgerSort?.key;
    setLedgerSort(repeat && ledgerSort.descending ? null : { key, descending: repeat });
  });
}
$("match-query").addEventListener("input", () => {
  applyResultFilters();
  $("results-table-wrap").scrollTop = 0;
});

$("clear-filter").onclick = () => {
  state.filterResultsFavorites = false;
  $("match-query").value = "";
  applyResultFilters();
  $("match-query").focus();
};

// Only sample cards in view. A result object belongs to one run and never enters
// storage with presentation data attached. Keep preview work serial and abortable.
const strip = $("specimen-strip");
let specimens = new WeakMap();
const pendingCards = new Set();
let sampling = false;
const cardObserver = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (isIntersecting && target.isConnected) pendingCards.add(target);
    else pendingCards.delete(target);
  }
  sampleCards();
}, { root: strip });

async function sampleCards() {
  if (sampling) return;
  sampling = true;
  try {
    while (pendingCards.size && !state.running) {
      const [card] = pendingCards;
      pendingCards.delete(card);
      if (!card.isConnected) continue;
      const result = state.results[card.dataset.index];
      const config = state.resultConfig;
      const { signal } = runController;
      const metric = card.querySelector("small");
      const bar = card.querySelector(".strata");
      let measured = Boolean(result.huts);
      try {
        if (!result.huts) {
          // A shared ledger sort can be cancelled while this card is visible.
          const report = await measure(result, config, signal).catch(error => {
            if (error.name === "AbortError" && !signal.aborted) return measure(result, config, signal);
            throw error;
          });
          if (signal.aborted) continue;
          const primary = report.conditions[0];
          if (primary?.kind === "count") {
            const distance = primary.nearestQualifying?.distance;
            metric.textContent = primary.qualifyingCount + " " + structureLabel(primary.structure, primary.qualifyingCount) +
              (distance == null ? "" : " · " + Math.round(distance) + " blocks");
          } else if (primary?.kind === "cluster") {
            metric.textContent = primary.confirmedInSearch + " " +
              structureLabel(primary.structure, primary.confirmedInSearch);
          } else if (primary?.kind === "slime_cluster") {
            metric.textContent = primary.qualifyingCount + " slime chunks";
          } else if (primary?.kind === "diversity" || primary?.kind === "nearby") {
            const count = primary.observedCount ?? primary.matchedBiomeIds.length;
            metric.textContent = count + (count === 1 ? " biome" : " biomes");
          } else {
            const first = [...metrics.values()][1] ?? metrics.get("target_biome");
            metric.textContent = first.format(first.value(report), report);
          }
          measured = true;
        }
      } catch { /* Keep the confirmed result when optional measurements fail. */ }
      if (signal.aborted) continue;
      try {
        // Sample a 512-block square around the evaluated target (AFK for huts).
        const { biomes } = await runner.sampleBiomes({
          seed: result.seed, version: config.version, dimension: "overworld", y: 64, scale: 16,
          x: Math.floor((result.afkX ?? result.targetX) / 16) - 16,
          z: Math.floor((result.afkZ ?? result.targetZ) / 16) - 16,
          width: 32, height: 32,
        }, { signal });
        const strata = biomeStrata(biomes);
        bar.replaceChildren(...strata.map(({color, percent}) => {
          const band = document.createElement("span");
          band.style.background = color;
          band.style.flex = percent;
          return band;
        }));
        bar.ariaLabel = card.title = "Overworld Biome Strata · Y=64 · " + strata.map(({label, percent}) =>
          label + " " + Math.round(percent) + "%").join(", ");
        if (measured) cardObserver.unobserve(card);
      } catch { /* Keep observing so a later visit can retry an unavailable preview. */ }
    }
  } finally {
    sampling = false;
  }
}

function syncSpecimens() {
  let next = strip.firstElementChild;
  for (const index of visibleMatches) {
    const result = state.results[index];
    let card = specimens.get(result);
    if (!card) {
      card = document.createElement("button");
      card.className = "specimen-card";
      card.ariaPressed = "false";
      card.dataset.index = index;
      card.innerHTML = '<code></code><small></small><span class="strata" role="img" aria-label="Biome Strata unavailable"></span>';
      card.querySelector("code").textContent = result.seed;
      card.querySelector("small").textContent = result.huts ?
        result.huts.length + " huts · " + maxHutDistance(result).toFixed(1) + " blocks" : "Confirmed match";
      card.onclick = () => inspectResult($("inspect-seed-" + index));
      specimens.set(result, card);
      cardObserver.observe(card);
    }
    if (next !== card) strip.insertBefore(card, next);
    next = card.nextElementSibling;
  }
  while (next) {
    const stale = next;
    next = next.nextElementSibling;
    // The cache can reinsert this card after a different seed is selected.
    stale.ariaPressed = "false";
    stale.remove();
  }
}

function applyResultFilters() {
  const filterButton = $("filter-favorites");
  filterButton.setAttribute("aria-pressed", String(state.filterResultsFavorites));
  filterButton.textContent = state.filterResultsFavorites ? "★ Starred only" : "☆ Starred only";

  const query = $("match-query").value.trim();
  const visible = [];
  for (const row of $("results-body").rows) {
    const btn = row.querySelector(".favorite-result");
    const starred = btn?.getAttribute("aria-pressed") === "true";
    const hide = (state.filterResultsFavorites && !starred) ||
      (query !== "" && !String(state.results[row.dataset.index].seed).includes(query));
    row.hidden = hide;
    if (!hide) visible.push(Number(btn.dataset.resultIndex));
  }
  const total = state.results.length.toLocaleString();
  $("result-count").textContent = query || state.filterResultsFavorites
    ? visible.length.toLocaleString() + " of " + total : total;
  visibleMatches = visible;
  syncSpecimens();
  $("copy-visible-results").disabled = !visible.length;
  $("ledger-sort").disabled = !state.results.length;
  updateMatchTools();

  if (state.results.length === 0) {
    $("empty-state").hidden = false;
    $("results-table-wrap").hidden = true;
    $("empty-title").textContent = state.lastStatus.emptyTitle;
    $("empty-detail").textContent = state.lastStatus.emptyDetail;
    return;
  }

  if (visible.length === 0) {
    $("empty-state").hidden = false;
    $("results-table-wrap").hidden = true;
    $("empty-title").textContent = query ? "No matching seed numbers" : "No starred matches in this run";
    $("empty-detail").textContent = query ? "Try fewer digits or clear the seed filter." : "Star a result or disable Starred only to see all confirmed matches.";
  } else {
    $("empty-state").hidden = true;
    $("results-table-wrap").hidden = false;
  }
}

function resultCells(result, config) {
  if (config.mode === "general") {
    return [result.seed, result.targetX, result.targetZ, config.targetKind === "spawn" ? "Estimated spawn" : config.targetKind];
  }
  const huts = result.huts.map(([x, z]) => `(${x}, ${z})`).join(" · ");
  return [result.seed, result.afkX, result.afkZ, huts];
}

function appendResults(results) {
  if (results.length === 0) return;
  const rows = document.createDocumentFragment();
  for (const [index, result] of results.entries()) {
    const row = document.createElement("tr");
    for (const value of resultCells(result, state.resultConfig)) {
      row.insertCell().textContent = value;
    }
    if (state.resultConfig.mode !== "general") {
      const distance = maxHutDistance(result);
      row.dataset.distance = String(distance);
      const cell = row.insertCell();
      cell.className = "distance-cell";
      cell.textContent = distance.toFixed(1) + " blocks";
      cell.style.setProperty("--fraction", Math.min(100, 100 * distance / state.resultConfig.hutRadius) + "%");
    }
    const resultIndex = state.results.length + index;
    row.dataset.index = String(resultIndex);
    const actions = document.createElement("div");
    actions.className = "row-actions";

    const starred = isFavorited(result, state.resultConfig);
    const favorite = document.createElement("button");
    favorite.type = "button";
    favorite.dataset.resultIndex = resultIndex;
    favorite.className = "button small favorite-result";
    favorite.textContent = starred ? "★" : "☆";
    favorite.setAttribute("aria-pressed", String(starred));
    favorite.setAttribute("aria-label", `${starred ? "Remove favorite" : "Favorite"} seed ${result.seed}`);

    const inspect = document.createElement("button");
    inspect.type = "button";
    inspect.id = "inspect-seed-" + resultIndex;
    inspect.dataset.resultIndex = resultIndex;
    inspect.className = "button small inspect-result";
    inspect.textContent = "Inspect";
    inspect.setAttribute("aria-label", "Inspect seed " + result.seed);
    inspect.setAttribute("aria-controls", "result-inspection");
    inspect.setAttribute("aria-pressed", "false");

    const metricCell = row.insertCell();
    metricCell.className = "metric-cell";
    metricCell.hidden = !metrics.has(ledgerSort?.key);
    actions.append(favorite, inspect);
    row.insertCell().append(actions);
    rows.append(row);
  }
  $("results-body").append(rows);
  for (const result of results) state.results.push(result);
  if (metrics.has(ledgerSort?.key)) measureLedger();
  else if (ledgerSort) orderLedger(state.results.length - results.length);
  updateResultCount();
}

function renderAreas(report) {
  const panel = $("inspection-areas");
  const areas = report.conditions.filter(item => item.kind === "patch" || item.kind === "island");
  if (!areas.length) return;
  const lines = areas.map(area => {
    const line = document.createElement("div");
    const label = area.kind === "island" ? "Island estimate"
      : area.scope === "nearby" ? "Largest observed nearby patch" : "Target patch";
    let value = "Unavailable";
    if (area.blocks != null && !area.incomplete) {
      const chunks = area.blocks / 256;
      const estimate = area.lowerBound ? Math.floor(chunks * 100) / 100 : chunks;
      value = `${area.lowerBound ? "at least " : ""}${area.blocks.toLocaleString("en-US")} blocks (${estimate.toFixed(2)} chunk equivalents)`;
    }
    line.textContent = `${area.index}. ${label} · ${value}`;
    return line;
  });
  const note = document.createElement("div");
  note.textContent = "Biome estimates at Y=64, sampled 128 blocks each way from the target.";
  if (areas.some(area => area.lowerBound)) note.textContent += " Patches at the edge may extend farther.";
  panel.replaceChildren(...lines, note);
  panel.hidden = false;
}

function biomeLabel(id) {
  return (OVERWORLD_BIOMES[id] ?? NETHER_BIOMES[id])?.[0]?.replaceAll("_", " ") ?? `biome #${id}`;
}

function formatConditionEvaluation(item, config = null) {
  const { title, detail } = conditionDetail(item, config);
  const restriction = item.allowedBiomeIds?.length
    ? " Allowed biomes: " + item.allowedBiomeIds.map(biomeLabel).join(", ") + "." : "";
  return { title: title + " · " + dimensionLabel(item) + (item.kind === "target" ? "" : " blocks"), detail: detail + restriction };
}

function formatTerrainMeasurement(item, value) {
  const rounded = Number(value.toFixed(2));
  const obscuredMiss = !item.passed && (
    item.kind === "flatness"
      ? rounded <= item.maxSpread
      : rounded >= item.minY && rounded <= item.maxY
  );
  if (!obscuredMiss) return value.toFixed(2);
  return Number(value.toPrecision(8)).toString();
}

function formatSlimeRadius(item) {
  if (item.measuredRadius == null) return null;
  const rounded = Number(item.measuredRadius.toFixed(2));
  const obscuredMiss = !item.passed && rounded <= item.clusterRadius;
  return obscuredMiss
    ? Number(item.measuredRadius.toPrecision(8)).toString()
    : item.measuredRadius.toFixed(2);
}

function extractFarmOverlay(report, config) {
  const hasSlimeCondition = Boolean(config?.conditions?.some(row => row.kind === "slime_cluster"));
  if (!report || !Array.isArray(report.conditions)) {
    return { farmAfks: [], slimeChunks: null, hasSlimeCondition };
  }
  const slimeRows = report.conditions.filter(item => item.kind === "slime_cluster");
  const bestRow = slimeRows.find(item => item.passed && item.afk) ?? slimeRows.find(item => item.afk) ?? null;
  const isGeneral = config?.mode === "general";
  const farmAfk = isGeneral && bestRow?.afk
    ? { x: bestRow.afk[0], z: bestRow.afk[1], radius: bestRow.clusterRadius, label: "Slime AFK" }
    : null;
  const slimeChunks = bestRow?.chunks ?? slimeRows.find(item => item.chunks?.length)?.chunks ?? null;
  const farmAfks = report.conditions.filter(row => row.kind === "afk_farm" && row.passed && row.afk)
    .map(row => ({...row.afk, radius: row.afkRadius, label: `Farm AFK · row ${row.index}`, boxes: row.matchedStructures}));
  if (farmAfk) farmAfks.push(farmAfk);
  return { farmAfks, slimeChunks, hasSlimeCondition: hasSlimeCondition || slimeRows.length > 0 };
}

function formatCoveragePercent(hits, total) {
  if (!total) return "0.00%";
  const hundredths = Math.floor((hits * 10000) / total);
  return `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, "0")}%`;
}

function surroundOverlayForItem(item) {
  if (!item || item.kind !== "count") return null;
  if (item.nearestQualifying?.coverage) {
    const s = item.nearestQualifying;
    return { x: s.x, z: s.z, qualified: true, rowIndex: item.index, ...s.coverage };
  }
  if (item.nearestCoverageMiss?.coverage) {
    const s = item.nearestCoverageMiss;
    return { x: s.x, z: s.z, qualified: false, rowIndex: item.index, ...s.coverage };
  }
  return null;
}

function extractSurroundOverlay(report, activeRowIndex = null) {
  if (!report?.conditions) return null;
  if (activeRowIndex != null) {
    const active = report.conditions.find(item => item.index === activeRowIndex);
    const activeOverlay = surroundOverlayForItem(active);
    if (activeOverlay) return activeOverlay;
  }
  let firstMiss = null;
  for (const item of report.conditions) {
    if (item.kind !== "count") continue;
    if (item.nearestQualifying?.coverage) {
      return surroundOverlayForItem(item);
    }
    if (!firstMiss && item.nearestCoverageMiss?.coverage) {
      firstMiss = surroundOverlayForItem(item);
    }
  }
  return firstMiss;
}

function conditionDetail(item, config = null) {
  const terrain = terrainMetrics[item.kind];
  if (terrain) {
    const title = `${item.index}. ${terrain.label}`;
    const threshold = item.kind === "flatness" ? `≤${item.maxSpread} blocks` : `Y=${item.minY}–${item.maxY}`;
    let detail = `${formatTerrainMeasurement(item, item[terrain.key])} blocks (required ${threshold}).`;
    if (item.kind !== "height") {
      const other = item.kind === "flatness" ? `median Y=${item.medianY.toFixed(2)}` : `spread ${item.spread.toFixed(2)} blocks`;
      detail += ` Min Y=${item.minObservedY.toFixed(2)}, max Y=${item.maxObservedY.toFixed(2)}, ${other}. ${item.sampleCount} samples within ${item.radius} blocks.`;
    }
    return { title, detail: detail + " Cubiomes spline surface estimate." };
  }
  const formatBiomes = (ids) => (ids?.length ? ids.map(biomeLabel).join(", ") : "none");
  if (item.kind === "count") {
    const unit = structureLabel(item.structure);
    const plural = structureLabel(item.structure, item.qualifyingCount);
    const hasSurround = Boolean(
      item.nearestQualifying?.coverage ||
      item.nearestCoverageMiss?.coverage ||
      config?.conditions?.[item.index - 1]?.surround,
    );
    const formatCov = (cov) =>
      `${cov.hits.toLocaleString("en-US")}/${cov.total.toLocaleString("en-US")} (${formatCoveragePercent(cov.hits, cov.total)}, required ≥${cov.minimumPercent}% of ${cov.biomes.join(", ")} within ${cov.radius} blocks at fixed Y=${cov.y})`;
    let detail = `${item.qualifyingCount} ${plural} within ${item.radius.toLocaleString("en-US")} blocks (${item.minimum} required).`;
    if (item.nearestQualifying) {
      detail += ` Nearest qualifying: (${item.nearestQualifying.x}, ${item.nearestQualifying.z}), ${item.nearestQualifying.distance} blocks`;
      if (item.nearestQualifying.coverage) {
        detail += ` — ${formatCov(item.nearestQualifying.coverage)}`;
      }
      detail += ".";
    }
    if (!item.passed && item.nearestCoverageMiss?.coverage) {
      const m = item.nearestCoverageMiss;
      detail += ` Nearest coverage miss: (${m.x}, ${m.z}), ${m.distance} blocks — ${formatCov(m.coverage)}.`;
    }
    if (!item.passed && item.nearestExcluded) {
      detail += ` Nearest excluded: (${item.nearestExcluded.x}, ${item.nearestExcluded.z}), ${item.nearestExcluded.distance} blocks${hasSurround ? " (outside search radius; coverage untested)" : ""}.`;
    }
    return { title: `${item.index}. ${unit} count`, detail };
  }
  if (item.kind === "cluster") {
    const unit = structureLabel(item.structure, 2);
    const measured = item.measuredRadius != null ? ` (enclosing ${item.measuredRadius.toFixed(2)} blocks)` : "";
    const detail = `${item.confirmedInSearch} confirmed ${unit} within ${item.searchRadius.toLocaleString("en-US")} blocks${measured}; requires ${item.minimum} within ${item.clusterRadius} blocks.`;
    return { title: `${item.index}. ${unit} cluster`, detail };
  }
  if (item.kind === "afk_farm") {
    const candidate = item.passed ? item : item.nearestMiss;
    const counts = Object.entries(item.confirmedCounts).map(([key, n]) => `${farmNames[key]} × ${n}`);
    const parts = [`Confirmed within ${item.radius} blocks: ${counts.join(", ")}`];
    if (candidate) {
      const {afk, measuredRadius, matchedStructures} = candidate;
      parts.push(`${item.passed ? "Candidate" : "Nearest miss"} AFK (${afk.x}, ${afk.z})`);
      const radius = !item.passed && Number(measuredRadius.toFixed(2)) <= item.afkRadius
        ? measuredRadius : measuredRadius.toFixed(2);
      parts.push(`Enclosing radius ${radius} / ${item.afkRadius} blocks`);
      for (const {structure, x, z, box, footprintKind} of matchedStructures) {
        const kind = footprintKind === "watchtower_core" ? "watchtower core" : "exact full box";
        parts.push(`${farmNames[structure]} (${x}, ${z}) · ${box.maxX - box.minX} × ${box.maxZ - box.minZ} ${kind}`);
      }
    } else parts.push(`No candidate within the ${item.afkRadius}-block AFK limit`);
    return {
      title: `${item.index}. Fixed-footprint AFK farm · ${item.passed ? "Pass" : "Fail"} · ${farmSummary(item.requirements)}`,
      detail: [...parts, ...item.caveats].join(" · "),
    };
  }
  if (item.kind === "slime_cluster") {
    const chunkWord = item.qualifyingCount === 1 ? "slime chunk" : "slime chunks";
    const parts = [
      `${item.qualifyingCount} qualifying ${chunkWord} (${item.minimum} required)`,
      `${item.totalInSearch} total in ${item.radius.toLocaleString("en-US")}-block search radius`,
    ];
    if (item.afk) {
      parts.push(`candidate AFK (${Number(item.afk[0].toFixed(1))}, ${Number(item.afk[1].toFixed(1))})`);
    }
    const radiusText = formatSlimeRadius(item);
    if (radiusText !== null) {
      parts.push(`enclosing radius ${radiusText} / ${item.clusterRadius} blocks`);
    } else {
      parts.push(`cluster radius ${item.clusterRadius} blocks`);
    }
    return { title: `${item.index}. Slime chunk cluster`, detail: parts.join(" · ") + "." };
  }
  if (item.kind === "target") {
    const detail = `Observed ${biomeLabel(item.observedBiomeId)} at Y=${item.y}; rule: ${item.rule} (${formatBiomes(item.biomeIds)}).`;
    return { title: `${item.index}. Target biome`, detail };
  }
  if (item.kind === "nearby") {
    const parts = [`Rule: ${item.rule} (${formatBiomes(item.biomeIds)})`];
    if (item.matchedBiomeIds?.length) parts.push(`found ${formatBiomes(item.matchedBiomeIds)}`);
    if (item.missingBiomeIds?.length && (item.rule === "all" || item.rule === "any")) {
      parts.push(`missing ${formatBiomes(item.missingBiomeIds)}`);
    }
    if (item.rule === "only") parts.push(`${item.unexpectedCount} outside biome${item.unexpectedCount === 1 ? "" : "s"}`);
    parts.push(`${item.shape} radius ${item.radius}, Y=${item.y}, step ${item.step}`);
    return { title: `${item.index}. Nearby biomes`, detail: parts.join(" · ") + "." };
  }
  if (item.kind === "diversity") {
    const detail = `${item.observedCount} distinct biomes (${item.minimum} required) · ${item.shape} radius ${item.radius}, Y=${item.y}, step ${item.step}.`;
    return { title: `${item.index}. Biome diversity`, detail };
  }
  if (item.kind === "patch") {
    const scope = item.scope === "nearby" ? `within ${item.nearbyRadius} blocks` : "at target";
    const measured = item.blocks == null
      ? "no matching patch"
      : `${item.lowerBound ? "at least " : ""}${item.blocks.toLocaleString("en-US")} blocks (${(item.blocks / 256).toFixed(2)} chunks)`;
    const detail = `${measured} (${item.minimum} chunk min, ${scope}) · Y=${item.y}, sampled ±${item.sampleHalfSpan} blocks.`;
    return { title: `${item.index}. Biome patch (${formatBiomes(item.biomeIds)})`, detail };
  }
  if (item.kind === "island") {
    const measured = item.blocks == null
      ? "not land at target"
      : item.incomplete
        ? `incomplete (reaches ±${item.sampleHalfSpan} block window edge)`
        : `${item.blocks.toLocaleString("en-US")} blocks (${(item.blocks / 256).toFixed(2)} chunks)`;
    const detail = `${measured} (${item.minimum}–${item.maximum} chunks required) · Y=${item.y}, sampled ±${item.sampleHalfSpan} blocks.`;
    return { title: `${item.index}. Island size`, detail };
  }
  return { title: `${item.index}. ${item.kind}`, detail: "" };
}

function renderConditionBreakdown(report, config) {
  const panel = $("inspection-breakdown");
  panel.replaceChildren();
  if (!report) {
    panel.hidden = true;
    return;
  }
  const verdict = document.createElement("p");
  verdict.className = "breakdown-verdict " + (report.matched ? "pass" : "fail");
  const failedCount = (report.conditions?.filter((c) => !c.passed).length ?? 0) + (report.hutGate && !report.hutGate.passed ? 1 : 0);
  const totalChecks = (report.conditions?.length ?? 0) + (report.hutGate ? 1 : 0);
  const targetNote = report.target?.estimatedSpawn
    ? `Estimated spawn (${report.target.x}, ${report.target.z})`
    : config?.target?.dimension === "nether"
      ? `Fixed Nether (${config.target.x}, ${config.target.z}) → Overworld (${report.target.x}, ${report.target.z})`
      : config?.targetKind === "custom" && config?.target
        ? `Fixed Overworld (${report.target.x}, ${report.target.z})`
        : `Fixed Origin (${report.target.x}, ${report.target.z})`;
  verdict.textContent = (report.matched
    ? `Matched all ${totalChecks} evaluated check${totalChecks === 1 ? "" : "s"}`
    : `Missed ${failedCount} of ${totalChecks} evaluated check${totalChecks === 1 ? "" : "s"}`) +
    ` · Target: ${targetNote}. ${targetBiome(report)}.`;
  panel.append(verdict);

  const list = document.createElement("ul");
  list.className = "condition-eval-list";
  if (report.hutGate) {
    const li = document.createElement("li");
    li.className = "condition-eval-row";
    const badge = document.createElement("span");
    badge.className = "eval-badge " + (report.hutGate.passed ? "pass" : "fail");
    badge.textContent = report.hutGate.passed ? "Pass" : "Miss";
    const title = document.createElement("strong");
    title.textContent = report.mode === "quad" ? "Quad witch-hut cluster" : "Double witch-hut cluster";
    const detail = document.createElement("span");
    detail.className = "eval-detail";
    const biomeNote = report.hutGate.centerBiomeId != null ? `, center biome ${biomeLabel(report.hutGate.centerBiomeId)} at Y=64` : "";
    detail.textContent = report.hutGate.passed && report.hutGate.afk
      ? `AFK (${report.hutGate.afk[0]}, ${report.hutGate.afk[1]}) within target radius ${report.hutGate.spawnRadius} / hut radius ${report.hutGate.hutRadius}${biomeNote}.`
      : `No qualifying hut cluster within target radius ${report.hutGate.spawnRadius} / hut radius ${report.hutGate.hutRadius}${biomeNote}.`;
    li.append(badge, title, detail);
    list.append(li);
  }
  const surroundCandidates = (report.conditions ?? []).filter(item => surroundOverlayForItem(item));
  const activeOverlay = extractSurroundOverlay(report, state.activeSurroundRowIndex);
  const activeSurroundIndex = activeOverlay?.rowIndex ?? null;
  for (const item of report.conditions ?? []) {
    const li = document.createElement("li");
    li.className = "condition-eval-row";
    const badge = document.createElement("span");
    badge.className = "eval-badge " + (item.passed ? "pass" : "fail");
    badge.textContent = item.passed ? "Pass" : "Miss";
    const formatted = formatConditionEvaluation(item, config);
    const title = document.createElement("strong");
    title.textContent = formatted.title;
    const detail = document.createElement("span");
    detail.className = "eval-detail";
    detail.textContent = formatted.detail;
    li.append(badge, title, detail);
    if (surroundCandidates.length > 1 && surroundOverlayForItem(item)) {
      const active = item.index === activeSurroundIndex;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "button small surround-row-focus";
      btn.setAttribute("aria-pressed", String(active));
      btn.textContent = active ? "Shown on map" : "Show on map";
      btn.addEventListener("click", () => {
        state.activeSurroundRowIndex = item.index;
        $("coordinate-plot").__plotUpdateSurroundOverlay?.(extractSurroundOverlay(report, item.index));
        $("seed-jump-island")?.classList.remove("is-open");
    if ($("seed-jump-trigger")) $("seed-jump-trigger").ariaExpanded = "false";
    renderConditionBreakdown(report, config);
      });
      li.append(btn);
    }
    list.append(li);
  }
  panel.append(list);
  const hasSurroundNote = Boolean(
    config?.conditions?.some(row => row.kind === "count" && row.surround) ||
    report.conditions?.some(c => c.nearestQualifying?.coverage || c.nearestCoverageMiss?.coverage),
  );
  if (hasSurroundNote) {
    const note = document.createElement("p");
    note.className = "surround-limitation-note";
    note.textContent = "Note: Surround coverage measures a single horizontal slice at Y=64 and can miss biomes at other heights. Cubiomes does not generate interior fortress crossroad pieces, so results shortlist farm candidates without guaranteeing perimeter-free operation.";
    panel.append(note);
  }
  panel.hidden = false;
}

async function inspectConditions(selection, preloadedReport = null) {
  const panel = $("inspection-breakdown");
  const counts = $("inspection-counts");
  counts.hidden = true;
  counts.textContent = "";
  $("qualifying").hidden = true;
  $("inspection-areas").hidden = true;
  $("inspection-areas").replaceChildren();
  panel.hidden = selection.example;
  panel.textContent = "Evaluating conditions…";
  try {
    const { signal } = runController;
    const inspect = () => measure(selection.result, selection.config, signal);
    // A shared request may belong to a sort that was cancelled while inspecting.
    const report = preloadedReport ?? await inspect().catch(error => {
      if (error.name === "AbortError" && !signal.aborted &&
          (state.inspected === selection || selection.result === pinnedMatch)) return inspect();
      throw error;
    });
    if (state.inspected !== selection) {
      if (selection.result === pinnedMatch) updateMatchTools();
      return;
    }
    const primary = report.conditions.find(item => item.kind === "count");
    if (primary) {
      $("qualifying").textContent = primary.qualifyingCount + " / " + primary.minimum + " " +
        structureLabel(primary.structure, primary.minimum);
      $("qualifying").hidden = false;
    }
    counts.textContent = centerSummary(report);
    counts.hidden = !counts.textContent;
    renderAreas(report);
    $("coordinate-plot").__plotUpdateFarmOverlay?.(extractFarmOverlay(report, selection.config));
    $("coordinate-plot").__plotUpdateSurroundOverlay?.(extractSurroundOverlay(report, state.activeSurroundRowIndex));
    if (!selection.example) renderConditionBreakdown(report, selection.config);
    updateMatchTools();
  } catch {
    if (state.inspected === selection) {
      panel.textContent = "Per-condition breakdown unavailable.";
      if (pinnedMatch) $("comparison-detail").textContent = "Comparison unavailable.";
    }
  }
}

let seedCheckController = null;
async function checkSingleSeed() {
  const errorEl = $("check-seed-error");
  errorEl.textContent = "";
  const rawSeed = $("check-seed-input").value.trim();
  if (!/^-?\d+$/.test(rawSeed)) {
    errorEl.textContent = "Enter a signed 64-bit decimal seed (digits with optional leading minus).";
    return;
  }
  let seedBigInt;
  try {
    seedBigInt = BigInt(rawSeed);
  } catch {
    errorEl.textContent = "Enter a signed 64-bit decimal seed.";
    return;
  }
  if (seedBigInt < MIN_SEED || seedBigInt > MAX_SEED) {
    errorEl.textContent = `Seed must be between ${MIN_SEED} and ${MAX_SEED}.`;
    return;
  }
  let config;
  try {
    config = readConfig();
  } catch (error) {
    $("recipe-error").textContent = error.message;
    return;
  }
  $("recipe-error").textContent = "";
  const canonicalSeed = seedBigInt.toString();
  const evaluatedConfig = structuredClone({ ...config, startSeed: canonicalSeed, count: 1 });
  seedCheckController?.abort();
  seedCheckController = new AbortController();
  const { signal } = seedCheckController;
  const button = $("check-seed-button");
  button.disabled = true;
  try {
    const report = await runner.inspectSeed(evaluatedConfig, { signal });
    if (signal.aborted) return;
    const result = {
      seed: report.seed,
      targetX: report.target.x,
      targetZ: report.target.z,
      ...(report.hutGate?.afk
        ? { afkX: report.hutGate.afk[0], afkZ: report.hutGate.afk[1], huts: report.hutGate.huts }
        : {}),
    };
    leaveVerification();
    inspectEntry(result, structuredClone(config), null, {
      focus: true,
      example: false,
      checkedReport: report,
    });
    syncConditionCount();
  } catch (error) {
    if (!signal.aborted) {
      errorEl.textContent = error?.message || "Could not evaluate that seed.";
    }
  } finally {
    if (!signal.aborted) button.disabled = false;
  }
}

function inspectEntry(result, config, button, { focus = true, example = false, checkedReport = null } = {}) {
  if (!result || !config) return;
  state.selectedButton?.setAttribute("aria-pressed", "false");
  state.selectedButton = button;
  button?.setAttribute("aria-pressed", "true");
  state.inspected = { result, config, example, checkedReport };
  const isMissedCheck = Boolean(checkedReport && !checkedReport.matched);
  $("result-inspection-heading").textContent = example
    ? "Example seed"
    : checkedReport
      ? (checkedReport.matched ? "Checked seed · Match" : "Checked seed · Missed")
      : "Selected result";
  $("inspection-back").hidden = example || Boolean(checkedReport);
  $("favorite-selected").hidden = example || isMissedCheck;
  $("share-result").hidden = example || isMissedCheck;
  $("seed-label").textContent = example ? "Example" : "Seed";
  $("inspection-seed").textContent = result.seed;
  const fromFavorites = button?.classList.contains("inspect-favorite");
  $("inspection-back").href = fromFavorites ? "#favorites" : button?.id ? "#" + button.id : "#results";
  $("inspection-back").textContent = fromFavorites ? "Back to favorites" : "Back to selected result";
  $("copy-seed-status").textContent = "";
  const coordStatus = $("copy-coord-status");
  if (coordStatus) coordStatus.textContent = "";
  $("inspection-recipe").textContent = formatRecipeSummary(config) + " — Map starts at Y=64";
  const estimatedSpawn = config.targetKind === "spawn";
  const nether = config.target?.dimension === "nether";
  const targetDetail = $("inspection-target");
  targetDetail.hidden = !estimatedSpawn && !nether;
  if (estimatedSpawn) {
    targetDetail.textContent = `Evaluated target: Estimated spawn. ${spawnEstimateNote}`;
  } else if (nether) {
    targetDetail.textContent = `Nether input (X ${config.target.x}, Z ${config.target.z}). Evaluated Overworld target (X ${result.targetX}, Z ${result.targetZ}).`;
  }
  let targetCoordinates = config.target ? [config.target.x, config.target.z] : [0, 0];
  if (estimatedSpawn || nether) targetCoordinates = [result.targetX, result.targetZ];
  $("minecraft-guide").textContent = "In Minecraft Java " + config.version +
    ", create a Normal world with the exact seed " + result.seed + ". Map height is adjustable. Target biome uses Y=64.";
  state.activeSurroundRowIndex = null;
  const initialReport = checkedReport ?? measurements.get(result)?.report ?? null;
  const slimeOverlay = extractFarmOverlay(initialReport, config);
  const surroundOverlay = extractSurroundOverlay(initialReport, state.activeSurroundRowIndex);
  renderCoordinatePlot(
    $("coordinate-plot"),
    {
      target: targetCoordinates,
      ...(config.mode !== "general" && result.afkX != null && { afk: [result.afkX, result.afkZ], huts: result.huts }),
    },
    {
      seed: result.seed,
      version: config.version,
      recipe: config,
      legendMount: $("inspector-coordinates"),
      sampleBiomes: runner.sampleBiomes,
      sampleStructures: runner.sampleStructures,
      ...slimeOverlay,
      surroundOverlay,
    },
  );
  inspectConditions(state.inspected, initialReport);
  syncInspectionFavoriteButton();
  $("inspection-empty").hidden = true;
  $("inspection-details").hidden = false;
  updateMatchTools();
  if (focus) {
    $("results").dispatchEvent(new Event("preview"));
    saveWorkspace();
    $("tab-inspector").click();
    $("result-inspection-heading").focus();
  }
}

function inspectResult(button) {
  leaveVerification();
  const result = state.results[Number(button.dataset.resultIndex)];
  inspectEntry(result, state.resultConfig, button);
}

function inspectFavorite(button) {
  leaveVerification();
  const fav = state.favorites.find((item) => item.key === button.dataset.favoriteKey);
  if (!fav) return;
  if (location.hash === "#favorites") {
    location.hash = "finder";
    window.addEventListener("hashchange", () => $("result-inspection-heading").focus(), {once: true});
  }
  inspectEntry(fav, fav.recipe, button);
}

async function copySelectedSeed() {
  const inspected = state.inspected;
  if (!inspected) return;
  const { seed } = inspected.result;
  let message = "Seed copied.";
  try {
    await navigator.clipboard.writeText(seed);
  } catch {
    message = "Clipboard unavailable. Select the seed text to copy it.";
  }
  if (state.inspected === inspected) $("copy-seed-status").textContent = message;
}

function updateResultCount() {
  if ($("storage-diagnostics").open) renderDiagnostics();
  $("matches-label").textContent = state.results.length.toLocaleString();
  for (const button of sortButtons) button.disabled = state.results.length < 2;
  const noResults = state.results.length === 0;
  for (const id of ["export-results", "export-results-json", "quick-export-csv", "quick-export-json", "filter-favorites"]) {
    const el = $(id);
    if (el) el.disabled = noResults;
  }
  applyResultFilters();
}

function showSearchStatus(notice, resultsStatus, emptyTitle, emptyDetail) {
  state.lastStatus = { notice, resultsStatus, emptyTitle, emptyDetail };
  $("engine-notice").textContent = notice;
  $("results-status").textContent = resultsStatus;
  $("empty-title").textContent = emptyTitle;
  $("empty-detail").textContent = emptyDetail;
  applyResultFilters();
}

function previousMatches() {
  return state.sessions.items.find(item => item.id !== state.currentSessionId && item.results.length);
}

function radiusField() {
  return $("condition-rows").querySelector('[data-key="radius"]:enabled') ||
    ($("mode").value === "general" ? null : $("spawn-radius"));
}

$("edit-radius").onclick = () => {
  $("recipe-editor").open = true;
  radiusField()?.focus();
};
$("edit-range").onclick = () => {
  $("advanced-settings").open = true;
  $("seed-count").focus();
};
$("reopen-session").onclick = () => {
  restoreSession(previousMatches());
  const target = $("view-matches").getClientRects().length ? $("view-matches") : $("expand-results");
  target.focus();
};
$("view-matches").onclick = () => {
  $("results").dispatchEvent(new Event("expanded"));
  const first = $("results-body").querySelector("tr:not([hidden]) .inspect-result");
  const destination = first || $("match-query");
  destination.focus();
  destination.scrollIntoView({block: "center"});
};

function syncSearchButtons() {
  $("reset-sessions").disabled = state.running;
  renderDiagnostics();
  const complete = !state.running && state.lastStatus.resultsStatus === "Search complete";
  $("view-matches").hidden = !complete || !state.results.length;
  $("search-recovery").hidden = !complete || state.results.length > 0;
  $("reopen-session").hidden = !previousMatches();
  const toggle = $("toggle-search");
  const search = $("start-search");
  const focused = document.activeElement;
  $("reset-search").disabled = state.running;
  $("results").setAttribute("aria-busy", String(state.running));
  for (const region of [$("result-count").parentElement]) {
    region.setAttribute("aria-live", state.running ? "off" : "polite");
  }
  toggle.hidden = state.job === null;
  toggle.setAttribute("aria-disabled", String(state.stopping));
  toggle.textContent = state.stopping ? "Stopping…" : state.running ? "Stop" : "Continue";
  if (toggle.hidden && focused === toggle) search.focus();
  renderSavedSessions();
}

function clearResults(config) {
  cancelVerification();
  $("share-result").hidden = true;
  const focus = document.activeElement;
  const focusWasInResults = strip.contains(focus) || $("results-body").contains(focus) ||
    $("inspection-details").contains(focus);
  state.results = [];
  state.resultConfig = config;
  if (config) state.lastRun = structuredClone(config);
  state.selectedButton = null;
  pinnedMatch = null;
  specimens = new WeakMap();
  cardObserver.disconnect();
  pendingCards.clear();
  strip.replaceChildren();
  $("results-body").replaceChildren();
  $("copy-visible-status").textContent = "";
  configureMetrics(config);
  setLedgerSort(null);
  $("match-query").value = "";
  $("distance-header").hidden = config?.mode === "general";
  $("results-table-wrap").classList.toggle("general-ledger", config?.mode === "general");
  $("results").dispatchEvent(new Event("preview"));
  runController.abort();
  runController = new AbortController();
  measurements = new WeakMap();
  state.inspected = null;
  $("outside-filter").hidden = true;
  $("tab-recipe").click();
  $("result-inspection-heading").textContent = "Selected result";
  state.filterResultsFavorites = false;
  disposeCoordinatePlot($("coordinate-plot"));
  $("coordinate-plot").replaceChildren();
  $("inspection-seed").textContent = "—";
  $("seed-label").textContent = "Seed";
  $("inspection-details").hidden = true;
  $("inspection-empty").hidden = false;
  syncInspectionFavoriteButton();
  setProgress(0, 0);
  $("rate-label").textContent = "Waiting to start";
  updateResultCount();
  syncModeLabel();
  if (focusWasInResults) $(state.running ? "toggle-search" : "start-search").focus();
}

function reset({ clearActivePointer = true } = {}) {
  if (state.running) return;
  state.job = null;
  state.currentSessionId = null;
  if (clearActivePointer && state.sessions.activeId !== null) {
    state.sessions.activeId = null;
    saveSessionsStore();
  }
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

function showTimeLimitStatus(job) {
  showSearchStatus(
    `Search complete in ${job.elapsedSeconds.toFixed(2)}s. Reached time limit of ${job.config.maxTimeSeconds}s after scanning ${job.scanned.toLocaleString()} of ${job.config.count.toLocaleString()} seeds.`,
    "Search complete",
    "No matches found",
    "The scan reached its time limit before finding a confirmed match."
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

  cancelVerification();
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

function currentJobElapsed(job) {
  if (!job) return 0;
  if (state.activeRunTiming?.job === job) {
    return Math.max(
      job.elapsedSeconds,
      state.activeRunTiming.elapsedAtStart + (performance.now() - state.activeRunTiming.startedAt) / 1000,
    );
  }
  return job.elapsedSeconds;
}

function finishCappedSearch(job, completionReason) {
  job.targetMaxResults = job.budgetStart = null;
  job.elapsedSeconds = currentJobElapsed(job);
  persistCurrentSession({ status: "complete", completionReason, force: true });
  if (job.scanned >= job.config.count) state.job = null;
}

async function runSearch() {
  const job = state.job;
  let limitReached = false;
  let timeLimitReached = false;
  let timeLimitTimer = null;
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
  let runStartedAt = performance.now();
  let elapsedAtRunStart = job.elapsedSeconds;

  const clearTimeLimitTimer = () => {
    if (timeLimitTimer !== null) {
      clearTimeout(timeLimitTimer);
      timeLimitTimer = null;
    }
  };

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
      state.currentSessionId = job.id;
      clearResults(job.config);
      saveWorkspace();
      persistCurrentSession({ status: "running", force: true, scannedOverride: 0, elapsedOverride: 0 });
    } else {
      state.currentSessionId = job.id;
    }
    if (!state.stopping) {
      showSearchStatus(
        `Scanning ${job.config.count.toLocaleString()} seeds with ${runner.engineName}…`,
        "Search in progress",
        "No matches so far",
        "Matching seeds will appear as the local search engine reports them."
      );
    }

    runStartedAt = performance.now();
    elapsedAtRunStart = job.elapsedSeconds;
    state.activeRunTiming = { job, startedAt: runStartedAt, elapsedAtStart: elapsedAtRunStart };
    job.targetMaxResults ??= state.results.length + job.config.maxResults;
    job.budgetStart ??= elapsedAtRunStart;
    job.runTimeBudgetSeconds = job.config.maxTimeSeconds;
    const maxTimeSeconds = job.runTimeBudgetSeconds;
    if (maxTimeSeconds > 0) {
      const remainingMs = Math.max(0, (maxTimeSeconds - (elapsedAtRunStart - job.budgetStart)) * 1000);
      timeLimitTimer = setTimeout(() => {
        if (!isCurrent()) return;
        timeLimitReached = true;
        pauseController.abort("time_limit");
      }, remainingMs);
    }

    const outcome = await runner.run(job, {
      pauseSignal,
      cancelSignal,
      onProgress(batch) {
        if (!isCurrent()) return;
        job.scanned = batch.scanned;
        if (job.config.maxResults > 0) {
          const remaining = Math.max(0, job.targetMaxResults - state.results.length);
          const toAppend = remaining < batch.results.length ? batch.results.slice(0, remaining) : batch.results;
          if (toAppend.length && toAppend.length < batch.results.length) {
            const lastKept = toAppend.at(-1);
            job.scanned = Math.min(job.config.count, Number(BigInt(lastKept.seed) - BigInt(job.config.startSeed) + 1n));
            job.needsRestart = true;
          }
          appendResults(toAppend);
        } else {
          appendResults(batch.results);
        }
        job.elapsedSeconds += batch.elapsedSeconds;
        setProgress(job.scanned, batch.requested, job.elapsedSeconds ? job.scanned / job.elapsedSeconds : null);
        if (job.config.maxResults > 0 && state.results.length >= job.targetMaxResults) {
          limitReached = true;
          clearTimeLimitTimer();
          cancelController.abort("limit");
          return;
        }
        const wallElapsed = elapsedAtRunStart + (performance.now() - runStartedAt) / 1000;
        if (batch.nextSeed !== null && maxTimeSeconds > 0 &&
            Math.max(job.elapsedSeconds, wallElapsed) - job.budgetStart >= maxTimeSeconds) {
          timeLimitReached = true;
          clearTimeLimitTimer();
          pauseController.abort("time_limit");
          return;
        }
        persistCurrentSession({ status: "running", force: false });
      },
    });
    clearTimeLimitTimer();
    if (!isCurrent()) return;
    if (limitReached) {
      finishCappedSearch(job, "max_results");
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
      persistCurrentSession({
        status: "complete",
        completionReason: "range",
        force: true,
        scannedOverride: job.scanned,
        elapsedOverride: job.elapsedSeconds,
      });
      showSearchStatus(
        `Search complete in ${job.elapsedSeconds.toFixed(2)}s. ${matches.toLocaleString()} confirmed match${matches === 1 ? "" : "es"} found.`,
        "Search complete",
        "No matches found",
        "The full seed range was scanned without a confirmed match."
      );
      return;
    }
    if (timeLimitReached) {
      finishCappedSearch(job, "max_time");
      showTimeLimitStatus(job);
      return;
    }
    job.elapsedSeconds = currentJobElapsed(job);
    persistCurrentSession({ status: "paused", force: true, elapsedOverride: job.elapsedSeconds });
    showPausedStatus(job);
  } catch (error) {
    clearTimeLimitTimer();
    if (!isCurrent()) return;
    if (limitReached) {
      finishCappedSearch(job, "max_results");
      showSearchStatus(
        `Search complete in ${job.elapsedSeconds.toFixed(2)}s. Reached limit of ${state.results.length.toLocaleString()} confirmed match${state.results.length === 1 ? "" : "es"} after scanning ${job.scanned.toLocaleString()} seeds.`,
        "Search complete",
        "No matches found",
        "The full seed range was scanned without a confirmed match."
      );
      return;
    }
    if (timeLimitReached) {
      finishCappedSearch(job, "max_time");
      showTimeLimitStatus(job);
      return;
    }
    if (pauseSignal.aborted || cancelSignal.aborted) {
      job.elapsedSeconds = currentJobElapsed(job);
      if (job.started) persistCurrentSession({ status: "paused", force: true, elapsedOverride: job.elapsedSeconds });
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
      job.elapsedSeconds = currentJobElapsed(job);
      state.job = null;
      persistCurrentSession({
        status: "paused",
        force: true,
        scannedOverride: job.scanned,
        elapsedOverride: job.elapsedSeconds,
      });
      const message = error.status === 409 ? "The local engine can no longer resume this search." : reason;
      showSearchStatus(
        `${message} Start a new search to try again.`,
        "Search ended early",
        "No confirmed matches",
        "The search ended before the full seed range was scanned."
      );
    } else {
      job.elapsedSeconds = currentJobElapsed(job);
      persistCurrentSession({ status: "paused", force: true, elapsedOverride: job.elapsedSeconds });
      showSearchStatus(
        `${reason} Select Continue to retry.`,
        "Search interrupted",
        "No matches so far",
        "Select Continue to retry the search from the last confirmed progress."
      );
    }
  } finally {
    clearTimeLimitTimer();
    if (isCurrent()) {
      state.activeRunTiming = null;
      state.running = false;
      state.stopping = false;
      state.pauseController = null;
      state.cancelController = null;
      syncSearchButtons();
      if (!state.inspected && state.results.length) {
        inspectEntry(state.results[0], state.resultConfig, $("inspect-seed-0"), { focus: false });
        saveWorkspace();
      }
      sampleCards();
    }
  }
}

function resultLocation(config, result) {
  const { seed, targetX, targetZ, afkX, afkZ } = result;
  return config.mode === "general" ? { seed, x: targetX, z: targetZ } : { seed, x: afkX, z: afkZ };
}

function buildShareUrl(config, result) {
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
  if (config.mode !== "general") {
    params.set("spawn_radius", String(config.spawnRadius));
    params.set("hut_radius", String(config.hutRadius));
  }
  if (config.targetKind === "spawn") {
    params.set("target", "estimated_spawn");
  } else if (config.target) {
    params.set("target_x", String(config.target.x));
    params.set("target_z", String(config.target.z));
    if (config.target.dimension === "nether") params.set("target_dimension", "nether");
  }
  if (config.centerBiome) params.set("center_biome", config.centerBiome);
  params.set("threads", config.threads);
  params.set("conditions_v1", JSON.stringify(config.conditions));
  if (config.maxResults) params.set("max_results", String(config.maxResults));
  if (config.maxTimeSeconds) params.set("max_time", String(config.maxTimeSeconds));
  if (result) params.set("result_v1", JSON.stringify(resultLocation(config, result)));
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
  return copyShareLink(config);
}

async function copyShareLink(config, result) {
  const url = buildShareUrl(config, result);
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText(url);
    $(result ? "copy-seed-status" : "engine-notice").textContent =
      result ? "Result link copied to clipboard." : "Recipe link copied to clipboard.";
  } catch {
    const field = $("manual-share");
    field.value = url;
    field.hidden = false;
    $("share-dialog").showModal();
    field.select();
  }
}

function hasUrlRecipeParams() {
  const params = new URLSearchParams(window.location.search);
  return [...params.keys()].some(key => URL_RECIPE_PARAMS.includes(key) || key.startsWith("conditions"));
}

function parseLinkedResult(params) {
  const required = ["mode", "version", "start_seed", "count", "threads", "conditions_v1"];
  if (params.get("mode") !== "general") required.push("spawn_radius", "hut_radius");
  if (required.some(key => !params.get(key)?.trim())) throw new Error("Incomplete result recipe.");
  for (const key of ["count", "max_results", "max_time"]) {
    if (params.has(key) && !/^[0-9]+$/.test(params.get(key))) throw new Error("Invalid " + key + ".");
  }
  const json = params.get("result_v1");
  let result;
  try {
    result = JSON.parse(json);
  } catch {
    throw new Error("Invalid result JSON.");
  }
  // Count key tokens before last-key-wins parsing can conceal escaped duplicates.
  if (!result || Object.keys(result).length !== 3 || json.match(/"(?:[^"\\]|\\.)*"\s*:/g)?.length !== 3 ||
      !isSigned64Decimal(result.seed) || !Number.isFinite(result.x) || !Number.isFinite(result.z)) {
    throw new Error("Expected a signed decimal seed and finite X and Z coordinates without duplicate fields.");
  }
  return result;
}

let verification;
function cancelVerification() {
  verification?.abort();
  verification = null;
  $("retry-verification").hidden = true;
  $("retry-verification").onclick = null;
}

function leaveVerification() {
  if (!verification) return;
  cancelVerification();
  showSearchStatus("Linked seed verification canceled.", "Verification canceled", "", "");
}
window.addEventListener("hashchange", leaveVerification);
$("phone-tabs").addEventListener("click", leaveVerification);

async function verifyResult(config, expected) {
  cancelVerification();
  const seed = BigInt(expected.seed);
  const start = BigInt(config.startSeed);
  if (seed < start || seed >= start + BigInt(config.count)) {
    const message = "The linked seed is outside the recipe's search range.";
    showSearchStatus(message, "Verification failed", "Invalid result", message);
    return;
  }
  const controller = new AbortController();
  verification = controller;
  const cancelSignal = controller.signal;
  showSearchStatus("Verifying linked seed " + expected.seed + "...", "Verifying result", "Checking one world", "");
  let match;
  try {
    match = await runner.verifySeed({ ...config, startSeed: expected.seed }, { signal: cancelSignal });
    if (cancelSignal.aborted) return;
  } catch (error) {
    if (cancelSignal.aborted) return;
    verification = null;
    const message = error.unreachable ? runner.unreachableMessage : error.message;
    showSearchStatus("Could not verify this result. " + message, "Verification failed", "Result unavailable", message);
    $("retry-verification").hidden = false;
    $("retry-verification").onclick = () => verifyResult(config, expected);
    return;
  }
  verification = null;
  const actual = match && resultLocation(config, match);
  if (!actual || actual.x !== expected.x || actual.z !== expected.z) {
    const message = actual ? "The linked coordinates disagree with the evaluated world." :
      "The linked seed does not match this recipe.";
    showSearchStatus(message, "Verification failed", "Invalid result", message);
    return;
  }
  clearResults(config);
  appendResults([match]);
  inspectEntry(match, config, $("inspect-seed-0"), { focus: false });
  showSearchStatus("Verified linked seed " + match.seed + ".", "Verified result", "", "");
  $("tab-inspector").click();
}

function hydrateFromUrl() {
  const params = new URLSearchParams(window.location.search);
  for (const key of params.keys()) {
    if (key.startsWith("conditions") && key !== "conditions_v1") throw new Error("Unsupported conditions version.");
    if (URL_RECIPE_PARAMS.includes(key) && params.getAll(key).length > 1) throw new Error("Duplicate recipe parameter.");
  }
  const expected = params.has("result_v1") ? parseLinkedResult(params) : null;
  const custom = params.has("target_x") || params.has("target_z") || params.has("target_dimension");
  if (params.has("target") && (params.get("target") !== "estimated_spawn" || custom)) {
    throw new Error("Invalid or conflicting target settings.");
  }
  if (custom && (!["target_x", "target_z"].every(key => params.get(key)?.trim() && Number.isFinite(Number(params.get(key)))) ||
      !["overworld", "nether"].includes(params.get("target_dimension") ?? "overworld"))) {
    throw new Error("Custom targets require both coordinates and a supported dimension.");
  }
  const version = params.get("version");
  if (version !== null && !["1.21.1", "1.21.4", "1.21.5", "26.2", "26.3", "26.4"].includes(version)) throw new Error("Unsupported Java version.");
  if (params.has("mode") && !["general","double","quad"].includes(params.get("mode"))) throw new Error("Unsupported mode.");
  const legacy = {};
  for (const [param, key] of Object.entries(legacyParams)) {
    if (!params.has(param)) continue;
    if (params.has("conditions_v1")) throw new Error("Cannot mix legacy filters and conditions.");
    const value = params.get(param);
    if (!value || (!/[Bb]iome$|[Ss]tructure$/.test(key) && !/^[1-9][0-9]*$/.test(value))) {
      throw new Error("Invalid legacy filter " + param + ".");
    }
    legacy[key] = /[Bb]iome$|[Ss]tructure$/.test(key) ? value : Number(value);
  }
  setRows(parseConditionsV1(params.get("conditions_v1") ?? JSON.stringify(legacyRows(legacy)), version ?? $("version").value));
  if (["1.21.1", "1.21.4", "1.21.5", "26.2", "26.3", "26.4"].includes(version)) $("version").value = version;
  const mode = params.get("mode");
  if (["general", "double", "quad"].includes(mode)) $("mode").value = mode;
  if (mode === "general" && ["spawn_radius", "hut_radius", "center_biome"].some((key) => params.has(key))) {
    $("mode").dataset.invalidRecipe = "true";
    $("recipe-error").textContent = "General links cannot include hut fields. Change search mode to reset.";
  }
  if (params.has("threads")) $("threads").value = params.get("threads");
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
    ["center_biome", "center-biome"],
    ["max_results", "max-results"],
    ["max_time", "max-time"],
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
  syncDefaultSeedCount();
  revealAdvancedSettings();
  syncTargetLabel();
  syncModeLabel();
  if (expected) verifyResult(readConfig(), expected);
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
$("mode").addEventListener("change", () => {
  delete $("mode").dataset.invalidRecipe;
  if (!state.linkError) $("recipe-error").textContent = "";
  syncModeLabel();
  syncDefaultSeedCount();
});
for (const [kind, button] of Object.entries(targetButtons)) {
  button.addEventListener("click", () => { selectTarget(kind); customDraft(); });
}
$("target-spawn-hint").textContent = `${spawnEstimateNote} Estimated spawn searches take longer.`;
$("seed-count").addEventListener("input", () => { state.seedCountEdited = true; });
$("target-dimension").addEventListener("change", syncTargetLabel);
$("target-x").addEventListener("input", syncTargetLabel);
$("target-z").addEventListener("input", syncTargetLabel);
$("search-form").addEventListener("input", event => {
  if (event.target === $("preset")) return;
  if (event.target.closest("#condition-rows, #mode, #target-coordinates")) customDraft();
  else syncConditionCount();
});
const goals = ["villages", "double", "quad", "custom"];
const villageRule = {kind: "count", structure: "village", minimum: 3, radius: 1024};

function chooseGoal(goal) {
  const villages = goal === "villages";
  const huts = goal === "double" || goal === "quad";
  $("mode").value = huts ? goal : "general";
  delete $("mode").dataset.invalidRecipe;
  if (huts) {
    $("spawn-radius").value = "512";
    $("hut-radius").value = "128";
    $("center-biome").value = "";
  }
  selectTarget(huts ? "origin" : "spawn");
  setRows(villages ? [villageRule] : []);
  if (goal === "custom") $("recipe-editor").open = true;
  syncModeLabel();

  if (state.lastRun || state.job || (state.inspected && !state.inspected.example)) return;
  if (!villages && goal !== "double") {
    clearResults(null);
    return;
  }
  // Verified examples stay independent of the editable range and Java version.
  const example = {
    version: "1.21.4", mode: $("mode").value, targetKind: state.targetKind, target: null,
    startSeed: "0", count: 10000, spawnRadius: 512, hutRadius: 128, centerBiome: "",
    threads: Number($("threads").value), conditions: villages ? [villageRule] : [],
    maxResults: 0, maxTimeSeconds: 0,
  };
  inspectEntry(villages ? { seed: "2", targetX: -24, targetZ: 8 } : {
    seed: "2120", afkX: -96, afkZ: -360, huts: [[-200, -392], [8, -328]],
  }, example, null, { focus: false, example: true });
}

for (const goal of goals) $("goal-" + goal).onclick = () => chooseGoal(goal);
$("preset").addEventListener("change", () => chooseGoal($("preset").value));
$("add-row").onclick = () => {
  addRow({kind: $("row-kind").value}, true);
  customDraft();
};
$("clear-conditions").onclick = () => {
  setRows([]);
  customDraft();
};
$("restore-run").onclick = () => {
  const base = evaluatedBaseline();
  if (base) applyConfigToForm(base);
};
$("check-seed-button").addEventListener("click", checkSingleSeed);
$("check-seed-input").addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    checkSingleSeed();
  }
});
$("search-form").addEventListener("submit", startSearch);
$("toggle-search").addEventListener("click", toggleSearch);
$("reset-search").addEventListener("click", () => reset({ clearActivePointer: true }));
$("share-recipe").addEventListener("click", shareRecipe);
$("share-result").addEventListener("click", () => {
  const selection = state.inspected;
  if (selection && !selection.example) copyShareLink(selection.config, selection.result);
});
$("results-body").addEventListener("click", (event) => {
  const favorite = event.target.closest(".favorite-result");
  if (favorite) {
    const result = state.results[Number(favorite.dataset.resultIndex)];
    toggleFavorite(result, state.resultConfig);
    return;
  }
  const inspect = event.target.closest(".inspect-result");
  if (inspect) inspectResult(inspect);
});
$("filter-favorites").addEventListener("click", () => {
  state.filterResultsFavorites = !state.filterResultsFavorites;
  applyResultFilters();
});
$("copy-seed").addEventListener("click", copySelectedSeed);
$("favorite-selected").addEventListener("click", () => {
  if (!state.inspected) return;
  toggleFavorite(state.inspected.result, state.inspected.config);
});
function exportResults(format) {
  if (!state.results.length) return;
  const config = state.resultConfig;
  const general = config.mode === "general";
  const summary = formatRecipeSummary(config);
  let body;
  let type;
  let ext;
  if (format === "json") {
    const payload = {
      version: config.version,
      mode: config.mode,
      targetKind: config.targetKind,
      recipe: summary,
      results: state.results.map((r) => general
        ? { seed: r.seed, targetX: r.targetX, targetZ: r.targetZ, ...(r.distance != null && { distance: r.distance }) }
        : { seed: r.seed, afkX: r.afkX, afkZ: r.afkZ, huts: r.huts, ...(r.distance != null && { distance: r.distance }) }),
    };
    body = JSON.stringify(payload, null, 2);
    type = "application/json";
    ext = "json";
  } else {
    const recipeColumn = config.conditions.length ? `,"${summary.replaceAll('"', '""')}"` : "";
    body = general
      ? ["seed,target_x,target_z,recipe", ...state.results.map((r) =>
        `${r.seed},${r.targetX},${r.targetZ},"${summary.replaceAll('"', '""')}"`)].join("\n")
      : ["seed,afk_x,afk_z,huts" + (recipeColumn ? ",recipe" : ""), ...state.results.map((r) => `${r.seed},${r.afkX},${r.afkZ},"${r.huts.join(";")}"${recipeColumn}`)].join("\n");
    type = "text/csv";
    ext = "csv";
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([body], { type }));
  link.download = general ? `general-results.${ext}` : `${config.mode}-hut-results.${ext}`;
  link.click();
  URL.revokeObjectURL(link.href);
}
$("export-results").addEventListener("click", () => exportResults("csv"));
$("export-results-json").addEventListener("click", () => exportResults("json"));
$("quick-export-csv").addEventListener("click", () => exportResults("csv"));
$("quick-export-json").addEventListener("click", () => exportResults("json"));
$("favorites-filter").addEventListener("input", renderFavorites);
$("favorites-body").addEventListener("click", (event) => {
  const inspect = event.target.closest(".inspect-favorite");
  if (inspect) {
    inspectFavorite(inspect);
    return;
  }
  const remove = event.target.closest(".remove-favorite");
  if (remove) removeFavoriteByKey(remove.dataset.favoriteKey);
});
$("copy-favorites").addEventListener("click", copyFavoriteSeeds);
$("export-favorites").addEventListener("click", exportFavoritesCsv);
$("clear-favorites").addEventListener("click", clearFavorites);
$("sessions-list").addEventListener("click", (event) => {
  const load = event.target.closest(".load-session");
  if (load) {
    const session = state.sessions.items.find((item) => item.id === load.dataset.sessionId);
    if (session) {
      restoreSession(session, { fromLoad: false });
      if ($("sessions")?.open) $("sessions").close();
    }
    return;
  }
  const remove = event.target.closest(".delete-session");
  if (remove) deleteSavedSession(remove.dataset.sessionId);
});
$("clear-sessions").addEventListener("click", clearSavedSessions);
window.addEventListener("pagehide", () => {
  if (state.job?.started && state.running) {
    state.job.elapsedSeconds = currentJobElapsed(state.job);
    persistCurrentSession({ status: "paused", force: true, elapsedOverride: state.job.elapsedSeconds });
  }
});

// Sessions own the ledger. Only keep a reference to the selected row, and
// never replace a usable draft with a partially edited condition.
let lastValidDraft = null;
function saveWorkspace() {
  try {
    lastValidDraft = readConfig();
  } catch {
    if (!lastValidDraft) return;
  }
  writeStorage(WORKSPACE_KEY, {
    draft: lastValidDraft,
    sessionId: state.currentSessionId,
    seed: state.selectedButton?.classList.contains("inspect-result") ? state.inspected.result.seed : null,
  });
}

function restoreWorkspace(saved, draft) {
  const session = state.sessions.items.find(item => item.id === state.sessions.activeId);
  if (session) restoreSession(session, {
    fromLoad: true,
    selectedSeed: draft && saved.sessionId === session.id ? saved.seed : undefined,
  });
  else reset({ clearActivePointer: false });

  if (draft && saved.sessionId === state.currentSessionId) {
    lastValidDraft = draft;
    applyConfigToForm(draft);
    return;
  }
  if (session) return;

  state.seedCountEdited = true;
  $("seed-count").value = "10000";
  chooseGoal("villages");
}

const savedWorkspace = readStorage(WORKSPACE_KEY);
const savedDraft = sanitizeConfig(savedWorkspace?.draft);
if (savedWorkspace !== null && !savedDraft) protectStorage(WORKSPACE_KEY);
state.favorites = loadFavorites();
state.sessions = loadSessions();
renderFavorites();
renderSavedSessions();

if (hasUrlRecipeParams()) {
  reset({ clearActivePointer: false });
  try {
    hydrateFromUrl();
  } catch (error) {
    $("engine-notice").textContent = error.message;
    state.linkError = error.message + " Clear conditions to start over.";
    $("recipe-error").textContent = state.linkError;
  }
} else {
  restoreWorkspace(savedWorkspace, savedDraft);
}
renderDiagnostics();

$("version").addEventListener("change", () => {
  syncConditionCount();
  saveWorkspace();
});
$("search-form").addEventListener("input", saveWorkspace);
$("search-form").addEventListener("change", saveWorkspace);
$("search-form").addEventListener("click", event => {
  if (event.target.closest("button[type=button]")) saveWorkspace();
});
