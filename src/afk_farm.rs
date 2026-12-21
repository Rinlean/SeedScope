//! Horizontal AFK planning. Coordinates in the solver are relative to the target.
use crate::{biome::BiomeOracle, placement::*, structures::*};
use std::fmt::Write;
type Point = (f64, f64);
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[cfg_attr(
    feature = "native",
    derive(serde::Deserialize, serde::Serialize),
    serde(rename_all = "snake_case")
)]
pub enum AfkStructure {
    SwampHut,
    Monument,
    PillagerOutpost,
}
use AfkStructure::*;
impl AfkStructure {
    fn name(self) -> &'static str {
        ["swamp_hut", "monument", "pillager_outpost"][self as usize]
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(
    feature = "native",
    derive(serde::Deserialize, serde::Serialize),
    serde(deny_unknown_fields)
)]
pub struct AfkRequirement {
    pub structure: AfkStructure,
    pub count: u8,
}
#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(
    feature = "native",
    derive(serde::Serialize),
    serde(tag = "kind", rename = "afk_farm")
)]
pub struct AfkFarmFilter {
    requirements: Vec<AfkRequirement>,
    radius: u16,
    afk_radius: u16,
}
impl AfkFarmFilter {
    pub fn new(
        mut requirements: Vec<AfkRequirement>,
        radius: u16,
        afk_radius: u16,
    ) -> Option<Self> {
        requirements.sort_by_key(|r| r.structure);
        if !(16..=4096).contains(&radius)
            || !(24..=128).contains(&afk_radius)
            || requirements.len() > 3
            || requirements.iter().any(|r| r.count == 0)
            || requirements
                .windows(2)
                .any(|w| w[0].structure == w[1].structure)
            || !(2..=4).contains(&requirements.iter().map(|r| u16::from(r.count)).sum::<u16>())
        {
            return None;
        }
        Some(Self {
            requirements,
            radius,
            afk_radius,
        })
    }
    pub fn supports_target(&self, t: Point) -> bool {
        let margin = f64::from(self.radius + self.afk_radius)
            + 29.
            + if self
                .requirements
                .iter()
                .any(|r| r.structure == PillagerOutpost)
            {
                1024.
            } else {
                64.
            };
        [t.0, t.1]
            .iter()
            .all(|&x| x >= i32::MIN as f64 + margin && x <= i32::MAX as f64 - margin)
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FootprintKind {
    ExactFull,
    WatchtowerCore,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SpawningBox {
    pub min_x: i32,
    pub max_x: i32,
    pub min_z: i32,
    pub max_z: i32,
}
impl SpawningBox {
    fn corners(self, t: Point) -> [Point; 4] {
        let x = self.min_x as f64 - t.0;
        let z = self.min_z as f64 - t.1;
        let u = self.max_x as f64 - t.0;
        let v = self.max_z as f64 - t.1;
        [(x, z), (u, z), (x, v), (u, v)]
    }
    fn span2(self, b: Self) -> i64 {
        let dx = i64::from((self.max_x - b.min_x).max(b.max_x - self.min_x));
        let dz = i64::from((self.max_z - b.min_z).max(b.max_z - self.min_z));
        dx * dx + dz * dz
    }
}
#[derive(Clone, Copy, Debug)]
struct Start {
    kind: AfkStructure,
    x: i32,
    z: i32,
    bounds: SpawningBox,
    rotation: i32,
    footprint: FootprintKind,
}
impl Start {
    fn new(seed: i64, kind: AfkStructure, cx: i32, cz: i32) -> Self {
        let (x, z) = (cx * 16, cz * 16);
        let rotation = if kind == Monument {
            0
        } else {
            chunk_generate_rnd(seed, cx, cz).next_int(4)
        };
        let (min_x, min_z, w, h) = match kind {
            Monument => (x - 29, z - 29, 58, 58),
            SwampHut if rotation % 2 == 0 => (x, z, 7, 9),
            SwampHut => (x, z, 9, 7),
            PillagerOutpost => (
                if matches!(rotation, 1 | 2) { x - 14 } else { x },
                if rotation >= 2 { z - 14 } else { z },
                15,
                15,
            ),
        };
        Self {
            kind,
            x,
            z,
            rotation,
            footprint: if kind == PillagerOutpost {
                FootprintKind::WatchtowerCore
            } else {
                FootprintKind::ExactFull
            },
            bounds: SpawningBox {
                min_x,
                min_z,
                max_x: min_x + w,
                max_z: min_z + h,
            },
        }
    }
}
fn norm((x, z): Point) -> f64 {
    x * x + z * z
}
fn sub(a: Point, b: Point) -> Point {
    (a.0 - b.0, a.1 - b.1)
}
const EPS: f64 = 1e-12;
// The unconstrained MEC is supported by a diameter or a circumcircle.
// On the target boundary each arc with a single farthest corner attains
// its minimum at that corner's radial projection or an arc endpoint
// (a perpendicular bisector crossing). This also optimizes near misses.
fn solve(points: &[Point], radius: f64) -> (Point, f64) {
    let mut best = ((0., 0.), f64::INFINITY);
    let r2 = radius * radius;
    let mut visit = |a: Point| {
        if norm(a) > r2 * (1. + EPS) {
            return;
        }
        let mut d: f64 = 0.;
        for &p in points {
            d = d.max(norm(sub(a, p)));
            if d >= best.1 {
                return;
            }
        }
        best = (a, d);
    };
    for (i, &p) in points.iter().enumerate() {
        let len = norm(p).sqrt();
        if len > 0. {
            visit((p.0 * radius / len, p.1 * radius / len))
        }
        for (j, &q) in points[..i].iter().enumerate() {
            let (x, z) = sub(q, p);
            let d = x * x + z * z;
            if d == 0. {
                continue;
            }
            visit(((p.0 + q.0) / 2., (p.1 + q.1) / 2.));
            let k = (norm(q) - norm(p)) / (2. * d);
            let h2 = r2 / d - k * k;
            if h2 >= -EPS * r2 / d {
                let h = h2.max(0.).sqrt();
                for s in [h, -h] {
                    visit((k * x - s * z, k * z + s * x))
                }
            }
            for &b in &points[..j] {
                let (u, v) = sub(b, p);
                let det = 2. * (x * v - z * u);
                if det != 0. {
                    let e = u * u + v * v;
                    visit((p.0 + (d * v - e * z) / det, p.1 + (e * x - d * u) / det))
                }
            }
        }
    }
    (best.0, best.1.sqrt())
}
#[test]
fn rotations_and_boundary() {
    let mut seen = [false; 4];
    for seed in 0..100 {
        let a = Start::new(seed, PillagerOutpost, -3, 5);
        let b = a.bounds;
        seen[a.rotation as usize] = true;
        assert_eq!(
            (b.min_x, b.min_z),
            [(-48, 80), (-62, 80), (-62, 66), (-48, 66)][a.rotation as usize]
        );
        assert_eq!((b.max_x - b.min_x, b.max_z - b.min_z), (15, 15));
        let h = Start::new(seed, SwampHut, -3, 5).bounds;
        assert_eq!(
            (h.max_x - h.min_x, h.max_z - h.min_z),
            if a.rotation % 2 == 0 { (7, 9) } else { (9, 7) }
        );
    }
    assert!(seen.into_iter().all(|v| v));
    let corners = |cx| Start::new(0, Monument, cx, 0).bounds.corners((0., 0.));
    let points = [corners(0), corners(13)].concat();
    assert!(solve(&points, 1024.).1 > 128.);
    let (a, r) = solve(&[corners(0), corners(10)].concat(), 75.);
    assert_eq!(a, (75., 0.));
    assert!(r < 128.);
    assert!(solve(&[corners(0), corners(10)].concat(), 60.).1 > 128.);
}
impl Start {
    fn viable(self, oracle: &mut BiomeOracle, seed: i64) -> bool {
        let kind = match self.kind {
            SwampHut => return oracle.check_all_swamp(seed, &[(self.x as f64, self.z as f64)]),
            Monument => OverworldStructure::Monument,
            PillagerOutpost => OverworldStructure::PillagerOutpost,
        };
        oracle.is_structure_viable(kind, seed, self.x / 16, self.z / 16)
    }
}
fn starts(seed: i64, t: Point, f: &AfkFarmFilter, radius: f64) -> Vec<Start> {
    let mut out = Vec::new();
    let reach = radius + f.afk_radius as f64;
    for req in &f.requirements {
        let pad = match req.structure {
            Monument => 29.,
            SwampHut => 9.,
            PillagerOutpost => 15.,
        };
        let regions = |x: f64| {
            ((x - reach - pad) / 512.).floor() as i32..=((x + reach + pad) / 512.).floor() as i32
        };
        for rx in regions(t.0) {
            for rz in regions(t.1) {
                let (x, z) = match req.structure {
                    Monument => get_large_structure_chunk(seed, rx, rz, &MONUMENT),
                    SwampHut => feature_chunk(seed, rx, rz, &SWAMP_HUT),
                    PillagerOutpost => {
                        let (x, z) = feature_chunk(seed, rx, rz, &PILLAGER_OUTPOST);
                        if set_attempt_seed(seed, x, z).next_int(5) != 0
                            || village_nearby(seed, x, z)
                        {
                            continue;
                        }
                        (x, z)
                    }
                };
                let a = Start::new(seed, req.structure, x, z);
                if a.bounds
                    .corners(t)
                    .iter()
                    .all(|&p| norm(p) <= reach * reach * (1. + EPS))
                {
                    out.push(a)
                }
            }
        }
    }
    out.sort_unstable_by_key(|a| (a.kind, a.x, a.z));
    out
}
#[derive(Debug)]
struct Solution {
    afk: Point,
    radius: f64,
    matched: Vec<Start>,
}
struct Scan<'a> {
    starts: &'a [Start],
    target: Point,
    radius: f64,
    limit: f64,
    best: Option<Solution>,
}
impl Scan<'_> {
    // Increasing indices give canonical tie order. Intersect adjacency
    // on demand, shrinking the diameter bound as better misses are found.
    fn visit(
        &mut self,
        remaining: &[AfkStructure],
        from: usize,
        chosen: &mut Vec<usize>,
        confirm: &mut impl FnMut(usize) -> bool,
        first: bool,
    ) -> bool {
        if let Some((&kind, tail)) = remaining.split_first() {
            for i in from..self.starts.len() {
                let a = self.starts[i];
                if a.kind > kind {
                    break;
                }
                if a.kind != kind
                    || chosen.iter().any(|&j| {
                        a.bounds.span2(self.starts[j].bounds) as f64
                            > 4. * self.limit * self.limit * (1. + EPS)
                    })
                {
                    continue;
                }
                chosen.push(i);
                if self.visit(tail, i + 1, chosen, confirm, first) {
                    return true;
                }
                chosen.pop();
            }
            return false;
        }
        let mut points = [(0., 0.); 16];
        for (slot, &i) in points.chunks_exact_mut(4).zip(chosen.iter()) {
            slot.copy_from_slice(&self.starts[i].bounds.corners(self.target))
        }
        let (a, r) = solve(&points[..4 * chosen.len()], self.radius);
        if r > self.limit * (1. + EPS)
            || self.best.as_ref().is_some_and(|b| r >= b.radius)
            || !chosen.iter().copied().all(confirm)
        {
            return false;
        }
        if first {
            return true;
        }
        self.limit = r;
        self.best = Some(Solution {
            afk: (a.0 + self.target.0, a.1 + self.target.1),
            radius: r,
            matched: chosen.iter().map(|&i| self.starts[i]).collect(),
        });
        false
    }
}
fn slots(f: &AfkFarmFilter) -> Vec<AfkStructure> {
    f.requirements
        .iter()
        .flat_map(|r| std::iter::repeat_n(r.structure, r.count.into()))
        .collect()
}
fn search(
    seed: i64,
    t: Point,
    f: &AfkFarmFilter,
    widen: f64,
    mut oracle: Option<&mut BiomeOracle>,
) -> bool {
    let radius = f.radius as f64 + widen;
    let starts = starts(seed, t, f, radius);
    let mut cache = vec![None; starts.len()];
    let mut scan = Scan {
        starts: &starts,
        target: t,
        radius,
        limit: f.afk_radius.into(),
        best: None,
    };
    scan.visit(
        &slots(f),
        0,
        &mut Vec::with_capacity(4),
        &mut |i| {
            oracle
                .as_deref_mut()
                .is_none_or(|o| *cache[i].get_or_insert_with(|| starts[i].viable(o, seed)))
        },
        true,
    )
}
pub(crate) fn has_afk_farm_candidates(seed: i64, t: Point, f: &AfkFarmFilter, widen: f64) -> bool {
    search(seed, t, f, widen, None)
}
pub(crate) fn matches_afk_farm(
    oracle: &mut BiomeOracle,
    seed: i64,
    t: Point,
    f: &AfkFarmFilter,
) -> bool {
    search(seed, t, f, 0., Some(oracle))
}
fn inspect_afk_farm(
    oracle: &mut BiomeOracle,
    seed: i64,
    t: Point,
    f: &AfkFarmFilter,
) -> ([usize; 3], Option<Solution>) {
    let mut counts = [0; 3];
    let mut valid = starts(seed, t, f, f.radius.into());
    valid.retain(|a| {
        if !a.viable(oracle, seed) {
            return false;
        }
        counts[a.kind as usize] += 1;
        true
    });
    if f.requirements
        .iter()
        .any(|r| counts[r.structure as usize] < r.count as usize)
    {
        return (counts, None);
    }
    let mut scan = Scan {
        starts: &valid,
        target: t,
        radius: f.radius.into(),
        limit: f64::INFINITY,
        best: None,
    };
    scan.visit(
        &slots(f),
        0,
        &mut Vec::with_capacity(4),
        &mut |_| true,
        false,
    );
    (counts, scan.best)
}
#[test]
fn exhaustive_recall() {
    use crate::biome::{candidate, JavaVersion::*};
    for version in [V1_21_1, V1_21_4] {
        let mut oracle = BiomeOracle::for_java_version(version);
        for pair in [[Monument, Monument], [SwampHut, PillagerOutpost]] {
            let req = if pair[0] == Monument {
                vec![AfkRequirement {
                    structure: Monument,
                    count: 2,
                }]
            } else {
                pair.map(|structure| AfkRequirement {
                    structure,
                    count: 1,
                })
                .to_vec()
            };
            let f = AfkFarmFilter::new(req, 1024, 128).unwrap();
            let t = (0., 0.);
            let mut expected = vec![];
            let mut actual = vec![];
            for seed in -8..=250 {
                let mut valid = vec![];
                for r in &f.requirements {
                    for x in -3..=2 {
                        for z in -3..=2 {
                            let pos = match r.structure {
                                Monument => {
                                    candidate(version, OverworldStructure::Monument, seed, x, z)
                                }
                                PillagerOutpost => candidate(
                                    version,
                                    OverworldStructure::PillagerOutpost,
                                    seed,
                                    x,
                                    z,
                                ),
                                SwampHut => Some(get_structure_chunk(seed, x, z, &SWAMP_HUT)),
                            };
                            if let Some((cx, cz)) = pos {
                                let a = Start::new(seed, r.structure, cx, cz);
                                if a.viable(&mut oracle, seed) {
                                    valid.push(a)
                                }
                            }
                        }
                    }
                }
                if valid.iter().enumerate().any(|(i, a)| {
                    valid[..i].iter().any(|b| {
                        [b.kind, a.kind] == pair
                            && solve(&[a.bounds.corners(t), b.bounds.corners(t)].concat(), 1024.).1
                                <= 128.
                    })
                }) {
                    expected.push(seed)
                }
                if has_afk_farm_candidates(seed, t, &f, 0.)
                    && matches_afk_farm(&mut oracle, seed, t, &f)
                {
                    actual.push(seed)
                }
            }
            assert!(!expected.is_empty());
            assert_eq!(actual, expected);
        }
    }
}
fn solution_fields(s: Option<&Solution>) -> String {
    let Some(s) = s else {
        return r#""afk":null,"measuredRadius":null,"matchedStructures":[]"#.into();
    };
    let mut out = format!(
        r#""afk":{{"x":{},"z":{}}},"measuredRadius":{},"matchedStructures":["#,
        s.afk.0, s.afk.1, s.radius
    );
    for (i, a) in s.matched.iter().enumerate() {
        if i > 0 {
            out.push(',')
        }
        let b = a.bounds;
        let footprint = match a.footprint {
            FootprintKind::ExactFull => "exact_full",
            FootprintKind::WatchtowerCore => "watchtower_core",
        };
        write!(out,r#"{{"structure":"{}","x":{},"z":{},"box":{{"minX":{},"maxX":{},"minZ":{},"maxZ":{}}},"footprintKind":"{footprint}","rotation":{}}}"#,a.kind.name(),a.x,a.z,b.min_x,b.max_x,b.min_z,b.max_z,a.rotation).unwrap();
    }
    out.push(']');
    out
}
pub(crate) fn write_inspection(
    out: &mut String,
    index: usize,
    oracle: &mut BiomeOracle,
    seed: i64,
    t: Point,
    f: &AfkFarmFilter,
) -> bool {
    let (counts, best) = inspect_afk_farm(oracle, seed, t, f);
    let passed = best
        .as_ref()
        .is_some_and(|s| s.radius <= f.afk_radius as f64 * (1. + EPS));
    let mut requirements = vec![];
    let mut confirmed = vec![];
    for r in &f.requirements {
        let name = r.structure.name();
        requirements.push(format!(r#"{{"structure":"{name}","count":{}}}"#, r.count));
        confirmed.push(format!(r#""{name}":{}"#, counts[r.structure as usize]));
    }
    let hit = solution_fields(best.as_ref().filter(|_| passed));
    let miss = best
        .as_ref()
        .filter(|_| !passed)
        .map_or("null".into(), |s| {
            format!("{{{}}}", solution_fields(Some(s)))
        });
    write!(out,r#"{{"index":{index},"kind":"afk_farm","passed":{passed},"radius":{},"afkRadius":{},"requirements":[{}],{hit},"confirmedCounts":{{{}}},"nearestMiss":{miss},"caveats":["Horizontal only. Check vertical clearance.","Outpost bounds cover only the watchtower core. Jigsaw extensions may vary."]"#,f.radius,f.afk_radius,requirements.join(","),confirmed.join(",")).unwrap();
    passed
}
