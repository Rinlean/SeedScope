const SVG_NS = "http://www.w3.org/2000/svg";
const CANVAS_SIZE = 320;
const MIN_VIEW_HALF_SPAN = 32;
// Leave tile borders within 256 samples at scale 64 and both axes under 16,384 blocks.
const MAX_VIEW_HALF_SPAN = 8064;
const ZOOM_STEP = 1.5;
const PAN_DEBOUNCE_MS = 110;
const SAFE_BLOCK_LIMIT = 2_147_480_000;
const MAX_STRUCTURE_SPAN = 16_384;
const MAX_SLIME_VIEW_SPAN = 2048;

export function isSlimeChunk(seed, cx, cz) {
  const s = typeof seed === "bigint" ? seed : BigInt(seed);
  const x = cx | 0;
  const z = cz | 0;
  const a = BigInt(Math.imul(Math.imul(x, x), 4987142));
  const b = BigInt(Math.imul(x, 5947611));
  const c = BigInt(Math.imul(z, z)) * 4392871n;
  const d = BigInt(Math.imul(z, 389711));
  const slimeSeed = BigInt.asIntN(64, s + a + b + c + d) ^ 987234911n;
  let state = (slimeSeed ^ 0x5deece66dn) & ((1n << 48n) - 1n);
  while (true) {
    state = (state * 0x5deece66dn + 0xbn) & ((1n << 48n) - 1n);
    const bits = Number(state >> 17n);
    const val = bits % 10;
    if (((bits - val + 9) | 0) >= 0) return val === 0;
  }
}

const OVERWORLD_STRUCTURES = Object.freeze([
  "village",
  "igloo",
  "pillager_outpost",
  "monument",
  "mansion",
  "ancient_city",
  "trial_chambers",
]);
const NETHER_STRUCTURES = Object.freeze(["fortress", "bastion", "ruined_portal_n"]);

export function structureKinds(dimension) {
  return dimension === "nether" ? [...NETHER_STRUCTURES] : [...OVERWORLD_STRUCTURES];
}

export const STRUCTURE_META = Object.freeze({
  monument: { label: "Monument", short: "M" },
  mansion: { label: "Mansion", short: "W" },
  ancient_city: { label: "Ancient city", short: "A" },
  trial_chambers: { label: "Trial chambers", short: "T" },
  fortress: { label: "Fortress", short: "F" },
  bastion: { label: "Bastion", short: "B" },
  ruined_portal_n: { label: "Ruined portal", short: "P" },
  village: { label: "Village", short: "V" },
  igloo: { label: "Igloo", short: "I" },
  pillager_outpost: { label: "Outpost", fullLabel: "Pillager Outpost", short: "O" },
});

// Canonical Java 1.21.1 / 1.21.4 / 1.21.5+ Overworld biome names and Cubiomes/AMIDST RGB palette
// matching oracle/cubiomes/util.c (biome2str + initBiomeColors).
export const OVERWORLD_BIOMES = Object.freeze({
  0: ["ocean", 0x000070],
  1: ["plains", 0x8db360],
  2: ["desert", 0xfa9418],
  3: ["windswept_hills", 0x606060],
  4: ["forest", 0x056621],
  5: ["taiga", 0x0b6a5f],
  6: ["swamp", 0x07f9b2],
  7: ["river", 0x0000ff],
  10: ["frozen_ocean", 0x7070d6],
  11: ["frozen_river", 0xa0a0ff],
  12: ["snowy_plains", 0xffffff],
  14: ["mushroom_fields", 0xff00ff],
  16: ["beach", 0xfade55],
  21: ["jungle", 0x507b0a],
  23: ["sparse_jungle", 0x60930f],
  24: ["deep_ocean", 0x000030],
  25: ["stony_shore", 0xa2a284],
  26: ["snowy_beach", 0xfaf0c0],
  27: ["birch_forest", 0x307444],
  29: ["dark_forest", 0x40511a],
  30: ["snowy_taiga", 0x31554a],
  32: ["old_growth_pine_taiga", 0x596651],
  34: ["windswept_forest", 0x5b7352],
  35: ["savanna", 0xbdb25f],
  36: ["savanna_plateau", 0xa79d64],
  37: ["badlands", 0xd94515],
  38: ["wooded_badlands", 0xb09765],
  44: ["warm_ocean", 0x0000ac],
  45: ["lukewarm_ocean", 0x000090],
  46: ["cold_ocean", 0x202070],
  47: ["deep_warm_ocean", 0x000050],
  48: ["deep_lukewarm_ocean", 0x000040],
  49: ["deep_cold_ocean", 0x202038],
  50: ["deep_frozen_ocean", 0x404090],
  129: ["sunflower_plains", 0xb5db88],
  131: ["windswept_gravelly_hills", 0x888888],
  132: ["flower_forest", 0x2d8e49],
  140: ["ice_spikes", 0xb4dcdc],
  155: ["old_growth_birch_forest", 0x589c6c],
  160: ["old_growth_spruce_taiga", 0x818e79],
  163: ["windswept_savanna", 0xe5da87],
  165: ["eroded_badlands", 0xff6d3d],
  168: ["bamboo_jungle", 0x849500],
  174: ["dripstone_caves", 0x4e3012],
  175: ["lush_caves", 0x283c00],
  177: ["meadow", 0x60a445],
  178: ["grove", 0x47726c],
  179: ["snowy_slopes", 0xc4c4c4],
  180: ["jagged_peaks", 0xdcdcc8],
  181: ["frozen_peaks", 0xb0b3ce],
  182: ["stony_peaks", 0x7b8f74],
  183: ["deep_dark", 0x031f29],
  184: ["mangrove_swamp", 0x2ccc8e],
  185: ["cherry_grove", 0xff91c8],
  186: ["pale_garden", 0x696d95],
  187: ["sulfur_caves", 0xc8b44c],
  188: ["dappled_forest", 0x4f8a42],
  189: ["ice_caves", 0x5eb8d9],
});

export const NETHER_BIOMES = Object.freeze({
  8: ["nether_wastes", 0xad4940],
  170: ["soul_sand_valley", 0x795845],
  171: ["crimson_forest", 0xd42253],
  172: ["warped_forest", 0x159687],
  173: ["basalt_deltas", 0x777080],
});
const BIOMES = { ...OVERWORLD_BIOMES, ...NETHER_BIOMES };

const BIOME_ID_BY_NAME = new Map(
  Object.entries(BIOMES).map(([id, [name]]) => [name, Number(id)]),
);

const BIOME_RGB = new Uint8Array(256 * 3);
for (let id = 0; id < 256; id++) {
  const hex = BIOMES[id]?.[1] ?? 0x223029;
  BIOME_RGB[id * 3] = (hex >> 16) & 0xff;
  BIOME_RGB[id * 3 + 1] = (hex >> 8) & 0xff;
  BIOME_RGB[id * 3 + 2] = hex & 0xff;
}

export function biomeNameById(id) {
  return BIOMES[id]?.[0] ?? `biome_${id}`;
}

export function biomeStrata(biomes) {
  const counts = new Map();
  for (const id of biomes) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([id, count]) => ({
    label: formatBiomeLabel(biomeNameById(id)),
    color: "#" + (ATLAS_INK[id] ?? BIOMES[id]?.[1] ?? 0x223029).toString(16).padStart(6, "0"),
    percent: count * 100 / biomes.length,
  }));
}

function formatBiomeLabel(name) {
  return name.replaceAll("_", " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function halfDistance(minimum, value) {
  const distance = value - minimum;
  return Number.isFinite(distance) ? distance / 2 : value / 2 - minimum / 2;
}

function computeScaleBar(viewHalfSpan) {
  // Align grid intervals and rulers with 16-block Minecraft chunk boundaries (16, 32, 64, ...).
  const scaleLimit = Math.max(viewHalfSpan * 0.42, 16);
  const scaleBlocks = 16 * 2 ** Math.floor(Math.log2(scaleLimit / 16));
  const scalePercent = 50 * (scaleBlocks / viewHalfSpan);
  return { scaleBlocks, scalePercent };
}

function chooseSampleScale(viewHalfSpan) {
  const span = 2 * viewHalfSpan;
  if (span <= 220) return 1;
  if (span <= 880) return 4;
  if (span <= 3520) return 16;
  return 64;
}

function tileRequestForView(view) {
  const scale = chooseSampleScale(Math.max(view.halfWidth, view.halfSpan));
  const minBlockX = view.centerX - view.halfWidth;
  const maxBlockX = view.centerX + view.halfWidth;
  const minBlockZ = view.centerZ - view.halfSpan;
  const maxBlockZ = view.centerZ + view.halfSpan;
  if (
    !Number.isFinite(minBlockX) || !Number.isFinite(maxBlockX) ||
    !Number.isFinite(minBlockZ) || !Number.isFinite(maxBlockZ) ||
    Math.abs(minBlockX) > SAFE_BLOCK_LIMIT || Math.abs(maxBlockX) > SAFE_BLOCK_LIMIT ||
    Math.abs(minBlockZ) > SAFE_BLOCK_LIMIT || Math.abs(maxBlockZ) > SAFE_BLOCK_LIMIT
  ) {
    return null;
  }
  const x = Math.floor(minBlockX / scale) - 1;
  const z = Math.floor(minBlockZ / scale) - 1;
  const maxX = Math.floor(maxBlockX / scale) + 1;
  const maxZ = Math.floor(maxBlockZ / scale) + 1;
  const width = clamp(maxX - x + 1, 1, 256);
  const height = clamp(maxZ - z + 1, 1, 256);
  return { scale, x, z, width, height };
}

function structureRequestForView(view) {
  const minX = Math.floor(view.centerX - view.halfWidth);
  const maxX = Math.ceil(view.centerX + view.halfWidth);
  const minZ = Math.floor(view.centerZ - view.halfSpan);
  const maxZ = Math.ceil(view.centerZ + view.halfSpan);
  const limit = SAFE_BLOCK_LIMIT - 2048;
  if (
    !Number.isFinite(minX) || !Number.isFinite(maxX) ||
    !Number.isFinite(minZ) || !Number.isFinite(maxZ) ||
    Math.abs(minX) > limit || Math.abs(maxX) > limit ||
    Math.abs(minZ) > limit || Math.abs(maxZ) > limit ||
    maxX - minX > MAX_STRUCTURE_SPAN || maxZ - minZ > MAX_STRUCTURE_SPAN
  ) {
    return null;
  }
  return { minX, maxX, minZ, maxZ };
}

function isRecipeStructureMatch(pin, targetPt, recipe, clusters) {
  if (!recipe || !targetPt) return false;
  const distSq = (pin.x - targetPt.x) ** 2 + (pin.z - targetPt.z) ** 2;
  return recipe.conditions.some(row => row.structure === pin.kind && !row.biomes?.length && !row.surround &&
    (row.kind === "count" ? distSq <= row.radius ** 2 : clusters.get(row)?.pinKeys.has(pinKey(pin))));
}

function isRecipeStructureKind(kind, recipe) {
  return recipe?.conditions.some(row => row.structure === kind);
}

function findMatchedStructureCluster(structures, targetPt, row) {
  const minCount = row.minimum;
  const r = row.cluster_radius;
  const searchSq = row.radius ** 2;
  const eligible = structures.filter((pin) => {
    if (pin.kind !== row.structure) return false;
    const dx = pin.x - targetPt.x;
    const dz = pin.z - targetPt.z;
    return dx * dx + dz * dz <= searchSq;
  });
  if (eligible.length < minCount) return null;

  const maxDiam = 2 * r;
  const maxDiamSq = maxDiam * maxDiam;
  const rSq = r * r;
  const rSqTol = rSq * (1 + 1e-12);

  if (minCount === 2) {
    for (let i = 0; i < eligible.length; i++) {
      const a = eligible[i];
      for (let j = i + 1; j < eligible.length; j++) {
        const b = eligible[j];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        if (dx * dx + dz * dz <= maxDiamSq) {
          return {
            centerX: (a.x + b.x) / 2,
            centerZ: (a.z + b.z) / 2,
            pinKeys: new Set([pinKey(a), pinKey(b)]),
          };
        }
      }
    }
    return null;
  }

  for (let i = 0; i < eligible.length; i++) {
    const a = eligible[i];
    for (let j = i + 1; j < eligible.length; j++) {
      const b = eligible[j];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const d2 = dx * dx + dz * dz;
      if (d2 === 0 || d2 > maxDiamSq) continue;
      const mx = 0.5 * dx;
      const mz = 0.5 * dz;
      const h2 = Math.max(0, rSq - 0.25 * d2);
      const scale = Math.sqrt(h2 / d2);
      const centers = h2 > 0
        ? [[mx - dz * scale, mz + dx * scale], [mx + dz * scale, mz - dx * scale]]
        : [[mx, mz]];
      for (const [cx, cz] of centers) {
        const members = [a, b];
        for (let k = 0; k < eligible.length; k++) {
          if (k === i || k === j) continue;
          const p = eligible[k];
          const px = p.x - a.x;
          const pz = p.z - a.z;
          if (px * px + pz * pz > maxDiamSq) continue;
          const ddx = px - cx;
          const ddz = pz - cz;
          if (ddx * ddx + ddz * ddz <= rSqTol) {
            members.push(p);
          }
        }
        if (members.length >= minCount) {
          return {
            centerX: a.x + cx,
            centerZ: a.z + cz,
            pinKeys: new Set(members.map(pinKey)),
          };
        }
      }
    }
  }
  return null;
}

function pinKey(pin) {
  return `${pin.kind}:${pin.x}:${pin.z}`;
}

function lookupTileBiome(tile, worldX, worldZ) {
  if (!tile) return null;
  const gx = Math.floor(worldX / tile.scale) - tile.originX;
  const gz = Math.floor(worldZ / tile.scale) - tile.originZ;
  if (gx < 0 || gz < 0 || gx >= tile.width || gz >= tile.height) return null;
  return tile.biomes[gz * tile.width + gx];
}

// Display-only inks. Sampling, matching, biome names and coordinates always use raw IDs.
const ATLAS_INK = {
  0:0x376080, 1:0xc6c57b, 2:0xe5b96c, 3:0x928a78, 4:0x487854, 5:0x3a695d,
  6:0x79ad91, 7:0x548eb1, 10:0x96bed0, 11:0xafd9e4, 12:0xeeeadd, 14:0xae7184,
  16:0xecd591, 21:0x647737, 23:0x8c9f54, 24:0x254965, 25:0xa69984, 26:0xddd5b7,
  27:0x79a361, 29:0x345340, 30:0x769883, 32:0x567662, 34:0x50694e, 35:0xc4aa56,
  36:0xb69547, 37:0xc46a48, 38:0xa7774c, 44:0x368da2, 45:0x3c7e98, 46:0x486888,
  47:0x246779, 48:0x2a5974, 49:0x324763, 50:0x527b99, 129:0xd9cc62, 131:0xaca69c,
  132:0x739c69, 140:0xb7dee4, 155:0x80a27c, 160:0x5f8171, 163:0xd5bc6a,
  165:0xd48655, 168:0x84923f, 174:0x855b3c, 175:0x789446, 177:0xa6b962,
  178:0x649888, 179:0xcccabb, 180:0xe2ddc6, 181:0xbfcbd5, 182:0x969d88,
  183:0x20304a, 184:0x438c73, 185:0xdb94a3, 186:0x9691a1,
};
let atlasMode = true;
try { atlasMode = localStorage.getItem("seedscope.palette") !== "canonical"; } catch {}

// Small world-aligned engraving marks stay fixed while panning. Never draw over an edge.
function inkSymbols(tile) {
  const {offscreenCtx: ctx, width, height, biomes, originX, originZ} = tile;
  for (let z = 3; z < height - 3; z++) {
    for (let x = 3; x < width - 3; x++) {
      const wx = x + originX, wz = z + originZ;
      // One lightly offset motif per 19×17 sample cell, independent of tile boundaries.
      const col = Math.floor(wx / 19), row = Math.floor(wz / 17);
      const hash = Math.imul(col, 73856093) ^ Math.imul(row, 19349663);
      if (wx - col * 19 !== 5 + (hash & 7) || wz - row * 17 !== 5 + ((hash >>> 8) & 7)) continue;
      const i = z * width + x, id = biomes[i];
      if ([i-3,i+3,i-3*width,i+3*width].some(j => biomes[j] !== id)) continue;
      ctx.fillStyle = "#1435262b";
      if ([6,184,0,7,24,44,45,46].includes(id)) {
        ctx.fillRect(x-2,z,4,1);
        ctx.fillRect(x,z+2,3,1);
        if (id === 6 || id === 184) {
          ctx.fillRect(x-1,z-2,1,2);
          ctx.fillRect(x+1,z-3,1,3);
        }
      } else if ([4,5,27,29,30,32,34,160].includes(id)) {
        ctx.fillRect(x,z-3,1,6);
        ctx.fillRect(x-1,z-2,3,2);
        ctx.fillRect(x-2,z,5,1);
      } else if (id === 1 || id === 177) {
        ctx.fillRect(x,z-1,1,2);
        ctx.fillRect(x-2,z,1,1);
        ctx.fillRect(x+2,z,1,1);
      }
    }
  }
}

function paintTileOffscreen(tile, highlightIds) {
  const { width, height, biomes } = tile;
  if (!tile.offscreen) {
    const offscreen = document.createElement("canvas");
    offscreen.width = width;
    offscreen.height = height;
    tile.offscreen = offscreen;
    tile.offscreenCtx = offscreen.getContext("2d");
    tile.imageData = tile.offscreenCtx.createImageData(width, height);
  }
  const data = tile.imageData.data;
  const hasHighlight = highlightIds !== null && highlightIds.size > 0;

  for (let gz = 0; gz < height; gz++) {
    const rowOffset = gz * width;
    for (let gx = 0; gx < width; gx++) {
      const idx = rowOffset + gx;
      const id = biomes[idx];
      let r = BIOME_RGB[id * 3];
      let g = BIOME_RGB[id * 3 + 1];
      let b = BIOME_RGB[id * 3 + 2];

      const ink = ATLAS_INK[id];
      if (atlasMode && ink !== undefined) {
        const edge = (gx && biomes[idx-1] !== id) || (gz && biomes[idx-width] !== id);
        const shade = edge ? -26 : 0;
        r = (ink >> 16) + shade;
        g = ((ink >> 8) & 255) + shade;
        b = (ink & 255) + shade;
      }
      if (hasHighlight) {
        if (highlightIds.has(id)) {
          const isEdge =
            (gx > 0 && !highlightIds.has(biomes[idx - 1])) ||
            (gx + 1 < width && !highlightIds.has(biomes[idx + 1])) ||
            (gz > 0 && !highlightIds.has(biomes[idx - width])) ||
            (gz + 1 < height && !highlightIds.has(biomes[idx + width]));
          if (isEdge) {
            r = Math.min(255, Math.round(r * 0.45 + 243 * 0.55));
            g = Math.min(255, Math.round(g * 0.45 + 244 * 0.55));
            b = Math.min(255, Math.round(b * 0.45 + 233 * 0.55));
          }
        } else {
          const lum = r * 0.299 + g * 0.587 + b * 0.114;
          r = Math.round(lum * 0.24 + r * 0.14 + 10);
          g = Math.round(lum * 0.24 + g * 0.14 + 14);
          b = Math.round(lum * 0.24 + b * 0.14 + 12);
        }
      }

      const px = idx * 4;
      data[px] = r;
      data[px + 1] = g;
      data[px + 2] = b;
      data[px + 3] = 255;
    }
  }
  tile.offscreenCtx.putImageData(tile.imageData, 0, 0);
  if (atlasMode && !hasHighlight) inkSymbols(tile);
}

function collectRecipeBiomeNames(recipe) {
  if (!recipe) return [];
  const names = [];
  for (const name of [recipe.centerBiome, ...recipe.conditions.flatMap(row => row.biomes ?? [])]) {
    if (name && BIOME_ID_BY_NAME.has(name) && !names.includes(name)) {
      names.push(name);
    }
  }
  return names;
}

export function projectCoordinates({ target, afk, huts }) {
  const points = [
    { label: "Target", kind: "target", coordinates: target },
    ...(afk ? [{ label: "Candidate AFK", kind: "afk", coordinates: afk }] : []),
    ...(huts ?? []).map((coordinates, index) => ({ label: "Hut " + (index + 1), kind: "hut", coordinates })),
  ];
  const xs = points.map(({ coordinates }) => coordinates[0]);
  const zs = points.map(({ coordinates }) => coordinates[1]);
  const minX = Math.min(...xs);
  const minZ = Math.min(...zs);
  const halfWidth = halfDistance(minX, Math.max(...xs));
  const halfHeight = halfDistance(minZ, Math.max(...zs));
  const halfSpan = Math.max(halfWidth, halfHeight, 4);

  // The common scale leaves 8% padding around the widest extent.
  const project = (value, minimum, extent) =>
    50 + 84 * (halfDistance(minimum, value) / halfSpan - extent / halfSpan / 2);

  const scaleLimit = halfSpan / 2;
  const scaleUnit = 10 ** Math.floor(Math.log10(scaleLimit));
  const scaleBlocks = (scaleLimit / scaleUnit >= 5 ? 5 : scaleLimit / scaleUnit >= 2 ? 2 : 1) * scaleUnit;

  return {
    points: points.map(({ label, kind, coordinates: [x, z] }) => ({
      label,
      kind,
      x,
      z,
      left: project(x, minX, halfWidth),
      top: project(z, minZ, halfHeight),
    })),
    scaleBlocks,
    scalePercent: 42 * (scaleBlocks / halfSpan),
  };
}

export function disposeCoordinatePlot(mount) {
  if (mount && typeof mount.__plotDispose === "function") {
    mount.__plotDispose();
    mount.__plotDispose = null;
  }
  if (mount) {
    mount.__plotUpdateFarmOverlay = null;
    mount.__plotUpdateSurroundOverlay = null;
  }
}

export function renderCoordinatePlot(mount, coordinates, options = {}) {
  disposeCoordinatePlot(mount);

  const {
    seed = null,
    version = "1.21.4",
    recipe: sourceRecipe = null,
    dimension = "overworld",
    heights = { overworld: 64, nether: 64 },
    sampleBiomes = null,
    sampleStructures = null,
    farmAfks = [],
    slimeChunks = null,
    hasSlimeCondition = false,
    showSlimeChunks = undefined,
    surroundOverlay = null,
  } = options;
  const surroundState = { overlay: surroundOverlay };
  const nether = dimension === "nether";
  const kinds = structureKinds(dimension);
  const recipeHasSlime = Boolean(
    hasSlimeCondition || sourceRecipe?.conditions?.some((row) => row.kind === "slime_cluster"),
  );
  const seedBigInt = seed !== null ? (typeof seed === "bigint" ? seed : BigInt(seed)) : null;
  const recipe = sourceRecipe && {
    ...sourceRecipe,
    ...(nether && { mode: "general", spawnRadius: 0, centerBiome: "" }),
    conditions: sourceRecipe.conditions.filter(row => (row.dimension ?? "overworld") === dimension),
  };
  const projected = projectCoordinates(nether ? { target: coordinates.target.map(v => v / 8) } : coordinates);
  const points = projected.points;
  const doc = mount.ownerDocument;

  const xs = points.map((p) => p.x);
  const zs = points.map((p) => p.z);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  const initialCenterX = minX + halfDistance(minX, maxX);
  const initialCenterZ = minZ + halfDistance(minZ, maxZ);
  const rawHalfSpan = recipe?.mode === "general"
    ? Math.max(64, ...recipe.conditions.map(row => row.radius ?? 0))
    : Math.max(halfDistance(minX, maxX), halfDistance(minZ, maxZ), 4);
  const initialHalfSpan = clamp(rawHalfSpan / (recipe?.mode === "general" ? 0.84 : 0.48), MIN_VIEW_HALF_SPAN, MAX_VIEW_HALF_SPAN);

  const view = {
    centerX: initialCenterX,
    centerZ: initialCenterZ,
    halfSpan: initialHalfSpan,
    aspect: 1,
    get limit() { return MAX_VIEW_HALF_SPAN / Math.max(1, this.aspect); },
    get fit() { return Math.min(this.limit, initialHalfSpan / Math.min(1, this.aspect)); },
    get halfWidth() { return this.halfSpan * this.aspect; },
  };

  const recipeBiomes = collectRecipeBiomeNames(recipe);
  const mapState = {
    disposed: false,
    showBiomes: Boolean(sampleBiomes && seed !== null),
    showHighlights: true,
    showStructures: Boolean(sampleStructures && seed !== null),
    showSlimeChunks: !nether && seed !== null && (showSlimeChunks ?? recipeHasSlime),
    enabledStructures: new Set(kinds),
    highlightValue: "",
    hoveredWorld: null,
    hoveredPin: null,
    selectedPointIndex: null,
    selectedPinKey: null,
    tile: null,
    tileKey: null,
    requestSeq: 0,
    abortController: null,
    debounceTimer: null,
    structures: [],
    structuresKey: null,
    clusters: new Map(),
    structureRequestSeq: 0,
    structureAbortController: null,
    structureDebounceTimer: null,
    dragging: false,
    dragPointerId: null,
    dragStartClientX: 0,
    dragStartClientY: 0,
    dragStartCenterX: 0,
    dragStartCenterZ: 0,
    dragMoved: false,
  };

  const slimeState = {
    farmAfks,
    slimeChunks,
    matchedChunkKeys: new Set((slimeChunks ?? []).map(([cx, cz]) => `${cx},${cz}`)),
    markers: [],
    afkRingNoteItem: null,
  };

  const field = doc.createElement("div");
  field.className = "plot-field";
  field.dataset.biomeState = mapState.showBiomes ? "loading" : "idle";
  field.dataset.structureState = mapState.showStructures ? "loading" : "idle";
  field.dataset.slimeState = nether ? "disabled" : mapState.showSlimeChunks ? "ready" : "hidden";
  field.dataset.structureCount = "0";

  const toolbar = doc.createElement("div");
  toolbar.className = "plot-toolbar";

  const navGroup = doc.createElement("div");
  navGroup.className = "plot-nav-group";
  navGroup.setAttribute("role", "group");
  navGroup.setAttribute("aria-label", "Map controls");

  const makeToolButton = (label, action, ariaLabel, pressed = null) => {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "plot-tool-btn";
    btn.dataset.mapAction = action;
    btn.textContent = label;
    btn.setAttribute("aria-label", ariaLabel);
    if (pressed !== null) btn.setAttribute("aria-pressed", String(pressed));
    return btn;
  };

  const zoomInBtn = makeToolButton("", "zoom-in", "Zoom in");
  const zoomOutBtn = makeToolButton("", "zoom-out", "Zoom out");
  zoomInBtn.innerHTML = '<svg class="lucide" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h14M12 5v14"/></svg>';
  zoomOutBtn.innerHTML = '<svg class="lucide" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h14"/></svg>';
  const resetBtn = makeToolButton("Fit", "reset", "Reset map view to fit match");
  const biomesBtn = makeToolButton("Biomes", "toggle-biomes", "Toggle generated biome layer", mapState.showBiomes);
  if (!sampleBiomes || seed === null) biomesBtn.disabled = true;
  const structuresBtn = makeToolButton("Pins", "toggle-structures", "Toggle confirmed Overworld structure pins", mapState.showStructures);
  if (!sampleStructures || seed === null) structuresBtn.disabled = true;
  const slimeBtn = makeToolButton("Slime chunks", "toggle-slime", "Toggle Overworld slime chunks layer", !nether && mapState.showSlimeChunks);
  slimeBtn.dataset.layer = "slime";
  if (nether) {
    slimeBtn.disabled = true;
    slimeBtn.title = "Slime chunks are Overworld-only";
    slimeBtn.setAttribute("aria-pressed", "false");
  } else if (seed === null) {
    slimeBtn.disabled = true;
  }
  const highlightsBtn = makeToolButton("Highlights", "toggle-highlights", "Toggle match highlights", mapState.showHighlights);
  const expand = makeToolButton("Expand map", "expand", "Expand map");
  expand.id = "expand-map";
  const shell = mount.closest(".shell");
  function expandMap(active) {
    shell?.classList.toggle("map-expanded", active);
    expand.textContent = active ? "Restore map" : "Expand map";
    expand.setAttribute("aria-label", expand.textContent);
    expand.setAttribute("aria-expanded", String(active));
  }
  expandMap(options.expanded ?? false);
  expand.onclick = () => {
    expandMap(expand.getAttribute("aria-expanded") !== "true");
    expand.focus();
  };
  const layerToggle = makeToolButton("Layers", "layers", "Map layers");
  layerToggle.setAttribute("aria-controls", "map-layers");
  layerToggle.setAttribute("aria-expanded", "false");
  navGroup.append(zoomInBtn, zoomOutBtn, resetBtn, layerToggle, expand);
  for (const [label, dx, dz] of [["west", -1, 0], ["north", 0, -1], ["south", 0, 1], ["east", 1, 0]]) {
    const pan = makeToolButton(dx ? (dx < 0 ? "←" : "→") : (dz < 0 ? "↑" : "↓"), "pan-" + label, "Pan " + label);
    pan.onclick = () => setView(view.centerX + dx * view.halfSpan * .3, view.centerZ + dz * view.halfSpan * .3, view.halfSpan);
    navGroup.append(pan);
  }

  const direction = doc.createElement("p");
  direction.className = "plot-direction";
  direction.textContent = "−Z ↑  ·  +X →";
  const controls = doc.createElement("div");
  controls.className = "map-dimension-controls";
  controls.innerHTML = `<label>Dimension <select id="map-dimension">
    <option value="overworld">Overworld</option><option value="nether">Nether</option>
    <option value="end" disabled>End (unsupported)</option></select></label>
    <label>Y <input id="map-y" type="number" step="1" required></label>`;
  const selector = controls.querySelector("select");
  const height = controls.querySelector("input");
  selector.value = dimension;
  Object.assign(height, { min: nether ? 0 : -64, max: nether ? 127 : 319, value: heights[dimension] });
  selector.onchange = () => {
    const expanded = expand.getAttribute("aria-expanded") === "true";
    renderCoordinatePlot(mount, coordinates, {
      ...options,
      dimension: selector.value,
      heights,
      expanded,
      farmAfks: slimeState.farmAfks,
      slimeChunks: slimeState.slimeChunks,
      hasSlimeCondition: recipeHasSlime,
      surroundOverlay: surroundState.overlay,
    });
    mount.querySelector("#map-dimension").focus({ preventScroll: true });
  };
  height.onchange = () => {
    if (!height.reportValidity()) {
      height.value = heights[dimension];
      return;
    }
    heights[dimension] = height.valueAsNumber;
    if (mapState.showBiomes) field.dataset.biomeState = "loading";
    if (mapState.showStructures) field.dataset.structureState = "loading";
    scheduleBiomeFetch(true);
    scheduleStructureFetch(true);
  };
  navGroup.insertBefore(controls, layerToggle);
  toolbar.append(navGroup);

  const grid = doc.createElement("div");
  grid.className = "plot-grid";
  grid.tabIndex = 0;
  grid.setAttribute("role", "application");
  grid.setAttribute(
    "aria-label",
    "Interactive seed inspection map. Drag or use arrow keys to pan, scroll or press plus and minus to zoom, press 0 to fit.",
  );

  const canvas = doc.createElement("canvas");
  canvas.className = "plot-biome-canvas";
  canvas.width = CANVAS_SIZE;
  canvas.height = CANVAS_SIZE;
  canvas.setAttribute("aria-hidden", "true");
  const ctx = canvas.getContext("2d");

  const overlay = doc.createElementNS(SVG_NS, "svg");
  overlay.setAttribute("class", "plot-overlay");
  overlay.setAttribute("preserveAspectRatio", "none");
  overlay.setAttribute("viewBox", "0 0 100 100");
  overlay.setAttribute("aria-hidden", "true");

  const structuresLayer = doc.createElement("div");
  structuresLayer.className = "plot-structures-layer";

  grid.append(canvas, overlay, structuresLayer);

  const highlightBar = doc.createElement("div");
  highlightBar.className = "plot-highlight-bar";
  const highlightLabel = doc.createElement("label");
  highlightLabel.className = "plot-highlight-label";
  const highlightCaption = doc.createElement("span");
  highlightCaption.textContent = "Highlight biome";
  const highlightSelect = doc.createElement("select");
  highlightSelect.className = "plot-highlight-select";
  highlightSelect.setAttribute("aria-label", "Highlight biome on map");
  if (!sampleBiomes || seed === null) highlightSelect.disabled = true;
  highlightLabel.append(highlightCaption, highlightSelect);
  highlightBar.append(highlightLabel);

  const structureBar = doc.createElement("div");
  structureBar.className = "plot-structure-bar";
  structureBar.setAttribute("role", "group");
  structureBar.setAttribute("aria-label", "Structure pin filters");
  structureBar.hidden = !mapState.showStructures;
  const structureChips = new Map();
  for (const kind of kinds) {
    const meta = STRUCTURE_META[kind];
    const chip = doc.createElement("button");
    chip.type = "button";
    chip.className = `plot-structure-chip plot-structure-chip--${kind}`;
    if (isRecipeStructureKind(kind, recipe)) chip.classList.add("is-recipe-active");
    chip.dataset.structureKind = kind;
    chip.setAttribute("aria-pressed", "true");
    chip.setAttribute("aria-label", `Toggle ${meta.fullLabel ?? meta.label} pins`);

    const swatch = doc.createElement("span");
    swatch.className = `plot-structure-swatch plot-structure-swatch--${kind}`;
    swatch.setAttribute("aria-hidden", "true");
    swatch.textContent = meta.short;

    const labelEl = doc.createElement("span");
    labelEl.textContent = meta.label;

    const countEl = doc.createElement("span");
    countEl.className = "plot-structure-count";
    countEl.textContent = "0";

    chip.append(swatch, labelEl, countEl);
    structureBar.append(chip);
    structureChips.set(kind, { chip, countEl });
  }

  const footer = doc.createElement("div");
  footer.className = "plot-footer";
  const scaleEl = doc.createElement("p");
  scaleEl.className = "plot-scale";
  const readoutEl = doc.createElement("p");
  readoutEl.className = "plot-readout";
  const slimeNoteEl = doc.createElement("p");
  slimeNoteEl.className = "plot-slime-note";
  slimeNoteEl.textContent = "Zoom in (≤2,048 blocks) to view slime chunks";
  slimeNoteEl.hidden = true;
  footer.append(scaleEl, readoutEl, slimeNoteEl);

  const retry = doc.createElement("button");
  retry.type = "button";
  retry.className = "button small retry-terrain";
  retry.textContent = "Retry terrain";
  retry.addEventListener("click", () => scheduleBiomeFetch(true));
  const frame = doc.createElement("div");
  frame.className = "survey-frame";
  const rulers = doc.createElement("div");
  rulers.className = "survey-rulers";
  rulers.setAttribute("aria-hidden", "true");
  frame.append(grid, rulers);
  field.append(toolbar, frame, footer, retry);
  const layers = doc.createElement("div");
  layers.className = "map-layers";
  const palette = doc.createElement("select");
  palette.className = "plot-palette";
  palette.id = "palette";
  palette.add(new Option("Field atlas", "atlas"));
  palette.add(new Option("Cubiomes colors", "canonical"));
  palette.value = atlasMode ? "atlas" : "canonical";
  const paletteLabel = doc.createElement("label");
  paletteLabel.className = "plot-highlight-label";
  paletteLabel.append("Map style", palette);
  palette.addEventListener("change", () => {
    atlasMode = palette.value === "atlas";
    try { localStorage.setItem("seedscope.palette", palette.value); } catch {}
    if (mapState.tile) {
      paintTileOffscreen(mapState.tile, activeHighlightIds());
      drawBiomeCanvas();
    }
  });
  layers.id = "map-layers";
  layers.hidden = true;
  layerToggle.onclick = () => {
    layers.hidden = !layers.hidden;
    layerToggle.setAttribute("aria-expanded", String(!layers.hidden));
  };
  layers.append(biomesBtn, structuresBtn, slimeBtn, highlightsBtn, paletteLabel, highlightBar, structureBar);
  const note = doc.createElement("small");
  note.textContent = (nether ? "Overworld structures and hut layers are hidden in the Nether. " : "") +
    "Pins show all starts. Check biome-restricted matches in the Inspector.";
  layers.append(note);
  layers.append(direction, ...navGroup.querySelectorAll('[data-map-action^="pan-"]'));
  toolbar.append(layers);

  const legend = doc.createElement("ul");
  legend.id = "coordinates";
  legend.className = "plot-coordinates";
  legend.setAttribute("role", "list");
  legend.setAttribute("aria-label", "Exact coordinates");

  const copyTimers = new WeakMap();
  let lastCopyAnnouncement = "";
  function reportCopyOutcome(button, ok, labelText) {
    const statusEl = doc.getElementById("copy-coord-status");
    clearTimeout(copyTimers.get(button));
    button.removeAttribute("data-copied");
    button.removeAttribute("data-failed");
    let message = ok ? `Copied ${labelText}` : "Copy failed";
    if (message === lastCopyAnnouncement) message += "\u00A0";
    lastCopyAnnouncement = message;
    if (statusEl) statusEl.textContent = "";
    void button.offsetWidth;
    button.setAttribute(ok ? "data-copied" : "data-failed", "");
    if (statusEl) requestAnimationFrame(() => {
      if (mapState.disposed) return;
      statusEl.textContent = message;
    });
    copyTimers.set(button, setTimeout(() => {
      button.removeAttribute("data-copied");
      button.removeAttribute("data-failed");
      if (!mapState.disposed && statusEl && statusEl.textContent === message) statusEl.textContent = "";
    }, 2000));
  }

  function createCoordinateActions(label, x, z) {
    const coordsText = `${x}, ${z}`;
    const tpText = `/tp @s ${x} ~ ${z}`;
    const actions = doc.createElement("span");
    actions.className = "plot-coordinate-actions";

    const makeBtn = (kind, text, ariaLabel, title, announceLabel) => {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "button small plot-copy-btn";
      btn.dataset.copyKind = kind;
      btn.dataset.copyText = text;
      btn.setAttribute("aria-label", ariaLabel);
      btn.title = title;
      if (kind === "coords") {
        btn.innerHTML = '<svg aria-hidden="true" class="lucide" viewBox="0 0 24 24"><rect width="14" height="14" x="8" y="8" rx="2" ry="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" /></svg>';
      } else {
        btn.textContent = "/tp";
      }
      btn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(text);
          reportCopyOutcome(btn, true, announceLabel);
        } catch {
          reportCopyOutcome(btn, false, announceLabel);
        }
      });
      return btn;
    };

    actions.append(
      makeBtn("coords", coordsText, `Copy ${label} coordinates (${coordsText})`, `Copy ${coordsText}`, `${label} coordinates`),
      makeBtn("tp", tpText, `Copy /tp command for ${label} (${coordsText})`, `Copy ${tpText}`, `/tp for ${label}`),
    );
    return actions;
  }

  const landmarks = doc.createElement("li");
  landmarks.className = "landmarks";
  const bearingLabel = doc.createElement("span");
  bearingLabel.className = "bearing-label";
  bearingLabel.hidden = true;
  grid.append(bearingLabel);
  let bearing;
  function drawBearing() {
    overlay.querySelector(".bearing-vector")?.remove();
    bearingLabel.hidden = !bearing;
    if (!bearing) return;
    const start = points[0];
    const x1 = toPercentX(start.x), y1 = toPercentZ(start.z);
    const x2 = toPercentX(bearing.x), y2 = toPercentZ(bearing.z);
    const line = doc.createElementNS(SVG_NS, "line");
    line.setAttribute("class", "bearing-vector");
    for (const [key, value] of Object.entries({ x1, y1, x2, y2 })) line.setAttribute(key, value);
    overlay.append(line);
    bearingLabel.textContent = bearing.caption;
    bearingLabel.style.left = (x1 + x2) / 2 + "%";
    bearingLabel.style.top = (y1 + y2) / 2 + "%";
  }
  function clearBearing() {
    bearing = null;
    drawBearing();
  }
  function bindBearing(button, point) {
    const dx = point.x - points[0].x, dz = point.z - points[0].z;
    // The target has no bearing, but tapping it should still reveal the map.
    button.addEventListener("click", () => {
      if (shell?.dataset.tab === "inspector" && doc.getElementById("phone-tabs")?.offsetHeight) {
        doc.getElementById("tab-map").click();
        grid.focus({preventScroll: true});
      }
    });
    if (!dx && !dz) {
      button.addEventListener("click", clearBearing);
      return;
    }
    const angle = (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360;
    const compass = ["N","NE","E","SE","S","SW","W","NW"][Math.round(angle / 45) % 8];
    const caption = Math.round(Math.hypot(dx, dz)) + " blocks · " + compass + " " + Math.round(angle) % 360 + "°";
    const note = doc.createElement("small");
    note.textContent = caption;
    button.append(note);
    button.setAttribute("aria-label", button.ariaLabel + ", " + caption + " from target");
    const show = () => {
      bearing = { x: point.x, z: point.z, caption, button };
      drawBearing();
    };
    const clear = () => {
      if (bearing?.button !== button) return;
      clearBearing();
    };
    button.addEventListener("mouseenter", show);
    button.addEventListener("focus", show);
    button.addEventListener("click", show);
    button.addEventListener("mouseleave", () => { if (doc.activeElement !== button) clear(); });
    button.addEventListener("blur", clear);
  }

  const markerEls = [];
  const rowButtons = [];
  const rowBiomeBadges = [];
  let structurePinEls = [];

  for (const [index, point] of points.entries()) {
    const marker = doc.createElement("span");
    marker.className = "plot-marker plot-marker--" + point.kind;
    marker.dataset.pointIndex = String(index);
    marker.title = `${point.label} (X ${point.x}, Z ${point.z})`;
    grid.append(marker);
    markerEls.push(marker);

    const item = doc.createElement("li");
    item.className = "plot-coordinate-row";
    const rowBtn = doc.createElement("button");
    rowBtn.type = "button";
    rowBtn.className = "plot-coordinate-btn";
    rowBtn.dataset.pointIndex = String(index);
    rowBtn.setAttribute("aria-label", `Center map on ${point.label} at X ${point.x}, Z ${point.z}`);

    const symbol = doc.createElement("span");
    symbol.className = "plot-marker plot-marker--" + point.kind;
    symbol.setAttribute("aria-hidden", "true");

    const name = doc.createElement("strong");
    name.textContent = point.label;

    const value = doc.createElement("code");
    value.textContent = "X " + point.x + ", Z " + point.z;

    const biomeBadge = doc.createElement("span");
    biomeBadge.className = "plot-point-biome";
    biomeBadge.hidden = true;

    rowBtn.append(symbol, name, " ", value, biomeBadge);
    const afk = points.find(p => p.kind === "afk");
    if (afk && point.kind === "hut") {
      const distance = doc.createElement("small");
      const blocks = Math.hypot(point.x - afk.x, point.z - afk.z);
      distance.className = "hut-distance";
      distance.textContent = blocks.toFixed(1) + " blocks from AFK";
      if (recipe?.hutRadius > 0) {
        distance.textContent = blocks.toFixed(1) + " / " + recipe.hutRadius + " blocks from AFK";
        const scale = doc.createElement("span");
        scale.className = "radius-scale";
        scale.style.setProperty("--used", Math.min(100, 100 * blocks / recipe.hutRadius) + "%");
        scale.title = "Hut radius: " + recipe.hutRadius + " blocks";
        distance.append(scale);
      }
      rowBtn.append(distance);
    }
    item.append(rowBtn, createCoordinateActions(point.label, point.x, point.z));
    legend.append(item);

    bindBearing(rowBtn, point);
    rowButtons.push(rowBtn);
    rowBiomeBadges.push(biomeBadge);
  }

  function syncFarmAfkUi() {
    for (const {marker, item} of slimeState.markers) {
      marker.remove();
      item.remove();
    }
    slimeState.markers = [];
    slimeState.afkRingNoteItem?.remove();
    slimeState.afkRingNoteItem = null;

    const hasWitchAfk = points.some((p) => p.kind === "afk");
    for (const activeFarmAfk of nether ? [] : slimeState.farmAfks) {
      const label = activeFarmAfk.label ?? "Slime AFK";
      const rx = Number(activeFarmAfk.x.toFixed(1));
      const rz = Number(activeFarmAfk.z.toFixed(1));
      const marker = doc.createElement("span");
      marker.className = "plot-marker plot-marker--afk";
      marker.dataset.farmAfk = "true";
      marker.title = `${label} (X ${rx}, Z ${rz})`;
      grid.append(marker);


      const item = doc.createElement("li");
      item.className = "plot-coordinate-row";
      const rowBtn = doc.createElement("button");
      rowBtn.type = "button";
      rowBtn.className = "plot-coordinate-btn";
      rowBtn.setAttribute("aria-label", `Center map on ${label} at X ${rx}, Z ${rz}`);
      const symbol = doc.createElement("span");
      symbol.className = "plot-marker plot-marker--afk";
      symbol.setAttribute("aria-hidden", "true");
      const name = doc.createElement("strong");
      name.textContent = label;
      const value = doc.createElement("code");
      value.textContent = `X ${rx}, Z ${rz}`;
      rowBtn.append(symbol, name, " ", value);
      bindBearing(rowBtn, activeFarmAfk);
      rowBtn.addEventListener("mouseenter", () => marker.classList.add("is-hovered"));
      rowBtn.addEventListener("mouseleave", () => marker.classList.remove("is-hovered"));
      rowBtn.addEventListener("click", () => {
        mapState.selectedPinKey = null;
        mapState.selectedPointIndex = null;
        setView(activeFarmAfk.x, activeFarmAfk.z, view.halfSpan, { immediate: true });
      });
      item.append(rowBtn, createCoordinateActions(label, rx, rz));
      legend.insertBefore(item, landmarks);
      slimeState.markers.push({marker, item, point: activeFarmAfk});
    }

    if (!nether && (hasWitchAfk || slimeState.markers.length)) {
      const noteItem = doc.createElement("li");
      noteItem.className = "plot-afk-ring-note";
      noteItem.textContent = "Rings: 24-block no-spawn / 128-block despawn (horizontal)";
      legend.insertBefore(noteItem, landmarks);
      slimeState.afkRingNoteItem = noteItem;
    }
  }
  legend.append(landmarks);
  syncFarmAfkUi();

  function toPercentX(worldX) {
    return 50 + 50 * ((worldX - view.centerX) / view.halfWidth);
  }

  function toPercentZ(worldZ) {
    return 50 + 50 * ((worldZ - view.centerZ) / view.halfSpan);
  }

  function radiusToPercent(blocks) {
    return 50 * (blocks / view.halfSpan);
  }

  function activeHighlightIds() {
    if (!mapState.highlightValue) return null;
    if (mapState.highlightValue === "__recipe__") {
      const ids = new Set();
      for (const name of recipeBiomes) {
        const id = BIOME_ID_BY_NAME.get(name);
        if (id !== undefined) ids.add(id);
      }
      return ids.size > 0 ? ids : null;
    }
    const id = BIOME_ID_BY_NAME.get(mapState.highlightValue);
    return id !== undefined ? new Set([id]) : null;
  }

  function populateHighlightOptions() {
    const current = mapState.highlightValue;
    const optionsList = [["", "None (full color)"]];
    if (recipeBiomes.length > 0) {
      optionsList.push(["__recipe__", `Recipe biomes (${recipeBiomes.join(", ")})`]);
    }
    const visibleNames = new Set(["swamp"]);
    for (const name of recipeBiomes) visibleNames.add(name);
    if (mapState.tile) {
      const seen = new Set();
      const biomes = mapState.tile.biomes;
      for (let i = 0; i < biomes.length; i++) seen.add(biomes[i]);
      for (const id of seen) {
        if (BIOMES[id]) visibleNames.add(BIOMES[id][0]);
      }
    }
    const sorted = [...visibleNames].sort((a, b) => a.localeCompare(b));
    for (const name of sorted) {
      optionsList.push([name, `${formatBiomeLabel(name)} (${name})`]);
    }

    const fragment = doc.createDocumentFragment();
    let stillValid = false;
    for (const [value, text] of optionsList) {
      const option = doc.createElement("option");
      option.value = value;
      option.textContent = text;
      if (value === current) stillValid = true;
      fragment.append(option);
    }
    highlightSelect.replaceChildren(fragment);
    mapState.highlightValue = stillValid ? current : "";
    highlightSelect.value = mapState.highlightValue;
    field.dataset.highlightedBiome = mapState.highlightValue;
  }

  function drawBiomeCanvas() {
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!mapState.showBiomes || !mapState.tile || !mapState.tile.offscreen) {
      canvas.hidden = !mapState.showBiomes;
      return;
    }
    canvas.hidden = false;
    const tile = mapState.tile;
    const viewSpan = 2 * view.halfSpan;
    const viewMinX = view.centerX - view.halfWidth;
    const viewMinZ = view.centerZ - view.halfSpan;
    const tileMinX = tile.originX * tile.scale;
    const tileMinZ = tile.originZ * tile.scale;
    const tileSpanX = tile.width * tile.scale;
    const tileSpanZ = tile.height * tile.scale;

    const destX = ((tileMinX - viewMinX) / (2 * view.halfWidth)) * canvas.width;
    const destY = ((tileMinZ - viewMinZ) / viewSpan) * canvas.height;
    const destW = (tileSpanX / (2 * view.halfWidth)) * canvas.width;
    const destH = (tileSpanZ / viewSpan) * canvas.height;

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tile.offscreen, destX, destY, destW, destH);
  }

  function renderOverlay(scaleBlocks) {
    const fragment = doc.createDocumentFragment();
    const viewMinX = view.centerX - view.halfWidth;
    const viewMaxX = view.centerX + view.halfWidth;
    const viewMinZ = view.centerZ - view.halfSpan;
    const viewMaxZ = view.centerZ + view.halfSpan;

    // Render Overworld slime chunks beneath grid lines, rings, and markers.
    const slimeZoomedOut = !nether && mapState.showSlimeChunks
      && Math.max(view.halfWidth, view.halfSpan) * 2 > MAX_SLIME_VIEW_SPAN;
    slimeNoteEl.hidden = !slimeZoomedOut;
    field.dataset.slimeState = nether
      ? "disabled"
      : !mapState.showSlimeChunks
        ? "hidden"
        : slimeZoomedOut
          ? "zoom-out"
          : "ready";
    if (!nether && mapState.showSlimeChunks && seedBigInt !== null && !slimeZoomedOut) {
      const minCx = Math.floor(viewMinX / 16);
      const maxCx = Math.floor(viewMaxX / 16);
      const minCz = Math.floor(viewMinZ / 16);
      const maxCz = Math.floor(viewMaxZ / 16);
      for (let cz = minCz; cz <= maxCz; cz++) {
        const y0 = toPercentZ(cz * 16);
        const h = toPercentZ((cz + 1) * 16) - y0;
        for (let cx = minCx; cx <= maxCx; cx++) {
          if (!isSlimeChunk(seedBigInt, cx, cz)) continue;
          const x0 = toPercentX(cx * 16);
          const w = toPercentX((cx + 1) * 16) - x0;
          const rect = doc.createElementNS(SVG_NS, "rect");
          const isMatch = mapState.showHighlights && slimeState.matchedChunkKeys.has(`${cx},${cz}`);
          rect.setAttribute(
            "class",
            isMatch ? "plot-slime-chunk plot-slime-chunk--match" : "plot-slime-chunk",
          );
          rect.setAttribute("x", x0.toFixed(3));
          rect.setAttribute("y", y0.toFixed(3));
          rect.setAttribute("width", w.toFixed(3));
          rect.setAttribute("height", h.toFixed(3));
          fragment.append(rect);
        }
      }
    }

    const ticks = doc.createDocumentFragment();
    const gridRect = grid.getBoundingClientRect();
    const gw = gridRect.width;
    const gh = gridRect.height;
    let safeLeft = 12;
    let safeRight = gw - 12;
    let safeTop = 10;
    let safeBottom = gh - 12;
    let rulerTop = safeTop;
    let footerRect = null;
    if (gw > 0 && gh > 0) {
      const visibleRect = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return null;
        const style = doc.defaultView?.getComputedStyle?.(el);
        if (style && (style.display === "none" || style.visibility === "hidden")) return null;
        return r;
      };
      const recipeRect = visibleRect(doc.getElementById("recipe-panel"));
      if (recipeRect && recipeRect.left < gridRect.left + gw * 0.25 && recipeRect.right < gridRect.left + gw * 0.65) {
        safeLeft = Math.max(safeLeft, recipeRect.right - gridRect.left + 10);
      }
      const inspectorRect = visibleRect(doc.getElementById("result-inspection"));
      if (inspectorRect && inspectorRect.right > gridRect.right - gw * 0.25 && inspectorRect.left > gridRect.left + gw * 0.35) {
        safeRight = Math.min(safeRight, inspectorRect.left - gridRect.left - 10);
      }
      for (const topEl of [doc.querySelector("header"), doc.getElementById("phone-tabs")]) {
        const r = visibleRect(topEl);
        if (r) safeTop = Math.max(safeTop, r.bottom - gridRect.top + 8);
      }
      footerRect = visibleRect(footer);
      rulerTop = safeTop + 2;
      if (footerRect && footerRect.width > (safeRight - safeLeft) * 0.55) {
        rulerTop = Math.max(rulerTop, footerRect.bottom - gridRect.top + 6);
      }
      for (const bottomEl of [toolbar, doc.getElementById("results")]) {
        const r = visibleRect(bottomEl);
        if (r && r.top > gridRect.top + gh * 0.45) {
          safeBottom = Math.min(safeBottom, r.top - gridRect.top - 10);
        }
      }
      rulers.style.setProperty("--ruler-left", Math.round(safeLeft) + "px");
      rulers.style.setProperty("--ruler-top", Math.round(rulerTop) + "px");
    }
    const stageOpen = gw > 0 && gh > 0 && (safeRight - safeLeft) >= 140 && (safeBottom - rulerTop) >= 80;
    function tick(axis, value, percent) {
      // Align labels with alternate grid lines and keep them inside the unobstructed map stage.
      if (!stageOpen || value % (2 * scaleBlocks)) return;
      if (axis === "x") {
        const xPx = (percent / 100) * gw;
        const halfW = Math.max(22, String(value).length * 4 + 8);
        if (xPx - halfW < safeLeft + 46 || xPx + halfW > safeRight) return;
        if (footerRect) {
          const fTop = footerRect.top - gridRect.top;
          const fBot = footerRect.bottom - gridRect.top;
          if (rulerTop < fBot + 4 && rulerTop + 20 > fTop - 4) {
            const fLeft = footerRect.left - gridRect.left;
            const fRight = footerRect.right - gridRect.left;
            if (xPx + halfW > fLeft - 8 && xPx - halfW < fRight + 8) return;
          }
        }
      } else {
        const zPx = (percent / 100) * gh;
        if (zPx - 10 < rulerTop + 22 || zPx + 10 > safeBottom) return;
      }
      const label = doc.createElement("span");
      label.className = "tick-" + axis;
      label.style.setProperty("--offset", percent.toFixed(3) + "%");
      label.textContent = value;
      ticks.append(label);
    }

    // World-aligned subtle coordinate grid lines at scaleBlocks intervals.
    const firstX = Math.ceil(viewMinX / scaleBlocks) * scaleBlocks;
    for (let x = firstX; x <= viewMaxX; x += scaleBlocks) {
      const px = toPercentX(x);
      tick("x", x, px);
      const line = doc.createElementNS(SVG_NS, "line");
      line.setAttribute("class", x === 0 ? "plot-grid-axis" : "plot-grid-line");
      line.setAttribute("x1", px.toFixed(3));
      line.setAttribute("y1", "0");
      line.setAttribute("x2", px.toFixed(3));
      line.setAttribute("y2", "100");
      fragment.append(line);
    }
    const firstZ = Math.ceil(viewMinZ / scaleBlocks) * scaleBlocks;
    for (let z = firstZ; z <= viewMaxZ; z += scaleBlocks) {
      const pz = toPercentZ(z);
      tick("z", z, pz);
      const line = doc.createElementNS(SVG_NS, "line");
      line.setAttribute("class", z === 0 ? "plot-grid-axis" : "plot-grid-line");
      line.setAttribute("x1", "0");
      line.setAttribute("y1", pz.toFixed(3));
      line.setAttribute("x2", "100");
      line.setAttribute("y2", pz.toFixed(3));
      fragment.append(line);
    }

    if (mapState.showHighlights) {
      const targetPt = points[0];
      const afkPt = points[1];
      const tx = toPercentX(targetPt.x);
      const tz = toPercentZ(targetPt.z);
      const ax = afkPt && toPercentX(afkPt.x);
      const az = afkPt && toPercentZ(afkPt.z);

      const addCircle = (cx, cy, radiusBlocks, cls) => {
        if (!Number.isFinite(radiusBlocks) || radiusBlocks <= 0) return;
        const r = radiusToPercent(radiusBlocks);
        if (r < 0.25 || r > 500) return;
        const circle = doc.createElementNS(SVG_NS, "ellipse");
        circle.setAttribute("class", cls);
        circle.setAttribute("cx", cx.toFixed(3));
        circle.setAttribute("cy", cy.toFixed(3));
        circle.setAttribute("rx", (r / view.aspect).toFixed(3));
        circle.setAttribute("ry", r.toFixed(3));
        fragment.append(circle);
        const ticks = doc.createElementNS(SVG_NS, "path");
        const rx = r / view.aspect, w = 1 / view.aspect;
        ticks.setAttribute("class", "reticle");
        ticks.setAttribute("d", `M${cx-rx-w} ${cy}h${2*w} M${cx+rx-w} ${cy}h${2*w} M${cx} ${cy-r-1}v2 M${cx} ${cy+r-1}v2`);
        fragment.append(ticks);
      };

      if (recipe) {
        addCircle(tx, tz, recipe.spawnRadius, "plot-ring plot-ring--target");
        for (const row of recipe.conditions) {
          if (!row.radius) continue;
          const cls = "plot-ring plot-ring--" + (row.structure ? "structure" : row.kind);
          const exactTarget = Boolean(row.structure || row.kind === "slime_cluster" || row.kind === "afk_farm");
          const x = exactTarget ? tx : toPercentX(Math.floor(targetPt.x));
          const z = exactTarget ? tz : toPercentZ(Math.floor(targetPt.z));
          if (row.shape === "square") {
            const r = radiusToPercent(row.radius);
            const square = doc.createElementNS(SVG_NS, "rect");
            square.setAttribute("class", cls);
            square.setAttribute("x", x - r / view.aspect);
            square.setAttribute("y", z - r);
            square.setAttribute("width", 2 * r / view.aspect);
            square.setAttribute("height", 2 * r);
            fragment.append(square);
          } else {
            addCircle(x, z, row.radius, cls);
          }
          const cluster = mapState.clusters.get(row);
          if (cluster) addCircle(toPercentX(cluster.centerX), toPercentZ(cluster.centerZ),
            row.cluster_radius, "plot-ring plot-ring--cluster");
        }
      }

      // Fortress surrounding biome coverage ring (Nether coordinates, fixed Y=64 independent of map slice).
      if (nether && surroundState.overlay) {
        const s = surroundState.overlay;
        const sx = toPercentX(s.x);
        const sz = toPercentZ(s.z);
        const cls = s.qualified ? "plot-ring plot-ring--surround-pass" : "plot-ring plot-ring--surround-miss";
        const rPct = radiusToPercent(s.radius);
        if (rPct <= 500) {
          const drawR = Math.max(rPct, 0.75);
          const circle = doc.createElementNS(SVG_NS, "ellipse");
          circle.setAttribute("class", cls);
          circle.setAttribute("cx", sx.toFixed(3));
          circle.setAttribute("cy", sz.toFixed(3));
          circle.setAttribute("rx", (drawR / view.aspect).toFixed(3));
          circle.setAttribute("ry", drawR.toFixed(3));
          fragment.append(circle);

          const label = doc.createElementNS(SVG_NS, "text");
          label.setAttribute("class", "plot-ring-label");
          label.setAttribute("x", sx.toFixed(3));
          label.setAttribute("y", Math.max(3.5, sz - drawR - 1.2).toFixed(3));
          const pct = s.total > 0
            ? `${Math.floor((s.hits * 10000) / s.total / 100)}.${String(Math.floor((s.hits * 10000) / s.total) % 100).padStart(2, "0")}%`
            : "0.00%";
          label.textContent = `${s.qualified ? "Surround" : "Coverage miss"} Y=${s.y} · ${pct} (${s.radius}b)`;
          fragment.append(label);
        }
      }

      // Shared 24-block inner no-spawn and 128-block outer despawn rings for any Overworld AFK point.
      function drawAfkRings(ax, az, configuredRadius) {
        addCircle(ax, az, 24, "plot-ring plot-ring--afk-inner");
        addCircle(ax, az, 128, "plot-ring plot-ring--afk-despawn");
        if (configuredRadius && configuredRadius !== 128) {
          addCircle(ax, az, configuredRadius, "plot-ring plot-ring--afk");
        }
      }

      if (afkPt && !nether) drawAfkRings(ax, az, recipe?.hutRadius);
      for (const point of nether ? [] : slimeState.farmAfks) {
        drawAfkRings(toPercentX(point.x), toPercentZ(point.z), point.radius);
        for (const {box, footprintKind} of point.boxes ?? []) {
          const core = footprintKind === "watchtower_core";
          const x = toPercentX(box.minX);
          const y = toPercentZ(box.minZ);
          const width = toPercentX(box.maxX) - x;
          const rect = doc.createElementNS(SVG_NS, "rect");
          rect.setAttribute("class", core ? "plot-farm-box plot-farm-box--core" : "plot-farm-box");
          rect.setAttribute("x", x);
          rect.setAttribute("y", y);
          rect.setAttribute("width", width);
          rect.setAttribute("height", toPercentZ(box.maxZ) - y);
          fragment.append(rect);
          if (core) {
            const label = doc.createElementNS(SVG_NS, "text");
            label.setAttribute("class", "plot-ring-label");
            label.setAttribute("x", x + width / 2);
            label.setAttribute("y", y - 1);
            label.textContent = "Watchtower core";
            fragment.append(label);
          }
        }
      }

      // Connect Candidate AFK to each confirmed Witch Hut so the cluster pops on top of biomes.
      if (afkPt) {
        for (let i = 2; i < points.length; i++) {
          const hut = points[i];
          const line = doc.createElementNS(SVG_NS, "line");
          line.setAttribute("class", "plot-match-link");
          line.setAttribute("x1", ax.toFixed(3));
          line.setAttribute("y1", az.toFixed(3));
          line.setAttribute("x2", toPercentX(hut.x).toFixed(3));
          line.setAttribute("y2", toPercentZ(hut.z).toFixed(3));
          fragment.append(line);
        }
      }
    }

    rulers.replaceChildren(ticks);
    overlay.replaceChildren(fragment);
    drawBearing();
  }

  function syncPointSelection() {
    for (let i = 0; i < markerEls.length; i++) {
      const selected = mapState.selectedPointIndex === i;
      markerEls[i].classList.toggle("is-highlighted", selected);
      rowButtons[i].classList.toggle("is-highlighted", selected);
      rowButtons[i].setAttribute("aria-pressed", String(selected));
    }
    for (const entry of structurePinEls) {
      entry.el.classList.toggle("is-highlighted", mapState.selectedPinKey === entry.key);
    }
  }

  // Recentring changes the nearby pins. Keep surviving buttons attached so
  // their keyboard focus and touch bearings survive the asynchronous refresh.
  function renderLandmarks(entries) {
    const nearby = entries.filter(entry => entry.matched)
      .sort((a, b) => distance(a.pin) - distance(b.pin) || a.key.localeCompare(b.key)).slice(0, 12);
    function distance(pin) { return Math.hypot(pin.x - points[0].x, pin.z - points[0].z); }
    const keys = new Set(nearby.map(entry => entry.key));
    for (const row of [...landmarks.children]) {
      if (keys.has(row.dataset.pinKey)) continue;
      const rowBtn = row.querySelector(".plot-coordinate-btn");
      if (bearing?.button === rowBtn) clearBearing();
      row.remove();
    }
    for (const [index, { pin, key }] of nearby.entries()) {
      const next = landmarks.children[index];
      if (next?.dataset.pinKey === key) continue;
      const row = doc.createElement("div");
      row.className = "plot-coordinate-row";
      row.dataset.pinKey = key;
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "plot-coordinate-btn";
      const symbol = doc.createElement("span");
      symbol.className = "plot-structure-swatch plot-structure-swatch--" + pin.kind;
      const meta = STRUCTURE_META[pin.kind];
      symbol.textContent = meta.short;
      const name = doc.createElement("strong");
      name.textContent = meta.fullLabel ?? meta.label;
      const value = doc.createElement("code");
      value.textContent = "X " + pin.x + ", Z " + pin.z;
      button.append(symbol, name, value);
      button.ariaLabel = "Center map on " + name.textContent + " at " + value.textContent;
      bindBearing(button, pin);
      button.onclick = () => {
        mapState.selectedPinKey = pinKey(pin);
        mapState.selectedPointIndex = null;
        setView(pin.x, pin.z, view.halfSpan, { immediate: true });
      };
      row.append(button, createCoordinateActions(name.textContent, pin.x, pin.z));
      landmarks.insertBefore(row, next ?? null);
    }
  }

  function renderStructurePins() {
    const counts = { village: 0, igloo: 0, pillager_outpost: 0 };
    const viewMinX = view.centerX - view.halfWidth;
    const viewMaxX = view.centerX + view.halfWidth;
    const viewMinZ = view.centerZ - view.halfSpan;
    const viewMaxZ = view.centerZ + view.halfSpan;
    for (const pin of mapState.structures) {
      if (!mapState.enabledStructures.has(pin.kind)) continue;
      if (pin.x >= viewMinX && pin.x <= viewMaxX && pin.z >= viewMinZ && pin.z <= viewMaxZ) {
        counts[pin.kind] = (counts[pin.kind] ?? 0) + 1;
      }
    }
    for (const kind of kinds) {
      const entry = structureChips.get(kind);
      if (!entry) continue;
      entry.countEl.textContent = String(counts[kind] ?? 0) + " visible";
      entry.chip.setAttribute("aria-pressed", String(mapState.enabledStructures.has(kind)));
    }
    structureBar.hidden = !mapState.showStructures || !sampleStructures || seed === null;

    if (!mapState.showStructures) {
      mapState.clusters.clear();
      structuresLayer.replaceChildren();
      structurePinEls = [];
      renderLandmarks([]);
      field.dataset.structureCount = "0";
      return;
    }

    const fragment = doc.createDocumentFragment();
    const nextEls = [];
    const targetPt = points[0];
    mapState.clusters.clear();
    for (const row of recipe?.conditions ?? []) {
      if (row.kind === "cluster" && !row.biomes?.length) mapState.clusters.set(row, findMatchedStructureCluster(mapState.structures, targetPt, row));
    }
    let visibleCount = 0;
    for (const [index, pin] of mapState.structures.entries()) {
      if (!mapState.enabledStructures.has(pin.kind)) continue;
      const meta = STRUCTURE_META[pin.kind];
      if (!meta) continue;
      const el = doc.createElement("span");
      el.className = `plot-structure-pin plot-structure-pin--${pin.kind}`;
      const matched = isRecipeStructureMatch(pin, targetPt, recipe, mapState.clusters);
      if (matched && mapState.showHighlights) el.classList.add("is-recipe-match");
      const key = pinKey(pin);
      if (mapState.selectedPinKey === key) el.classList.add("is-highlighted");
      el.dataset.structureKind = pin.kind;
      el.dataset.pinIndex = String(index);
      el.textContent = meta.short;
      el.style.left = toPercentX(pin.x) + "%";
      el.style.top = toPercentZ(pin.z) + "%";
      const biomeId = mapState.showBiomes ? lookupTileBiome(mapState.tile, pin.x, pin.z) : null;
      const biomeSuffix = biomeId !== null && biomeId !== undefined ? ` · ${biomeNameById(biomeId)}` : "";
      el.title = `${meta.fullLabel ?? meta.label} (X ${pin.x}, Z ${pin.z})${biomeSuffix}`;
      fragment.append(el);
      nextEls.push({ el, pin, key, matched });
      if (pin.x >= viewMinX && pin.x <= viewMaxX && pin.z >= viewMinZ && pin.z <= viewMaxZ) {
        visibleCount += 1;
      }
    }
    structuresLayer.replaceChildren(fragment);
    structurePinEls = nextEls;
    renderLandmarks(nextEls);
    field.dataset.structureCount = String(visibleCount);
  }

  function updateStructurePinPositions() {
    for (const entry of structurePinEls) {
      entry.el.style.left = toPercentX(entry.pin.x) + "%";
      entry.el.style.top = toPercentZ(entry.pin.z) + "%";
    }
  }

  function updatePointBiomeBadges() {
    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      const badge = rowBiomeBadges[i];
      const id = mapState.showBiomes ? lookupTileBiome(mapState.tile, Math.floor(pt.x), Math.floor(pt.z)) : null;
      if (id !== null && id !== undefined) {
        const name = biomeNameById(id);
        badge.textContent = name;
        badge.hidden = false;
        markerEls[i].title = `${pt.label} (X ${pt.x}, Z ${pt.z}) · ${name}`;
      } else {
        badge.hidden = true;
        markerEls[i].title = `${pt.label} (X ${pt.x}, Z ${pt.z})`;
      }
    }
  }

  function formatPinReadout(pin) {
    const meta = STRUCTURE_META[pin.kind];
    const label = meta?.fullLabel ?? meta?.label ?? pin.kind;
    const id = mapState.showBiomes ? lookupTileBiome(mapState.tile, pin.x, pin.z) : null;
    const biomeSuffix = id !== null && id !== undefined
      ? ` · ${formatBiomeLabel(biomeNameById(id))} (${biomeNameById(id)})`
      : "";
    return `${label} · X ${pin.x}, Z ${pin.z}${biomeSuffix}`;
  }

  function updateReadout() {
    const scale = chooseSampleScale(Math.max(view.halfWidth, view.halfSpan));
    if (mapState.hoveredPin) {
      readoutEl.textContent = formatPinReadout(mapState.hoveredPin);
      return;
    }
    if (mapState.hoveredWorld) {
      const bx = Math.floor(mapState.hoveredWorld.x);
      const bz = Math.floor(mapState.hoveredWorld.z);
      const id = mapState.showBiomes ? lookupTileBiome(mapState.tile, bx, bz) : null;
      const biomeSuffix = id !== null && id !== undefined
        ? ` · ${formatBiomeLabel(biomeNameById(id))} (${biomeNameById(id)})`
        : "";
      readoutEl.textContent = `X ${bx}, Z ${bz}${biomeSuffix}`;
      return;
    }
    if (mapState.selectedPinKey && mapState.showStructures) {
      const selected = structurePinEls.find((entry) => entry.key === mapState.selectedPinKey)?.pin;
      if (selected) {
        readoutEl.textContent = formatPinReadout(selected);
        return;
      }
    }
    const cx = Math.round(view.centerX);
    const cz = Math.round(view.centerZ);
    const stateLabel = field.dataset.biomeState === "loading"
      ? " · loading biomes…"
      : field.dataset.biomeState === "error"
        ? " · biomes unavailable"
        : mapState.showBiomes
          ? ` · 1:${scale} · Y=${heights[dimension]}`
          : " · biomes hidden";
    readoutEl.textContent = `Center X ${cx}, Z ${cz}${stateLabel}`;
  }

  function syncView() {
    const { scaleBlocks, scalePercent } = computeScaleBar(view.halfSpan);
    field.style.setProperty("--scale-size", scalePercent / view.aspect + "%");
    field.dataset.mapScale = String(chooseSampleScale(Math.max(view.halfWidth, view.halfSpan)));
    field.dataset.mapCenterX = String(Math.round(view.centerX));
    field.dataset.mapCenterZ = String(Math.round(view.centerZ));
    field.dataset.mapHalfSpan = String(Math.round(view.halfSpan));

    scaleEl.textContent = scaleBlocks + " blocks";
    zoomInBtn.disabled = view.halfSpan <= MIN_VIEW_HALF_SPAN + 0.01;
    zoomOutBtn.disabled = view.halfSpan >= view.limit - 0.01;
    biomesBtn.setAttribute("aria-pressed", String(mapState.showBiomes));
    structuresBtn.setAttribute("aria-pressed", String(mapState.showStructures));
    slimeBtn.setAttribute("aria-pressed", String(!nether && mapState.showSlimeChunks));
    highlightsBtn.setAttribute("aria-pressed", String(mapState.showHighlights));
    highlightSelect.disabled = !mapState.showBiomes || !sampleBiomes || seed === null;

    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      markerEls[i].style.left = toPercentX(pt.x) + "%";
      markerEls[i].style.top = toPercentZ(pt.z) + "%";
    }
    for (const {marker, point} of slimeState.markers) {
      marker.style.left = toPercentX(point.x) + "%";
      marker.style.top = toPercentZ(point.z) + "%";
    }
    updateStructurePinPositions();

    drawBiomeCanvas();
    renderOverlay(scaleBlocks);
    syncPointSelection();
    updateReadout();
  }

  function scheduleBiomeFetch(immediate = false) {
    if (mapState.debounceTimer !== null) {
      clearTimeout(mapState.debounceTimer);
      mapState.debounceTimer = null;
    }
    if (!mapState.showBiomes || !sampleBiomes || seed === null) {
      mapState.abortController?.abort();
      mapState.abortController = null;
      field.dataset.biomeState = mapState.showBiomes ? "idle" : "hidden";
      updateReadout();
      return;
    }
    const req = tileRequestForView(view);
    if (!req) {
      field.dataset.biomeState = "error";
      updateReadout();
      return;
    }
    const key = `${seed}|${version}|${dimension}|${heights[dimension]}|${req.scale}|${req.x}|${req.z}|${req.width}|${req.height}`;
    if (mapState.tileKey === key && mapState.tile) {
      mapState.abortController?.abort();
      mapState.abortController = null;
      ++mapState.requestSeq;
      field.dataset.biomeState = "ready";
      updateReadout();
      return;
    }

    const runFetch = () => {
      if (mapState.disposed || !mapState.showBiomes) return;
      mapState.abortController?.abort();
      const controller = new AbortController();
      mapState.abortController = controller;
      const seq = ++mapState.requestSeq;
      field.dataset.biomeState = "loading";
      updateReadout();

      Promise.resolve()
        .then(() =>
          sampleBiomes(
            { seed, version, dimension, y: heights[dimension], scale: req.scale, x: req.x, z: req.z, width: req.width, height: req.height },
            { signal: controller.signal },
          ),
        )
        .then((res) => {
          if (mapState.disposed || seq !== mapState.requestSeq || !mapState.showBiomes) return;
          mapState.tile = {
            scale: res.scale,
            originX: req.x,
            originZ: req.z,
            width: res.width,
            height: res.height,
            biomes: res.biomes,
            offscreen: null,
            offscreenCtx: null,
            imageData: null,
          };
          mapState.tileKey = key;
          populateHighlightOptions();
          paintTileOffscreen(mapState.tile, activeHighlightIds());
          field.dataset.biomeState = "ready";
          drawBiomeCanvas();
          updatePointBiomeBadges();
          renderStructurePins();
          updateReadout();
        })
        .catch((error) => {
          if (mapState.disposed || seq !== mapState.requestSeq || error?.name === "AbortError") return;
          field.dataset.biomeState = "error";
          updateReadout();
        });
    };

    if (immediate) {
      // Defer onto a microtask so synchronous post-click DOM snapshots remain runner-independent.
      Promise.resolve().then(runFetch);
    } else {
      mapState.debounceTimer = setTimeout(runFetch, PAN_DEBOUNCE_MS);
    }
  }

  function scheduleStructureFetch(immediate = false) {
    if (mapState.structureDebounceTimer !== null) {
      clearTimeout(mapState.structureDebounceTimer);
      mapState.structureDebounceTimer = null;
    }
    const seq = ++mapState.structureRequestSeq;
    mapState.structureAbortController?.abort();
    if (!mapState.showStructures || !sampleStructures || seed === null) {
      mapState.structureAbortController = null;
      field.dataset.structureState = mapState.showStructures ? "idle" : "hidden";
      renderStructurePins();
      updateReadout();
      return;
    }
    const req = structureRequestForView(view);
    if (!req) {
      field.dataset.structureState = "error";
      mapState.structures = [];
      renderStructurePins();
      updateReadout();
      return;
    }
    const key = `${seed}|${version}|${dimension}|${heights[dimension]}|${req.minX}|${req.maxX}|${req.minZ}|${req.maxZ}`;
    if (mapState.structuresKey === key) {
      mapState.structureAbortController = null;
      field.dataset.structureState = "ready";
      renderStructurePins();
      updateReadout();
      return;
    }

    const runFetch = () => {
      if (mapState.disposed || !mapState.showStructures) return;
      const controller = new AbortController();
      mapState.structureAbortController = controller;
      field.dataset.structureState = "loading";

      Promise.resolve()
        .then(() =>
          sampleStructures(
            {
              seed,
              version, dimension, y: heights[dimension],
              minX: req.minX,
              maxX: req.maxX,
              minZ: req.minZ,
              maxZ: req.maxZ,
              structures: kinds,
            },
            { signal: controller.signal },
          ),
        )
        .then((res) => {
          if (mapState.disposed || seq !== mapState.structureRequestSeq || !mapState.showStructures) {
            return;
          }
          mapState.structures = Array.isArray(res.structures) ? res.structures : [];
          mapState.structuresKey = key;
          field.dataset.structureState = "ready";
          renderStructurePins();
          renderOverlay(computeScaleBar(view.halfSpan).scaleBlocks);
          updateReadout();
        })
        .catch((error) => {
          if (mapState.disposed || seq !== mapState.structureRequestSeq || error?.name === "AbortError") {
            return;
          }
          field.dataset.structureState = "error";
          updateReadout();
        });
    };

    if (immediate) {
      Promise.resolve().then(runFetch);
    } else {
      mapState.structureDebounceTimer = setTimeout(runFetch, PAN_DEBOUNCE_MS);
    }
  }

  function setView(nextCenterX, nextCenterZ, nextHalfSpan, { immediate = false } = {}) {
    view.centerX = clamp(nextCenterX, -SAFE_BLOCK_LIMIT, SAFE_BLOCK_LIMIT);
    view.centerZ = clamp(nextCenterZ, -SAFE_BLOCK_LIMIT, SAFE_BLOCK_LIMIT);
    view.halfSpan = clamp(nextHalfSpan, MIN_VIEW_HALF_SPAN, view.limit);
    syncView();
    scheduleBiomeFetch(immediate);
    scheduleStructureFetch(immediate);
  }

  function zoomBy(factor, anchorClientX = null, anchorClientY = null) {
    const nextHalfSpan = clamp(view.halfSpan * factor, MIN_VIEW_HALF_SPAN, view.limit);
    if (Math.abs(nextHalfSpan - view.halfSpan) < 1e-6) return;
    let nextCenterX = view.centerX;
    let nextCenterZ = view.centerZ;
    if (anchorClientX !== null && anchorClientY !== null) {
      const rect = grid.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nx = (anchorClientX - rect.left) / rect.width - 0.5;
        const nz = (anchorClientY - rect.top) / rect.height - 0.5;
        const anchorX = view.centerX + nx * 2 * view.halfWidth;
        const anchorZ = view.centerZ + nz * 2 * view.halfSpan;
        nextCenterX = anchorX - nx * 2 * nextHalfSpan * view.aspect;
        nextCenterZ = anchorZ - nz * 2 * nextHalfSpan;
      }
    }
    setView(nextCenterX, nextCenterZ, nextHalfSpan, { immediate: false });
  }

  function resetView() {
    clearBearing();
    mapState.selectedPointIndex = null;
    mapState.selectedPinKey = null;
    setView(initialCenterX, initialCenterZ, view.fit, { immediate: true });
  }

  zoomInBtn.addEventListener("click", () => zoomBy(1 / ZOOM_STEP));
  zoomOutBtn.addEventListener("click", () => zoomBy(ZOOM_STEP));
  resetBtn.addEventListener("click", resetView);

  biomesBtn.addEventListener("click", () => {
    if (!sampleBiomes || seed === null) return;
    mapState.showBiomes = !mapState.showBiomes;
    field.dataset.biomeState = mapState.showBiomes ? (mapState.tile ? "ready" : "loading") : "hidden";
    syncView();
    updatePointBiomeBadges();
    renderStructurePins();
    if (mapState.showBiomes) {
      scheduleBiomeFetch(true);
    } else {
      mapState.abortController?.abort();
    }
  });

  structuresBtn.addEventListener("click", () => {
    if (!sampleStructures || seed === null) return;
    mapState.showStructures = !mapState.showStructures;
    if (!mapState.showStructures) {
      mapState.hoveredPin = null;
      mapState.selectedPinKey = null;
      mapState.structureAbortController?.abort();
    }
    field.dataset.structureState = mapState.showStructures
      ? (mapState.structuresKey ? "ready" : "loading")
      : "hidden";
    renderStructurePins();
    syncView();
    if (mapState.showStructures) {
      scheduleStructureFetch(true);
    }
  });

  for (const kind of kinds) {
    const entry = structureChips.get(kind);
    entry?.chip.addEventListener("click", () => {
      if (mapState.enabledStructures.has(kind)) {
        mapState.enabledStructures.delete(kind);
        if (mapState.hoveredPin?.kind === kind) mapState.hoveredPin = null;
        if (mapState.selectedPinKey?.startsWith(`${kind}:`)) mapState.selectedPinKey = null;
      } else {
        mapState.enabledStructures.add(kind);
      }
      renderStructurePins();
      updateReadout();
    });
  }

  slimeBtn.addEventListener("click", () => {
    if (nether || seed === null) return;
    mapState.showSlimeChunks = !mapState.showSlimeChunks;
    syncView();
  });

  highlightsBtn.addEventListener("click", () => {
    mapState.showHighlights = !mapState.showHighlights;
    renderStructurePins();
    syncView();
  });

  highlightSelect.addEventListener("change", () => {
    mapState.highlightValue = highlightSelect.value;
    field.dataset.highlightedBiome = mapState.highlightValue;
    if (mapState.tile) {
      paintTileOffscreen(mapState.tile, activeHighlightIds());
      drawBiomeCanvas();
    }
  });

  grid.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    clearBearing();
    mapState.dragging = true;
    mapState.dragMoved = false;
    mapState.dragPointerId = event.pointerId;
    mapState.dragStartClientX = event.clientX;
    mapState.dragStartClientY = event.clientY;
    mapState.dragStartCenterX = view.centerX;
    mapState.dragStartCenterZ = view.centerZ;
    grid.classList.add("is-dragging");
    grid.setPointerCapture?.(event.pointerId);
  });

  grid.addEventListener("pointermove", (event) => {
    const rect = grid.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const nx = (event.clientX - rect.left) / rect.width;
      const nz = (event.clientY - rect.top) / rect.height;
      mapState.hoveredWorld = {
        x: view.centerX + (nx - 0.5) * 2 * view.halfWidth,
        z: view.centerZ + (nz - 0.5) * 2 * view.halfSpan,
      };
    }
    if (mapState.dragging && event.pointerId === mapState.dragPointerId && rect.width > 0 && rect.height > 0) {
      const dxPx = event.clientX - mapState.dragStartClientX;
      const dyPx = event.clientY - mapState.dragStartClientY;
      if (Math.hypot(dxPx, dyPx) > 3) mapState.dragMoved = true;
      const blocksPerPxX = (2 * view.halfWidth) / rect.width;
      const blocksPerPxZ = (2 * view.halfSpan) / rect.height;
      view.centerX = clamp(mapState.dragStartCenterX - dxPx * blocksPerPxX, -SAFE_BLOCK_LIMIT, SAFE_BLOCK_LIMIT);
      view.centerZ = clamp(mapState.dragStartCenterZ - dyPx * blocksPerPxZ, -SAFE_BLOCK_LIMIT, SAFE_BLOCK_LIMIT);
      syncView();
      return;
    }
    const pinEl = event.target.closest?.(".plot-structure-pin[data-pin-index]");
    mapState.hoveredPin = pinEl ? mapState.structures[Number(pinEl.dataset.pinIndex)] ?? null : null;
    updateReadout();
  });

  const endDrag = (event) => {
    if (!mapState.dragging || event.pointerId !== mapState.dragPointerId) return;
    const moved = mapState.dragMoved;
    mapState.dragging = false;
    mapState.dragPointerId = null;
    grid.classList.remove("is-dragging");
    if (grid.hasPointerCapture?.(event.pointerId)) {
      grid.releasePointerCapture(event.pointerId);
    }
    if (moved) {
      scheduleBiomeFetch(false);
      scheduleStructureFetch(false);
    } else {
      const marker = event.target.closest?.(".plot-marker[data-point-index]");
      if (marker) {
        const idx = Number(marker.dataset.pointIndex);
        mapState.selectedPinKey = null;
        mapState.selectedPointIndex = mapState.selectedPointIndex === idx ? null : idx;
        syncPointSelection();
        updateReadout();
        return;
      }
      const pinEl = event.target.closest?.(".plot-structure-pin[data-pin-index]");
      if (pinEl) {
        const pin = mapState.structures[Number(pinEl.dataset.pinIndex)];
        if (pin) {
          const key = pinKey(pin);
          mapState.selectedPointIndex = null;
          mapState.selectedPinKey = mapState.selectedPinKey === key ? null : key;
          syncPointSelection();
          updateReadout();
        }
      }
    }
  };
  grid.addEventListener("pointerup", endDrag);
  grid.addEventListener("pointercancel", endDrag);

  grid.addEventListener("pointerleave", () => {
    if (!mapState.dragging) {
      mapState.hoveredWorld = null;
      mapState.hoveredPin = null;
      updateReadout();
    }
  });

  grid.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1 / 1.2 : 1.2;
      zoomBy(factor, event.clientX, event.clientY);
    },
    { passive: false },
  );

  grid.addEventListener("dblclick", (event) => {
    zoomBy(1 / ZOOM_STEP, event.clientX, event.clientY);
  });

  grid.addEventListener("keydown", (event) => {
    const step = view.halfSpan * 0.3;
    switch (event.key) {
      case "ArrowUp":
        event.preventDefault();
        setView(view.centerX, view.centerZ - step, view.halfSpan);
        break;
      case "ArrowDown":
        event.preventDefault();
        setView(view.centerX, view.centerZ + step, view.halfSpan);
        break;
      case "ArrowLeft":
        event.preventDefault();
        setView(view.centerX - step, view.centerZ, view.halfSpan);
        break;
      case "ArrowRight":
        event.preventDefault();
        setView(view.centerX + step, view.centerZ, view.halfSpan);
        break;
      case "+":
      case "=":
        event.preventDefault();
        zoomBy(1 / ZOOM_STEP);
        break;
      case "-":
      case "_":
        event.preventDefault();
        zoomBy(ZOOM_STEP);
        break;
      case "0":
        event.preventDefault();
        resetView();
        break;
      default:
        break;
    }
  });

  for (const [index, btn] of rowButtons.entries()) {
    btn.addEventListener("mouseenter", () => {
      markerEls[index].classList.add("is-hovered");
    });
    btn.addEventListener("mouseleave", () => {
      markerEls[index].classList.remove("is-hovered");
    });
    btn.addEventListener("click", () => {
      const pt = points[index];
      mapState.selectedPinKey = null;
      mapState.selectedPointIndex = index;
      setView(pt.x, pt.z, view.halfSpan, { immediate: true });
    });
  }

  populateHighlightOptions();
  renderStructurePins();
  syncView();
  mount.replaceChildren(field);
  (options.legendMount ?? mount).append(legend);
  // Zoom is the vertical half-span. Grow horizontal coverage as the panel widens.
  function resizePlot() {
    const { width, height } = grid.getBoundingClientRect();
    if (!height || !width || mapState.disposed) return;
    const aspect = width / height;
    if (Math.abs(aspect - view.aspect) < 0.0001) return;
    const fitted = view.halfSpan === view.fit;
    view.aspect = aspect;
    view.halfSpan = fitted ? view.fit : Math.min(view.halfSpan, view.limit);
    canvas.width = Math.round(CANVAS_SIZE * Math.max(1, aspect));
    canvas.height = Math.round(CANVAS_SIZE * Math.max(1, 1 / aspect));
    syncView();
    scheduleBiomeFetch();
    scheduleStructureFetch();
  }
  const observer = new ResizeObserver(resizePlot);
  observer.observe(grid);
  const refreshRulers = () => {
    if (mapState.disposed) return;
    renderOverlay(computeScaleBar(view.halfSpan).scaleBlocks);
  };
  const chromeObserver = new ResizeObserver(refreshRulers);
  for (const el of [
    doc.querySelector("header"),
    doc.getElementById("phone-tabs"),
    doc.getElementById("recipe-panel"),
    doc.getElementById("result-inspection"),
    doc.getElementById("results"),
    toolbar,
    footer,
  ]) {
    if (el) chromeObserver.observe(el);
  }
  resizePlot();
  refreshRulers();
  if (mapState.showBiomes) {
    scheduleBiomeFetch(true);
  }
  if (mapState.showStructures) {
    scheduleStructureFetch(true);
  }

  mount.__plotUpdateFarmOverlay = ({ farmAfks: nextFarmAfks = [], slimeChunks: nextSlimeChunks = null } = {}) => {
    if (mapState.disposed) return;
    slimeState.farmAfks = nextFarmAfks;
    slimeState.slimeChunks = nextSlimeChunks;
    slimeState.matchedChunkKeys = new Set((nextSlimeChunks ?? []).map(([cx, cz]) => `${cx},${cz}`));
    syncFarmAfkUi();
    syncView();
  };

  mount.__plotUpdateSurroundOverlay = (nextOverlay = null) => {
    if (mapState.disposed) return;
    surroundState.overlay = nextOverlay;
    syncView();
  };

  mount.__plotDispose = () => {
    observer.disconnect();
    chromeObserver.disconnect();
    legend.remove();
    expandMap(false);
    mapState.disposed = true;
    if (mapState.debounceTimer !== null) {
      clearTimeout(mapState.debounceTimer);
      mapState.debounceTimer = null;
    }
    if (mapState.structureDebounceTimer !== null) {
      clearTimeout(mapState.structureDebounceTimer);
      mapState.structureDebounceTimer = null;
    }
    mapState.abortController?.abort();
    mapState.abortController = null;
    mapState.structureAbortController?.abort();
    mapState.structureAbortController = null;
  };
}
