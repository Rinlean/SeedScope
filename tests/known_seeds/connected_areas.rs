use super::*;
use mc_seed_finder::conditions::CoordinateDimension;

use std::ffi::c_void;
extern "C" {
    fn oracle_new_java(patch: i32) -> *mut c_void;
    fn oracle_apply_seed(h: *mut c_void, seed: i64);
    fn oracle_estimate_spawn(h: *const c_void, x: *mut i32, z: *mut i32);
    fn oracle_biome_at(h: *const c_void, x: i32, y: i32, z: i32) -> i32;
    fn oracle_free(h: *mut c_void);
}

// Sample each Y=64 block directly, independently of the engine's bulk grid.
fn sample(patch: i32, seed: i64, fixed: Option<(i32, i32)>) -> ((i32, i32), Grid) {
    let mut cells = Vec::with_capacity(257 * 257);
    // SAFETY: shim.c owns the generator. Seed a fresh, non-null handle, use
    // it only on this thread and release it after the last scalar lookup.
    unsafe {
        let h = oracle_new_java(patch);
        assert!(!h.is_null());
        oracle_apply_seed(h, seed);
        let (x, z) = fixed.unwrap_or_else(|| {
            let (mut x, mut z) = (0, 0);
            oracle_estimate_spawn(h, &mut x, &mut z);
            (x, z)
        });
        for dz in -R..=R {
            for dx in -R..=R {
                cells.push(oracle_biome_at(h, x + dx, 64, z + dz));
            }
        }
        oracle_free(h);
        (
            (x, z),
            Grid(
                cells
                    .into_iter()
                    .map(|id| u8::try_from(id).unwrap())
                    .collect(),
            ),
        )
    }
}

// Vanilla ProtoChunk palettes and block lookups. See connected-areas.md.
fn vanilla_grid(g: &Grid, data: &str, differing_blocks: usize) -> Grid {
    let mut lines = data.lines();
    let palette: Vec<_> = lines
        .next()
        .unwrap()
        .split_whitespace()
        .map(|name| {
            name.parse::<mc_seed_finder::biome::CenterBiome>()
                .unwrap()
                .id()
        })
        .collect();
    let cells: Vec<_> = lines
        .flat_map(|line| {
            assert_eq!(line.len(), 257);
            line.bytes().map(|digit| palette[(digit - b'0') as usize])
        })
        .collect();
    assert_eq!(cells.len(), g.0.len());
    // Pin known generator discrepancies separately from the rule decisions.
    assert_eq!(
        cells.iter().zip(&g.0).filter(|(a, b)| a != b).count(),
        differing_blocks
    );
    Grid(cells)
}

fn projected_target() -> (i32, i32) {
    let (x, z) = CoordinateDimension::Nether.project_to_overworld((-0.1875, -0.0625));
    (x.floor() as i32, z.floor() as i32)
}

const JAVA_PATCHES: [i32; 2] = [1, 4]; // Java 1.21.1 and 1.21.4
const SNOWY_BEACH: u8 = 26;
const SNOWY_PLAINS: u8 = 12;

#[test]
fn forest_at_estimated_spawn_reaches_the_window_edge() {
    for patch in JAVA_PATCHES {
        let (target, g) = sample(patch, 0, None);
        assert_eq!(target, (-24, 8));
        let vanilla = vanilla_grid(&g, include_str!("area-0.txt"), 17);
        for g in [&vanilla, &g] {
            assert_eq!(g.patch(&[FOREST], 0, 128), Match);
            assert_eq!(g.patch(&[FOREST], 0, 129), Incomplete);
            assert_eq!(g.patch(&[PLAINS], 0, 1), NoMatch);
            assert_eq!(g.patch(&[PLAINS], 127, 11), Match);
            assert_eq!(g.island(1, 255), NoMatch);
        }
    }
}

#[test]
fn projected_snowy_beach_has_an_enclosed_island() {
    let target = projected_target();
    assert_eq!(target, (-2, -1));
    for patch in JAVA_PATCHES {
        let (_, g) = sample(patch, 945, Some(target));
        let vanilla = vanilla_grid(&g, include_str!("area-945.txt"), 55);
        for g in [&vanilla, &g] {
            // Vanilla counts 7,487 blocks and Cubiomes counts 7,484.
            assert_eq!(g.island(29, 30), Match);
            assert_eq!(g.island(1, 29), NoMatch);
            assert_eq!(g.island(30, 255), NoMatch);
            assert_eq!(g.patch(&[SNOWY_BEACH], 0, 11), Match);
            assert_eq!(g.patch(&[SNOWY_BEACH], 0, 12), NoMatch);
            assert_eq!(g.patch(&[SNOWY_PLAINS], 0, 1), NoMatch);
            assert_eq!(g.patch(&[SNOWY_PLAINS], 127, 5), Match);
        }
    }
}

#[test]
fn same_projected_target_in_deep_ocean_rejects_both_filters() {
    for patch in JAVA_PATCHES {
        let (_, g) = sample(patch, 1, Some(projected_target()));
        let vanilla = vanilla_grid(&g, include_str!("area-1.txt"), 0);
        for g in [&vanilla, &g] {
            assert_eq!(g.0[g.0.len() / 2], 24);
            assert_eq!(g.island(1, 255), NoMatch);
            assert_eq!(g.patch(&[SNOWY_BEACH], 127, 1), NoMatch);
        }
    }
}
