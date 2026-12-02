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
    fn oracle_new_java_1_21_4() -> *mut c_void;
    fn oracle_apply_seed(handle: *mut c_void, seed: c_longlong);
    fn oracle_is_swamp_hut_viable(handle: *mut c_void, x: c_int, z: c_int) -> c_int;
    fn oracle_biome_at(handle: *const c_void, x: c_int, y: c_int, z: c_int) -> c_int;
    #[cfg(not(target_arch = "wasm32"))]
    fn oracle_java_1_21_4_overworld_biome(name: *const c_char) -> c_int;
    fn oracle_free(handle: *mut c_void);
}

/// A generating Java 1.21.4 Overworld biome. Parse a canonical unqualified
/// name such as `swamp`, `forest`, or `pale_garden` on native targets.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CenterBiome(c_int);

#[cfg(not(target_arch = "wasm32"))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ParseCenterBiomeError;

#[cfg(not(target_arch = "wasm32"))]
impl fmt::Display for ParseCenterBiomeError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("expected a Java 1.21.4 Overworld biome name")
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl std::error::Error for ParseCenterBiomeError {}

#[cfg(not(target_arch = "wasm32"))]
impl FromStr for CenterBiome {
    type Err = ParseCenterBiomeError;

    fn from_str(name: &str) -> Result<Self, Self::Err> {
        let name = CString::new(name).map_err(|_| ParseCenterBiomeError)?;
        // The C lookup reads the null-terminated name only during this call.
        let id = unsafe { oracle_java_1_21_4_overworld_biome(name.as_ptr()) };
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
        Self::from_handle(unsafe { oracle_new_java_1_21_4() })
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

    pub(crate) fn all_swamp(&self, coords: &[(f64, f64)]) -> bool {
        coords.iter().all(|&(x, z)| {
            let viable = unsafe { oracle_is_swamp_hut_viable(self.handle, x as i32, z as i32) };
            viable != 0
        })
    }

    pub(crate) fn matches_center_biome(&self, x: f64, z: f64, biome: CenterBiome) -> bool {
        const SAMPLE_Y: c_int = 64;
        // The seed has been applied and the center lies within the bounded search area.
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

// The Generator this handle points to is only ever touched from one
// thread at a time in this codebase (search runs Pass 1 in parallel,
// then biome-checks the small surviving set sequentially on one
// BiomeOracle) — Send is safe under that usage, but this type is
// intentionally NOT Sync, so sharing one instance across threads
// without synchronization won't silently compile.
unsafe impl Send for BiomeOracle {}
