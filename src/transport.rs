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
#[serde(deny_unknown_fields)]
struct SurroundRow {
    radius: u16,
    minimum_percent: u8,
    biomes: Vec<String>,
}

// An omitted surround disables coverage. Explicit null and non-objects (e.g. positional arrays) are rejected.
fn present_surround<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<SurroundRow>, D::Error> {
    let value = serde_json::Value::deserialize(d)?;
    if !value.is_object() {
        return Err(serde::de::Error::custom("surround must be a JSON object"));
    }
    serde_json::from_value(value)
        .map(Some)
        .map_err(serde::de::Error::custom)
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
        #[serde(default, deserialize_with = "present_surround")]
        surround: Option<SurroundRow>,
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
    #[serde(rename = "afk_farm")]
    AfkFarm {
        #[serde(default)]
        dimension: Dimension,
        #[serde(deserialize_with = "afk_requirements")]
        requirements: Vec<crate::afk_farm::AfkRequirement>,
        radius: u16,
        afk_radius: u16,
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

// Derived struct deserialization also accepts positional arrays. Require
// objects while preserving duplicate-key detection in each requirement.
fn afk_requirements<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Vec<crate::afk_farm::AfkRequirement>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Entry {
        Array(Vec<serde::de::IgnoredAny>),
        Object(crate::afk_farm::AfkRequirement),
    }
    Vec::<Entry>::deserialize(d)?
        .into_iter()
        .map(|entry| match entry {
            Entry::Object(req) => Ok(req),
            Entry::Array(items) => Err(serde::de::Error::custom(format!(
                "expected a requirement object, got an array of length {}",
                items.len()
            ))),
        })
        .collect()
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
                surround,
            } => {
                let kind = structure
                    .parse::<crate::structures::OverworldStructure>()
                    .ok()
                    .filter(|k| k.dimension() == dimension)?;
                let mut filter = StructureCountFilter::new(kind, minimum, radius)?.with_biomes(
                    biome_set(biomes, v, dimension)?
                        .into_iter()
                        .map(CenterBiome::id),
                );
                if let Some(surround) = surround {
                    let ids = biome_set(surround.biomes, v, Dimension::Nether)?
                        .into_iter()
                        .map(CenterBiome::id);
                    let parsed = FortressSurround::new(surround.radius, surround.minimum_percent, ids)?;
                    filter = filter.with_surround(parsed)?;
                }
                Condition::Count(filter)
            }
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
            Row::AfkFarm {
                dimension: Dimension::Overworld,
                requirements,
                radius,
                afk_radius,
            } => Condition::AfkFarm(crate::afk_farm::AfkFarmFilter::new(
                requirements,
                radius,
                afk_radius,
            )?),
            Row::AfkFarm { .. } => return None,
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
            let farm = matches!(row, Row::AfkFarm { .. });
            row.convert(version).ok_or_else(|| {
                if farm {
                    return format!("invalid afk_farm at row {} (requires overworld, unique structures totaling 2-4, radius 16-4096 and afk_radius 24-128)", i + 1);
                }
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

#[test]
fn fortress_surround_validation() {
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        // Design example with duplicate and unsorted biome names should normalize cleanly.
        let design_example = r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"radius":128,"minimum_percent":95,"biomes":["warped_forest","soul_sand_valley","warped_forest"]}}]"#;
        let parsed = parse_conditions_v1(design_example, version)
            .expect("design example should parse and retain surround");
        assert_eq!(parsed.len(), 1);
        match &parsed[0] {
            Condition::Count(f) => {
                assert_eq!(f.structure(), crate::structures::OverworldStructure::Fortress);
                assert_eq!(f.min_count(), 1);
                assert_eq!(f.radius(), 512);
                assert!(f.biomes.is_empty());
                let surround = f.surround.as_ref().expect("surround should be retained");
                assert_eq!(surround.radius, 128);
                assert_eq!(surround.minimum_percent, 95);
                assert_eq!(surround.biomes, vec![170, 172]);
            }
            other => panic!("expected Count, got {other:?}"),
        }

        // Omitting surround preserves legacy behavior.
        let legacy = r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512}]"#;
        let legacy_parsed = parse_conditions_v1(legacy, version).unwrap();
        match &legacy_parsed[0] {
            Condition::Count(f) => assert!(f.surround.is_none()),
            other => panic!("expected Count, got {other:?}"),
        }

        // Invalid cases must all be rejected.
        for bad in [
            // Explicit null and positional array (non-object)
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":null}]"#,
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":[128,95,["nether_wastes"]]}]"#,
            // Partial fields
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"radius":128,"minimum_percent":95}}]"#,
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"radius":128,"biomes":["soul_sand_valley"]}}]"#,
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"minimum_percent":95,"biomes":["soul_sand_valley"]}}]"#,
            // Unknown field inside surround
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"radius":128,"minimum_percent":95,"biomes":["soul_sand_valley"],"y":64}}]"#,
            // Non-integers
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"radius":12.5,"minimum_percent":95,"biomes":["soul_sand_valley"]}}]"#,
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"radius":128,"minimum_percent":95.5,"biomes":["soul_sand_valley"]}}]"#,
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"radius":"128","minimum_percent":95,"biomes":["soul_sand_valley"]}}]"#,
            // Bounds
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"radius":0,"minimum_percent":95,"biomes":["soul_sand_valley"]}}]"#,
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"radius":129,"minimum_percent":95,"biomes":["soul_sand_valley"]}}]"#,
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"radius":128,"minimum_percent":0,"biomes":["soul_sand_valley"]}}]"#,
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"radius":128,"minimum_percent":101,"biomes":["soul_sand_valley"]}}]"#,
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"radius":-1,"minimum_percent":95,"biomes":["soul_sand_valley"]}}]"#,
            // Empty or invalid biomes
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"radius":128,"minimum_percent":95,"biomes":[]}}]"#,
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"radius":128,"minimum_percent":95,"biomes":["plains"]}}]"#,
            r#"[{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":512,"surround":{"radius":128,"minimum_percent":95,"biomes":["not_a_biome"]}}]"#,
            // Wrong structure / dimension / kind
            r#"[{"kind":"count","dimension":"nether","structure":"bastion","minimum":1,"radius":512,"surround":{"radius":128,"minimum_percent":95,"biomes":["soul_sand_valley"]}}]"#,
            r#"[{"kind":"count","dimension":"nether","structure":"ruined_portal_n","minimum":1,"radius":512,"surround":{"radius":128,"minimum_percent":95,"biomes":["soul_sand_valley"]}}]"#,
            r#"[{"kind":"count","dimension":"overworld","structure":"village","minimum":1,"radius":512,"surround":{"radius":128,"minimum_percent":95,"biomes":["soul_sand_valley"]}}]"#,
            r#"[{"kind":"cluster","dimension":"nether","structure":"fortress","minimum":2,"radius":512,"cluster_radius":256,"surround":{"radius":128,"minimum_percent":95,"biomes":["soul_sand_valley"]}}]"#,
        ] {
            assert!(
                parse_conditions_v1(bad, version).is_err(),
                "Java {version} expected err for {bad}"
            );
        }
    }
}

#[test]
fn fortress_surround_budget_and_coordinate_margins() {
    assert_eq!(FortressSurround::disk_positions(5), 81);
    assert_eq!(FortressSurround::disk_positions(128), 51_433);
    assert_eq!(FortressSurround::max_candidates_per_axis(512), 4);
    assert_eq!(FortressSurround::max_candidates_per_axis(1536), 8);
    assert_eq!(FortressSurround::max_candidates_per_axis(1767), 9);
    assert_eq!(FortressSurround::max_candidates_per_axis(1768), 10);
    assert_eq!(FortressSurround::max_candidates_per_axis(4096), 20);
    // Exact ceiling: 9^2 * 51,433 = 4,166,073.
    assert_eq!(
        FortressSurround::row_work_cost(1767, 128),
        Some(FortressSurround::MAX_WORK_BUDGET)
    );

    let row_json = |outer: u16, inner: u16| {
        format!(
            r#"{{"kind":"count","dimension":"nether","structure":"fortress","minimum":1,"radius":{outer},"surround":{{"radius":{inner},"minimum_percent":95,"biomes":["soul_sand_valley","warped_forest"]}}}}"#
        )
    };

    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        // Exact equality (R=1767, r=128 -> 81 * 51,433 = 4,166,073) passes; R=1768 (100 * 51,433) fails.
        assert!(parse_conditions_v1(&format!("[{}]", row_json(1767, 128)), version).is_ok());
        let err = parse_conditions_v1(&format!("[{}]", row_json(1768, 128)), version).unwrap_err();
        assert!(err.contains("work budget exceeded"), "unexpected err: {err}");
        assert!(err.contains("reduce"), "missing guidance in err: {err}");

        // R=1536 with r=128 passes; R=4096 with r=128 fails; R=4096 with r=57 (400 * 10,209 = 4,083,600) passes.
        assert!(parse_conditions_v1(&format!("[{}]", row_json(1536, 128)), version).is_ok());
        assert!(parse_conditions_v1(&format!("[{}]", row_json(4096, 128)), version).is_err());
        assert!(parse_conditions_v1(&format!("[{}]", row_json(4096, 57)), version).is_ok());

        // Multiple rows: 5 rows of (512, 128) = 80 * 51,433 <= 81 * 51,433 passes; 6 rows = 96 * 51,433 fails.
        let five = format!("[{}]", vec![row_json(512, 128); 5].join(","));
        let six = format!("[{}]", vec![row_json(512, 128); 6].join(","));
        assert!(parse_conditions_v1(&five, version).is_ok());
        assert!(parse_conditions_v1(&six, version).is_err());

        // Coordinate extremes: surround rejects targets near both i32 extremes without overflow.
        let surround = FortressSurround::new(128, 95, [170]).unwrap();
        let with_surround = StructureCountFilter::new(
            crate::structures::OverworldStructure::Fortress,
            1,
            16,
        )
        .unwrap()
        .with_surround(surround)
        .unwrap();
        for extreme in [
            f64::from(i32::MAX),
            f64::from(i32::MAX - 190),
            f64::from(i32::MIN),
            f64::from(i32::MIN + 190),
        ] {
            assert!(
                !with_surround.supports_target((extreme, 0.0)),
                "expected extreme X={extreme} to be rejected"
            );
            assert!(
                !with_surround.supports_target((0.0, extreme)),
                "expected extreme Z={extreme} to be rejected"
            );
        }
        // Safe interior coordinates near both extremes pass.
        assert!(with_surround.supports_target((f64::from(i32::MAX - 1024), 0.0)));
        assert!(with_surround.supports_target((f64::from(i32::MIN + 1024), 0.0)));
    }
}

#[test]
fn afk_farm_transport() {
    let row = r#"[{"kind":"afk_farm","requirements":[{"structure":"swamp_hut","count":1},{"structure":"monument","count":1}],"radius":1024,"afk_radius":128}]"#;
    let parse = |s: &str| parse_conditions_v1(s, JavaVersion::default());
    let canonical = parse(row).unwrap();
    let Condition::AfkFarm(filter) = &canonical[0] else { panic!() };
    assert_eq!(format!("[{}]", serde_json::to_string(filter).unwrap()), row);
    assert!(parse(&row.replace(r#"{"structure":"monument","count":1}"#, r#"["monument",1]"#)).is_err());
    assert_eq!(
        canonical,
        parse(
            &row.replace("swamp_hut", "temp")
                .replace("monument", "swamp_hut")
                .replace("temp", "monument")
        )
        .unwrap()
    );
    for (a, b) in [
        ("monument", "swamp_hut"),
        ("monument", "fortress"),
        ("1024", "15"),
        ("128", "129"),
        ("1024", "4097"),
        ("128", "23"),
        ("count", "unknown"),
        (r#"count":1"#, r#"count":4"#),
        (r#"count":1"#, r#"count":0"#),
        (r#""kind""#, r#""dimension":"nether","kind""#),
    ] {
        assert!(parse(&row.replace(a, b)).is_err(), "{b}");
    }
}
