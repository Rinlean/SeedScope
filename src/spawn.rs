//! Java Overworld hut searches centered on a per-seed climate spawn estimate.

use crate::{
    biome::{BiomeOracle, CenterBiome, JavaVersion},
    conditions::{
        supports_search_area, DoubleHutCondition, DoubleHutMatch, QuadHutCondition, QuadHutMatch,
    },
    search::{scan_geometry_from, with_search_threads, Pass1Result},
    HutSearchRecipe,
};
use rayon::prelude::*;
use std::time::Duration;

// Cubiomes searches 2048 blocks, then 512 more, then snaps up to 8 blocks per axis.
const SPAWN_BOUND: f64 = 2576.0;
const ORIGIN: (f64, f64) = (0.0, 0.0);

/// Block-space geometry and optional biome filters for an estimated-spawn search.
#[derive(Clone, Copy, Debug)]
pub struct EstimatedSpawnRecipe {
    pub target_radius: f64,
    pub hut_radius: f64,
    pub center_biome: Option<CenterBiome>,
    /// Samples the estimated spawn block at Y=64 for each seed.
    pub target_biome: Option<CenterBiome>,
}

impl EstimatedSpawnRecipe {
    /// Checks that the radii are positive and the widened area fits signed block coordinates.
    pub fn is_supported(&self) -> bool {
        self.target_radius > 0.0
            && supports_search_area(ORIGIN, self.target_radius + SPAWN_BOUND, self.hut_radius)
    }
}

#[derive(Debug)]
pub struct EstimatedSpawnMatch<M> {
    /// Block X and Z evaluated for this seed.
    pub target: (i32, i32),
    pub hit: M,
}

/// Returns the widened geometry pass and the first confirmed double per estimated target.
/// An unsupported recipe returns empty results without scanning seeds.
pub fn find_confirmed_double_near_spawn(
    start_seed: i64,
    count: i64,
    recipe: EstimatedSpawnRecipe,
    version: JavaVersion,
    threads: Option<usize>,
) -> (
    Pass1Result<DoubleHutMatch>,
    Vec<EstimatedSpawnMatch<DoubleHutMatch>>,
) {
    find_near_spawn(
        start_seed,
        count,
        recipe,
        version,
        threads,
        |hit: &DoubleHutMatch| hit.seed,
        |seed, recipe, oracle| {
            DoubleHutCondition {
                max_spawn_dist: recipe.target_radius,
                max_afk_radius: recipe.hut_radius,
            }
            .find_at(seed, recipe.target, |hit| {
                oracle.is_none_or(|oracle| {
                    oracle.all_swamp(&hit.hut_coords())
                        && recipe.accepts_center(oracle, hit.afk_x, hit.afk_z)
                })
            })
        },
    )
}

/// Returns the widened geometry pass and the first confirmed quad per estimated target.
/// An unsupported recipe returns empty results without scanning seeds.
pub fn find_confirmed_quad_near_spawn(
    start_seed: i64,
    count: i64,
    recipe: EstimatedSpawnRecipe,
    version: JavaVersion,
    threads: Option<usize>,
) -> (
    Pass1Result<QuadHutMatch>,
    Vec<EstimatedSpawnMatch<QuadHutMatch>>,
) {
    find_near_spawn(
        start_seed,
        count,
        recipe,
        version,
        threads,
        |hit: &QuadHutMatch| hit.seed,
        |seed, recipe, oracle| {
            QuadHutCondition {
                max_spawn_dist: recipe.target_radius,
                max_afk_radius: recipe.hut_radius,
            }
            .find_at(seed, recipe.target, |hit| {
                oracle.is_none_or(|oracle| {
                    oracle.all_swamp(&hit.huts)
                        && recipe.accepts_center(oracle, hit.afk_x, hit.afk_z)
                })
            })
        },
    )
}

fn find_near_spawn<M: Send + Sync>(
    start_seed: i64,
    count: i64,
    recipe: EstimatedSpawnRecipe,
    version: JavaVersion,
    threads: Option<usize>,
    seed_of: impl Fn(&M) -> i64 + Send + Sync,
    find_at: impl Fn(i64, HutSearchRecipe, Option<&BiomeOracle>) -> Option<M> + Sync + Send,
) -> (Pass1Result<M>, Vec<EstimatedSpawnMatch<M>>) {
    if !recipe.is_supported() {
        return (
            Pass1Result {
                matches: Vec::new(),
                seeds_scanned: 0,
                elapsed: Duration::ZERO,
            },
            Vec::new(),
        );
    }

    let wide = HutSearchRecipe {
        target: ORIGIN,
        target_radius: recipe.target_radius + SPAWN_BOUND,
        hut_radius: recipe.hut_radius,
        center_biome: recipe.center_biome,
    };
    with_search_threads(threads, || {
        let pass1 = scan_geometry_from(start_seed, count, |seed| find_at(seed, wide, None));
        let confirm = |candidates: &[M]| -> Vec<_> {
            let mut oracle = BiomeOracle::for_java_version(version);
            candidates
                .iter()
                .filter_map(|first| {
                    let seed = seed_of(first);
                    oracle.apply_seed(seed);
                    // By the triangle inequality, every exact cluster is inside the wide scan.
                    find_at(seed, wide, Some(&oracle))?;
                    let target = oracle.estimate_spawn();
                    let exact = HutSearchRecipe {
                        target: (f64::from(target.0), f64::from(target.1)),
                        target_radius: recipe.target_radius,
                        ..wide
                    };
                    if !oracle.matches_biome_filter(exact.target, recipe.target_biome) {
                        return None;
                    }
                    let hit = find_at(seed, exact, Some(&oracle))?;
                    Some(EstimatedSpawnMatch { target, hit })
                })
                .collect()
        };
        let workers = rayon::current_num_threads();
        let confirmed = if workers == 1 {
            confirm(&pass1.matches)
        } else {
            // Split uneven confirmation work while reusing one oracle per chunk.
            let chunk_size = pass1.matches.len().div_ceil(workers * 4).max(16);
            let chunks: Vec<_> = pass1.matches.par_chunks(chunk_size).map(confirm).collect();
            chunks.into_iter().flatten().collect()
        };
        (pass1, confirmed)
    })
}
