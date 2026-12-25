//! Versioned little-endian binary ABI between Web Workers and the `wasm32` module.
//!
//! Preserves exact signed 64-bit seeds (`i64`), IEEE-754 `f64` coordinates (target,
//! AFK spot, and hut chunk centers), and structured validation errors across JS ↔ WASM
//! linear memory without converting seeds through IEEE-754 `Number`.

use crate::{
    biome::{
        BiomeDiversityFilter, BiomeGrid, BiomeMapRequest, BiomeOracle, CenterBiome, Dimension,
        FortressSurround, JavaVersion, NearbyBiomeFilter, Rule, Selection, Shape,
        StructureClusterFilter, StructureCountFilter, StructureMapRequest, StructurePin,
        VillageCountFilter,
    },
    conditions::{supports_search_area, CoordinateDimension},
    jobs::{JobMatches, JobMode, JobRecipe, SearchJob},
    search::last_seed,
    spawn::EstimatedSpawnRecipe,
    structures::OverworldStructure,
    Condition, GeneralRecipe, HutSearchRecipe, PatchScope, SearchFilters,
};

pub const ABI_VERSION: u32 = 17;
pub const REQUEST_HEADER_BYTES: usize = 116;
pub const RESPONSE_HEADER_BYTES: usize = 24;
pub const BIOME_REQUEST_BYTES: usize = 32;
pub const BIOME_RESPONSE_HEADER_BYTES: usize = 16;
pub const STRUCTURE_REQUEST_BYTES: usize = 36;
pub const STRUCTURE_RESPONSE_HEADER_BYTES: usize = 16;
pub const STRUCTURE_PIN_RECORD_BYTES: usize = 12;

const REQ_FLAG_HAS_NEARBY_RADIUS: u8 = 1 << 0;
const REQ_FLAG_HAS_MIN_VILLAGES: u8 = 1 << 1;
const REQ_FLAG_HAS_VILLAGE_RADIUS: u8 = 1 << 2;
const REQ_FLAG_HAS_MIN_BIOMES: u8 = 1 << 3;
const REQ_FLAG_HAS_BIOME_DIVERSITY_RADIUS: u8 = 1 << 4;
const REQ_FLAG_HAS_STRUCTURE_TYPE: u8 = 1 << 5;
const REQ_FLAG_HAS_MIN_STRUCTURES: u8 = 1 << 6;
const REQ_FLAG_HAS_STRUCTURE_RADIUS: u8 = 1 << 7;
const REQ_FLAGS_SUPPORTED: u8 = REQ_FLAG_HAS_NEARBY_RADIUS
    | REQ_FLAG_HAS_MIN_VILLAGES
    | REQ_FLAG_HAS_VILLAGE_RADIUS
    | REQ_FLAG_HAS_MIN_BIOMES
    | REQ_FLAG_HAS_BIOME_DIVERSITY_RADIUS
    | REQ_FLAG_HAS_STRUCTURE_TYPE
    | REQ_FLAG_HAS_MIN_STRUCTURES
    | REQ_FLAG_HAS_STRUCTURE_RADIUS;
const REQ_FLAG2_HAS_CLUSTER_STRUCTURE: u16 = 1 << 0;
const REQ_FLAG2_HAS_CLUSTER_COUNT: u16 = 1 << 1;
const REQ_FLAG2_HAS_CLUSTER_RADIUS: u16 = 1 << 2;
const REQ_FLAG2_HAS_CLUSTER_SEARCH_RADIUS: u16 = 1 << 3;
const REQ_FLAGS2_SUPPORTED: u16 = REQ_FLAG2_HAS_CLUSTER_STRUCTURE
    | REQ_FLAG2_HAS_CLUSTER_COUNT
    | REQ_FLAG2_HAS_CLUSTER_RADIUS
    | REQ_FLAG2_HAS_CLUSTER_SEARCH_RADIUS;
const RESP_FLAG_EXPLICIT_TARGET: u8 = 1 << 0;

#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AbiTargetKind {
    Origin = 0,
    CustomOverworld = 1,
    CustomNether = 2,
    EstimatedSpawn = 3,
}

impl AbiTargetKind {
    fn from_u8(value: u8) -> Option<Self> {
        match value {
            0 => Some(Self::Origin),
            1 => Some(Self::CustomOverworld),
            2 => Some(Self::CustomNether),
            3 => Some(Self::EstimatedSpawn),
            _ => None,
        }
    }
}

#[repr(u32)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AbiErrorCode {
    MalformedRequest = 1,
    UnsupportedAbiVersion = 2,
    InvalidMode = 3,
    InvalidJavaVersion = 4,
    InvalidTargetKind = 5,
    InvalidSeedInterval = 6,
    InvalidSearchArea = 7,
    InvalidTargetBiome = 8,
    InvalidCenterBiome = 9,
    InvalidNearbyBiome = 10,
    InvalidNearbyBiomeRadius = 11,
    IncompleteNearbyBiome = 12,
    InvalidNearbyBiomeArea = 13,
    InvalidMinVillages = 14,
    InvalidVillageRadius = 15,
    IncompleteVillageCount = 16,
    InvalidVillageCountArea = 17,
    InvalidMinBiomes = 18,
    InvalidBiomeDiversityRadius = 19,
    IncompleteBiomeDiversity = 20,
    InvalidBiomeDiversityArea = 21,
    InvalidStructureType = 22,
    InvalidMinStructures = 23,
    InvalidStructureRadius = 24,
    IncompleteStructureCount = 25,
    InvalidStructureCountArea = 26,
    InvalidBiomeMapRequest = 27,
    InvalidStructureMapRequest = 28,
    InvalidClusterStructure = 29,
    InvalidClusterCount = 30,
    InvalidClusterRadius = 31,
    InvalidClusterSearchRadius = 32,
    IncompleteStructureCluster = 33,
    InvalidStructureClusterArea = 34,
}

impl AbiErrorCode {
    pub fn from_u32(value: u32) -> Option<Self> {
        match value {
            1 => Some(Self::MalformedRequest),
            2 => Some(Self::UnsupportedAbiVersion),
            3 => Some(Self::InvalidMode),
            4 => Some(Self::InvalidJavaVersion),
            5 => Some(Self::InvalidTargetKind),
            6 => Some(Self::InvalidSeedInterval),
            7 => Some(Self::InvalidSearchArea),
            8 => Some(Self::InvalidTargetBiome),
            9 => Some(Self::InvalidCenterBiome),
            10 => Some(Self::InvalidNearbyBiome),
            11 => Some(Self::InvalidNearbyBiomeRadius),
            12 => Some(Self::IncompleteNearbyBiome),
            13 => Some(Self::InvalidNearbyBiomeArea),
            14 => Some(Self::InvalidMinVillages),
            15 => Some(Self::InvalidVillageRadius),
            16 => Some(Self::IncompleteVillageCount),
            17 => Some(Self::InvalidVillageCountArea),
            18 => Some(Self::InvalidMinBiomes),
            19 => Some(Self::InvalidBiomeDiversityRadius),
            20 => Some(Self::IncompleteBiomeDiversity),
            21 => Some(Self::InvalidBiomeDiversityArea),
            22 => Some(Self::InvalidStructureType),
            23 => Some(Self::InvalidMinStructures),
            24 => Some(Self::InvalidStructureRadius),
            25 => Some(Self::IncompleteStructureCount),
            26 => Some(Self::InvalidStructureCountArea),
            27 => Some(Self::InvalidBiomeMapRequest),
            28 => Some(Self::InvalidStructureMapRequest),
            29 => Some(Self::InvalidClusterStructure),
            30 => Some(Self::InvalidClusterCount),
            31 => Some(Self::InvalidClusterRadius),
            32 => Some(Self::InvalidClusterSearchRadius),
            33 => Some(Self::IncompleteStructureCluster),
            34 => Some(Self::InvalidStructureClusterArea),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct ScanRequest {
    pub mode: JobMode,
    pub version: JavaVersion,
    pub target_kind: AbiTargetKind,
    pub start_seed: i64,
    pub count: i64,
    pub target_x: f64,
    pub target_z: f64,
    pub target_radius: f64,
    pub hut_radius: f64,
    pub target_biome: String,
    pub center_biome: String,
    pub nearby_biome: String,
    pub nearby_biome_radius: Option<u32>,
    pub min_villages: Option<u32>,
    pub village_radius: Option<u32>,
    pub min_biomes: Option<u32>,
    pub biome_diversity_radius: Option<u32>,
    pub structure_type: Option<u32>,
    pub min_structures: Option<u32>,
    pub structure_radius: Option<u32>,
    pub cluster_structure: Option<u32>,
    pub cluster_count: Option<u32>,
    pub cluster_radius: Option<u32>,
    pub cluster_search_radius: Option<u32>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct AbiMatch {
    pub seed: i64,
    pub target: (f64, f64),
    pub afk: Option<(f64, f64)>,
    pub huts: Vec<(f64, f64)>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum AbiResponse {
    Ok {
        scanned: i64,
        has_explicit_target: bool,
        matches: Vec<AbiMatch>,
    },
    Err {
        code: AbiErrorCode,
        message: String,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BiomeGridRequest {
    pub dimension: Dimension,
    pub y: i16,
    pub version: JavaVersion,
    pub seed: i64,
    pub scale: u16,
    pub origin_x: i32,
    pub origin_z: i32,
    pub width: u16,
    pub height: u16,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BiomeGridResponse {
    Ok {
        width: u16,
        height: u16,
        scale: u16,
        biomes: Vec<u8>,
    },
    Err {
        code: AbiErrorCode,
        message: String,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StructureGridRequest {
    pub dimension: Dimension,
    pub version: JavaVersion,
    pub structure_mask: u32,
    pub seed: i64,
    pub min_x: i32,
    pub max_x: i32,
    pub min_z: i32,
    pub max_z: i32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StructureGridResponse {
    Ok { pins: Vec<StructurePin> },
    Err { code: AbiErrorCode, message: String },
}

struct ValidatedRequest {
    mode: JobMode,
    version: JavaVersion,
    start_seed: i64,
    count: i64,
    recipe: JobRecipe,
    rows: Vec<Condition>,
    fixed_target: (f64, f64),
    has_explicit_target: bool,
}

pub fn encode_request(req: &ScanRequest) -> Vec<u8> {
    let target_biome = req.target_biome.as_bytes();
    let center_biome = req.center_biome.as_bytes();
    let nearby_biome = req.nearby_biome.as_bytes();
    let target_len = u16::try_from(target_biome.len()).expect("target_biome exceeds u16::MAX");
    let center_len = u16::try_from(center_biome.len()).expect("center_biome exceeds u16::MAX");
    let nearby_len = u16::try_from(nearby_biome.len()).expect("nearby_biome exceeds u16::MAX");

    let mode_byte = match req.mode {
        JobMode::Double => 0_u8,
        JobMode::Quad => 1_u8,
        JobMode::General => 2_u8,
    };
    let version_byte = match req.version {
        JavaVersion::V1_21_1 => 0_u8,
        JavaVersion::V1_21_4 => 1_u8,
        JavaVersion::V1_21_5 => 2_u8,
        JavaVersion::V26_2 => 3_u8,
        JavaVersion::V26_3 => 4_u8,
        JavaVersion::V26_4 => 5_u8,
    };
    let mut flags = 0_u8;
    let nearby_radius = match req.nearby_biome_radius {
        Some(radius) => {
            flags |= REQ_FLAG_HAS_NEARBY_RADIUS;
            radius
        }
        None => 0_u32,
    };
    let min_villages = match req.min_villages {
        Some(min) => {
            flags |= REQ_FLAG_HAS_MIN_VILLAGES;
            min
        }
        None => 0_u32,
    };
    let village_radius = match req.village_radius {
        Some(radius) => {
            flags |= REQ_FLAG_HAS_VILLAGE_RADIUS;
            radius
        }
        None => 0_u32,
    };
    let min_biomes = match req.min_biomes {
        Some(min) => {
            flags |= REQ_FLAG_HAS_MIN_BIOMES;
            min
        }
        None => 0_u32,
    };
    let biome_diversity_radius = match req.biome_diversity_radius {
        Some(radius) => {
            flags |= REQ_FLAG_HAS_BIOME_DIVERSITY_RADIUS;
            radius
        }
        None => 0_u32,
    };
    let structure_type = match req.structure_type {
        Some(kind) => {
            flags |= REQ_FLAG_HAS_STRUCTURE_TYPE;
            kind
        }
        None => 0_u32,
    };
    let min_structures = match req.min_structures {
        Some(min) => {
            flags |= REQ_FLAG_HAS_MIN_STRUCTURES;
            min
        }
        None => 0_u32,
    };
    let structure_radius = match req.structure_radius {
        Some(radius) => {
            flags |= REQ_FLAG_HAS_STRUCTURE_RADIUS;
            radius
        }
        None => 0_u32,
    };
    let mut flags2 = 0_u16;
    let cluster_structure = match req.cluster_structure {
        Some(kind) => {
            flags2 |= REQ_FLAG2_HAS_CLUSTER_STRUCTURE;
            kind
        }
        None => 0_u32,
    };
    let cluster_count = match req.cluster_count {
        Some(count) => {
            flags2 |= REQ_FLAG2_HAS_CLUSTER_COUNT;
            count
        }
        None => 0_u32,
    };
    let cluster_radius = match req.cluster_radius {
        Some(radius) => {
            flags2 |= REQ_FLAG2_HAS_CLUSTER_RADIUS;
            radius
        }
        None => 0_u32,
    };
    let cluster_search_radius = match req.cluster_search_radius {
        Some(radius) => {
            flags2 |= REQ_FLAG2_HAS_CLUSTER_SEARCH_RADIUS;
            radius
        }
        None => 0_u32,
    };

    let mut out = Vec::with_capacity(
        REQUEST_HEADER_BYTES + target_biome.len() + center_biome.len() + nearby_biome.len(),
    );
    out.extend_from_slice(&ABI_VERSION.to_le_bytes());
    out.push(mode_byte);
    out.push(version_byte);
    out.push(req.target_kind as u8);
    out.push(flags);
    out.extend_from_slice(&req.start_seed.to_le_bytes());
    out.extend_from_slice(&req.count.to_le_bytes());
    out.extend_from_slice(&req.target_x.to_le_bytes());
    out.extend_from_slice(&req.target_z.to_le_bytes());
    out.extend_from_slice(&req.target_radius.to_le_bytes());
    out.extend_from_slice(&req.hut_radius.to_le_bytes());
    out.extend_from_slice(&nearby_radius.to_le_bytes());
    out.extend_from_slice(&target_len.to_le_bytes());
    out.extend_from_slice(&center_len.to_le_bytes());
    out.extend_from_slice(&nearby_len.to_le_bytes());
    out.extend_from_slice(&flags2.to_le_bytes());
    out.extend_from_slice(&min_villages.to_le_bytes());
    out.extend_from_slice(&village_radius.to_le_bytes());
    out.extend_from_slice(&min_biomes.to_le_bytes());
    out.extend_from_slice(&biome_diversity_radius.to_le_bytes());
    out.extend_from_slice(&structure_type.to_le_bytes());
    out.extend_from_slice(&min_structures.to_le_bytes());
    out.extend_from_slice(&structure_radius.to_le_bytes());
    out.extend_from_slice(&cluster_structure.to_le_bytes());
    out.extend_from_slice(&cluster_count.to_le_bytes());
    out.extend_from_slice(&cluster_radius.to_le_bytes());
    out.extend_from_slice(&cluster_search_radius.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes()); // legacy filters, no row section
    out.extend_from_slice(target_biome);
    out.extend_from_slice(center_biome);
    out.extend_from_slice(nearby_biome);
    debug_assert_eq!(
        out.len(),
        REQUEST_HEADER_BYTES + target_biome.len() + center_biome.len() + nearby_biome.len()
    );
    out
}

pub fn handle_validate(raw: &[u8]) -> Vec<u8> {
    match decode_and_validate(raw) {
        Ok(valid) => encode_ok_header_only(valid.mode, valid.has_explicit_target),
        Err((code, message)) => encode_error(code, &message),
    }
}

pub fn handle_inspect(raw: &[u8]) -> Option<String> {
    let valid = decode_and_validate(raw).ok()?;
    if valid.count != 1 {
        return None;
    }
    crate::recipe::inspect_seed(
        valid.start_seed,
        valid.version,
        valid.mode,
        valid.recipe,
        &valid.rows,
    )
}

pub fn handle_scan(raw: &[u8]) -> Vec<u8> {
    let valid = match decode_and_validate(raw) {
        Ok(valid) => valid,
        Err((code, message)) => return encode_error(code, &message),
    };
    let Ok(mut job) = SearchJob::new_with_conditions(
        valid.start_seed,
        valid.count,
        valid.count,
        valid.recipe,
        valid.rows,
        valid.mode,
        valid.version,
    ) else {
        return encode_error(
            AbiErrorCode::InvalidSearchArea,
            "search job configuration is unsupported",
        );
    };
    let batch = job
        .run_next_batch(Some(1))
        .expect("validated positive count runs one batch");
    encode_matches(
        batch.progress.scanned,
        valid.mode,
        valid.has_explicit_target,
        valid.fixed_target,
        batch.matches,
    )
}

pub fn decode_response(raw: &[u8]) -> Result<AbiResponse, &'static str> {
    if raw.len() < RESPONSE_HEADER_BYTES {
        return Err("response buffer shorter than header");
    }
    let version = read_u32(raw, 0);
    if version != ABI_VERSION {
        return Err("unsupported response ABI version");
    }
    let status = read_u32(raw, 4);
    let scanned = read_i64(raw, 8);
    let match_count = read_u32(raw, 16) as usize;
    let hut_count = raw[20] as usize;
    let flags = raw[21];
    let error_len = read_u16(raw, 22) as usize;

    if status != 0 {
        let code = AbiErrorCode::from_u32(status).ok_or("unknown ABI error code")?;
        if raw.len() != RESPONSE_HEADER_BYTES + error_len {
            return Err("error response length mismatch");
        }
        let message = std::str::from_utf8(&raw[RESPONSE_HEADER_BYTES..])
            .map_err(|_| "error message is not valid UTF-8")?
            .to_owned();
        return Ok(AbiResponse::Err { code, message });
    }

    if error_len != 0 || !matches!(hut_count, 0 | 2 | 4) {
        return Err("invalid Ok response header");
    }
    let record_bytes = if hut_count == 0 {
        24
    } else {
        40 + hut_count * 16
    };
    let expected_len = RESPONSE_HEADER_BYTES
        .checked_add(
            match_count
                .checked_mul(record_bytes)
                .ok_or("response size overflow")?,
        )
        .ok_or("response size overflow")?;
    if raw.len() != expected_len {
        return Err("Ok response payload length mismatch");
    }

    let mut matches = Vec::with_capacity(match_count);
    let mut offset = RESPONSE_HEADER_BYTES;
    for _ in 0..match_count {
        let seed = read_i64(raw, offset);
        let target = (read_f64(raw, offset + 8), read_f64(raw, offset + 16));
        let afk =
            (hut_count != 0).then(|| (read_f64(raw, offset + 24), read_f64(raw, offset + 32)));
        let mut huts = Vec::with_capacity(hut_count);
        let mut hut_offset = offset + 40;
        for _ in 0..hut_count {
            huts.push((read_f64(raw, hut_offset), read_f64(raw, hut_offset + 8)));
            hut_offset += 16;
        }
        matches.push(AbiMatch {
            seed,
            target,
            afk,
            huts,
        });
        offset += record_bytes;
    }

    Ok(AbiResponse::Ok {
        scanned,
        has_explicit_target: (flags & RESP_FLAG_EXPLICIT_TARGET) != 0,
        matches,
    })
}

fn decode_dimension(code: u8) -> Option<Dimension> {
    match code {
        0 => Some(Dimension::Overworld),
        255 => Some(Dimension::Nether),
        _ => None,
    }
}
fn decode_selection(bytes: &[u8], version: JavaVersion, dimension: Dimension) -> Option<Selection> {
    let &[rule, count, ref ids @ ..] = bytes else {
        return None;
    };
    let rule = *[Rule::Any, Rule::All, Rule::Only, Rule::None].get(usize::from(rule))?;
    Some(Selection {
        rule,
        biomes: decode_biomes(count, ids, version, dimension)?,
    })
}

fn decode_biomes(
    count: u8,
    ids: &[u8],
    version: JavaVersion,
    dimension: Dimension,
) -> Option<Vec<CenterBiome>> {
    if count == 0 || ids.len() != usize::from(count) {
        return None;
    }
    ids.iter()
        .map(|&id| CenterBiome::in_dimension(id, version, dimension))
        .collect()
}

fn decode_row(bytes: &[u8], version: JavaVersion) -> Option<Condition> {
    // The top bit of the row tag selects Nether. Remaining structure payload bytes are biome IDs.
    let (&tag, rest) = bytes.split_first()?;
    let dimension = if tag & 128 != 0 {
        Dimension::Nether
    } else {
        Dimension::Overworld
    };
    let structure = |id: u8| {
        OverworldStructure::from_abi_code(id.into()).filter(|k| k.dimension() == dimension)
    };
    match (tag & 127, rest) {
        (0, &[lo, hi, ref selection @ ..]) => Some(Condition::Target {
            dimension,
            y: i16::from_le_bytes([lo, hi]).into(),
            selection: decode_selection(selection, version, dimension)?,
        }),
        (kind @ (1 | 2), &[lo, hi, radius, step, shape, ref rest @ ..]) => {
            let grid = BiomeGrid {
                y: i16::from_le_bytes([lo, hi]).into(),
                step: step.into(),
                shape: *[Shape::Circle, Shape::Square].get(usize::from(shape))?,
                radius: radius.into(),
            };
            match (kind, rest) {
                (1, selection) => Some(Condition::Nearby {
                    dimension,
                    grid,
                    selection: decode_selection(selection, version, dimension)?,
                }),
                (2, [minimum]) => Some(Condition::Diversity {
                    dimension,
                    grid,
                    minimum: u16::from(*minimum),
                }),
                _ => None,
            }
        }
        (3, &[id, a, b, c, d, ref ids @ ..]) => StructureCountFilter::new(
            structure(id)?,
            u16::from_le_bytes([a, b]),
            u16::from_le_bytes([c, d]),
        )
        .map(|f| f.with_biomes(ids.iter().copied()))
        .map(Condition::Count),
        (4, &[id, a, b, c, d, e, f, ref ids @ ..]) => StructureClusterFilter::new(
            structure(id)?,
            u16::from_le_bytes([a, b]),
            u16::from_le_bytes([e, f]),
            u16::from_le_bytes([c, d]),
        )
        .map(|f| f.with_biomes(ids.iter().copied()))
        .map(Condition::Cluster),
        (5, &[scope, radius, lo, hi, count, ref ids @ ..]) if dimension == Dimension::Overworld => {
            Some(Condition::Patch {
                scope: match (scope, radius) {
                    (0, 0) => PatchScope::Target,
                    (1, 1..=127) => PatchScope::Nearby(radius.into()),
                    _ => return None,
                },
                minimum: u16::from_le_bytes([lo, hi]),
                biomes: decode_biomes(count, ids, version, dimension)?,
            })
        }
        (7, &[a, b, c, d]) if dimension == Dimension::Overworld => Some(Condition::Height {
            min_y: i16::from_le_bytes([a, b]),
            max_y: i16::from_le_bytes([c, d]),
        }),
        (8, &[r, s, a, b, c, d]) if dimension == Dimension::Overworld => {
            Some(Condition::Elevation {
                radius: u16::from_le_bytes([r, s]),
                min_y: i16::from_le_bytes([a, b]),
                max_y: i16::from_le_bytes([c, d]),
            })
        }
        (9, &[r, s, a, b]) if dimension == Dimension::Overworld => Some(Condition::Flatness {
            radius: u16::from_le_bytes([r, s]),
            max_spread: u16::from_le_bytes([a, b]),
        }),
        (6, &[a, b, c, d]) if dimension == Dimension::Overworld => Some(Condition::Island {
            minimum: u16::from_le_bytes([a, b]),
            maximum: u16::from_le_bytes([c, d]),
        }),
        (12, &[a, b, c, d, n, ref tail @ ..]) if dimension == Dimension::Overworld => {
            use crate::afk_farm::{AfkFarmFilter, AfkRequirement, AfkStructure::*};
            if !(1..=3).contains(&n) || tail.len() != 2 * usize::from(n) {
                return None;
            }
            let mut req = Vec::new();
            for pair in tail.chunks_exact(2) {
                let structure = *[SwampHut, Monument, PillagerOutpost].get(pair[0] as usize)?;
                if req
                    .last()
                    .is_some_and(|r: &AfkRequirement| r.structure >= structure)
                {
                    return None;
                }
                req.push(AfkRequirement {
                    structure,
                    count: pair[1],
                });
            }
            AfkFarmFilter::new(req, u16::from_le_bytes([a, b]), u16::from_le_bytes([c, d]))
                .map(Condition::AfkFarm)
        }
        (10, &[a, b, c, d, e, f]) if dimension == Dimension::Overworld => {
            crate::slime::SlimeClusterFilter::new(
                u16::from_le_bytes([a, b]),
                u16::from_le_bytes([c, d]),
                u16::from_le_bytes([e, f]),
            )
            .map(Condition::SlimeCluster)
        }
        (11, &[id, a, b, c, d, center_len, ref tail @ ..]) if dimension == Dimension::Nether => {
            let kind = structure(id)?;
            if kind != OverworldStructure::Fortress {
                return None;
            }
            let center_len = usize::from(center_len);
            if tail.len() < center_len + 4 {
                return None;
            }
            let (center_ids, surround_tail) = tail.split_at(center_len);
            if center_ids
                .iter()
                .any(|&bid| CenterBiome::in_dimension(bid, version, dimension).is_none())
            {
                return None;
            }
            let &[sr_lo, sr_hi, percent, surround_len, ref surround_ids @ ..] = surround_tail
            else {
                return None;
            };
            if surround_len == 0 || surround_ids.len() != usize::from(surround_len) {
                return None;
            }
            if surround_ids
                .iter()
                .any(|&bid| CenterBiome::in_dimension(bid, version, dimension).is_none())
            {
                return None;
            }
            let surround = FortressSurround::new(
                u16::from_le_bytes([sr_lo, sr_hi]),
                percent,
                surround_ids.iter().copied(),
            )?;
            StructureCountFilter::new(
                kind,
                u16::from_le_bytes([a, b]),
                u16::from_le_bytes([c, d]),
            )?
            .with_biomes(center_ids.iter().copied())
            .with_surround(surround)
            .map(Condition::Count)
        }
        _ => None,
    }
}

fn decode_and_validate(raw: &[u8]) -> Result<ValidatedRequest, (AbiErrorCode, String)> {
    let (mut request, mut section) =
        decode_header(raw).map_err(|(code, msg)| (code, msg.to_owned()))?;
    if !section.is_empty() {
        let malformed = AbiErrorCode::MalformedRequest;
        let count = section
            .split_off(..2)
            .map(|b| read_u16(b, 0))
            .ok_or((malformed, "missing row count".to_owned()))?;
        for index in 1..=count {
            let row = section
                .split_off(..2)
                .map(|b| read_u16(b, 0))
                .and_then(|len| section.split_off(..usize::from(len)))
                .and_then(|bytes| decode_row(bytes, request.version))
                .ok_or_else(|| (malformed, format!("invalid condition at row {index}")))?;
            request.rows.push(row);
        }
        if !section.is_empty() {
            return Err((malformed, "extra bytes after conditions".to_owned()));
        }
    }
    crate::validate_conditions(
        &request.rows,
        request.recipe.target(),
        request.mode == JobMode::General,
        request.version,
    )
    .map_err(|msg| (AbiErrorCode::InvalidSearchArea, msg))?;
    Ok(request)
}

fn decode_header(raw: &[u8]) -> Result<(ValidatedRequest, &[u8]), (AbiErrorCode, &'static str)> {
    if raw.len() >= 112 && read_u32(raw, 0) != ABI_VERSION {
        return Err((
            AbiErrorCode::UnsupportedAbiVersion,
            "unsupported WASM ABI version",
        ));
    }
    if raw.len() < REQUEST_HEADER_BYTES {
        return Err((
            AbiErrorCode::MalformedRequest,
            "request buffer is shorter than the 116-byte header",
        ));
    }
    let mode = match raw[4] {
        0 => JobMode::Double,
        1 => JobMode::Quad,
        2 => JobMode::General,
        _ => {
            return Err((
                AbiErrorCode::InvalidMode,
                "search mode must be double (0), quad (1), or general (2)",
            ))
        }
    };
    let version = match raw[5] {
        0 => JavaVersion::V1_21_1,
        1 => JavaVersion::V1_21_4,
        2 => JavaVersion::V1_21_5,
        3 => JavaVersion::V26_2,
        4 => JavaVersion::V26_3,
        5 => JavaVersion::V26_4,
        _ => {
            return Err((
                AbiErrorCode::InvalidJavaVersion,
                "Java version must be 1.21.1 (0), 1.21.4 (1), 1.21.5 (2), 26.2 (3), 26.3 (4), or 26.4 (5)",
            ))
        }
    };
    let target_kind = AbiTargetKind::from_u8(raw[6]).ok_or((
        AbiErrorCode::InvalidTargetKind,
        "target kind must be origin (0), custom overworld (1), custom nether (2), or estimated spawn (3)",
    ))?;
    let flags = raw[7];
    if (flags & !REQ_FLAGS_SUPPORTED) != 0 {
        return Err((
            AbiErrorCode::MalformedRequest,
            "request flags contain unsupported bits",
        ));
    }
    let has_nearby_radius = (flags & REQ_FLAG_HAS_NEARBY_RADIUS) != 0;
    let has_min_villages = (flags & REQ_FLAG_HAS_MIN_VILLAGES) != 0;
    let has_village_radius = (flags & REQ_FLAG_HAS_VILLAGE_RADIUS) != 0;
    let has_min_biomes = (flags & REQ_FLAG_HAS_MIN_BIOMES) != 0;
    let has_biome_diversity_radius = (flags & REQ_FLAG_HAS_BIOME_DIVERSITY_RADIUS) != 0;
    let has_structure_type = (flags & REQ_FLAG_HAS_STRUCTURE_TYPE) != 0;
    let has_min_structures = (flags & REQ_FLAG_HAS_MIN_STRUCTURES) != 0;
    let has_structure_radius = (flags & REQ_FLAG_HAS_STRUCTURE_RADIUS) != 0;

    let start_seed = read_i64(raw, 8);
    let count = read_i64(raw, 16);
    let target_x = read_f64(raw, 24);
    let target_z = read_f64(raw, 32);
    let target_radius = read_f64(raw, 40);
    let hut_radius = read_f64(raw, 48);
    let nearby_radius = read_u32(raw, 56);
    let target_biome_len = read_u16(raw, 60) as usize;
    let center_biome_len = read_u16(raw, 62) as usize;
    let nearby_biome_len = read_u16(raw, 64) as usize;
    let flags2 = read_u16(raw, 66);
    if (flags2 & !REQ_FLAGS2_SUPPORTED) != 0 {
        return Err((
            AbiErrorCode::MalformedRequest,
            "request extended flags contain unsupported bits",
        ));
    }
    let has_cluster_structure = (flags2 & REQ_FLAG2_HAS_CLUSTER_STRUCTURE) != 0;
    let has_cluster_count = (flags2 & REQ_FLAG2_HAS_CLUSTER_COUNT) != 0;
    let has_cluster_radius = (flags2 & REQ_FLAG2_HAS_CLUSTER_RADIUS) != 0;
    let has_cluster_search_radius = (flags2 & REQ_FLAG2_HAS_CLUSTER_SEARCH_RADIUS) != 0;
    let min_villages = read_u32(raw, 68);
    let village_radius = read_u32(raw, 72);
    let min_biomes = read_u32(raw, 76);
    let biome_diversity_radius = read_u32(raw, 80);
    let structure_type_raw = read_u32(raw, 84);
    let min_structures = read_u32(raw, 88);
    let structure_radius = read_u32(raw, 92);
    let cluster_structure_raw = read_u32(raw, 96);
    let cluster_count_raw = read_u32(raw, 100);
    let cluster_radius_raw = read_u32(raw, 104);
    let cluster_search_radius_raw = read_u32(raw, 108);

    let expected_len =
        REQUEST_HEADER_BYTES + target_biome_len + center_biome_len + nearby_biome_len;
    let section_len = read_u32(raw, 112) as usize;
    if section_len > 4096 || raw.len().checked_sub(expected_len) != Some(section_len) {
        return Err((
            AbiErrorCode::MalformedRequest,
            "request byte length does not match string and condition lengths",
        ));
    }
    if section_len != 0
        && (flags != 0 || flags2 != 0 || target_biome_len != 0 || nearby_biome_len != 0)
    {
        return Err((
            AbiErrorCode::MalformedRequest,
            "cannot mix legacy filters and conditions",
        ));
    }
    let mut cursor = REQUEST_HEADER_BYTES;
    let target_biome_str = read_utf8(raw, &mut cursor, target_biome_len)?;
    let center_biome_str = read_utf8(raw, &mut cursor, center_biome_len)?;
    let nearby_biome_str = read_utf8(raw, &mut cursor, nearby_biome_len)?;

    if matches!(
        target_kind,
        AbiTargetKind::Origin | AbiTargetKind::EstimatedSpawn
    ) && !(target_x == 0.0 && target_z == 0.0)
    {
        return Err((
            AbiErrorCode::MalformedRequest,
            "origin and estimated-spawn requests must set target coordinates to 0",
        ));
    }

    if last_seed(start_seed, count).is_none() {
        return Err((
            AbiErrorCode::InvalidSeedInterval,
            "seed count must be positive and the last seed must fit in signed 64-bit integer range",
        ));
    }

    let (fixed_target, has_explicit_target) = match target_kind {
        AbiTargetKind::Origin => ((0.0, 0.0), false),
        AbiTargetKind::CustomOverworld => ((target_x, target_z), false),
        AbiTargetKind::CustomNether => (
            CoordinateDimension::Nether.project_to_overworld((target_x, target_z)),
            true,
        ),
        AbiTargetKind::EstimatedSpawn => ((0.0, 0.0), true),
    };

    let area_ok = match target_kind {
        _ if matches!(mode, JobMode::General) => {
            if target_radius != 0.0 || hut_radius != 0.0 || !center_biome_str.is_empty() {
                return Err((
                    AbiErrorCode::MalformedRequest,
                    "general mode excludes hut radii and center biome",
                ));
            }
            true
        }
        AbiTargetKind::EstimatedSpawn => EstimatedSpawnRecipe {
            target_radius,
            hut_radius,
            center_biome: None,
            target_biome: None,
        }
        .is_supported(),
        AbiTargetKind::Origin | AbiTargetKind::CustomOverworld | AbiTargetKind::CustomNether => {
            supports_search_area(fixed_target, target_radius, hut_radius)
        }
    };
    if !area_ok {
        return Err((
            AbiErrorCode::InvalidSearchArea,
            "search area must use positive finite radii and fit within signed 32-bit block coordinates",
        ));
    }

    let target_biome = parse_optional_biome(
        target_biome_str,
        version,
        AbiErrorCode::InvalidTargetBiome,
        "target biome must be a valid Overworld biome for the selected Java version",
    )?;
    let center_biome = parse_optional_biome(
        center_biome_str,
        version,
        AbiErrorCode::InvalidCenterBiome,
        "center biome must be a valid Overworld biome for the selected Java version",
    )?;

    let nearby_biome = match (!nearby_biome_str.is_empty(), has_nearby_radius) {
        (false, false) => {
            if nearby_radius != 0 {
                return Err((
                    AbiErrorCode::MalformedRequest,
                    "nearby biome radius must be zero when unset",
                ));
            }
            None
        }
        (true, false) | (false, true) => {
            return Err((
                AbiErrorCode::IncompleteNearbyBiome,
                "nearby biome and nearby biome radius must be provided together",
            ));
        }
        (true, true) => {
            let biome = CenterBiome::parse_for_java_version(nearby_biome_str, version).map_err(
                |_| {
                    (
                        AbiErrorCode::InvalidNearbyBiome,
                        "nearby biome must be a valid Overworld biome for the selected Java version",
                    )
                },
            )?;
            let filter = u16::try_from(nearby_radius)
                .ok()
                .and_then(|radius| NearbyBiomeFilter::new(biome, radius))
                .ok_or((
                    AbiErrorCode::InvalidNearbyBiomeRadius,
                    "nearby biome radius must be a whole number from 1 to 128",
                ))?;
            if target_kind != AbiTargetKind::EstimatedSpawn && !filter.supports_target(fixed_target)
            {
                return Err((
                    AbiErrorCode::InvalidNearbyBiomeArea,
                    "nearby biome search area is out of bounds",
                ));
            }
            Some(filter)
        }
    };

    let village_count = match (has_min_villages, has_village_radius) {
        (false, false) => {
            if min_villages != 0 || village_radius != 0 {
                return Err((
                    AbiErrorCode::MalformedRequest,
                    "village count fields must be zero when unset",
                ));
            }
            None
        }
        (true, false) | (false, true) => {
            return Err((
                AbiErrorCode::IncompleteVillageCount,
                "minimum villages and village radius must be provided together",
            ));
        }
        (true, true) => {
            let min = u16::try_from(min_villages)
                .ok()
                .filter(|v| (1..=VillageCountFilter::MAX_MIN_COUNT).contains(v))
                .ok_or((
                    AbiErrorCode::InvalidMinVillages,
                    "minimum villages must be a whole number from 1 to 256",
                ))?;
            let radius = u16::try_from(village_radius)
                .ok()
                .filter(|v| (1..=VillageCountFilter::MAX_RADIUS).contains(v))
                .ok_or((
                    AbiErrorCode::InvalidVillageRadius,
                    "village radius must be a whole number from 1 to 4096",
                ))?;
            let filter = VillageCountFilter::new(min, radius).expect("validated village bounds");
            if target_kind != AbiTargetKind::EstimatedSpawn && !filter.supports_target(fixed_target)
            {
                return Err((
                    AbiErrorCode::InvalidVillageCountArea,
                    "village search area is out of bounds",
                ));
            }
            Some(filter)
        }
    };

    let biome_diversity = match (has_min_biomes, has_biome_diversity_radius) {
        (false, false) => {
            if min_biomes != 0 || biome_diversity_radius != 0 {
                return Err((
                    AbiErrorCode::MalformedRequest,
                    "biome diversity fields must be zero when unset",
                ));
            }
            None
        }
        (true, false) | (false, true) => {
            return Err((
                AbiErrorCode::IncompleteBiomeDiversity,
                "minimum distinct biomes and diversity radius must be provided together",
            ));
        }
        (true, true) => {
            let min = u16::try_from(min_biomes)
                .ok()
                .filter(|v| {
                    (BiomeDiversityFilter::MIN_BIOMES..=BiomeDiversityFilter::MAX_BIOMES)
                        .contains(v)
                })
                .ok_or((
                    AbiErrorCode::InvalidMinBiomes,
                    "minimum distinct biomes must be a whole number from 2 to 32",
                ))?;
            let radius = u16::try_from(biome_diversity_radius)
                .ok()
                .filter(|v| (1..=BiomeDiversityFilter::MAX_RADIUS).contains(v))
                .ok_or((
                    AbiErrorCode::InvalidBiomeDiversityRadius,
                    "biome diversity radius must be a whole number from 1 to 128",
                ))?;
            let filter =
                BiomeDiversityFilter::new(min, radius).expect("validated biome diversity bounds");
            if target_kind != AbiTargetKind::EstimatedSpawn && !filter.supports_target(fixed_target)
            {
                return Err((
                    AbiErrorCode::InvalidBiomeDiversityArea,
                    "biome diversity search area is out of bounds",
                ));
            }
            Some(filter)
        }
    };

    let structure_count = match (has_structure_type, has_min_structures, has_structure_radius) {
        (false, false, false) => {
            if structure_type_raw != 0 || min_structures != 0 || structure_radius != 0 {
                return Err((
                    AbiErrorCode::MalformedRequest,
                    "structure count fields must be zero when unset",
                ));
            }
            None
        }
        (true, true, true) => {
            let structure = OverworldStructure::from_abi_code(structure_type_raw).ok_or((
                AbiErrorCode::InvalidStructureType,
                "structure type must use a verified structure code (0 through 9)",
            ))?;
            let min = u16::try_from(min_structures)
                .ok()
                .filter(|v| (1..=StructureCountFilter::MAX_MIN_COUNT).contains(v))
                .ok_or((
                    AbiErrorCode::InvalidMinStructures,
                    "minimum structures must be a whole number from 1 to 256",
                ))?;
            let radius = u16::try_from(structure_radius)
                .ok()
                .filter(|v| (1..=StructureCountFilter::MAX_RADIUS).contains(v))
                .ok_or((
                    AbiErrorCode::InvalidStructureRadius,
                    "structure radius must be a whole number from 1 to 4096",
                ))?;
            let filter = StructureCountFilter::new(structure, min, radius)
                .expect("validated structure count bounds");
            if target_kind != AbiTargetKind::EstimatedSpawn
                && !filter.supports_target(structure.dimension().target(fixed_target))
            {
                return Err((
                    AbiErrorCode::InvalidStructureCountArea,
                    "structure search area is out of bounds",
                ));
            }
            Some(filter)
        }
        _ => {
            return Err((
                AbiErrorCode::IncompleteStructureCount,
                "structure type, minimum structures, and structure radius must be provided together",
            ));
        }
    };

    let structure_cluster = match (
        has_cluster_structure,
        has_cluster_count,
        has_cluster_radius,
        has_cluster_search_radius,
    ) {
        (false, false, false, false) => {
            if cluster_structure_raw != 0
                || cluster_count_raw != 0
                || cluster_radius_raw != 0
                || cluster_search_radius_raw != 0
            {
                return Err((
                    AbiErrorCode::MalformedRequest,
                    "structure cluster fields must be zero when unset",
                ));
            }
            None
        }
        (true, true, true, true) => {
            let structure = OverworldStructure::from_abi_code(cluster_structure_raw).ok_or((
                AbiErrorCode::InvalidClusterStructure,
                "cluster structure must use a verified structure code (0 through 9)",
            ))?;
            let min_count = u16::try_from(cluster_count_raw)
                .ok()
                .filter(|v| {
                    (StructureClusterFilter::MIN_COUNT..=StructureClusterFilter::MAX_COUNT)
                        .contains(v)
                })
                .ok_or((
                    AbiErrorCode::InvalidClusterCount,
                    "cluster count must be a whole number from 2 to 32",
                ))?;
            let cluster_radius = u16::try_from(cluster_radius_raw)
                .ok()
                .filter(|v| (1..=StructureClusterFilter::MAX_RADIUS).contains(v))
                .ok_or((
                    AbiErrorCode::InvalidClusterRadius,
                    "cluster radius must be a whole number from 1 to 4096",
                ))?;
            let search_radius = u16::try_from(cluster_search_radius_raw)
                .ok()
                .filter(|v| (1..=StructureClusterFilter::MAX_RADIUS).contains(v))
                .ok_or((
                    AbiErrorCode::InvalidClusterSearchRadius,
                    "cluster search radius must be a whole number from 1 to 4096",
                ))?;
            let filter =
                StructureClusterFilter::new(structure, min_count, cluster_radius, search_radius)
                    .expect("validated structure cluster bounds");
            if target_kind != AbiTargetKind::EstimatedSpawn
                && !filter.supports_target(structure.dimension().target(fixed_target))
            {
                return Err((
                    AbiErrorCode::InvalidStructureClusterArea,
                    "structure cluster search area is out of bounds",
                ));
            }
            Some(filter)
        }
        _ => {
            return Err((
                AbiErrorCode::IncompleteStructureCluster,
                "cluster structure, cluster count, cluster radius, and cluster search radius must be provided together",
            ));
        }
    };

    let filters = SearchFilters {
        nearby_biome,
        village_count,
        structure_count,
        structure_cluster,
        biome_diversity,
    };
    let mut recipe = match target_kind {
        _ if matches!(mode, JobMode::General) => {
            let recipe = GeneralRecipe {
                target: (target_kind != AbiTargetKind::EstimatedSpawn).then_some(fixed_target),
                target_biome,
            };
            if section_len == 0 && !recipe.is_supported(filters.clone()) {
                return Err((
                    AbiErrorCode::InvalidSearchArea,
                    "general mode requires a valid target and at least one condition",
                ));
            }
            JobRecipe::General(recipe)
        }
        AbiTargetKind::EstimatedSpawn => JobRecipe::EstimatedSpawn(EstimatedSpawnRecipe {
            target_radius,
            hut_radius,
            center_biome,
            target_biome,
        }),
        AbiTargetKind::Origin | AbiTargetKind::CustomOverworld | AbiTargetKind::CustomNether => {
            JobRecipe::Fixed {
                recipe: HutSearchRecipe {
                    target: fixed_target,
                    target_radius,
                    hut_radius,
                    center_biome,
                },
                target_biome,
            }
        }
    };

    let rows = filters.conditions(recipe.take_target_biome());
    Ok((
        ValidatedRequest {
            mode,
            version,
            start_seed,
            count,
            recipe,
            rows,
            fixed_target,
            has_explicit_target: has_explicit_target || matches!(mode, JobMode::General),
        },
        &raw[cursor..],
    ))
}

fn parse_optional_biome(
    name: &str,
    version: JavaVersion,
    code: AbiErrorCode,
    message: &'static str,
) -> Result<Option<CenterBiome>, (AbiErrorCode, &'static str)> {
    if name.is_empty() {
        return Ok(None);
    }
    CenterBiome::parse_for_java_version(name, version)
        .map(Some)
        .map_err(|_| (code, message))
}

fn encode_error(code: AbiErrorCode, message: &str) -> Vec<u8> {
    let bytes = message.as_bytes();
    let msg_len = u16::try_from(bytes.len()).expect("error message fits in u16");
    let mut out = Vec::with_capacity(RESPONSE_HEADER_BYTES + bytes.len());
    out.extend_from_slice(&ABI_VERSION.to_le_bytes());
    out.extend_from_slice(&(code as u32).to_le_bytes());
    out.extend_from_slice(&0_i64.to_le_bytes());
    out.extend_from_slice(&0_u32.to_le_bytes());
    out.push(0_u8);
    out.push(0_u8);
    out.extend_from_slice(&msg_len.to_le_bytes());
    out.extend_from_slice(bytes);
    out
}

fn encode_ok_header_only(mode: JobMode, has_explicit_target: bool) -> Vec<u8> {
    let mut out = Vec::with_capacity(RESPONSE_HEADER_BYTES);
    write_ok_header(&mut out, 0, 0, mode, has_explicit_target);
    out
}

fn encode_matches(
    scanned: i64,
    mode: JobMode,
    has_explicit_target: bool,
    fixed_target: (f64, f64),
    matches: JobMatches,
) -> Vec<u8> {
    let hut_count = match mode {
        JobMode::General => 0_usize,
        JobMode::Double => 2_usize,
        JobMode::Quad => 4_usize,
    };
    let match_count = match &matches {
        JobMatches::General(hits) => hits.len(),
        JobMatches::Double(hits) => hits.len(),
        JobMatches::Quad(hits) => hits.len(),
        JobMatches::SpawnDouble(hits) => hits.len(),
        JobMatches::SpawnQuad(hits) => hits.len(),
    };
    let count_u32 = u32::try_from(match_count).expect("match count fits in u32");
    let record_bytes = if hut_count == 0 {
        24
    } else {
        40 + hut_count * 16
    };
    let mut out = Vec::with_capacity(RESPONSE_HEADER_BYTES + match_count * record_bytes);
    write_ok_header(&mut out, scanned, count_u32, mode, has_explicit_target);

    match matches {
        JobMatches::General(hits) => {
            for hit in hits {
                out.extend_from_slice(&hit.seed.to_le_bytes());
                out.extend_from_slice(&hit.target.0.to_le_bytes());
                out.extend_from_slice(&hit.target.1.to_le_bytes());
            }
        }
        JobMatches::Double(hits) => {
            for hit in hits {
                write_record(
                    &mut out,
                    hit.seed,
                    fixed_target,
                    (hit.afk_x, hit.afk_z),
                    &hit.hut_coords(),
                );
            }
        }
        JobMatches::Quad(hits) => {
            for hit in hits {
                write_record(
                    &mut out,
                    hit.seed,
                    fixed_target,
                    (hit.afk_x, hit.afk_z),
                    &hit.huts,
                );
            }
        }
        JobMatches::SpawnDouble(hits) => {
            for row in hits {
                let target = (f64::from(row.target.0), f64::from(row.target.1));
                write_record(
                    &mut out,
                    row.hit.seed,
                    target,
                    (row.hit.afk_x, row.hit.afk_z),
                    &row.hit.hut_coords(),
                );
            }
        }
        JobMatches::SpawnQuad(hits) => {
            for row in hits {
                let target = (f64::from(row.target.0), f64::from(row.target.1));
                write_record(
                    &mut out,
                    row.hit.seed,
                    target,
                    (row.hit.afk_x, row.hit.afk_z),
                    &row.hit.huts,
                );
            }
        }
    }
    out
}

fn write_ok_header(
    out: &mut Vec<u8>,
    scanned: i64,
    match_count: u32,
    mode: JobMode,
    has_explicit_target: bool,
) {
    let hut_count = match mode {
        JobMode::General => 0_u8,
        JobMode::Double => 2_u8,
        JobMode::Quad => 4_u8,
    };
    let flags = if has_explicit_target {
        RESP_FLAG_EXPLICIT_TARGET
    } else {
        0_u8
    };
    out.extend_from_slice(&ABI_VERSION.to_le_bytes());
    out.extend_from_slice(&0_u32.to_le_bytes());
    out.extend_from_slice(&scanned.to_le_bytes());
    out.extend_from_slice(&match_count.to_le_bytes());
    out.push(hut_count);
    out.push(flags);
    out.extend_from_slice(&0_u16.to_le_bytes());
}

fn write_record(
    out: &mut Vec<u8>,
    seed: i64,
    target: (f64, f64),
    afk: (f64, f64),
    huts: &[(f64, f64)],
) {
    out.extend_from_slice(&seed.to_le_bytes());
    out.extend_from_slice(&target.0.to_le_bytes());
    out.extend_from_slice(&target.1.to_le_bytes());
    out.extend_from_slice(&afk.0.to_le_bytes());
    out.extend_from_slice(&afk.1.to_le_bytes());
    for &(x, z) in huts {
        out.extend_from_slice(&x.to_le_bytes());
        out.extend_from_slice(&z.to_le_bytes());
    }
}

pub fn encode_biome_request(req: &BiomeGridRequest) -> Vec<u8> {
    let version_byte = match req.version {
        JavaVersion::V1_21_1 => 0_u8,
        JavaVersion::V1_21_4 => 1_u8,
        JavaVersion::V1_21_5 => 2_u8,
        JavaVersion::V26_2 => 3_u8,
        JavaVersion::V26_3 => 4_u8,
        JavaVersion::V26_4 => 5_u8,
    };
    let mut out = Vec::with_capacity(BIOME_REQUEST_BYTES);
    out.extend_from_slice(&ABI_VERSION.to_le_bytes());
    out.push(version_byte);
    out.push(0_u8);
    out.extend_from_slice(&req.scale.to_le_bytes());
    out.extend_from_slice(&req.seed.to_le_bytes());
    out.extend_from_slice(&req.origin_x.to_le_bytes());
    out.extend_from_slice(&req.origin_z.to_le_bytes());
    out.extend_from_slice(&req.width.to_le_bytes());
    out.extend_from_slice(&req.height.to_le_bytes());
    out.push(req.dimension as u8);
    out.push(0);
    out.extend_from_slice(&req.y.to_le_bytes());
    debug_assert_eq!(out.len(), BIOME_REQUEST_BYTES);
    out
}

pub fn handle_biomes(raw: &[u8]) -> Vec<u8> {
    if raw.len() != BIOME_REQUEST_BYTES {
        return encode_biome_error(
            AbiErrorCode::MalformedRequest,
            "biome request buffer must be 32 bytes",
        );
    }
    if read_u32(raw, 0) != ABI_VERSION {
        return encode_biome_error(
            AbiErrorCode::UnsupportedAbiVersion,
            "unsupported WASM ABI version",
        );
    }
    let version = match raw[4] {
        0 => JavaVersion::V1_21_1,
        1 => JavaVersion::V1_21_4,
        2 => JavaVersion::V1_21_5,
        3 => JavaVersion::V26_2,
        4 => JavaVersion::V26_3,
        5 => JavaVersion::V26_4,
        _ => {
            return encode_biome_error(
                AbiErrorCode::InvalidJavaVersion,
                "Java version must be 1.21.1 (0), 1.21.4 (1), 1.21.5 (2), 26.2 (3), 26.3 (4), or 26.4 (5)",
            );
        }
    };
    if raw[5] != 0 || raw[29] != 0 {
        return encode_biome_error(
            AbiErrorCode::MalformedRequest,
            "biome request reserved byte must be zero",
        );
    }
    let scale = read_u16(raw, 6);
    let seed = read_i64(raw, 8);
    let origin_x = read_i32(raw, 16);
    let origin_z = read_i32(raw, 20);
    let width = read_u16(raw, 24);
    let height = read_u16(raw, 26);

    let Some(request) = BiomeMapRequest::new(scale, origin_x, origin_z, width, height)
        .and_then(|r| r.at(decode_dimension(raw[28])?, read_u16(raw, 30) as i16))
    else {
        return encode_biome_error(
            AbiErrorCode::InvalidBiomeMapRequest,
            "biome map request uses an unsupported dimension, height, scale, size, or coordinate range",
        );
    };

    let mut oracle = BiomeOracle::for_java_version(version);
    let biomes = oracle.sample_biome_grid(seed, request);
    let mut out = Vec::with_capacity(BIOME_RESPONSE_HEADER_BYTES + biomes.len());
    out.extend_from_slice(&ABI_VERSION.to_le_bytes());
    out.extend_from_slice(&0_u32.to_le_bytes());
    out.extend_from_slice(&width.to_le_bytes());
    out.extend_from_slice(&height.to_le_bytes());
    out.extend_from_slice(&scale.to_le_bytes());
    out.extend_from_slice(&0_u16.to_le_bytes());
    out.extend_from_slice(&biomes);
    out
}

pub fn decode_biome_response(raw: &[u8]) -> Result<BiomeGridResponse, &'static str> {
    if raw.len() < BIOME_RESPONSE_HEADER_BYTES {
        return Err("biome response buffer shorter than header");
    }
    if read_u32(raw, 0) != ABI_VERSION {
        return Err("unsupported biome response ABI version");
    }
    let status = read_u32(raw, 4);
    let width = read_u16(raw, 8);
    let height = read_u16(raw, 10);
    let scale = read_u16(raw, 12);
    let error_len = read_u16(raw, 14) as usize;
    if status != 0 {
        let code = AbiErrorCode::from_u32(status).ok_or("unknown ABI error code")?;
        if raw.len() != BIOME_RESPONSE_HEADER_BYTES + error_len {
            return Err("biome error response length mismatch");
        }
        let message = std::str::from_utf8(&raw[BIOME_RESPONSE_HEADER_BYTES..])
            .map_err(|_| "error message is not valid UTF-8")?
            .to_owned();
        return Ok(BiomeGridResponse::Err { code, message });
    }
    let expected_pixels = usize::from(width) * usize::from(height);
    if error_len != 0
        || expected_pixels == 0
        || raw.len() != BIOME_RESPONSE_HEADER_BYTES + expected_pixels
    {
        return Err("biome Ok response payload length mismatch");
    }
    Ok(BiomeGridResponse::Ok {
        width,
        height,
        scale,
        biomes: raw[BIOME_RESPONSE_HEADER_BYTES..].to_vec(),
    })
}

fn encode_biome_error(code: AbiErrorCode, message: &str) -> Vec<u8> {
    let bytes = message.as_bytes();
    let msg_len = u16::try_from(bytes.len()).expect("error message fits in u16");
    let mut out = Vec::with_capacity(BIOME_RESPONSE_HEADER_BYTES + bytes.len());
    out.extend_from_slice(&ABI_VERSION.to_le_bytes());
    out.extend_from_slice(&(code as u32).to_le_bytes());
    out.extend_from_slice(&0_u16.to_le_bytes());
    out.extend_from_slice(&0_u16.to_le_bytes());
    out.extend_from_slice(&0_u16.to_le_bytes());
    out.extend_from_slice(&msg_len.to_le_bytes());
    out.extend_from_slice(bytes);
    out
}

pub fn encode_structure_request(req: &StructureGridRequest) -> Vec<u8> {
    let version_byte = match req.version {
        JavaVersion::V1_21_1 => 0_u8,
        JavaVersion::V1_21_4 => 1_u8,
        JavaVersion::V1_21_5 => 2_u8,
        JavaVersion::V26_2 => 3_u8,
        JavaVersion::V26_3 => 4_u8,
        JavaVersion::V26_4 => 5_u8,
    };
    let mut out = Vec::with_capacity(STRUCTURE_REQUEST_BYTES);
    out.extend_from_slice(&ABI_VERSION.to_le_bytes());
    out.push(version_byte);
    out.push(req.dimension as u8);
    out.extend_from_slice(&0_u16.to_le_bytes());
    out.extend_from_slice(&req.seed.to_le_bytes());
    out.extend_from_slice(&req.min_x.to_le_bytes());
    out.extend_from_slice(&req.max_x.to_le_bytes());
    out.extend_from_slice(&req.min_z.to_le_bytes());
    out.extend_from_slice(&req.max_z.to_le_bytes());
    out.extend_from_slice(&req.structure_mask.to_le_bytes());
    debug_assert_eq!(out.len(), STRUCTURE_REQUEST_BYTES);
    out
}

pub fn handle_structures(raw: &[u8]) -> Vec<u8> {
    if raw.len() != STRUCTURE_REQUEST_BYTES {
        return encode_structure_error(
            AbiErrorCode::MalformedRequest,
            "structure request buffer must be 36 bytes",
        );
    }
    if read_u32(raw, 0) != ABI_VERSION {
        return encode_structure_error(
            AbiErrorCode::UnsupportedAbiVersion,
            "unsupported WASM ABI version",
        );
    }
    let version = match raw[4] {
        0 => JavaVersion::V1_21_1,
        1 => JavaVersion::V1_21_4,
        2 => JavaVersion::V1_21_5,
        3 => JavaVersion::V26_2,
        4 => JavaVersion::V26_3,
        5 => JavaVersion::V26_4,
        _ => {
            return encode_structure_error(
                AbiErrorCode::InvalidJavaVersion,
                "Java version must be 1.21.1 (0), 1.21.4 (1), 1.21.5 (2), 26.2 (3), 26.3 (4), or 26.4 (5)",
            );
        }
    };
    let structure_mask = read_u32(raw, 32);
    if read_u16(raw, 6) != 0 {
        return encode_structure_error(
            AbiErrorCode::MalformedRequest,
            "structure request reserved bytes must be zero",
        );
    }
    let seed = read_i64(raw, 8);
    let min_x = read_i32(raw, 16);
    let max_x = read_i32(raw, 20);
    let min_z = read_i32(raw, 24);
    let max_z = read_i32(raw, 28);

    let Some(request) = decode_dimension(raw[5]).and_then(|d| {
        StructureMapRequest::in_dimension(d, structure_mask, min_x, max_x, min_z, max_z)
    }) else {
        return encode_structure_error(
            AbiErrorCode::InvalidStructureMapRequest,
            "structure map request uses an unsupported structure mask or coordinate range",
        );
    };

    let mut oracle = BiomeOracle::for_java_version(version);
    let pins = oracle.sample_structures(seed, request);
    let count = u32::try_from(pins.len()).expect("structure pin count fits in u32");
    let mut out = Vec::with_capacity(
        STRUCTURE_RESPONSE_HEADER_BYTES + pins.len() * STRUCTURE_PIN_RECORD_BYTES,
    );
    out.extend_from_slice(&ABI_VERSION.to_le_bytes());
    out.extend_from_slice(&0_u32.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&0_u16.to_le_bytes());
    out.extend_from_slice(&0_u16.to_le_bytes());
    for pin in pins {
        out.extend_from_slice(&pin.structure.abi_code().to_le_bytes());
        out.extend_from_slice(&pin.x.to_le_bytes());
        out.extend_from_slice(&pin.z.to_le_bytes());
    }
    out
}

pub fn decode_structure_response(raw: &[u8]) -> Result<StructureGridResponse, &'static str> {
    if raw.len() < STRUCTURE_RESPONSE_HEADER_BYTES {
        return Err("structure response buffer shorter than header");
    }
    if read_u32(raw, 0) != ABI_VERSION {
        return Err("unsupported structure response ABI version");
    }
    let status = read_u32(raw, 4);
    let count = read_u32(raw, 8) as usize;
    let reserved = read_u16(raw, 12);
    let error_len = read_u16(raw, 14) as usize;
    if status != 0 {
        let code = AbiErrorCode::from_u32(status).ok_or("unknown ABI error code")?;
        if raw.len() != STRUCTURE_RESPONSE_HEADER_BYTES + error_len {
            return Err("structure error response length mismatch");
        }
        let message = std::str::from_utf8(&raw[STRUCTURE_RESPONSE_HEADER_BYTES..])
            .map_err(|_| "error message is not valid UTF-8")?
            .to_owned();
        return Ok(StructureGridResponse::Err { code, message });
    }
    let expected = count
        .checked_mul(STRUCTURE_PIN_RECORD_BYTES)
        .ok_or("structure pin count overflow")?;
    if reserved != 0 || error_len != 0 || raw.len() != STRUCTURE_RESPONSE_HEADER_BYTES + expected {
        return Err("structure Ok response payload length mismatch");
    }
    let mut pins = Vec::with_capacity(count);
    let mut offset = STRUCTURE_RESPONSE_HEADER_BYTES;
    for _ in 0..count {
        let code = read_u32(raw, offset);
        let structure = OverworldStructure::from_abi_code(code)
            .ok_or("unknown structure type in structure response")?;
        let x = read_i32(raw, offset + 4);
        let z = read_i32(raw, offset + 8);
        pins.push(StructurePin { structure, x, z });
        offset += STRUCTURE_PIN_RECORD_BYTES;
    }
    Ok(StructureGridResponse::Ok { pins })
}

fn encode_structure_error(code: AbiErrorCode, message: &str) -> Vec<u8> {
    let bytes = message.as_bytes();
    let msg_len = u16::try_from(bytes.len()).expect("error message fits in u16");
    let mut out = Vec::with_capacity(STRUCTURE_RESPONSE_HEADER_BYTES + bytes.len());
    out.extend_from_slice(&ABI_VERSION.to_le_bytes());
    out.extend_from_slice(&(code as u32).to_le_bytes());
    out.extend_from_slice(&0_u32.to_le_bytes());
    out.extend_from_slice(&0_u16.to_le_bytes());
    out.extend_from_slice(&msg_len.to_le_bytes());
    out.extend_from_slice(bytes);
    out
}

fn read_u16(raw: &[u8], offset: usize) -> u16 {
    u16::from_le_bytes([raw[offset], raw[offset + 1]])
}

fn read_i32(raw: &[u8], offset: usize) -> i32 {
    i32::from_le_bytes([
        raw[offset],
        raw[offset + 1],
        raw[offset + 2],
        raw[offset + 3],
    ])
}

fn read_u32(raw: &[u8], offset: usize) -> u32 {
    u32::from_le_bytes([
        raw[offset],
        raw[offset + 1],
        raw[offset + 2],
        raw[offset + 3],
    ])
}

fn read_i64(raw: &[u8], offset: usize) -> i64 {
    i64::from_le_bytes([
        raw[offset],
        raw[offset + 1],
        raw[offset + 2],
        raw[offset + 3],
        raw[offset + 4],
        raw[offset + 5],
        raw[offset + 6],
        raw[offset + 7],
    ])
}

fn read_f64(raw: &[u8], offset: usize) -> f64 {
    f64::from_le_bytes([
        raw[offset],
        raw[offset + 1],
        raw[offset + 2],
        raw[offset + 3],
        raw[offset + 4],
        raw[offset + 5],
        raw[offset + 6],
        raw[offset + 7],
    ])
}

fn read_utf8<'a>(
    raw: &'a [u8],
    cursor: &mut usize,
    len: usize,
) -> Result<&'a str, (AbiErrorCode, &'static str)> {
    let slice = &raw[*cursor..*cursor + len];
    *cursor += len;
    std::str::from_utf8(slice).map_err(|_| {
        (
            AbiErrorCode::MalformedRequest,
            "biome name is not valid UTF-8",
        )
    })
}

#[cfg(target_arch = "wasm32")]
mod ffi {
    use super::{
        encode_biome_error, encode_error, encode_structure_error, handle_biomes, handle_scan,
        handle_structures, handle_validate, AbiErrorCode, ABI_VERSION,
    };
    use std::alloc::{alloc, dealloc, Layout};

    const BUFFER_ALIGN: usize = 8;

    pub struct WasmBuffer {
        data: Box<[u8]>,
    }

    impl WasmBuffer {
        fn into_raw(bytes: Vec<u8>) -> *mut Self {
            Box::into_raw(Box::new(Self {
                data: bytes.into_boxed_slice(),
            }))
        }
    }

    #[no_mangle]
    pub extern "C" fn wasm_abi_version() -> u32 {
        ABI_VERSION
    }

    #[no_mangle]
    pub extern "C" fn wasm_alloc(len: usize) -> *mut u8 {
        if len == 0 {
            return BUFFER_ALIGN as *mut u8;
        }
        let Ok(layout) = Layout::from_size_align(len, BUFFER_ALIGN) else {
            return std::ptr::null_mut();
        };
        // SAFETY: `len > 0` and alignment is a valid power of two.
        unsafe { alloc(layout) }
    }

    #[no_mangle]
    pub unsafe extern "C" fn wasm_dealloc(ptr: *mut u8, len: usize) {
        if len == 0 || ptr.is_null() {
            return;
        }
        if let Ok(layout) = Layout::from_size_align(len, BUFFER_ALIGN) {
            unsafe { dealloc(ptr, layout) };
        }
    }

    #[no_mangle]
    pub unsafe extern "C" fn wasm_validate(req_ptr: *const u8, req_len: usize) -> *mut WasmBuffer {
        if req_len > 0 && req_ptr.is_null() {
            return WasmBuffer::into_raw(encode_error(
                AbiErrorCode::MalformedRequest,
                "request pointer is null",
            ));
        }
        let slice = if req_len == 0 {
            &[]
        } else {
            unsafe { std::slice::from_raw_parts(req_ptr, req_len) }
        };
        WasmBuffer::into_raw(handle_validate(slice))
    }

    #[no_mangle]
    pub unsafe extern "C" fn wasm_scan(req_ptr: *const u8, req_len: usize) -> *mut WasmBuffer {
        if req_len > 0 && req_ptr.is_null() {
            return WasmBuffer::into_raw(encode_error(
                AbiErrorCode::MalformedRequest,
                "request pointer is null",
            ));
        }
        let slice = if req_len == 0 {
            &[]
        } else {
            unsafe { std::slice::from_raw_parts(req_ptr, req_len) }
        };
        WasmBuffer::into_raw(handle_scan(slice))
    }

    #[no_mangle]
    pub unsafe extern "C" fn wasm_areas(req_ptr: *const u8, req_len: usize) -> *mut WasmBuffer {
        let raw = if req_ptr.is_null() || req_len == 0 {
            &[]
        } else {
            unsafe { std::slice::from_raw_parts(req_ptr, req_len) }
        };
        let json = super::decode_and_validate(raw).ok().and_then(|p| {
            if p.mode != super::JobMode::General || p.count != 1 {
                return None;
            }
            crate::recipe::inspect_areas(p.start_seed, p.version, p.recipe.target()?, &p.rows)
        });
        WasmBuffer::into_raw(json.unwrap_or_else(|| "null".into()).into_bytes())
    }

    #[no_mangle]
    pub unsafe extern "C" fn wasm_inspect(req_ptr: *const u8, req_len: usize) -> *mut WasmBuffer {
        let raw = if req_ptr.is_null() || req_len == 0 {
            &[]
        } else {
            unsafe { std::slice::from_raw_parts(req_ptr, req_len) }
        };
        let json = super::handle_inspect(raw);
        WasmBuffer::into_raw(json.unwrap_or_else(|| "null".into()).into_bytes())
    }

    #[no_mangle]
    pub unsafe extern "C" fn wasm_biomes(req_ptr: *const u8, req_len: usize) -> *mut WasmBuffer {
        if req_len > 0 && req_ptr.is_null() {
            return WasmBuffer::into_raw(encode_biome_error(
                AbiErrorCode::MalformedRequest,
                "request pointer is null",
            ));
        }
        let slice = if req_len == 0 {
            &[]
        } else {
            unsafe { std::slice::from_raw_parts(req_ptr, req_len) }
        };
        WasmBuffer::into_raw(handle_biomes(slice))
    }

    #[no_mangle]
    pub unsafe extern "C" fn wasm_structures(
        req_ptr: *const u8,
        req_len: usize,
    ) -> *mut WasmBuffer {
        if req_len > 0 && req_ptr.is_null() {
            return WasmBuffer::into_raw(encode_structure_error(
                AbiErrorCode::MalformedRequest,
                "request pointer is null",
            ));
        }
        let slice = if req_len == 0 {
            &[]
        } else {
            unsafe { std::slice::from_raw_parts(req_ptr, req_len) }
        };
        WasmBuffer::into_raw(handle_structures(slice))
    }

    #[no_mangle]
    pub unsafe extern "C" fn wasm_buffer_ptr(buf: *const WasmBuffer) -> *const u8 {
        if buf.is_null() {
            return std::ptr::null();
        }
        unsafe { &*buf }.data.as_ptr()
    }

    #[no_mangle]
    pub unsafe extern "C" fn wasm_buffer_len(buf: *const WasmBuffer) -> usize {
        if buf.is_null() {
            return 0;
        }
        unsafe { &*buf }.data.len()
    }

    #[no_mangle]
    pub unsafe extern "C" fn wasm_buffer_free(buf: *mut WasmBuffer) {
        if buf.is_null() {
            return;
        }
        drop(unsafe { Box::from_raw(buf) });
    }
}
