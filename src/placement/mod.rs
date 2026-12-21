//! Region-grid math: given a world seed and a structure's placement config,
//! compute which chunk within a region that structure attempts to generate
//! at. Depends on `rng` and `structures`.
//!
//! Verified field-for-field against cubiomes' finders.c getStructureChunkInRegion().

use crate::rng::JavaLcg;
use crate::structures::StructureConfig;

/// Returns the (chunk_x, chunk_z) a structure attempts placement at within
/// the given region, in absolute chunk coordinates.
#[inline(always)]
pub fn get_structure_chunk(
    world_seed: i64,
    region_x: i32,
    region_z: i32,
    config: &StructureConfig,
) -> (i32, i32) {
    let region_seed = (region_x as i64)
        .wrapping_mul(341873128712)
        .wrapping_add((region_z as i64).wrapping_mul(132897987541))
        .wrapping_add(world_seed)
        .wrapping_add(config.salt);

    let mut rng = JavaLcg::new(region_seed);
    let chunk_x = rng.next_int(config.chunk_range);
    let chunk_z = rng.next_int(config.chunk_range);

    (
        region_x.wrapping_mul(config.spacing).wrapping_add(chunk_x),
        region_z.wrapping_mul(config.spacing).wrapping_add(chunk_z),
    )
}

/// Convenience: block-space center of a structure's chunk (chunk origin + 8).
#[inline(always)]
pub fn chunk_to_block_center(chunk_x: i32, chunk_z: i32) -> (f64, f64) {
    (chunk_x as f64 * 16.0 + 8.0, chunk_z as f64 * 16.0 + 8.0)
}

// Cubiomes uses direct modulo, including the rare Java rejection tail.
pub fn feature_chunk(seed: i64, rx: i32, rz: i32, c: &StructureConfig) -> (i32, i32) {
    spread(seed, rx, rz, c, false)
}
pub fn get_large_structure_chunk(seed: i64, rx: i32, rz: i32, c: &StructureConfig) -> (i32, i32) {
    spread(seed, rx, rz, c, true)
}
fn spread(seed: i64, rx: i32, rz: i32, c: &StructureConfig, triangular: bool) -> (i32, i32) {
    let mut rng = JavaLcg::new(
        seed.wrapping_add(rx as i64 * 341873128712)
            .wrapping_add(rz as i64 * 132897987541)
            .wrapping_add(c.salt),
    );
    let mut draw = || rng.next_bits(31) % c.chunk_range;
    let mut offset = || {
        if triangular {
            (draw() + draw()) / 2
        } else {
            draw()
        }
    };
    (rx * c.spacing + offset(), rz * c.spacing + offset())
}
pub fn set_attempt_seed(seed: i64, x: i32, z: i32) -> JavaLcg {
    let mut rng = JavaLcg::new(seed ^ i64::from(x >> 4) ^ (i64::from(z >> 4) << 4));
    rng.next_bits(31);
    rng
}
pub fn chunk_generate_rnd(seed: i64, x: i32, z: i32) -> JavaLcg {
    let mut rng = JavaLcg::new(seed);
    let mut long =
        || (i64::from(rng.next_bits(32)) << 32).wrapping_add(i64::from(rng.next_bits(32)));
    JavaLcg::new(seed ^ long().wrapping_mul(x.into()) ^ long().wrapping_mul(z.into()))
}
pub fn village_nearby(seed: i64, x: i32, z: i32) -> bool {
    use crate::structures::VILLAGE;
    let regions =
        |v: i32| (v - 10).div_euclid(VILLAGE.spacing)..=(v + 10).div_euclid(VILLAGE.spacing);
    regions(x).any(|rx| {
        regions(z).any(|rz| {
            let (a, b) = feature_chunk(seed, rx, rz, &VILLAGE);
            x.abs_diff(a) <= 10 && z.abs_diff(b) <= 10
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::structures::SWAMP_HUT;

    #[test]
    fn cubiomes_placement() {
        use crate::{
            biome::{candidate, JavaVersion::*},
            structures::{OverworldStructure::*, *},
        };
        for v in [V1_21_1, V1_21_4] {
            for s in [i64::MIN, -1, 0, 42, i64::MAX] {
                for x in -16..=16 {
                    for z in -16..=16 {
                        assert_eq!(
                            candidate(v, Monument, s, x, z),
                            Some(get_large_structure_chunk(s, x, z, &MONUMENT))
                        );
                        let (a, b) = feature_chunk(s, x, z, &PILLAGER_OUTPOST);
                        assert_eq!(
                            candidate(v, PillagerOutpost, s, x, z),
                            (set_attempt_seed(s, a, b).next_int(5) == 0).then_some((a, b))
                        );
                        let mut excluded = false;
                        for i in x - 2..=x + 2 {
                            for j in z - 2..=z + 2 {
                                let (u, w) = candidate(v, Village, s, i, j).unwrap();
                                excluded |= a.abs_diff(u) <= 10 && b.abs_diff(w) <= 10;
                            }
                        }
                        assert_eq!(village_nearby(s, a, b), excluded);
                    }
                }
            }
        }
    }
    #[test]
    fn matches_verified_swamp_hut_placement() {
        assert_eq!(get_structure_chunk(0, 0, 0, &SWAMP_HUT), (0, 18));
        assert_eq!(get_structure_chunk(0, 1, 0, &SWAMP_HUT), (32, 19));
        assert_eq!(get_structure_chunk(0, -1, -1, &SWAMP_HUT), (-30, -9));
    }
}
