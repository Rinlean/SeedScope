use crate::{biome::*, SearchFilters};
type Target = (f64, f64);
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
    let valid_selection = |s: &Selection| {
        !s.biomes.is_empty()
            && s.biomes
                .iter()
                .all(|b| CenterBiome::from_id(b.id(), version).is_some())
    };
    for (i, row) in rows.iter().enumerate() {
        let valid = match row {
            Condition::Target { selection, y } => {
                valid_selection(selection)
                    && (-64..=319).contains(y)
                    && target.is_none_or(|t| circle(0, *y).supports_target(t))
            }
            Condition::Nearby { selection, grid } => {
                valid_selection(selection)
                    && grid.valid()
                    && target.is_none_or(|t| grid.supports_target(t))
            }
            Condition::Diversity { minimum, grid } => {
                (2..=32).contains(minimum)
                    && grid.valid()
                    && target.is_none_or(|t| grid.supports_target(t))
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
pub(crate) fn matches(
    rows: &[Condition],
    oracle: &mut BiomeOracle,
    seed: i64,
    target: Target,
) -> bool {
    rows.iter().all(|row| match row {
        Condition::Target { selection, y } => {
            oracle.matches_selection(target, circle(0, *y), selection)
        }
        Condition::Nearby { selection, grid } => oracle.matches_selection(target, *grid, selection),
        Condition::Diversity { minimum, grid } => oracle.matches_diversity(target, *grid, *minimum),
        Condition::Count(f) => oracle.matches_structure_count(seed, target, *f),
        Condition::Cluster(f) => oracle.matches_structure_cluster(seed, target, *f),
    })
}
