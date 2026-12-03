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

pub struct BiomeOracle {
    handle: *mut c_void,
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
        Self { handle }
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
        const SAMPLE_Y: c_int = 64;
        let Some(biome) = biome else {
            return true;
        };
        // The seed has been applied and the point lies within the bounded search area.
        let sampled =
            unsafe { oracle_biome_at(self.handle, x.floor() as i32, SAMPLE_Y, z.floor() as i32) };
        sampled == biome.0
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
