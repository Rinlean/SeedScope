//! Verifies output against seeds with known structure locations.
//!
//! See java-1.21.1.md and java-1.21.4.md for the vanilla structure-start evidence.

mod recipe;

use mc_seed_finder::conditions::DoubleHutCondition;
use mc_seed_finder::DOUBLE_HUT_CONDITION;

#[test]
fn seed_2120_is_a_geometric_double_hut_match() {
    let m = DOUBLE_HUT_CONDITION
        .evaluate(2120)
        .expect("seed 2120 is a known geometric double-hut match — Pass 1 regressed");

    assert_eq!(
        m.hut1,
        (-200.0, -392.0),
        "hut1 position drifted — check the salt/spacing constants"
    );
    assert_eq!(
        m.hut2,
        (8.0, -328.0),
        "hut2 position drifted — check the salt/spacing constants"
    );
    assert_eq!(m.afk_x, -96.0);
    assert_eq!(m.afk_z, -360.0);
}

/// Sanity check that the radius threshold is actually being applied, not
/// just decorative: seed 2120's match has a real spread between its huts
/// and the AFK spot, so a 1-block radius must reject it.
#[test]
fn tighter_radius_rejects_seed_2120() {
    let tight = DoubleHutCondition {
        max_spawn_dist: 512.0,
        max_afk_radius: 1.0,
    };
    assert!(tight.evaluate(2120).is_none());
}
use mc_seed_finder::{
    biome::{BiomeOracle, JavaVersion, StructureCountFilter, VillageCountFilter},
    placement::{chunk_to_block_center, get_structure_chunk},
    structures::{OverworldStructure, IGLOO, PILLAGER_OUTPOST, SWAMP_HUT, VILLAGE},
    HutSearchRecipe, SearchFilters,
};

#[test]
fn native_placement_and_viability_match_both_vanilla_profiles() {
    // Both vanilla releases produced identical candidates and start outcomes.
    let fixtures = [
        (2120, (-1, -1), (-13, -25), true),
        (2120, (0, -1), (0, -21), true),
        (2120, (-1, 0), (-32, 2), false),
        (54382, (-1, 0), (-12, 10), true),
        (54382, (-1, 1), (-12, 36), true),
        (54382, (0, 0), (4, 10), true),
        (54382, (0, 1), (1, 37), true),
        (257, (7, 7), (242, 244), true),
        (257, (8, 7), (257, 245), true),
        (-9_007_199_254_754_573, (-1, -1), (-9, -29), true),
        (-9_007_199_254_754_573, (0, -1), (5, -27), true),
    ];
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let mut oracle = BiomeOracle::for_java_version(version);
        for (seed, (rx, rz), chunk, present) in fixtures {
            assert_eq!(
                get_structure_chunk(seed, rx, rz, &SWAMP_HUT),
                chunk,
                "seed {seed}, region ({rx}, {rz})"
            );
            let center = chunk_to_block_center(chunk.0, chunk.1);
            assert_eq!(
                oracle.check_all_swamp(seed, &[center]),
                present,
                "Java {version}, seed {seed}, chunk {chunk:?}"
            );
        }
    }
}

#[test]
fn native_village_placement_and_viability_match_both_vanilla_profiles() {
    // Verified against Mojang Java 1.21.1 and 1.21.4 server jars (--villages).
    let fixtures = [
        (0, (1, 1), (38, 45), true),
        (0, (0, 1), (17, 59), true),
        (0, (0, 0), (15, 2), false),
        (2120, (-1, -1), (-29, -18), true),
        (2120, (0, 0), (14, 19), false),
        (6, (-2, -1), (-43, -28), false),
        (71, (0, -2), (25, -60), true),
        (71, (0, -1), (25, -19), true),
        (71, (1, -1), (55, -12), true),
        (71, (1, 0), (37, 5), true),
        (71, (-2, 0), (-61, 4), true),
        (54382, (0, -1), (23, -21), true),
        (54382, (0, 1), (22, 47), true),
        (54382, (-2, -1), (-62, -21), false),
        (257, (7, 5), (260, 189), true),
        (-9_007_199_254_754_573, (-1, 0), (-11, 9), true),
    ];
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let mut oracle = BiomeOracle::for_java_version(version);
        for (seed, (rx, rz), chunk, present) in fixtures {
            assert_eq!(
                get_structure_chunk(seed, rx, rz, &VILLAGE),
                chunk,
                "seed {seed}, region ({rx}, {rz})"
            );
            assert_eq!(
                oracle.is_village_viable(seed, chunk.0, chunk.1),
                present,
                "Java {version}, seed {seed}, chunk {chunk:?}"
            );
        }
    }
}

#[test]
fn village_count_filters_double_quad_and_spawn_without_changing_cluster_order() {
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        // Seed 2120 at target (24, -280): confirmed village (-456, -280) at exact distance 480.
        let recipe_2120 = HutSearchRecipe {
            target: (24.0, -280.0),
            target_radius: 512.0,
            hut_radius: 128.0,
            center_biome: None,
        };
        for (radius, expected) in [(479, 0), (480, 1)] {
            let filters = SearchFilters {
                village_count: VillageCountFilter::new(1, radius),
                ..SearchFilters::default()
            };
            let (_, hits) = mc_seed_finder::find_confirmed_double_with_filters(
                2120,
                1,
                recipe_2120,
                version,
                None,
                filters,
                Some(1),
            );
            assert_eq!(hits.len(), expected, "Java {version} radius {radius}");
            if let Some(hit) = hits.first() {
                assert_eq!(hit.hut_coords(), [(-200.0, -392.0), (8.0, -328.0)]);
            }
        }

        // Seed 257 at (4000, 3920): meadow village at (4168, 3032), d^2 = 816,768 (903..904).
        let recipe_257 = HutSearchRecipe {
            target: (4000.0, 3920.0),
            target_radius: 16.0,
            hut_radius: 128.0,
            center_biome: None,
        };
        for (radius, expected) in [(903, 0), (904, 1)] {
            let filters = SearchFilters {
                village_count: VillageCountFilter::new(1, radius),
                ..SearchFilters::default()
            };
            let (_, hits) = mc_seed_finder::find_confirmed_double_with_filters(
                257,
                1,
                recipe_257,
                version,
                None,
                filters,
                Some(1),
            );
            assert_eq!(
                hits.len(),
                expected,
                "Java {version} seed 257 radius {radius}"
            );
        }

        // Seed 54382 quad at origin: 2 confirmed villages in r=1024.
        let recipe_54382 = HutSearchRecipe {
            target: (0.0, 0.0),
            target_radius: 512.0,
            hut_radius: 256.0,
            center_biome: None,
        };
        for (min_count, expected) in [(2, 1), (3, 0)] {
            let filters = SearchFilters {
                village_count: VillageCountFilter::new(min_count, 1024),
                ..SearchFilters::default()
            };
            let (_, hits) = mc_seed_finder::find_confirmed_quad_with_filters(
                54382,
                1,
                recipe_54382,
                version,
                None,
                filters,
                Some(1),
            );
            assert_eq!(hits.len(), expected, "Java {version} quad min {min_count}");
        }
    }
}

#[test]
fn native_igloo_and_outpost_placement_and_viability_match_both_vanilla_profiles() {
    // Verified against Mojang Java 1.21.1 and 1.21.4 server jars (--structure-set igloos).
    let igloo_fixtures = [
        (71, (-1, 0), (-9, 5), true),
        (71, (0, -2), (13, -49), true),
        (71, (0, -1), (13, -9), true), // y=62 below sea level; IglooStructure has no terrain gate
        (71, (0, 0), (14, 6), true),
        (71, (1, -1), (38, -24), true),
        (71, (-1, -1), (-29, -10), false),
        (1, (-2, -2), (-55, -64), true),
        (2, (0, -1), (18, -23), true),
        (30, (1, 2), (48, 69), true),     // snowy_slopes
        (56, (-1, -1), (-11, -11), true), // snowy_slopes
        (2120, (1, 3), (40, 112), true),
        (2120, (0, 0), (11, 8), false),
    ];

    // Verified against Mojang Java 1.21.1 and 1.21.4 server jars (--structure-set pillager_outposts).
    // Covers standard biomes, mountain biomes, 1/5 legacy_type_1 frequency rejections,
    // 10-chunk village exclusion zones (both viable and non-viable village chunks), and 64-bit seeds.
    let outpost_fixtures = [
        (0, (1, 3), (36, 103), true),
        (0, (-2, 1), (-59, 49), false), // frequency rejected (plains)
        (0, (-2, 2), (-51, 70), false), // frequency rejected (savanna)
        (0, (0, 3), (4, 116), false),   // excluded by non-viable village candidate
        (0, (1, 2), (52, 64), false),   // excluded by non-viable village candidate
        (0, (0, 0), (20, 12), false),
        (2, (-3, -3), (-75, -96), false),
        (2, (-2, 3), (-61, 117), false), // excluded by viable village candidate
        (2, (2, -1), (69, -25), false),  // excluded by viable village candidate
        (2120, (-3, 1), (-77, 46), true),
        (2120, (-2, 2), (-51, 78), true), // meadow
        (2120, (2, 2), (82, 75), true),
        (2120, (0, 0), (13, 20), false),
        (257, (1, 1), (33, 54), true),
        (257, (8, 8), (264, 264), true),
        (257, (9, 5), (297, 173), true),
        (257, (0, 0), (9, 17), false),
        (71, (-1, -3), (-13, -88), true),
        (71, (2, 0), (65, 5), true),
        (71, (-1, -1), (-31, -13), false),
        (54382, (1, -3), (35, -91), true),
        (54382, (-4, 1), (-110, 45), true),
        (54382, (0, 0), (8, 4), false),
        (-9_007_199_254_754_573, (-1, 2), (-30, 72), true),
        (-9_007_199_254_754_573, (0, -3), (9, -86), true),
        (-9_007_199_254_754_573, (1, -2), (53, -54), true),
        (-9_007_199_254_754_573, (-1, -1), (-9, -24), false),
        (16, (-1, 3), (-20, 107), true),  // cherry_grove
        (29, (-3, 2), (-74, 65), true),   // grove / snowy_slopes
        (33, (3, -3), (108, -86), true),  // snowy_slopes
        (45, (-3, -2), (-80, -64), true), // stony_peaks
    ];

    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let mut oracle = BiomeOracle::for_java_version(version);
        for (seed, (rx, rz), chunk, present) in igloo_fixtures {
            assert_eq!(
                get_structure_chunk(seed, rx, rz, &IGLOO),
                chunk,
                "igloo seed {seed}, region ({rx}, {rz})"
            );
            assert_eq!(
                oracle.is_structure_viable(OverworldStructure::Igloo, seed, chunk.0, chunk.1),
                present,
                "Java {version}, igloo seed {seed}, chunk {chunk:?}"
            );
        }
        for (seed, (rx, rz), chunk, present) in outpost_fixtures {
            assert_eq!(
                get_structure_chunk(seed, rx, rz, &PILLAGER_OUTPOST),
                chunk,
                "outpost seed {seed}, region ({rx}, {rz})"
            );
            assert_eq!(
                oracle.is_structure_viable(
                    OverworldStructure::PillagerOutpost,
                    seed,
                    chunk.0,
                    chunk.1
                ),
                present,
                "Java {version}, outpost seed {seed}, chunk {chunk:?}"
            );
        }
    }
}

#[test]
fn structure_count_filters_double_and_quad_without_changing_cluster_order() {
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        // Seed 2120 origin double + igloo boundary (1913 vs 1914) + outpost boundary (1432 vs 1433)
        let origin_double = HutSearchRecipe::default();
        for (structure, r_miss, r_hit) in [
            (OverworldStructure::Igloo, 1913, 1914),
            (OverworldStructure::PillagerOutpost, 1432, 1433),
        ] {
            for (radius, expected) in [(r_miss, 0), (r_hit, 1)] {
                let filters = SearchFilters {
                    structure_count: StructureCountFilter::new(structure, 1, radius),
                    ..SearchFilters::default()
                };
                let (_, hits) = mc_seed_finder::find_confirmed_double_with_filters(
                    2120,
                    1,
                    origin_double,
                    version,
                    None,
                    filters,
                    Some(1),
                );
                assert_eq!(
                    hits.len(),
                    expected,
                    "Java {version} {structure} r={radius}"
                );
                if let Some(hit) = hits.first() {
                    assert_eq!(hit.hut_coords(), [(-200.0, -392.0), (8.0, -328.0)]);
                }
            }
        }

        // Seed 54382 quad at origin: 2 confirmed pillager outposts in r=1900 (d=1555.4 and d=1897.2).
        let quad = HutSearchRecipe {
            target: (0.0, 0.0),
            target_radius: 512.0,
            hut_radius: 256.0,
            center_biome: None,
        };
        for (min_count, expected) in [(2, 1), (3, 0)] {
            let filters = SearchFilters {
                structure_count: StructureCountFilter::new(
                    OverworldStructure::PillagerOutpost,
                    min_count,
                    1900,
                ),
                ..SearchFilters::default()
            };
            let (_, hits) = mc_seed_finder::find_confirmed_quad_with_filters(
                54382,
                1,
                quad,
                version,
                None,
                filters,
                Some(1),
            );
            assert_eq!(
                hits.len(),
                expected,
                "Java {version} quad outpost min {min_count}"
            );
        }
    }
}

#[test]
fn complete_double_geometry_matches_a_padded_reference_window() {
    let cases = [
        (
            103,
            (-152.0, -104.0),
            16.0,
            464.0,
            [(-472.0, -424.0), (200.0, 216.0)],
        ),
        (
            17,
            (152.0, 208.0),
            0.0,
            613.0,
            [(-456.0, 280.0), (760.0, 136.0)],
        ),
        (
            257,
            (4000.0, 3920.0),
            16.0,
            128.0,
            [(3880.0, 3912.0), (4120.0, 3928.0)],
        ),
    ];
    for (seed, target, target_radius, hut_radius, expected) in cases {
        let condition = DoubleHutCondition {
            max_spawn_dist: target_radius,
            max_afk_radius: hut_radius,
        };
        let mut centers = Vec::new();
        for rx in -6..=12 {
            for rz in -6..=12 {
                let (x, z) = get_structure_chunk(seed, rx, rz, &SWAMP_HUT);
                centers.push(chunk_to_block_center(x, z));
            }
        }
        let exhaustive = centers.iter().enumerate().find_map(|(i, &a)| {
            centers[i + 1..].iter().find_map(|&b| {
                let midpoint = ((a.0 + b.0) / 2.0, (a.1 + b.1) / 2.0);
                let distance = (midpoint.0 - target.0).hypot(midpoint.1 - target.1);
                let hut_distance = (a.0 - midpoint.0).hypot(a.1 - midpoint.1);
                (distance <= target_radius && hut_distance <= hut_radius).then_some([a, b])
            })
        });
        assert_eq!(exhaustive, Some(expected), "reference for seed {seed}");
        assert_eq!(
            condition.evaluate_at(seed, target).unwrap().hut_coords(),
            expected
        );
    }
}

#[test]
fn quad_requires_contiguous_regions_and_all_four_huts_in_range() {
    use mc_seed_finder::conditions::QuadHutCondition;
    let target = (-68.0, 380.0);
    let full = QuadHutCondition {
        max_spawn_dist: 0.0,
        max_afk_radius: 256.0,
    };
    assert_eq!(
        full.evaluate_at(54382, target).unwrap().hut_coords(),
        [
            (-184.0, 168.0),
            (-184.0, 584.0),
            (72.0, 168.0),
            (24.0, 600.0)
        ]
    );
    let tight = QuadHutCondition {
        max_afk_radius: 245.0,
        ..full
    };
    assert!(tight.evaluate_at(54382, target).is_none());
    let wide = QuadHutCondition {
        max_afk_radius: 1000.0,
        ..full
    };
    // This is the centroid of four huts in regions (-1,0), (-1,1), (1,0), (1,1).
    let gapped = [(-1, 0), (-1, 1), (1, 0), (1, 1)].map(|(rx, rz)| {
        let (x, z) = get_structure_chunk(54382, rx, rz, &SWAMP_HUT);
        chunk_to_block_center(x, z)
    });
    let gapped_center = (
        gapped.iter().map(|p| p.0).sum::<f64>() / 4.0,
        gapped.iter().map(|p| p.1).sum::<f64>() / 4.0,
    );
    assert!(wide.evaluate_at(54382, gapped_center).is_none());
}

#[test]
fn rejects_search_area_outside_supported_block_coordinates() {
    assert!(DOUBLE_HUT_CONDITION
        .evaluate_at(2120, (i32::MAX as f64, 0.0))
        .is_none());
    assert!(DOUBLE_HUT_CONDITION
        .evaluate_at(2120, (f64::NAN, 0.0))
        .is_none());
}

#[test]
fn native_search_checks_later_candidates_and_keeps_canonical_order() {
    use mc_seed_finder::{
        find_confirmed_double_from, find_confirmed_double_with_limits_and_threads,
    };
    let cases = [
        (
            42866,
            [(-168.0, 312.0), (-136.0, 536.0)],
            [(-136.0, 536.0), (8.0, 344.0)],
        ),
        (
            24469,
            [(376.0, 8.0), (520.0, -168.0)],
            [(376.0, 8.0), (520.0, -168.0)],
        ),
    ];
    let mut oracle = BiomeOracle::new();
    for (seed, first, expected) in cases {
        assert_eq!(
            DOUBLE_HUT_CONDITION.evaluate(seed).unwrap().hut_coords(),
            first
        );
        assert_eq!(oracle.check_all_swamp(seed, &first), first == expected);
        assert!(oracle.check_all_swamp(seed, &expected));
        for threads in [1, 3] {
            let (geometry, results) =
                find_confirmed_double_with_limits_and_threads(seed - 1, 3, 512.0, 128.0, threads);
            assert_eq!(geometry.seeds_scanned, 3);
            let selected: Vec<_> = results
                .iter()
                .filter(|m| m.seed == seed)
                .map(|m| m.hut_coords())
                .collect();
            assert_eq!(selected, [expected], "seed {seed}, workers {threads}");
        }
        let (_, results) = find_confirmed_double_from(seed, 1);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].hut_coords(), expected);
    }
    assert!(oracle.check_all_swamp(24469, &[(376.0, 8.0), (600.0, 40.0)]));
}

#[test]
fn native_off_origin_evaluator_can_confirm_the_recorded_pair() {
    let condition = DoubleHutCondition {
        max_spawn_dist: 16.0,
        max_afk_radius: 128.0,
    };
    let mut oracle = BiomeOracle::new();
    let selected = condition
        .find_at(257, (4000.0, 3920.0), |candidate| {
            oracle.check_all_swamp(257, &candidate.hut_coords())
        })
        .unwrap();
    assert_eq!(selected.hut_coords(), [(3880.0, 3912.0), (4120.0, 3928.0)]);
}

#[test]
fn default_double_smoke_matches_exhaustive_vanilla_profile_reference() {
    let (_, actual) = mc_seed_finder::find_confirmed_double(10_000);
    let actual: Vec<_> = actual
        .iter()
        .map(|hit| (hit.seed, hit.hut_coords()))
        .collect();
    let mut expected = Vec::new();
    let mut oracle = BiomeOracle::java_1_21_4();

    for seed in 0..10_000 {
        // The fixed reference window includes extra regions on every side of the recipe.
        let mut huts = Vec::new();
        for x in -3..=2 {
            for z in -3..=2 {
                let (cx, cz) = get_structure_chunk(seed, x, z, &SWAMP_HUT);
                huts.push(chunk_to_block_center(cx, cz));
            }
        }
        let selected = huts.iter().enumerate().find_map(|(i, &a)| {
            huts[i + 1..].iter().find_map(|&b| {
                let center = ((a.0 + b.0) / 2.0, (a.1 + b.1) / 2.0);
                let pair = [a, b];
                (center.0.hypot(center.1) <= 512.0
                    && (a.0 - b.0).hypot(a.1 - b.1) <= 256.0
                    && oracle.check_all_swamp(seed, &pair))
                .then_some(pair)
            })
        });
        if let Some(pair) = selected {
            expected.push((seed, pair));
        }
    }

    assert_eq!(actual, expected);
    assert_eq!(actual.len(), 12);
    assert_eq!(actual[0], (2120, [(-200.0, -392.0), (8.0, -328.0)]));
}
