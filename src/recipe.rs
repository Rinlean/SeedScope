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
        selection: Selection,
        y: i32,
    },
    Nearby {
        selection: Selection,
        grid: BiomeGrid,
    },
    Diversity {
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
    Count(StructureCountFilter),
    Cluster(StructureClusterFilter),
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
                selection: singleton(f.biome()),
                grid: circle(f.radius(), 64),
            });
        }
        if let Some(f) = self.biome_diversity {
            rows.push(Condition::Diversity {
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
    let valid_biomes = |biomes: &[CenterBiome]| {
        !biomes.is_empty()
            && biomes
                .iter()
                .all(|b| CenterBiome::from_id(b.id(), version).is_some())
    };
    let area_supported =
        || target.is_none_or(|t| circle(areas::RADIUS as u16, 64).supports_target(t));
    for (i, row) in rows.iter().enumerate() {
        let valid = match row {
            Condition::Target { selection, y } => {
                valid_biomes(&selection.biomes)
                    && (-64..=319).contains(y)
                    && target.is_none_or(|t| circle(0, *y).supports_target(t))
            }
            Condition::Nearby { selection, grid } => {
                valid_biomes(&selection.biomes)
                    && grid.valid()
                    && target.is_none_or(|t| grid.supports_target(t))
            }
            Condition::Diversity { minimum, grid } => {
                (2..=32).contains(minimum)
                    && grid.valid()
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
        };
        if !valid {
            return Err(format!(
                "invalid condition or unsafe target at row {}",
                i + 1
            ));
        }
    }
    Ok(())
}

pub(crate) fn candidates(rows: &[Condition], seed: i64, target: Target) -> bool {
    rows.iter().all(|row| match row {
        Condition::Count(f) => f.has_enough_candidates(seed, target),
        Condition::Cluster(f) => f.has_candidate_cluster(seed, target),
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

pub(crate) fn matches(
    rows: &[Condition],
    oracle: &mut BiomeOracle,
    seed: i64,
    target: Target,
) -> bool {
    let mut sampled = false;
    rows.iter().all(|row| match row {
        Condition::Patch { .. } | Condition::Island { .. } => oracle
            .area_window(target, &mut sampled)
            .is_some_and(|(cells, traversal)| {
                evaluate_area::<false>(row, cells, traversal) == areas::Outcome::Match
            }),
        Condition::Target { selection, y } => {
            oracle.matches_selection(target, circle(0, *y), selection)
        }
        Condition::Nearby { selection, grid } => oracle.matches_selection(target, *grid, selection),
        Condition::Diversity { minimum, grid } => oracle.matches_diversity(target, *grid, *minimum),
        Condition::Count(f) => oracle.matches_structure_count(seed, target, *f),
        Condition::Cluster(f) => oracle.matches_structure_cluster(seed, target, *f),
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
}
