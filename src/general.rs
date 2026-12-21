//! Direct searches without a hut placement gate.
use crate::{
    biome::{BiomeOracle, CenterBiome, JavaVersion},
    search::{last_seed, with_search_threads},
    SearchFilters,
};
#[cfg(all(feature = "native", not(target_arch = "wasm32")))]
use rayon::prelude::*;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GeneralRecipe {
    /// Fixed Overworld coordinates, or None for a per-seed spawn estimate.
    pub target: Option<(f64, f64)>,
    pub target_biome: Option<CenterBiome>,
}

impl GeneralRecipe {
    pub fn is_supported(self, filters: SearchFilters) -> bool {
        crate::validate_conditions(
            &filters.conditions(self.target_biome),
            self.target,
            true,
            JavaVersion::default(),
        )
        .is_ok()
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GeneralMatch {
    pub seed: i64,
    pub target: (f64, f64),
}

/// Scan a bounded batch in signed seed order. Invalid inputs yield no matches.
pub fn find_general(
    start_seed: i64,
    count: i64,
    recipe: GeneralRecipe,
    version: JavaVersion,
    filters: SearchFilters,
    threads: Option<usize>,
) -> Vec<GeneralMatch> {
    find_general_with_conditions(
        start_seed,
        count,
        GeneralRecipe {
            target_biome: None,
            ..recipe
        },
        version,
        &filters.conditions(recipe.target_biome),
        threads,
    )
}
pub fn find_general_with_conditions(
    start_seed: i64,
    count: i64,
    recipe: GeneralRecipe,
    version: JavaVersion,
    rows: &[crate::Condition],
    threads: Option<usize>,
) -> Vec<GeneralMatch> {
    if recipe.target_biome.is_some()
        || crate::validate_conditions(rows, recipe.target, true, version).is_err()
        || last_seed(start_seed, count).is_none()
    {
        return Vec::new();
    }
    let evaluate = |oracle: &mut BiomeOracle, offset: i64| {
        let seed = start_seed + offset;
        let possible = match recipe.target {
            Some(t) => crate::recipe::candidates(rows, seed, t, version),
            None => crate::spawn::afk_candidates(rows, seed),
        };
        if !possible {
            return None;
        }
        oracle.apply_seed(seed);
        let target = recipe.target.unwrap_or_else(|| {
            let (x, z) = oracle.estimate_spawn();
            (f64::from(x), f64::from(z))
        });
        crate::recipe::matches(rows, oracle, seed, target).then_some(GeneralMatch { seed, target })
    };
    with_search_threads(threads, || {
        #[cfg(all(feature = "native", not(target_arch = "wasm32")))]
        {
            (0..count)
                .into_par_iter()
                .map_init(|| BiomeOracle::for_java_version(version), evaluate)
                .flatten()
                .collect()
        }
        #[cfg(any(not(feature = "native"), target_arch = "wasm32"))]
        {
            let mut oracle = BiomeOracle::for_java_version(version);
            (0..count)
                .filter_map(|offset| evaluate(&mut oracle, offset))
                .collect()
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::biome::{
        BiomeDiversityFilter, NearbyBiomeFilter, StructureClusterFilter, StructureCountFilter,
        StructureMapRequest, VillageCountFilter,
    };
    use crate::structures::OverworldStructure::Village;

    const VERSIONS: [JavaVersion; 2] = [JavaVersion::V1_21_1, JavaVersion::V1_21_4];

    #[test]
    fn spawn_villages_match_independent_map_pins_without_huts() {
        let recipe = GeneralRecipe {
            target: None,
            target_biome: None,
        };
        let filters = SearchFilters {
            village_count: VillageCountFilter::new(1, 1024),
            ..Default::default()
        };
        for version in VERSIONS {
            let mut oracle = BiomeOracle::for_java_version(version);
            let expected: Vec<_> = (0..8)
                .filter_map(|seed| {
                    oracle.apply_seed(seed);
                    let (x, z) = oracle.estimate_spawn();
                    let pins = oracle.sample_structures(
                        seed,
                        StructureMapRequest::new(
                            StructureMapRequest::mask_for(Village),
                            x - 1024,
                            x + 1024,
                            z - 1024,
                            z + 1024,
                        )
                        .unwrap(),
                    );
                    pins.iter()
                        .any(|pin| (pin.x - x).pow(2) + (pin.z - z).pow(2) <= 1024 * 1024)
                        .then_some(GeneralMatch {
                            seed,
                            target: (x.into(), z.into()),
                        })
                })
                .collect();
            assert!(!expected.is_empty());
            let (_, huts) = crate::spawn::find_confirmed_double_near_spawn(
                0,
                8,
                crate::spawn::EstimatedSpawnRecipe {
                    target_radius: 512.,
                    hut_radius: 128.,
                    center_biome: None,
                    target_biome: None,
                },
                version,
                Some(1),
            );
            assert!(huts.is_empty());
            for threads in [1, 3] {
                assert_eq!(
                    find_general(0, 8, recipe, version, filters.clone(), Some(threads)),
                    expected
                );
            }
        }
    }

    #[test]
    fn projected_target_and_conjunction() {
        let target = (4000., 3920.);
        for version in VERSIONS {
            let swamp = CenterBiome::parse_for_java_version("swamp", version).unwrap();
            let plains = CenterBiome::parse_for_java_version("plains", version).unwrap();
            let recipe = GeneralRecipe {
                target: Some(target),
                target_biome: Some(swamp),
            };
            let mut oracle = BiomeOracle::for_java_version(version);
            oracle.apply_seed(257);
            assert!(oracle.matches_biome_filter(target, Some(swamp)));
            for (radius, expected) in [(84, false), (85, true)] {
                let filters = SearchFilters {
                    nearby_biome: NearbyBiomeFilter::new(plains, radius),
                    biome_diversity: BiomeDiversityFilter::new(2, 85),
                    ..Default::default()
                };
                assert_eq!(
                    find_general(257, 1, recipe, version, filters, Some(1)).len(),
                    usize::from(expected)
                );
            }
            assert_eq!(
                find_general(257, 1, recipe, version, SearchFilters::default(), Some(1))[0].target,
                target
            );
        }
    }

    #[test]
    fn structure_filters_and_signed_endpoints() {
        let recipe = GeneralRecipe {
            target: Some((0., 0.)),
            target_biome: None,
        };
        assert!(!recipe.is_supported(SearchFilters::default()));
        for version in VERSIONS {
            let filters = SearchFilters {
                structure_count: StructureCountFilter::new(Village, 1, 256),
                ..Default::default()
            };
            let seed = -9_007_199_254_754_573;
            assert_eq!(
                find_general(seed, 1, recipe, version, filters, Some(1))[0].seed,
                seed
            );
            let clustered = SearchFilters {
                structure_cluster: StructureClusterFilter::new(Village, 2, 1024, 1024),
                ..Default::default()
            };
            assert_eq!(
                find_general(71, 1, recipe, version, clustered, Some(1))[0].seed,
                71
            );
            let dense = SearchFilters {
                village_count: VillageCountFilter::new(1, 4096),
                ..Default::default()
            };
            for seed in [i64::MIN, i64::MAX] {
                assert_eq!(
                    find_general(seed, 1, recipe, version, dense.clone(), Some(1))[0].seed,
                    seed
                );
            }
            assert!(find_general(i64::MAX, 2, recipe, version, dense, Some(1)).is_empty());
        }
    }
}
