use crate::{biome::*, Condition};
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

fn selection(mut names: Vec<String>, rule: String, version: JavaVersion) -> Option<Selection> {
    names.sort_unstable();
    names.dedup();
    let biomes = names
        .iter()
        .map(|n| CenterBiome::parse_for_java_version(n, version).ok())
        .collect::<Option<Vec<_>>>()?;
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
