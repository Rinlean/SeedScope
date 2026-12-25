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
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4, JavaVersion::V1_21_5] {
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
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4, JavaVersion::V1_21_5] {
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

#[test]
fn fortress_surround_reference() {
    use mc_seed_finder::biome::{BiomeMapRequest, Dimension, StructureMapRequest};
    use std::collections::BTreeMap;

    fn enumerate_nether_disk(
        oracle: &mut BiomeOracle,
        seed: i64,
        cx: i32,
        cz: i32,
        radius: u16,
    ) -> (u32, BTreeMap<u8, u32>) {
        let r = i32::from(radius);
        let r_sq = i64::from(r) * i64::from(r);
        let min_x = cx - r;
        let min_z = cz - r;
        let span = 2 * r + 1;
        let mut counts: BTreeMap<u8, u32> = BTreeMap::new();
        let mut total = 0u32;
        let tile = 256i32;
        let mut tz = 0;
        while tz < span {
            let h = (span - tz).min(tile);
            let mut tx = 0;
            while tx < span {
                let w = (span - tx).min(tile);
                let req = BiomeMapRequest::new(1, min_x + tx, min_z + tz, w as u16, h as u16)
                    .unwrap()
                    .at(Dimension::Nether, 64)
                    .unwrap();
                let grid = oracle.sample_biome_grid(seed, req);
                for lz in 0..h {
                    let dz = (min_z + tz + lz) - cz;
                    for lx in 0..w {
                        let dx = (min_x + tx + lx) - cx;
                        if i64::from(dx) * i64::from(dx) + i64::from(dz) * i64::from(dz) <= r_sq {
                            let id = grid[(lz * w + lx) as usize];
                            *counts.entry(id).or_insert(0) += 1;
                            total += 1;
                        }
                    }
                }
                tx += tile;
            }
            tz += tile;
        }
        (total, counts)
    }

    fn passes_exact(hits: u32, total: u32, percent: u8) -> bool {
        u64::from(hits) * 100 >= u64::from(percent) * u64::from(total)
    }

    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let mut oracle = BiomeOracle::for_java_version(version);

        // 1. Seed 0, fortress (248, 40): r=5 and r=128 + opposite target disk + negative fractional projection.
        let (t5, c5) = enumerate_nether_disk(&mut oracle, 0, 248, 40, 5);
        assert_eq!(t5, 81, "Java {version} r=5 disk count");
        assert_eq!(c5, BTreeMap::from([(8, 81)]), "Java {version} seed 0 r=5");

        let (t128, c128) = enumerate_nether_disk(&mut oracle, 0, 248, 40, 128);
        assert_eq!(t128, 51_433, "Java {version} r=128 disk count");
        assert_eq!(
            c128,
            BTreeMap::from([(8, 48_874), (171, 2_559)]),
            "Java {version} seed 0 r=128"
        );
        assert!(passes_exact(48_874, 51_433, 95));
        assert!(!passes_exact(48_874, 51_433, 96));

        // Opposite target disk at (0, 0): only 33,884/51,433 nether_wastes (65.88%, fails 95%).
        let (tt128, ct128) = enumerate_nether_disk(&mut oracle, 0, 0, 0, 128);
        assert_eq!(tt128, 51_433);
        assert_eq!(
            ct128,
            BTreeMap::from([(8, 33_884), (170, 8_723), (171, 8_826)])
        );
        assert!(!passes_exact(33_884, 51_433, 95));

        // Negative fractional target projection: Overworld (-1, -1) -> Nether (-0.125, -0.125).
        // Distance to (248, 40) is 251.35 <= 252, while wrongly flooring to (-1, -1) gives 252.35 > 252.
        let projected = Dimension::Nether.target((-1.0, -1.0));
        assert_eq!(projected, (-0.125, -0.125));
        assert!((248.0 - projected.0).hypot(40.0 - projected.1) <= 252.0);
        assert!((248.0 - projected.0.floor()).hypot(40.0 - projected.1.floor()) > 252.0);

        // 2. Seed 1, fortress (-88, 152): mixed 3-biome disk at r=128.
        let (m128, cm128) = enumerate_nether_disk(&mut oracle, 1, -88, 152, 128);
        assert_eq!(m128, 51_433);
        assert_eq!(
            cm128,
            BTreeMap::from([(8, 17_378), (170, 17_778), (173, 16_277)])
        );
        let combined = cm128[&8] + cm128[&170];
        assert_eq!(combined, 35_156);
        assert!(passes_exact(combined, 51_433, 68));
        assert!(!passes_exact(combined, 51_433, 69));
        assert!(!passes_exact(cm128[&8], 51_433, 68));
        assert!(!passes_exact(cm128[&170], 51_433, 68));

        // 3. Seed 11, target (0, 0), radius 512: multiple starts, first passes center only, second passes both.
        let req11 = StructureMapRequest::in_dimension(
            Dimension::Nether,
            1 << (OverworldStructure::Fortress.abi_code() as u32),
            -512,
            512,
            -512,
            512,
        )
        .unwrap();
        let forts11: Vec<(i32, i32)> = oracle
            .sample_structures(11, req11)
            .into_iter()
            .filter(|f| (f.x as f64).hypot(f.z as f64) <= 512.0)
            .map(|f| (f.x, f.z))
            .collect();
        assert_eq!(forts11, vec![(-328, -376), (-328, 136), (120, 40)]);
        let (f0_t5, f0_c5) = enumerate_nether_disk(&mut oracle, 11, -328, -376, 5);
        assert_eq!(f0_t5, 81);
        assert_eq!(f0_c5, BTreeMap::from([(8, 14), (170, 67)]));
        let (f0_t128, f0_c128) = enumerate_nether_disk(&mut oracle, 11, -328, -376, 128);
        assert_eq!(f0_t128, 51_433);
        assert_eq!(
            f0_c128,
            BTreeMap::from([(8, 20_589), (170, 18_849), (171, 400), (173, 11_595)])
        );
        let (f1_t128, f1_c128) = enumerate_nether_disk(&mut oracle, 11, -328, 136, 128);
        assert_eq!(f1_t128, 51_433);
        assert_eq!(f1_c128, BTreeMap::from([(170, 51_433)]));
        // Target (0, 0) on seed 11 has only 3,851/51,433 SSV (opposite of fortress (-328, 136)).
        let (t11_128, c11_128) = enumerate_nether_disk(&mut oracle, 11, 0, 0, 128);
        assert_eq!(t11_128, 51_433);
        assert_eq!(
            c11_128,
            BTreeMap::from([(8, 23_776), (170, 3_851), (173, 23_806)])
        );

        // 4. Seed 200, fortress (8, 24): exact 77/81 at r=5 (passes 95%, fails 96%).
        let (t200, c200) = enumerate_nether_disk(&mut oracle, 200, 8, 24, 5);
        assert_eq!(t200, 81);
        assert_eq!(c200, BTreeMap::from([(8, 4), (170, 77)]));
        assert!(passes_exact(77, 81, 95));
        assert!(!passes_exact(77, 81, 96));

        // 5. Seed 664, fortress (232, -376): exact 80/81 at r=5 with boundary miss at (232, -371).
        let (t664, c664) = enumerate_nether_disk(&mut oracle, 664, 232, -376, 5);
        assert_eq!(t664, 81);
        assert_eq!(c664, BTreeMap::from([(8, 1), (170, 80)]));
        assert!(passes_exact(80, 81, 98));
        assert!(!passes_exact(80, 81, 99));
        assert!(!passes_exact(80, 81, 100));
        let boundary_id = oracle.sample_biome_grid(
            664,
            BiomeMapRequest::new(1, 232, -371, 1, 1)
                .unwrap()
                .at(Dimension::Nether, 64)
                .unwrap(),
        )[0];
        assert_eq!(boundary_id, 8);
    }
}

#[test]
fn fortress_surround_match() {
    use mc_seed_finder::{
        biome::FortressSurround, find_general_with_conditions, Condition, GeneralRecipe,
    };

    let make_row =
        |minimum: u16, radius: u16, center: &[u8], s_radius: u16, pct: u8, s_biomes: &[u8]| {
            let surround = FortressSurround::new(s_radius, pct, s_biomes.iter().copied()).unwrap();
            let filter = StructureCountFilter::new(OverworldStructure::Fortress, minimum, radius)
                .unwrap()
                .with_biomes(center.iter().copied())
                .with_surround(surround)
                .unwrap();
            vec![Condition::Count(filter)]
        };

    let matches_seed =
        |seed: i64, target: (f64, f64), rows: &[Condition], version: JavaVersion| -> bool {
            let recipe = GeneralRecipe {
                target: Some(target),
                target_biome: None,
            };
            let hits = find_general_with_conditions(seed, 1, recipe, version, rows, Some(1));
            hits.len() == 1 && hits[0].seed == seed
        };

    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        // 1. Seed 200, fortress (8, 24), r=5: 77/81 soul_sand_valley passes 95% and fails 96%.
        // Duplicate biome IDs must deduplicate without double-counting.
        let s200_95 = make_row(1, 64, &[], 5, 95, &[170, 170]);
        let s200_96 = make_row(1, 64, &[], 5, 96, &[170]);
        assert!(matches_seed(200, (0.0, 0.0), &s200_95, version), "Java {version} 77/81 should pass 95%");
        assert!(!matches_seed(200, (0.0, 0.0), &s200_96, version), "Java {version} 77/81 should fail 96%");

        // 2. Seed 664, fortress (232, -376), r=5: 80/81 soul_sand_valley fails 100%, passes 98%, fails 99%.
        // Overworld target (1856, -3088) -> Nether (232, -386) with R=10 includes fortress center (dist 10)
        // while the sole non-SSV boundary block (232, -371) is at dist 15 (outside R=10) and must still count.
        let s664_100 = make_row(1, 10, &[], 5, 100, &[170]);
        let s664_98 = make_row(1, 10, &[], 5, 98, &[170]);
        let s664_99 = make_row(1, 10, &[], 5, 99, &[170]);
        assert!(!matches_seed(664, (1856.0, -3088.0), &s664_100, version), "Java {version} 80/81 must fail 100%");
        assert!(matches_seed(664, (1856.0, -3088.0), &s664_98, version), "Java {version} 80/81 must pass 98%");
        assert!(!matches_seed(664, (1856.0, -3088.0), &s664_99, version), "Java {version} 80/81 must fail 99%");

        // 3. Seed 11, target (0, 0), R=512, r=128: center restriction and coverage apply to the SAME start.
        let s11_min1 = make_row(1, 512, &[170], 128, 95, &[170]);
        let s11_min2 = make_row(2, 512, &[170], 128, 95, &[170]);
        let s11_split = make_row(1, 512, &[8], 128, 95, &[170]);
        assert!(matches_seed(11, (0.0, 0.0), &s11_min1, version), "Java {version} seed 11 min 1 should pass");
        assert!(!matches_seed(11, (0.0, 0.0), &s11_min2, version), "Java {version} seed 11 min 2 should fail");
        assert!(!matches_seed(11, (0.0, 0.0), &s11_split, version), "Java {version} center+surround must bind to same start");

        // 4. Seed 0, fortress (248, 40), r=128: 48,874/51,433 nether_wastes passes 95%, fails 96%.
        // Also verify negative fractional projection Overworld (-1, -1) -> Nether (-0.125, -0.125) at R=252.
        let s0_95 = make_row(1, 252, &[], 128, 95, &[8]);
        let s0_96 = make_row(1, 252, &[], 128, 96, &[8]);
        assert!(matches_seed(0, (-1.0, -1.0), &s0_95, version), "Java {version} seed 0 (-1,-1) should pass 95%");
        assert!(!matches_seed(0, (-1.0, -1.0), &s0_96, version), "Java {version} seed 0 (-1,-1) should fail 96%");

        // 5. Seed 1, fortress (-88, 152), r=128: mixed union nether_wastes + soul_sand_valley = 35,156/51,433.
        let s1_68 = make_row(1, 200, &[], 128, 68, &[8, 170]);
        let s1_69 = make_row(1, 200, &[], 128, 69, &[8, 170]);
        assert!(matches_seed(1, (0.0, 0.0), &s1_68, version), "Java {version} mixed union should pass 68%");
        assert!(!matches_seed(1, (0.0, 0.0), &s1_69, version), "Java {version} mixed union should fail 69%");

        // 6. Exhaustive threshold comparison 1..=100 on seed 200 (77/81) and seed 0 (48,874/51,433).
        for pct in 1u8..=100 {
            let j200 = make_row(1, 64, &[], 5, pct, &[170]);
            assert_eq!(
                matches_seed(200, (0.0, 0.0), &j200, version),
                77u64 * 100 >= u64::from(pct) * 81,
                "Java {version} seed 200 threshold {pct}"
            );
            let j0 = make_row(1, 252, &[], 128, pct, &[8]);
            assert_eq!(
                matches_seed(0, (0.0, 0.0), &j0, version),
                48_874u64 * 100 >= u64::from(pct) * 51_433,
                "Java {version} seed 0 threshold {pct}"
            );
        }
    }
}

#[test]
fn java_1_21_5_pale_garden_expansion_and_mansion_fixtures() {
    use mc_seed_finder::{
        biome::{BiomeMapRequest, StructureMapRequest},
        find_general_with_conditions, Condition, GeneralRecipe,
    };

    // Verified against Mojang Java 1.21.4, 1.21.5, and 1.21.11 server jars (java-1.21.5.md).
    let mut o1 = BiomeOracle::for_java_version(JavaVersion::V1_21_1);
    let mut o4 = BiomeOracle::for_java_version(JavaVersion::V1_21_4);
    let mut o5 = BiomeOracle::for_java_version(JavaVersion::V1_21_5);

    let origin = BiomeMapRequest::new(1, 0, 0, 1, 1).unwrap();
    const DARK_FOREST: u8 = 29;
    const PALE_GARDEN: u8 = 186;

    // Seed 428: pale_garden in 1.21.4 and 1.21.5+, dark_forest in 1.21.1.
    assert_eq!(o1.sample_biome_grid(428, origin)[0], DARK_FOREST);
    assert_eq!(o4.sample_biome_grid(428, origin)[0], PALE_GARDEN);
    assert_eq!(o5.sample_biome_grid(428, origin)[0], PALE_GARDEN);

    // Seeds 1155 and 1960: dark_forest in 1.21.1 and 1.21.4, pale_garden in 1.21.5+ (25w02a).
    for seed in [1155, 1960] {
        assert_eq!(o1.sample_biome_grid(seed, origin)[0], DARK_FOREST, "1.21.1 seed {seed}");
        assert_eq!(o4.sample_biome_grid(seed, origin)[0], DARK_FOREST, "1.21.4 seed {seed}");
        assert_eq!(o5.sample_biome_grid(seed, origin)[0], PALE_GARDEN, "1.21.5 seed {seed}");
    }

    // Seed 34: Woodland Mansion at region (0,2), chunk (38,186) -> (616, 2984) in pale_garden.
    // Absent in 1.21.4; present in 1.21.5 & 1.21.11. Rejected candidate (0,0) -> (280, 920) absent in both.
    let mansion_mask = 1_u32 << (OverworldStructure::Mansion as u8);
    let req_present = StructureMapRequest::new(mansion_mask, 500, 700, 2900, 3100).unwrap();
    let req_rejected = StructureMapRequest::new(mansion_mask, 200, 400, 800, 1000).unwrap();
    assert!(o4.sample_structures(34, req_present).is_empty(), "1.21.4 must reject pale_garden mansion");
    let pins5 = o5.sample_structures(34, req_present);
    assert_eq!(pins5.len(), 1);
    assert_eq!((pins5[0].x, pins5[0].z), (616, 2984));
    assert!(o4.sample_structures(34, req_rejected).is_empty());
    assert!(o5.sample_structures(34, req_rejected).is_empty());

    // General search parity for mansion in pale_garden on seed 34.
    let row = Condition::Count(
        StructureCountFilter::new(OverworldStructure::Mansion, 1, 4096)
            .unwrap()
            .with_biomes([PALE_GARDEN]),
    );
    let recipe = GeneralRecipe {
        target: Some((0.0, 0.0)),
        target_biome: None,
    };
    assert!(find_general_with_conditions(34, 1, recipe, JavaVersion::V1_21_4, &[row.clone()], Some(1)).is_empty());
    assert_eq!(find_general_with_conditions(34, 1, recipe, JavaVersion::V1_21_5, &[row], Some(1)).len(), 1);
}

#[test]
fn java_26_profiles_biome_and_version_gating_fixtures() {
    use mc_seed_finder::biome::{BiomeMapRequest, CenterBiome, Dimension};

    // Verified against Mojang Java 26.1, 26.2, 26.3, and 26.4.1 server jars (java-26.md).
    let mut o215 = BiomeOracle::for_java_version(JavaVersion::V1_21_5);
    let mut o262 = BiomeOracle::for_java_version(JavaVersion::V26_2);
    let mut o263 = BiomeOracle::for_java_version(JavaVersion::V26_3);
    let mut o264 = BiomeOracle::for_java_version(JavaVersion::V26_4);

    let surface = BiomeMapRequest::new(1, 0, 0, 1, 1).unwrap();
    let cave = surface.at(Dimension::Overworld, -32).unwrap();

    const PLAINS: u8 = 1;
    const FROZEN_OCEAN: u8 = 10;
    const WINDSWEPT_FOREST: u8 = 34;
    const LUKEWARM_OCEAN: u8 = 45;
    const SULFUR_CAVES: u8 = 187;
    const DAPPLED_FOREST: u8 = 188;
    const ICE_CAVES: u8 = 189;

    // 26.2: sulfur_caves at (0, -32, 0) on seeds 129 and 254.
    assert_eq!(o215.sample_biome_grid(129, cave)[0], WINDSWEPT_FOREST);
    assert_eq!(o262.sample_biome_grid(129, cave)[0], SULFUR_CAVES);
    assert_eq!(o263.sample_biome_grid(129, cave)[0], SULFUR_CAVES);
    assert_eq!(o264.sample_biome_grid(129, cave)[0], SULFUR_CAVES);

    assert_eq!(o215.sample_biome_grid(254, cave)[0], LUKEWARM_OCEAN);
    assert_eq!(o262.sample_biome_grid(254, cave)[0], SULFUR_CAVES);
    assert_eq!(o263.sample_biome_grid(254, cave)[0], SULFUR_CAVES);
    assert_eq!(o264.sample_biome_grid(254, cave)[0], SULFUR_CAVES);

    // 26.3: dappled_forest at (0, 64, 0) on seeds 316 and 383 (was plains in <= 26.2).
    for seed in [316, 383] {
        assert_eq!(o215.sample_biome_grid(seed, surface)[0], PLAINS, "1.21.5 seed {seed}");
        assert_eq!(o262.sample_biome_grid(seed, surface)[0], PLAINS, "26.2 seed {seed}");
        assert_eq!(o263.sample_biome_grid(seed, surface)[0], DAPPLED_FOREST, "26.3 seed {seed}");
        assert_eq!(o264.sample_biome_grid(seed, surface)[0], DAPPLED_FOREST, "26.4 seed {seed}");
    }

    // 26.4 / 26.4.1: ice_caves at (0, -32, 0) on seeds 168 and 204 (was frozen_ocean in <= 26.3).
    for seed in [168, 204] {
        assert_eq!(o215.sample_biome_grid(seed, cave)[0], FROZEN_OCEAN, "1.21.5 seed {seed}");
        assert_eq!(o262.sample_biome_grid(seed, cave)[0], FROZEN_OCEAN, "26.2 seed {seed}");
        assert_eq!(o263.sample_biome_grid(seed, cave)[0], FROZEN_OCEAN, "26.3 seed {seed}");
        assert_eq!(o264.sample_biome_grid(seed, cave)[0], ICE_CAVES, "26.4 seed {seed}");
    }

    // Version-gating of new biome names in CenterBiome::parse_for_java_version.
    assert!(CenterBiome::parse_for_java_version("sulfur_caves", JavaVersion::V1_21_5).is_err());
    assert!(CenterBiome::parse_for_java_version("sulfur_caves", JavaVersion::V26_2).is_ok());
    assert!(CenterBiome::parse_for_java_version("dappled_forest", JavaVersion::V26_2).is_err());
    assert!(CenterBiome::parse_for_java_version("dappled_forest", JavaVersion::V26_3).is_ok());
    assert!(CenterBiome::parse_for_java_version("ice_caves", JavaVersion::V26_3).is_err());
    assert!(CenterBiome::parse_for_java_version("ice_caves", JavaVersion::V26_4).is_ok());
}
