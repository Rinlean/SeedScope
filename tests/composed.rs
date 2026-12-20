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

#[cfg(feature = "native")]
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

#[cfg(feature = "native")]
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
        let patch = parse_conditions_v1(r#"[{"kind":"patch","scope":"nearby","radius":127,"biomes":["forest","plains","swamp"],"minimum":1}]"#,v).unwrap();
        let doubles = |threads| {
            find_confirmed_double_with_conditions(
                0,
                10000,
                HutSearchRecipe::default(),
                v,
                &patch,
                Some(threads),
            )
            .1
            .into_iter()
            .map(|h| (h.seed, h.hut_coords()))
            .collect::<Vec<_>>()
        };
        let filtered = doubles(1);
        assert_eq!(filtered.len(), 10);
        assert_eq!(filtered, doubles(4));
        let retained = hits
            .iter()
            .map(|h| (h.seed, h.hut_coords()))
            .filter(|hit| filtered.contains(hit))
            .collect::<Vec<_>>();
        assert_eq!(filtered, retained);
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
        for (biome, expected) in [("forest", 1), ("plains", 0)] {
            let json = format!(
                r#"[{{"kind":"patch","scope":"target","biomes":["{biome}"],"minimum":1}}]"#
            );
            let area = parse_conditions_v1(&json, v).unwrap();
            let result = spawn::find_confirmed_quad_near_spawn_with_conditions(
                54382,
                1,
                recipe,
                v,
                &area,
                Some(1),
            )
            .1;
            assert_eq!(result.len(), expected);
            if let Some(found) = result.first() {
                assert_eq!(found.hit.hut_coords(), hits[0].hit.hut_coords());
            }
        }
        assert_eq!((hits[0].hit.afk_x, hits[0].hit.afk_z), (-68., 380.));
    }
}

#[cfg(feature = "native")]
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

#[cfg(feature = "native")]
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
    let area = r#"[{"kind":"target","biomes":["swamp"]},{"kind":"patch","scope":"target","biomes":["swamp"],"minimum":1}]"#;
    assert!(
        String::from_utf8_lossy(&run(area).stdout).contains("seed 257  Target: X: 4000, Z: 3920")
    );
    for bad in [
        run(&json.replace("plains", "unknown")),
        run(&area.replace("minimum\":1", "minimum\":0")),
    ] {
        assert!(!bad.status.success());
        assert!(String::from_utf8_lossy(&bad.stderr).contains("row 2"));
    }
}

#[cfg(feature = "native")]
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

#[cfg(feature = "native")]
#[test]
fn area_rows_use_resolved_targets_and_require_every_row() {
    for v in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let run = |seed, target, json: &str| {
            let rows = parse_conditions_v1(json, v).unwrap();
            find_general_with_conditions(
                seed,
                1,
                GeneralRecipe {
                    target,
                    target_biome: None,
                },
                v,
                &rows,
                Some(1),
            )
        };
        let spawn = r#"[{"kind":"patch","scope":"target","biomes":["forest"],"minimum":128},{"kind":"patch","scope":"nearby","radius":127,"biomes":["plains"],"minimum":11}]"#;
        assert_eq!(run(0, None, spawn)[0].target, (-24., 8.));
        assert!(run(0, None, &spawn.replace("128", "129")).is_empty());
        let target = Some((-1.5, -0.5));
        let mixed = r#"[{"kind":"target","biomes":["snowy_beach"]},{"kind":"island","minimum":29,"maximum":30},{"kind":"patch","scope":"nearby","radius":127,"biomes":["snowy_plains"],"minimum":5},{"kind":"island","minimum":1,"maximum":255}]"#;
        assert_eq!(run(945, target, mixed)[0].seed, 945);
        assert!(run(945, target, &mixed.replace("255", "29")).is_empty());
        assert!(run(1, target, mixed).is_empty());
    }
}

#[cfg(feature = "native")]
#[test]
fn invalid_area_rows_report_their_position() {
    for row in [
        r#"{"kind":"patch","scope":"target","radius":null,"biomes":["forest"],"minimum":1}"#,
        r#"{"kind":"patch","scope":"target","radius":1,"biomes":["forest"],"minimum":1}"#,
        r#"{"kind":"patch","scope":"nearby","biomes":["forest"],"minimum":1}"#,
        r#"{"kind":"patch","scope":"nearby","radius":128,"biomes":["forest"],"minimum":1}"#,
        r#"{"kind":"patch","scope":"other","biomes":["forest"],"minimum":1}"#,
        r#"{"kind":"patch","scope":"target","biomes":["pale_garden"],"minimum":1}"#,
        r#"{"kind":"island","minimum":1.5,"maximum":2}"#,
        r#"{"kind":"island","minimum":3,"maximum":2}"#,
        r#"{"kind":"island","minimum":1,"maximum":2,"radius":5}"#,
    ] {
        let json = format!(r#"[{{"kind":"target","biomes":["forest"]}},{row}]"#);
        assert!(
            parse_conditions_v1(&json, JavaVersion::V1_21_1)
                .unwrap_err()
                .contains("row 2"),
            "{row}"
        );
    }
}

#[cfg(feature = "native")]
#[test]
fn general_patches_keep_signed_seed_order_across_workers() {
    let v = JavaVersion::default();
    let rows = parse_conditions_v1(r#"[{"kind":"patch","scope":"nearby","radius":127,"biomes":["forest","plains","ocean","deep_ocean"],"minimum":1}]"#,v).unwrap();
    let run = |threads| {
        find_general_with_conditions(
            -5,
            11,
            GeneralRecipe {
                target: Some((0., 0.)),
                target_biome: None,
            },
            v,
            &rows,
            Some(threads),
        )
    };
    let hits = run(1);
    assert!(hits.iter().any(|h| h.seed < 0) && hits.iter().any(|h| h.seed > 0));
    assert!(hits.windows(2).all(|pair| pair[0].seed < pair[1].seed));
    assert_eq!(hits, run(4));
}
