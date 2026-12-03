use mc_seed_finder::{
    biome::{CenterBiome, JavaVersion},
    find_confirmed_double_with_target_biome, find_confirmed_quad_with_target_biome,
    HutSearchRecipe,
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
