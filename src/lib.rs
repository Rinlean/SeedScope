// Exposes the public API of the library

pub mod biome;
pub mod conditions;
pub mod jobs;
pub mod placement;
pub mod rng;
pub mod search;
pub mod server;
pub mod spawn;
pub mod structures;

use biome::{BiomeOracle, CenterBiome, JavaVersion};
use conditions::{DoubleHutCondition, DoubleHutMatch, QuadHutCondition, QuadHutMatch};
use search::{scan_geometry_from, scan_geometry_from_with_threads, Pass1Result};

/// Swamp-hut AFK farm condition used by `bench`/`search`: two huts within
/// 128m of a shared AFK spot, itself within 512m of spawn.
pub const DOUBLE_HUT_CONDITION: DoubleHutCondition = DoubleHutCondition {
    max_spawn_dist: 512.0,
    max_afk_radius: 128.0,
};

/// Same conditions, but requiring all 4 huts of a 2x2 region block.
pub const QUAD_HUT_CONDITION: QuadHutCondition = QuadHutCondition {
    max_spawn_dist: 512.0,
    max_afk_radius: 128.0,
};

/// Block-space geometry and optional center biome for a Java Overworld hut search.
#[derive(Clone, Copy, Debug)]
pub struct HutSearchRecipe {
    pub target: (f64, f64),
    pub target_radius: f64,
    pub hut_radius: f64,
    /// Samples the block at Y=64 with X and Z each floored from the midpoint or centroid.
    pub center_biome: Option<CenterBiome>,
}

impl HutSearchRecipe {
    fn origin(target_radius: f64, hut_radius: f64) -> Self {
        Self {
            target: (0.0, 0.0),
            target_radius,
            hut_radius,
            center_biome: None,
        }
    }

    fn accepts_center(&self, oracle: &BiomeOracle, x: f64, z: f64) -> bool {
        oracle.matches_biome_filter((x, z), self.center_biome)
    }
}

impl Default for HutSearchRecipe {
    fn default() -> Self {
        Self::origin(
            DOUBLE_HUT_CONDITION.max_spawn_dist,
            DOUBLE_HUT_CONDITION.max_afk_radius,
        )
    }
}

/// Double-hut convenience wrapper.
pub fn find_confirmed_double(count: i64) -> (Pass1Result<DoubleHutMatch>, Vec<DoubleHutMatch>) {
    find_confirmed_double_from(0, count)
}

pub fn find_confirmed_double_from(
    start_seed: i64,
    count: i64,
) -> (Pass1Result<DoubleHutMatch>, Vec<DoubleHutMatch>) {
    find_confirmed_double_with_limits(
        start_seed,
        count,
        DOUBLE_HUT_CONDITION.max_spawn_dist,
        DOUBLE_HUT_CONDITION.max_afk_radius,
    )
}

/// Quad-hut convenience wrapper.
pub fn find_confirmed_quad(count: i64) -> (Pass1Result<QuadHutMatch>, Vec<QuadHutMatch>) {
    find_confirmed_quad_from(0, count)
}

pub fn find_confirmed_quad_from(
    start_seed: i64,
    count: i64,
) -> (Pass1Result<QuadHutMatch>, Vec<QuadHutMatch>) {
    find_confirmed_quad_with_limits(
        start_seed,
        count,
        QUAD_HUT_CONDITION.max_spawn_dist,
        QUAD_HUT_CONDITION.max_afk_radius,
    )
}

pub fn find_confirmed_double_with_limits(
    start_seed: i64,
    count: i64,
    spawn_radius: f64,
    hut_radius: f64,
) -> (Pass1Result<DoubleHutMatch>, Vec<DoubleHutMatch>) {
    find_confirmed_double_with_recipe(
        start_seed,
        count,
        HutSearchRecipe::origin(spawn_radius, hut_radius),
        None,
    )
}

pub fn find_confirmed_quad_with_limits(
    start_seed: i64,
    count: i64,
    spawn_radius: f64,
    hut_radius: f64,
) -> (Pass1Result<QuadHutMatch>, Vec<QuadHutMatch>) {
    find_confirmed_quad_with_recipe(
        start_seed,
        count,
        HutSearchRecipe::origin(spawn_radius, hut_radius),
        None,
    )
}

pub fn find_confirmed_double_with_limits_and_threads(
    start_seed: i64,
    count: i64,
    spawn_radius: f64,
    hut_radius: f64,
    threads: usize,
) -> (Pass1Result<DoubleHutMatch>, Vec<DoubleHutMatch>) {
    find_confirmed_double_with_recipe(
        start_seed,
        count,
        HutSearchRecipe::origin(spawn_radius, hut_radius),
        Some(threads),
    )
}

pub fn find_confirmed_quad_with_limits_and_threads(
    start_seed: i64,
    count: i64,
    spawn_radius: f64,
    hut_radius: f64,
    threads: usize,
) -> (Pass1Result<QuadHutMatch>, Vec<QuadHutMatch>) {
    find_confirmed_quad_with_recipe(
        start_seed,
        count,
        HutSearchRecipe::origin(spawn_radius, hut_radius),
        Some(threads),
    )
}

/// Returns geometry candidates and the first fully matching double per seed.
/// `threads` selects a dedicated pool when set and the global pool otherwise.
pub fn find_confirmed_double_with_recipe(
    start_seed: i64,
    count: i64,
    recipe: HutSearchRecipe,
    threads: Option<usize>,
) -> (Pass1Result<DoubleHutMatch>, Vec<DoubleHutMatch>) {
    find_confirmed_double_for_java(start_seed, count, recipe, JavaVersion::default(), threads)
}

/// Searches with the selected Java Overworld profile.
/// Parse the optional center biome for this profile with
/// `CenterBiome::parse_for_java_version`.
pub fn find_confirmed_double_for_java(
    start_seed: i64,
    count: i64,
    recipe: HutSearchRecipe,
    version: JavaVersion,
    threads: Option<usize>,
) -> (Pass1Result<DoubleHutMatch>, Vec<DoubleHutMatch>) {
    find_confirmed_double_with_target_biome(start_seed, count, recipe, version, None, threads)
}

/// Searches for doubles with an optional biome requirement at the floored target X/Z and Y=64.
/// Parse the biome filters for the selected Java profile.
pub fn find_confirmed_double_with_target_biome(
    start_seed: i64,
    count: i64,
    recipe: HutSearchRecipe,
    version: JavaVersion,
    target_biome: Option<CenterBiome>,
    threads: Option<usize>,
) -> (Pass1Result<DoubleHutMatch>, Vec<DoubleHutMatch>) {
    let condition = DoubleHutCondition {
        max_spawn_dist: recipe.target_radius,
        max_afk_radius: recipe.hut_radius,
    };
    let evaluate = |seed| condition.evaluate_at(seed, recipe.target);
    let pass1 = match threads {
        Some(workers) => scan_geometry_from_with_threads(start_seed, count, workers, evaluate),
        None => scan_geometry_from(start_seed, count, evaluate),
    };
    let mut oracle = BiomeOracle::for_java_version(version);
    let confirmed = pass1
        .matches
        .iter()
        .filter_map(|first| {
            oracle.apply_seed(first.seed);
            if !oracle.matches_biome_filter(recipe.target, target_biome) {
                return None;
            }
            condition.find_at(first.seed, recipe.target, |m| {
                oracle.all_swamp(&m.hut_coords())
                    && recipe.accepts_center(&oracle, m.afk_x, m.afk_z)
            })
        })
        .collect();
    (pass1, confirmed)
}

/// Returns geometry candidates and the first fully matching contiguous quad per seed.
/// `threads` selects a dedicated pool when set and the global pool otherwise.
pub fn find_confirmed_quad_with_recipe(
    start_seed: i64,
    count: i64,
    recipe: HutSearchRecipe,
    threads: Option<usize>,
) -> (Pass1Result<QuadHutMatch>, Vec<QuadHutMatch>) {
    find_confirmed_quad_for_java(start_seed, count, recipe, JavaVersion::default(), threads)
}

/// Searches with the selected Java Overworld profile.
/// Parse the optional center biome for this profile with
/// `CenterBiome::parse_for_java_version`.
pub fn find_confirmed_quad_for_java(
    start_seed: i64,
    count: i64,
    recipe: HutSearchRecipe,
    version: JavaVersion,
    threads: Option<usize>,
) -> (Pass1Result<QuadHutMatch>, Vec<QuadHutMatch>) {
    find_confirmed_quad_with_target_biome(start_seed, count, recipe, version, None, threads)
}

/// Searches for quads with an optional biome requirement at the floored target X/Z and Y=64.
/// Parse the biome filters for the selected Java profile.
pub fn find_confirmed_quad_with_target_biome(
    start_seed: i64,
    count: i64,
    recipe: HutSearchRecipe,
    version: JavaVersion,
    target_biome: Option<CenterBiome>,
    threads: Option<usize>,
) -> (Pass1Result<QuadHutMatch>, Vec<QuadHutMatch>) {
    let condition = QuadHutCondition {
        max_spawn_dist: recipe.target_radius,
        max_afk_radius: recipe.hut_radius,
    };
    let evaluate = |seed| condition.evaluate_at(seed, recipe.target);
    let pass1 = match threads {
        Some(workers) => scan_geometry_from_with_threads(start_seed, count, workers, evaluate),
        None => scan_geometry_from(start_seed, count, evaluate),
    };
    let mut oracle = BiomeOracle::for_java_version(version);
    let confirmed = pass1
        .matches
        .iter()
        .filter_map(|first| {
            oracle.apply_seed(first.seed);
            if !oracle.matches_biome_filter(recipe.target, target_biome) {
                return None;
            }
            condition.find_at(first.seed, recipe.target, |m| {
                oracle.all_swamp(&m.hut_coords())
                    && recipe.accepts_center(&oracle, m.afk_x, m.afk_z)
            })
        })
        .collect();
    (pass1, confirmed)
}
