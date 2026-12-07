// Exposes the public API of the library

pub mod biome;
pub mod conditions;
pub mod jobs;
pub mod placement;
pub mod rng;
pub mod search;
#[cfg(all(feature = "native", not(target_arch = "wasm32")))]
pub mod server;
pub mod spawn;
pub mod structures;
pub mod wasm_abi;

use biome::{
    BiomeDiversityFilter, BiomeOracle, CenterBiome, JavaVersion, NearbyBiomeFilter,
    StructureClusterFilter, StructureCountFilter, VillageCountFilter,
};
use conditions::{DoubleHutCondition, DoubleHutMatch, QuadHutCondition, QuadHutMatch};
use search::{scan_geometry_from, scan_geometry_from_with_threads, Pass1Result};

/// Optional post-cluster filters evaluated around the resolved Overworld target.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SearchFilters {
    pub nearby_biome: Option<NearbyBiomeFilter>,
    pub village_count: Option<VillageCountFilter>,
    pub structure_count: Option<StructureCountFilter>,
    pub structure_cluster: Option<StructureClusterFilter>,
    pub biome_diversity: Option<BiomeDiversityFilter>,
}

impl SearchFilters {
    pub fn supports_target(self, target: (f64, f64)) -> bool {
        self.nearby_biome
            .is_none_or(|filter| filter.supports_target(target))
            && self
                .village_count
                .is_none_or(|filter| filter.supports_target(target))
            && self
                .structure_count
                .is_none_or(|filter| filter.supports_target(target))
            && self
                .structure_cluster
                .is_none_or(|filter| filter.supports_target(target))
            && self
                .biome_diversity
                .is_none_or(|filter| filter.supports_target(target))
    }
}

#[cfg(test)]
mod nearby_biome_tests {
    use super::*;
    use crate::biome::NearbyBiomeFilter;

    #[test]
    fn nearby_biome_filters_fixed_double_and_quad_after_confirmation() {
        for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
            let plains = CenterBiome::parse_for_java_version("plains", version).unwrap();
            let swamp = CenterBiome::parse_for_java_version("swamp", version).unwrap();
            let double = HutSearchRecipe {
                target: (4000.0, 3920.0),
                target_radius: 16.0,
                center_biome: Some(swamp),
                ..HutSearchRecipe::default()
            };
            for (radius, expected) in [(84, 0), (85, 1)] {
                let filter = NearbyBiomeFilter::new(plains, radius);
                let (geometry, hits) = find_confirmed_double_with_biome_filters(
                    257,
                    1,
                    double,
                    version,
                    Some(swamp),
                    filter,
                    Some(1),
                );
                assert_eq!(geometry.seeds_scanned, 1);
                assert_eq!(hits.len(), expected);
                if let Some(hit) = hits.first() {
                    assert_eq!(hit.hut_coords(), [(3880.0, 3912.0), (4120.0, 3928.0)]);
                }
            }
            let quad = HutSearchRecipe {
                target: (-184.5, 364.25),
                target_radius: 120.0,
                hut_radius: 256.0,
                center_biome: Some(swamp),
            };
            let (_, hits) = find_confirmed_quad_with_biome_filters(
                54382,
                1,
                quad,
                version,
                None,
                NearbyBiomeFilter::new(plains, 1),
                Some(1),
            );
            assert_eq!(hits.len(), 1);
            assert_eq!((hits[0].afk_x, hits[0].afk_z), (-68.0, 380.0));
        }
    }
}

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
    find_confirmed_double_with_biome_filters(
        start_seed,
        count,
        recipe,
        version,
        target_biome,
        None,
        threads,
    )
}

/// Finds doubles satisfying all biome conditions. An unsupported nearby area scans no seeds.
pub fn find_confirmed_double_with_biome_filters(
    start_seed: i64,
    count: i64,
    recipe: HutSearchRecipe,
    version: JavaVersion,
    target_biome: Option<CenterBiome>,
    nearby_biome: Option<NearbyBiomeFilter>,
    threads: Option<usize>,
) -> (Pass1Result<DoubleHutMatch>, Vec<DoubleHutMatch>) {
    find_confirmed_double_with_filters(
        start_seed,
        count,
        recipe,
        version,
        target_biome,
        SearchFilters {
            nearby_biome,
            ..SearchFilters::default()
        },
        threads,
    )
}

/// Finds doubles satisfying all biome and structure-count filters. An unsupported filter area scans no seeds.
pub fn find_confirmed_double_with_filters(
    start_seed: i64,
    count: i64,
    recipe: HutSearchRecipe,
    version: JavaVersion,
    target_biome: Option<CenterBiome>,
    filters: SearchFilters,
    threads: Option<usize>,
) -> (Pass1Result<DoubleHutMatch>, Vec<DoubleHutMatch>) {
    let count = if filters.supports_target(recipe.target) {
        count
    } else {
        0
    };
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
            if let Some(village_filter) = filters.village_count {
                if !village_filter.has_enough_candidates(first.seed, recipe.target) {
                    return None;
                }
            }
            if let Some(structure_filter) = filters.structure_count {
                if !structure_filter.has_enough_candidates(first.seed, recipe.target) {
                    return None;
                }
            }
            if let Some(cluster_filter) = filters.structure_cluster {
                if !cluster_filter.has_candidate_cluster(first.seed, recipe.target) {
                    return None;
                }
            }
            oracle.apply_seed(first.seed);
            if !oracle.matches_biome_filter(recipe.target, target_biome) {
                return None;
            }
            let hit = condition.find_at(first.seed, recipe.target, |m| {
                oracle.all_swamp(&m.hut_coords())
                    && recipe.accepts_center(&oracle, m.afk_x, m.afk_z)
            })?;
            if let Some(village_filter) = filters.village_count {
                if !oracle.matches_village_count(first.seed, recipe.target, village_filter) {
                    return None;
                }
            }
            if let Some(structure_filter) = filters.structure_count {
                if !oracle.matches_structure_count(first.seed, recipe.target, structure_filter) {
                    return None;
                }
            }
            if let Some(cluster_filter) = filters.structure_cluster {
                if !oracle.matches_structure_cluster(first.seed, recipe.target, cluster_filter) {
                    return None;
                }
            }
            if let Some(filter) = filters.nearby_biome {
                if !oracle.matches_nearby_biome(recipe.target, filter) {
                    return None;
                }
            }
            filters
                .biome_diversity
                .is_none_or(|filter| oracle.matches_biome_diversity(recipe.target, filter))
                .then_some(hit)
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
    find_confirmed_quad_with_biome_filters(
        start_seed,
        count,
        recipe,
        version,
        target_biome,
        None,
        threads,
    )
}

/// Finds quads satisfying all biome conditions. An unsupported nearby area scans no seeds.
pub fn find_confirmed_quad_with_biome_filters(
    start_seed: i64,
    count: i64,
    recipe: HutSearchRecipe,
    version: JavaVersion,
    target_biome: Option<CenterBiome>,
    nearby_biome: Option<NearbyBiomeFilter>,
    threads: Option<usize>,
) -> (Pass1Result<QuadHutMatch>, Vec<QuadHutMatch>) {
    find_confirmed_quad_with_filters(
        start_seed,
        count,
        recipe,
        version,
        target_biome,
        SearchFilters {
            nearby_biome,
            ..SearchFilters::default()
        },
        threads,
    )
}

/// Finds quads satisfying all biome and structure-count filters. An unsupported filter area scans no seeds.
pub fn find_confirmed_quad_with_filters(
    start_seed: i64,
    count: i64,
    recipe: HutSearchRecipe,
    version: JavaVersion,
    target_biome: Option<CenterBiome>,
    filters: SearchFilters,
    threads: Option<usize>,
) -> (Pass1Result<QuadHutMatch>, Vec<QuadHutMatch>) {
    let count = if filters.supports_target(recipe.target) {
        count
    } else {
        0
    };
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
            if let Some(village_filter) = filters.village_count {
                if !village_filter.has_enough_candidates(first.seed, recipe.target) {
                    return None;
                }
            }
            if let Some(structure_filter) = filters.structure_count {
                if !structure_filter.has_enough_candidates(first.seed, recipe.target) {
                    return None;
                }
            }
            if let Some(cluster_filter) = filters.structure_cluster {
                if !cluster_filter.has_candidate_cluster(first.seed, recipe.target) {
                    return None;
                }
            }
            oracle.apply_seed(first.seed);
            if !oracle.matches_biome_filter(recipe.target, target_biome) {
                return None;
            }
            let hit = condition.find_at(first.seed, recipe.target, |m| {
                oracle.all_swamp(&m.hut_coords())
                    && recipe.accepts_center(&oracle, m.afk_x, m.afk_z)
            })?;
            if let Some(village_filter) = filters.village_count {
                if !oracle.matches_village_count(first.seed, recipe.target, village_filter) {
                    return None;
                }
            }
            if let Some(structure_filter) = filters.structure_count {
                if !oracle.matches_structure_count(first.seed, recipe.target, structure_filter) {
                    return None;
                }
            }
            if let Some(cluster_filter) = filters.structure_cluster {
                if !oracle.matches_structure_cluster(first.seed, recipe.target, cluster_filter) {
                    return None;
                }
            }
            if let Some(filter) = filters.nearby_biome {
                if !oracle.matches_nearby_biome(recipe.target, filter) {
                    return None;
                }
            }
            filters
                .biome_diversity
                .is_none_or(|filter| oracle.matches_biome_diversity(recipe.target, filter))
                .then_some(hit)
        })
        .collect();
    (pass1, confirmed)
}
