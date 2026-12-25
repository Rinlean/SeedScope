// Versioned little-endian binary ABI codec between Web Workers and mc_seed_finder.wasm.
// Keeps signed 64-bit seeds strictly in BigInt / decimal strings so IEEE-754 Numbers
// never truncate seeds above 2^53 - 1 or below -(2^53 - 1).

import { OVERWORLD_BIOMES } from "./coordinate-plot.mjs";

export const ABI_VERSION = 17;
export const FORTRESS_SURROUND_MAX_WORK_BUDGET = 4_166_073n;
export const REQUEST_HEADER_BYTES = 116;
export const RESPONSE_HEADER_BYTES = 24;
export const BIOME_REQUEST_BYTES = 32;
export const BIOME_RESPONSE_HEADER_BYTES = 16;
export const STRUCTURE_REQUEST_BYTES = 36;
export const STRUCTURE_RESPONSE_HEADER_BYTES = 16;
export const STRUCTURE_PIN_RECORD_BYTES = 12;
export const ALL_STRUCTURES_MASK = 0x3ff;

const REQ_FLAG_HAS_NEARBY_RADIUS = 1 << 0;
const REQ_FLAG_HAS_MIN_VILLAGES = 1 << 1;
const REQ_FLAG_HAS_VILLAGE_RADIUS = 1 << 2;
const REQ_FLAG_HAS_MIN_BIOMES = 1 << 3;
const REQ_FLAG_HAS_BIOME_DIVERSITY_RADIUS = 1 << 4;
const REQ_FLAG_HAS_STRUCTURE_TYPE = 1 << 5;
const REQ_FLAG_HAS_MIN_STRUCTURES = 1 << 6;
const REQ_FLAG_HAS_STRUCTURE_RADIUS = 1 << 7;
const REQ_FLAG2_HAS_CLUSTER_STRUCTURE = 1 << 0;
const REQ_FLAG2_HAS_CLUSTER_COUNT = 1 << 1;
const REQ_FLAG2_HAS_CLUSTER_RADIUS = 1 << 2;
const REQ_FLAG2_HAS_CLUSTER_SEARCH_RADIUS = 1 << 3;
const RESP_FLAG_EXPLICIT_TARGET = 1 << 0;
const MIN_I64 = -(2n ** 63n);
const MAX_I64 = 2n ** 63n - 1n;

const MODE_CODES = Object.freeze({ double: 0, quad: 1, general: 2 });
const VERSION_CODES = Object.freeze({ "1.21.1": 0, "1.21.4": 1, "1.21.5": 2, "26.2": 3, "26.3": 4, "26.4": 5 });
export const STRUCTURE_CODES = Object.freeze({
  village: 0,
  igloo: 1,
  pillager_outpost: 2,
  monument: 3, mansion: 4, ancient_city: 5, trial_chambers: 6,
  fortress: 7, bastion: 8, ruined_portal_n: 9,
});
export const STRUCTURE_NAMES_BY_CODE = Object.freeze(
  Object.fromEntries(Object.entries(STRUCTURE_CODES).map(([name, code]) => [code, name])),
);
export const TARGET_KINDS = Object.freeze({
  origin: 0,
  overworld: 1,
  nether: 2,
  estimated_spawn: 3,
});

export const ERROR_CODES = Object.freeze({
  1: "MalformedRequest",
  2: "UnsupportedAbiVersion",
  3: "InvalidMode",
  4: "InvalidJavaVersion",
  5: "InvalidTargetKind",
  6: "InvalidSeedInterval",
  7: "InvalidSearchArea",
  8: "InvalidTargetBiome",
  9: "InvalidCenterBiome",
  10: "InvalidNearbyBiome",
  11: "InvalidNearbyBiomeRadius",
  12: "IncompleteNearbyBiome",
  13: "InvalidNearbyBiomeArea",
  14: "InvalidMinVillages",
  15: "InvalidVillageRadius",
  16: "IncompleteVillageCount",
  17: "InvalidVillageCountArea",
  18: "InvalidMinBiomes",
  19: "InvalidBiomeDiversityRadius",
  20: "IncompleteBiomeDiversity",
  21: "InvalidBiomeDiversityArea",
  22: "InvalidStructureType",
  23: "InvalidMinStructures",
  24: "InvalidStructureRadius",
  25: "IncompleteStructureCount",
  26: "InvalidStructureCountArea",
  27: "InvalidBiomeMapRequest",
  28: "InvalidStructureMapRequest",
  29: "InvalidClusterStructure",
  30: "InvalidClusterCount",
  31: "InvalidClusterRadius",
  32: "InvalidClusterSearchRadius",
  33: "IncompleteStructureCluster",
  34: "InvalidStructureClusterArea",
});

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function parseSignedI64(value, label = "value") {
  let parsed;
  if (typeof value === "bigint") {
    parsed = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^[+-]?[0-9]+$/.test(trimmed)) {
      throw new RangeError(`${label} must be a signed decimal integer`);
    }
    parsed = BigInt(trimmed);
  } else if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new RangeError(
        `${label} must be a BigInt, decimal string, or safe integer to avoid IEEE-754 precision loss`,
      );
    }
    parsed = BigInt(value);
  } else {
    throw new TypeError(`${label} must be a BigInt, decimal string, or safe integer`);
  }
  if (parsed < MIN_I64 || parsed > MAX_I64) {
    throw new RangeError(`${label} is outside the signed 64-bit integer range`);
  }
  return parsed;
}

const biomeIds = new Map(Object.entries(OVERWORLD_BIOMES)
  .filter(([, [name]]) => name !== "deep_warm_ocean")
  .map(([id, [name]]) => [name, Number(id)]));
const netherIds = new Map([
  ["nether_wastes", 8], ["soul_sand_valley", 170], ["crimson_forest", 171],
  ["warped_forest", 172], ["basalt_deltas", 173],
]);
const rules = ["any", "all", "only", "none"];
const shapes = ["circle", "square"];
const kinds = ["target", "nearby", "diversity", "count", "cluster", "patch", "island", "height", "elevation", "flatness", "slime_cluster", "afk_farm"];
const afkStructures = ["swamp_hut", "monument", "pillager_outpost"];

const BIOME_MIN_VERSION = Object.freeze({
  pale_garden: 1,
  sulfur_caves: 3,
  dappled_forest: 4,
  ice_caves: 5,
});

export function supportsBiome(name, version, dimension = "overworld") {
  const code = VERSION_CODES[version];
  if (code === undefined) return false;
  if (dimension === "nether") return netherIds.has(name);
  if (dimension !== "overworld" || !biomeIds.has(name)) return false;
  return code >= (BIOME_MIN_VERSION[name] ?? 0);
}

export function fortressSurroundDiskPositions(radius) {
  const r = BigInt(radius);
  const rSq = r * r;
  let count = 0n;
  for (let dz = -r; dz <= r; dz += 1n) {
    const rem = rSq - dz * dz;
    let dx = BigInt(Math.floor(Math.sqrt(Number(rem))));
    while ((dx + 1n) * (dx + 1n) <= rem) dx += 1n;
    while (dx * dx > rem) dx -= 1n;
    count += 2n * dx + 1n;
  }
  return count;
}

export function fortressSurroundRowCost(outerRadius, innerRadius) {
  const n = (2n * BigInt(outerRadius) + 352n) / 432n + 1n;
  return n * n * fortressSurroundDiskPositions(innerRadius);
}

export function parseConditionsV1(json, version = "1.21.4") {
  if (typeof json !== "string" || json.length > 4096 || encodeURIComponent(json).length > 4096) {
    throw new RangeError("conditions_v1 must fit in 4096 encoded bytes.");
  }
  const rows = JSON.parse(json);
  if (!Array.isArray(rows)) throw new TypeError("conditions_v1 must be an array.");
  // Count key tokens before JSON.parse's last-key-wins
  // behavior can hide duplicates, including escaped spellings of the same key.
  const keys = json.match(/"(?:[^"\\]|\\.)*"\s*:/g) ?? [];
  const normalized = rows.map((row, index) => {
    const fail = message => { throw new RangeError(`Row ${index + 1}: ${message}`); };
    if (!row || !kinds.includes(row.kind)) fail("Unknown condition kind.");
    const {kind, dimension = "overworld", y = 64, step = 1, shape = "circle", radius, rule = "any", minimum,
      structure, cluster_radius} = row;
    const check = (name, value, min, max) => {
      if (!Number.isInteger(value) || value < min || value > max) {
        fail(`${name} must be an integer from ${min} to ${max}.`);
      }
    };
    const selectedBiomes = () => {
      if (!Array.isArray(row.biomes) || !row.biomes.length) fail("Select at least one biome.");
      for (const name of row.biomes) {
        if (!supportsBiome(name, version, dimension)) {
          fail(`Unsupported biome for Java ${version}.`);
        }
      }
      return [...new Set(row.biomes)].sort();
    };
    const out = {kind};
    const nether = dimension === "nether";
    if (!nether && dimension !== "overworld") fail("Unsupported dimension.");
    if (row.dimension !== undefined) out.dimension = dimension;
    if (nether && ["patch", "island"].includes(kind)) fail("Connected areas require the Overworld.");
    if (["height", "elevation", "flatness"].includes(kind)) {
      if (nether) fail("Terrain measurements require the Overworld.");
      if (kind !== "height") {
        check("radius", radius, 4, 128);
        out.radius = radius;
      }
      if (kind === "flatness") {
        check("max_spread", row.max_spread, 0, 384);
        out.max_spread = row.max_spread;
      } else {
        check("min_y", row.min_y, -64, 320);
        check("max_y", row.max_y, row.min_y, 320);
        Object.assign(out, {min_y: row.min_y, max_y: row.max_y});
      }
    } else if (kind === "patch") {
      check("minimum", minimum, 1, 258);
      if (row.scope === "nearby") {
        check("radius", radius, 1, 127);
        out.radius = radius;
      } else if (row.scope !== "target") fail("Unknown patch scope.");
      Object.assign(out, {scope: row.scope, minimum, biomes: selectedBiomes()});
    } else if (kind === "island") {
      check("minimum", minimum, 1, 254);
      check("maximum", row.maximum, minimum, 255);
      Object.assign(out, {minimum, maximum: row.maximum});
    } else if (kind === "afk_farm") {
      if (nether) fail("AFK farms require the Overworld.");
      check("radius", radius, 16, 4096);
      check("afk_radius", row.afk_radius, 24, 128);
      if (!Array.isArray(row.requirements)) fail("Expected AFK requirements.");
      const seen = new Set();
      let total = 0;
      const requirements = row.requirements.map(req => {
        if (!req || Object.keys(req).length !== 2 || !afkStructures.includes(req.structure)
            || seen.has(req.structure)) fail("Expected unique supported AFK structures and counts.");
        seen.add(req.structure);
        check("count", req.count, 1, 4);
        total += req.count;
        return { structure: req.structure, count: req.count };
      }).sort((a, b) => afkStructures.indexOf(a.structure) - afkStructures.indexOf(b.structure));
      check("total count", total, 2, 4);
      Object.assign(out, { radius, afk_radius: row.afk_radius, requirements });
    } else if (kind === "slime_cluster") {
      if (nether) fail("Slime chunks require the Overworld.");
      check("minimum", minimum, 1, 64);
      check("radius", radius, 16, 512);
      check("cluster_radius", cluster_radius, 16, 128);
      Object.assign(out, {minimum, radius, cluster_radius});
    } else if (kind === "count" || kind === "cluster") {
      if (typeof structure !== "string" || !Object.hasOwn(STRUCTURE_CODES, structure)) {
        fail("Unsupported structure.");
      }
      if ((STRUCTURE_CODES[structure] >= 7) !== nether) fail("Structure belongs to another dimension.");
      if (row.biomes !== undefined) out.biomes = Array.isArray(row.biomes) && !row.biomes.length ? [] : selectedBiomes();
      check("radius", radius, 1, 4096);
      check("minimum", minimum, kind === "count" ? 1 : 2, kind === "count" ? 256 : 32);
      Object.assign(out, {structure, minimum, radius});
      if (kind === "cluster") {
        check("cluster_radius", cluster_radius, 1, 4096);
        out.cluster_radius = cluster_radius;
      } else if (Object.hasOwn(row, "surround")) {
        if (!nether || structure !== "fortress") {
          fail("Surround biome coverage is only supported on Nether fortress count rows.");
        }
        const s = row.surround;
        if (!s || typeof s !== "object" || Array.isArray(s)) {
          fail("surround must be an object with radius, minimum_percent and biomes.");
        }
        const allowedKeys = new Set(["radius", "minimum_percent", "biomes"]);
        for (const k of Object.keys(s)) {
          if (!allowedKeys.has(k)) fail(`Unknown surround field ${k}.`);
        }
        check("surround.radius", s.radius, 1, 128);
        check("surround.minimum_percent", s.minimum_percent, 1, 100);
        if (!Array.isArray(s.biomes) || !s.biomes.length) {
          fail("Select at least one Nether biome for surround coverage.");
        }
        for (const name of s.biomes) {
          if (!supportsBiome(name, version, "nether")) {
            fail(`Unsupported Nether surround biome for Java ${version}.`);
          }
        }
        out.surround = {
          radius: s.radius,
          minimum_percent: s.minimum_percent,
          biomes: [...new Set(s.biomes)].sort(),
        };
      }
    } else {
      check("Y", y, nether ? 0 : -64, nether ? 127 : 319);
      out.y = y;
      if (kind !== "target") {
        check("radius", radius, 1, 128);
        if (![1, 4, 16].includes(step)) fail("Step must be 1, 4 or 16.");
        if (!shapes.includes(shape)) fail("Unknown grid shape.");
        Object.assign(out, {radius, step, shape});
      }
      if (kind === "diversity") {
        check("minimum", minimum, 2, 32);
        out.minimum = minimum;
      } else {
        if (!rules.includes(rule)) fail("Unknown biome rule.");
        Object.assign(out, {rule, biomes: selectedBiomes()});
      }
    }
    for (const key of Object.keys(row)) {
      if (!Object.hasOwn(out, key)) fail(`Unknown field ${key}.`);
    }
    return out;
  });
  const expectedKeys = rows.reduce(
    (n, row) => n + Object.keys(row).length + (row.requirements?.length ?? 0) * 2 + (row.surround && typeof row.surround === "object" && !Array.isArray(row.surround) ? Object.keys(row.surround).length : 0),
    0,
  );
  if (keys.length !== expectedKeys) {
    throw new TypeError("Duplicate conditions_v1 field.");
  }
  let surroundWork = 0n;
  for (const row of normalized) {
    if (row.kind === "count" && row.surround) {
      surroundWork += fortressSurroundRowCost(row.radius, row.surround.radius);
    }
  }
  if (surroundWork > FORTRESS_SURROUND_MAX_WORK_BUDGET) {
    throw new RangeError(
      `Fortress surround work budget exceeded (${surroundWork} > ${FORTRESS_SURROUND_MAX_WORK_BUDGET} positions/seed); reduce outer search radius, reduce surround radius, or remove surround rows.`,
    );
  }
  return normalized;
}

function encodeConditions(json, version) {
  const rows = parseConditionsV1(json, version);
  const bytes = [];
  const word = n => bytes.push(n & 255, (n >> 8) & 255);
  word(rows.length);
  for (const row of rows) {
    const offset = bytes.length;
    word(0);
    const nether = row.dimension === "nether";
    const ids = nether ? netherIds : biomeIds;
    if (row.kind === "count" && row.surround) {
      bytes.push(11 | 128);
      bytes.push(STRUCTURE_CODES[row.structure]);
      word(row.minimum);
      word(row.radius);
      const center = (row.biomes ?? []).map(n => ids.get(n)).sort((a, b) => a - b);
      bytes.push(center.length, ...center);
      word(row.surround.radius);
      const surroundBiomes = row.surround.biomes.map(n => ids.get(n)).sort((a, b) => a - b);
      bytes.push(row.surround.minimum_percent, surroundBiomes.length, ...surroundBiomes);
    } else {
      bytes.push((row.kind === "afk_farm" ? 12 : kinds.indexOf(row.kind)) | (nether ? 128 : 0));
      if (row.kind === "height" || row.kind === "elevation") {
        if (row.kind === "elevation") word(row.radius);
        word(row.min_y);
        word(row.max_y);
      } else if (row.kind === "flatness") {
        word(row.radius);
        word(row.max_spread);
      } else if (row.kind === "patch") {
        bytes.push(row.scope === "target" ? 0 : 1, row.radius ?? 0);
        word(row.minimum);
        bytes.push(row.biomes.length, ...row.biomes.map(n => ids.get(n)));
      } else if (row.kind === "island") {
        word(row.minimum);
        word(row.maximum);
      } else if (row.kind === "afk_farm") {
        word(row.radius);
        word(row.afk_radius);
        bytes.push(row.requirements.length);
        for (const req of row.requirements) bytes.push(afkStructures.indexOf(req.structure), req.count);
      } else if (row.kind === "slime_cluster") {
        word(row.minimum);
        word(row.radius);
        word(row.cluster_radius);
      } else if (row.structure) {
        bytes.push(STRUCTURE_CODES[row.structure]);
        word(row.minimum);
        word(row.radius);
        if (row.kind === "cluster") word(row.cluster_radius);
        if (row.biomes) bytes.push(...row.biomes.map(n => ids.get(n)));
      } else {
        word(row.y);
        if (row.kind !== "target") bytes.push(row.radius, row.step, shapes.indexOf(row.shape));
        if (row.kind === "diversity") bytes.push(row.minimum);
        else bytes.push(rules.indexOf(row.rule), row.biomes.length, ...row.biomes.map(n => ids.get(n)));
      }
    }
    // At most 256 distinct byte IDs, with the supported profiles using fewer than 64.
    const length = bytes.length - offset - 2;
    bytes[offset] = length & 255;
    bytes[offset + 1] = length >> 8;
  }
  return bytes;
}

export function encodeRequest(params) {
  const modeCode = MODE_CODES[params.mode] ?? 255;
  const versionCode = VERSION_CODES[params.version ?? "1.21.4"] ?? 255;
  const targetKindCode = TARGET_KINDS[params.targetKind ?? "origin"] ?? 255;

  const startSeed = parseSignedI64(params.startSeed ?? 0n, "startSeed");
  const count = parseSignedI64(params.count, "count");
  const targetX = Number(params.targetX ?? 0);
  const targetZ = Number(params.targetZ ?? 0);
  const general = params.mode === "general";
  if (general && (params.targetRadius != null || params.spawnRadius != null ||
                  params.hutRadius != null || params.centerBiome != null)) {
    throw new RangeError("General searches cannot include hut radii or a center biome.");
  }
  // ABI 11 reserves the two unused radius slots as zero for general requests.
  const targetRadius = general ? 0 : Number(params.targetRadius ?? params.spawnRadius ?? 512);
  const hutRadius = general ? 0 : Number(params.hutRadius ?? 128);

  const targetBiome = textEncoder.encode(params.targetBiome ?? "");
  const centerBiome = textEncoder.encode(params.centerBiome ?? "");
  const nearbyBiome = textEncoder.encode(params.nearbyBiome ?? "");
  for (const [name, bytes] of [
    ["targetBiome", targetBiome],
    ["centerBiome", centerBiome],
    ["nearbyBiome", nearbyBiome],
  ]) {
    if (bytes.byteLength > 0xffff) {
      throw new RangeError(`${name} exceeds maximum ABI string length`);
    }
  }

  let flags = 0;
  let nearbyRadius = 0;
  if (
    params.nearbyBiomeRadius !== undefined &&
    params.nearbyBiomeRadius !== null &&
    params.nearbyBiomeRadius !== ""
  ) {
    flags |= REQ_FLAG_HAS_NEARBY_RADIUS;
    const rawRadius = Number(params.nearbyBiomeRadius);
    // Out-of-range or non-integer radii map to 0xFFFFFFFF so WASM reports InvalidNearbyBiomeRadius.
    nearbyRadius =
      Number.isInteger(rawRadius) && rawRadius >= 0 && rawRadius <= 0xffffffff
        ? rawRadius
        : 0xffffffff;
  }

  let minVillages = 0;
  if (
    params.minVillages !== undefined &&
    params.minVillages !== null &&
    params.minVillages !== ""
  ) {
    flags |= REQ_FLAG_HAS_MIN_VILLAGES;
    const rawMin = Number(params.minVillages);
    minVillages =
      Number.isInteger(rawMin) && rawMin >= 0 && rawMin <= 0xffffffff ? rawMin : 0xffffffff;
  }

  let villageRadius = 0;
  if (
    params.villageRadius !== undefined &&
    params.villageRadius !== null &&
    params.villageRadius !== ""
  ) {
    flags |= REQ_FLAG_HAS_VILLAGE_RADIUS;
    const rawRadius = Number(params.villageRadius);
    villageRadius =
      Number.isInteger(rawRadius) && rawRadius >= 0 && rawRadius <= 0xffffffff
        ? rawRadius
        : 0xffffffff;
  }

  let minBiomes = 0;
  if (
    params.minBiomes !== undefined &&
    params.minBiomes !== null &&
    params.minBiomes !== ""
  ) {
    flags |= REQ_FLAG_HAS_MIN_BIOMES;
    const rawMin = Number(params.minBiomes);
    minBiomes =
      Number.isInteger(rawMin) && rawMin >= 0 && rawMin <= 0xffffffff ? rawMin : 0xffffffff;
  }

  let biomeDiversityRadius = 0;
  if (
    params.biomeDiversityRadius !== undefined &&
    params.biomeDiversityRadius !== null &&
    params.biomeDiversityRadius !== ""
  ) {
    flags |= REQ_FLAG_HAS_BIOME_DIVERSITY_RADIUS;
    const rawRadius = Number(params.biomeDiversityRadius);
    biomeDiversityRadius =
      Number.isInteger(rawRadius) && rawRadius >= 0 && rawRadius <= 0xffffffff
        ? rawRadius
        : 0xffffffff;
  }

  let structureType = 0;
  if (
    params.structure !== undefined &&
    params.structure !== null &&
    params.structure !== ""
  ) {
    flags |= REQ_FLAG_HAS_STRUCTURE_TYPE;
    if (typeof params.structure === "string" && Object.hasOwn(STRUCTURE_CODES, params.structure)) {
      structureType = STRUCTURE_CODES[params.structure];
    } else if (
      typeof params.structure === "number" &&
      Number.isInteger(params.structure) &&
      params.structure >= 0 &&
      params.structure <= 0xffffffff
    ) {
      structureType = params.structure;
    } else {
      structureType = 0xffffffff;
    }
  }

  let minStructures = 0;
  if (
    params.minStructures !== undefined &&
    params.minStructures !== null &&
    params.minStructures !== ""
  ) {
    flags |= REQ_FLAG_HAS_MIN_STRUCTURES;
    const rawMin = Number(params.minStructures);
    minStructures =
      Number.isInteger(rawMin) && rawMin >= 0 && rawMin <= 0xffffffff ? rawMin : 0xffffffff;
  }

  let structureRadius = 0;
  if (
    params.structureRadius !== undefined &&
    params.structureRadius !== null &&
    params.structureRadius !== ""
  ) {
    flags |= REQ_FLAG_HAS_STRUCTURE_RADIUS;
    const rawRadius = Number(params.structureRadius);
    structureRadius =
      Number.isInteger(rawRadius) && rawRadius >= 0 && rawRadius <= 0xffffffff
        ? rawRadius
        : 0xffffffff;
  }

  let flags2 = 0;
  let clusterStructure = 0;
  if (
    params.clusterStructure !== undefined &&
    params.clusterStructure !== null &&
    params.clusterStructure !== ""
  ) {
    flags2 |= REQ_FLAG2_HAS_CLUSTER_STRUCTURE;
    if (
      typeof params.clusterStructure === "string" &&
      Object.hasOwn(STRUCTURE_CODES, params.clusterStructure)
    ) {
      clusterStructure = STRUCTURE_CODES[params.clusterStructure];
    } else if (
      typeof params.clusterStructure === "number" &&
      Number.isInteger(params.clusterStructure) &&
      params.clusterStructure >= 0 &&
      params.clusterStructure <= 0xffffffff
    ) {
      clusterStructure = params.clusterStructure;
    } else {
      clusterStructure = 0xffffffff;
    }
  }

  let clusterCount = 0;
  if (
    params.clusterCount !== undefined &&
    params.clusterCount !== null &&
    params.clusterCount !== ""
  ) {
    flags2 |= REQ_FLAG2_HAS_CLUSTER_COUNT;
    const rawCount = Number(params.clusterCount);
    clusterCount =
      Number.isInteger(rawCount) && rawCount >= 0 && rawCount <= 0xffffffff
        ? rawCount
        : 0xffffffff;
  }

  let clusterRadius = 0;
  if (
    params.clusterRadius !== undefined &&
    params.clusterRadius !== null &&
    params.clusterRadius !== ""
  ) {
    flags2 |= REQ_FLAG2_HAS_CLUSTER_RADIUS;
    const rawRadius = Number(params.clusterRadius);
    clusterRadius =
      Number.isInteger(rawRadius) && rawRadius >= 0 && rawRadius <= 0xffffffff
        ? rawRadius
        : 0xffffffff;
  }

  let clusterSearchRadius = 0;
  if (
    params.clusterSearchRadius !== undefined &&
    params.clusterSearchRadius !== null &&
    params.clusterSearchRadius !== ""
  ) {
    flags2 |= REQ_FLAG2_HAS_CLUSTER_SEARCH_RADIUS;
    const rawRadius = Number(params.clusterSearchRadius);
    clusterSearchRadius =
      Number.isInteger(rawRadius) && rawRadius >= 0 && rawRadius <= 0xffffffff
        ? rawRadius
        : 0xffffffff;
  }

  const rows = params.conditions_v1 === undefined ? [] :
    encodeConditions(params.conditions_v1, params.version);
  if (rows.length && (flags || flags2 || params.targetBiome != null || params.nearbyBiome != null)) {
    throw new RangeError("Cannot mix conditions_v1 with legacy filters.");
  }
  const totalBytes =
    REQUEST_HEADER_BYTES + rows.length +
    targetBiome.byteLength +
    centerBiome.byteLength +
    nearbyBiome.byteLength;
  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  view.setUint32(0, ABI_VERSION, true);
  view.setUint8(4, modeCode);
  view.setUint8(5, versionCode);
  view.setUint8(6, targetKindCode);
  view.setUint8(7, flags);
  view.setBigInt64(8, startSeed, true);
  view.setBigInt64(16, count, true);
  view.setFloat64(24, targetX, true);
  view.setFloat64(32, targetZ, true);
  view.setFloat64(40, targetRadius, true);
  view.setFloat64(48, hutRadius, true);
  view.setUint32(56, nearbyRadius, true);
  view.setUint16(60, targetBiome.byteLength, true);
  view.setUint16(62, centerBiome.byteLength, true);
  view.setUint16(64, nearbyBiome.byteLength, true);
  view.setUint16(66, flags2, true);
  view.setUint32(68, minVillages, true);
  view.setUint32(72, villageRadius, true);
  view.setUint32(76, minBiomes, true);
  view.setUint32(80, biomeDiversityRadius, true);
  view.setUint32(84, structureType, true);
  view.setUint32(88, minStructures, true);
  view.setUint32(92, structureRadius, true);
  view.setUint32(96, clusterStructure, true);
  view.setUint32(100, clusterCount, true);
  view.setUint32(104, clusterRadius, true);
  view.setUint32(108, clusterSearchRadius, true);

  view.setUint32(112, rows.length, true);
  let cursor = REQUEST_HEADER_BYTES;
  bytes.set(targetBiome, cursor);
  cursor += targetBiome.byteLength;
  bytes.set(centerBiome, cursor);
  cursor += centerBiome.byteLength;
  bytes.set(nearbyBiome, cursor);
  bytes.set(rows, cursor + nearbyBiome.byteLength);
  return bytes;
}

export function decodeResponse(bytes) {
  if (bytes.byteLength < RESPONSE_HEADER_BYTES) {
    throw new Error("WASM ABI response shorter than header");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const abiVersion = view.getUint32(0, true);
  if (abiVersion !== ABI_VERSION) {
    throw new Error(`Unsupported WASM ABI response version: ${abiVersion}`);
  }
  const status = view.getUint32(4, true);
  const scanned = view.getBigInt64(8, true);
  const matchCount = view.getUint32(16, true);
  const hutCount = view.getUint8(20);
  const flags = view.getUint8(21);
  const errorLen = view.getUint16(22, true);

  if (status !== 0) {
    if (bytes.byteLength !== RESPONSE_HEADER_BYTES + errorLen) {
      throw new Error("WASM ABI error response length mismatch");
    }
    const error = textDecoder.decode(
      bytes.subarray(RESPONSE_HEADER_BYTES, RESPONSE_HEADER_BYTES + errorLen),
    );
    return {
      ok: false,
      abiVersion,
      errorCode: status,
      errorName: ERROR_CODES[status] ?? "UnknownError",
      error,
    };
  }

  if (errorLen !== 0 || ![0, 2, 4].includes(hutCount)) {
    throw new Error("Invalid WASM ABI Ok response header");
  }
  const recordBytes = hutCount === 0 ? 24 : 40 + hutCount * 16;
  if (bytes.byteLength !== RESPONSE_HEADER_BYTES + matchCount * recordBytes) {
    throw new Error("WASM ABI Ok response payload length mismatch");
  }

  const results = new Array(matchCount);
  let offset = RESPONSE_HEADER_BYTES;
  for (let i = 0; i < matchCount; i++) {
    const seedBigInt = view.getBigInt64(offset, true);
    const targetX = view.getFloat64(offset + 8, true);
    const targetZ = view.getFloat64(offset + 16, true);
    if (hutCount === 0) {
      results[i] = { seed: seedBigInt.toString(), seedBigInt, targetX, targetZ };
      offset += recordBytes;
      continue;
    }
    const afkX = view.getFloat64(offset + 24, true);
    const afkZ = view.getFloat64(offset + 32, true);
    const huts = new Array(hutCount);
    let hutOffset = offset + 40;
    for (let h = 0; h < hutCount; h++) {
      huts[h] = [view.getFloat64(hutOffset, true), view.getFloat64(hutOffset + 8, true)];
      hutOffset += 16;
    }
    results[i] = {
      seed: seedBigInt.toString(),
      seedBigInt,
      targetX,
      targetZ,
      afkX,
      afkZ,
      huts,
    };
    offset += recordBytes;
  }

  return {
    ok: true,
    abiVersion,
    scanned,
    hasExplicitTarget: (flags & RESP_FLAG_EXPLICIT_TARGET) !== 0,
    results,
  };
}

function mapDimension({dimension = "overworld", y = 64}) {
  const nether = dimension === "nether";
  if (!nether && dimension !== "overworld") throw new RangeError("Unsupported dimension.");
  if (!Number.isInteger(y) || y < (nether ? 0 : -64) || y > (nether ? 127 : 319)) {
    throw new RangeError("Y is outside the dimension's height range.");
  }
  return nether ? -1 : 0;
}

export function encodeBiomeRequest(params) {
  const versionCode = VERSION_CODES[params.version ?? "1.21.4"] ?? 255;
  const seed = parseSignedI64(params.seed, "seed");
  const scale = Number(params.scale ?? 4);
  const x = Number(params.x ?? 0);
  const z = Number(params.z ?? 0);
  const width = Number(params.width ?? 0);
  const height = Number(params.height ?? 0);
  if (!Number.isInteger(scale) || scale < 0 || scale > 0xffff) {
    throw new RangeError("scale must be a 16-bit unsigned integer");
  }
  if (!Number.isInteger(x) || x < -2147483648 || x > 2147483647) {
    throw new RangeError("x must be a signed 32-bit integer");
  }
  if (!Number.isInteger(z) || z < -2147483648 || z > 2147483647) {
    throw new RangeError("z must be a signed 32-bit integer");
  }
  if (!Number.isInteger(width) || width < 0 || width > 0xffff) {
    throw new RangeError("width must be a 16-bit unsigned integer");
  }
  if (!Number.isInteger(height) || height < 0 || height > 0xffff) {
    throw new RangeError("height must be a 16-bit unsigned integer");
  }

  const buffer = new ArrayBuffer(BIOME_REQUEST_BYTES);
  const view = new DataView(buffer);
  view.setUint32(0, ABI_VERSION, true);
  view.setUint8(4, versionCode);
  view.setUint8(5, 0);
  view.setUint16(6, scale, true);
  view.setBigInt64(8, seed, true);
  view.setInt32(16, x, true);
  view.setInt32(20, z, true);
  view.setUint16(24, width, true);
  view.setUint16(26, height, true);
  view.setInt8(28, mapDimension(params));
  view.setInt16(30, params.y ?? 64, true);
  return new Uint8Array(buffer);
}

export function decodeBiomeResponse(bytes) {
  if (bytes.byteLength < BIOME_RESPONSE_HEADER_BYTES) {
    throw new Error("WASM ABI biome response shorter than header");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const abiVersion = view.getUint32(0, true);
  if (abiVersion !== ABI_VERSION) {
    throw new Error(`Unsupported WASM ABI biome response version: ${abiVersion}`);
  }
  const status = view.getUint32(4, true);
  const width = view.getUint16(8, true);
  const height = view.getUint16(10, true);
  const scale = view.getUint16(12, true);
  const errorLen = view.getUint16(14, true);

  if (status !== 0) {
    if (bytes.byteLength !== BIOME_RESPONSE_HEADER_BYTES + errorLen) {
      throw new Error("WASM ABI biome error response length mismatch");
    }
    const error = textDecoder.decode(
      bytes.subarray(BIOME_RESPONSE_HEADER_BYTES, BIOME_RESPONSE_HEADER_BYTES + errorLen),
    );
    return {
      ok: false,
      abiVersion,
      errorCode: status,
      errorName: ERROR_CODES[status] ?? "UnknownError",
      error,
    };
  }

  const expected = width * height;
  if (errorLen !== 0 || expected === 0 || bytes.byteLength !== BIOME_RESPONSE_HEADER_BYTES + expected) {
    throw new Error("WASM ABI biome Ok response payload length mismatch");
  }
  const biomes = bytes.slice(BIOME_RESPONSE_HEADER_BYTES);
  return {
    ok: true,
    abiVersion,
    width,
    height,
    scale,
    biomes,
  };
}

function resolveStructureMask(structures, dimension) {
  if (structures === undefined || structures === null) {
    return dimension === "nether" ? 0x380 : 0x7f;
  }
  if (typeof structures === "number") {
    if (!Number.isInteger(structures) || structures < 0 || structures > 0xffffffff) {
      throw new RangeError("structures mask must be a 32-bit unsigned integer");
    }
    return structures;
  }
  if (Array.isArray(structures)) {
    let mask = 0;
    for (const name of structures) {
      if (typeof name === "string" && Object.hasOwn(STRUCTURE_CODES, name)) {
        mask |= 1 << STRUCTURE_CODES[name];
      } else {
        return 0xffffffff;
      }
    }
    return mask;
  }
  throw new TypeError("structures must be an array of structure names or a 32-bit mask");
}

export function encodeStructureRequest(params) {
  const versionCode = VERSION_CODES[params.version ?? "1.21.4"] ?? 255;
  const structureMask = resolveStructureMask(params.structures ?? params.structureMask, params.dimension);
  const seed = parseSignedI64(params.seed, "seed");
  const minX = Number(params.minX ?? 0);
  const maxX = Number(params.maxX ?? 0);
  const minZ = Number(params.minZ ?? 0);
  const maxZ = Number(params.maxZ ?? 0);
  for (const [label, value] of [
    ["minX", minX],
    ["maxX", maxX],
    ["minZ", minZ],
    ["maxZ", maxZ],
  ]) {
    if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647) {
      throw new RangeError(`${label} must be a signed 32-bit integer`);
    }
  }

  const buffer = new ArrayBuffer(STRUCTURE_REQUEST_BYTES);
  const view = new DataView(buffer);
  view.setUint32(0, ABI_VERSION, true);
  view.setUint8(4, versionCode);
  view.setInt8(5, mapDimension(params));
  view.setUint32(32, structureMask, true);
  view.setUint16(6, 0, true);
  view.setBigInt64(8, seed, true);
  view.setInt32(16, minX, true);
  view.setInt32(20, maxX, true);
  view.setInt32(24, minZ, true);
  view.setInt32(28, maxZ, true);
  return new Uint8Array(buffer);
}

export function decodeStructureResponse(bytes) {
  if (bytes.byteLength < STRUCTURE_RESPONSE_HEADER_BYTES) {
    throw new Error("WASM ABI structure response shorter than header");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const abiVersion = view.getUint32(0, true);
  if (abiVersion !== ABI_VERSION) {
    throw new Error(`Unsupported WASM ABI structure response version: ${abiVersion}`);
  }
  const status = view.getUint32(4, true);
  const count = view.getUint32(8, true);
  const reserved = view.getUint16(12, true);
  const errorLen = view.getUint16(14, true);

  if (status !== 0) {
    if (bytes.byteLength !== STRUCTURE_RESPONSE_HEADER_BYTES + errorLen) {
      throw new Error("WASM ABI structure error response length mismatch");
    }
    const error = textDecoder.decode(
      bytes.subarray(STRUCTURE_RESPONSE_HEADER_BYTES, STRUCTURE_RESPONSE_HEADER_BYTES + errorLen),
    );
    return {
      ok: false,
      abiVersion,
      errorCode: status,
      errorName: ERROR_CODES[status] ?? "UnknownError",
      error,
    };
  }

  const expected = count * STRUCTURE_PIN_RECORD_BYTES;
  if (
    reserved !== 0 ||
    errorLen !== 0 ||
    bytes.byteLength !== STRUCTURE_RESPONSE_HEADER_BYTES + expected
  ) {
    throw new Error("WASM ABI structure Ok response payload length mismatch");
  }
  const structures = new Array(count);
  let offset = STRUCTURE_RESPONSE_HEADER_BYTES;
  for (let i = 0; i < count; i++) {
    const code = view.getUint32(offset, true);
    const kind = STRUCTURE_NAMES_BY_CODE[code];
    if (!kind) {
      throw new Error(`Unknown structure code in WASM response: ${code}`);
    }
    structures[i] = {
      kind,
      x: view.getInt32(offset + 4, true),
      z: view.getInt32(offset + 8, true),
    };
    offset += STRUCTURE_PIN_RECORD_BYTES;
  }
  return {
    ok: true,
    abiVersion,
    structures,
  };
}

export function createWasiImports(getMemory) {
  return {
    wasi_snapshot_preview1: {
      // WASI preview 1 returns a little-endian u64 timestamp in nanoseconds.
      clock_time_get(clockId, _precision, timePtr) {
        let nanos;
        if (clockId === 0) { // Realtime, relative to the Unix epoch.
          nanos = BigInt(Date.now()) * 1_000_000n;
        } else if (clockId === 1) { // Monotonic, relative to the worker's time origin.
          nanos = BigInt(Math.floor(performance.now() * 1_000_000));
        } else {
          return 28; // EINVAL: no process or thread CPU clocks in the browser.
        }
        new DataView(getMemory().buffer).setBigUint64(timePtr >>> 0, nanos, true);
        return 0;
      },
      environ_sizes_get(countPtr, bytesPtr) {
        const view = new DataView(getMemory().buffer);
        view.setUint32(countPtr, 0, true);
        view.setUint32(bytesPtr, 0, true);
        return 0;
      },
      environ_get() {
        return 0;
      },
      fd_close() {
        return 8;
      },
      fd_fdstat_get() {
        return 8;
      },
      fd_prestat_get() {
        return 8;
      },
      fd_prestat_dir_name() {
        return 8;
      },
      fd_seek() {
        return 8;
      },
      fd_write(fd, iov, iovCount, writtenPtr) {
        const buffer = getMemory().buffer;
        const view = new DataView(buffer);
        const decoder = new TextDecoder();
        let total = 0;
        let text = "";
        for (let i = 0; i < iovCount; i++) {
          const ptr = view.getUint32(iov + i * 8, true);
          const len = view.getUint32(iov + i * 8 + 4, true);
          total += len;
          text += decoder.decode(new Uint8Array(buffer, ptr, len), { stream: true });
        }
        const message = text + decoder.decode();
        if (message) (fd === 2 ? console.error : console.log)(message);
        view.setUint32(writtenPtr, total, true);
        return 0;
      },
      proc_exit(code) {
        throw new Error(`WASM module exited with status ${code}`);
      },
    },
  };
}

export async function instantiateWasmEngine(source) {
  let instance;
  const imports = createWasiImports(() => instance.exports.memory);

  if (source instanceof WebAssembly.Module) {
    instance = await WebAssembly.instantiate(source, imports);
  } else if (typeof Response !== "undefined" && source instanceof Response) {
    const result = await WebAssembly.instantiateStreaming(source, imports);
    instance = result.instance;
  } else {
    const result = await WebAssembly.instantiate(source, imports);
    instance = result.instance;
  }

  const exports = instance.exports;
  exports._initialize?.();

  const abiVersion = exports.wasm_abi_version();
  if (abiVersion !== ABI_VERSION) {
    throw new Error(`Expected WASM ABI version ${ABI_VERSION}, got ${abiVersion}`);
  }

  function callRaw(fn, reqBytes) {
    const reqLen = reqBytes.byteLength;
    const reqPtr = reqLen > 0 ? exports.wasm_alloc(reqLen) : 0;
    if (reqLen > 0 && reqPtr === 0) {
      throw new Error("WASM allocator failed");
    }
    let resHandle = 0;
    try {
      if (reqLen > 0) {
        new Uint8Array(exports.memory.buffer, reqPtr, reqLen).set(reqBytes);
      }
      resHandle = fn(reqPtr, reqLen);
      const resPtr = exports.wasm_buffer_ptr(resHandle);
      const resLen = exports.wasm_buffer_len(resHandle);
      const copy = new Uint8Array(resLen);
      if (resLen > 0) {
        copy.set(new Uint8Array(exports.memory.buffer, resPtr, resLen));
      }
      return copy;
    } finally {
      if (resHandle !== 0) exports.wasm_buffer_free(resHandle);
      if (reqLen > 0) exports.wasm_dealloc(reqPtr, reqLen);
    }
  }

  function call(fn, paramsOrBytes) {
    const reqBytes =
      paramsOrBytes instanceof Uint8Array ? paramsOrBytes : encodeRequest(paramsOrBytes);
    return decodeResponse(callRaw(fn, reqBytes));
  }

  return {
    abiVersion,
    get memory() {
      return exports.memory;
    },
    validate(paramsOrBytes) {
      return call(exports.wasm_validate, paramsOrBytes);
    },
    scan(paramsOrBytes) {
      return call(exports.wasm_scan, paramsOrBytes);
    },
    areas(params) {
      const bytes = callRaw(exports.wasm_areas, encodeRequest(params));
      return JSON.parse(textDecoder.decode(bytes));
    },
    inspect(params) {
      const bytes = callRaw(exports.wasm_inspect, encodeRequest({ ...params, count: 1n }));
      return JSON.parse(textDecoder.decode(bytes));
    },
    biomes(paramsOrBytes) {
      const reqBytes =
        paramsOrBytes instanceof Uint8Array ? paramsOrBytes : encodeBiomeRequest(paramsOrBytes);
      return decodeBiomeResponse(callRaw(exports.wasm_biomes, reqBytes));
    },
    structures(paramsOrBytes) {
      const reqBytes =
        paramsOrBytes instanceof Uint8Array
          ? paramsOrBytes
          : encodeStructureRequest(paramsOrBytes);
      return decodeStructureResponse(callRaw(exports.wasm_structures, reqBytes));
    },
  };
}
