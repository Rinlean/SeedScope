use mc_seed_finder::{
    biome::{CenterBiome, JavaVersion},
    find_confirmed_double_for_java, find_confirmed_quad_with_target_biome,
    spawn::{
        find_confirmed_double_near_spawn, find_confirmed_quad_near_spawn, EstimatedSpawnRecipe,
    },
    HutSearchRecipe,
};

const DOUBLE: EstimatedSpawnRecipe = EstimatedSpawnRecipe {
    target_radius: 512.0,
    hut_radius: 128.0,
    center_biome: None,
    target_biome: None,
};

#[test]
fn estimated_double_uses_the_exact_spawn_target_and_radius() {
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let (geometry, hits) = find_confirmed_double_near_spawn(2120, 1, DOUBLE, version, Some(2));
        assert_eq!(geometry.seeds_scanned, 1);
        let [row] = hits.as_slice() else {
            panic!("expected the confirmed double for seed 2120, Java {version}");
        };
        assert_eq!(row.target, (8, 8));
        let (_, reference) = find_confirmed_double_for_java(
            2120,
            1,
            HutSearchRecipe {
                target: (8.0, 8.0),
                ..HutSearchRecipe::default()
            },
            version,
            Some(1),
        );
        assert_eq!(reference.len(), 1);
        assert_eq!(row.hit.seed, reference[0].seed);
        assert_eq!(row.hit.hut_coords(), reference[0].hut_coords());
        assert_eq!(
            (row.hit.afk_x, row.hit.afk_z),
            (reference[0].afk_x, reference[0].afk_z),
        );

        let tight = EstimatedSpawnRecipe {
            target_radius: 350.0,
            ..DOUBLE
        };
        let (geometry, hits) = find_confirmed_double_near_spawn(2120, 1, tight, version, Some(1));
        assert_eq!(geometry.matches.len(), 1);
        assert!(hits.is_empty());
    }
}

#[test]
fn estimated_quad_matches_direct_target_with_biome_filters() {
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        // Seed 54382 has forest at the estimated target and swamp at the widened origin.
        for (center, target, expected_count) in [
            ("swamp", None, 1),
            ("forest", None, 0),
            ("swamp", Some("forest"), 1),
            ("swamp", Some("swamp"), 0),
        ] {
            let parse = |name| CenterBiome::parse_for_java_version(name, version).unwrap();
            let center_biome = Some(parse(center));
            let target_biome = target.map(parse);
            let recipe = EstimatedSpawnRecipe {
                target_radius: 512.0,
                hut_radius: 256.0,
                center_biome,
                target_biome,
            };
            let (_, hits) = find_confirmed_quad_near_spawn(54382, 1, recipe, version, Some(1));
            let (_, reference) = find_confirmed_quad_with_target_biome(
                54382,
                1,
                HutSearchRecipe {
                    target: (120.0, 8.0),
                    target_radius: recipe.target_radius,
                    hut_radius: recipe.hut_radius,
                    center_biome,
                },
                version,
                target_biome,
                Some(1),
            );
            assert_eq!(hits.len(), expected_count);
            assert_eq!(hits.len(), reference.len());
            for (row, hit) in hits.iter().zip(reference) {
                assert_eq!(row.target, (120, 8));
                assert_eq!(row.hit.seed, hit.seed);
                assert_eq!(row.hit.huts, hit.huts);
                assert_eq!((row.hit.afk_x, row.hit.afk_z), (hit.afk_x, hit.afk_z));
            }
        }
    }
}

#[test]
fn widened_geometry_keeps_signed_seed_range_and_order() {
    let version = JavaVersion::V1_21_1;
    for start in [i64::MIN, -2, i64::MAX - 4] {
        let (geometry, _) = find_confirmed_double_near_spawn(start, 5, DOUBLE, version, Some(2));
        let (reference, _) = find_confirmed_double_for_java(
            start,
            5,
            HutSearchRecipe {
                target_radius: DOUBLE.target_radius + 2576.0,
                ..HutSearchRecipe::default()
            },
            version,
            Some(1),
        );
        assert_eq!(geometry.seeds_scanned, 5);
        assert!(!reference.matches.is_empty());
        assert_eq!(geometry.matches.len(), reference.matches.len());
        for (actual, expected) in geometry.matches.iter().zip(reference.matches) {
            assert_eq!(actual.seed, expected.seed);
            assert_eq!(actual.hut_coords(), expected.hut_coords());
        }
    }
}

#[test]
fn estimated_spawn_workers_preserve_order_and_biome_filtered_hits() {
    let version = JavaVersion::V1_21_4;
    let swamp = Some(CenterBiome::parse_for_java_version("swamp", version).unwrap());
    let recipe = EstimatedSpawnRecipe {
        center_biome: swamp,
        target_biome: swamp,
        ..DOUBLE
    };
    let (single_geometry, single_hits) =
        find_confirmed_double_near_spawn(-1400, 3550, recipe, version, Some(1));
    let (parallel_geometry, parallel_hits) =
        find_confirmed_double_near_spawn(-1400, 3550, recipe, version, Some(4));

    assert_eq!(
        single_geometry.seeds_scanned,
        parallel_geometry.seeds_scanned
    );
    assert_eq!(
        single_geometry.matches.len(),
        parallel_geometry.matches.len()
    );
    for (single, parallel) in single_geometry
        .matches
        .iter()
        .zip(parallel_geometry.matches)
    {
        assert_eq!(single.seed, parallel.seed);
        assert_eq!(single.hut_coords(), parallel.hut_coords());
    }

    let seeds: Vec<_> = parallel_hits.iter().map(|row| row.hit.seed).collect();
    assert_eq!(seeds, [-1356, 1304, 2120, 2142]);
    assert_eq!(single_hits.len(), parallel_hits.len());
    for (single, parallel) in single_hits.iter().zip(parallel_hits) {
        assert_eq!(single.target, parallel.target);
        assert_eq!(single.hit.seed, parallel.hit.seed);
        assert_eq!(single.hit.hut_coords(), parallel.hit.hut_coords());
        assert_eq!(
            (single.hit.afk_x, single.hit.afk_z),
            (parallel.hit.afk_x, parallel.hit.afk_z),
        );
    }
}

#[test]
fn recipe_validates_positive_radii_and_the_widened_coordinate_range() {
    let max_target_radius = f64::from(i32::MAX) - 2576.0 - DOUBLE.hut_radius;
    assert!(DOUBLE.is_supported());
    assert!(EstimatedSpawnRecipe {
        target_radius: max_target_radius,
        ..DOUBLE
    }
    .is_supported());
    for radius in [0.0, -1.0, f64::NAN, f64::INFINITY, max_target_radius + 1.0] {
        for recipe in [
            EstimatedSpawnRecipe {
                target_radius: radius,
                ..DOUBLE
            },
            EstimatedSpawnRecipe {
                hut_radius: radius,
                ..DOUBLE
            },
        ] {
            assert!(!recipe.is_supported());
        }
    }
    let unsupported = EstimatedSpawnRecipe {
        target_radius: max_target_radius + 1.0,
        ..DOUBLE
    };
    let (geometry, hits) =
        find_confirmed_double_near_spawn(2120, 1, unsupported, JavaVersion::V1_21_4, None);
    assert_eq!(geometry.seeds_scanned, 0);
    assert!(geometry.matches.is_empty());
    assert!(hits.is_empty());
}
