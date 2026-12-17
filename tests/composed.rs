use mc_seed_finder::{biome::*, *};

#[test]
fn independent_legacy_counts() {
    let filters = SearchFilters {
        village_count: Some(VillageCountFilter::new(2, 4096).unwrap()),
        structure_count: Some(
            VillageCountFilter::new(1, 512)
                .unwrap()
                .as_structure_filter(),
        ),
        ..Default::default()
    };
    let rows = filters.conditions(None);
    assert_eq!(rows.len(), 2);
    assert_ne!(rows[0], rows[1]);
    assert!(validate_conditions(&[], None, true, JavaVersion::default()).is_err());
    assert!(validate_conditions(
        &rows,
        Some((i32::MAX as f64, 0.)),
        true,
        JavaVersion::default()
    )
    .is_err());
}

#[test]
fn repeated_rows_intersect_in_either_order() {
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        for target in [Some((-0.5, 0.25)), None] {
            let run = |rows: &[Condition]| {
                find_general_with_conditions(
                    0,
                    12,
                    GeneralRecipe {
                        target,
                        target_biome: None,
                    },
                    version,
                    rows,
                    Some(2),
                )
            };
            for json in [
                r#"[{"kind":"count","structure":"village","radius":1024,"minimum":2},{"kind":"count","structure":"village","radius":512,"minimum":1}]"#,
                r#"[{"kind":"cluster","structure":"village","radius":2048,"minimum":2,"cluster_radius":500},{"kind":"cluster","structure":"village","radius":1024,"minimum":2,"cluster_radius":360}]"#,
                r#"[{"kind":"nearby","biomes":["ocean"],"rule":"none","radius":32},{"kind":"nearby","biomes":["plains","forest"],"radius":128,"shape":"square","step":16}]"#,
            ] {
                let mut rows = parse_conditions_v1(json, version).unwrap();
                let right = run(&rows[1..]);
                let mut expected = run(&rows[..1]);
                expected.retain(|hit| right.contains(hit));
                assert_eq!(run(&rows), expected);
                rows.reverse();
                assert_eq!(run(&rows), expected);
            }
        }
    }
}

#[test]
fn hut_rows_keep_geometry_and_spawn_targets() {
    for v in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let rows = parse_conditions_v1(
            r#"[{"kind":"nearby","biomes":["pale_garden"],"radius":4}]"#,
            v,
        );
        assert_eq!(rows.is_ok(), v == JavaVersion::V1_21_4);
        let rows=parse_conditions_v1(r#"[{"kind":"nearby","biomes":["mushroom_fields"],"rule":"none","radius":4},{"kind":"nearby","biomes":["mushroom_fields"],"rule":"none","radius":16,"step":4}]"#,v).unwrap();
        let hits = find_confirmed_double_with_conditions(
            0,
            10000,
            HutSearchRecipe::default(),
            v,
            &rows,
            Some(2),
        )
        .1;
        assert_eq!(hits.len(), 12);
        let recipe = spawn::EstimatedSpawnRecipe {
            target_radius: 512.,
            hut_radius: 256.,
            center_biome: None,
            target_biome: None,
        };
        let hits = spawn::find_confirmed_quad_near_spawn_with_conditions(
            54382,
            1,
            recipe,
            v,
            &rows,
            Some(2),
        )
        .1;
        assert_eq!(hits[0].target, (120, 8));
        assert_eq!((hits[0].hit.afk_x, hits[0].hit.afk_z), (-68., 380.));
    }
}

#[test]
fn strict_json_and_encoded_budget() {
    let v = JavaVersion::default();
    for json in [
        r#"[{"kind":"target","biomes":["plains"],"y":1,"y":64}]"#,
        r#"[{"kind":"count","kind":"target","biomes":["plains"]}]"#,
        r#"[{"kind":"target","biomes":["plains"],"radius":1}]"#,
        r#"[{"kind":"nearby","biomes":["plains"],"radius":2048}]"#,
    ] {
        assert!(parse_conditions_v1(json, v).is_err(), "{json}");
    }
    // The compact row takes 79 bytes after encoding. Spaces cost three each.
    let json = format!(
        r#"[{{"kind":"diversity","minimum":2,"radius":1}}]{}"#,
        " ".repeat(1339)
    );
    assert!(parse_conditions_v1(&json, v).is_ok());
    assert!(parse_conditions_v1(&json.replace(":1}", ":12}"), v).is_err());
}

#[test]
fn cli_runs_composed_rows_and_reports_the_bad_row() {
    let run = |json: &str| {
        std::process::Command::new(env!("CARGO_BIN_EXE_mc-seed-finder"))
            .args([
                "search",
                "1",
                "--mode",
                "general",
                "--start-seed",
                "257",
                "--target-x",
                "500",
                "--target-z",
                "490",
                "--target-dimension",
                "nether",
                "--conditions-v1",
                json,
            ])
            .output()
            .unwrap()
    };
    let json = r#"[{"kind":"target","biomes":["swamp"]},{"kind":"nearby","biomes":["plains"],"radius":85}]"#;
    let ok = run(json);
    assert!(
        ok.status.success(),
        "{}",
        String::from_utf8_lossy(&ok.stderr)
    );
    assert!(String::from_utf8_lossy(&ok.stdout).contains("seed 257  Target: X: 4000, Z: 3920"));
    let bad = run(&json.replace("plains", "unknown"));
    assert!(!bad.status.success());
    assert!(String::from_utf8_lossy(&bad.stderr).contains("row 2"));
}

#[test]
fn row_apis_reject_legacy_target_biomes_before_scanning() {
    let version = JavaVersion::default();
    let rows = parse_conditions_v1(r#"[{"kind":"target","biomes":["swamp"]}]"#, version).unwrap();
    let target_biome = Some("plains".parse().unwrap());
    let general = GeneralRecipe {
        target: Some((4000., 3920.)),
        target_biome,
    };
    assert!(find_general_with_conditions(257, 1, general, version, &rows, None).is_empty());
    let spawn = spawn::EstimatedSpawnRecipe {
        target_radius: 512.,
        hut_radius: 256.,
        center_biome: None,
        target_biome,
    };
    assert_eq!(
        spawn::find_confirmed_quad_near_spawn_with_conditions(
            54382, 1, spawn, version, &rows, None
        )
        .0
        .seeds_scanned,
        0
    );
}
