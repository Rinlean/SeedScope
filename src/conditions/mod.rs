//! Horizontal cluster geometry and deterministic candidate order.

use crate::placement::{chunk_to_block_center, get_structure_chunk};
use crate::structures::SWAMP_HUT;
use std::ops::RangeInclusive;

type Point = (f64, f64);

struct SearchArea {
    x: RangeInclusive<i32>,
    z: RangeInclusive<i32>,
    target: Point,
    target_radius_sq: f64,
    hut_radius: f64,
}

impl SearchArea {
    fn new(target: Point, target_radius: f64, hut_radius: f64) -> Option<Self> {
        if target_radius < 0.0 || hut_radius < 0.0 {
            return None;
        }
        let reach = target_radius + hut_radius;
        Some(Self {
            x: region_bounds(target.0, reach)?,
            z: region_bounds(target.1, reach)?,
            target,
            target_radius_sq: target_radius * target_radius,
            hut_radius,
        })
    }

    fn contains_cluster<const N: usize>(&self, center: Point, huts: &[Point; N]) -> bool {
        distance_sq(center, self.target) <= self.target_radius_sq
            && huts
                .iter()
                .all(|&hut| distance_sq(center, hut) <= self.hut_radius * self.hut_radius)
    }
}

fn region_bounds(center: f64, reach: f64) -> Option<RangeInclusive<i32>> {
    let min = center - reach;
    let max = center + reach;
    let supported = (i32::MIN as f64)..=(i32::MAX as f64);
    if !supported.contains(&min) || !supported.contains(&max) {
        return None;
    }
    // Floor division also includes the placement region containing a negative edge.
    Some(region_at(min)..=region_at(max))
}

fn region_at(block: f64) -> i32 {
    let region_width = f64::from(SWAMP_HUT.spacing) * 16.0;
    (block / region_width).floor() as i32
}

/// Checks whether a search area with positive radii fits within signed block coordinates.
pub fn supports_search_area(target: Point, target_radius: f64, hut_radius: f64) -> bool {
    target_radius > 0.0
        && hut_radius > 0.0
        && SearchArea::new(target, target_radius, hut_radius).is_some()
}

fn hut_center(seed: i64, region_x: i32, region_z: i32) -> Point {
    // SearchArea bounds the regions to the signed block domain.
    let (x, z) = get_structure_chunk(seed, region_x, region_z, &SWAMP_HUT);
    chunk_to_block_center(x, z)
}

fn distance_sq(a: Point, b: Point) -> f64 {
    let dx = a.0 - b.0;
    let dz = a.1 - b.1;
    dx * dx + dz * dz
}

fn centroid<const N: usize>(huts: &[Point; N]) -> Point {
    let (x, z) = huts
        .iter()
        .fold((0.0, 0.0), |(x, z), hut| (x + hut.0, z + hut.1));
    (x / N as f64, z / N as f64)
}

#[derive(Debug, Clone)]
pub struct DoubleHutMatch {
    pub seed: i64,
    pub afk_x: f64,
    pub afk_z: f64,
    pub hut1: (f64, f64),
    pub hut2: (f64, f64),
}

impl DoubleHutMatch {
    pub fn hut_coords(&self) -> [(f64, f64); 2] {
        [self.hut1, self.hut2]
    }
}

/// Two huts in distinct regions around a shared midpoint.
#[derive(Debug, Clone, Copy)]
pub struct DoubleHutCondition {
    pub max_spawn_dist: f64,
    pub max_afk_radius: f64,
}

impl DoubleHutCondition {
    pub fn evaluate(&self, seed: i64) -> Option<DoubleHutMatch> {
        self.evaluate_at(seed, (0.0, 0.0))
    }

    pub fn evaluate_at(&self, seed: i64, target: Point) -> Option<DoubleHutMatch> {
        self.find_at(seed, target, |_| true)
    }

    pub fn find_at(
        &self,
        seed: i64,
        target: Point,
        mut accepts: impl FnMut(&DoubleHutMatch) -> bool,
    ) -> Option<DoubleHutMatch> {
        let area = SearchArea::new(target, self.max_spawn_dist, self.max_afk_radius)?;
        // Distinct regions leave at least this many blocks between hut centers.
        let min_hut_gap = f64::from(SWAMP_HUT.spacing - SWAMP_HUT.chunk_range + 1) * 16.0;
        let max_pair_span = area.hut_radius * 2.0;
        if max_pair_span < min_hut_gap {
            return None;
        }
        for x in area.x.clone() {
            for z in area.z.clone() {
                let first = hut_center(seed, x, z);
                // A pair with a shared midpoint cannot span more than two hut radii.
                let last_x = (*area.x.end()).min(region_at(first.0 + max_pair_span));
                let min_z = (*area.z.start()).max(region_at(first.1 - max_pair_span));
                let max_z = (*area.z.end()).min(region_at(first.1 + max_pair_span));
                for other_x in x..=last_x {
                    let first_z = if other_x == x { z + 1 } else { min_z };
                    for other_z in first_z..=max_z {
                        let second = hut_center(seed, other_x, other_z);
                        let huts = [first, second];
                        let center = centroid(&huts);
                        if area.contains_cluster(center, &huts) {
                            let candidate = DoubleHutMatch {
                                seed,
                                afk_x: center.0,
                                afk_z: center.1,
                                hut1: first,
                                hut2: second,
                            };
                            if accepts(&candidate) {
                                return Some(candidate);
                            }
                        }
                    }
                }
            }
        }
        None
    }
}

#[derive(Debug, Clone)]
pub struct QuadHutMatch {
    pub seed: i64,
    pub afk_x: f64,
    pub afk_z: f64,
    pub huts: [(f64, f64); 4],
}

impl QuadHutMatch {
    pub fn hut_coords(&self) -> [(f64, f64); 4] {
        self.huts
    }
}

/// Four huts in one contiguous 2×2 square of placement regions.
#[derive(Debug, Clone, Copy)]
pub struct QuadHutCondition {
    pub max_spawn_dist: f64,
    pub max_afk_radius: f64,
}

impl QuadHutCondition {
    pub fn evaluate(&self, seed: i64) -> Option<QuadHutMatch> {
        self.evaluate_at(seed, (0.0, 0.0))
    }

    pub fn evaluate_at(&self, seed: i64, target: Point) -> Option<QuadHutMatch> {
        self.find_at(seed, target, |_| true)
    }

    pub fn find_at(
        &self,
        seed: i64,
        target: Point,
        mut accepts: impl FnMut(&QuadHutMatch) -> bool,
    ) -> Option<QuadHutMatch> {
        let area = SearchArea::new(target, self.max_spawn_dist, self.max_afk_radius)?;
        for x in *area.x.start()..*area.x.end() {
            for z in *area.z.start()..*area.z.end() {
                let huts = [(x, z), (x, z + 1), (x + 1, z), (x + 1, z + 1)]
                    .map(|(rx, rz)| hut_center(seed, rx, rz));
                let center = centroid(&huts);
                if area.contains_cluster(center, &huts) {
                    let candidate = QuadHutMatch {
                        seed,
                        afk_x: center.0,
                        afk_z: center.1,
                        huts,
                    };
                    if accepts(&candidate) {
                        return Some(candidate);
                    }
                }
            }
        }
        None
    }
}
