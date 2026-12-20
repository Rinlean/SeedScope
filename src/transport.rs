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
        #[serde(default)]
        dimension: Dimension,
        biomes: Vec<String>,
        #[serde(default = "any")]
        rule: String,
        #[serde(default = "surface")]
        y: i32,
    },
    Nearby {
        #[serde(default)]
        dimension: Dimension,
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
        #[serde(default)]
        dimension: Dimension,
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
        #[serde(default)]
        dimension: Dimension,
        biomes: Vec<String>,
        scope: String,
        minimum: u16,
        #[serde(default, deserialize_with = "patch_radius")]
        radius: Option<u16>,
    },
    Height {
        #[serde(default)]
        dimension: Dimension,
        min_y: i16,
        max_y: i16,
    },
    Elevation {
        #[serde(default)]
        dimension: Dimension,
        radius: u16,
        min_y: i16,
        max_y: i16,
    },
    Flatness {
        #[serde(default)]
        dimension: Dimension,
        radius: u16,
        max_spread: u16,
    },
    Island {
        #[serde(default)]
        dimension: Dimension,
        minimum: u16,
        maximum: u16,
    },
    Count {
        #[serde(default)]
        dimension: Dimension,
        #[serde(default)]
        biomes: Vec<String>,
        structure: String,
        minimum: u16,
        radius: u16,
    },
    Cluster {
        #[serde(default)]
        dimension: Dimension,
        #[serde(default)]
        biomes: Vec<String>,
        structure: String,
        minimum: u16,
        radius: u16,
        cluster_radius: u16,
    },
    #[serde(rename = "slime_cluster")]
    SlimeCluster {
        #[serde(default)]
        dimension: Dimension,
        minimum: u16,
        radius: u16,
        cluster_radius: u16,
    },
}

// An omitted radius selects no disk. Explicit null is not an integer.
fn patch_radius<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<u16>, D::Error> {
    u16::deserialize(d).map(Some)
}

fn biome_set(
    mut names: Vec<String>,
    version: JavaVersion,
    dimension: Dimension,
) -> Option<Vec<CenterBiome>> {
    names.sort_unstable();
    names.dedup();
    names
        .iter()
        .map(|n| CenterBiome::parse_in(n, version, dimension).ok())
        .collect()
}

fn selection(
    names: Vec<String>,
    rule: String,
    version: JavaVersion,
    dimension: Dimension,
) -> Option<Selection> {
    let biomes = biome_set(names, version, dimension)?;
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
            Row::Target {
                dimension,
                biomes,
                rule,
                y,
            } => Condition::Target {
                dimension,
                selection: selection(biomes, rule, v, dimension)?,
                y,
            },
            Row::Nearby {
                dimension,
                biomes,
                rule,
                y,
                radius,
                shape,
                step,
            } => Condition::Nearby {
                dimension,
                selection: selection(biomes, rule, v, dimension)?,
                grid: grid(y, radius, shape, step)?,
            },
            Row::Diversity {
                dimension,
                minimum,
                y,
                radius,
                shape,
                step,
            } => Condition::Diversity {
                dimension,
                minimum,
                grid: grid(y, radius, shape, step)?,
            },
            Row::Patch {
                dimension: Dimension::Overworld,
                biomes,
                scope,
                minimum,
                radius,
            } => Condition::Patch {
                biomes: biome_set(biomes, v, Dimension::Overworld)?,
                scope: match (scope.as_str(), radius) {
                    ("target", None) => PatchScope::Target,
                    ("nearby", Some(r)) => PatchScope::Nearby(r),
                    _ => return None,
                },
                minimum,
            },
            Row::Height {
                dimension: Dimension::Overworld,
                min_y,
                max_y,
            } => Condition::Height { min_y, max_y },
            Row::Elevation {
                dimension: Dimension::Overworld,
                radius,
                min_y,
                max_y,
            } => Condition::Elevation {
                radius,
                min_y,
                max_y,
            },
            Row::Flatness {
                dimension: Dimension::Overworld,
                radius,
                max_spread,
            } => Condition::Flatness { radius, max_spread },
            Row::Island {
                dimension: Dimension::Overworld,
                minimum,
                maximum,
            } => Condition::Island { minimum, maximum },
            Row::Count {
                dimension,
                biomes,
                structure,
                minimum,
                radius,
            } => Condition::Count(
                StructureCountFilter::new(
                    structure
                        .parse::<crate::structures::OverworldStructure>()
                        .ok()
                        .filter(|k| k.dimension() == dimension)?,
                    minimum,
                    radius,
                )?
                .with_biomes(
                    biome_set(biomes, v, dimension)?
                        .into_iter()
                        .map(CenterBiome::id),
                ),
            ),
            Row::Cluster {
                dimension,
                biomes,
                structure,
                minimum,
                radius,
                cluster_radius,
            } => Condition::Cluster(
                StructureClusterFilter::new(
                    structure
                        .parse::<crate::structures::OverworldStructure>()
                        .ok()
                        .filter(|k| k.dimension() == dimension)?,
                    minimum,
                    cluster_radius,
                    radius,
                )?
                .with_biomes(
                    biome_set(biomes, v, dimension)?
                        .into_iter()
                        .map(CenterBiome::id),
                ),
            ),
            Row::SlimeCluster {
                dimension: Dimension::Overworld,
                minimum,
                radius,
                cluster_radius,
            } => Condition::SlimeCluster(crate::slime::SlimeClusterFilter::new(
                minimum,
                radius,
                cluster_radius,
            )?),
            Row::Patch { .. }
            | Row::Island { .. }
            | Row::Height { .. }
            | Row::Elevation { .. }
            | Row::Flatness { .. }
            | Row::SlimeCluster { .. } => return None,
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
            let row = serde_json::from_str::<Row>(r.get()).map_err(|_| {
                format!(
                    "invalid condition at row {} (check dimension, structure and Java {version} biomes, patch/island and terrain measurements require overworld)",
                    i + 1
                )
            })?;
            if matches!(
                row,
                Row::SlimeCluster {
                    dimension: Dimension::Nether,
                    ..
                }
            ) {
                return Err(format!(
                    "invalid condition at row {}: slime chunks require overworld",
                    i + 1
                ));
            }
            row.convert(version).ok_or_else(|| {
                format!(
                    "invalid condition at row {} (check dimension, structure and Java {version} biomes, patch/island and terrain measurements require overworld)",
                    i + 1
                )
            })
        })
        .collect::<Result<Vec<_>, _>>()?;
    crate::validate_conditions(&rows, None, false, version)?;
    Ok(rows)
}

#[test]
fn terrain_requires_overworld() {
    for row in [
        r#""kind":"height","min_y":-64,"max_y":320"#,
        r#""kind":"elevation","radius":128,"min_y":-64,"max_y":320"#,
        r#""kind":"flatness","radius":4,"max_spread":0"#,
    ] {
        for dimension in ["overworld", "nether"] {
            let json = format!(r#"[{{{row},"dimension":"{dimension}"}}]"#);
            let result = parse_conditions_v1(&json, JavaVersion::default());
            if dimension == "nether" {
                assert!(result
                    .unwrap_err()
                    .contains("terrain measurements require overworld"));
            } else {
                result.unwrap();
            }
        }
    }
}

#[test]
fn slime_cluster_parses_overworld_and_rejects_nether_and_out_of_range() {
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let default_dim = parse_conditions_v1(
            r#"[{"kind":"slime_cluster","minimum":4,"radius":128,"cluster_radius":64}]"#,
            version,
        )
        .unwrap();
        assert_eq!(default_dim.len(), 1);
        assert_eq!(default_dim[0].dimension(), Dimension::Overworld);

        let explicit_ow = parse_conditions_v1(
            r#"[{"kind":"slime_cluster","dimension":"overworld","minimum":1,"radius":16,"cluster_radius":16}]"#,
            version,
        )
        .unwrap();
        assert_eq!(explicit_ow.len(), 1);

        let nether_err = parse_conditions_v1(
            r#"[{"kind":"slime_cluster","dimension":"nether","minimum":4,"radius":128,"cluster_radius":64}]"#,
            version,
        )
        .unwrap_err();
        assert!(
            nether_err.contains("slime chunks require overworld"),
            "unexpected error: {nether_err}"
        );

        for bad in [
            r#"[{"kind":"slime_cluster","minimum":0,"radius":128,"cluster_radius":64}]"#,
            r#"[{"kind":"slime_cluster","minimum":65,"radius":128,"cluster_radius":64}]"#,
            r#"[{"kind":"slime_cluster","minimum":4,"radius":15,"cluster_radius":64}]"#,
            r#"[{"kind":"slime_cluster","minimum":4,"radius":513,"cluster_radius":64}]"#,
            r#"[{"kind":"slime_cluster","minimum":4,"radius":128,"cluster_radius":15}]"#,
            r#"[{"kind":"slime_cluster","minimum":4,"radius":128,"cluster_radius":129}]"#,
        ] {
            assert!(parse_conditions_v1(bad, version).is_err(), "expected err for {bad}");
        }
    }
}
