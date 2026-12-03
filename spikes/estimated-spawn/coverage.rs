use mc_seed_finder::{
    biome::{BiomeOracle, JavaVersion},
    conditions::{DoubleHutCondition, QuadHutCondition},
    spawn::{
        find_confirmed_double_near_spawn, find_confirmed_quad_near_spawn, EstimatedSpawnRecipe,
    },
};
use std::{ffi::c_void, time::Instant};

#[repr(C)]
struct Pos {
    x: i32,
    z: i32,
}

extern "C" {
    fn oracle_new_java(patch: i32) -> *mut c_void;
    fn oracle_apply_seed(generator: *mut c_void, seed: i64);
    fn oracle_free(generator: *mut c_void);
    fn estimateSpawn(generator: *const c_void, rng: *mut u64) -> Pos;
}

const TARGET_RADIUS: f64 = 512.0;
const SPAWN_BOUND: f64 = 2576.0;

#[derive(Debug, PartialEq)]
struct Match {
    seed: i64,
    target: (f64, f64),
    afk: (f64, f64),
    huts: Vec<(f64, f64)>,
}

fn estimate_seed(
    seed: i64,
    hut_radius: f64,
    quad: bool,
    oracle: &mut BiomeOracle,
    generator: *mut c_void,
) -> Option<Match> {
    // The caller owns an initialized Overworld generator for this profile.
    // Cubiomes accepts a null RNG output pointer.
    let spawn = unsafe {
        oracle_apply_seed(generator, seed);
        estimateSpawn(generator, std::ptr::null_mut())
    };
    let target = (f64::from(spawn.x), f64::from(spawn.z));
    assert!(target.0.hypot(target.1) <= SPAWN_BOUND);
    match quad {
        true => QuadHutCondition {
            max_spawn_dist: TARGET_RADIUS,
            max_afk_radius: hut_radius,
        }
        .find_at(seed, target, |candidate| {
            oracle.check_all_swamp(seed, &candidate.huts)
        })
        .map(|hit| Match {
            seed,
            target,
            afk: (hit.afk_x, hit.afk_z),
            huts: hit.huts.to_vec(),
        }),
        false => DoubleHutCondition {
            max_spawn_dist: TARGET_RADIUS,
            max_afk_radius: hut_radius,
        }
        .find_at(seed, target, |candidate| {
            oracle.check_all_swamp(seed, &candidate.hut_coords())
        })
        .map(|hit| Match {
            seed,
            target,
            afk: (hit.afk_x, hit.afk_z),
            huts: hit.hut_coords().to_vec(),
        }),
    }
}

fn main() {
    for (first, count, patch, quad, hut_radius) in [
        (0, 10_000, 4, false, 128.0),
        (-2500, 5000, 1, false, 128.0),
        (54000, 1200, 4, true, 256.0),
        (i64::MIN, 100, 1, true, 256.0),
        (i64::MAX - 99, 100, 4, false, 128.0),
    ] {
        let profile = if patch == 1 {
            JavaVersion::V1_21_1
        } else {
            JavaVersion::V1_21_4
        };
        let generator = unsafe { oracle_new_java(patch) };
        assert!(!generator.is_null());
        let mut oracle = BiomeOracle::for_java_version(profile);
        let start = Instant::now();
        let reference: Vec<_> = (0..count)
            .filter_map(|offset| {
                estimate_seed(first + offset, hut_radius, quad, &mut oracle, generator)
            })
            .collect();
        let direct = start.elapsed();
        let start = Instant::now();
        let recipe = EstimatedSpawnRecipe {
            target_radius: TARGET_RADIUS,
            hut_radius,
            center_biome: None,
            target_biome: None,
        };
        let matches: Vec<_> = if quad {
            find_confirmed_quad_near_spawn(first, count, recipe, profile, Some(1))
                .1
                .into_iter()
                .map(|result| Match {
                    seed: result.hit.seed,
                    target: (f64::from(result.target.0), f64::from(result.target.1)),
                    afk: (result.hit.afk_x, result.hit.afk_z),
                    huts: result.hit.huts.to_vec(),
                })
                .collect()
        } else {
            find_confirmed_double_near_spawn(first, count, recipe, profile, Some(1))
                .1
                .into_iter()
                .map(|result| Match {
                    seed: result.hit.seed,
                    target: (f64::from(result.target.0), f64::from(result.target.1)),
                    afk: (result.hit.afk_x, result.hit.afk_z),
                    huts: result.hit.hut_coords().to_vec(),
                })
                .collect()
        };
        let prefilter = start.elapsed();
        unsafe { oracle_free(generator) };
        assert_eq!(matches, reference);
        let mode = if quad { "quad" } else { "double" };
        println!("Java {profile} {mode} {first} +{count}, hut radius {hut_radius}: direct {direct:.3?}; production {prefilter:.3?}; {} exact rows; first {:?}",
            reference.len(), reference.first());
    }
}
