//! Exact Minecraft Java slime-chunk predicate and cluster geometry.

use crate::rng::JavaLcg;
use std::ops::RangeInclusive;

/// Exact Minecraft Java `WorldgenRandom.seedSlimeChunk` predicate.
///
/// Preserves Java's 32-bit `int` multiplication wrapping before 64-bit widening
/// and addition, matching Minecraft Java 1.21.1 and 1.21.4 identically.
#[inline]
pub fn is_slime_chunk(world_seed: i64, chunk_x: i32, chunk_z: i32) -> bool {
    let a = chunk_x.wrapping_mul(chunk_x).wrapping_mul(4_987_142) as i64;
    let b = chunk_x.wrapping_mul(5_947_611) as i64;
    let c = (chunk_z.wrapping_mul(chunk_z) as i64).wrapping_mul(4_392_871);
    let d = chunk_z.wrapping_mul(389_711) as i64;
    let slime_seed = world_seed
        .wrapping_add(a)
        .wrapping_add(b)
        .wrapping_add(c)
        .wrapping_add(d)
        ^ 987_234_911_i64;
    JavaLcg::new(slime_seed).next_int(10) == 0
}

/// Filter requiring at least `min_count` slime chunks inside `search_radius`
/// of the Overworld target to fit within a single horizontal circle of radius
/// `cluster_radius`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SlimeClusterFilter {
    min_count: u16,
    search_radius: u16,
    cluster_radius: u16,
}

impl SlimeClusterFilter {
    pub const MIN_COUNT: u16 = 1;
    pub const MAX_COUNT: u16 = 64;
    pub const MIN_SEARCH_RADIUS: u16 = 16;
    pub const MAX_SEARCH_RADIUS: u16 = 512;
    pub const MIN_CLUSTER_RADIUS: u16 = 16;
    pub const MAX_CLUSTER_RADIUS: u16 = 128;

    pub fn new(min_count: u16, search_radius: u16, cluster_radius: u16) -> Option<Self> {
        ((Self::MIN_COUNT..=Self::MAX_COUNT).contains(&min_count)
            && (Self::MIN_SEARCH_RADIUS..=Self::MAX_SEARCH_RADIUS).contains(&search_radius)
            && (Self::MIN_CLUSTER_RADIUS..=Self::MAX_CLUSTER_RADIUS).contains(&cluster_radius))
        .then_some(Self {
            min_count,
            search_radius,
            cluster_radius,
        })
    }

    pub fn min_count(&self) -> u16 {
        self.min_count
    }

    pub fn search_radius(&self) -> u16 {
        self.search_radius
    }

    pub fn cluster_radius(&self) -> u16 {
        self.cluster_radius
    }

    pub fn supports_target(&self, (x, z): (f64, f64)) -> bool {
        chunk_bounds(x, self.search_radius).is_some()
            && chunk_bounds(z, self.search_radius).is_some()
    }
}

/// Detailed single-seed inspection output for a `SlimeClusterFilter`.
#[derive(Clone, Debug, PartialEq)]
pub struct SlimeClusterInspection {
    pub passed: bool,
    pub qualifying_count: usize,
    pub total_in_search: usize,
    pub measured_radius: Option<f64>,
    pub afk: Option<(f64, f64)>,
    pub chunks: Vec<(i32, i32)>,
}

fn chunk_bounds(coord: f64, radius: u16) -> Option<RangeInclusive<i32>> {
    if !coord.is_finite() {
        return None;
    }
    let r = f64::from(radius);
    let lo_block = coord - r;
    let hi_block = coord + r;
    if lo_block < f64::from(i32::MIN) || hi_block > f64::from(i32::MAX) {
        return None;
    }
    let min_c = (((lo_block - 8.0) / 16.0).ceil() as i32).saturating_sub(1);
    let max_c = (((hi_block - 8.0) / 16.0).floor() as i32).saturating_add(1);
    Some(min_c..=max_c)
}

#[inline]
fn chunk_center_i64(cx: i32, cz: i32) -> (i64, i64) {
    (i64::from(cx) * 16 + 8, i64::from(cz) * 16 + 8)
}

#[inline]
fn chunk_center_f64(cx: i32, cz: i32) -> (f64, f64) {
    (f64::from(cx) * 16.0 + 8.0, f64::from(cz) * 16.0 + 8.0)
}

/// Collects all slime chunks `(cx, cz)` whose block center `(cx*16 + 8, cz*16 + 8)`
/// lies within `search_radius` blocks of `(target_x, target_z)`, in deterministic
/// ascending `(cx, cz)` order.
pub fn collect_slime_chunks(
    seed: i64,
    target_x: f64,
    target_z: f64,
    search_radius: u16,
) -> Vec<(i32, i32)> {
    let (Some(cx_range), Some(cz_range)) = (
        chunk_bounds(target_x, search_radius),
        chunk_bounds(target_z, search_radius),
    ) else {
        return Vec::new();
    };
    let r = f64::from(search_radius);
    let r_sq = r * r;
    let mut chunks = Vec::new();
    for cx in cx_range {
        let bx = f64::from(cx) * 16.0 + 8.0;
        let dx = bx - target_x;
        let dx_sq = dx * dx;
        if dx_sq > r_sq {
            continue;
        }
        for cz in cz_range.clone() {
            let bz = f64::from(cz) * 16.0 + 8.0;
            let dz = bz - target_z;
            if dx_sq + dz * dz <= r_sq && is_slime_chunk(seed, cx, cz) {
                chunks.push((cx, cz));
            }
        }
    }
    chunks
}

/// Prunes points that have fewer than `min_count - 1` other points within
/// `2 * r` (a necessary condition for belonging to an enclosing circle of radius `r`).
fn prune_by_neighbors(points: &[(i64, i64)], min_count: usize, max_diam_sq: f64) -> Vec<(i64, i64)> {
    let need_others = min_count - 1;
    let mut out = Vec::with_capacity(points.len());
    for (i, &(xi, zi)) in points.iter().enumerate() {
        let mut neighbors = 0usize;
        for (j, &(xj, zj)) in points.iter().enumerate() {
            if i == j {
                continue;
            }
            let dx = (xj - xi) as f64;
            let dz = (zj - zi) as f64;
            if dx * dx + dz * dz <= max_diam_sq {
                neighbors += 1;
                if neighbors >= need_others {
                    out.push((xi, zi));
                    break;
                }
            }
        }
    }
    out
}

#[derive(Debug, Clone, Copy)]
struct RelativeCenter {
    anchor_x: i64,
    anchor_z: i64,
    offset_x: f64,
    offset_z: f64,
}

impl RelativeCenter {
    fn from_point((x, z): (i64, i64)) -> Self {
        Self {
            anchor_x: x,
            anchor_z: z,
            offset_x: 0.0,
            offset_z: 0.0,
        }
    }

    fn abs(self) -> (f64, f64) {
        (
            self.anchor_x as f64 + self.offset_x,
            self.anchor_z as f64 + self.offset_z,
        )
    }

    fn dist_sq_to(self, (bx, bz): (i64, i64)) -> f64 {
        let dx = (bx - self.anchor_x) as f64 - self.offset_x;
        let dz = (bz - self.anchor_z) as f64 - self.offset_z;
        dx * dx + dz * dz
    }
}

/// Finds a deterministic circle center of radius `r` covering at least `min_count`
/// points from `points` (for `min_count >= 2`), preserving relative offsets from an
/// integer anchor to avoid `f64` precision loss at large coordinates.
fn find_cluster_center(
    points: &[(i64, i64)],
    min_count: usize,
    r: f64,
) -> Option<RelativeCenter> {
    if min_count < 2 || points.len() < min_count || !r.is_finite() || r < 0.0 {
        return None;
    }
    let max_diam = 2.0 * r;
    let max_diam_sq = max_diam * max_diam * (1.0 + 1e-12);

    if min_count == 2 {
        for i in 0..points.len() {
            let (xi, zi) = points[i];
            for &(xj, zj) in &points[(i + 1)..] {
                let dx = (xj - xi) as f64;
                let dz = (zj - zi) as f64;
                if dx * dx + dz * dz <= max_diam_sq {
                    return Some(RelativeCenter {
                        anchor_x: xi,
                        anchor_z: zi,
                        offset_x: 0.5 * dx,
                        offset_z: 0.5 * dz,
                    });
                }
            }
        }
        return None;
    }

    let pruned = prune_by_neighbors(points, min_count, max_diam_sq);
    if pruned.len() < min_count {
        return None;
    }

    let r_sq = r * r;
    let r_sq_tol = r_sq * (1.0 + 1e-12);

    for i in 0..pruned.len() {
        let (xi, zi) = pruned[i];
        for j in (i + 1)..pruned.len() {
            let (xj, zj) = pruned[j];
            let dx_i = xj - xi;
            let dz_i = zj - zi;
            let d2_i = dx_i * dx_i + dz_i * dz_i;
            if d2_i == 0 {
                continue;
            }
            let dx = dx_i as f64;
            let dz = dz_i as f64;
            let d2 = d2_i as f64;
            if d2 > max_diam_sq {
                continue;
            }
            let mx = 0.5 * dx;
            let mz = 0.5 * dz;
            let h2 = (r_sq - 0.25 * d2).max(0.0);
            let scale = (h2 / d2).sqrt();

            let centers = if h2 > 0.0 {
                [
                    Some((mx - dz * scale, mz + dx * scale)),
                    Some((mx + dz * scale, mz - dx * scale)),
                ]
            } else {
                [Some((mx, mz)), None]
            };

            for (cx, cz) in centers.into_iter().flatten() {
                let mut count = 2usize;
                for (k, &(xk, zk)) in pruned.iter().enumerate() {
                    if k == i || k == j {
                        continue;
                    }
                    let px_i = xk - xi;
                    let pz_i = zk - zi;
                    if ((px_i * px_i + pz_i * pz_i) as f64) > max_diam_sq {
                        continue;
                    }
                    let ddx = (px_i as f64) - cx;
                    let ddz = (pz_i as f64) - cz;
                    if ddx * ddx + ddz * ddz <= r_sq_tol {
                        count += 1;
                        if count >= min_count {
                            return Some(RelativeCenter {
                                anchor_x: xi,
                                anchor_z: zi,
                                offset_x: cx,
                                offset_z: cz,
                            });
                        }
                    }
                }
            }
        }
    }
    None
}

/// Fast check returning whether at least `filter.min_count()` slime chunks within
/// `filter.search_radius()` of `(target_x, target_z)` fit in a circle of radius
/// `filter.cluster_radius()`.
pub fn matches_slime_cluster(
    seed: i64,
    target_x: f64,
    target_z: f64,
    filter: &SlimeClusterFilter,
) -> bool {
    let chunks = collect_slime_chunks(seed, target_x, target_z, filter.search_radius);
    let min_count = usize::from(filter.min_count);
    if chunks.len() < min_count {
        return false;
    }
    if min_count == 1 {
        return true;
    }
    let points: Vec<(i64, i64)> = chunks
        .into_iter()
        .map(|(cx, cz)| chunk_center_i64(cx, cz))
        .collect();
    find_cluster_center(&points, min_count, f64::from(filter.cluster_radius)).is_some()
}

/// Detailed inspection of a `SlimeClusterFilter` at `(target_x, target_z)`.
pub fn inspect_slime_cluster(
    seed: i64,
    target_x: f64,
    target_z: f64,
    filter: &SlimeClusterFilter,
) -> SlimeClusterInspection {
    let all_chunks = collect_slime_chunks(seed, target_x, target_z, filter.search_radius);
    let total_in_search = all_chunks.len();
    let min_count = usize::from(filter.min_count);

    if total_in_search < min_count {
        return SlimeClusterInspection {
            passed: false,
            qualifying_count: 0,
            total_in_search,
            measured_radius: None,
            afk: None,
            chunks: Vec::new(),
        };
    }

    let cluster_r = f64::from(filter.cluster_radius);
    let cluster_r_sq_tol = cluster_r * cluster_r * (1.0 + 1e-12);

    if min_count == 1 {
        let mut best_chunk = all_chunks[0];
        let mut best_d2 = f64::INFINITY;
        for &(cx, cz) in &all_chunks {
            let (bx, bz) = chunk_center_f64(cx, cz);
            let dx = bx - target_x;
            let dz = bz - target_z;
            let d2 = dx * dx + dz * dz;
            if d2 < best_d2 {
                best_d2 = d2;
                best_chunk = (cx, cz);
            }
        }
        let afk_center = RelativeCenter::from_point(chunk_center_i64(best_chunk.0, best_chunk.1));
        let chunks = chunks_within_radius(&all_chunks, afk_center, cluster_r_sq_tol);
        let qualifying_count = chunks.len();
        return SlimeClusterInspection {
            passed: true,
            qualifying_count,
            total_in_search,
            measured_radius: Some(0.0),
            afk: Some(afk_center.abs()),
            chunks,
        };
    }

    let points: Vec<(i64, i64)> = all_chunks
        .iter()
        .map(|&(cx, cz)| chunk_center_i64(cx, cz))
        .collect();

    if min_count == 2 {
        let mut best_d2 = f64::INFINITY;
        let mut best_afk = RelativeCenter::from_point(points[0]);
        for i in 0..points.len() {
            let (xi, zi) = points[i];
            for &(xj, zj) in &points[(i + 1)..] {
                let dx = (xj - xi) as f64;
                let dz = (zj - zi) as f64;
                let d2 = dx * dx + dz * dz;
                if d2 < best_d2 {
                    best_d2 = d2;
                    best_afk = RelativeCenter {
                        anchor_x: xi,
                        anchor_z: zi,
                        offset_x: 0.5 * dx,
                        offset_z: 0.5 * dz,
                    };
                }
            }
        }
        let measured_r = 0.5 * best_d2.sqrt();
        let max_diam = 2.0 * cluster_r;
        let passed = best_d2 <= max_diam * max_diam * (1.0 + 1e-12);
        let collect_r_sq_tol = if passed {
            cluster_r_sq_tol
        } else {
            measured_r * measured_r * (1.0 + 1e-12)
        };
        let chunks = chunks_within_radius(&all_chunks, best_afk, collect_r_sq_tol);
        let qualifying_count = if passed {
            chunks.len()
        } else {
            count_chunks_within_radius(&chunks, best_afk, cluster_r_sq_tol)
        };
        return SlimeClusterInspection {
            passed,
            qualifying_count,
            total_in_search,
            measured_radius: Some(measured_r),
            afk: Some(best_afk.abs()),
            chunks,
        };
    }

    // min_count >= 3: exact pass check, then 32-step binary search for tightest radius + center.
    let initial_pass = find_cluster_center(&points, min_count, cluster_r);
    let passed = initial_pass.is_some();

    let (mut lo, mut hi, mut best_afk) = if let Some(center) = initial_pass {
        (0.0_f64, cluster_r, center)
    } else {
        let mut max_d2 = 0.0_f64;
        for i in 0..points.len() {
            let (xi, zi) = points[i];
            for &(xj, zj) in &points[(i + 1)..] {
                let dx = (xj - xi) as f64;
                let dz = (zj - zi) as f64;
                max_d2 = max_d2.max(dx * dx + dz * dz);
            }
        }
        let upper = max_d2.sqrt().max(cluster_r);
        let upper_center = find_cluster_center(&points, min_count, upper)
            .unwrap_or_else(|| RelativeCenter::from_point(points[0]));
        (cluster_r, upper, upper_center)
    };

    for _ in 0..32 {
        let mid = 0.5 * (lo + hi);
        if let Some(center) = find_cluster_center(&points, min_count, mid) {
            hi = mid;
            best_afk = center;
        } else {
            lo = mid;
        }
    }

    let measured_r = hi;
    let collect_r_sq_tol = if passed {
        cluster_r_sq_tol
    } else {
        measured_r * measured_r * (1.0 + 1e-12)
    };
    let chunks = chunks_within_radius(&all_chunks, best_afk, collect_r_sq_tol);
    let qualifying_count = if passed {
        chunks.len()
    } else {
        count_chunks_within_radius(&chunks, best_afk, cluster_r_sq_tol)
    };

    SlimeClusterInspection {
        passed,
        qualifying_count,
        total_in_search,
        measured_radius: Some(measured_r),
        afk: Some(best_afk.abs()),
        chunks,
    }
}

fn chunks_within_radius(
    all_chunks: &[(i32, i32)],
    center: RelativeCenter,
    r_sq_tol: f64,
) -> Vec<(i32, i32)> {
    all_chunks
        .iter()
        .copied()
        .filter(|&(cx, cz)| center.dist_sq_to(chunk_center_i64(cx, cz)) <= r_sq_tol)
        .collect()
}

fn count_chunks_within_radius(
    chunks: &[(i32, i32)],
    center: RelativeCenter,
    r_sq_tol: f64,
) -> usize {
    chunks
        .iter()
        .filter(|&&(cx, cz)| center.dist_sq_to(chunk_center_i64(cx, cz)) <= r_sq_tol)
        .count()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_seeds_slime_chunks_match_java_formula() {
        let cases: [(i64, &[(i32, i32)]); 3] = [
            (0, &[(-2, 0), (1, -3), (2, -3), (2, 2), (2, 4), (4, 2)]),
            (2120, &[(-4, -2), (-3, 2), (1, -3), (1, 0), (2, -3), (3, -2)]),
            (
                -9_007_199_254_754_573,
                &[(-2, -2), (0, 0), (1, -2), (2, -2), (3, -4), (4, -4), (4, 2)],
            ),
        ];
        for (seed, expected) in cases {
            let mut actual = Vec::new();
            for cx in -4..=4 {
                for cz in -4..=4 {
                    if is_slime_chunk(seed, cx, cz) {
                        actual.push((cx, cz));
                    }
                }
            }
            assert_eq!(actual, expected, "slime chunks mismatch for seed {seed}");
        }

        // Verify approximate 10% density across a 40x40 chunk grid around origin for seed 0.
        let mut count = 0usize;
        for cx in -20..20 {
            for cz in -20..20 {
                if is_slime_chunk(0, cx, cz) {
                    count += 1;
                }
            }
        }
        assert!(
            (120..=200).contains(&count),
            "expected ~160 slime chunks in 1600 chunks, got {count}"
        );
    }

    #[test]
    fn wrapping_32bit_math_handles_large_positive_and_negative_coords_and_64bit_seeds() {
        // Large chunk coords where cx*cx*4987142 and cz*cz overflow i32.
        let coords: [(i32, i32); 7] = [
            (0, 0),
            (-1, -1),
            (1000, -1000),
            (30_000, 30_000),
            (-30_000, -30_000),
            (1_000_000, -1_000_000),
            (-1_875_000, 1_875_000),
        ];
        let seeds = [
            0_i64,
            1_i64,
            -1_i64,
            2120_i64,
            -9_007_199_254_754_573_i64,
            i64::MIN,
            i64::MAX,
        ];
        for &seed in &seeds {
            for &(cx, cz) in &coords {
                // Independent reference computation using explicit i32 wrapping casts.
                let t1 = i64::from(cx.wrapping_mul(cx).wrapping_mul(0x4c1906));
                let t2 = i64::from(cx.wrapping_mul(0x5ac0db));
                let t3 = i64::from(cz.wrapping_mul(cz)).wrapping_mul(0x4307a7);
                let t4 = i64::from(cz.wrapping_mul(0x5f24f));
                let combined = seed
                    .wrapping_add(t1)
                    .wrapping_add(t2)
                    .wrapping_add(t3)
                    .wrapping_add(t4)
                    ^ 0x3ad8025f;
                let expected = JavaLcg::new(combined).next_int(10) == 0;
                assert_eq!(
                    is_slime_chunk(seed, cx, cz),
                    expected,
                    "mismatch at seed={seed}, cx={cx}, cz={cz}"
                );
            }
        }
    }

    #[test]
    fn filter_bounds_are_enforced() {
        assert!(SlimeClusterFilter::new(0, 64, 64).is_none());
        assert!(SlimeClusterFilter::new(65, 64, 64).is_none());
        assert!(SlimeClusterFilter::new(1, 15, 64).is_none());
        assert!(SlimeClusterFilter::new(1, 513, 64).is_none());
        assert!(SlimeClusterFilter::new(1, 64, 15).is_none());
        assert!(SlimeClusterFilter::new(1, 64, 129).is_none());

        let min_valid = SlimeClusterFilter::new(1, 16, 16).unwrap();
        assert_eq!(min_valid.min_count(), 1);
        assert_eq!(min_valid.search_radius(), 16);
        assert_eq!(min_valid.cluster_radius(), 16);

        let max_valid = SlimeClusterFilter::new(64, 512, 128).unwrap();
        assert_eq!(max_valid.min_count(), 64);
        assert_eq!(max_valid.search_radius(), 512);
        assert_eq!(max_valid.cluster_radius(), 128);

        assert!(max_valid.supports_target((0.0, 0.0)));
        assert!(!max_valid.supports_target((f64::NAN, 0.0)));
        assert!(!max_valid.supports_target((f64::from(i32::MAX), 0.0)));
    }

    #[test]
    fn inspection_and_matches_agree_across_boundary_radii() {
        // Test min_count = 1, 2, 3, 4 on seed 0 at origin within radius 128.
        for min_count in [1_u16, 2, 3, 4] {
            let probe = SlimeClusterFilter::new(min_count, 128, 128).unwrap();
            let report = inspect_slime_cluster(0, 0.0, 0.0, &probe);
            assert!(
                report.total_in_search >= usize::from(min_count),
                "seed 0 should have >= {min_count} slime chunks within r=128"
            );
            let measured = report.measured_radius.expect("measured_radius present");
            let afk = report.afk.expect("afk present");
            assert!(report.passed);
            assert!(report.qualifying_count >= usize::from(min_count));
            assert_eq!(report.qualifying_count, report.chunks.len());

            // Every reported chunk must be a true slime chunk within search_radius of (0,0)
            // and within cluster_radius of afk.
            for &(cx, cz) in &report.chunks {
                assert!(is_slime_chunk(0, cx, cz));
                let (bx, bz) = chunk_center_f64(cx, cz);
                assert!(bx * bx + bz * bz <= 128.0 * 128.0);
                let dx = bx - afk.0;
                let dz = bz - afk.1;
                assert!(dx * dx + dz * dz <= 128.0 * 128.0 * (1.0 + 1e-12));
            }

            // Test exact integer pass/reject boundary if measured_radius is in [17, 127].
            let ceil_r = measured.ceil() as u16;
            if (17..=128).contains(&ceil_r) && measured > f64::from(ceil_r - 1) {
                let pass_filter = SlimeClusterFilter::new(min_count, 128, ceil_r).unwrap();
                let fail_filter = SlimeClusterFilter::new(min_count, 128, ceil_r - 1).unwrap();
                assert!(matches_slime_cluster(0, 0.0, 0.0, &pass_filter));
                assert!(!matches_slime_cluster(0, 0.0, 0.0, &fail_filter));

                let pass_insp = inspect_slime_cluster(0, 0.0, 0.0, &pass_filter);
                let fail_insp = inspect_slime_cluster(0, 0.0, 0.0, &fail_filter);
                assert!(pass_insp.passed);
                assert!(!fail_insp.passed);
                assert!(fail_insp.measured_radius.is_some());
                assert!(fail_insp.afk.is_some());
                assert!(fail_insp.chunks.len() >= usize::from(min_count));
                assert!(fail_insp.qualifying_count < usize::from(min_count));
            }
        }
    }

    #[test]
    fn insufficient_chunks_returns_none_radius_and_afk() {
        let filter = SlimeClusterFilter::new(64, 16, 16).unwrap();
        assert!(!matches_slime_cluster(0, 0.0, 0.0, &filter));
        let report = inspect_slime_cluster(0, 0.0, 0.0, &filter);
        assert!(!report.passed);
        assert_eq!(report.qualifying_count, 0);
        assert!(report.total_in_search < 64);
        assert!(report.measured_radius.is_none());
        assert!(report.afk.is_none());
        assert!(report.chunks.is_empty());
    }

    #[test]
    fn large_coordinates_preserve_boundary_chunk_membership() {
        // Reproduces high-coordinate f64 precision loss if absolute AFK coordinates
        // are subtracted instead of preserving relative offsets from an integer anchor.
        let filter = SlimeClusterFilter::new(4, 96, 16).unwrap();
        let report = inspect_slime_cluster(0, 29_000_000.0, 29_000_000.0, &filter);
        assert!(!report.passed);
        assert!(report.measured_radius.is_some());
        assert!(report.afk.is_some());
        assert!(
            report.chunks.len() >= 4,
            "expected all 4 boundary chunks at (29000000, 29000000), got {}",
            report.chunks.len()
        );
    }
}
