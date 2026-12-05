use mc_seed_finder::{
    placement::{chunk_to_block_center, get_structure_chunk},
    structures::StructureConfig,
};
use std::{
    ffi::{c_char, c_void, CStr, CString},
    ops::RangeInclusive,
    time::Instant,
};

const VILLAGE_STRUCTURE_TYPE: i32 = 5;
const WIDER_REGION_MARGIN: i32 = 3;

/// Modern (1.18+) Java Overworld Village placement config (verified for 1.21.1 and 1.21.4).
const VILLAGE: StructureConfig = StructureConfig {
    spacing: 34,
    chunk_range: 26,
    salt: 10387312,
};

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
struct CubiomesStructureConfig {
    salt: i32,
    region_size: i8,
    chunk_range: i8,
    struct_type: u8,
    dim: i8,
    rarity: f32,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Pos {
    x: i32,
    z: i32,
}

extern "C" {
    fn oracle_new_java(patch: i32) -> *mut c_void;
    fn oracle_apply_seed(generator: *mut c_void, seed: i64);
    fn oracle_free(generator: *mut c_void);
    fn str2mc(version: *const c_char) -> i32;
    fn struct2str(structure_type: i32) -> *const c_char;
    fn getStructureConfig(
        structure_type: i32,
        mc: i32,
        config: *mut CubiomesStructureConfig,
    ) -> i32;
    fn getStructurePos(
        structure_type: i32,
        mc: i32,
        seed: u64,
        reg_x: i32,
        reg_z: i32,
        pos: *mut Pos,
    ) -> i32;
    fn isViableStructurePos(
        structure_type: i32,
        generator: *mut c_void,
        block_x: i32,
        block_z: i32,
        flags: u32,
    ) -> i32;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Placement {
    region_x: i32,
    region_z: i32,
    chunk_x: i32,
    chunk_z: i32,
    center_x: i32,
    center_z: i32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct CountSummary {
    candidates: Vec<Placement>,
    confirmed: Vec<Placement>,
}

#[derive(Clone, Copy, Debug)]
struct JavaProfile {
    label: &'static str,
    patch: i32,
    mc_name: &'static str,
}

const PROFILES: [JavaProfile; 2] = [
    JavaProfile {
        label: "1.21.1",
        patch: 1,
        mc_name: "1.21.1",
    },
    JavaProfile {
        label: "1.21.4",
        patch: 4,
        mc_name: "1.21 WD",
    },
];

fn verify_cubiomes_village_config(profile: JavaProfile) -> i32 {
    let raw_name = unsafe { struct2str(VILLAGE_STRUCTURE_TYPE) };
    assert!(!raw_name.is_null());
    let name = unsafe { CStr::from_ptr(raw_name) }
        .to_str()
        .expect("valid utf8 structure name");
    assert_eq!(name, "village");

    let c_name = CString::new(profile.mc_name).expect("valid C version string");
    let mc = unsafe { str2mc(c_name.as_ptr()) };
    assert!(mc > 0, "unknown Cubiomes profile {}", profile.mc_name);

    let mut sconf = CubiomesStructureConfig::default();
    let supported = unsafe { getStructureConfig(VILLAGE_STRUCTURE_TYPE, mc, &mut sconf) };
    assert_ne!(
        supported, 0,
        "Village unsupported for Java {}",
        profile.label
    );
    assert_eq!(sconf.salt, VILLAGE.salt as i32);
    assert_eq!(i32::from(sconf.region_size), VILLAGE.spacing);
    assert_eq!(i32::from(sconf.chunk_range), VILLAGE.chunk_range);
    assert_eq!(sconf.dim, 0, "Village must be an Overworld structure");
    mc
}

fn within_circle(center_x: i32, center_z: i32, target: (f64, f64), radius: f64) -> bool {
    let dx = f64::from(center_x) - target.0;
    let dz = f64::from(center_z) - target.1;
    dx * dx + dz * dz <= radius * radius
}

fn dist_sq_i128(center_x: i32, center_z: i32, target_x: i32, target_z: i32) -> i128 {
    let dx = i128::from(center_x) - i128::from(target_x);
    let dz = i128::from(center_z) - i128::from(target_z);
    dx * dx + dz * dz
}

fn range_len(range: &RangeInclusive<i32>) -> usize {
    if range.is_empty() {
        0
    } else {
        (i64::from(*range.end()) - i64::from(*range.start()) + 1) as usize
    }
}

/// Exact tight axis-aligned region bounds for linear random-spread chunk centers.
///
/// In region `r`, chunk centers lie in `[r * W + 8, r * W + (chunk_range - 1) * 16 + 8]`.
/// A placement can intersect `[center - radius, center + radius]` only when
/// `r >= ceil((center - radius - max_offset) / W)` and
/// `r <= floor((center + radius - min_offset) / W)`.
fn tight_region_bounds(
    center: f64,
    radius: f64,
    config: &StructureConfig,
) -> Option<RangeInclusive<i32>> {
    if !center.is_finite() || !radius.is_finite() || radius < 0.0 {
        return None;
    }
    let min_block = center - radius;
    let max_block = center + radius;
    let supported = f64::from(i32::MIN)..=f64::from(i32::MAX);
    if !supported.contains(&min_block) || !supported.contains(&max_block) {
        return None;
    }
    let region_width = f64::from(config.spacing) * 16.0;
    let min_offset = 8.0;
    let max_offset = f64::from(config.chunk_range - 1) * 16.0 + 8.0;
    let min_region = ((min_block - max_offset) / region_width).ceil() as i32;
    let max_region = ((max_block - min_offset) / region_width).floor() as i32;
    Some(min_region..=max_region)
}

/// Independent wider region box padded by `WIDER_REGION_MARGIN` regions on every side.
fn wider_region_bounds(center: f64, radius: f64, config: &StructureConfig) -> RangeInclusive<i32> {
    let region_width = f64::from(config.spacing) * 16.0;
    let min_region = ((center - radius) / region_width).floor() as i32 - WIDER_REGION_MARGIN;
    let max_region = ((center + radius) / region_width).floor() as i32 + WIDER_REGION_MARGIN;
    min_region..=max_region
}

fn collect_bounded_candidates(
    seed: i64,
    target: (f64, f64),
    radius: f64,
    config: &StructureConfig,
) -> Vec<Placement> {
    let rx_range = tight_region_bounds(target.0, radius, config).expect("valid X search area");
    let rz_range = tight_region_bounds(target.1, radius, config).expect("valid Z search area");
    let mut candidates = Vec::new();
    for region_x in rx_range {
        for region_z in rz_range.clone() {
            let (chunk_x, chunk_z) = get_structure_chunk(seed, region_x, region_z, config);
            let (cx_f, cz_f) = chunk_to_block_center(chunk_x, chunk_z);
            let center_x = cx_f as i32;
            let center_z = cz_f as i32;
            if within_circle(center_x, center_z, target, radius) {
                candidates.push(Placement {
                    region_x,
                    region_z,
                    chunk_x,
                    chunk_z,
                    center_x,
                    center_z,
                });
            }
        }
    }
    candidates
}

fn bounded_circular_count(
    generator: *mut c_void,
    seed: i64,
    target: (f64, f64),
    radius: f64,
    apply_calls: &mut usize,
    viability_calls: &mut usize,
) -> CountSummary {
    let candidates = collect_bounded_candidates(seed, target, radius, &VILLAGE);
    let mut confirmed = Vec::new();
    if !candidates.is_empty() {
        *apply_calls += 1;
        unsafe { oracle_apply_seed(generator, seed) };
        for &placement in &candidates {
            *viability_calls += 1;
            let viable = unsafe {
                isViableStructurePos(
                    VILLAGE_STRUCTURE_TYPE,
                    generator,
                    placement.chunk_x * 16,
                    placement.chunk_z * 16,
                    0,
                )
            };
            if viable != 0 {
                confirmed.push(placement);
            }
        }
    }
    CountSummary {
        candidates,
        confirmed,
    }
}

fn bounded_threshold_at_least(
    generator: *mut c_void,
    seed: i64,
    target: (f64, f64),
    radius: f64,
    min_count: usize,
    apply_calls: &mut usize,
    viability_calls: &mut usize,
) -> bool {
    if min_count == 0 {
        return true;
    }
    let candidates = collect_bounded_candidates(seed, target, radius, &VILLAGE);
    if candidates.len() < min_count {
        return false;
    }
    *apply_calls += 1;
    unsafe { oracle_apply_seed(generator, seed) };
    let mut confirmed = 0usize;
    let total = candidates.len();
    for (index, placement) in candidates.iter().enumerate() {
        *viability_calls += 1;
        let viable = unsafe {
            isViableStructurePos(
                VILLAGE_STRUCTURE_TYPE,
                generator,
                placement.chunk_x * 16,
                placement.chunk_z * 16,
                0,
            )
        };
        if viable != 0 {
            confirmed += 1;
            if confirmed >= min_count {
                return true;
            }
        }
        let remaining = total - index - 1;
        if confirmed + remaining < min_count {
            return false;
        }
    }
    false
}

/// Independent wider enumeration calling Cubiomes' `getStructurePos` over a padded box.
fn wider_reference_count(
    generator: *mut c_void,
    mc: i32,
    seed: i64,
    target: (f64, f64),
    radius: f64,
    apply_calls: &mut usize,
    viability_calls: &mut usize,
) -> CountSummary {
    let rx_range = wider_region_bounds(target.0, radius, &VILLAGE);
    let rz_range = wider_region_bounds(target.1, radius, &VILLAGE);
    let mut candidates = Vec::new();
    let mut confirmed = Vec::new();
    *apply_calls += 1;
    unsafe { oracle_apply_seed(generator, seed) };
    for region_x in rx_range {
        for region_z in rz_range.clone() {
            let mut pos = Pos::default();
            let valid = unsafe {
                getStructurePos(
                    VILLAGE_STRUCTURE_TYPE,
                    mc,
                    seed as u64,
                    region_x,
                    region_z,
                    &mut pos,
                )
            };
            assert_ne!(valid, 0, "Village always produces one candidate per region");
            let center_x = pos.x + 8;
            let center_z = pos.z + 8;
            if !within_circle(center_x, center_z, target, radius) {
                continue;
            }
            let placement = Placement {
                region_x,
                region_z,
                chunk_x: pos.x >> 4,
                chunk_z: pos.z >> 4,
                center_x,
                center_z,
            };
            candidates.push(placement);
            *viability_calls += 1;
            let viable =
                unsafe { isViableStructurePos(VILLAGE_STRUCTURE_TYPE, generator, pos.x, pos.z, 0) };
            if viable != 0 {
                confirmed.push(placement);
            }
        }
    }
    CountSummary {
        candidates,
        confirmed,
    }
}

fn assert_case(
    generator: *mut c_void,
    mc: i32,
    label: &str,
    seed: i64,
    target: (f64, f64),
    radius: f64,
    expected_candidates: usize,
    expected_confirmed: usize,
) -> CountSummary {
    let (mut ba, mut bv, mut wa, mut wv) = (0, 0, 0, 0);
    let bounded = bounded_circular_count(generator, seed, target, radius, &mut ba, &mut bv);
    let wider = wider_reference_count(generator, mc, seed, target, radius, &mut wa, &mut wv);
    assert_eq!(bounded, wider, "bounded vs wider mismatch on {label}");
    assert_eq!(
        bounded.candidates.len(),
        expected_candidates,
        "unexpected candidate count on {label}"
    );
    assert_eq!(
        bounded.confirmed.len(),
        expected_confirmed,
        "unexpected confirmed count on {label}"
    );
    bounded
}

fn run_scan_workload(
    generator: *mut c_void,
    mc: i32,
    label: &str,
    first_seed: i64,
    count: i64,
    target: (f64, f64),
    radius: f64,
    min_count: usize,
) {
    let tight_x = tight_region_bounds(target.0, radius, &VILLAGE).unwrap();
    let tight_z = tight_region_bounds(target.1, radius, &VILLAGE).unwrap();
    let wide_x = wider_region_bounds(target.0, radius, &VILLAGE);
    let wide_z = wider_region_bounds(target.1, radius, &VILLAGE);
    let tight_regions = range_len(&tight_x) * range_len(&tight_z);
    let wide_regions = range_len(&wide_x) * range_len(&wide_z);

    let t0 = Instant::now();
    let (mut wider_apply, mut wider_viab) = (0, 0);
    let mut ref_counts = Vec::with_capacity(count as usize);
    for offset in 0..count {
        let seed = first_seed.wrapping_add(offset);
        let summary = wider_reference_count(
            generator,
            mc,
            seed,
            target,
            radius,
            &mut wider_apply,
            &mut wider_viab,
        );
        ref_counts.push((summary.candidates.len(), summary.confirmed.len()));
    }
    let wider_elapsed = t0.elapsed();

    let t1 = Instant::now();
    let (mut bounded_apply, mut bounded_viab) = (0, 0);
    let mut bounded_counts = Vec::with_capacity(count as usize);
    for offset in 0..count {
        let seed = first_seed.wrapping_add(offset);
        let summary = bounded_circular_count(
            generator,
            seed,
            target,
            radius,
            &mut bounded_apply,
            &mut bounded_viab,
        );
        bounded_counts.push((summary.candidates.len(), summary.confirmed.len()));
    }
    let bounded_elapsed = t1.elapsed();
    assert_eq!(bounded_counts, ref_counts, "scan mismatch on {label}");

    let t2 = Instant::now();
    let (mut pruned_apply, mut pruned_viab) = (0, 0);
    let mut matches = 0usize;
    for offset in 0..count {
        let seed = first_seed.wrapping_add(offset);
        let ok = bounded_threshold_at_least(
            generator,
            seed,
            target,
            radius,
            min_count,
            &mut pruned_apply,
            &mut pruned_viab,
        );
        let ref_ok = ref_counts[offset as usize].1 >= min_count;
        assert_eq!(ok, ref_ok, "threshold mismatch on {label} seed {seed}");
        if ok {
            matches += 1;
        }
    }
    let pruned_elapsed = t2.elapsed();

    let total_candidates: usize = ref_counts.iter().map(|(c, _)| *c).sum();
    let total_confirmed: usize = ref_counts.iter().map(|(_, v)| *v).sum();
    let cand_ge_min = ref_counts.iter().filter(|(c, _)| *c >= min_count).count();
    println!(
        "  workload {label}: seeds={first_seed} +{count}, r={radius}, min_count={min_count}, regions={tight_regions} vs {wide_regions} wide"
    );
    println!(
        "    totals: candidates={total_candidates}, confirmed={total_confirmed}, cand>=min={cand_ge_min}, confirmed>=min={matches}"
    );
    println!(
        "    timings: wider={wider_elapsed:.3?} (apply={wider_apply}, viab={wider_viab}) | bounded_full={bounded_elapsed:.3?} (apply={bounded_apply}, viab={bounded_viab}) | threshold={pruned_elapsed:.3?} (apply={pruned_apply}, viab={pruned_viab})"
    );
}

fn main() {
    for profile in PROFILES {
        let mc = verify_cubiomes_village_config(profile);
        let generator = unsafe { oracle_new_java(profile.patch) };
        assert!(!generator.is_null());

        println!(
            "=== Java {} (Village: spacing={}, chunk_range={}, salt={}) ===",
            profile.label, VILLAGE.spacing, VILLAGE.chunk_range, VILLAGE.salt
        );

        // 1. Candidate vs biome-confirmed contrast fixtures.
        assert_case(
            generator,
            mc,
            "zero-confirmed",
            6,
            (0.0, 0.0),
            1024.0,
            12,
            0,
        );
        assert_case(
            generator,
            mc,
            "high-confirmed",
            71,
            (0.0, 0.0),
            1024.0,
            11,
            7,
        );
        assert_case(
            generator,
            mc,
            "seed-2120-origin",
            2120,
            (0.0, 0.0),
            1024.0,
            11,
            1,
        );
        assert_case(
            generator,
            mc,
            "seed-54382-origin",
            54382,
            (0.0, 0.0),
            1024.0,
            10,
            2,
        );

        // 2. Whole-block radius boundary fixture (irrational Euclidean distance).
        // Seed 0 around origin has confirmed villages at chunk (38, 45) -> center (616, 728)
        // [d^2 = 909,440] and chunk (17, 59) -> center (280, 952) [d^2 = 984,704].
        let s0_953 = assert_case(generator, mc, "seed-0-r953", 0, (0.0, 0.0), 953.0, 9, 0);
        let s0_954 = assert_case(generator, mc, "seed-0-r954", 0, (0.0, 0.0), 954.0, 10, 1);
        assert_eq!(
            s0_954.confirmed[0],
            Placement {
                region_x: 1,
                region_z: 1,
                chunk_x: 38,
                chunk_z: 45,
                center_x: 616,
                center_z: 728,
            }
        );
        assert_eq!(dist_sq_i128(616, 728, 0, 0), 909_440);
        assert_eq!(s0_953.candidates.len() + 1, s0_954.candidates.len());

        let _s0_992 = assert_case(generator, mc, "seed-0-r992", 0, (0.0, 0.0), 992.0, 10, 1);
        let s0_993 = assert_case(generator, mc, "seed-0-r993", 0, (0.0, 0.0), 993.0, 11, 2);
        assert!(s0_993.confirmed.contains(&Placement {
            region_x: 0,
            region_z: 1,
            chunk_x: 17,
            chunk_z: 59,
            center_x: 280,
            center_z: 952,
        }));
        assert_eq!(dist_sq_i128(280, 952, 0, 0), 984_704);

        // 3. Exact equality boundary fixture (dx^2 + dz^2 == radius^2).
        // Seed 2120 has a confirmed village at chunk (-29, -18), center (-456, -280).
        // Relative to target (24, -280), dx = -480, dz = 0, d^2 = 230,400 = 480^2.
        let b479 = assert_case(
            generator,
            mc,
            "exact-edge-r479",
            2120,
            (24.0, -280.0),
            479.0,
            1,
            0,
        );
        let b480 = assert_case(
            generator,
            mc,
            "exact-edge-r480",
            2120,
            (24.0, -280.0),
            480.0,
            2,
            1,
        );
        assert_eq!(b479.confirmed.len(), 0);
        assert_eq!(
            b480.confirmed[0],
            Placement {
                region_x: -1,
                region_z: -1,
                chunk_x: -29,
                chunk_z: -18,
                center_x: -456,
                center_z: -280,
            }
        );
        assert_eq!(dist_sq_i128(-456, -280, 24, -280), 480 * 480);

        // 4. Dead-zone empty tight region range and input-domain guards.
        assert!(tight_region_bounds(0.0, 7.0, &VILLAGE).unwrap().is_empty());
        assert!(tight_region_bounds(f64::NAN, 100.0, &VILLAGE).is_none());
        assert!(tight_region_bounds(0.0, -1.0, &VILLAGE).is_none());
        assert!(tight_region_bounds(f64::from(i32::MAX), 1.0, &VILLAGE).is_none());
        assert_case(generator, mc, "dead-zone-r7", 0, (0.0, 0.0), 7.0, 0, 0);

        // 5. Off-origin, negative fractional target, and signed 64-bit seed edge cases.
        assert_case(
            generator,
            mc,
            "off-origin-257",
            257,
            (4000.0, 3920.0),
            1024.0,
            11,
            1,
        );
        assert_case(
            generator,
            mc,
            "neg-frac-target-24469",
            24469,
            (-590.5, 308.25),
            1024.0,
            11,
            1,
        );
        assert_case(
            generator,
            mc,
            "precision-neg-seed",
            -9007199254754573,
            (0.0, 0.0),
            1024.0,
            10,
            1,
        );
        assert_case(
            generator,
            mc,
            "i64-min-seed",
            i64::MIN,
            (0.0, 0.0),
            1024.0,
            11,
            1,
        );
        assert_case(
            generator,
            mc,
            "i64-max-seed",
            i64::MAX,
            (0.0, 0.0),
            1024.0,
            13,
            5,
        );

        // 6. Signed 64-bit endpoint windows (100 seeds at i64::MIN and i64::MAX).
        for (window_name, first_seed) in [
            ("i64-min-window", i64::MIN),
            ("i64-max-window", i64::MAX - 99),
        ] {
            let mut total_cand = 0usize;
            let mut total_conf = 0usize;
            for offset in 0..100_i64 {
                let seed = first_seed + offset;
                let (mut ba, mut bv, mut wa, mut wv) = (0, 0, 0, 0);
                let bounded =
                    bounded_circular_count(generator, seed, (0.0, 0.0), 1024.0, &mut ba, &mut bv);
                let wider = wider_reference_count(
                    generator,
                    mc,
                    seed,
                    (0.0, 0.0),
                    1024.0,
                    &mut wa,
                    &mut wv,
                );
                assert_eq!(bounded, wider, "mismatch on {window_name} seed {seed}");
                total_cand += bounded.candidates.len();
                total_conf += bounded.confirmed.len();
            }
            println!(
                "  window {window_name}: 100 seeds exact match (candidates={total_cand}, confirmed={total_conf})"
            );
        }

        // 7. Reproducible feasibility scan workloads.
        run_scan_workload(
            generator,
            mc,
            "tight-radius-gated",
            0,
            10_000,
            (0.0, 0.0),
            512.0,
            4,
        );
        run_scan_workload(
            generator,
            mc,
            "medium-radius-early-exit",
            0,
            2_000,
            (0.0, 0.0),
            1024.0,
            6,
        );

        println!("  all fixture assertions and independent wider-enumeration checks passed.");
        unsafe { oracle_free(generator) };
    }
}
