use crate::{biome::*, Condition, PatchScope};
use serde::Deserialize;

fn circle() -> String {
    "circle".into()
}
fn any() -> String {
    "any".into()
}
fn surface() -> i32 {
    64
}
fn exact() -> u16 {
    1
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
enum Row {
    Target {
        biomes: Vec<String>,
        #[serde(default = "any")]
        rule: String,
        #[serde(default = "surface")]
        y: i32,
    },
    Nearby {
        biomes: Vec<String>,
        #[serde(default = "any")]
        rule: String,
        #[serde(default = "surface")]
        y: i32,
        radius: u16,
        #[serde(default = "circle")]
        shape: String,
        #[serde(default = "exact")]
        step: u16,
    },
    Diversity {
        minimum: u16,
        #[serde(default = "surface")]
        y: i32,
        radius: u16,
        #[serde(default = "circle")]
        shape: String,
        #[serde(default = "exact")]
        step: u16,
    },
    Patch {
        biomes: Vec<String>,
        scope: String,
        minimum: u16,
        #[serde(default, deserialize_with = "patch_radius")]
        radius: Option<u16>,
    },
    Island {
        minimum: u16,
        maximum: u16,
    },
    Count {
        structure: String,
        minimum: u16,
        radius: u16,
    },
    Cluster {
        structure: String,
        minimum: u16,
        radius: u16,
        cluster_radius: u16,
    },
}

// An omitted radius selects no disk. Explicit null is not an integer.
fn patch_radius<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<u16>, D::Error> {
    u16::deserialize(d).map(Some)
}

fn biome_set(mut names: Vec<String>, version: JavaVersion) -> Option<Vec<CenterBiome>> {
    names.sort_unstable();
    names.dedup();
    names
        .iter()
        .map(|n| CenterBiome::parse_for_java_version(n, version).ok())
        .collect()
}

fn selection(names: Vec<String>, rule: String, version: JavaVersion) -> Option<Selection> {
    let biomes = biome_set(names, version)?;
    let rule = match rule.as_str() {
        "any" => Rule::Any,
        "all" => Rule::All,
        "only" => Rule::Only,
        "none" => Rule::None,
        _ => return None,
    };
    Some(Selection { biomes, rule })
}
fn grid(y: i32, radius: u16, shape: String, step: u16) -> Option<BiomeGrid> {
    let shape = match shape.as_str() {
        "circle" => Shape::Circle,
        "square" => Shape::Square,
        _ => return None,
    };
    Some(BiomeGrid {
        radius,
        y,
        shape,
        step,
    })
}

impl Row {
    fn convert(self, v: JavaVersion) -> Option<Condition> {
        Some(match self {
            Row::Target { biomes, rule, y } => Condition::Target {
                selection: selection(biomes, rule, v)?,
                y,
            },
            Row::Nearby {
                biomes,
                rule,
                y,
                radius,
                shape,
                step,
            } => Condition::Nearby {
                selection: selection(biomes, rule, v)?,
                grid: grid(y, radius, shape, step)?,
            },
            Row::Diversity {
                minimum,
                y,
                radius,
                shape,
                step,
            } => Condition::Diversity {
                minimum,
                grid: grid(y, radius, shape, step)?,
            },
            Row::Patch {
                biomes,
                scope,
                minimum,
                radius,
            } => Condition::Patch {
                biomes: biome_set(biomes, v)?,
                scope: match (scope.as_str(), radius) {
                    ("target", None) => PatchScope::Target,
                    ("nearby", Some(r)) => PatchScope::Nearby(r),
                    _ => return None,
                },
                minimum,
            },
            Row::Island { minimum, maximum } => Condition::Island { minimum, maximum },
            Row::Count {
                structure,
                minimum,
                radius,
            } => Condition::Count(StructureCountFilter::new(
                structure.parse().ok()?,
                minimum,
                radius,
            )?),
            Row::Cluster {
                structure,
                minimum,
                radius,
                cluster_radius,
            } => Condition::Cluster(StructureClusterFilter::new(
                structure.parse().ok()?,
                minimum,
                cluster_radius,
                radius,
            )?),
        })
    }
}

pub fn parse_conditions_v1(json: &str, version: JavaVersion) -> Result<Vec<Condition>, String> {
    let size: usize = json
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                1
            } else {
                3
            }
        })
        .sum();
    if size > 4096 {
        return Err("conditions_v1 exceeds 4096 encoded bytes".into());
    }
    let raw: Vec<&serde_json::value::RawValue> =
        serde_json::from_str(json).map_err(|_| "expected a conditions_v1 JSON array")?;
    let rows = raw
        .iter()
        .enumerate()
        .map(|(i, r)| {
            serde_json::from_str::<Row>(r.get())
                .ok()
                .and_then(|row| row.convert(version))
                .ok_or_else(|| format!("invalid condition at row {}", i + 1))
        })
        .collect::<Result<Vec<_>, _>>()?;
    crate::validate_conditions(&rows, None, false, version)?;
    Ok(rows)
}
