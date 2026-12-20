//! Independent reference for 257 × 257 row-major biome samples centered on (0, 0).
use std::ops::RangeInclusive;

// IDs from oracle/cubiomes/biomes.h, including deep warm ocean.
const OCEANS: [u8; 10] = [0, 10, 24, 44, 45, 46, 47, 48, 49, 50];
const PLAINS: u8 = 1;
const FOREST: u8 = 4;
const RIVER: u8 = 7;
const FROZEN_RIVER: u8 = 11;
const LAND: &[u8] = &[PLAINS, FOREST];
const R: i32 = 128;

#[path = "../src/biome/areas.rs"]
mod areas;
use areas::Outcome;
use Outcome::*;

struct Grid(Vec<u8>);

impl Grid {
    fn sea() -> Self {
        Self(vec![0; 257 * 257])
    }

    fn paint(&mut self, xs: RangeInclusive<i32>, zs: RangeInclusive<i32>, biome: u8) {
        for z in zs {
            for x in xs.clone() {
                assert!(x.abs() <= R && z.abs() <= R);
                self.0[((z + R) * 257 + x + R) as usize] = biome;
            }
        }
    }

    fn patch(&self, selected: &[u8], radius: i32, min: usize) -> Outcome {
        let expected = self.measure(|id| selected.contains(&id), radius, min, None);
        assert_eq!(
            areas::Traversal::default().patch::<false>(
                &self.0,
                selected.iter().copied(),
                radius,
                min
            ),
            expected
        );
        expected
    }

    fn island(&self, min: usize, max: usize) -> Outcome {
        let expected = self.measure(|id| !OCEANS.contains(&id), 0, min, Some(max));
        assert_eq!(
            areas::Traversal::default().island::<false>(&self.0, min, max),
            expected
        );
        expected
    }

    // Enumerate whole components before checking selection. Radius zero selects
    // only the target. A maximum is present only for enclosed island queries.
    fn measure(
        &self,
        accept: impl Fn(u8) -> bool,
        radius: i32,
        min: usize,
        max: Option<usize>,
    ) -> Outcome {
        use std::collections::{BTreeSet, VecDeque};
        let mut remaining = BTreeSet::new();
        for (z, row) in self.0.chunks_exact(257).enumerate() {
            for (x, &id) in row.iter().enumerate() {
                if accept(id) {
                    remaining.insert((x as i32 - R, z as i32 - R));
                }
            }
        }

        let mut result = NoMatch;
        while let Some(start) = remaining.pop_first() {
            let mut queue = VecDeque::from([start]);
            let mut blocks = 0;
            let mut nearest_squared = i32::MAX;
            let mut open = false;
            while let Some((x, z)) = queue.pop_front() {
                blocks += 1;
                nearest_squared = nearest_squared.min(x * x + z * z);
                open |= x.abs() == R || z.abs() == R;
                for next in [(x - 1, z), (x + 1, z), (x, z - 1), (x, z + 1)] {
                    if remaining.remove(&next) {
                        queue.push_back(next);
                    }
                }
            }

            if nearest_squared > radius * radius || max.is_some_and(|limit| blocks > limit * 256) {
                continue;
            }
            if blocks >= min * 256 && (max.is_none() || !open) {
                return Match;
            }
            if open {
                result = Incomplete;
            }
        }
        result
    }
}

#[test]
fn one_block_on_circle_selects_the_entire_patch() {
    let mut g = Grid::sea();
    g.paint(10..=25, 0..=15, PLAINS);
    assert_eq!(g.patch(LAND, 0, 1), NoMatch);
    assert_eq!(g.patch(LAND, 9, 1), NoMatch);
    assert_eq!(g.patch(LAND, 10, 1), Match);
    g.paint(10..=10, 0..=0, 0);
    g.paint(26..=26, 1..=1, PLAINS);
    assert_eq!(g.patch(LAND, 10, 1), NoMatch);
}

#[test]
fn radius_one_selects_both_arms_joined_outside_the_disk() {
    let mut g = Grid::sea();
    for x in [-1, 1] {
        g.paint(x..=x, 0..=126, PLAINS);
    }
    g.paint(-1..=1, 127..=127, FOREST);
    assert_eq!(g.patch(&[PLAINS], 1, 1), NoMatch);
    assert_eq!(g.patch(LAND, 0, 1), NoMatch);
    assert_eq!(g.patch(LAND, 1, 1), Match);
    g.paint(0..=0, 127..=127, 0);
    assert_eq!(g.patch(LAND, 1, 1), NoMatch);
}

#[test]
fn diagonal_contact_does_not_join_two_halves() {
    let mut g = Grid::sea();
    g.paint(-15..=0, -7..=0, PLAINS);
    g.paint(1..=16, 1..=8, PLAINS);
    assert_eq!(g.patch(LAND, 2, 1), NoMatch);
    assert_eq!(g.island(1, 1), NoMatch);
    g.paint(0..=0, 1..=1, PLAINS);
    assert_eq!(g.patch(LAND, 0, 1), Match);
}

#[test]
fn chunk_thresholds_use_exact_block_counts() {
    let mut g = Grid::sea();
    g.paint(-8..=8, -7..=7, PLAINS); // 255
    assert_eq!(g.patch(LAND, 0, 1), NoMatch);
    assert_eq!(g.island(1, 1), NoMatch);
    g.paint(0..=0, 8..=8, PLAINS);
    assert_eq!(g.patch(LAND, 0, 1), Match);
    assert_eq!(g.island(1, 1), Match);
    g.paint(0..=0, 9..=9, PLAINS);
    assert_eq!(g.island(1, 1), NoMatch);
    assert_eq!(g.island(1, 2), Match);
}

#[test]
fn ocean_variants_block_the_target_and_both_rivers_bridge_land() {
    let mut g = Grid::sea();
    g.paint(-15..=-1, -3..=4, PLAINS); // 120
    g.paint(1..=15, -4..=4, FOREST); // 135
    for id in OCEANS {
        g.paint(0..=0, 0..=0, id);
        assert_eq!(g.island(1, 1), NoMatch, "ocean {id}");
    }
    for id in [RIVER, FROZEN_RIVER] {
        g.paint(0..=0, 0..=0, id);
        assert_eq!(g.island(1, 1), Match, "river {id}");
    }
}

#[test]
fn any_open_side_prevents_confirming_an_island() {
    for edge in [-R, R] {
        for vertical in [true, false] {
            let mut g = Grid::sea();
            g.paint(-8..=7, -8..=7, PLAINS);
            let path = edge.min(0)..=edge.max(0);
            if vertical {
                g.paint(0..=0, path, PLAINS);
            } else {
                g.paint(path, 0..=0, PLAINS);
            }
            assert_eq!(g.island(1, 2), Incomplete);
            assert_eq!(g.island(1, 1), NoMatch);
            assert_eq!(g.patch(LAND, 0, 1), Match);
            assert_eq!(g.patch(LAND, 0, 2), Incomplete);
        }
    }
}

#[test]
fn last_sample_can_prove_a_patch_but_not_enclose_an_island() {
    let mut g = Grid::sea();
    g.paint(0..=128, 0..=0, PLAINS);
    assert_eq!(g.island(1, 1), Incomplete);
    g.paint(1..=126, 1..=1, PLAINS); // 255 observed
    assert_eq!(g.patch(LAND, 0, 1), Incomplete);
    g.paint(128..=128, 1..=1, PLAINS);
    assert_eq!(g.patch(LAND, 0, 1), Match);
    assert_eq!(g.island(1, 1), Incomplete);
}

#[test]
fn incomplete_candidate_does_not_hide_a_later_match() {
    let mut g = Grid::sea();
    g.paint(0..=0, -128..=-127, PLAINS);
    assert_eq!(g.patch(LAND, 126, 1), NoMatch);
    assert_eq!(g.patch(LAND, 127, 1), Incomplete);
    g.paint(0..=15, 0..=15, PLAINS);
    assert_eq!(g.patch(LAND, 127, 1), Match);
}

#[test]
fn full_square_can_prove_the_largest_patch_minimum() {
    let mut g = Grid::sea();
    g.paint(-R..=R, -R..=R, FOREST);
    assert_eq!(g.patch(LAND, 0, 258), Match);
    g.paint(-R..=-R, 0..=1, 0);
    assert_eq!(g.patch(LAND, 0, 258), Incomplete);
}

#[test]
fn largest_enclosed_island_exceeds_254_chunks_by_one_block() {
    let mut g = Grid::sea();
    g.paint(-127..=127, -127..=127, PLAINS);
    assert_eq!(g.island(254, 254), NoMatch);
    assert_eq!(g.island(254, 255), Match);
}

#[path = "known_seeds/connected_areas.rs"]
mod known_seeds;

#[test]
fn inspection_counts_one_component_and_prefers_enclosed_ties() {
    let mut grid = Grid::sea();
    let mut t = areas::Traversal::default();
    grid.paint(-128..=-113, -8..=7, FOREST);
    grid.paint(0..=15, 0..=15, FOREST);
    assert_eq!(
        t.patch::<true>(&grid.0, [FOREST].into_iter(), 127, 1),
        Measured {
            blocks: 256,
            lower_bound: false
        }
    );
    grid.paint(-112..=-112, 0..=0, FOREST);
    assert_eq!(
        t.patch::<true>(&grid.0, [FOREST].into_iter(), 127, 1),
        Measured {
            blocks: 257,
            lower_bound: true
        }
    );
    assert_eq!(
        t.island::<true>(&grid.0, 1, 2),
        Measured {
            blocks: 256,
            lower_bound: false
        }
    );
    grid.paint(16..=128, 0..=0, FOREST);
    assert_eq!(t.island::<true>(&grid.0, 1, 2), Incomplete);
}
