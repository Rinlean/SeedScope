import { disposeCoordinatePlot, renderCoordinatePlot } from "./coordinate-plot.mjs";
import { selectRunner } from "./search-runner.mjs";

const $ = (id) => document.getElementById(id);
const targetButtons = { spawn: $("target-spawn"), origin: $("target-origin"), custom: $("target-custom") };
const spawnEstimateNote = "The estimate uses the climate-selected chunk center. Actual spawn depends on terrain.";
const biomeName = /^[a-z][a-z0-9_]*$/;
const MIN_SEED = -(2n ** 63n);
const MAX_SEED = 2n ** 63n - 1n;
const FAVORITES_STORAGE_KEY = "seedscope.favorites.v1";
const SESSIONS_STORAGE_KEY = "seedscope.sessions.v1";
const MAX_SAVED_SESSIONS = 8;
const SESSION_SAVE_INTERVAL_MS = 500;
const URL_RECIPE_PARAMS = [
  "version", "mode", "start_seed", "count", "spawn_radius", "hut_radius",
  "target", "target_x", "target_z", "target_dimension",
  "target_biome", "center_biome", "nearby_biome", "nearby_biome_radius",
  "min_villages", "village_radius", "structure", "min_structures", "structure_radius",
  "cluster_structure", "cluster_count", "cluster_radius", "cluster_search_radius",
  "min_biomes", "biome_diversity_radius", "max_results", "max_time",
];

const state = {
  results: [], job: null, running: false, stopping: false, resultConfig: null,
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

function readStorage(key) {
  try {
    const raw = window.localStorage?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage?.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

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

function sanitizeConfig(raw) {
  if (!raw || typeof raw !== "object") return null;
  const general = raw.mode === "general";
  if (!general && raw.mode !== "double" && raw.mode !== "quad") return null;
  if (raw.version !== "1.21.1" && raw.version !== "1.21.4") return null;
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
  const targetBiome = typeof raw.targetBiome === "string" && biomeName.test(raw.targetBiome) ? raw.targetBiome : "";
  const centerBiome = typeof raw.centerBiome === "string" && biomeName.test(raw.centerBiome) ? raw.centerBiome : "";
  const hasNearby = typeof raw.nearbyBiome === "string" && biomeName.test(raw.nearbyBiome) &&
    Number.isSafeInteger(raw.nearbyRadius) && raw.nearbyRadius >= 1 && raw.nearbyRadius <= 128;
  const hasVillages = Number.isSafeInteger(raw.minVillages) && raw.minVillages >= 1 && raw.minVillages <= 256 &&
    Number.isSafeInteger(raw.villageRadius) && raw.villageRadius >= 1 && raw.villageRadius <= 4096;
  const hasStructure = ["village", "igloo", "pillager_outpost"].includes(raw.structure) &&
    Number.isSafeInteger(raw.minStructures) && raw.minStructures >= 1 && raw.minStructures <= 256 &&
    Number.isSafeInteger(raw.structureRadius) && raw.structureRadius >= 1 && raw.structureRadius <= 4096;
  const hasCluster = ["village", "igloo", "pillager_outpost"].includes(raw.clusterStructure) &&
    Number.isSafeInteger(raw.clusterCount) && raw.clusterCount >= 2 && raw.clusterCount <= 32 &&
    Number.isSafeInteger(raw.clusterRadius) && raw.clusterRadius >= 1 && raw.clusterRadius <= 4096 &&
    Number.isSafeInteger(raw.clusterSearchRadius) && raw.clusterSearchRadius >= 1 && raw.clusterSearchRadius <= 4096;
  const hasDiversity = Number.isSafeInteger(raw.minBiomes) && raw.minBiomes >= 2 && raw.minBiomes <= 32 &&
    Number.isSafeInteger(raw.biomeDiversityRadius) && raw.biomeDiversityRadius >= 1 && raw.biomeDiversityRadius <= 128;

  if (general) {
    if (!(targetBiome || hasNearby || hasVillages || hasStructure || hasCluster || hasDiversity)) return null;
    // Restoring a partial condition must never silently broaden a saved search.
    if (raw.targetBiome && !targetBiome) return null;
    if ((raw.nearbyBiome || raw.nearbyRadius) && !hasNearby) return null;
    if ((raw.minVillages || raw.villageRadius) && !hasVillages) return null;
    if ((raw.structure || raw.minStructures || raw.structureRadius) && !hasStructure) return null;
    if ((raw.clusterStructure || raw.clusterCount || raw.clusterRadius || raw.clusterSearchRadius) && !hasCluster) return null;
    if ((raw.minBiomes || raw.biomeDiversityRadius) && !hasDiversity) return null;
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
    targetBiome,
    nearbyBiome: hasNearby ? raw.nearbyBiome : "",
    nearbyRadius: hasNearby ? raw.nearbyRadius : 0,
    minVillages: hasVillages ? raw.minVillages : 0,
    villageRadius: hasVillages ? raw.villageRadius : 0,
    structure: hasStructure ? raw.structure : "",
    minStructures: hasStructure ? raw.minStructures : 0,
    structureRadius: hasStructure ? raw.structureRadius : 0,
    clusterStructure: hasCluster ? raw.clusterStructure : "",
    clusterCount: hasCluster ? raw.clusterCount : 0,
    clusterRadius: hasCluster ? raw.clusterRadius : 0,
    clusterSearchRadius: hasCluster ? raw.clusterSearchRadius : 0,
    minBiomes: hasDiversity ? raw.minBiomes : 0,
    biomeDiversityRadius: hasDiversity ? raw.biomeDiversityRadius : 0,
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

  const targetBiome = $("target-biome").value.trim();
  if (targetBiome && !biomeName.test(targetBiome)) {
    throw new Error("Enter a lowercase target biome name such as ocean or dark_forest.");
  }
  const centerBiome = general ? "" : $("center-biome").value.trim();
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

  const clusterStructure = $("cluster-structure").value;
  if (!["", "village", "igloo", "pillager_outpost"].includes(clusterStructure)) {
    throw new Error("Select a valid Overworld structure type for the cluster.");
  }
  const clusterCountInput = $("cluster-count");
  const clusterCountText = clusterCountInput.value.trim();
  const clusterCount = Number(clusterCountText);
  if (clusterCountInput.validity.badInput ||
      (clusterCountText && (!/^[0-9]+$/.test(clusterCountText) || clusterCount < 2 || clusterCount > 32))) {
    throw new Error("Enter a cluster count from 2 to 32.");
  }
  const clusterRadiusInput = $("cluster-radius");
  const clusterRadiusText = clusterRadiusInput.value.trim();
  const clusterRadius = Number(clusterRadiusText);
  if (clusterRadiusInput.validity.badInput ||
      (clusterRadiusText && (!/^[0-9]+$/.test(clusterRadiusText) || clusterRadius < 1 || clusterRadius > 4096))) {
    throw new Error("Enter a cluster radius from 1 to 4096 whole blocks.");
  }
  const clusterSearchRadiusInput = $("cluster-search-radius");
  const clusterSearchRadiusText = clusterSearchRadiusInput.value.trim();
  const clusterSearchRadius = Number(clusterSearchRadiusText);
  if (clusterSearchRadiusInput.validity.badInput ||
      (clusterSearchRadiusText && (!/^[0-9]+$/.test(clusterSearchRadiusText) || clusterSearchRadius < 1 || clusterSearchRadius > 4096))) {
    throw new Error("Enter a cluster search radius from 1 to 4096 whole blocks.");
  }
  if ((clusterStructure || clusterCountText || clusterRadiusText || clusterSearchRadiusText) &&
      (!clusterStructure || !clusterCountText || !clusterRadiusText || !clusterSearchRadiusText)) {
    throw new Error("Select a cluster structure and enter count, cluster radius, and search radius.");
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

  if (general && !(targetBiome || nearbyBiome || minVillages || structure || clusterStructure || minBiomes)) {
    throw new Error("General searches need at least one biome or structure condition.");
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
    targetBiome,
    nearbyBiome,
    nearbyRadius,
    minVillages: minVillagesText ? minVillages : 0,
    villageRadius: villageRadiusText ? villageRadius : 0,
    structure,
    minStructures: structure ? minStructures : 0,
    structureRadius: structure ? structureRadius : 0,
    clusterStructure,
    clusterCount: clusterStructure ? clusterCount : 0,
    clusterRadius: clusterStructure ? clusterRadius : 0,
    clusterSearchRadius: clusterStructure ? clusterSearchRadius : 0,
    minBiomes: minBiomesText ? minBiomes : 0,
    biomeDiversityRadius: biomeDiversityRadiusText ? biomeDiversityRadius : 0,
  };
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
  $("target-biome").value = config.targetBiome || "";
  $("center-biome").value = config.centerBiome || "";
  $("nearby-biome").value = config.nearbyBiome || "";
  $("nearby-biome-radius").value = config.nearbyBiome ? String(config.nearbyRadius) : "";
  $("min-villages").value = config.minVillages ? String(config.minVillages) : "";
  $("village-radius").value = config.minVillages ? String(config.villageRadius) : "";
  $("structure-type").value = config.structure || "";
  $("min-structures").value = config.structure ? String(config.minStructures) : "";
  $("structure-radius").value = config.structure ? String(config.structureRadius) : "";
  $("cluster-structure").value = config.clusterStructure || "";
  $("cluster-count").value = config.clusterStructure ? String(config.clusterCount) : "";
  $("cluster-radius").value = config.clusterStructure ? String(config.clusterRadius) : "";
  $("cluster-search-radius").value = config.clusterStructure ? String(config.clusterSearchRadius) : "";
  $("min-biomes").value = config.minBiomes ? String(config.minBiomes) : "";
  $("biome-diversity-radius").value = config.minBiomes ? String(config.biomeDiversityRadius) : "";
  $("max-results").value = config.maxResults ? String(config.maxResults) : "";
  $("max-time").value = config.maxTimeSeconds ? String(config.maxTimeSeconds) : "";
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

function formatRecipeSummary(config) {
  const {
    mode, version, spawnRadius, hutRadius, targetBiome, centerBiome,
    nearbyBiome, nearbyRadius, minVillages, villageRadius,
    structure, minStructures, structureRadius,
    clusterStructure, clusterCount, clusterRadius, clusterSearchRadius,
    minBiomes, biomeDiversityRadius,
    maxResults, maxTimeSeconds,
  } = config;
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
  const clusterLabel = clusterStructure
    ? ` · Cluster of ${clusterCount} ${structureNames[clusterStructure][1]} within ${clusterRadius} blocks inside ${clusterSearchRadius} Overworld blocks`
    : "";
  const diversityLabel = minBiomes ? ` · At least ${minBiomes} distinct biomes within ${biomeDiversityRadius} Overworld blocks at Y=64` : "";
  const limitLabel = maxResults ? ` · Limit ${maxResults} match${maxResults === 1 ? "" : "es"}` : "";
  const timeLimitLabel = maxTimeSeconds ? ` · Time limit ${maxTimeSeconds}s` : "";
  const targetLabel = config.targetKind === "custom"
    ? `${config.target.dimension} input (${config.target.x}, ${config.target.z})`
    : config.targetKind === "spawn" ? "Estimated spawn" : "Origin";
  const modeLabel = mode === "general"
    ? `General · ${targetLabel}${targetBiomeLabel}`
    : `${cluster} · Target radius ${spawnRadius} blocks · Hut radius ${hutRadius} blocks${targetBiomeLabel} · ${centerBiomeLabel}`;
  return `Java Edition ${version} Overworld · ${modeLabel}${nearbyBiomeLabel}${villageLabel}${structureLabel}${clusterLabel}${diversityLabel}${limitLabel}${timeLimitLabel}`;
}

function favoriteKey(result, config) {
  const tx = result.targetX ?? config.target?.x ?? 0;
  const tz = result.targetZ ?? config.target?.z ?? 0;
  const dim = config.targetKind === "custom" ? (config.target?.dimension ?? "overworld") : config.targetKind;
  if (config.mode === "general") return `${result.seed}|${config.version}|general|${dim}|${tx}|${tz}`;
  return `${result.seed}|${config.version}|${config.mode}|${dim}|${tx}|${tz}|${result.afkX}|${result.afkZ}`;
}

function loadFavorites() {
  const raw = readStorage(FAVORITES_STORAGE_KEY);
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const list = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const result = sanitizeResult(item, item.recipe?.mode);
    const recipe = sanitizeConfig(item.recipe);
    if (!result || !recipe) continue;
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
  applyResultsFavoriteFilter();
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
  if (Array.isArray(raw.results)) {
    for (const item of raw.results) {
      const clean = sanitizeResult(item, config.mode);
      if (clean) results.push(clean);
    }
  }
  return {
    id: raw.id,
    runnerKind,
    status,
    completionReason,
    config,
    scanned: raw.scanned,
    elapsedSeconds,
    results,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
  };
}

function loadSessions() {
  const raw = readStorage(SESSIONS_STORAGE_KEY);
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.items)) {
    return { activeId: null, items: [] };
  }
  const seen = new Set();
  const items = [];
  for (const entry of raw.items) {
    const clean = sanitizeSession(entry);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    items.push(clean);
    if (items.length >= MAX_SAVED_SESSIONS) break;
  }
  const activeId = typeof raw.activeId === "string" && items.some((item) => item.id === raw.activeId)
    ? raw.activeId : null;
  return { activeId, items };
}

function saveSessionsStore() {
  if (writeStorage(SESSIONS_STORAGE_KEY, state.sessions)) return;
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
    const compact = { ...trimmed.items[0], results: trimmed.items[0].results.slice(0, 250) };
    if (writeStorage(SESSIONS_STORAGE_KEY, { activeId: trimmed.activeId, items: [compact] })) {
      state.sessions = { activeId: trimmed.activeId, items: [compact] };
      return;
    }
    const cursorOnly = { ...trimmed.items[0], results: [] };
    writeStorage(SESSIONS_STORAGE_KEY, { activeId: trimmed.activeId, items: [cursorOnly] });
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
    status,
    completionReason,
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
    const modeName = session.config.mode === "general" ? "General" : session.config.mode === "double" ? "Double" : "Quad";
    title.textContent = `${modeName} · Java ${session.config.version}`;

    const effectivePaused = session.status !== "complete" && session.scanned < session.config.count;
    const badge = document.createElement("span");
    badge.className = "session-badge " + (effectivePaused ? "paused" : "complete");
    badge.textContent = effectivePaused ? "Paused" : "Complete";
    top.append(title, badge);

    const meta = document.createElement("div");
    meta.className = "session-item-meta";
    meta.textContent = `Start ${session.config.startSeed} · ${session.scanned.toLocaleString()}/${session.config.count.toLocaleString()} seeds · ${session.results.length.toLocaleString()} match${session.results.length === 1 ? "" : "es"}`;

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

function restoreSession(session, { fromLoad = false } = {}) {
  if (!session || state.running) return;
  applyConfigToForm(session.config);
  clearResults(structuredClone(session.config));
  appendResults(session.results);
  setProgress(
    session.scanned,
    session.config.count,
    session.elapsedSeconds ? session.scanned / session.elapsedSeconds : null,
  );
  state.currentSessionId = session.id;
  state.sessions.activeId = session.id;
  saveSessionsStore();

  const isPaused = session.status !== "complete" && session.scanned < session.config.count;
  const canResume = isPaused && (runner.kind === "wasm" || session.runnerKind === runner.kind);
  const verb = fromLoad ? "Restored" : "Loaded";

  if (canResume) {
    state.job = {
      id: session.id,
      config: structuredClone(session.config),
      previousJob: null,
      started: true,
      scanned: session.scanned,
      elapsedSeconds: session.elapsedSeconds,
    };
    showSearchStatus(
      `${verb} paused search at ${session.scanned.toLocaleString()} of ${session.config.count.toLocaleString()} seeds. Continue uses the original settings.`,
      "Search paused",
      "No matches so far",
      "Select Continue to scan the rest of the original seed range."
    );
  } else if (isPaused) {
    state.job = null;
    showSearchStatus(
      `${verb} saved session (${session.scanned.toLocaleString()} of ${session.config.count.toLocaleString()} seeds). Start a new search to continue on ${runner.engineName}.`,
      "Saved session loaded",
      "No matches so far",
      "Start a new search to scan this recipe with the active engine."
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
  const nearby = $("nearby-biome").value.trim() || $("nearby-biome-radius").value ||
    $("min-biomes").value.trim() || $("biome-diversity-radius").value;
  count.value = state.targetKind === "spawn" || nearby || $("mode").value === "general" ? "10000" : count.defaultValue;
}

function syncConditionCount() {
  const general = $("mode").value === "general";
  let count = general ? 0 : 1;
  if ($("target-biome").value.trim()) count += 1;
  if (!general && $("center-biome").value.trim()) count += 1;
  if ($("nearby-biome").value.trim() && $("nearby-biome-radius").value) count += 1;
  if ($("min-villages").value.trim() && $("village-radius").value.trim()) count += 1;
  if ($("structure-type").value && $("min-structures").value.trim() && $("structure-radius").value.trim()) count += 1;
  if ($("cluster-structure").value && $("cluster-count").value.trim() && $("cluster-radius").value.trim() && $("cluster-search-radius").value.trim()) count += 1;
  if ($("min-biomes").value.trim() && $("biome-diversity-radius").value.trim()) count += 1;
  $("overworld-count").textContent = `${count} required condition${count === 1 ? "" : "s"}`;
}

const hutTip = $("mode-tip").textContent;
function syncModeLabel() {
  const general = $("mode").value === "general";
  $("hut-fields").hidden = general;
  for (const field of $("hut-fields").querySelectorAll("input")) field.disabled = general;
  $("mode-tip").textContent = general ? "Choose at least one biome or structure condition. All selected conditions must match." : hutTip;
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
  $("progress-bar").style.width = `${percent}%`;
  $("progress-label").textContent = `${percent.toFixed(1)}%`;
  $("scanned-label").textContent = scanned.toLocaleString();
  if (rate !== null) $("rate-label").textContent = `${Math.round(rate).toLocaleString()} seeds/sec`;
}

function applyResultsFavoriteFilter() {
  const filterButton = $("filter-favorites");
  filterButton.setAttribute("aria-pressed", String(state.filterResultsFavorites));
  filterButton.textContent = state.filterResultsFavorites ? "★ Starred only" : "☆ Starred only";

  let visible = 0;
  for (const row of $("results-body").rows) {
    const btn = row.querySelector(".favorite-result");
    const starred = btn?.getAttribute("aria-pressed") === "true";
    const hide = state.filterResultsFavorites && !starred;
    row.hidden = hide;
    if (!hide) visible += 1;
  }

  if (state.results.length === 0) {
    $("empty-state").hidden = false;
    $("results-table-wrap").hidden = true;
    $("empty-title").textContent = state.lastStatus.emptyTitle;
    $("empty-detail").textContent = state.lastStatus.emptyDetail;
    return;
  }

  if (state.filterResultsFavorites && visible === 0) {
    $("empty-state").hidden = false;
    $("results-table-wrap").hidden = true;
    $("empty-title").textContent = "No starred matches in this run";
    $("empty-detail").textContent = "Star a result or disable Starred only to see all confirmed matches.";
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
    const resultIndex = state.results.length + index;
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

    actions.append(favorite, inspect);
    row.insertCell().append(actions);
    rows.append(row);
  }
  $("results-body").append(rows);
  for (const result of results) state.results.push(result);
  updateResultCount();
}

function inspectEntry(result, config, button) {
  if (!result || !config) return;
  state.selectedButton?.setAttribute("aria-pressed", "false");
  state.selectedButton = button;
  button?.setAttribute("aria-pressed", "true");
  state.inspected = { result, config };
  $("inspection-seed").textContent = result.seed;
  $("inspection-back").href = button?.id ? "#" + button.id : "#results";
  $("copy-seed-status").textContent = "";
  $("inspection-recipe").textContent = formatRecipeSummary(config);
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
  renderCoordinatePlot(
    $("coordinate-plot"),
    {
      target: targetCoordinates,
      ...(config.mode !== "general" && { afk: [result.afkX, result.afkZ], huts: result.huts }),
    },
    {
      seed: result.seed,
      version: config.version,
      recipe: config,
      sampleBiomes: runner.sampleBiomes,
      sampleStructures: runner.sampleStructures,
    },
  );
  syncInspectionFavoriteButton();
  $("inspection-empty").hidden = true;
  $("inspection-details").hidden = false;
  $("result-inspection-heading").focus();
}

function inspectResult(button) {
  const result = state.results[Number(button.dataset.resultIndex)];
  inspectEntry(result, state.resultConfig, button);
}

function inspectFavorite(button) {
  const fav = state.favorites.find((item) => item.key === button.dataset.favoriteKey);
  if (!fav) return;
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
  $("matches-label").textContent = state.results.length.toLocaleString();
  $("result-count").textContent = state.results.length.toLocaleString();
  $("export-results").disabled = state.results.length === 0;
  $("filter-favorites").disabled = state.results.length === 0;
  applyResultsFavoriteFilter();
}

function showSearchStatus(notice, resultsStatus, emptyTitle, emptyDetail) {
  state.lastStatus = { notice, resultsStatus, emptyTitle, emptyDetail };
  $("engine-notice").textContent = notice;
  $("results-status").textContent = resultsStatus;
  $("empty-title").textContent = emptyTitle;
  $("empty-detail").textContent = emptyDetail;
  applyResultsFavoriteFilter();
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
  renderSavedSessions();
}

function clearResults(config) {
  const focus = document.activeElement;
  const focusWasInResults = $("results-body").contains(focus) || $("inspection-details").contains(focus);
  state.results = [];
  state.resultConfig = config;
  state.selectedButton = null;
  state.inspected = null;
  state.filterResultsFavorites = false;
  $("results-body").replaceChildren();
  disposeCoordinatePlot($("coordinate-plot"));
  $("coordinate-plot").replaceChildren();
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
    const maxTimeSeconds = job.config.maxTimeSeconds;
    if (maxTimeSeconds > 0) {
      const remainingMs = Math.max(0, (maxTimeSeconds - elapsedAtRunStart) * 1000);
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
          clearTimeLimitTimer();
          cancelController.abort("limit");
          return;
        }
        const wallElapsed = elapsedAtRunStart + (performance.now() - runStartedAt) / 1000;
        if (batch.nextSeed !== null && maxTimeSeconds > 0 &&
            (job.elapsedSeconds >= maxTimeSeconds || wallElapsed >= maxTimeSeconds)) {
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
      state.job = null;
      persistCurrentSession({
        status: "complete",
        completionReason: "max_results",
        force: true,
        scannedOverride: job.scanned,
        elapsedOverride: job.elapsedSeconds,
      });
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
      job.elapsedSeconds = currentJobElapsed(job);
      state.job = null;
      persistCurrentSession({
        status: "complete",
        completionReason: "max_time",
        force: true,
        scannedOverride: job.scanned,
        elapsedOverride: job.elapsedSeconds,
      });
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
      state.job = null;
      persistCurrentSession({
        status: "complete",
        completionReason: "max_results",
        force: true,
        scannedOverride: job.scanned,
        elapsedOverride: job.elapsedSeconds,
      });
      showSearchStatus(
        `Search complete in ${job.elapsedSeconds.toFixed(2)}s. Reached limit of ${state.results.length.toLocaleString()} confirmed match${state.results.length === 1 ? "" : "es"} after scanning ${job.scanned.toLocaleString()} seeds.`,
        "Search complete",
        "No matches found",
        "The full seed range was scanned without a confirmed match."
      );
      return;
    }
    if (timeLimitReached) {
      job.elapsedSeconds = currentJobElapsed(job);
      state.job = null;
      persistCurrentSession({
        status: "complete",
        completionReason: "max_time",
        force: true,
        scannedOverride: job.scanned,
        elapsedOverride: job.elapsedSeconds,
      });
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
  if (config.clusterStructure) {
    params.set("cluster_structure", config.clusterStructure);
    params.set("cluster_count", String(config.clusterCount));
    params.set("cluster_radius", String(config.clusterRadius));
    params.set("cluster_search_radius", String(config.clusterSearchRadius));
  }
  if (config.minBiomes) {
    params.set("min_biomes", String(config.minBiomes));
    params.set("biome_diversity_radius", String(config.biomeDiversityRadius));
  }
  if (config.maxResults) params.set("max_results", String(config.maxResults));
  if (config.maxTimeSeconds) params.set("max_time", String(config.maxTimeSeconds));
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

function hasUrlRecipeParams() {
  const params = new URLSearchParams(window.location.search);
  return URL_RECIPE_PARAMS.some((key) => params.has(key));
}

function hydrateFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const version = params.get("version");
  if (version === "1.21.1" || version === "1.21.4") $("version").value = version;
  const mode = params.get("mode");
  if (["general", "double", "quad"].includes(mode)) $("mode").value = mode;
  if (mode === "general" && ["spawn_radius", "hut_radius", "center_biome"].some((key) => params.has(key))) {
    $("mode").dataset.invalidRecipe = "true";
  }
  const structure = params.get("structure");
  if (["village", "igloo", "pillager_outpost"].includes(structure)) $("structure-type").value = structure;
  const clusterStructure = params.get("cluster_structure");
  if (["village", "igloo", "pillager_outpost"].includes(clusterStructure)) $("cluster-structure").value = clusterStructure;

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
    ["cluster_count", "cluster-count"],
    ["cluster_radius", "cluster-radius"],
    ["cluster_search_radius", "cluster-search-radius"],
    ["min_biomes", "min-biomes"],
    ["biome_diversity_radius", "biome-diversity-radius"],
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
$("mode").addEventListener("change", () => {
  delete $("mode").dataset.invalidRecipe;
  syncModeLabel();
  syncDefaultSeedCount();
});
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
for (const id of ["cluster-structure", "cluster-count", "cluster-radius", "cluster-search-radius"]) {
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
$("reset-search").addEventListener("click", () => reset({ clearActivePointer: true }));
$("share-recipe").addEventListener("click", shareRecipe);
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
  applyResultsFavoriteFilter();
});
$("copy-seed").addEventListener("click", copySelectedSeed);
$("favorite-selected").addEventListener("click", () => {
  if (!state.inspected) return;
  toggleFavorite(state.inspected.result, state.inspected.config);
});
$("export-results").addEventListener("click", () => {
  const general = state.resultConfig.mode === "general";
  const csv = general
    ? ["seed,target_x,target_z,recipe", ...state.results.map((r) =>
      `${r.seed},${r.targetX},${r.targetZ},"${formatRecipeSummary(state.resultConfig).replaceAll('"', '""')}"`)].join("\n")
    : ["seed,afk_x,afk_z,huts", ...state.results.map((r) => `${r.seed},${r.afkX},${r.afkZ},"${r.huts.join(";")}"`)].join("\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = general ? "general-results.csv" : `${state.resultConfig.mode}-hut-results.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
});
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
    if (session) restoreSession(session, { fromLoad: false });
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

state.favorites = loadFavorites();
state.sessions = loadSessions();
renderFavorites();
renderSavedSessions();

if (hasUrlRecipeParams()) {
  hydrateFromUrl();
  reset({ clearActivePointer: false });
} else {
  const activeSession = state.sessions.items.find((item) => item.id === state.sessions.activeId);
  if (activeSession) {
    restoreSession(activeSession, { fromLoad: true });
  } else {
    reset({ clearActivePointer: false });
  }
}
