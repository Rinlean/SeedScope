//! Biome checks, via direct FFI into cubiomes (Cubitect/cubiomes),
//! compiled from vendored source and linked straight into this binary by
//! build.rs. See oracle/cubiomes/shim.c for the tiny C surface this binds
//! against — Rust never touches cubiomes' `Generator` struct layout
//! directly, only the opaque handle the shim returns.
//!
//! There IS a real safe Rust binding published as `cubiomes` on
//! crates.io (github.com/villevilli/cubiomes-rs, via bindgen), and it's
//! the more idiomatic long-term choice if this project wants to drop the
//! hand-written shim. It wasn't used here because: (a) it needs `bindgen`
//! + a working `libclang` on every dev machine at build time, which is
//! one more cross-platform variable on top of the C-compiler requirement
//! this project already has, and (b) its exact API surface hasn't been
//! verified end-to-end the way this shim has (see tests/known-seeds).
//! Swapping to it later would only touch this module.

use crate::{
    placement::chunk_to_block_center,
    structures::{OverworldStructure, StructureConfig},
};
use std::ffi::c_void;
use std::ops::RangeInclusive;
use std::os::raw::{c_int, c_longlong};
use std::{ffi::CString, fmt, os::raw::c_char, str::FromStr};

pub(crate) mod areas;
mod grid;
pub use grid::{BiomeGrid, Rule, Selection, Shape};

const SAMPLE_Y: c_int = 64;

#[derive(Default, Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(
    feature = "native",
    derive(serde::Deserialize),
    serde(rename_all = "lowercase")
)]
#[repr(i8)]
pub enum Dimension {
    #[default]
    Overworld = 0,
    Nether = -1,
}
impl Dimension {
    pub fn name(self) -> &'static str {
        match self {
            Self::Overworld => "overworld",
            Self::Nether => "nether",
        }
    }
    pub fn valid_y(self, y: i32) -> bool {
        match self {
            Self::Overworld => (-64..=319).contains(&y),
            Self::Nether => (0..=127).contains(&y),
        }
    }
    pub fn target(self, t: (f64, f64)) -> (f64, f64) {
        match self {
            Self::Overworld => t,
            Self::Nether => (t.0 / 8., t.1 / 8.),
        }
    }
    pub fn mask(self) -> u32 {
        match self {
            Self::Overworld => StructureMapRequest::OVERWORLD_MASK,
            Self::Nether => {
                StructureMapRequest::ALL_STRUCTURES_MASK ^ StructureMapRequest::OVERWORLD_MASK
            }
        }
    }
}
#[derive(Debug, PartialEq)]
pub(crate) struct SurfaceStats {
    pub min_y: f32,
    pub max_y: f32,
    pub median_y: f32,
    pub spread: f32,
    pub sample_count: usize,
}

extern "C" {
    fn oracle_approx_surface_heights(
        handle: *const c_void,
        out: *mut f32,
        qx: i32,
        qz: i32,
        width: i32,
        height: i32,
    ) -> c_int;
    fn oracle_apply_seed_dim(handle: *mut c_void, dim: c_int, seed: i64);
    fn oracle_valid_nether_biome_id(id: c_int, patch: c_int) -> c_int;
    fn oracle_java_nether_biome(name: *const c_char, patch: c_int) -> c_int;
    fn oracle_structure_pos(
        patch: c_int,
        kind: c_int,
        seed: i64,
        rx: i32,
        rz: i32,
        x: *mut i32,
        z: *mut i32,
    ) -> c_int;

    fn oracle_new_java(patch: c_int) -> *mut c_void;
    fn oracle_apply_seed(handle: *mut c_void, seed: c_longlong);
    fn oracle_estimate_spawn(handle: *const c_void, x: *mut c_int, z: *mut c_int);
    fn oracle_is_swamp_hut_viable(handle: *mut c_void, x: c_int, z: c_int) -> c_int;
    fn oracle_is_structure_viable(
        handle: *mut c_void,
        structure_kind: c_int,
        x: c_int,
        z: c_int,
    ) -> c_int;
    fn oracle_biome_at(handle: *const c_void, x: c_int, y: c_int, z: c_int) -> c_int;
    fn oracle_biome_square_size(handle: *const c_void, width: c_int) -> usize;
    fn oracle_biome_square(
        handle: *const c_void,
        cache: *mut c_int,
        x: c_int,
        y: c_int,
        z: c_int,
        width: c_int,
    ) -> c_int;
    fn oracle_biome_grid_size(
        handle: *const c_void,
        scale: c_int,
        width: c_int,
        height: c_int,
    ) -> usize;
    fn oracle_biome_grid(
        handle: *const c_void,
        cache: *mut c_int,
        scale: c_int,
        x: c_int,
        y: c_int,
        z: c_int,
        width: c_int,
        height: c_int,
    ) -> c_int;
    fn oracle_java_overworld_biome(name: *const c_char, patch: c_int) -> c_int;
    fn oracle_valid_biome_id(id: c_int, patch: c_int) -> c_int;
    fn oracle_free(handle: *mut c_void);
}

/// Verified Java profiles. The default preserves existing searches.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum JavaVersion {
    V1_21_1,
    #[default]
    V1_21_4,
    V1_21_5,
    V26_2,
    V26_3,
    V26_4,
}

impl JavaVersion {
    fn patch(self) -> c_int {
        match self {
            Self::V1_21_1 => 1,
            Self::V1_21_4 => 4,
            Self::V1_21_5 => 5,
            Self::V26_2 => 262,
            Self::V26_3 => 263,
            Self::V26_4 => 264,
        }
    }
}

impl fmt::Display for JavaVersion {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::V1_21_1 => formatter.write_str("1.21.1"),
            Self::V1_21_4 => formatter.write_str("1.21.4"),
            Self::V1_21_5 => formatter.write_str("1.21.5"),
            Self::V26_2 => formatter.write_str("26.2"),
            Self::V26_3 => formatter.write_str("26.3"),
            Self::V26_4 => formatter.write_str("26.4"),
        }
    }
}

impl FromStr for JavaVersion {
    type Err = &'static str;

    fn from_str(version: &str) -> Result<Self, Self::Err> {
        match version {
            "1.21.1" => Ok(Self::V1_21_1),
            "1.21.4" => Ok(Self::V1_21_4),
            "1.21.5" => Ok(Self::V1_21_5),
            "26.2" => Ok(Self::V26_2),
            "26.3" => Ok(Self::V26_3),
            "26.4" => Ok(Self::V26_4),
            _ => Err("expected Java 1.21.1, 1.21.4, 1.21.5, 26.2, 26.3, or 26.4"),
        }
    }
}

/// A generating Java biome.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CenterBiome(c_int);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ParseCenterBiomeError;

impl fmt::Display for ParseCenterBiomeError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("expected an Overworld biome name for the selected Java version")
    }
}

impl std::error::Error for ParseCenterBiomeError {}

impl FromStr for CenterBiome {
    type Err = ParseCenterBiomeError;

    fn from_str(name: &str) -> Result<Self, Self::Err> {
        Self::parse_for_java_version(name, JavaVersion::default())
    }
}

impl CenterBiome {
    pub fn id(self) -> u8 {
        self.0 as u8
    }

    pub fn from_id(id: u8, version: JavaVersion) -> Option<Self> {
        Self::in_dimension(id, version, Dimension::Overworld)
    }
    pub fn in_dimension(id: u8, version: JavaVersion, dimension: Dimension) -> Option<Self> {
        let id = i32::from(id);
        if dimension == Dimension::Nether {
            return (unsafe { oracle_valid_nether_biome_id(id, version.patch()) } != 0)
                .then_some(Self(id));
        }
        (unsafe { oracle_valid_biome_id(id, version.patch()) } != 0).then_some(Self(id))
    }

    pub fn parse_for_java_version(
        name: &str,
        version: JavaVersion,
    ) -> Result<Self, ParseCenterBiomeError> {
        Self::parse_in(name, version, Dimension::Overworld)
    }
    pub fn parse_in(
        name: &str,
        version: JavaVersion,
        dimension: Dimension,
    ) -> Result<Self, ParseCenterBiomeError> {
        let name = CString::new(name).map_err(|_| ParseCenterBiomeError)?;
        // The C lookup reads the null-terminated name only during this call.
        let id = unsafe {
            match dimension {
                Dimension::Overworld => oracle_java_overworld_biome(name.as_ptr(), version.patch()),
                Dimension::Nether => oracle_java_nether_biome(name.as_ptr(), version.patch()),
            }
        };
        (id >= 0).then_some(Self(id)).ok_or(ParseCenterBiomeError)
    }
}

fn circle_square_origin((x, z): (f64, f64), radius: u16) -> Option<(c_int, c_int)> {
    let radius = f64::from(radius);
    let x = x.floor() - radius;
    let z = z.floor() - radius;
    // Cubiomes subtracts two from the low block coordinate for Voronoi sampling.
    let supported = f64::from(c_int::MIN + 2)..=f64::from(c_int::MAX) - 2.0 * radius;
    (supported.contains(&x) && supported.contains(&z)).then_some((x as c_int, z as c_int))
}

/// Requires a biome at Y=64 within an inclusive horizontal circle around the target block.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct NearbyBiomeFilter {
    biome: CenterBiome,
    radius: u16,
}

impl NearbyBiomeFilter {
    pub fn biome(self) -> CenterBiome {
        self.biome
    }
    pub fn radius(self) -> u16 {
        self.radius
    }

    pub fn new(biome: CenterBiome, radius: u16) -> Option<Self> {
        (1..=128)
            .contains(&radius)
            .then_some(Self { biome, radius })
    }

    pub fn supports_target(self, target: (f64, f64)) -> bool {
        self.square_origin(target).is_some()
    }

    fn square_origin(self, target: (f64, f64)) -> Option<(c_int, c_int)> {
        circle_square_origin(target, self.radius)
    }
}

/// Requires at least `min_biomes` distinct Overworld biomes at Y=64 within an
/// inclusive horizontal circle around the floored resolved target block.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BiomeDiversityFilter {
    min_biomes: u16,
    radius: u16,
}

impl BiomeDiversityFilter {
    pub const MIN_BIOMES: u16 = 2;
    pub const MAX_BIOMES: u16 = 32;
    pub const MAX_RADIUS: u16 = 128;

    pub fn new(min_biomes: u16, radius: u16) -> Option<Self> {
        ((Self::MIN_BIOMES..=Self::MAX_BIOMES).contains(&min_biomes)
            && (1..=Self::MAX_RADIUS).contains(&radius))
        .then_some(Self { min_biomes, radius })
    }

    pub fn min_biomes(self) -> u16 {
        self.min_biomes
    }

    pub fn radius(self) -> u16 {
        self.radius
    }

    pub fn supports_target(self, target: (f64, f64)) -> bool {
        circle_square_origin(target, self.radius).is_some()
    }
}

pub(crate) fn candidate(
    version: JavaVersion,
    structure: OverworldStructure,
    seed: i64,
    rx: i32,
    rz: i32,
) -> Option<(i32, i32)> {
    let (mut x, mut z) = (0, 0);
    (unsafe {
        oracle_structure_pos(
            version.patch(),
            structure as i32,
            seed,
            rx,
            rz,
            &mut x,
            &mut z,
        )
    } != 0)
        .then_some((x / 16, z / 16))
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FortressSurround {
    pub radius: u16,
    pub minimum_percent: u8,
    pub biomes: Vec<u8>,
}

impl FortressSurround {
    pub const MAX_RADIUS: u16 = 128;
    pub const MAX_PERCENT: u8 = 100;
    pub const SAMPLE_Y: i32 = 64;
    pub const MAX_WORK_BUDGET: u64 = 4_166_073;

    pub fn new(
        radius: u16,
        minimum_percent: u8,
        biomes: impl IntoIterator<Item = u8>,
    ) -> Option<Self> {
        if !(1..=Self::MAX_RADIUS).contains(&radius)
            || !(1..=Self::MAX_PERCENT).contains(&minimum_percent)
        {
            return None;
        }
        let mut biomes: Vec<u8> = biomes.into_iter().collect();
        biomes.sort_unstable();
        biomes.dedup();
        if biomes.is_empty() {
            return None;
        }
        Some(Self {
            radius,
            minimum_percent,
            biomes,
        })
    }

    /// Exact number of integer `(dx, dz)` positions with `dx^2 + dz^2 <= radius^2`.
    pub fn disk_positions(radius: u16) -> u32 {
        let r = i64::from(radius);
        let r_sq = r * r;
        let mut count = 0u32;
        for dz in -r..=r {
            let rem = r_sq - dz * dz;
            let mut dx = (rem as f64).sqrt() as i64;
            while (dx + 1) * (dx + 1) <= rem {
                dx += 1;
            }
            while dx * dx > rem {
                dx -= 1;
            }
            count += (2 * dx + 1) as u32;
        }
        count
    }

    /// Worst-case fortress regions per axis for an outer search radius.
    /// Fortress spacing is 27 chunks (432 blocks) with 23 chunk offsets (352-block span).
    pub fn max_candidates_per_axis(outer_radius: u16) -> u64 {
        (2 * u64::from(outer_radius) + 352) / 432 + 1
    }

    /// Worst-case biome sample positions per seed for one enabled surround row.
    pub fn row_work_cost(outer_radius: u16, inner_radius: u16) -> Option<u64> {
        let n = Self::max_candidates_per_axis(outer_radius);
        let d = u64::from(Self::disk_positions(inner_radius));
        n.checked_mul(n)?.checked_mul(d)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StructureCountFilter {
    pub biomes: Vec<u8>,
    pub surround: Option<FortressSurround>,
    structure: OverworldStructure,
    min_count: u16,
    radius: u16,
}

impl StructureCountFilter {
    pub fn with_biomes(mut self, ids: impl IntoIterator<Item = u8>) -> Self {
        self.biomes = ids.into_iter().collect();
        self.biomes.sort_unstable();
        self.biomes.dedup();
        self
    }
    pub fn with_surround(mut self, surround: FortressSurround) -> Option<Self> {
        if self.structure != OverworldStructure::Fortress {
            return None;
        }
        self.surround = Some(surround);
        Some(self)
    }
    pub const MAX_MIN_COUNT: u16 = 256;
    pub const MAX_RADIUS: u16 = 4096;

    pub fn new(structure: OverworldStructure, min_count: u16, radius: u16) -> Option<Self> {
        ((1..=Self::MAX_MIN_COUNT).contains(&min_count) && (1..=Self::MAX_RADIUS).contains(&radius))
            .then_some(Self {
                structure,
                biomes: Vec::new(),
                surround: None,
                min_count,
                radius,
            })
    }

    pub fn structure(&self) -> OverworldStructure {
        self.structure
    }

    pub fn min_count(&self) -> u16 {
        self.min_count
    }

    pub fn radius(&self) -> u16 {
        self.radius
    }

    fn surround_margin(&self) -> i32 {
        self.surround
            .as_ref()
            .map_or(0, |s| i32::from(s.radius) + 2)
    }

    pub fn supports_target(&self, (x, z): (f64, f64)) -> bool {
        let radius = f64::from(self.radius);
        let extra = self.surround_margin();
        Self::region_bounds_with_margin(self.structure, x, radius, extra).is_some()
            && Self::region_bounds_with_margin(self.structure, z, radius, extra).is_some()
    }

    fn safe_block_margin(structure: OverworldStructure) -> i32 {
        match structure {
            // Pillager Outpost exclusion scans villages within +/-10 chunks (up to 44 chunks away).
            OverworldStructure::PillagerOutpost => 1024,
            _ => 64,
        }
    }

    fn region_bounds(
        structure: OverworldStructure,
        center: f64,
        radius: f64,
    ) -> Option<RangeInclusive<i32>> {
        Self::region_bounds_with_margin(structure, center, radius, 0)
    }

    fn region_bounds_with_margin(
        structure: OverworldStructure,
        center: f64,
        radius: f64,
        extra_margin: i32,
    ) -> Option<RangeInclusive<i32>> {
        if !center.is_finite() || !radius.is_finite() || radius < 0.0 {
            return None;
        }
        Self::region_bounds_range_with_margin(
            structure,
            center - radius,
            center + radius,
            extra_margin,
        )
    }

    fn region_bounds_range(
        structure: OverworldStructure,
        min_block: f64,
        max_block: f64,
    ) -> Option<RangeInclusive<i32>> {
        Self::region_bounds_range_with_margin(structure, min_block, max_block, 0)
    }

    fn region_bounds_range_with_margin(
        structure: OverworldStructure,
        min_block: f64,
        max_block: f64,
        extra_margin: i32,
    ) -> Option<RangeInclusive<i32>> {
        if !min_block.is_finite() || !max_block.is_finite() || min_block > max_block {
            return None;
        }
        let config: &StructureConfig = structure.config();
        let margin = Self::safe_block_margin(structure).checked_add(extra_margin)?;
        let min_allowed = i32::MIN.checked_add(margin)?;
        let max_allowed = i32::MAX.checked_sub(margin)?;
        let block_domain = f64::from(min_allowed)..=f64::from(max_allowed);
        if !block_domain.contains(&min_block) || !block_domain.contains(&max_block) {
            return None;
        }
        let region_width = f64::from(config.spacing) * 16.0;
        let min_offset = 8.0;
        let max_offset = f64::from(config.chunk_range - 1) * 16.0 + 8.0;
        let min_region = ((min_block - max_offset) / region_width).ceil() as i32;
        let max_region = ((max_block - min_offset) / region_width).floor() as i32;
        // Guard chunk_x * 16, chunk_x * 16 + 8, outpost exclusion, and surround sampling against i32 overflow.
        if min_region <= max_region {
            let width_i64 = i64::from(config.spacing) * 16;
            let max_chunk_center = i64::from(config.chunk_range - 1) * 16 + 8;
            let low = i64::from(min_region).checked_mul(width_i64)?;
            let high = i64::from(max_region)
                .checked_mul(width_i64)?
                .checked_add(max_chunk_center)?;
            if low < i64::from(min_allowed) || high > i64::from(max_allowed) {
                return None;
            }
        }
        Some(min_region..=max_region)
    }

    /// Cheap lower-48-bit geometry gate: rejects seeds whose in-circle candidate
    /// count is already below `min_count` without running Cubiomes biome checks.
    pub(crate) fn has_enough_candidates(
        &self,
        seed: i64,
        target: (f64, f64),
        version: JavaVersion,
    ) -> bool {
        let radius = f64::from(self.radius);
        let radius_sq = radius * radius;
        let extra = self.surround_margin();
        let (Some(rx_range), Some(rz_range)) = (
            Self::region_bounds_with_margin(self.structure, target.0, radius, extra),
            Self::region_bounds_with_margin(self.structure, target.1, radius, extra),
        ) else {
            return false;
        };

        let min_needed = usize::from(self.min_count);
        let mut found = 0usize;
        for rx in rx_range {
            for rz in rz_range.clone() {
                let Some((cx, cz)) = candidate(version, self.structure, seed, rx, rz) else {
                    continue;
                };
                let (bx, bz) = chunk_to_block_center(cx, cz);
                let dx = bx - target.0;
                let dz = bz - target.1;
                if dx * dx + dz * dz <= radius_sq {
                    found += 1;
                    if found >= min_needed {
                        return true;
                    }
                }
            }
        }
        false
    }

    fn collect_candidates(
        &self,
        version: JavaVersion,
        seed: i64,
        target: (f64, f64),
        out: &mut Vec<(i32, i32)>,
    ) {
        out.clear();
        let radius = f64::from(self.radius);
        let radius_sq = radius * radius;
        let extra = self.surround_margin();
        let rx_range = Self::region_bounds_with_margin(self.structure, target.0, radius, extra)
            .expect("validated structure X area");
        let rz_range = Self::region_bounds_with_margin(self.structure, target.1, radius, extra)
            .expect("validated structure Z area");

        for rx in rx_range {
            for rz in rz_range.clone() {
                let Some((cx, cz)) = candidate(version, self.structure, seed, rx, rz) else {
                    continue;
                };
                let (bx, bz) = chunk_to_block_center(cx, cz);
                let dx = bx - target.0;
                let dz = bz - target.1;
                if dx * dx + dz * dz <= radius_sq {
                    out.push((cx * 16, cz * 16));
                }
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Coverage {
    pub hits: u32,
    pub total: u32,
}

impl Coverage {
    pub fn passes(self, minimum_percent: u8) -> bool {
        u64::from(self.hits) * 100 >= u64::from(minimum_percent) * u64::from(self.total)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct StructureDistance {
    pub x: i32,
    pub z: i32,
    pub distance: f64,
    pub coverage: Option<Coverage>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct StructureCountInspection {
    pub qualifying_count: usize,
    pub nearest_qualifying: Option<StructureDistance>,
    pub nearest_coverage_miss: Option<StructureDistance>,
    pub nearest_excluded: Option<StructureDistance>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct StructureClusterInspection {
    pub passed: bool,
    pub confirmed_in_search: usize,
    pub measured_radius: Option<f64>,
}

/// Requires at least `min_count` confirmed starts of a verified
/// structure whose chunk centers lie inside the inclusive `search_radius`
/// horizontal circle around the evaluated target AND all lie inside some closed
/// horizontal circle of radius `cluster_radius`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StructureClusterFilter {
    pub biomes: Vec<u8>,
    structure: OverworldStructure,
    min_count: u16,
    cluster_radius: u16,
    search_radius: u16,
}

impl StructureClusterFilter {
    pub fn with_biomes(mut self, ids: impl IntoIterator<Item = u8>) -> Self {
        self.biomes = ids.into_iter().collect();
        self.biomes.sort_unstable();
        self.biomes.dedup();
        self
    }
    pub const MIN_COUNT: u16 = 2;
    pub const MAX_COUNT: u16 = 32;
    pub const MAX_RADIUS: u16 = StructureCountFilter::MAX_RADIUS;

    pub fn new(
        structure: OverworldStructure,
        min_count: u16,
        cluster_radius: u16,
        search_radius: u16,
    ) -> Option<Self> {
        ((Self::MIN_COUNT..=Self::MAX_COUNT).contains(&min_count)
            && (1..=Self::MAX_RADIUS).contains(&cluster_radius)
            && (1..=Self::MAX_RADIUS).contains(&search_radius))
        .then_some(Self {
            structure,
            biomes: Vec::new(),
            min_count,
            cluster_radius,
            search_radius,
        })
    }

    pub fn structure(&self) -> OverworldStructure {
        self.structure
    }

    pub fn min_count(&self) -> u16 {
        self.min_count
    }

    pub fn cluster_radius(&self) -> u16 {
        self.cluster_radius
    }

    pub fn search_radius(&self) -> u16 {
        self.search_radius
    }

    pub fn supports_target(&self, (x, z): (f64, f64)) -> bool {
        let radius = f64::from(self.search_radius);
        StructureCountFilter::region_bounds(self.structure, x, radius).is_some()
            && StructureCountFilter::region_bounds(self.structure, z, radius).is_some()
    }

    fn collect_candidate_centers(
        &self,
        version: JavaVersion,
        seed: i64,
        target: (f64, f64),
        out: &mut Vec<(i32, i32)>,
    ) {
        out.clear();
        let radius = f64::from(self.search_radius);
        let radius_sq = radius * radius;
        let rx_range = StructureCountFilter::region_bounds(self.structure, target.0, radius)
            .expect("validated structure cluster X area");
        let rz_range = StructureCountFilter::region_bounds(self.structure, target.1, radius)
            .expect("validated structure cluster Z area");

        for rx in rx_range {
            for rz in rz_range.clone() {
                let Some((cx, cz)) = candidate(version, self.structure, seed, rx, rz) else {
                    continue;
                };
                let (bx, bz) = chunk_to_block_center(cx, cz);
                let dx = bx - target.0;
                let dz = bz - target.1;
                if dx * dx + dz * dz <= radius_sq {
                    out.push((cx * 16 + 8, cz * 16 + 8));
                }
            }
        }
    }

    /// Cheap lower-48-bit geometry gate: rejects seeds that cannot form a
    /// geometric cluster of `min_count` candidates within `cluster_radius`.
    pub(crate) fn has_candidate_cluster(
        &self,
        seed: i64,
        target: (f64, f64),
        version: JavaVersion,
    ) -> bool {
        if !self.supports_target(target) {
            return false;
        }
        let mut candidates = Vec::new();
        self.collect_candidate_centers(version, seed, target, &mut candidates);
        has_cluster_of_points(
            &candidates,
            usize::from(self.min_count),
            self.cluster_radius,
        )
    }
}

/// Returns true iff `points` contains at least `min_count` points enclosed by
/// some closed horizontal circle of radius `cluster_radius`.
pub fn has_cluster_of_points(points: &[(i32, i32)], min_count: usize, cluster_radius: u16) -> bool {
    has_cluster_of_points_f64(points, min_count, f64::from(cluster_radius))
}

fn has_cluster_of_points_f64(points: &[(i32, i32)], min_count: usize, r: f64) -> bool {
    if min_count < 2 || points.len() < min_count || !r.is_finite() || r < 0.0 {
        return false;
    }
    let max_diam = 2.0 * r;
    let max_diam_sq = max_diam * max_diam * (1.0 + 1e-12);

    if min_count == 2 {
        for i in 0..points.len() {
            let (xi, zi) = points[i];
            for &(xj, zj) in &points[(i + 1)..] {
                let dx = f64::from(xj - xi);
                let dz = f64::from(zj - zi);
                if dx * dx + dz * dz <= max_diam_sq {
                    return true;
                }
            }
        }
        return false;
    }

    let r_sq = r * r;
    // Allow tiny IEEE-754 sqrt rounding on exact cocircular points (~1e-9 blocks at r=4096).
    let r_sq_tol = r_sq * (1.0 + 1e-12);

    // Every enclosing circle of radius r covering >= 2 distinct points can be slid
    // and pivoted so two points lie on its boundary; check all such boundary circles
    // in local coordinates relative to points[i] for translation invariance.
    for i in 0..points.len() {
        let (xi, zi) = points[i];
        let mut coincident = 1usize;
        for j in (i + 1)..points.len() {
            let (xj, zj) = points[j];
            let dx_i = i64::from(xj) - i64::from(xi);
            let dz_i = i64::from(zj) - i64::from(zi);
            let d2_i = dx_i * dx_i + dz_i * dz_i;
            if d2_i == 0 {
                coincident += 1;
                if coincident >= min_count {
                    return true;
                }
                continue;
            }
            let dx = dx_i as f64;
            let dz = dz_i as f64;
            let d2 = d2_i as f64;
            if d2 > max_diam_sq {
                continue;
            }
            let mx = 0.5 * dx;
            let mz = 0.5 * dz;
            let h2 = (r_sq - 0.25 * d2).max(0.0);
            let scale = (h2 / d2).sqrt();

            let centers = if h2 > 0.0 {
                [
                    Some((mx - dz * scale, mz + dx * scale)),
                    Some((mx + dz * scale, mz - dx * scale)),
                ]
            } else {
                [Some((mx, mz)), None]
            };

            for (cx, cz) in centers.into_iter().flatten() {
                let mut count = 2usize;
                for (k, &(xk, zk)) in points.iter().enumerate() {
                    if k == i || k == j {
                        continue;
                    }
                    let px_i = i64::from(xk) - i64::from(xi);
                    let pz_i = i64::from(zk) - i64::from(zi);
                    if ((px_i * px_i + pz_i * pz_i) as f64) > max_diam_sq {
                        continue;
                    }
                    let ddx = (px_i as f64) - cx;
                    let ddz = (pz_i as f64) - cz;
                    if ddx * ddx + ddz * ddz <= r_sq_tol {
                        count += 1;
                        if count >= min_count {
                            return true;
                        }
                    }
                }
            }
        }
    }
    false
}

/// Returns the smallest horizontal enclosing circle radius covering at least `min_count`
/// points from `points`, or `None` if fewer than `min_count` points exist.
fn min_enclosing_cluster_radius(points: &[(i32, i32)], min_count: usize) -> Option<f64> {
    if min_count < 2 || points.len() < min_count {
        return None;
    }
    if min_count == 2 {
        let mut best_sq = f64::INFINITY;
        for i in 0..points.len() {
            let (xi, zi) = points[i];
            for &(xj, zj) in &points[(i + 1)..] {
                let dx = f64::from(xj - xi);
                let dz = f64::from(zj - zi);
                best_sq = best_sq.min(dx * dx + dz * dz);
            }
        }
        return Some(0.5 * best_sq.sqrt());
    }

    let mut max_d2 = 0.0_f64;
    for i in 0..points.len() {
        let (xi, zi) = points[i];
        for &(xj, zj) in &points[(i + 1)..] {
            let dx = f64::from(xj - xi);
            let dz = f64::from(zj - zi);
            max_d2 = max_d2.max(dx * dx + dz * dz);
        }
    }
    let mut lo = 0.0_f64;
    let mut hi = max_d2.sqrt();
    if hi == 0.0 {
        return Some(0.0);
    }
    for _ in 0..32 {
        let mid = 0.5 * (lo + hi);
        if has_cluster_of_points_f64(points, min_count, mid) {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    Some(hi)
}

/// Requires at least `min_count` biome-confirmed Overworld villages whose chunk
/// centers lie inside the inclusive horizontal circle around the evaluated target.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VillageCountFilter(StructureCountFilter);

impl VillageCountFilter {
    pub const MAX_MIN_COUNT: u16 = StructureCountFilter::MAX_MIN_COUNT;
    pub const MAX_RADIUS: u16 = StructureCountFilter::MAX_RADIUS;

    pub fn new(min_count: u16, radius: u16) -> Option<Self> {
        StructureCountFilter::new(OverworldStructure::Village, min_count, radius).map(Self)
    }

    pub fn min_count(&self) -> u16 {
        self.0.min_count()
    }

    pub fn radius(&self) -> u16 {
        self.0.radius()
    }

    pub fn as_structure_filter(&self) -> StructureCountFilter {
        self.0.clone()
    }

    pub fn supports_target(&self, target: (f64, f64)) -> bool {
        self.0.supports_target(target)
    }

    #[cfg(test)]
    pub(crate) fn has_enough_candidates(&self, seed: i64, target: (f64, f64)) -> bool {
        self.0
            .has_enough_candidates(seed, target, JavaVersion::default())
    }
}

/// Validated biome-grid request for map rendering.
/// Coordinates `origin_x` and `origin_z` are in grid units of `scale` blocks.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BiomeMapRequest {
    dimension: Dimension,
    y: i16,
    scale: u16,
    origin_x: i32,
    origin_z: i32,
    width: u16,
    height: u16,
}

impl BiomeMapRequest {
    pub fn at(mut self, dimension: Dimension, y: i16) -> Option<Self> {
        self.dimension = dimension;
        self.y = y;
        dimension.valid_y(y.into()).then_some(self)
    }

    pub const MAX_DIMENSION: u16 = 256;

    pub fn new(scale: u16, origin_x: i32, origin_z: i32, width: u16, height: u16) -> Option<Self> {
        if !matches!(scale, 1 | 4 | 16 | 64) {
            return None;
        }
        if !(1..=Self::MAX_DIMENSION).contains(&width)
            || !(1..=Self::MAX_DIMENSION).contains(&height)
        {
            return None;
        }
        if !Self::axis_in_bounds(scale, origin_x, width)
            || !Self::axis_in_bounds(scale, origin_z, height)
        {
            return None;
        }
        Some(Self {
            dimension: Dimension::Overworld,
            y: 64,
            scale,
            origin_x,
            origin_z,
            width,
            height,
        })
    }

    fn axis_in_bounds(scale: u16, origin: i32, size: u16) -> bool {
        let origin = i64::from(origin);
        let size = i64::from(size);
        if scale == 1 {
            // Cubiomes subtracts 2 from low coordinates for 1:1 Voronoi sampling.
            return origin >= i64::from(i32::MIN + 2) && origin + size <= i64::from(i32::MAX);
        }
        let scale = i64::from(scale);
        let min_block = origin.saturating_mul(scale);
        let max_block = (origin + size).saturating_mul(scale);
        let safe_min = i64::from(i32::MIN + 64);
        let safe_max = i64::from(i32::MAX - 64);
        min_block >= safe_min && max_block <= safe_max
    }

    pub fn scale(self) -> u16 {
        self.scale
    }

    pub fn origin_x(self) -> i32 {
        self.origin_x
    }

    pub fn origin_z(self) -> i32 {
        self.origin_z
    }

    pub fn width(self) -> u16 {
        self.width
    }

    pub fn height(self) -> u16 {
        self.height
    }
}

/// Confirmed structure chunk center `(chunk_x * 16 + 8, chunk_z * 16 + 8)`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StructurePin {
    pub structure: OverworldStructure,
    pub x: i32,
    pub z: i32,
}

/// Validated structure-pin query over an inclusive block bounding box.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StructureMapRequest {
    dimension: Dimension,
    structure_mask: u32,
    min_x: i32,
    max_x: i32,
    min_z: i32,
    max_z: i32,
}

impl StructureMapRequest {
    pub const ALL_STRUCTURES_MASK: u32 = 0x3ff;
    pub const OVERWORLD_MASK: u32 = 0x7f;
    pub const MAX_SPAN: i64 = 16_384;

    pub const fn mask_for(structure: OverworldStructure) -> u32 {
        1_u32 << (structure.abi_code() as u8)
    }

    pub fn new(
        structure_mask: u32,
        min_x: i32,
        max_x: i32,
        min_z: i32,
        max_z: i32,
    ) -> Option<Self> {
        Self::in_dimension(
            Dimension::Overworld,
            structure_mask,
            min_x,
            max_x,
            min_z,
            max_z,
        )
    }
    pub fn in_dimension(
        dimension: Dimension,
        structure_mask: u32,
        min_x: i32,
        max_x: i32,
        min_z: i32,
        max_z: i32,
    ) -> Option<Self> {
        if structure_mask == 0 || (structure_mask & !dimension.mask()) != 0 {
            return None;
        }
        if min_x > max_x || min_z > max_z {
            return None;
        }
        if i64::from(max_x) - i64::from(min_x) > Self::MAX_SPAN
            || i64::from(max_z) - i64::from(min_z) > Self::MAX_SPAN
        {
            return None;
        }
        for structure in OverworldStructure::ALL {
            if (structure_mask & Self::mask_for(structure)) == 0 {
                continue;
            }
            StructureCountFilter::region_bounds_range(
                structure,
                f64::from(min_x),
                f64::from(max_x),
            )?;
            StructureCountFilter::region_bounds_range(
                structure,
                f64::from(min_z),
                f64::from(max_z),
            )?;
        }
        Some(Self {
            dimension,
            structure_mask,
            min_x,
            max_x,
            min_z,
            max_z,
        })
    }

    pub fn structure_mask(self) -> u32 {
        self.structure_mask
    }

    pub fn min_x(self) -> i32 {
        self.min_x
    }

    pub fn max_x(self) -> i32 {
        self.max_x
    }

    pub fn min_z(self) -> i32 {
        self.min_z
    }

    pub fn max_z(self) -> i32 {
        self.max_z
    }
}

pub struct BiomeOracle {
    version: JavaVersion,
    handle: *mut c_void,
    nearby_cache: Vec<c_int>,
    height_cache: Vec<f32>,
    area_cells: Vec<u8>,
    area_traversal: areas::Traversal,
    #[cfg(test)]
    pub(crate) area_samples: usize,
    structure_candidates: Vec<(i32, i32)>,
    cluster_candidates: Vec<(i32, i32)>,
    surround_radius: u16,
    surround_spans: Vec<i32>,
    surround_total: u32,
}

impl BiomeOracle {
    pub fn new() -> Self {
        Self::java_1_21_4()
    }

    pub fn java_1_21_4() -> Self {
        Self::for_java_version(JavaVersion::V1_21_4)
    }

    pub fn for_java_version(version: JavaVersion) -> Self {
        let handle = unsafe { oracle_new_java(version.patch()) };
        assert!(!handle.is_null(), "failed to allocate cubiomes generator");
        Self {
            handle,
            version,
            nearby_cache: Vec::new(),
            height_cache: Vec::new(),
            area_cells: Vec::new(),
            area_traversal: areas::Traversal::default(),
            #[cfg(test)]
            area_samples: 0,
            structure_candidates: Vec::new(),
            cluster_candidates: Vec::new(),
            surround_radius: 0,
            surround_spans: Vec::new(),
            surround_total: 0,
        }
    }

    /// Returns true if the candidate chunk produces a verified structure start.
    pub fn is_structure_viable(
        &mut self,
        structure: OverworldStructure,
        seed: i64,
        chunk_x: i32,
        chunk_z: i32,
    ) -> bool {
        let (Some(block_x), Some(block_z)) = (chunk_x.checked_mul(16), chunk_z.checked_mul(16))
        else {
            return false;
        };
        let margin = StructureCountFilter::safe_block_margin(structure);
        let safe = (i32::MIN + margin)..=(i32::MAX - margin);
        if !safe.contains(&block_x) || !safe.contains(&block_z) {
            return false;
        }
        self.apply_dimension(seed, structure.dimension());
        unsafe {
            oracle_is_structure_viable(self.handle, structure.abi_code() as c_int, block_x, block_z)
                != 0
        }
    }

    /// Returns true if the candidate village start chunk has a viable Overworld village biome.
    pub fn is_village_viable(&mut self, seed: i64, chunk_x: i32, chunk_z: i32) -> bool {
        self.is_structure_viable(OverworldStructure::Village, seed, chunk_x, chunk_z)
    }

    /// Returns true if every coordinate is a viable swamp-hut biome for
    /// this seed, using Cubiomes' isViableStructurePos sampling.
    pub fn check_all_swamp(&mut self, seed: i64, coords: &[(f64, f64)]) -> bool {
        self.apply_seed(seed);
        self.all_swamp(coords)
    }

    pub(crate) fn apply_dimension(&mut self, seed: i64, dimension: Dimension) {
        unsafe { oracle_apply_seed_dim(self.handle, dimension as i32, seed) }
    }
    // Requires the Overworld seed to be active.
    pub(crate) fn approx_surface_height(&mut self, target: (f64, f64)) -> f32 {
        let mut y = 0.;
        let status = unsafe {
            oracle_approx_surface_heights(
                self.handle,
                &mut y,
                (target.0.floor() as i32).div_euclid(4),
                (target.1.floor() as i32).div_euclid(4),
                1,
                1,
            )
        };
        assert_eq!(status, 0);
        y
    }

    pub(crate) fn sample_surface_stats(&mut self, target: (f64, f64), radius: u16) -> SurfaceStats {
        let (x, z) = (target.0.floor() as i32, target.1.floor() as i32);
        let r = i32::from(radius);
        let bounds = |v: i32| {
            let start = (v - r).div_euclid(4);
            (start, (v + r).div_euclid(4) - start + 1)
        };
        let (qx, w) = bounds(x);
        let (qz, h) = bounds(z);
        let values = &mut self.height_cache;
        values.resize((w * h) as usize, 0.);
        let status = unsafe {
            oracle_approx_surface_heights(self.handle, values.as_mut_ptr(), qx, qz, w, h)
        };
        assert_eq!(status, 0);
        // At radius >= 4 the target cell center is always inside (distance <= sqrt(8)).
        let mut i = 0;
        values.retain(|_| {
            let dx = (qx + i % w) * 4 + 2 - x;
            let dz = (qz + i / w) * 4 + 2 - z;
            i += 1;
            dx * dx + dz * dz <= r * r
        });
        values.sort_unstable_by(f32::total_cmp);
        let n = values.len();
        let (min_y, max_y) = (values[0], values[n - 1]);
        SurfaceStats {
            min_y,
            max_y,
            median_y: (values[(n - 1) / 2] + values[n / 2]) * 0.5,
            spread: max_y - min_y,
            sample_count: n,
        }
    }

    fn allowed(&self, structure: OverworldStructure, biomes: &[u8], x: i32, z: i32) -> bool {
        biomes.is_empty()
            || biomes.contains(
                &(unsafe { oracle_biome_at(self.handle, x, structure.reference_y(), z) } as u8),
            )
    }
    pub(crate) fn apply_seed(&mut self, seed: i64) {
        unsafe { oracle_apply_seed(self.handle, seed) };
    }

    /// Returns Cubiomes' climate-based estimate for the applied seed.
    pub(crate) fn estimate_spawn(&self) -> (i32, i32) {
        let (mut x, mut z) = (0, 0);
        unsafe { oracle_estimate_spawn(self.handle, &mut x, &mut z) };
        (x, z)
    }

    pub(crate) fn all_swamp(&self, coords: &[(f64, f64)]) -> bool {
        coords.iter().all(|&(x, z)| {
            let viable = unsafe { oracle_is_swamp_hut_viable(self.handle, x as i32, z as i32) };
            viable != 0
        })
    }

    pub(crate) fn matches_biome_filter(
        &self,
        (x, z): (f64, f64),
        biome: Option<CenterBiome>,
    ) -> bool {
        let Some(biome) = biome else {
            return true;
        };
        // The seed has been applied and the point lies within the bounded search area.
        let sampled =
            unsafe { oracle_biome_at(self.handle, x.floor() as i32, SAMPLE_Y, z.floor() as i32) };
        sampled == biome.0
    }

    // Other biome rows overwrite nearby_cache. Keep the area square until
    // the current recipe evaluation ends, even across intervening rows.
    pub(crate) fn area_window(
        &mut self,
        target: (f64, f64),
        sampled: &mut bool,
    ) -> Option<(&[u8], &mut areas::Traversal)> {
        if !*sampled {
            let origin = circle_square_origin(target, areas::RADIUS as u16)?;
            self.generate_biome_square(origin, areas::WIDTH as i32, SAMPLE_Y);
            self.area_cells.clear();
            self.area_cells.extend(
                self.nearby_cache[..areas::WIDTH * areas::WIDTH]
                    .iter()
                    .map(|&id| u8::try_from(id).expect("Java biome ID")),
            );
            *sampled = true;
            #[cfg(test)]
            {
                self.area_samples += 1;
            }
        }
        Some((&self.area_cells, &mut self.area_traversal))
    }

    fn generate_biome_square(&mut self, (x, z): (c_int, c_int), width: c_int, y: c_int) {
        let size = unsafe { oracle_biome_square_size(self.handle, width) };
        assert!(
            size >= (width * width) as usize,
            "invalid biome square cache size"
        );
        if self.nearby_cache.len() < size {
            self.nearby_cache.resize(size, 0);
        }
        // The cache includes Cubiomes' scratch area beyond the output square.
        let status = unsafe {
            oracle_biome_square(self.handle, self.nearby_cache.as_mut_ptr(), x, y, z, width)
        };
        assert_eq!(status, 0, "failed to generate nearby biomes");
    }

    #[cfg(test)]
    fn matches_nearby_biome(&mut self, target: (f64, f64), filter: NearbyBiomeFilter) -> bool {
        self.matches_selection(
            target,
            BiomeGrid {
                radius: filter.radius,
                y: SAMPLE_Y,
                step: 1,
                shape: Shape::Circle,
            },
            &Selection {
                biomes: vec![filter.biome],
                rule: Rule::Any,
            },
        )
    }

    #[cfg(test)]
    pub(crate) fn matches_biome_diversity(
        &mut self,
        target: (f64, f64),
        filter: BiomeDiversityFilter,
    ) -> bool {
        self.matches_diversity(
            target,
            BiomeGrid {
                radius: filter.radius,
                y: SAMPLE_Y,
                step: 1,
                shape: Shape::Circle,
            },
            filter.min_biomes,
        )
    }

    fn ensure_surround_spans(&mut self, radius: u16) {
        if self.surround_radius == radius && !self.surround_spans.is_empty() {
            return;
        }
        let r = i64::from(radius);
        let r_sq = r * r;
        self.surround_spans.clear();
        self.surround_spans.reserve((2 * r + 1) as usize);
        let mut total = 0u32;
        for dz in -r..=r {
            let rem = r_sq - dz * dz;
            let mut dx = (rem as f64).sqrt() as i64;
            while (dx + 1) * (dx + 1) <= rem {
                dx += 1;
            }
            while dx * dx > rem {
                dx -= 1;
            }
            self.surround_spans.push(dx as i32);
            total += (2 * dx + 1) as u32;
        }
        self.surround_radius = radius;
        self.surround_total = total;
    }

    /// Evaluates exact Y=64 biome coverage inside the inclusive horizontal disk of
    /// `surround.radius` around `(center_x, center_z)` on the already-seeded Nether generator.
    /// When `EARLY_EXIT` is true, returns as soon as pass or fail is mathematically guaranteed.
    fn evaluate_surround<const EARLY_EXIT: bool>(
        &mut self,
        center_x: i32,
        center_z: i32,
        surround: &FortressSurround,
    ) -> Coverage {
        self.ensure_surround_spans(surround.radius);
        let mut allowed = [false; 256];
        for &id in &surround.biomes {
            allowed[usize::from(id)] = true;
        }
        let r = i32::from(surround.radius);
        let total = self.surround_total;
        let required_hits =
            (u64::from(surround.minimum_percent) * u64::from(total)).div_ceil(100) as u32;
        let max_misses = total - required_hits;

        let mut hits = 0u32;
        let mut misses = 0u32;

        // Partition dz in -r..=r into horizontal strips of up to 16 rows.
        // For EARLY_EXIT, visit strips starting from the center outward so non-qualifying
        // fortresses reject on the very first strip.
        const STRIP_H: i32 = 16;
        let span = 2 * r + 1;
        let strip_count = (span + STRIP_H - 1) / STRIP_H;
        let center_strip = strip_count / 2;

        for step in 0..strip_count {
            let strip_idx = if EARLY_EXIT {
                if step == 0 {
                    center_strip
                } else if step % 2 == 1 {
                    let offset = (step + 1) / 2;
                    if center_strip + offset < strip_count {
                        center_strip + offset
                    } else {
                        center_strip - offset
                    }
                } else {
                    let offset = step / 2;
                    if center_strip >= offset {
                        center_strip - offset
                    } else {
                        center_strip + offset
                    }
                }
            } else {
                step
            };
            let z_start = -r + strip_idx * STRIP_H;
            let z_end = (z_start + STRIP_H - 1).min(r);
            let mut strip_dx_max = 0i32;
            for dz in z_start..=z_end {
                strip_dx_max = strip_dx_max.max(self.surround_spans[(dz + r) as usize]);
            }
            let width = 2 * strip_dx_max + 1;
            let height = z_end - z_start + 1;
            let size = unsafe { oracle_biome_grid_size(self.handle, 1, width, height) };
            let cells = (width * height) as usize;
            assert!(size >= cells, "invalid surround grid cache size");
            if self.nearby_cache.len() < size {
                self.nearby_cache.resize(size, 0);
            }
            let status = unsafe {
                oracle_biome_grid(
                    self.handle,
                    self.nearby_cache.as_mut_ptr(),
                    1,
                    center_x - strip_dx_max,
                    FortressSurround::SAMPLE_Y,
                    center_z + z_start,
                    width,
                    height,
                )
            };
            assert_eq!(status, 0, "failed to generate surround biome strip");

            for dz in z_start..=z_end {
                let dx_max = self.surround_spans[(dz + r) as usize];
                let row_offset = ((dz - z_start) * width + (strip_dx_max - dx_max)) as usize;
                let row_len = (2 * dx_max + 1) as usize;
                for &id in &self.nearby_cache[row_offset..row_offset + row_len] {
                    if u8::try_from(id).is_ok_and(|b| allowed[usize::from(b)]) {
                        hits += 1;
                    } else {
                        misses += 1;
                    }
                }
                if EARLY_EXIT && (hits >= required_hits || misses > max_misses) {
                    return Coverage { hits, total };
                }
            }
        }
        Coverage { hits, total }
    }

    /// Checks whether the already-seeded generator has at least `filter.min_count()`
    /// verified starts of `filter.structure()` within `filter.radius()` blocks of `target`.
    pub(crate) fn matches_structure_count(
        &mut self,
        seed: i64,
        target: (f64, f64),
        filter: &StructureCountFilter,
    ) -> bool {
        filter.collect_candidates(self.version, seed, target, &mut self.structure_candidates);
        let min_needed = usize::from(filter.min_count);
        let total = self.structure_candidates.len();
        if total < min_needed {
            return false;
        }
        let kind = filter.structure.abi_code() as c_int;
        let mut confirmed = 0usize;
        for index in 0..total {
            let (block_x, block_z) = self.structure_candidates[index];
            let viable = unsafe { oracle_is_structure_viable(self.handle, kind, block_x, block_z) };
            let center_x = block_x + 8;
            let center_z = block_z + 8;
            if viable != 0
                && self.allowed(filter.structure, &filter.biomes, center_x, center_z)
                && filter.surround.as_ref().is_none_or(|surround| {
                    self.evaluate_surround::<true>(center_x, center_z, surround)
                        .passes(surround.minimum_percent)
                })
            {
                confirmed += 1;
                if confirmed >= min_needed {
                    return true;
                }
            }
            let remaining = total - index - 1;
            if confirmed + remaining < min_needed {
                return false;
            }
        }
        false
    }

    #[cfg(test)]
    /// Checks whether the already-seeded generator has at least `filter.min_count()`
    /// biome-confirmed Overworld villages within `filter.radius()` blocks of `target`.
    pub(crate) fn matches_village_count(
        &mut self,
        seed: i64,
        target: (f64, f64),
        filter: &VillageCountFilter,
    ) -> bool {
        self.matches_structure_count(seed, target, &filter.as_structure_filter())
    }

    /// Checks whether the already-seeded generator has a confirmed cluster of at least
    /// `filter.min_count()` starts of `filter.structure()` within `filter.search_radius()`
    /// of `target` that all fit inside a horizontal circle of radius `filter.cluster_radius()`.
    pub(crate) fn matches_structure_cluster(
        &mut self,
        seed: i64,
        target: (f64, f64),
        filter: &StructureClusterFilter,
    ) -> bool {
        filter.collect_candidate_centers(
            self.version,
            seed,
            target,
            &mut self.structure_candidates,
        );
        let min_needed = usize::from(filter.min_count);
        if self.structure_candidates.len() < min_needed {
            return false;
        }
        let max_diam = 2_i64 * i64::from(filter.cluster_radius);
        let max_diam_sq = max_diam * max_diam;

        // Only candidates with at least (min_needed - 1) neighbors within 2*cluster_radius
        // can belong to a cluster; skip Cubiomes viability checks on isolated structures.
        self.cluster_candidates.clear();
        for &(xi, zi) in &self.structure_candidates {
            let mut neighbors = 0usize;
            for &(xj, zj) in &self.structure_candidates {
                let dx = i64::from(xj) - i64::from(xi);
                let dz = i64::from(zj) - i64::from(zi);
                if dx * dx + dz * dz <= max_diam_sq {
                    neighbors += 1;
                    if neighbors >= min_needed {
                        self.cluster_candidates.push((xi, zi));
                        break;
                    }
                }
            }
        }
        let total = self.cluster_candidates.len();
        if total < min_needed {
            return false;
        }
        let kind = filter.structure.abi_code() as c_int;
        let mut confirmed = 0usize;
        for index in 0..total {
            let (center_x, center_z) = self.cluster_candidates[index];
            let viable = unsafe {
                oracle_is_structure_viable(self.handle, kind, center_x - 8, center_z - 8)
            };
            if viable != 0 && self.allowed(filter.structure, &filter.biomes, center_x, center_z) {
                self.cluster_candidates[confirmed] = (center_x, center_z);
                confirmed += 1;
            }
            let remaining = total - index - 1;
            if confirmed + remaining < min_needed {
                return false;
            }
        }
        has_cluster_of_points(
            &self.cluster_candidates[..confirmed],
            min_needed,
            filter.cluster_radius,
        )
    }

    pub(crate) fn inspect_structure_count(
        &mut self,
        seed: i64,
        target: (f64, f64),
        filter: &StructureCountFilter,
    ) -> StructureCountInspection {
        let radius = f64::from(filter.radius);
        let radius_sq = radius * radius;
        let extra = filter.surround_margin();
        let outer_radius = (radius + 512.0).min(4608.0);
        let search_radius = if StructureCountFilter::region_bounds_with_margin(
            filter.structure,
            target.0,
            outer_radius,
            extra,
        )
        .is_some()
            && StructureCountFilter::region_bounds_with_margin(
                filter.structure,
                target.1,
                outer_radius,
                extra,
            )
            .is_some()
        {
            outer_radius
        } else {
            radius
        };
        let outer_sq = search_radius * search_radius;
        let rx_range = StructureCountFilter::region_bounds_with_margin(
            filter.structure,
            target.0,
            search_radius,
            extra,
        )
        .expect("validated structure X area");
        let rz_range = StructureCountFilter::region_bounds_with_margin(
            filter.structure,
            target.1,
            search_radius,
            extra,
        )
        .expect("validated structure Z area");

        let kind = filter.structure.abi_code() as c_int;
        let mut qualifying_count = 0usize;
        let mut nearest_qualifying: Option<StructureDistance> = None;
        let mut nearest_coverage_miss: Option<StructureDistance> = None;
        let mut nearest_excluded: Option<StructureDistance> = None;

        for rx in rx_range {
            for rz in rz_range.clone() {
                let Some((cx, cz)) = candidate(self.version, filter.structure, seed, rx, rz) else {
                    continue;
                };
                let (bx, bz) = chunk_to_block_center(cx, cz);
                let dx = bx - target.0;
                let dz = bz - target.1;
                let dist_sq = dx * dx + dz * dz;
                if dist_sq > outer_sq {
                    continue;
                }
                let viable =
                    unsafe { oracle_is_structure_viable(self.handle, kind, cx * 16, cz * 16) };
                let center_x = bx as i32;
                let center_z = bz as i32;
                if viable == 0
                    || !self.allowed(filter.structure, &filter.biomes, center_x, center_z)
                {
                    continue;
                }
                let distance = dist_sq.sqrt();
                if dist_sq <= radius_sq {
                    if let Some(surround) = &filter.surround {
                        let closer_qual = nearest_qualifying
                            .as_ref()
                            .is_none_or(|best| distance < best.distance);
                        let closer_miss = nearest_coverage_miss
                            .as_ref()
                            .is_none_or(|best| distance < best.distance);
                        let cov = if closer_qual || closer_miss {
                            self.evaluate_surround::<false>(center_x, center_z, surround)
                        } else {
                            self.evaluate_surround::<true>(center_x, center_z, surround)
                        };
                        if cov.passes(surround.minimum_percent) {
                            qualifying_count += 1;
                            if closer_qual {
                                nearest_qualifying = Some(StructureDistance {
                                    x: center_x,
                                    z: center_z,
                                    distance,
                                    coverage: Some(cov),
                                });
                            }
                        } else if closer_miss {
                            nearest_coverage_miss = Some(StructureDistance {
                                x: center_x,
                                z: center_z,
                                distance,
                                coverage: Some(cov),
                            });
                        }
                    } else {
                        qualifying_count += 1;
                        if nearest_qualifying
                            .as_ref()
                            .is_none_or(|best| distance < best.distance)
                        {
                            nearest_qualifying = Some(StructureDistance {
                                x: center_x,
                                z: center_z,
                                distance,
                                coverage: None,
                            });
                        }
                    }
                } else if nearest_excluded
                    .as_ref()
                    .is_none_or(|best| distance < best.distance)
                {
                    nearest_excluded = Some(StructureDistance {
                        x: center_x,
                        z: center_z,
                        distance,
                        coverage: None,
                    });
                }
            }
        }
        if qualifying_count >= usize::from(filter.min_count) {
            nearest_coverage_miss = None;
        }
        StructureCountInspection {
            qualifying_count,
            nearest_qualifying,
            nearest_coverage_miss,
            nearest_excluded,
        }
    }

    pub(crate) fn inspect_structure_cluster(
        &mut self,
        seed: i64,
        target: (f64, f64),
        filter: &StructureClusterFilter,
    ) -> StructureClusterInspection {
        filter.collect_candidate_centers(
            self.version,
            seed,
            target,
            &mut self.structure_candidates,
        );
        let kind = filter.structure.abi_code() as c_int;
        let mut confirmed = Vec::new();
        for &(center_x, center_z) in &self.structure_candidates {
            let viable = unsafe {
                oracle_is_structure_viable(self.handle, kind, center_x - 8, center_z - 8)
            };
            if viable != 0 && self.allowed(filter.structure, &filter.biomes, center_x, center_z) {
                confirmed.push((center_x, center_z));
            }
        }
        let passed = confirmed.len() >= usize::from(filter.min_count)
            && has_cluster_of_points(
                &confirmed,
                usize::from(filter.min_count),
                filter.cluster_radius,
            );
        let measured_radius =
            min_enclosing_cluster_radius(&confirmed, usize::from(filter.min_count));
        StructureClusterInspection {
            passed,
            confirmed_in_search: confirmed.len(),
            measured_radius,
        }
    }

    /// Generates a biome ID grid in row-major (`dz * width + dx`) order.
    pub fn sample_biome_grid(&mut self, seed: i64, request: BiomeMapRequest) -> Vec<u8> {
        self.apply_dimension(seed, request.dimension);
        let scale = c_int::from(request.scale);
        let width = c_int::from(request.width);
        let height = c_int::from(request.height);
        let count = usize::from(request.width) * usize::from(request.height);
        let size = unsafe { oracle_biome_grid_size(self.handle, scale, width, height) };
        assert!(size >= count, "invalid biome grid cache size");
        if self.nearby_cache.len() < size {
            self.nearby_cache.resize(size, 0);
        }
        // Cubiomes expects block Y for 1:1 Voronoi ranges and quart-block Y for 1:4+ ranges.
        let sample_y = if request.scale == 1 {
            i32::from(request.y)
        } else {
            i32::from(request.y).div_euclid(4)
        };
        let status = unsafe {
            oracle_biome_grid(
                self.handle,
                self.nearby_cache.as_mut_ptr(),
                scale,
                request.origin_x,
                sample_y,
                request.origin_z,
                width,
                height,
            )
        };
        assert_eq!(status, 0, "failed to generate biome grid");
        self.nearby_cache[..count]
            .iter()
            .map(|&id| u8::try_from(id).unwrap_or(u8::MAX))
            .collect()
    }

    /// Returns all confirmed structures whose chunk centers fall inside
    /// the inclusive block bounding box, ordered deterministically by structure type
    /// then `(region_x, region_z)`.
    pub fn sample_structures(
        &mut self,
        seed: i64,
        request: StructureMapRequest,
    ) -> Vec<StructurePin> {
        self.apply_dimension(seed, request.dimension);
        let mut pins = Vec::new();
        for structure in OverworldStructure::ALL {
            if (request.structure_mask & StructureMapRequest::mask_for(structure)) == 0 {
                continue;
            }
            let rx_range = StructureCountFilter::region_bounds_range(
                structure,
                f64::from(request.min_x),
                f64::from(request.max_x),
            )
            .expect("validated structure map X range");
            let rz_range = StructureCountFilter::region_bounds_range(
                structure,
                f64::from(request.min_z),
                f64::from(request.max_z),
            )
            .expect("validated structure map Z range");

            let kind = structure.abi_code() as c_int;
            for rx in rx_range {
                for rz in rz_range.clone() {
                    let Some((cx, cz)) = candidate(self.version, structure, seed, rx, rz) else {
                        continue;
                    };
                    let block_x = cx * 16;
                    let block_z = cz * 16;
                    let center_x = block_x + 8;
                    let center_z = block_z + 8;
                    if !(request.min_x..=request.max_x).contains(&center_x)
                        || !(request.min_z..=request.max_z).contains(&center_z)
                    {
                        continue;
                    }
                    let viable =
                        unsafe { oracle_is_structure_viable(self.handle, kind, block_x, block_z) };
                    if viable != 0 {
                        pins.push(StructurePin {
                            structure,
                            x: center_x,
                            z: center_z,
                        });
                    }
                }
            }
        }
        pins
    }
}

impl Default for BiomeOracle {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for BiomeOracle {
    fn drop(&mut self) {
        unsafe { oracle_free(self.handle) };
    }
}

// Each handle owns its Generator and may move between threads. The modern
// Overworld path uses read-only shared tables and generator-local seed state.
// BiomeOracle is not Sync, so concurrent checks use separate generators.
unsafe impl Send for BiomeOracle {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nearby_biome_respects_the_exact_radius_for_both_java_profiles() {
        for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
            let mut oracle = BiomeOracle::for_java_version(version);
            let plains = CenterBiome::parse_for_java_version("plains", version).unwrap();
            oracle.apply_seed(257);
            for (radius, expected) in [(84, false), (85, true)] {
                let filter = NearbyBiomeFilter::new(plains, radius).unwrap();
                assert_eq!(
                    oracle.matches_nearby_biome((4000.0, 3920.0), filter),
                    expected
                );
            }
            let swamp = CenterBiome::parse_for_java_version("swamp", version).unwrap();
            oracle.apply_seed(24469);
            let filter = NearbyBiomeFilter::new(swamp, 128).unwrap();
            assert!(!oracle.matches_nearby_biome((0.0, 0.0), filter));
        }
    }

    fn square_samples(ids: &[i32], radius: u16) -> impl Iterator<Item = i32> + '_ {
        let r = i32::from(radius);
        BiomeGrid {
            radius,
            y: SAMPLE_Y,
            step: 1,
            shape: Shape::Circle,
        }
        .offsets()
        .map(move |(dx, dz)| ids[((dz + r) * (2 * r + 1) + dx + r) as usize])
    }

    #[test]
    fn nearby_biome_includes_the_circle_edge_and_excludes_square_corners() {
        let plains = CenterBiome(1);
        let filter = NearbyBiomeFilter::new(plains, 5).unwrap();
        for (dx, dz, expected) in [(0, 0, true), (3, 4, true), (4, 4, false)] {
            let mut ids = [0; 121];
            ids[(dz + 5) * 11 + dx + 5] = plains.0;
            assert_eq!(
                square_samples(&ids, filter.radius()).any(|id| id == filter.biome().0),
                expected
            );
        }
    }

    #[test]
    fn nearby_biome_validates_radius_and_floors_with_checked_padding() {
        let plains = CenterBiome(1);
        assert!(NearbyBiomeFilter::new(plains, 0).is_none());
        assert!(NearbyBiomeFilter::new(plains, 129).is_none());
        let filter = NearbyBiomeFilter::new(plains, 5).unwrap();
        assert_eq!(filter.square_origin((-184.5, 364.25)), Some((-190, 359)));
        let min = f64::from(i32::MIN);
        let max = f64::from(i32::MAX);
        assert_eq!(
            filter.square_origin((min + 7.0, 0.0)),
            Some((i32::MIN + 2, -5))
        );
        assert!(filter.square_origin((min + 6.0, 0.0)).is_none());
        assert!(filter.square_origin((0.0, max - 5.0)).is_some());
        assert!(filter.square_origin((0.0, max - 4.0)).is_none());
        assert!(filter.square_origin((f64::NAN, 0.0)).is_none());
    }

    #[test]
    fn java_profiles_match_the_version_specific_vanilla_biome() {
        // Vanilla's Y=64 sample for seed 257 differs at this block.
        for (version, name) in [
            (JavaVersion::V1_21_1, "dark_forest"),
            (JavaVersion::V1_21_4, "pale_garden"),
        ] {
            let mut oracle = BiomeOracle::for_java_version(version);
            oracle.apply_seed(257);
            let expected = CenterBiome::parse_for_java_version(name, version).unwrap();
            assert!(
                oracle.matches_biome_filter((-4320.0, -11200.0), Some(expected)),
                "{version}"
            );
        }
    }

    #[test]
    fn village_count_validates_bounds_and_i32_safety() {
        assert!(VillageCountFilter::new(0, 512).is_none());
        assert!(VillageCountFilter::new(257, 512).is_none());
        assert!(VillageCountFilter::new(1, 0).is_none());
        assert!(VillageCountFilter::new(1, 4097).is_none());
        let filter = VillageCountFilter::new(1, 4096).unwrap();
        assert!(filter.supports_target((0.0, 0.0)));
        assert!(filter.supports_target((-590.5, 308.25)));
        assert!(!filter.supports_target((f64::NAN, 0.0)));
        assert!(!filter.supports_target((f64::from(i32::MAX), 0.0)));
        assert!(!filter.supports_target((f64::from(i32::MAX) - 100.0, 0.0)));
        assert!(!filter.supports_target((f64::from(i32::MIN) + 100.0, 0.0)));
        // Dead zone around origin: radius 7 has an empty tight region range and zero villages.
        let dead_zone = VillageCountFilter::new(1, 7).unwrap();
        assert!(dead_zone.supports_target((0.0, 0.0)));
        assert!(!dead_zone.has_enough_candidates(0, (0.0, 0.0)));
        // Public chunk viability rejects overflowing chunk coordinates without panicking.
        let mut oracle = BiomeOracle::java_1_21_4();
        assert!(!oracle.is_village_viable(0, 134_217_728, 0));
        assert!(!oracle.is_village_viable(0, i32::MIN, 0));
    }

    #[test]
    fn village_count_matches_boundaries_and_biomes_for_both_java_profiles() {
        for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
            let mut oracle = BiomeOracle::for_java_version(version);

            // Seed 2120 exact equality boundary: chunk (-29, -18), center (-456, -280), d=480 from (24, -280).
            oracle.apply_seed(2120);
            assert!(!oracle.matches_village_count(
                2120,
                (24.0, -280.0),
                &VillageCountFilter::new(1, 479).unwrap()
            ));
            assert!(oracle.matches_village_count(
                2120,
                (24.0, -280.0),
                &VillageCountFilter::new(1, 480).unwrap()
            ));

            // Seed 0 whole-block boundaries: 1st confirmed at r=954, 2nd at r=993.
            oracle.apply_seed(0);
            assert!(!oracle.matches_village_count(
                0,
                (0.0, 0.0),
                &VillageCountFilter::new(1, 953).unwrap()
            ));
            assert!(oracle.matches_village_count(
                0,
                (0.0, 0.0),
                &VillageCountFilter::new(1, 954).unwrap()
            ));
            assert!(!oracle.matches_village_count(
                0,
                (0.0, 0.0),
                &VillageCountFilter::new(2, 992).unwrap()
            ));
            assert!(oracle.matches_village_count(
                0,
                (0.0, 0.0),
                &VillageCountFilter::new(2, 993).unwrap()
            ));

            // Seed 6: 12 candidates in r=1024, 0 confirmed.
            oracle.apply_seed(6);
            let one_1024 = VillageCountFilter::new(1, 1024).unwrap();
            assert!(one_1024.has_enough_candidates(6, (0.0, 0.0)));
            assert!(!oracle.matches_village_count(6, (0.0, 0.0), &one_1024));

            // Seed 71: 7 confirmed in r=1024.
            oracle.apply_seed(71);
            assert!(oracle.matches_village_count(
                71,
                (0.0, 0.0),
                &VillageCountFilter::new(7, 1024).unwrap()
            ));
            assert!(!oracle.matches_village_count(
                71,
                (0.0, 0.0),
                &VillageCountFilter::new(8, 1024).unwrap()
            ));

            // Seed 257 off-origin meadow village at (4168, 3032): d^2 = 816,768 (903^2 < d^2 < 904^2).
            oracle.apply_seed(257);
            assert!(!oracle.matches_village_count(
                257,
                (4000.0, 3920.0),
                &VillageCountFilter::new(1, 903).unwrap()
            ));
            assert!(oracle.matches_village_count(
                257,
                (4000.0, 3920.0),
                &VillageCountFilter::new(1, 904).unwrap()
            ));

            // Signed 64-bit precision and endpoints.
            for (seed, min_pass, min_fail) in [
                (-9_007_199_254_754_573_i64, 1, 2),
                (i64::MIN, 1, 2),
                (i64::MAX, 5, 6),
            ] {
                oracle.apply_seed(seed);
                assert!(oracle.matches_village_count(
                    seed,
                    (0.0, 0.0),
                    &VillageCountFilter::new(min_pass, 1024).unwrap()
                ));
                assert!(!oracle.matches_village_count(
                    seed,
                    (0.0, 0.0),
                    &VillageCountFilter::new(min_fail, 1024).unwrap()
                ));
            }
        }
    }

    #[test]
    fn biome_diversity_validates_bounds_and_excludes_square_corners() {
        assert!(BiomeDiversityFilter::new(1, 16).is_none());
        assert!(BiomeDiversityFilter::new(33, 16).is_none());
        assert!(BiomeDiversityFilter::new(2, 0).is_none());
        assert!(BiomeDiversityFilter::new(2, 129).is_none());
        let filter = BiomeDiversityFilter::new(2, 5).unwrap();
        assert!(filter.supports_target((0.0, 0.0)));
        assert!(!filter.supports_target((f64::NAN, 0.0)));
        assert!(!filter.supports_target((f64::from(i32::MIN) + 6.0, 0.0)));

        // Uniform square fails min_biomes=2.
        let uniform = [1_i32; 121];
        assert!(
            !(square_samples(&uniform, filter.radius())
                .collect::<std::collections::BTreeSet<_>>()
                .len()
                >= usize::from(filter.min_biomes()))
        );
        // Second biome only at corner (dx=4, dz=4 -> d^2=32 > 25) fails.
        let mut corner = uniform;
        corner[9 * 11 + 9] = 4;
        assert!(
            !(square_samples(&corner, filter.radius())
                .collect::<std::collections::BTreeSet<_>>()
                .len()
                >= usize::from(filter.min_biomes()))
        );
        // Second biome on circle edge (dx=3, dz=4 -> d^2=25 == 25) passes.
        let mut edge = uniform;
        edge[9 * 11 + 8] = 4;
        assert!(
            (square_samples(&edge, filter.radius())
                .collect::<std::collections::BTreeSet<_>>()
                .len()
                >= usize::from(filter.min_biomes()))
        );
    }

    #[test]
    fn biome_diversity_matches_direct_block_samples_for_both_java_profiles() {
        for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
            let mut oracle = BiomeOracle::for_java_version(version);
            oracle.apply_seed(257);
            // At (4000, 3920) seed 257 is swamp; check exact distinct count in r=85 vs direct samples.
            let target = (4000.0, 3920.0);
            let mut distinct = std::collections::HashSet::new();
            for dz in -16_i32..=16 {
                for dx in -16_i32..=16 {
                    if dx * dx + dz * dz <= 16 * 16 {
                        let id = unsafe {
                            oracle_biome_at(oracle.handle, 4000 + dx, SAMPLE_Y, 3920 + dz)
                        };
                        distinct.insert(id);
                    }
                }
            }
            let exact = distinct.len() as u16;
            if exact >= 2 {
                assert!(oracle.matches_biome_diversity(
                    target,
                    BiomeDiversityFilter::new(exact, 16).unwrap()
                ));
            }
            if exact < BiomeDiversityFilter::MAX_BIOMES {
                assert!(!oracle.matches_biome_diversity(
                    target,
                    BiomeDiversityFilter::new((exact + 1).max(2), 16).unwrap()
                ));
            }
            // At r=85 around (4000, 3920), swamp + plains (and others) guarantee at least 2 distinct biomes.
            assert!(
                oracle.matches_biome_diversity(target, BiomeDiversityFilter::new(2, 85).unwrap())
            );
        }
    }

    #[test]
    fn structure_count_validates_bounds_and_outpost_i32_margin() {
        for structure in OverworldStructure::ALL {
            assert!(StructureCountFilter::new(structure, 0, 512).is_none());
            assert!(StructureCountFilter::new(structure, 257, 512).is_none());
            assert!(StructureCountFilter::new(structure, 1, 0).is_none());
            assert!(StructureCountFilter::new(structure, 1, 4097).is_none());
            let max_filter = StructureCountFilter::new(structure, 1, 4096).unwrap();
            assert!(max_filter.supports_target((0.0, 0.0)));
            assert!(!max_filter.supports_target((f64::NAN, 0.0)));
            assert!(!max_filter.supports_target((f64::from(i32::MAX) - 100.0, 0.0)));
        }
        // Outpost requires a 1024-block margin for its +/-10 chunk village exclusion scan.
        let outpost_r1 =
            StructureCountFilter::new(OverworldStructure::PillagerOutpost, 1, 1).unwrap();
        assert!(!outpost_r1.supports_target((f64::from(i32::MAX) - 512.0, 0.0)));
        assert!(!outpost_r1.supports_target((f64::from(i32::MIN) + 512.0, 0.0)));
        let mut oracle = BiomeOracle::java_1_21_4();
        assert!(!oracle.is_structure_viable(
            OverworldStructure::PillagerOutpost,
            0,
            134_217_700,
            0
        ));
    }

    #[test]
    fn structure_count_matches_igloo_and_outpost_boundaries_for_both_java_profiles() {
        for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
            let mut oracle = BiomeOracle::for_java_version(version);

            // Seed 2120 verified snowy_taiga igloo at chunk (40, 112) center (648, 1800), d = 1913.088.
            oracle.apply_seed(2120);
            assert!(!oracle.matches_structure_count(
                2120,
                (0.0, 0.0),
                &StructureCountFilter::new(OverworldStructure::Igloo, 1, 1913).unwrap()
            ));
            assert!(oracle.matches_structure_count(
                2120,
                (0.0, 0.0),
                &StructureCountFilter::new(OverworldStructure::Igloo, 1, 1914).unwrap()
            ));

            // Seed 2120 verified pillager outposts around origin: 1st at d=1432.38, 2nd at d=1493.45.
            assert!(!oracle.matches_structure_count(
                2120,
                (0.0, 0.0),
                &StructureCountFilter::new(OverworldStructure::PillagerOutpost, 1, 1432).unwrap()
            ));
            assert!(oracle.matches_structure_count(
                2120,
                (0.0, 0.0),
                &StructureCountFilter::new(OverworldStructure::PillagerOutpost, 1, 1433).unwrap()
            ));
            assert!(!oracle.matches_structure_count(
                2120,
                (0.0, 0.0),
                &StructureCountFilter::new(OverworldStructure::PillagerOutpost, 2, 1493).unwrap()
            ));
            assert!(oracle.matches_structure_count(
                2120,
                (0.0, 0.0),
                &StructureCountFilter::new(OverworldStructure::PillagerOutpost, 2, 1494).unwrap()
            ));

            // Seed 257 off-origin pillager outpost at chunk (264, 264) center (4232, 4232), d = 388.803 from (4000, 3920).
            oracle.apply_seed(257);
            assert!(!oracle.matches_structure_count(
                257,
                (4000.0, 3920.0),
                &StructureCountFilter::new(OverworldStructure::PillagerOutpost, 1, 388).unwrap()
            ));
            assert!(oracle.matches_structure_count(
                257,
                (4000.0, 3920.0),
                &StructureCountFilter::new(OverworldStructure::PillagerOutpost, 1, 389).unwrap()
            ));

            // Seed -9007199254754573 signed 64-bit precision outpost at chunk (53, -54) center (856, -856), d = 1210.567.
            let big = -9_007_199_254_754_573_i64;
            oracle.apply_seed(big);
            assert!(!oracle.matches_structure_count(
                big,
                (0.0, 0.0),
                &StructureCountFilter::new(OverworldStructure::PillagerOutpost, 1, 1210).unwrap()
            ));
            assert!(oracle.matches_structure_count(
                big,
                (0.0, 0.0),
                &StructureCountFilter::new(OverworldStructure::PillagerOutpost, 1, 1211).unwrap()
            ));
        }
    }

    #[test]
    fn biome_map_request_validates_scales_dimensions_and_overflow_bounds() {
        for valid_scale in [1, 4, 16, 64] {
            assert!(BiomeMapRequest::new(valid_scale, -32, -32, 64, 64).is_some());
        }
        for invalid_scale in [0, 2, 3, 8, 12, 32, 128, 256] {
            assert!(BiomeMapRequest::new(invalid_scale, 0, 0, 16, 16).is_none());
        }
        assert!(BiomeMapRequest::new(4, 0, 0, 0, 16).is_none());
        assert!(BiomeMapRequest::new(4, 0, 0, 16, 0).is_none());
        assert!(BiomeMapRequest::new(4, 0, 0, 257, 16).is_none());
        assert!(BiomeMapRequest::new(4, 0, 0, 16, 257).is_none());
        assert!(BiomeMapRequest::new(4, 0, 0, 256, 256).is_some());
        assert!(BiomeMapRequest::new(1, i32::MIN + 1, 0, 1, 1).is_none());
        assert!(BiomeMapRequest::new(1, i32::MIN + 2, 0, 1, 1).is_some());
        assert!(BiomeMapRequest::new(1, i32::MAX, 0, 2, 1).is_none());
        assert!(BiomeMapRequest::new(64, 40_000_000, 0, 16, 16).is_none());
        assert!(BiomeMapRequest::new(64, -40_000_000, 0, 16, 16).is_none());
    }

    #[test]
    fn biome_grid_matches_version_profiles_and_point_samples() {
        for (version, expected_name) in [
            (JavaVersion::V1_21_1, "dark_forest"),
            (JavaVersion::V1_21_4, "pale_garden"),
        ] {
            let mut oracle = BiomeOracle::for_java_version(version);
            let expected = CenterBiome::parse_for_java_version(expected_name, version).unwrap();
            let req_1 = BiomeMapRequest::new(1, -4320, -11200, 1, 1).unwrap();
            assert_eq!(oracle.sample_biome_grid(257, req_1), vec![expected.0 as u8]);
            // At scale 1:4 around (-4320, -11200), the surrounding quart neighborhood contains pale_garden only in 1.21.4.
            let patch_4 =
                oracle.sample_biome_grid(257, BiomeMapRequest::new(4, -1082, -2802, 5, 5).unwrap());
            assert!(
                patch_4.contains(&(expected.0 as u8)),
                "{version} missing {expected_name} in 1:4 patch: {patch_4:?}"
            );
        }

        // Seed 2120 confirmed witch huts (-200, -392) and (8, -328) sit in swamp (id 6).
        let mut oracle = BiomeOracle::java_1_21_4();
        let swamp = CenterBiome::parse_for_java_version("swamp", JavaVersion::V1_21_4)
            .unwrap()
            .0 as u8;
        let grid =
            oracle.sample_biome_grid(2120, BiomeMapRequest::new(4, -60, -110, 80, 40).unwrap());
        assert_eq!(grid.len(), 80 * 40);
        // (-200, -392) -> quart (-50, -98) -> offset (10, 12)
        assert_eq!(grid[12 * 80 + 10], swamp);
        // (8, -328) -> quart (2, -82) -> offset (62, 28)
        assert_eq!(grid[28 * 80 + 62], swamp);

        // Signed 64-bit seed > 2^53 preserves exact biome grid across scales.
        let big = -9_007_199_254_754_573_i64;
        let big_grid =
            oracle.sample_biome_grid(big, BiomeMapRequest::new(16, -4, -4, 8, 8).unwrap());
        assert_eq!(big_grid.len(), 64);
    }

    #[test]
    fn structure_map_request_validates_mask_span_and_overflow_bounds() {
        let all = StructureMapRequest::OVERWORLD_MASK;
        assert!(StructureMapRequest::new(0, -512, 512, -512, 512).is_none());
        assert!(StructureMapRequest::new(1 << 10, -512, 512, -512, 512).is_none());
        assert!(StructureMapRequest::new(all, 100, 99, -100, 100).is_none());
        assert!(StructureMapRequest::new(all, -100, 100, 100, 99).is_none());
        assert!(StructureMapRequest::new(all, 0, 16_384, 0, 16_384).is_some());
        assert!(StructureMapRequest::new(all, 0, 16_385, 0, 0).is_none());
        assert!(StructureMapRequest::new(all, 0, 0, 0, 16_385).is_none());
        assert!(StructureMapRequest::new(all, i32::MIN, i32::MIN + 100, 0, 100).is_none());
        assert!(StructureMapRequest::new(all, i32::MAX - 100, i32::MAX, 0, 100).is_none());
    }

    #[test]
    fn sample_structures_matches_verified_pins_and_count_filters() {
        for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
            let mut oracle = BiomeOracle::for_java_version(version);

            // Seed 257 off-origin pillager outpost at chunk (264, 264) -> center (4232, 4232).
            let outpost_req = StructureMapRequest::new(
                StructureMapRequest::mask_for(OverworldStructure::PillagerOutpost),
                4000,
                4500,
                4000,
                4500,
            )
            .unwrap();
            assert_eq!(
                oracle.sample_structures(257, outpost_req),
                vec![StructurePin {
                    structure: OverworldStructure::PillagerOutpost,
                    x: 4232,
                    z: 4232,
                }]
            );

            // Seed -9007199254754573 signed 64-bit precision outpost at (856, -856).
            let big = -9_007_199_254_754_573_i64;
            let big_req = StructureMapRequest::new(
                StructureMapRequest::mask_for(OverworldStructure::PillagerOutpost),
                800,
                900,
                -900,
                -800,
            )
            .unwrap();
            assert_eq!(
                oracle.sample_structures(big, big_req),
                vec![StructurePin {
                    structure: OverworldStructure::PillagerOutpost,
                    x: 856,
                    z: -856,
                }]
            );

            // Seed 2120: every confirmed pin inside radius 1494 from origin agrees with StructureCountFilter.
            let all_req = StructureMapRequest::new(
                StructureMapRequest::OVERWORLD_MASK,
                -1500,
                1500,
                -1500,
                1500,
            )
            .unwrap();
            let pins = oracle.sample_structures(2120, all_req);
            let outposts_in_1494 = pins
                .iter()
                .filter(|pin| {
                    pin.structure == OverworldStructure::PillagerOutpost
                        && i64::from(pin.x) * i64::from(pin.x) + i64::from(pin.z) * i64::from(pin.z)
                            <= 1494_i64 * 1494_i64
                })
                .count();
            assert_eq!(outposts_in_1494, 2);
            let villages_near_target = pins
                .iter()
                .filter(|pin| {
                    pin.structure == OverworldStructure::Village
                        && (i64::from(pin.x) - 24).pow(2) + (i64::from(pin.z) + 280).pow(2)
                            <= 480_i64 * 480_i64
                })
                .count();
            assert!(villages_near_target >= 1);
        }
    }

    #[test]
    fn structure_cluster_geometry_handles_pairs_triples_and_large_coords() {
        // Pair exact boundary: distance 200 fits in radius 100, fails radius 99.
        assert!(!has_cluster_of_points(&[(0, 0), (200, 0)], 2, 99));
        assert!(has_cluster_of_points(&[(0, 0), (200, 0)], 2, 100));

        // 3-4-5 right triangle: hypotenuse 100 -> circumradius 50.
        let tri = [(0, 0), (60, 0), (0, 80)];
        assert!(!has_cluster_of_points(&tri, 3, 49));
        assert!(has_cluster_of_points(&tri, 3, 50));

        // Equilateral-ish acute triangle: (0,0), (100,0), (50,86) -> circumradius ~57.82.
        let acute = [(0, 0), (100, 0), (50, 86)];
        assert!(!has_cluster_of_points(&acute, 3, 57));
        assert!(has_cluster_of_points(&acute, 3, 58));

        // Square of side 200 -> enclosing radius = 100 * sqrt(2) = 141.421.
        let square = [(0, 0), (200, 0), (0, 200), (200, 200)];
        assert!(!has_cluster_of_points(&square, 4, 141));
        assert!(has_cluster_of_points(&square, 4, 142));

        // Translation invariance near large coordinates.
        let shifted = [
            (20_000_000, -15_000_000),
            (20_000_060, -15_000_000),
            (20_000_000, -14_999_920),
        ];
        assert!(!has_cluster_of_points(&shifted, 3, 49));
        assert!(has_cluster_of_points(&shifted, 3, 50));

        // Filter validation bounds and i32 safety.
        assert!(StructureClusterFilter::new(OverworldStructure::Village, 1, 256, 1024).is_none());
        assert!(StructureClusterFilter::new(OverworldStructure::Village, 33, 256, 1024).is_none());
        assert!(StructureClusterFilter::new(OverworldStructure::Village, 2, 0, 1024).is_none());
        assert!(StructureClusterFilter::new(OverworldStructure::Village, 2, 4097, 1024).is_none());
        assert!(StructureClusterFilter::new(OverworldStructure::Village, 2, 256, 0).is_none());
        assert!(StructureClusterFilter::new(OverworldStructure::Village, 2, 256, 4097).is_none());
        let outpost =
            StructureClusterFilter::new(OverworldStructure::PillagerOutpost, 2, 256, 1).unwrap();
        assert!(!outpost.supports_target((f64::from(i32::MAX) - 512.0, 0.0)));
    }

    #[test]
    fn structure_cluster_matches_verified_boundaries_for_both_java_profiles() {
        for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
            let mut oracle = BiomeOracle::for_java_version(version);

            // Seed 2120 closest confirmed villages inside r=2000: (-1496, 568) and (-952, 552)
            // -> half-distance 272.12, outer distance 1600.20.
            oracle.apply_seed(2120);
            assert!(!oracle.matches_structure_cluster(
                2120,
                (0.0, 0.0),
                &StructureClusterFilter::new(OverworldStructure::Village, 2, 272, 1601).unwrap()
            ));
            assert!(!oracle.matches_structure_cluster(
                2120,
                (0.0, 0.0),
                &StructureClusterFilter::new(OverworldStructure::Village, 2, 273, 1600).unwrap()
            ));
            assert!(oracle.matches_structure_cluster(
                2120,
                (0.0, 0.0),
                &StructureClusterFilter::new(OverworldStructure::Village, 2, 273, 1601).unwrap()
            ));

            // Seed 2120 closest confirmed outposts inside r=1500: (-1224, 744) and (-808, 1256)
            // -> half-distance 329.85.
            assert!(!oracle.matches_structure_cluster(
                2120,
                (0.0, 0.0),
                &StructureClusterFilter::new(OverworldStructure::PillagerOutpost, 2, 329, 1500)
                    .unwrap()
            ));
            assert!(oracle.matches_structure_cluster(
                2120,
                (0.0, 0.0),
                &StructureClusterFilter::new(OverworldStructure::PillagerOutpost, 2, 330, 1500)
                    .unwrap()
            ));

            // Seed 71 closest confirmed igloos inside r=1500: (216, -136) and (232, 104)
            // -> half-distance 120.27.
            oracle.apply_seed(71);
            assert!(!oracle.matches_structure_cluster(
                71,
                (0.0, 0.0),
                &StructureClusterFilter::new(OverworldStructure::Igloo, 2, 120, 1500).unwrap()
            ));
            assert!(oracle.matches_structure_cluster(
                71,
                (0.0, 0.0),
                &StructureClusterFilter::new(OverworldStructure::Igloo, 2, 121, 1500).unwrap()
            ));
        }
    }
}

#[test]
fn verified_structure_boundaries_and_center_biomes() {
    use OverworldStructure::*;
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let mut oracle = BiomeOracle::for_java_version(version);
        for (kind, seed, radius, x, z, id) in [
            (Village, 2, 478, -408, 248, 1),
            (Igloo, 2, 467, 296, -360, 30),
            (PillagerOutpost, 9, 341, 168, -296, 1),
            (Monument, 4, 420, 280, -312, 50),
            (Mansion, 8, 584, 520, 264, 29),
            (AncientCity, 2, 751, -728, -184, 183),
            (TrialChambers, 0, 249, 232, 88, 16),
            (Fortress, 0, 252, 248, 40, 8),
            (Bastion, 0, 284, 184, -216, 8),
            (RuinedPortalN, 0, 360, -344, 104, 8),
        ] {
            let d = kind.dimension();
            let request = StructureMapRequest::in_dimension(
                d,
                StructureMapRequest::mask_for(kind),
                x,
                x,
                z,
                z,
            )
            .unwrap();
            assert_eq!(
                oracle.sample_structures(seed, request),
                [StructurePin {
                    structure: kind,
                    x,
                    z
                }]
            );
            let f = StructureCountFilter::new(kind, 1, radius).unwrap();
            let t = (0., 0.);
            assert!(
                oracle.matches_structure_count(seed, t, &f.clone().with_biomes([id])),
                "{version} {kind}"
            );
            assert!(!oracle.matches_structure_count(
                seed,
                t,
                &StructureCountFilter::new(kind, 1, radius - 1).unwrap()
            ));
            assert!(!oracle.matches_structure_count(
                seed,
                t,
                &f.clone()
                    .with_biomes([if d == Dimension::Nether { 170 } else { 0 }])
            ));
            let nearest = oracle
                .inspect_structure_count(seed, t, &f)
                .nearest_qualifying
                .unwrap();
            assert_eq!((nearest.x, nearest.z), (x, z));
        }
    }
}

#[test]
fn nether_cluster_restrictions_and_map_heights() {
    use Dimension::*;
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let mut oracle = BiomeOracle::for_java_version(version);
        oracle.apply_dimension(0, Nether);
        for (id, expected) in [(8, 4), (173, 0)] {
            let filter = StructureClusterFilter::new(OverworldStructure::Bastion, 2, 500, 800)
                .unwrap()
                .with_biomes([id]);
            assert_eq!(
                oracle.matches_structure_cluster(0, (0., 0.), &filter),
                expected >= 2
            );
            assert_eq!(
                oracle
                    .inspect_structure_cluster(0, (0., 0.), &filter)
                    .confirmed_in_search,
                expected
            );
        }
        let grid = BiomeMapRequest::new(1, -728, -184, 1, 1).unwrap();
        assert_eq!(
            oracle.sample_biome_grid(2, grid.at(Overworld, -51).unwrap()),
            [183]
        );
        for (d, lo, hi) in [(Overworld, -64, 319), (Nether, 0, 127)] {
            assert!(grid.at(d, lo).is_some() && grid.at(d, hi).is_some());
            assert!(grid.at(d, lo - 1).is_none() && grid.at(d, hi + 1).is_none());
        }
    }
}

#[test]
fn coast_plains_and_mountain_surface_samples() {
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let mut o = BiomeOracle::for_java_version(version);
        o.apply_seed(0);
        let mut previous = f32::NEG_INFINITY;
        for (t, id, y, min_y, max_y, median_y, spread) in [
            (
                (-12800., -11136.),
                16,
                64.82895,
                49.5,
                66.4079,
                63.888157,
                16.907898,
            ),
            (
                (-12800., -9088.),
                1,
                66.3421,
                64.14474,
                67.97369,
                66.19079,
                3.828949,
            ),
            (
                (-12544., -7040.),
                181,
                196.42105,
                183.47368,
                196.86842,
                194.63158,
                13.394745,
            ),
        ] {
            assert_eq!(o.biome_at_target(t, 64), id);
            assert!(y > previous);
            previous = y;
            for _ in 0..2 {
                assert_eq!(o.approx_surface_height(t), y);
                assert_eq!(
                    o.sample_surface_stats(t, 32),
                    SurfaceStats {
                        min_y,
                        max_y,
                        median_y,
                        spread,
                        sample_count: 208
                    }
                );
            }
        }
    }
}
