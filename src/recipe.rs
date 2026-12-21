use crate::{biome::*, SearchFilters};
type Target = (f64, f64);
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PatchScope {
    Target,
    /// Inclusive selection radius in blocks (1-127).
    Nearby(u16),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Condition {
    Target {
        dimension: Dimension,
        selection: Selection,
        y: i32,
    },
    Nearby {
        dimension: Dimension,
        selection: Selection,
        grid: BiomeGrid,
    },
    Diversity {
        dimension: Dimension,
        minimum: u16,
        grid: BiomeGrid,
    },
    /// Minimum connected area in units of 256 blocks.
    Patch {
        biomes: Vec<CenterBiome>,
        scope: PatchScope,
        minimum: u16,
    },
    /// Inclusive target island area range in units of 256 blocks.
    Island {
        minimum: u16,
        maximum: u16,
    },
    Height {
        min_y: i16,
        max_y: i16,
    },
    Elevation {
        radius: u16,
        min_y: i16,
        max_y: i16,
    },
    Flatness {
        radius: u16,
        max_spread: u16,
    },
    Count(StructureCountFilter),
    Cluster(StructureClusterFilter),
    AfkFarm(crate::afk_farm::AfkFarmFilter),
    SlimeCluster(crate::slime::SlimeClusterFilter),
}

impl Condition {
    pub fn dimension(&self) -> Dimension {
        match self {
            Self::Target { dimension, .. }
            | Self::Nearby { dimension, .. }
            | Self::Diversity { dimension, .. } => *dimension,
            Self::Count(f) => f.structure().dimension(),
            Self::Cluster(f) => f.structure().dimension(),
            Self::Patch { .. }
            | Self::Island { .. }
            | Self::Height { .. }
            | Self::Elevation { .. }
            | Self::Flatness { .. }
            | Self::AfkFarm(_)
            | Self::SlimeCluster(_) => Dimension::Overworld,
        }
    }
    fn restriction(&self) -> Option<&[u8]> {
        match self {
            Self::Count(f) => Some(f.biomes.as_slice()),
            Self::Cluster(f) => Some(f.biomes.as_slice()),
            _ => None,
        }
        .filter(|b| !b.is_empty())
    }
}
fn circle(radius: u16, y: i32) -> BiomeGrid {
    BiomeGrid {
        radius,
        y,
        step: 1,
        shape: Shape::Circle,
    }
}
fn singleton(biome: CenterBiome) -> Selection {
    Selection {
        biomes: vec![biome],
        rule: Rule::Any,
    }
}

impl SearchFilters {
    pub fn conditions(self, target: Option<CenterBiome>) -> Vec<Condition> {
        let mut rows = Vec::new();
        if let Some(b) = target {
            rows.push(Condition::Target {
                dimension: Dimension::Overworld,
                selection: singleton(b),
                y: 64,
            });
        }
        if let Some(f) = self.village_count {
            rows.push(Condition::Count(f.as_structure_filter()));
        }
        if let Some(f) = self.structure_count {
            rows.push(Condition::Count(f));
        }
        if let Some(f) = self.structure_cluster {
            rows.push(Condition::Cluster(f));
        }
        if let Some(f) = self.nearby_biome {
            rows.push(Condition::Nearby {
                dimension: Dimension::Overworld,
                selection: singleton(f.biome()),
                grid: circle(f.radius(), 64),
            });
        }
        if let Some(f) = self.biome_diversity {
            rows.push(Condition::Diversity {
                dimension: Dimension::Overworld,
                minimum: f.min_biomes(),
                grid: circle(f.radius(), 64),
            });
        }
        rows
    }
}

pub fn validate_conditions(
    rows: &[Condition],
    target: Option<Target>,
    general: bool,
    version: JavaVersion,
) -> Result<(), String> {
    if general && rows.is_empty() {
        return Err("General requires at least one condition".into());
    }
    let area_supported =
        || target.is_none_or(|t| circle(areas::RADIUS as u16, 64).supports_target(t));
    let mut surround_work = 0u64;
    for (i, row) in rows.iter().enumerate() {
        let dim = row.dimension();
        let target = target.map(|t| dim.target(t));
        if row.restriction().is_some_and(|b| {
            b.iter()
                .copied()
                .any(|id| CenterBiome::in_dimension(id, version, dim).is_none())
        }) {
            return Err(format!(
                "invalid {} structure biome for Java {version} at row {}",
                dim.name(),
                i + 1
            ));
        }
        if let Condition::Count(f) = row {
            if let Some(surround) = &f.surround {
                if f.structure() != crate::structures::OverworldStructure::Fortress
                    || !(1..=FortressSurround::MAX_RADIUS).contains(&surround.radius)
                    || !(1..=FortressSurround::MAX_PERCENT).contains(&surround.minimum_percent)
                    || surround.biomes.is_empty()
                    || surround.biomes.iter().copied().any(|id| {
                        CenterBiome::in_dimension(id, version, Dimension::Nether).is_none()
                    })
                {
                    return Err(format!(
                        "invalid fortress surround configuration for Java {version} at row {}",
                        i + 1
                    ));
                }
                let row_cost = FortressSurround::row_work_cost(f.radius(), surround.radius)
                    .ok_or_else(|| {
                        "fortress surround work budget exceeded; reduce outer search radius, reduce surround radius, or remove surround rows".to_string()
                    })?;
                surround_work = surround_work.checked_add(row_cost).ok_or_else(|| {
                    "fortress surround work budget exceeded; reduce outer search radius, reduce surround radius, or remove surround rows".to_string()
                })?;
            }
        }
        let valid_biomes = |biomes: &[CenterBiome]| {
            !biomes.is_empty()
                && biomes
                    .iter()
                    .all(|b| CenterBiome::in_dimension(b.id(), version, dim).is_some())
        };
        let valid_range = |lo: i16, hi: i16| -64 <= lo && lo <= hi && hi <= 320;
        let valid_radius = |r: u16| {
            (4..=128).contains(&r) && target.is_none_or(|t| circle(r, 64).supports_target(t))
        };
        let valid = match row {
            Condition::Height { min_y, max_y } => {
                valid_range(*min_y, *max_y)
                    && target.is_none_or(|t| circle(0, 64).supports_target(t))
            }
            Condition::Elevation {
                radius,
                min_y,
                max_y,
            } => valid_radius(*radius) && valid_range(*min_y, *max_y),
            Condition::Flatness { radius, max_spread } => {
                valid_radius(*radius) && *max_spread <= 384
            }
            Condition::Target { selection, y, .. } => {
                valid_biomes(&selection.biomes)
                    && dim.valid_y(*y)
                    && target.is_none_or(|t| circle(0, *y).supports_target(t))
            }
            Condition::Nearby {
                selection, grid, ..
            } => {
                valid_biomes(&selection.biomes)
                    && grid.valid_in(dim)
                    && target.is_none_or(|t| grid.supports_target(t))
            }
            Condition::Diversity { minimum, grid, .. } => {
                (2..=32).contains(minimum)
                    && grid.valid_in(dim)
                    && target.is_none_or(|t| grid.supports_target(t))
            }
            Condition::Patch {
                biomes,
                scope,
                minimum,
            } => {
                valid_biomes(biomes)
                    && matches!(scope, PatchScope::Target | PatchScope::Nearby(1..=127))
                    && (1..=258).contains(minimum)
                    && area_supported()
            }
            Condition::Island { minimum, maximum } => {
                (1..=254).contains(minimum)
                    && minimum <= maximum
                    && *maximum <= 255
                    && area_supported()
            }
            Condition::Count(f) => target.is_none_or(|t| f.supports_target(t)),
            Condition::Cluster(f) => target.is_none_or(|t| f.supports_target(t)),
            Condition::AfkFarm(f) => target.is_none_or(|t| f.supports_target(t)),
            Condition::SlimeCluster(f) => target.is_none_or(|t| f.supports_target(t)),
        };
        if !valid {
            return Err(format!(
                "invalid condition or unsafe target at row {}",
                i + 1
            ));
        }
    }
    if surround_work > FortressSurround::MAX_WORK_BUDGET {
        return Err(format!(
            "fortress surround work budget exceeded ({surround_work} > {} positions/seed); reduce outer search radius, reduce surround radius, or remove surround rows",
            FortressSurround::MAX_WORK_BUDGET
        ));
    }
    Ok(())
}

pub(crate) fn candidates(
    rows: &[Condition],
    seed: i64,
    target: Target,
    version: JavaVersion,
) -> bool {
    rows.iter().all(|row| match row {
        Condition::Count(f) => {
            f.has_enough_candidates(seed, row.dimension().target(target), version)
        }
        Condition::Cluster(f) => {
            f.has_candidate_cluster(seed, row.dimension().target(target), version)
        }
        Condition::AfkFarm(f) => crate::afk_farm::has_afk_farm_candidates(seed, target, f, 0.),
        Condition::SlimeCluster(f) => {
            crate::slime::matches_slime_cluster(seed, target.0, target.1, f)
        }
        _ => true,
    })
}
fn evaluate_area<const INSPECT: bool>(
    row: &Condition,
    cells: &[u8],
    traversal: &mut areas::Traversal,
) -> areas::Outcome {
    match row {
        Condition::Patch {
            biomes,
            scope,
            minimum,
        } => {
            let radius = match scope {
                PatchScope::Target => 0,
                PatchScope::Nearby(r) => i32::from(*r),
            };
            traversal.patch::<INSPECT>(
                cells,
                biomes.iter().map(|b| b.id()),
                radius,
                usize::from(*minimum),
            )
        }
        Condition::Island { minimum, maximum } => {
            traversal.island::<INSPECT>(cells, usize::from(*minimum), usize::from(*maximum))
        }
        _ => unreachable!("expected an area condition"),
    }
}

// Both transports accept a validated one-seed recipe at the resolved Overworld target.
pub(crate) fn inspect_areas(
    seed: i64,
    version: JavaVersion,
    target: Target,
    rows: &[Condition],
) -> Option<String> {
    use std::fmt::Write;
    if rows.is_empty()
        || !rows
            .iter()
            .all(|row| matches!(row, Condition::Patch { .. } | Condition::Island { .. }))
    {
        return None;
    }
    let mut oracle = BiomeOracle::for_java_version(version);
    oracle.apply_seed(seed);
    let (cells, traversal) = oracle.area_window(target, &mut false)?;
    let mut json = String::from("[");
    for (index, row) in rows.iter().enumerate() {
        if index > 0 {
            json.push(',');
        }
        match evaluate_area::<true>(row, cells, traversal) {
            areas::Outcome::Measured {
                blocks,
                lower_bound,
            } => write!(json, r#"{{"blocks":{blocks},"lowerBound":{lower_bound}}}"#).unwrap(),
            _ => json.push_str("null"),
        }
    }
    json.push(']');
    Some(json)
}

fn rule_name(rule: Rule) -> &'static str {
    match rule {
        Rule::Any => "any",
        Rule::All => "all",
        Rule::Only => "only",
        Rule::None => "none",
    }
}

fn shape_name(shape: Shape) -> &'static str {
    match shape {
        Shape::Circle => "circle",
        Shape::Square => "square",
    }
}

fn push_u8_array(out: &mut String, values: &[u8]) {
    use std::fmt::Write;
    out.push('[');
    for (i, v) in values.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        write!(out, "{v}").unwrap();
    }
    out.push(']');
}

fn nether_biome_name(id: u8) -> &'static str {
    match id {
        8 => "nether_wastes",
        170 => "soul_sand_valley",
        171 => "crimson_forest",
        172 => "warped_forest",
        173 => "basalt_deltas",
        _ => "unknown",
    }
}

fn push_structure_distance(
    out: &mut String,
    dist: Option<StructureDistance>,
    surround: Option<&FortressSurround>,
) {
    use std::fmt::Write;
    match dist {
        Some(d) => {
            write!(out, r#"{{"x":{},"z":{},"distance":{:.2}"#, d.x, d.z, d.distance).unwrap();
            if let (Some(cov), Some(s)) = (d.coverage, surround) {
                write!(
                    out,
                    r#","coverage":{{"hits":{},"total":{},"radius":{},"y":{},"minimumPercent":{},"biomes":["#,
                    cov.hits,
                    cov.total,
                    s.radius,
                    FortressSurround::SAMPLE_Y,
                    s.minimum_percent
                )
                .unwrap();
                for (i, &id) in s.biomes.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    write!(out, r#""{}""#, nether_biome_name(id)).unwrap();
                }
                out.push_str("]}");
            }
            out.push('}');
        }
        None => out.push_str("null"),
    }
}

/// Evaluates a single signed seed against a validated recipe without
/// short-circuiting, returning a JSON breakdown for both native and WASM.
pub(crate) fn inspect_seed(
    seed: i64,
    version: JavaVersion,
    mode: crate::jobs::JobMode,
    recipe: crate::jobs::JobRecipe,
    rows: &[Condition],
) -> Option<String> {
    use crate::jobs::{JobMode, JobRecipe};
    use std::fmt::Write;

    if validate_conditions(rows, recipe.target(), mode == JobMode::General, version).is_err() {
        return None;
    }

    let mut oracle = BiomeOracle::for_java_version(version);
    oracle.apply_seed(seed);

    let (target, estimated_spawn, hut_gate) = match (mode, recipe) {
        (JobMode::General, JobRecipe::General(gen)) => {
            let (t, est) = match gen.target {
                Some(t) => (t, false),
                None => {
                    let (x, z) = oracle.estimate_spawn();
                    ((f64::from(x), f64::from(z)), true)
                }
            };
            (t, est, None)
        }
        (JobMode::Double | JobMode::Quad, JobRecipe::Fixed { recipe: hut, .. }) => {
            let (passed, afk, huts) = eval_hut_gate(seed, version, mode, hut);
            (
                hut.target,
                false,
                Some((
                    passed,
                    hut.target_radius,
                    hut.hut_radius,
                    hut.center_biome.map(CenterBiome::id),
                    afk,
                    huts,
                )),
            )
        }
        (JobMode::Double | JobMode::Quad, JobRecipe::EstimatedSpawn(est)) => {
            let (x, z) = oracle.estimate_spawn();
            let t = (f64::from(x), f64::from(z));
            let hut = crate::HutSearchRecipe {
                target: t,
                target_radius: est.target_radius,
                hut_radius: est.hut_radius,
                center_biome: est.center_biome,
            };
            let (passed, afk, huts) = eval_hut_gate(seed, version, mode, hut);
            (
                t,
                true,
                Some((
                    passed,
                    est.target_radius,
                    est.hut_radius,
                    est.center_biome.map(CenterBiome::id),
                    afk,
                    huts,
                )),
            )
        }
        _ => return None,
    };

    // Re-apply seed in case hut gate evaluation touched anything; area window shares samples.
    oracle.apply_seed(seed);
    let target_biome_id = oracle.biome_at_target(target, 64);
    let mut area_sampled = false;
    let mut all_conditions_passed = true;
    let mut active = Dimension::Overworld;
    let mut conds_json = String::from("[");

    for (idx, row) in rows.iter().enumerate() {
        if idx > 0 {
            conds_json.push(',');
        }
        let number = idx + 1;
        let dim = row.dimension();
        if active != dim {
            oracle.apply_dimension(seed, dim);
            active = dim;
        }
        let target = dim.target(target);
        let dimension = dim.name();
        let passed = match row {
            Condition::Height { min_y, max_y } => {
                let y = oracle.approx_surface_height(target);
                let ok = in_range(y, *min_y, *max_y);
                write!(conds_json,r#"{{"index":{number},"kind":"height","passed":{ok},"observedY":{y},"minY":{min_y},"maxY":{max_y}"#).unwrap();
                ok
            }
            Condition::Elevation { radius, .. } | Condition::Flatness { radius, .. } => {
                let s = oracle.sample_surface_stats(target, *radius);
                let ok = match row {
                    Condition::Elevation { min_y, max_y, .. } => {
                        write!(
                            conds_json,
                            r#"{{"index":{number},"kind":"elevation","minY":{min_y},"maxY":{max_y}"#
                        )
                        .unwrap();
                        in_range(s.median_y, *min_y, *max_y)
                    }
                    Condition::Flatness { max_spread, .. } => {
                        write!(
                            conds_json,
                            r#"{{"index":{number},"kind":"flatness","maxSpread":{max_spread}"#
                        )
                        .unwrap();
                        s.spread <= f32::from(*max_spread)
                    }
                    _ => unreachable!(),
                };
                write!(conds_json,r#","passed":{ok},"radius":{radius},"medianY":{},"minObservedY":{},"maxObservedY":{},"spread":{},"sampleCount":{}"#,s.median_y,s.min_y,s.max_y,s.spread,s.sample_count).unwrap();
                ok
            }
            Condition::Target { selection, y, .. } => {
                let observed = oracle.biome_at_target(target, *y);
                let in_sel = selection.biomes.iter().any(|b| b.id() == observed);
                let ok = match selection.rule {
                    Rule::Any => in_sel,
                    Rule::None => !in_sel,
                    Rule::Only => in_sel,
                    Rule::All => selection.biomes.len() == 1 && in_sel,
                };
                let ids: Vec<u8> = selection.biomes.iter().map(|b| b.id()).collect();
                write!(
                    conds_json,
                    r#"{{"index":{number},"kind":"target","passed":{ok},"rule":"{}","y":{y},"observedBiomeId":{observed},"biomeIds":"#,
                    rule_name(selection.rule)
                )
                .unwrap();
                push_u8_array(&mut conds_json, &ids);

                ok
            }
            Condition::Nearby {
                selection, grid, ..
            } => {
                let (seen, _) = oracle.sample_seen_biomes(target, *grid);
                let ids: Vec<u8> = selection.biomes.iter().map(|b| b.id()).collect();
                let mut matched_ids = Vec::new();
                let mut missing_ids = Vec::new();
                for &id in &ids {
                    if seen[usize::from(id)] {
                        matched_ids.push(id);
                    } else {
                        missing_ids.push(id);
                    }
                }
                let mut unexpected_count = 0usize;
                for (id, &was_seen) in seen.iter().enumerate() {
                    if was_seen && !ids.contains(&(id as u8)) {
                        unexpected_count += 1;
                    }
                }
                let ok = match selection.rule {
                    Rule::Any => !matched_ids.is_empty(),
                    Rule::All => missing_ids.is_empty(),
                    Rule::Only => unexpected_count == 0,
                    Rule::None => matched_ids.is_empty(),
                };
                write!(
                    conds_json,
                    r#"{{"index":{number},"kind":"nearby","passed":{ok},"rule":"{}","shape":"{}","radius":{},"y":{},"step":{},"unexpectedCount":{unexpected_count},"biomeIds":"#,
                    rule_name(selection.rule),
                    shape_name(grid.shape),
                    grid.radius,
                    grid.y,
                    grid.step
                )
                .unwrap();
                push_u8_array(&mut conds_json, &ids);
                conds_json.push_str(r#","matchedBiomeIds":"#);
                push_u8_array(&mut conds_json, &matched_ids);
                conds_json.push_str(r#","missingBiomeIds":"#);
                push_u8_array(&mut conds_json, &missing_ids);

                ok
            }
            Condition::Diversity { minimum, grid, .. } => {
                let (_, distinct) = oracle.sample_seen_biomes(target, *grid);
                let ok = distinct >= usize::from(*minimum);
                write!(
                    conds_json,
                    r#"{{"index":{number},"kind":"diversity","passed":{ok},"observedCount":{distinct},"minimum":{minimum},"shape":"{}","radius":{},"y":{},"step":{}"#,
                    shape_name(grid.shape),
                    grid.radius,
                    grid.y,
                    grid.step
                )
                .unwrap();
                ok
            }
            Condition::Patch {
                biomes,
                scope,
                minimum,
            } => {
                let ids: Vec<u8> = biomes.iter().map(|b| b.id()).collect();
                let (ok, blocks, lower_bound) = match oracle.area_window(target, &mut area_sampled)
                {
                    Some((cells, traversal)) => {
                        let ok =
                            evaluate_area::<false>(row, cells, traversal) == areas::Outcome::Match;
                        match evaluate_area::<true>(row, cells, traversal) {
                            areas::Outcome::Measured {
                                blocks,
                                lower_bound,
                            } => (ok, Some(blocks), lower_bound),
                            _ => (ok, None, false),
                        }
                    }
                    None => (false, None, false),
                };
                let (scope_str, nearby_radius) = match scope {
                    PatchScope::Target => ("target", 0u16),
                    PatchScope::Nearby(r) => ("nearby", *r),
                };
                write!(
                    conds_json,
                    r#"{{"index":{number},"kind":"patch","passed":{ok},"scope":"{scope_str}","nearbyRadius":{nearby_radius},"minimum":{minimum},"blocks":{},"lowerBound":{lower_bound},"sampleHalfSpan":{},"y":64,"biomeIds":"#,
                    blocks.map_or_else(|| "null".into(), |b| b.to_string()),
                    areas::RADIUS
                )
                .unwrap();
                push_u8_array(&mut conds_json, &ids);

                ok
            }
            Condition::Island { minimum, maximum } => {
                let (ok, blocks, lower_bound) = match oracle.area_window(target, &mut area_sampled)
                {
                    Some((cells, traversal)) => {
                        let ok =
                            evaluate_area::<false>(row, cells, traversal) == areas::Outcome::Match;
                        match evaluate_area::<true>(row, cells, traversal) {
                            areas::Outcome::Measured {
                                blocks,
                                lower_bound,
                            } => (ok, Some(blocks), lower_bound),
                            _ => (ok, None, false),
                        }
                    }
                    None => (false, None, false),
                };
                write!(
                    conds_json,
                    r#"{{"index":{number},"kind":"island","passed":{ok},"minimum":{minimum},"maximum":{maximum},"blocks":{},"lowerBound":{lower_bound},"incomplete":{lower_bound},"sampleHalfSpan":{},"y":64"#,
                    blocks.map_or_else(|| "null".into(), |b| b.to_string()),
                    areas::RADIUS
                )
                .unwrap();
                ok
            }
            Condition::Count(filter) => {
                let report = oracle.inspect_structure_count(seed, target, filter);
                let ok = report.qualifying_count >= usize::from(filter.min_count());
                write!(
                    conds_json,
                    r#"{{"index":{number},"kind":"count","passed":{ok},"structure":"{}","qualifyingCount":{},"minimum":{},"radius":{},"nearestQualifying":"#,
                    filter.structure().as_str(),
                    report.qualifying_count,
                    filter.min_count(),
                    filter.radius()
                )
                .unwrap();
                push_structure_distance(
                    &mut conds_json,
                    report.nearest_qualifying,
                    filter.surround.as_ref(),
                );
                if let Some(miss) = report.nearest_coverage_miss {
                    conds_json.push_str(r#","nearestCoverageMiss":"#);
                    push_structure_distance(
                        &mut conds_json,
                        Some(miss),
                        filter.surround.as_ref(),
                    );
                }
                conds_json.push_str(r#","nearestExcluded":"#);
                push_structure_distance(&mut conds_json, report.nearest_excluded, None);

                ok
            }
            Condition::Cluster(filter) => {
                let report = oracle.inspect_structure_cluster(seed, target, filter);
                write!(
                    conds_json,
                    r#"{{"index":{number},"kind":"cluster","passed":{},"structure":"{}","confirmedInSearch":{},"minimum":{},"clusterRadius":{},"measuredRadius":{},"searchRadius":{}"#,
                    report.passed,
                    filter.structure().as_str(),
                    report.confirmed_in_search,
                    filter.min_count(),
                    filter.cluster_radius(),
                    report.measured_radius.map_or_else(|| "null".into(), |r| format!("{r:.2}")),
                    filter.search_radius()
                )
                .unwrap();
                report.passed
            }
            Condition::AfkFarm(f) => crate::afk_farm::write_inspection(
                &mut conds_json,
                number,
                &mut oracle,
                seed,
                target,
                f,
            ),
            Condition::SlimeCluster(filter) => {
                let report = crate::slime::inspect_slime_cluster(seed, target.0, target.1, filter);
                write!(
                    conds_json,
                    r#"{{"index":{number},"kind":"slime_cluster","passed":{},"qualifyingCount":{},"totalInSearch":{},"minimum":{},"radius":{},"clusterRadius":{},"measuredRadius":{},"afk":"#,
                    report.passed,
                    report.qualifying_count,
                    report.total_in_search,
                    filter.min_count(),
                    filter.search_radius(),
                    filter.cluster_radius(),
                    report
                        .measured_radius
                        .map_or_else(|| "null".into(), |r| format!("{r}")),
                )
                .unwrap();
                match report.afk {
                    Some((ax, az)) => write!(conds_json, "[{ax},{az}]").unwrap(),
                    None => conds_json.push_str("null"),
                }
                conds_json.push_str(r#","chunks":["#);
                for (i, (cx, cz)) in report.chunks.iter().enumerate() {
                    if i > 0 {
                        conds_json.push(',');
                    }
                    write!(conds_json, "[{cx},{cz}]").unwrap();
                }
                conds_json.push(']');
                report.passed
            }
        };

        write!(conds_json, r#","dimension":"{dimension}""#).unwrap();
        if let Some(b) = row.restriction() {
            conds_json.push_str(r#","allowedBiomeIds":"#);
            push_u8_array(&mut conds_json, b);
        }
        conds_json.push('}');
        if !passed {
            all_conditions_passed = false;
        }
    }
    conds_json.push(']');

    let hut_passed = hut_gate.as_ref().map_or(true, |g| g.0);
    let matched = hut_passed && all_conditions_passed;
    let mode_str = match mode {
        JobMode::General => "general",
        JobMode::Double => "double",
        JobMode::Quad => "quad",
    };

    let mut out = String::new();
    write!(
        out,
        r#"{{"seed":"{seed}","version":"{version}","mode":"{mode_str}","matched":{matched},"target":{{"x":{},"z":{},"estimatedSpawn":{estimated_spawn}}},"targetBiomeId":{target_biome_id},"hutGate":"#,
        target.0,
        target.1
    )
    .unwrap();
    match hut_gate {
        None => out.push_str("null"),
        Some((passed, spawn_radius, hut_radius, center_biome_id, afk, huts)) => {
            write!(
                out,
                r#"{{"passed":{passed},"spawnRadius":{spawn_radius},"hutRadius":{hut_radius},"centerBiomeId":{},"afk":"#,
                center_biome_id.map_or_else(|| "null".into(), |id| id.to_string())
            )
            .unwrap();
            match afk {
                Some((ax, az)) => write!(out, "[{ax},{az}]").unwrap(),
                None => out.push_str("null"),
            }
            out.push_str(r#","huts":["#);
            for (i, (hx, hz)) in huts.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write!(out, "[{hx},{hz}]").unwrap();
            }
            out.push_str("]}");
        }
    }
    if rows.iter().any(|r| r.dimension() == Dimension::Nether) {
        let (x, z) = Dimension::Nether.target(target);
        write!(out, r#","netherTarget":{{"x":{x},"z":{z}}}"#).unwrap();
    }
    write!(out, r#","conditions":{conds_json}}}"#).unwrap();
    Some(out)
}

fn eval_hut_gate(
    seed: i64,
    version: JavaVersion,
    mode: crate::jobs::JobMode,
    hut: crate::HutSearchRecipe,
) -> (bool, Option<(f64, f64)>, Vec<(f64, f64)>) {
    match mode {
        crate::jobs::JobMode::Double => {
            match crate::find_confirmed_double_with_conditions(seed, 1, hut, version, &[], Some(1))
                .1
                .into_iter()
                .next()
            {
                Some(hit) => (
                    true,
                    Some((hit.afk_x, hit.afk_z)),
                    hit.hut_coords().to_vec(),
                ),
                None => (false, None, Vec::new()),
            }
        }
        crate::jobs::JobMode::Quad => {
            match crate::find_confirmed_quad_with_conditions(seed, 1, hut, version, &[], Some(1))
                .1
                .into_iter()
                .next()
            {
                Some(hit) => (
                    true,
                    Some((hit.afk_x, hit.afk_z)),
                    hit.hut_coords().to_vec(),
                ),
                None => (false, None, Vec::new()),
            }
        }
        crate::jobs::JobMode::General => (true, None, Vec::new()),
    }
}

fn in_range(y: f32, min: i16, max: i16) -> bool {
    (f32::from(min)..=f32::from(max)).contains(&y)
}

pub(crate) fn matches(
    rows: &[Condition],
    oracle: &mut BiomeOracle,
    seed: i64,
    target: Target,
) -> bool {
    let mut sampled = false;
    let mut active = Dimension::Overworld;
    rows.iter().all(|row| {
        let dim = row.dimension();
        if active != dim {
            oracle.apply_dimension(seed, dim);
            active = dim;
        }
        let target = dim.target(target);
        match row {
            Condition::Height { min_y, max_y } => {
                in_range(oracle.approx_surface_height(target), *min_y, *max_y)
            }
            Condition::Elevation {
                radius,
                min_y,
                max_y,
            } => in_range(
                oracle.sample_surface_stats(target, *radius).median_y,
                *min_y,
                *max_y,
            ),
            Condition::Flatness { radius, max_spread } => {
                oracle.sample_surface_stats(target, *radius).spread <= f32::from(*max_spread)
            }
            Condition::Patch { .. } | Condition::Island { .. } => oracle
                .area_window(target, &mut sampled)
                .is_some_and(|(cells, traversal)| {
                    evaluate_area::<false>(row, cells, traversal) == areas::Outcome::Match
                }),
            Condition::Target { selection, y, .. } => {
                oracle.matches_selection(target, circle(0, *y), selection)
            }
            Condition::Nearby {
                selection, grid, ..
            } => oracle.matches_selection(target, *grid, selection),
            Condition::Diversity { minimum, grid, .. } => {
                oracle.matches_diversity(target, *grid, *minimum)
            }
            Condition::Count(f) => oracle.matches_structure_count(seed, target, f),
            Condition::Cluster(f) => oracle.matches_structure_cluster(seed, target, f),
            Condition::AfkFarm(f) => crate::afk_farm::matches_afk_farm(oracle, seed, target, f),
            Condition::SlimeCluster(f) => {
                crate::slime::matches_slime_cluster(seed, target.0, target.1, f)
            }
        }
    })
}

#[cfg(test)]
mod area_tests {
    use super::*;

    fn forest(scope: PatchScope, minimum: u16) -> Condition {
        Condition::Patch {
            biomes: vec!["forest".parse().unwrap()],
            scope,
            minimum,
        }
    }

    #[test]
    fn area_validation_checks_scope_limits_and_entire_sampling_window() {
        let valid = |row, target| {
            validate_conditions(&[row], Some(target), true, JavaVersion::default()).is_ok()
        };
        let origin = (0., 0.);
        let garden = Condition::Patch {
            biomes: vec![
                CenterBiome::parse_for_java_version("pale_garden", JavaVersion::V1_21_4).unwrap(),
            ],
            scope: PatchScope::Target,
            minimum: 1,
        };
        assert!(validate_conditions(
            std::slice::from_ref(&garden),
            None,
            true,
            JavaVersion::V1_21_1
        )
        .is_err());
        assert!(validate_conditions(&[garden], None, true, JavaVersion::V1_21_4).is_ok());
        for radius in [0, 1, 127, 128, u16::MAX] {
            assert_eq!(
                valid(forest(PatchScope::Nearby(radius), 1), origin),
                (1..=127).contains(&radius)
            );
        }
        assert!(!valid(
            Condition::Patch {
                biomes: vec![],
                scope: PatchScope::Target,
                minimum: 1
            },
            origin
        ));
        for min in [0, 1, 258, 259] {
            assert_eq!(
                valid(forest(PatchScope::Target, min), origin),
                (1..=258).contains(&min)
            );
        }
        for (minimum, maximum, ok) in [
            (0, 1, false),
            (1, 1, true),
            (254, 255, true),
            (255, 255, false),
            (2, 1, false),
            (1, 256, false),
        ] {
            assert_eq!(valid(Condition::Island { minimum, maximum }, origin), ok);
        }
        let lo = f64::from(i32::MIN) + 130.;
        let hi = f64::from(i32::MAX) - 128.;
        for row in [
            forest(PatchScope::Target, 1),
            Condition::Island {
                minimum: 1,
                maximum: 255,
            },
        ] {
            assert!(valid(row.clone(), (lo, hi + 0.5)));
            for bad in [lo - 0.5, hi + 1., f64::NAN, f64::INFINITY] {
                assert!(!valid(row.clone(), (0., bad)));
                assert!(!valid(row.clone(), (bad, 0.)));
            }
        }
    }

    #[test]
    fn area_rows_share_samples_only_within_one_evaluation() {
        for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
            let mut oracle = BiomeOracle::for_java_version(version);
            oracle.apply_seed(0);
            let patch = forest(PatchScope::Target, 128);
            let rows = [
                patch.clone(),
                Condition::Diversity {
                    dimension: Dimension::Overworld,
                    minimum: 2,
                    grid: circle(127, 64),
                },
                patch,
            ];
            assert!(matches(&rows, &mut oracle, 0, (-24., 8.)));
            assert_eq!(oracle.area_samples, 1);
            assert!(!matches(
                &[forest(PatchScope::Target, 129)],
                &mut oracle,
                0,
                (-24., 8.)
            ));
            let island = Condition::Island {
                minimum: 29,
                maximum: 30,
            };
            let target = (-1.5, -0.5);
            oracle.apply_seed(945);
            assert!(matches(
                &[island.clone(), island.clone()],
                &mut oracle,
                945,
                target
            ));
            oracle.apply_seed(1);
            assert!(!matches(&[island], &mut oracle, 1, target));
            assert_eq!(oracle.area_samples, 4);
        }
    }

    #[test]
    fn inspect_seed_explains_boundary_radius_and_non_short_circuiting() {
        use crate::jobs::{JobMode, JobRecipe};
        use crate::structures::OverworldStructure::Village;

        // Seed 2 on Java 1.21.4 has estimated spawn (-24, 8) and nearest village at (-408, 248):
        // dx = -384, dz = 240 => sqrt(384^2 + 240^2) = sqrt(205056) = 452.831...
        // Using exact integer radius 453 includes it; shrinking to 452 excludes it.
        let gen_spawn = JobRecipe::General(crate::GeneralRecipe {
            target: None,
            target_biome: None,
        });
        let pass_row = Condition::Count(StructureCountFilter::new(Village, 1, 453).unwrap());
        let pass_json = inspect_seed(
            2,
            JavaVersion::V1_21_4,
            JobMode::General,
            gen_spawn,
            &[pass_row],
        )
        .unwrap();
        assert!(pass_json.contains(r#""seed":"2""#));
        assert!(pass_json.contains(r#""matched":true"#));
        assert!(pass_json.contains(r#""estimatedSpawn":true"#));
        assert!(pass_json.contains(r#""qualifyingCount":1"#));
        assert!(pass_json.contains(r#""nearestQualifying":{"x":-408,"z":248,"distance":452.83}"#));

        let miss_row = Condition::Count(StructureCountFilter::new(Village, 1, 452).unwrap());
        let miss_json = inspect_seed(
            2,
            JavaVersion::V1_21_4,
            JobMode::General,
            gen_spawn,
            &[miss_row.clone()],
        )
        .unwrap();
        assert!(miss_json.contains(r#""matched":false"#));
        assert!(miss_json.contains(r#""qualifyingCount":0"#));
        assert!(miss_json.contains(r#""nearestQualifying":null"#));
        assert!(miss_json.contains(r#""nearestExcluded":{"x":-408,"z":248,"distance":452.83}"#));

        // Exact integer distance boundary: target (-408, 248) to village (-408, 248) is 0,
        // and from (-408, 248 + 400) = (-408, 648) is exactly 400.00 blocks.
        let fixed_400 = JobRecipe::General(crate::GeneralRecipe {
            target: Some((-408., 648.)),
            target_biome: None,
        });
        let exact_pass = inspect_seed(
            2,
            JavaVersion::V1_21_4,
            JobMode::General,
            fixed_400,
            &[Condition::Count(
                StructureCountFilter::new(Village, 1, 400).unwrap(),
            )],
        )
        .unwrap();
        assert!(exact_pass.contains(r#""matched":true"#));
        assert!(exact_pass.contains(r#""estimatedSpawn":false"#));
        assert!(exact_pass.contains(r#""distance":400.00"#));

        let exact_miss = inspect_seed(
            2,
            JavaVersion::V1_21_4,
            JobMode::General,
            fixed_400,
            &[Condition::Count(
                StructureCountFilter::new(Village, 1, 399).unwrap(),
            )],
        )
        .unwrap();
        assert!(exact_miss.contains(r#""matched":false"#));
        assert!(exact_miss.contains(r#""nearestExcluded":{"x":-408,"z":248,"distance":400.00}"#));

        // Multi-condition failing seed: row 1 fails (452 radius), row 2 passes (1024 radius, 4 villages).
        let multi = inspect_seed(
            2,
            JavaVersion::V1_21_4,
            JobMode::General,
            gen_spawn,
            &[
                miss_row,
                Condition::Count(StructureCountFilter::new(Village, 3, 1024).unwrap()),
            ],
        )
        .unwrap();
        assert!(multi.contains(r#""matched":false"#));
        assert!(multi.contains(r#""index":1,"kind":"count","passed":false"#));
        assert!(multi.contains(
            r#""index":2,"kind":"count","passed":true,"structure":"village","qualifyingCount":4"#
        ));

        // Extreme signed 64-bit seeds preserve exact decimal digits.
        let origin_gen = JobRecipe::General(crate::GeneralRecipe {
            target: Some((0., 0.)),
            target_biome: None,
        });
        for seed in [i64::MIN, -9_007_199_254_754_573, i64::MAX] {
            let json = inspect_seed(
                seed,
                JavaVersion::V1_21_4,
                JobMode::General,
                origin_gen,
                &[Condition::Count(
                    StructureCountFilter::new(Village, 1, 4096).unwrap(),
                )],
            )
            .unwrap();
            assert!(json.contains(&format!(r#""seed":"{seed}""#)));
        }

        // Double-hut mode: seed 2120 passes hut gate, seed 0 fails hut gate.
        let double_origin = JobRecipe::Fixed {
            recipe: crate::HutSearchRecipe {
                target: (0., 0.),
                target_radius: 512.,
                hut_radius: 128.,
                center_biome: None,
            },
            target_biome: None,
        };
        let hut_pass = inspect_seed(
            2120,
            JavaVersion::V1_21_4,
            JobMode::Double,
            double_origin,
            &[],
        )
        .unwrap();
        assert!(hut_pass.contains(r#""matched":true"#));
        assert!(hut_pass.contains(r#""hutGate":{"passed":true"#));

        let hut_miss =
            inspect_seed(0, JavaVersion::V1_21_4, JobMode::Double, double_origin, &[]).unwrap();
        assert!(hut_miss.contains(r#""matched":false"#));
        assert!(hut_miss.contains(r#""hutGate":{"passed":false"#));

        // Verify targetBiomeId at Y=64 matches BiomeOracle directly for fixed, projected,
        // and estimated-spawn targets across Java 1.21.1 and 1.21.4.
        for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
            let mut oracle = BiomeOracle::for_java_version(version);
            oracle.apply_seed(2);
            let (sx, sz) = oracle.estimate_spawn();
            let spawn_biome = oracle.biome_at_target((f64::from(sx), f64::from(sz)), 64);
            let spawn_json = inspect_seed(
                2,
                version,
                JobMode::General,
                gen_spawn,
                &[Condition::Count(
                    StructureCountFilter::new(Village, 1, 1024).unwrap(),
                )],
            )
            .unwrap();
            assert!(
                spawn_json.contains(&format!(r#""targetBiomeId":{spawn_biome}"#)),
                "expected targetBiomeId {spawn_biome} in {spawn_json}"
            );

            let fixed_target = (-408., 648.);
            let fixed_biome = oracle.biome_at_target(fixed_target, 64);
            let fixed_json = inspect_seed(
                2,
                version,
                JobMode::General,
                fixed_400,
                &[Condition::Count(
                    StructureCountFilter::new(Village, 1, 400).unwrap(),
                )],
            )
            .unwrap();
            assert!(
                fixed_json.contains(&format!(r#""targetBiomeId":{fixed_biome}"#)),
                "expected fixed targetBiomeId {fixed_biome} in {fixed_json}"
            );

            // Projected Nether target: Nether (500, 490) -> Overworld (4000, 3920) on seed 257.
            let projected_target = (500. * 8., 490. * 8.);
            oracle.apply_seed(257);
            let projected_biome = oracle.biome_at_target(projected_target, 64);
            let projected_recipe = JobRecipe::General(crate::GeneralRecipe {
                target: Some(projected_target),
                target_biome: None,
            });
            let projected_json = inspect_seed(
                257,
                version,
                JobMode::General,
                projected_recipe,
                &[Condition::Count(
                    StructureCountFilter::new(Village, 1, 1024).unwrap(),
                )],
            )
            .unwrap();
            assert!(
                projected_json.contains(&format!(r#""targetBiomeId":{projected_biome}"#)),
                "expected projected targetBiomeId {projected_biome} in {projected_json}"
            );
        }
    }
}

#[cfg(all(test, feature = "native"))]
#[test]
fn mixed_dimensions_project_targets_and_inspect_after_failure() {
    use crate::jobs::{JobMode, JobRecipe};
    let recipe = crate::GeneralRecipe {
        target: Some((1., -1.)),
        target_biome: None,
    };
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let mut rows=crate::parse_conditions_v1(r#"[{"kind":"count","structure":"fortress","dimension":"nether","minimum":1,"radius":335},{"kind":"count","structure":"village","minimum":1,"biomes":["plains"],"radius":479}]"#,version).unwrap();
        for _ in 0..2 {
            assert!(
                crate::find_general_with_conditions(2, 1, recipe, version, &rows, Some(1))
                    .is_empty()
            );
            let json = inspect_seed(
                2,
                version,
                JobMode::General,
                JobRecipe::General(recipe),
                &rows,
            )
            .unwrap();
            let data: serde_json::Value = serde_json::from_str(&json).unwrap();
            assert_eq!(data["matched"], false);
            assert_eq!(
                data["netherTarget"],
                serde_json::json!({"x":0.125,"z":-0.125})
            );
            for row in data["conditions"].as_array().unwrap() {
                if row["dimension"] == "nether" {
                    assert_eq!(row["passed"], false);
                    assert_eq!(row["nearestExcluded"]["distance"], 335.08);
                } else {
                    assert_eq!(row["passed"], true);
                    assert_eq!(row["allowedBiomeIds"], serde_json::json!([1]));
                }
            }
            rows.reverse();
        }
    }
}

#[test]
fn terrain_boundaries() {
    for v in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let mut oracle = BiomeOracle::for_java_version(v);
        oracle.apply_seed(0);
        // Exact integer observations at quart centers exercise equality and the odd median.
        for d in [0, 1] {
            for row in [
                Condition::Height {
                    min_y: 66 + d,
                    max_y: 320,
                },
                Condition::Height {
                    min_y: -64,
                    max_y: 66 - d,
                },
                Condition::Elevation {
                    radius: 4,
                    min_y: 66 + d,
                    max_y: 320,
                },
                Condition::Elevation {
                    radius: 4,
                    min_y: -64,
                    max_y: 66 - d,
                },
            ] {
                assert_eq!(matches(&[row], &mut oracle, 0, (-398., -118.)), d == 0);
            }
            let flat = Condition::Flatness {
                radius: 4,
                max_spread: 4 - d as u16,
            };
            assert_eq!(matches(&[flat], &mut oracle, 0, (-398., 226.)), d == 0);
        }
        for (t, point, median, spread) in [
            ((-12800., -11136.), 64, 63, 17),
            ((-12800., -9088.), 66, 66, 4),
            ((-12544., -7040.), 196, 194, 14),
        ] {
            let mut check = |row, expected| {
                assert!(validate_conditions(std::slice::from_ref(&row), Some(t), true, v).is_ok());
                assert_eq!(matches(&[row], &mut oracle, 0, t), expected);
            };
            for (lo, hi, pass) in [(0, 1, true), (1, 1, false), (0, 0, false)] {
                check(
                    Condition::Height {
                        min_y: point + lo,
                        max_y: point + hi,
                    },
                    pass,
                );
                check(
                    Condition::Elevation {
                        radius: 32,
                        min_y: median + lo,
                        max_y: median + hi,
                    },
                    pass,
                );
            }
            for d in [0, 1] {
                check(
                    Condition::Flatness {
                        radius: 32,
                        max_spread: spread - d,
                    },
                    d == 0,
                );
            }
        }
    }
}

#[cfg(all(test, feature = "native"))]
#[test]
fn slime_cluster_candidates_matches_and_inspect_json() {
    use crate::jobs::{JobMode, JobRecipe};
    use crate::slime::{inspect_slime_cluster, SlimeClusterFilter};

    let seed = 2120_i64;
    let probe = SlimeClusterFilter::new(4, 128, 128).unwrap();
    let insp = inspect_slime_cluster(seed, 0.0, 0.0, &probe);
    let measured = insp
        .measured_radius
        .expect("seed 2120 should have >= 4 slime chunks within r=128");
    let pass_r = (measured.ceil() as u16).max(17);
    let fail_r = pass_r - 1;

    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let pass_rows = crate::parse_conditions_v1(
            &format!(
                r#"[{{"kind":"slime_cluster","minimum":4,"radius":128,"cluster_radius":{pass_r}}}]"#
            ),
            version,
        )
        .unwrap();
        let fail_rows = crate::parse_conditions_v1(
            &format!(
                r#"[{{"kind":"slime_cluster","minimum":4,"radius":128,"cluster_radius":{fail_r}}}]"#
            ),
            version,
        )
        .unwrap();

        // Fixed-target candidates prefilter agrees with exact boundary.
        assert!(candidates(&pass_rows, seed, (0.0, 0.0), version));
        assert!(!candidates(&fail_rows, seed, (0.0, 0.0), version));

        let recipe = crate::GeneralRecipe {
            target: Some((0.0, 0.0)),
            target_biome: None,
        };
        assert_eq!(
            crate::find_general_with_conditions(seed, 1, recipe, version, &pass_rows, Some(1))
                .len(),
            1
        );
        assert!(
            crate::find_general_with_conditions(seed, 1, recipe, version, &fail_rows, Some(1))
                .is_empty()
        );

        let pass_json = inspect_seed(
            seed,
            version,
            JobMode::General,
            JobRecipe::General(recipe),
            &pass_rows,
        )
        .unwrap();
        let pass_val: serde_json::Value = serde_json::from_str(&pass_json).unwrap();
        assert_eq!(pass_val["matched"], true);
        let cond = &pass_val["conditions"][0];
        assert_eq!(cond["index"], 1);
        assert_eq!(cond["kind"], "slime_cluster");
        assert_eq!(cond["dimension"], "overworld");
        assert_eq!(cond["passed"], true);
        assert_eq!(cond["minimum"], 4);
        assert_eq!(cond["radius"], 128);
        assert_eq!(cond["clusterRadius"], pass_r);
        assert_eq!(cond["totalInSearch"], insp.total_in_search);
        assert!(cond["qualifyingCount"].as_u64().unwrap() >= 4);
        assert!(cond["measuredRadius"].as_f64().unwrap() <= f64::from(pass_r) + 1e-9);
        assert_eq!(cond["afk"].as_array().unwrap().len(), 2);
        assert_eq!(
            cond["chunks"].as_array().unwrap().len(),
            cond["qualifyingCount"].as_u64().unwrap() as usize
        );

        let fail_json = inspect_seed(
            seed,
            version,
            JobMode::General,
            JobRecipe::General(recipe),
            &fail_rows,
        )
        .unwrap();
        let fail_val: serde_json::Value = serde_json::from_str(&fail_json).unwrap();
        assert_eq!(fail_val["matched"], false);
        let fcond = &fail_val["conditions"][0];
        assert_eq!(fcond["passed"], false);
        assert!(fcond["measuredRadius"].as_f64().unwrap() > f64::from(fail_r));
        assert_eq!(fcond["afk"].as_array().unwrap().len(), 2);
        assert!(fcond["chunks"].as_array().unwrap().len() >= 4);
        assert!(fcond["qualifyingCount"].as_u64().unwrap() < 4);

        // Estimated-spawn evaluation works too.
        let est_recipe = crate::GeneralRecipe {
            target: None,
            target_biome: None,
        };
        let est_json = inspect_seed(
            seed,
            version,
            JobMode::General,
            JobRecipe::General(est_recipe),
            &pass_rows,
        )
        .unwrap();
        let est_val: serde_json::Value = serde_json::from_str(&est_json).unwrap();
        assert_eq!(est_val["target"]["estimatedSpawn"], true);
        assert_eq!(est_val["conditions"][0]["kind"], "slime_cluster");
    }
}

#[cfg(all(test, feature = "native"))]
#[test]
fn fortress_surround_inspection() {
    use crate::jobs::{JobMode, JobRecipe};

    let run = |seed: i64, target: (f64, f64), json: &str, version: JavaVersion| {
        let rows = crate::parse_conditions_v1(json, version).unwrap();
        let recipe = crate::GeneralRecipe {
            target: Some(target),
            target_biome: None,
        };
        let out = inspect_seed(seed, version, JobMode::General, JobRecipe::General(recipe), &rows)
            .unwrap();
        serde_json::from_str::<serde_json::Value>(&out).unwrap()
    };

    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        // 1. Passing row: nearestQualifying has coverage; nearestCoverageMiss is omitted.
        let pass = run(
            11,
            (0.0, 0.0),
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"biomes":["soul_sand_valley"],"surround":{"radius":128,"minimum_percent":95,"biomes":["soul_sand_valley"]}}]"#,
            version,
        );
        assert_eq!(pass["matched"], true);
        let c = &pass["conditions"][0];
        assert_eq!(c["passed"], true);
        assert_eq!(c["qualifyingCount"], 1);
        assert_eq!(c["nearestQualifying"]["x"], -328);
        assert_eq!(c["nearestQualifying"]["z"], 136);
        assert_eq!(c["nearestQualifying"]["coverage"]["hits"], 51_433);
        assert_eq!(c["nearestQualifying"]["coverage"]["total"], 51_433);
        assert_eq!(c["nearestQualifying"]["coverage"]["radius"], 128);
        assert_eq!(c["nearestQualifying"]["coverage"]["y"], 64);
        assert_eq!(c["nearestQualifying"]["coverage"]["minimumPercent"], 95);
        assert_eq!(
            c["nearestQualifying"]["coverage"]["biomes"],
            serde_json::json!(["soul_sand_valley"])
        );
        assert!(c.get("nearestCoverageMiss").is_none());

        // 2. Failed row with 1 pass + 1 miss (minimum 2): both nearestQualifying and nearestCoverageMiss present.
        let fail_min2 = run(
            11,
            (0.0, 0.0),
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":2,"radius":512,"biomes":["soul_sand_valley"],"surround":{"radius":128,"minimum_percent":95,"biomes":["soul_sand_valley"]}}]"#,
            version,
        );
        assert_eq!(fail_min2["matched"], false);
        let c2 = &fail_min2["conditions"][0];
        assert_eq!(c2["passed"], false);
        assert_eq!(c2["qualifyingCount"], 1);
        assert_eq!(c2["nearestQualifying"]["x"], -328);
        assert_eq!(c2["nearestQualifying"]["z"], 136);
        assert_eq!(c2["nearestQualifying"]["coverage"]["hits"], 51_433);
        assert_eq!(c2["nearestCoverageMiss"]["x"], -328);
        assert_eq!(c2["nearestCoverageMiss"]["z"], -376);
        assert_eq!(c2["nearestCoverageMiss"]["coverage"]["hits"], 18_849);
        assert_eq!(c2["nearestCoverageMiss"]["coverage"]["total"], 51_433);

        // 3. Outside-only start: nearestQualifying is null, nearestCoverageMiss omitted, nearestExcluded unmeasured.
        let outside_only = run(
            0,
            (0.0, 0.0),
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":200,"surround":{"radius":128,"minimum_percent":95,"biomes":["nether_wastes"]}}]"#,
            version,
        );
        let c3 = &outside_only["conditions"][0];
        assert_eq!(c3["passed"], false);
        assert_eq!(c3["qualifyingCount"], 0);
        assert!(c3["nearestQualifying"].is_null());
        assert!(c3.get("nearestCoverageMiss").is_none());
        assert_eq!(c3["nearestExcluded"]["x"], 248);
        assert_eq!(c3["nearestExcluded"]["z"], 40);
        assert!(c3["nearestExcluded"].get("coverage").is_none());

        // 4. Exact distance tie on Seed 11 at Nether (-328, -120) -> Overworld (-2624, -960):
        // Both (-328, -376) and (-328, 136) are at exact distance 256.0; region order picks (-328, -376).
        let tie_pass = run(
            11,
            (-2624.0, -960.0),
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":260,"biomes":["soul_sand_valley"],"surround":{"radius":128,"minimum_percent":30,"biomes":["soul_sand_valley"]}}]"#,
            version,
        );
        let ct = &tie_pass["conditions"][0];
        assert_eq!(ct["qualifyingCount"], 2);
        assert_eq!(ct["nearestQualifying"]["x"], -328);
        assert_eq!(ct["nearestQualifying"]["z"], -376);
        assert_eq!(ct["nearestQualifying"]["coverage"]["hits"], 18_849);

        let tie_miss = run(
            11,
            (-2624.0, -960.0),
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":260,"biomes":["soul_sand_valley"],"surround":{"radius":128,"minimum_percent":10,"biomes":["warped_forest"]}}]"#,
            version,
        );
        let ctm = &tie_miss["conditions"][0];
        assert_eq!(ctm["qualifyingCount"], 0);
        assert!(ctm["nearestQualifying"].is_null());
        assert_eq!(ctm["nearestCoverageMiss"]["x"], -328);
        assert_eq!(ctm["nearestCoverageMiss"]["z"], -376);
        assert_eq!(ctm["nearestCoverageMiss"]["coverage"]["hits"], 0);

        // 5. Legacy row (no surround): JSON unchanged (no coverage, no nearestCoverageMiss).
        let legacy = run(
            0,
            (0.0, 0.0),
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":252}]"#,
            version,
        );
        let cl = &legacy["conditions"][0];
        assert_eq!(cl["passed"], true);
        assert!(cl["nearestQualifying"].get("coverage").is_none());
        assert!(cl.get("nearestCoverageMiss").is_none());
    }
}

#[cfg(all(test, feature = "native"))]
#[test]
fn afk_farm_recipe() {
    use crate::jobs::{JobMode, JobRecipe};
    let v = JavaVersion::default();
    let rows=crate::parse_conditions_v1(r#"[{"kind":"afk_farm","requirements":[{"structure":"monument","count":2}],"radius":1024,"afk_radius":120},{"kind":"afk_farm","requirements":[{"structure":"monument","count":2}],"radius":1024,"afk_radius":121}]"#,v).unwrap();
    assert!(validate_conditions(&rows, Some((0., i32::MAX as f64)), true, v).is_err());
    let recipe = JobRecipe::General(crate::GeneralRecipe {
        target: Some((0., 0.)),
        target_biome: None,
    });
    let j: serde_json::Value =
        serde_json::from_str(&inspect_seed(162, v, JobMode::General, recipe, &rows).unwrap())
            .unwrap();
    let c = &j["conditions"];
    assert_eq!(c[0]["passed"], false);
    assert_eq!(c[1]["passed"], true);
    assert_eq!(
        c[0]["nearestMiss"]["measuredRadius"],
        c[1]["measuredRadius"]
    );
    assert_eq!(c[1]["afk"]["x"], -600.);
    assert!(crate::spawn::afk_candidates(&rows[1..], 162));
}
