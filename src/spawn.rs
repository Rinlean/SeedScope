//! Java Overworld hut searches centered on a per-seed climate spawn estimate.

use crate::{
    biome::{BiomeOracle, CenterBiome, JavaVersion, NearbyBiomeFilter},
    conditions::{
        supports_search_area, DoubleHutCondition, DoubleHutMatch, QuadHutCondition, QuadHutMatch,
    },
    search::{scan_geometry_from, with_search_threads, Pass1Result},
    HutSearchRecipe, SearchFilters,
};
#[cfg(all(feature = "native", not(target_arch = "wasm32")))]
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
    find_confirmed_double_near_spawn_with_biome(start_seed, count, recipe, version, None, threads)
}

/// Finds doubles with an optional nearby biome at each estimated spawn.
pub fn find_confirmed_double_near_spawn_with_biome(
    start_seed: i64,
    count: i64,
    recipe: EstimatedSpawnRecipe,
    version: JavaVersion,
    nearby_biome: Option<NearbyBiomeFilter>,
    threads: Option<usize>,
) -> (
    Pass1Result<DoubleHutMatch>,
    Vec<EstimatedSpawnMatch<DoubleHutMatch>>,
) {
    find_confirmed_double_near_spawn_with_filters(
        start_seed,
        count,
        recipe,
        version,
        SearchFilters {
            nearby_biome,
            ..SearchFilters::default()
        },
        threads,
    )
}

/// Finds doubles with optional nearby-biome and village-count filters at each estimated spawn.
pub fn find_confirmed_double_near_spawn_with_filters(
    start_seed: i64,
    count: i64,
    recipe: EstimatedSpawnRecipe,
    version: JavaVersion,
    filters: SearchFilters,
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
        filters,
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
    find_confirmed_quad_near_spawn_with_biome(start_seed, count, recipe, version, None, threads)
}

/// Finds quads with an optional nearby biome at each estimated spawn.
pub fn find_confirmed_quad_near_spawn_with_biome(
    start_seed: i64,
    count: i64,
    recipe: EstimatedSpawnRecipe,
    version: JavaVersion,
    nearby_biome: Option<NearbyBiomeFilter>,
    threads: Option<usize>,
) -> (
    Pass1Result<QuadHutMatch>,
    Vec<EstimatedSpawnMatch<QuadHutMatch>>,
) {
    find_confirmed_quad_near_spawn_with_filters(
        start_seed,
        count,
        recipe,
        version,
        SearchFilters {
            nearby_biome,
            ..SearchFilters::default()
        },
        threads,
    )
}

/// Finds quads with optional nearby-biome and village-count filters at each estimated spawn.
pub fn find_confirmed_quad_near_spawn_with_filters(
    start_seed: i64,
    count: i64,
    recipe: EstimatedSpawnRecipe,
    version: JavaVersion,
    filters: SearchFilters,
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
        filters,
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
    filters: SearchFilters,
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
                    if let Some(village_filter) = filters.village_count {
                        if !village_filter.has_enough_candidates(seed, exact.target) {
                            return None;
                        }
                    }
                    if let Some(structure_filter) = filters.structure_count {
                        if !structure_filter.has_enough_candidates(seed, exact.target) {
                            return None;
                        }
                    }
                    if let Some(cluster_filter) = filters.structure_cluster {
                        if !cluster_filter.has_candidate_cluster(seed, exact.target) {
                            return None;
                        }
                    }
                    let hit = find_at(seed, exact, Some(&oracle))?;
                    if let Some(village_filter) = filters.village_count {
                        if !oracle.matches_village_count(seed, exact.target, village_filter) {
                            return None;
                        }
                    }
                    if let Some(structure_filter) = filters.structure_count {
                        if !oracle.matches_structure_count(seed, exact.target, structure_filter) {
                            return None;
                        }
                    }
                    if let Some(cluster_filter) = filters.structure_cluster {
                        if !oracle.matches_structure_cluster(seed, exact.target, cluster_filter) {
                            return None;
                        }
                    }
                    if let Some(filter) = filters.nearby_biome {
                        if !oracle.matches_nearby_biome(exact.target, filter) {
                            return None;
                        }
                    }
                    filters
                        .biome_diversity
                        .is_none_or(|filter| oracle.matches_biome_diversity(exact.target, filter))
                        .then_some(EstimatedSpawnMatch { target, hit })
                })
                .collect()
        };
        #[cfg(all(feature = "native", not(target_arch = "wasm32")))]
        let confirmed = {
            let workers = rayon::current_num_threads();
            if workers == 1 {
                confirm(&pass1.matches)
            } else {
                // Split uneven confirmation work while reusing one oracle per chunk.
                let chunk_size = pass1.matches.len().div_ceil(workers * 4).max(16);
                let chunks: Vec<_> = pass1.matches.par_chunks(chunk_size).map(confirm).collect();
                chunks.into_iter().flatten().collect()
            }
        };
        #[cfg(any(not(feature = "native"), target_arch = "wasm32"))]
        let confirmed = confirm(&pass1.matches);
        (pass1, confirmed)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::biome::NearbyBiomeFilter;

    #[test]
    fn nearby_biome_uses_each_estimated_spawn_and_preserves_match_order() {
        let version = JavaVersion::V1_21_4;
        let recipe = EstimatedSpawnRecipe {
            target_radius: 512.0,
            hut_radius: 128.0,
            center_biome: None,
            target_biome: None,
        };
        let biome = "birch_forest".parse().unwrap();
        let filter = NearbyBiomeFilter::new(biome, 2);
        let (_, baseline) = find_confirmed_double_near_spawn(2000, 550, recipe, version, Some(1));
        let mut oracle = BiomeOracle::for_java_version(version);
        let expected: Vec<_> = baseline
            .iter()
            .filter_map(|row| {
                oracle.apply_seed(row.hit.seed);
                let (x, z) = row.target;
                let distances = [
                    (0, 0),
                    (1, 0),
                    (-1, 0),
                    (0, 1),
                    (0, -1),
                    (2, 0),
                    (-2, 0),
                    (0, 2),
                    (0, -2),
                    (1, 1),
                    (-1, 1),
                    (1, -1),
                    (-1, -1),
                ];
                distances
                    .into_iter()
                    .any(|(dx, dz)| {
                        oracle.matches_biome_filter(
                            (f64::from(x + dx), f64::from(z + dz)),
                            Some(biome),
                        )
                    })
                    .then_some((row.hit.seed, row.target, row.hit.hut_coords()))
            })
            .collect();
        assert!(expected.iter().any(|row| row.0 == 2491));
        assert!(expected.len() < baseline.len());
        for workers in [1, 4] {
            let (_, hits) = find_confirmed_double_near_spawn_with_biome(
                2000,
                550,
                recipe,
                version,
                filter,
                Some(workers),
            );
            let actual: Vec<_> = hits
                .iter()
                .map(|row| (row.hit.seed, row.target, row.hit.hut_coords()))
                .collect();
            assert_eq!(actual, expected);
        }
    }

    #[test]
    fn nearby_biome_filters_the_estimated_quad_at_its_actual_target() {
        let version = JavaVersion::V1_21_4;
        let recipe = EstimatedSpawnRecipe {
            target_radius: 512.0,
            hut_radius: 256.0,
            center_biome: Some("swamp".parse().unwrap()),
            target_biome: None,
        };
        let mut oracle = BiomeOracle::for_java_version(version);
        oracle.apply_seed(54382);
        let (_, baseline) = find_confirmed_quad_near_spawn(54382, 1, recipe, version, Some(1));
        assert_eq!(baseline[0].target, (120, 8));
        for workers in [1, 4] {
            for name in ["forest", "swamp"] {
                let biome = name.parse().unwrap();
                let expected = [
                    (120.0, 8.0),
                    (119.0, 8.0),
                    (121.0, 8.0),
                    (120.0, 7.0),
                    (120.0, 9.0),
                ]
                .into_iter()
                .any(|point| oracle.matches_biome_filter(point, Some(biome)));
                let (_, hits) = find_confirmed_quad_near_spawn_with_biome(
                    54382,
                    1,
                    recipe,
                    version,
                    NearbyBiomeFilter::new(biome, 1),
                    Some(workers),
                );
                assert_eq!(hits.len(), usize::from(expected));
                if let Some(hit) = hits.first() {
                    assert_eq!(hit.target, baseline[0].target);
                    assert_eq!(hit.hit.huts, baseline[0].hit.huts);
                }
            }
        }
    }

    #[test]
    fn village_count_filters_estimated_spawn_around_each_seeds_estimate() {
        use crate::biome::VillageCountFilter;
        let version = JavaVersion::V1_21_4;
        let recipe = EstimatedSpawnRecipe {
            target_radius: 512.0,
            hut_radius: 128.0,
            center_biome: None,
            target_biome: None,
        };
        let (_, baseline) = find_confirmed_double_near_spawn(2000, 550, recipe, version, Some(1));
        let filter = VillageCountFilter::new(1, 512).unwrap();
        let mut oracle = BiomeOracle::for_java_version(version);
        let expected: Vec<_> = baseline
            .iter()
            .filter_map(|row| {
                oracle.apply_seed(row.hit.seed);
                let target = (f64::from(row.target.0), f64::from(row.target.1));
                oracle
                    .matches_village_count(row.hit.seed, target, filter)
                    .then_some((row.hit.seed, row.target, row.hit.hut_coords()))
            })
            .collect();
        assert!(!expected.is_empty());
        assert!(expected.len() < baseline.len());
        for workers in [1, 4] {
            let (_, hits) = find_confirmed_double_near_spawn_with_filters(
                2000,
                550,
                recipe,
                version,
                SearchFilters {
                    nearby_biome: None,
                    village_count: Some(filter),
                    structure_count: None,
                    structure_cluster: None,
                    biome_diversity: None,
                },
                Some(workers),
            );
            let actual: Vec<_> = hits
                .iter()
                .map(|row| (row.hit.seed, row.target, row.hit.hut_coords()))
                .collect();
            assert_eq!(actual, expected, "workers={workers}");
        }
    }

    #[test]
    fn biome_diversity_filters_estimated_spawn_around_each_seeds_estimate() {
        use crate::biome::BiomeDiversityFilter;
        let version = JavaVersion::V1_21_4;
        let recipe = EstimatedSpawnRecipe {
            target_radius: 512.0,
            hut_radius: 128.0,
            center_biome: None,
            target_biome: None,
        };
        let (_, baseline) = find_confirmed_double_near_spawn(2000, 550, recipe, version, Some(1));
        let filter = BiomeDiversityFilter::new(2, 32).unwrap();
        let mut oracle = BiomeOracle::for_java_version(version);
        let expected: Vec<_> = baseline
            .iter()
            .filter_map(|row| {
                oracle.apply_seed(row.hit.seed);
                let target = (f64::from(row.target.0), f64::from(row.target.1));
                oracle.matches_biome_diversity(target, filter).then_some((
                    row.hit.seed,
                    row.target,
                    row.hit.hut_coords(),
                ))
            })
            .collect();
        let origin_expected: Vec<_> = baseline
            .iter()
            .filter_map(|row| {
                oracle.apply_seed(row.hit.seed);
                oracle
                    .matches_biome_diversity((0.0, 0.0), filter)
                    .then_some((row.hit.seed, row.target, row.hit.hut_coords()))
            })
            .collect();
        assert!(!expected.is_empty());
        assert!(expected.len() < baseline.len());
        assert_ne!(
            expected, origin_expected,
            "regression requires a window where estimated spawn differs from origin"
        );
        for workers in [1, 4] {
            let (_, hits) = find_confirmed_double_near_spawn_with_filters(
                2000,
                550,
                recipe,
                version,
                SearchFilters {
                    biome_diversity: Some(filter),
                    ..SearchFilters::default()
                },
                Some(workers),
            );
            let actual: Vec<_> = hits
                .iter()
                .map(|row| (row.hit.seed, row.target, row.hit.hut_coords()))
                .collect();
            assert_eq!(actual, expected, "workers={workers}");
        }
    }

    #[test]
    fn structure_count_filters_estimated_spawn_around_each_seeds_estimate() {
        use crate::{biome::StructureCountFilter, structures::OverworldStructure};
        let version = JavaVersion::V1_21_4;
        let recipe = EstimatedSpawnRecipe {
            target_radius: 512.0,
            hut_radius: 128.0,
            center_biome: None,
            target_biome: None,
        };
        let (_, baseline) = find_confirmed_double_near_spawn(2000, 550, recipe, version, Some(1));
        let filter =
            StructureCountFilter::new(OverworldStructure::PillagerOutpost, 1, 1600).unwrap();
        let mut oracle = BiomeOracle::for_java_version(version);
        let expected: Vec<_> = baseline
            .iter()
            .filter_map(|row| {
                oracle.apply_seed(row.hit.seed);
                let target = (f64::from(row.target.0), f64::from(row.target.1));
                oracle
                    .matches_structure_count(row.hit.seed, target, filter)
                    .then_some((row.hit.seed, row.target, row.hit.hut_coords()))
            })
            .collect();
        assert!(!expected.is_empty());
        assert!(expected.len() < baseline.len());
        for workers in [1, 4] {
            let (_, hits) = find_confirmed_double_near_spawn_with_filters(
                2000,
                550,
                recipe,
                version,
                SearchFilters {
                    structure_count: Some(filter),
                    ..SearchFilters::default()
                },
                Some(workers),
            );
            let actual: Vec<_> = hits
                .iter()
                .map(|row| (row.hit.seed, row.target, row.hit.hut_coords()))
                .collect();
            assert_eq!(actual, expected, "workers={workers}");
        }
    }

    #[test]
    fn structure_cluster_filters_estimated_spawn_around_each_seeds_estimate() {
        use crate::{biome::StructureClusterFilter, structures::OverworldStructure};
        let version = JavaVersion::V1_21_4;
        let recipe = EstimatedSpawnRecipe {
            target_radius: 512.0,
            hut_radius: 128.0,
            center_biome: None,
            target_biome: None,
        };
        let (_, baseline) = find_confirmed_double_near_spawn(2000, 550, recipe, version, Some(1));
        let filter =
            StructureClusterFilter::new(OverworldStructure::Village, 2, 320, 1500).unwrap();
        let mut oracle = BiomeOracle::for_java_version(version);
        let expected: Vec<_> = baseline
            .iter()
            .filter_map(|row| {
                oracle.apply_seed(row.hit.seed);
                let target = (f64::from(row.target.0), f64::from(row.target.1));
                oracle
                    .matches_structure_cluster(row.hit.seed, target, filter)
                    .then_some((row.hit.seed, row.target, row.hit.hut_coords()))
            })
            .collect();
        assert!(!expected.is_empty());
        assert!(expected.len() < baseline.len());
        for workers in [1, 4] {
            let (_, hits) = find_confirmed_double_near_spawn_with_filters(
                2000,
                550,
                recipe,
                version,
                SearchFilters {
                    structure_cluster: Some(filter),
                    ..SearchFilters::default()
                },
                Some(workers),
            );
            let actual: Vec<_> = hits
                .iter()
                .map(|row| (row.hit.seed, row.target, row.hit.hut_coords()))
                .collect();
            assert_eq!(actual, expected, "workers={workers}");
        }
    }
}
