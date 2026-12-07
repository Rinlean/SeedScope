use mc_seed_finder::{
    biome::{CenterBiome, JavaVersion, NearbyBiomeFilter},
    conditions::CoordinateDimension,
    find_confirmed_double_with_biome_filters, find_confirmed_double_with_target_biome,
    find_confirmed_quad_with_biome_filters, find_confirmed_quad_with_target_biome, HutSearchRecipe,
};

const VERSION: JavaVersion = JavaVersion::V1_21_4;

fn biome(name: &str) -> Option<CenterBiome> {
    Some(CenterBiome::parse_for_java_version(name, VERSION).unwrap())
}

#[test]
fn double_applies_both_target_and_center_biomes_in_candidate_order() {
    let recipe = HutSearchRecipe {
        center_biome: biome("forest"),
        ..HutSearchRecipe::default()
    };
    let (geometry, hits) =
        find_confirmed_double_with_target_biome(24469, 1, recipe, VERSION, biome("ocean"), Some(1));
    assert_eq!(geometry.matches.len(), 1);
    assert_eq!(hits.len(), 1);
    assert_eq!((hits[0].afk_x, hits[0].afk_z), (488.0, 24.0));

    let (geometry, hits) = find_confirmed_double_with_target_biome(
        24469,
        1,
        recipe,
        VERSION,
        biome("forest"),
        Some(1),
    );
    assert_eq!(geometry.matches.len(), 1);
    assert!(hits.is_empty());
}

#[test]
fn quad_floors_the_negative_target_coordinate_before_sampling() {
    let recipe = HutSearchRecipe {
        // At Y=64, (-185, 364) is plains and (-184, 364) is swamp.
        target: (-184.5, 364.25),
        target_radius: 120.0,
        hut_radius: 256.0,
        center_biome: biome("swamp"),
    };
    let (_, hits) =
        find_confirmed_quad_with_target_biome(54382, 1, recipe, VERSION, biome("plains"), Some(1));
    assert_eq!(hits.len(), 1);
    assert_eq!((hits[0].afk_x, hits[0].afk_z), (-68.0, 380.0));

    let (geometry, hits) =
        find_confirmed_quad_with_target_biome(54382, 1, recipe, VERSION, biome("swamp"), Some(1));
    assert_eq!(geometry.matches.len(), 1);
    assert!(hits.is_empty());
}

#[test]
fn nether_targets_project_to_overworld_for_double_and_quad_with_all_biome_filters() {
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let swamp = CenterBiome::parse_for_java_version("swamp", version).unwrap();
        let plains = CenterBiome::parse_for_java_version("plains", version).unwrap();

        let double_target = CoordinateDimension::Nether.project_to_overworld((500.0, 490.0));
        assert_eq!(double_target, (4000.0, 3920.0));
        let double_recipe = HutSearchRecipe {
            target: double_target,
            target_radius: 16.0,
            center_biome: Some(swamp),
            ..HutSearchRecipe::default()
        };
        let (_, double_hits) = find_confirmed_double_with_biome_filters(
            257,
            1,
            double_recipe,
            version,
            Some(swamp),
            NearbyBiomeFilter::new(plains, 85),
            Some(1),
        );
        assert_eq!(double_hits.len(), 1);
        assert_eq!(
            double_hits[0].hut_coords(),
            [(3880.0, 3912.0), (4120.0, 3928.0)]
        );

        let quad_target = CoordinateDimension::Nether.project_to_overworld((-23.0625, 45.53125));
        assert_eq!(quad_target, (-184.5, 364.25));
        let quad_recipe = HutSearchRecipe {
            target: quad_target,
            target_radius: 120.0,
            hut_radius: 256.0,
            center_biome: Some(swamp),
        };
        let (_, quad_hits) = find_confirmed_quad_with_biome_filters(
            54382,
            1,
            quad_recipe,
            version,
            Some(plains),
            NearbyBiomeFilter::new(plains, 1),
            Some(1),
        );
        assert_eq!(quad_hits.len(), 1);
        assert_eq!((quad_hits[0].afk_x, quad_hits[0].afk_z), (-68.0, 380.0));
    }
}
