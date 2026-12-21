use mc_seed_finder::{
    biome::{CenterBiome, JavaVersion, ParseCenterBiomeError},
    find_confirmed_double_for_java, find_confirmed_double_with_recipe,
    find_confirmed_quad_for_java, find_confirmed_quad_with_recipe, HutSearchRecipe,
};

#[test]
fn quad_center_radius_includes_match_outside_vendor_farm_filter() {
    // Cubiomes rejects the farm enclosure at 131.427 blocks.
    // SeedScope's horizontal hut centers are all within 128 blocks.
    let seed = 26_298_249_187_672_994;
    let (_, hits) = find_confirmed_quad_with_recipe(seed, 1, HutSearchRecipe::default(), Some(1));
    let [hit] = hits.as_slice() else {
        panic!("expected one confirmed quad");
    };
    assert_eq!((hit.afk_x, hit.afk_z), (-68.0, -56.0));
    assert_eq!(
        hit.huts,
        [
            (-152.0, -152.0),
            (-152.0, 40.0),
            (8.0, -136.0),
            (24.0, 24.0),
        ]
    );
}

#[test]
fn off_origin_double_filters_the_center_biome() {
    let recipe = HutSearchRecipe {
        target: (4000.0, 3920.0),
        target_radius: 16.0,
        ..HutSearchRecipe::default()
    };

    for (biome, expected_count) in [(None, 1), (Some("swamp"), 1), (Some("forest"), 0)] {
        let recipe = HutSearchRecipe {
            center_biome: biome.map(|name| name.parse().unwrap()),
            ..recipe
        };
        let (geometry, confirmed) = find_confirmed_double_with_recipe(257, 1, recipe, Some(2));
        assert_eq!(geometry.seeds_scanned, 1);
        assert_eq!(geometry.matches.len(), 1);
        assert_eq!(confirmed.len(), expected_count, "center biome {biome:?}");
        for hit in confirmed {
            assert_eq!(hit.hut_coords(), [(3880.0, 3912.0), (4120.0, 3928.0)]);
            assert_eq!((hit.afk_x, hit.afk_z), (4000.0, 3920.0));
        }
    }
}

#[test]
fn forest_center_selects_a_later_viable_double() {
    let recipe = HutSearchRecipe {
        center_biome: Some("forest".parse().unwrap()),
        ..HutSearchRecipe::default()
    };
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let (geometry, confirmed) = find_confirmed_double_for_java(24469, 1, recipe, version, None);
        assert_eq!(
            geometry.matches[0].hut_coords(),
            [(376.0, 8.0), (520.0, -168.0)]
        );
        assert_eq!(confirmed.len(), 1);
        assert_eq!(confirmed[0].hut_coords(), [(376.0, 8.0), (600.0, 40.0)]);
        assert_eq!((confirmed[0].afk_x, confirmed[0].afk_z), (488.0, 24.0));
    }
}

#[test]
fn quad_filters_the_centroid_biome() {
    let recipe = HutSearchRecipe {
        target: (-68.0, 380.0),
        target_radius: 0.0,
        hut_radius: 256.0,
        center_biome: Some("swamp".parse().unwrap()),
    };
    let forest = HutSearchRecipe {
        center_biome: Some("forest".parse().unwrap()),
        ..recipe
    };
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let (_, confirmed) = find_confirmed_quad_for_java(54382, 1, recipe, version, None);
        assert_eq!(confirmed.len(), 1);
        assert_eq!((confirmed[0].afk_x, confirmed[0].afk_z), (-68.0, 380.0));
        assert_eq!(
            confirmed[0].hut_coords(),
            [
                (-184.0, 168.0),
                (-184.0, 584.0),
                (72.0, 168.0),
                (24.0, 600.0)
            ]
        );
        let (geometry, confirmed) =
            find_confirmed_quad_for_java(54382, 1, forest, version, Some(1));
        assert_eq!(geometry.matches.len(), 1);
        assert!(confirmed.is_empty());
    }
}

#[test]
fn invalid_recipe_target_yields_no_candidates() {
    let recipe = HutSearchRecipe {
        target: (f64::NAN, 0.0),
        ..HutSearchRecipe::default()
    };
    let (geometry, confirmed) = find_confirmed_double_with_recipe(2120, 1, recipe, None);
    assert_eq!(geometry.seeds_scanned, 1);
    assert!(geometry.matches.is_empty());
    assert!(confirmed.is_empty());
}

#[test]
fn center_biome_names_are_limited_to_the_java_profile() {
    for valid in ["swamp", "forest", "pale_garden", "windswept_hills"] {
        assert!(valid.parse::<CenterBiome>().is_ok(), "{valid}");
    }
    for invalid in [
        "",
        "bog",
        "nether_wastes",
        "the_end",
        "swamp_hills",
        "swamp\0forest",
    ] {
        assert_eq!(invalid.parse::<CenterBiome>(), Err(ParseCenterBiomeError));
    }
}

#[test]
fn fixed_footprint_afk() {
    use mc_seed_finder::{
        afk_farm::{AfkFarmFilter, AfkRequirement, AfkStructure},
        find_general_with_conditions, Condition, GeneralRecipe,
    };
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let monuments = &[AfkRequirement {
            structure: AfkStructure::Monument,
            count: 2,
        }][..];
        let mixed = &[AfkStructure::SwampHut, AfkStructure::PillagerOutpost].map(|structure| {
            AfkRequirement {
                structure,
                count: 1,
            }
        })[..];
        for (seed, requirements, afk_radius, expected) in [
            (162, monuments, 121, true),
            (162, monuments, 120, false),
            (242, mixed, 92, true),
            (242, mixed, 91, false),
        ] {
            let rows = [Condition::AfkFarm(
                AfkFarmFilter::new(requirements.to_vec(), 1024, afk_radius).unwrap(),
            )];
            let hits = find_general_with_conditions(
                seed,
                1,
                GeneralRecipe {
                    target: Some((0., 0.)),
                    target_biome: None,
                },
                version,
                &rows,
                Some(1),
            );
            assert_eq!(
                hits.len(),
                usize::from(expected),
                "{version} {seed} {afk_radius}"
            );
        }
    }
}
