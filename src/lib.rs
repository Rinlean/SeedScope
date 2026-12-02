// Exposes the public API of the library

pub mod biome;
pub mod conditions;
pub mod placement;
pub mod rng;
pub mod search;
pub mod server;
pub mod structures;

use biome::BiomeOracle;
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

/// Double-hut convenience wrapper.
pub fn find_confirmed_double(count: i64) -> (Pass1Result<DoubleHutMatch>, Vec<DoubleHutMatch>) {
    find_confirmed_double_from(0, count)
}

pub fn find_confirmed_double_from(
    start_seed: i64,
    count: i64,
) -> (Pass1Result<DoubleHutMatch>, Vec<DoubleHutMatch>) {
    search_double(start_seed, count, DOUBLE_HUT_CONDITION, None)
}

/// Quad-hut convenience wrapper.
pub fn find_confirmed_quad(count: i64) -> (Pass1Result<QuadHutMatch>, Vec<QuadHutMatch>) {
    find_confirmed_quad_from(0, count)
}

pub fn find_confirmed_quad_from(
    start_seed: i64,
    count: i64,
) -> (Pass1Result<QuadHutMatch>, Vec<QuadHutMatch>) {
    search_quad(start_seed, count, QUAD_HUT_CONDITION, None)
}

pub fn find_confirmed_double_with_limits(
    start_seed: i64,
    count: i64,
    spawn_radius: f64,
    hut_radius: f64,
) -> (Pass1Result<DoubleHutMatch>, Vec<DoubleHutMatch>) {
    let condition = DoubleHutCondition {
        max_spawn_dist: spawn_radius,
        max_afk_radius: hut_radius,
    };
    search_double(start_seed, count, condition, None)
}

pub fn find_confirmed_quad_with_limits(
    start_seed: i64,
    count: i64,
    spawn_radius: f64,
    hut_radius: f64,
) -> (Pass1Result<QuadHutMatch>, Vec<QuadHutMatch>) {
    let condition = QuadHutCondition {
        max_spawn_dist: spawn_radius,
        max_afk_radius: hut_radius,
    };
    search_quad(start_seed, count, condition, None)
}

pub fn find_confirmed_double_with_limits_and_threads(
    start_seed: i64,
    count: i64,
    spawn_radius: f64,
    hut_radius: f64,
    threads: usize,
) -> (Pass1Result<DoubleHutMatch>, Vec<DoubleHutMatch>) {
    let condition = DoubleHutCondition {
        max_spawn_dist: spawn_radius,
        max_afk_radius: hut_radius,
    };
    search_double(start_seed, count, condition, Some(threads))
}

pub fn find_confirmed_quad_with_limits_and_threads(
    start_seed: i64,
    count: i64,
    spawn_radius: f64,
    hut_radius: f64,
    threads: usize,
) -> (Pass1Result<QuadHutMatch>, Vec<QuadHutMatch>) {
    let condition = QuadHutCondition {
        max_spawn_dist: spawn_radius,
        max_afk_radius: hut_radius,
    };
    search_quad(start_seed, count, condition, Some(threads))
}

fn search_double(
    start_seed: i64,
    count: i64,
    condition: DoubleHutCondition,
    threads: Option<usize>,
) -> (Pass1Result<DoubleHutMatch>, Vec<DoubleHutMatch>) {
    let evaluate = |seed| condition.evaluate(seed);
    let pass1 = match threads {
        Some(workers) => scan_geometry_from_with_threads(start_seed, count, workers, evaluate),
        None => scan_geometry_from(start_seed, count, evaluate),
    };
    let mut oracle = BiomeOracle::new();
    let confirmed = pass1
        .matches
        .iter()
        .filter_map(|first| {
            oracle.apply_seed(first.seed);
            condition.find_at(first.seed, (0.0, 0.0), |m| {
                oracle.all_swamp(&m.hut_coords())
            })
        })
        .collect();
    (pass1, confirmed)
}

fn search_quad(
    start_seed: i64,
    count: i64,
    condition: QuadHutCondition,
    threads: Option<usize>,
) -> (Pass1Result<QuadHutMatch>, Vec<QuadHutMatch>) {
    let evaluate = |seed| condition.evaluate(seed);
    let pass1 = match threads {
        Some(workers) => scan_geometry_from_with_threads(start_seed, count, workers, evaluate),
        None => scan_geometry_from(start_seed, count, evaluate),
    };
    let mut oracle = BiomeOracle::new();
    let confirmed = pass1
        .matches
        .iter()
        .filter_map(|first| {
            oracle.apply_seed(first.seed);
            condition.find_at(first.seed, (0.0, 0.0), |m| {
                oracle.all_swamp(&m.hut_coords())
            })
        })
        .collect();
    (pass1, confirmed)
}
