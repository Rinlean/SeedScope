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

use std::ffi::c_void;
use std::os::raw::{c_int, c_longlong};
#[cfg(not(target_arch = "wasm32"))]
use std::{ffi::CString, fmt, os::raw::c_char, str::FromStr};

const SAMPLE_Y: c_int = 64;

extern "C" {
    #[cfg(target_arch = "wasm32")]
    fn oracle_new(mc: c_int) -> *mut c_void;
    #[cfg(not(target_arch = "wasm32"))]
    fn oracle_new_java(patch: c_int) -> *mut c_void;
    fn oracle_apply_seed(handle: *mut c_void, seed: c_longlong);
    #[cfg(not(target_arch = "wasm32"))]
    fn oracle_estimate_spawn(handle: *const c_void, x: *mut c_int, z: *mut c_int);
    fn oracle_is_swamp_hut_viable(handle: *mut c_void, x: c_int, z: c_int) -> c_int;
    fn oracle_biome_at(handle: *const c_void, x: c_int, y: c_int, z: c_int) -> c_int;
    #[cfg(not(target_arch = "wasm32"))]
    fn oracle_biome_square_size(handle: *const c_void, width: c_int) -> usize;
    #[cfg(not(target_arch = "wasm32"))]
    fn oracle_biome_square(
        handle: *const c_void,
        cache: *mut c_int,
        x: c_int,
        y: c_int,
        z: c_int,
        width: c_int,
    ) -> c_int;
    #[cfg(not(target_arch = "wasm32"))]
    fn oracle_java_overworld_biome(name: *const c_char, patch: c_int) -> c_int;
    fn oracle_free(handle: *mut c_void);
}

/// Verified native Java Overworld profiles. The default preserves existing searches.
#[cfg(not(target_arch = "wasm32"))]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum JavaVersion {
    V1_21_1,
    #[default]
    V1_21_4,
}

#[cfg(not(target_arch = "wasm32"))]
impl JavaVersion {
    fn patch(self) -> c_int {
        match self {
            Self::V1_21_1 => 1,
            Self::V1_21_4 => 4,
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl fmt::Display for JavaVersion {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "1.21.{}", self.patch())
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl FromStr for JavaVersion {
    type Err = &'static str;

    fn from_str(version: &str) -> Result<Self, Self::Err> {
        match version {
            "1.21.1" => Ok(Self::V1_21_1),
            "1.21.4" => Ok(Self::V1_21_4),
            _ => Err("expected Java 1.21.1 or 1.21.4"),
        }
    }
}

/// A generating Java Overworld biome.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CenterBiome(c_int);

#[cfg(not(target_arch = "wasm32"))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ParseCenterBiomeError;

#[cfg(not(target_arch = "wasm32"))]
impl fmt::Display for ParseCenterBiomeError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("expected an Overworld biome name for the selected Java version")
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl std::error::Error for ParseCenterBiomeError {}

#[cfg(not(target_arch = "wasm32"))]
impl FromStr for CenterBiome {
    type Err = ParseCenterBiomeError;

    fn from_str(name: &str) -> Result<Self, Self::Err> {
        Self::parse_for_java_version(name, JavaVersion::default())
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl CenterBiome {
    pub fn parse_for_java_version(
        name: &str,
        version: JavaVersion,
    ) -> Result<Self, ParseCenterBiomeError> {
        let name = CString::new(name).map_err(|_| ParseCenterBiomeError)?;
        // The C lookup reads the null-terminated name only during this call.
        let id = unsafe { oracle_java_overworld_biome(name.as_ptr(), version.patch()) };
        (id >= 0).then_some(Self(id)).ok_or(ParseCenterBiomeError)
    }
}

/// Requires a biome at Y=64 within an inclusive horizontal circle around the target block.
#[cfg(not(target_arch = "wasm32"))]
#[derive(Clone, Copy, Debug)]
pub struct NearbyBiomeFilter {
    biome: CenterBiome,
    radius: u16,
}

#[cfg(not(target_arch = "wasm32"))]
impl NearbyBiomeFilter {
    pub fn new(biome: CenterBiome, radius: u16) -> Option<Self> {
        (1..=128)
            .contains(&radius)
            .then_some(Self { biome, radius })
    }

    pub fn supports_target(self, target: (f64, f64)) -> bool {
        self.square_origin(target).is_some()
    }

    fn width(self) -> c_int {
        2 * c_int::from(self.radius) + 1
    }

    fn square_origin(self, (x, z): (f64, f64)) -> Option<(c_int, c_int)> {
        let radius = f64::from(self.radius);
        let x = x.floor() - radius;
        let z = z.floor() - radius;
        // Cubiomes subtracts two from the low block coordinate for Voronoi sampling.
        let supported = f64::from(c_int::MIN + 2)..=f64::from(c_int::MAX) - 2.0 * radius;
        (supported.contains(&x) && supported.contains(&z)).then_some((x as c_int, z as c_int))
    }

    fn matches_square(self, ids: &[c_int]) -> bool {
        let width = self.width() as usize;
        let radius = c_int::from(self.radius);
        ids[..width * width].iter().enumerate().any(|(index, &id)| {
            if id != self.biome.0 {
                return false;
            }
            let dx = (index % width) as c_int - radius;
            let dz = (index / width) as c_int - radius;
            dx * dx + dz * dz <= radius * radius
        })
    }
}

pub struct BiomeOracle {
    handle: *mut c_void,
    #[cfg(not(target_arch = "wasm32"))]
    nearby_cache: Vec<c_int>,
}

impl BiomeOracle {
    #[cfg(not(target_arch = "wasm32"))]
    pub fn new() -> Self {
        Self::java_1_21_4()
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub fn java_1_21_4() -> Self {
        Self::for_java_version(JavaVersion::V1_21_4)
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub fn for_java_version(version: JavaVersion) -> Self {
        Self::from_handle(unsafe { oracle_new_java(version.patch()) })
    }

    #[cfg(target_arch = "wasm32")]
    pub fn new() -> Self {
        Self::from_handle(unsafe { oracle_new(0) })
    }

    fn from_handle(handle: *mut c_void) -> Self {
        assert!(!handle.is_null(), "failed to allocate cubiomes generator");
        Self {
            handle,
            #[cfg(not(target_arch = "wasm32"))]
            nearby_cache: Vec::new(),
        }
    }

    /// Returns true if every coordinate is a viable swamp-hut biome for
    /// this seed, using Cubiomes' isViableStructurePos sampling.
    pub fn check_all_swamp(&mut self, seed: i64, coords: &[(f64, f64)]) -> bool {
        self.apply_seed(seed);
        self.all_swamp(coords)
    }

    pub(crate) fn apply_seed(&mut self, seed: i64) {
        unsafe { oracle_apply_seed(self.handle, seed) };
    }

    /// Returns Cubiomes' climate-based estimate for the applied seed.
    #[cfg(not(target_arch = "wasm32"))]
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

    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) fn matches_nearby_biome(
        &mut self,
        target: (f64, f64),
        filter: NearbyBiomeFilter,
    ) -> bool {
        let (x, z) = filter
            .square_origin(target)
            .expect("validated nearby biome area");
        let width = filter.width();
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
            oracle_biome_square(
                self.handle,
                self.nearby_cache.as_mut_ptr(),
                x,
                SAMPLE_Y,
                z,
                width,
            )
        };
        assert_eq!(status, 0, "failed to generate nearby biomes");
        filter.matches_square(&self.nearby_cache)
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

#[cfg(all(test, not(target_arch = "wasm32")))]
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

    #[test]
    fn nearby_biome_includes_the_circle_edge_and_excludes_square_corners() {
        let plains = CenterBiome(1);
        let filter = NearbyBiomeFilter::new(plains, 5).unwrap();
        for (dx, dz, expected) in [(0, 0, true), (3, 4, true), (4, 4, false)] {
            let mut ids = [0; 121];
            ids[(dz + 5) * 11 + dx + 5] = plains.0;
            assert_eq!(filter.matches_square(&ids), expected);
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
}
