use mc_seed_finder::{
    biome::{CenterBiome, JavaVersion, NearbyBiomeFilter},
    conditions::CoordinateDimension,
    find_confirmed_double_with_biome_filters, find_confirmed_quad_with_biome_filters,
    jobs::JobMode,
    spawn::{
        find_confirmed_double_near_spawn_with_biome, find_confirmed_quad_near_spawn_with_biome,
        EstimatedSpawnRecipe,
    },
    structures::OverworldStructure,
    wasm_abi::{
        decode_biome_response, decode_response, decode_structure_response, encode_biome_request,
        encode_request, encode_structure_request, handle_biomes, handle_scan, handle_structures,
        handle_validate, AbiErrorCode, AbiResponse, AbiTargetKind, BiomeGridRequest,
        BiomeGridResponse, ScanRequest, StructureGridRequest, StructureGridResponse, ABI_VERSION,
    },
    HutSearchRecipe,
};

fn base_request(start_seed: i64, count: i64) -> ScanRequest {
    ScanRequest {
        mode: JobMode::Double,
        version: JavaVersion::V1_21_4,
        target_kind: AbiTargetKind::Origin,
        start_seed,
        count,
        target_x: 0.0,
        target_z: 0.0,
        target_radius: 512.0,
        hut_radius: 128.0,
        target_biome: String::new(),
        center_biome: String::new(),
        nearby_biome: String::new(),
        nearby_biome_radius: None,
        min_villages: None,
        village_radius: None,
        min_biomes: None,
        biome_diversity_radius: None,
        structure_type: None,
        min_structures: None,
        structure_radius: None,
        cluster_structure: None,
        cluster_count: None,
        cluster_radius: None,
        cluster_search_radius: None,
    }
}

#[test]
fn roundtrips_exact_i64_seeds_and_double_matches_for_2120_negative_and_2_pow_53() {
    let cases = [
        (0_i64, 10_000_i64),
        (-9_007_199_254_754_573_i64, 1_i64),
        (-50_000_i64, 5_000_i64),
        (9_007_199_254_740_992_i64, 5_000_i64),
        (i64::MIN, 1_i64),
        (i64::MAX - 2, 3_i64),
    ];

    for (start_seed, count) in cases {
        let req = base_request(start_seed, count);
        let wire = encode_request(&req);
        let raw_response = handle_scan(&wire);
        let decoded = decode_response(&raw_response).expect("valid response envelope");
        let AbiResponse::Ok {
            scanned,
            has_explicit_target,
            matches,
        } = decoded
        else {
            panic!("expected Ok response for start_seed={start_seed}, count={count}");
        };
        assert_eq!(scanned, count);
        assert!(!has_explicit_target);

        let (_, expected) = find_confirmed_double_with_biome_filters(
            start_seed,
            count,
            HutSearchRecipe::default(),
            JavaVersion::V1_21_4,
            None,
            None,
            Some(1),
        );
        assert_eq!(
            matches.len(),
            expected.len(),
            "match count mismatch for start_seed={start_seed}, count={count}"
        );
        for (actual, expect) in matches.iter().zip(&expected) {
            assert_eq!(actual.seed, expect.seed);
            assert_eq!(actual.target, (0.0, 0.0));
            assert_eq!(actual.afk, Some((expect.afk_x, expect.afk_z)));
            assert_eq!(actual.huts.as_slice(), &expect.hut_coords());
        }
        if start_seed == 0 {
            assert_eq!(matches.len(), 12);
            assert_eq!(matches[0].seed, 2120);
            assert_eq!(matches[0].afk, Some((-96.0, -360.0)));
            assert_eq!(matches[0].huts, vec![(-200.0, -392.0), (8.0, -328.0)]);
        }
        if start_seed == -9_007_199_254_754_573 {
            assert_eq!(matches.len(), 1);
            assert_eq!(matches[0].seed, -9_007_199_254_754_573);
            assert_eq!(matches[0].huts, vec![(-136.0, -456.0), (88.0, -424.0)]);
        }
    }
}

#[test]
fn matches_native_for_nether_projection_quad_and_all_biome_filters() {
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        // Double + Nether projection + target/center/nearby biomes at boundary 84 vs 85
        for (radius, expected_len) in [(84_u32, 0_usize), (85_u32, 1_usize)] {
            let req = ScanRequest {
                mode: JobMode::Double,
                version,
                target_kind: AbiTargetKind::CustomNether,
                start_seed: 257,
                count: 1,
                target_x: 500.0,
                target_z: 490.0,
                target_radius: 16.0,
                hut_radius: 128.0,
                target_biome: "swamp".into(),
                center_biome: "swamp".into(),
                nearby_biome: "plains".into(),
                nearby_biome_radius: Some(radius),
                min_villages: None,
                village_radius: None,
                min_biomes: None,
                biome_diversity_radius: None,
                structure_type: None,
                min_structures: None,
                structure_radius: None,
                cluster_structure: None,
                cluster_count: None,
                cluster_radius: None,
                cluster_search_radius: None,
            };
            let decoded = decode_response(&handle_scan(&encode_request(&req))).unwrap();
            let AbiResponse::Ok {
                scanned,
                has_explicit_target,
                matches,
            } = decoded
            else {
                panic!("expected Ok");
            };
            assert_eq!(scanned, 1);
            assert!(has_explicit_target);
            assert_eq!(matches.len(), expected_len);
            if let Some(hit) = matches.first() {
                assert_eq!(hit.seed, 257);
                assert_eq!(hit.target, (4000.0, 3920.0));
                assert_eq!(hit.afk, Some((4000.0, 3920.0)));
                assert_eq!(hit.huts, vec![(3880.0, 3912.0), (4120.0, 3928.0)]);
            }
        }

        // Quad + fractional Nether projection + all biome filters
        let quad_req = ScanRequest {
            mode: JobMode::Quad,
            version,
            target_kind: AbiTargetKind::CustomNether,
            start_seed: 54382,
            count: 1,
            target_x: -23.0625,
            target_z: 45.53125,
            target_radius: 120.0,
            hut_radius: 256.0,
            target_biome: "plains".into(),
            center_biome: "swamp".into(),
            nearby_biome: "plains".into(),
            nearby_biome_radius: Some(1),
            min_villages: None,
            village_radius: None,
            min_biomes: None,
            biome_diversity_radius: None,
            structure_type: None,
            min_structures: None,
            structure_radius: None,
            cluster_structure: None,
            cluster_count: None,
            cluster_radius: None,
            cluster_search_radius: None,
        };
        let decoded = decode_response(&handle_scan(&encode_request(&quad_req))).unwrap();
        let AbiResponse::Ok {
            has_explicit_target,
            matches,
            ..
        } = decoded
        else {
            panic!("expected Ok for quad");
        };
        assert!(has_explicit_target);

        let swamp = CenterBiome::parse_for_java_version("swamp", version).unwrap();
        let plains = CenterBiome::parse_for_java_version("plains", version).unwrap();
        let projected = CoordinateDimension::Nether.project_to_overworld((-23.0625, 45.53125));
        let (_, expected) = find_confirmed_quad_with_biome_filters(
            54382,
            1,
            HutSearchRecipe {
                target: projected,
                target_radius: 120.0,
                hut_radius: 256.0,
                center_biome: Some(swamp),
            },
            version,
            Some(plains),
            NearbyBiomeFilter::new(plains, 1),
            Some(1),
        );
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].seed, expected[0].seed);
        assert_eq!(matches[0].target, (-184.5, 364.25));
        assert_eq!(matches[0].afk, Some((expected[0].afk_x, expected[0].afk_z)));
        assert_eq!(matches[0].huts.as_slice(), &expected[0].huts);
    }
}

#[test]
fn matches_native_for_estimated_spawn_double_and_quad() {
    let double_req = ScanRequest {
        mode: JobMode::Double,
        version: JavaVersion::V1_21_4,
        target_kind: AbiTargetKind::EstimatedSpawn,
        start_seed: -1400,
        count: 3550,
        target_x: 0.0,
        target_z: 0.0,
        target_radius: 512.0,
        hut_radius: 128.0,
        target_biome: "swamp".into(),
        center_biome: "swamp".into(),
        nearby_biome: String::new(),
        nearby_biome_radius: None,
        min_villages: None,
        village_radius: None,
        min_biomes: None,
        biome_diversity_radius: None,
        structure_type: None,
        min_structures: None,
        structure_radius: None,
        cluster_structure: None,
        cluster_count: None,
        cluster_radius: None,
        cluster_search_radius: None,
    };
    let decoded = decode_response(&handle_scan(&encode_request(&double_req))).unwrap();
    let AbiResponse::Ok {
        scanned,
        has_explicit_target,
        matches,
    } = decoded
    else {
        panic!("expected Ok");
    };
    assert_eq!(scanned, 3550);
    assert!(has_explicit_target);

    let swamp = Some(CenterBiome::parse_for_java_version("swamp", JavaVersion::V1_21_4).unwrap());
    let (_, expected) = find_confirmed_double_near_spawn_with_biome(
        -1400,
        3550,
        EstimatedSpawnRecipe {
            target_radius: 512.0,
            hut_radius: 128.0,
            center_biome: swamp,
            target_biome: swamp,
        },
        JavaVersion::V1_21_4,
        None,
        Some(1),
    );
    assert_eq!(matches.len(), expected.len());
    let seeds: Vec<_> = matches.iter().map(|m| m.seed).collect();
    assert_eq!(seeds, [-1356, 1304, 2120, 2142]);
    for (actual, expect) in matches.iter().zip(&expected) {
        assert_eq!(actual.seed, expect.hit.seed);
        assert_eq!(
            actual.target,
            (f64::from(expect.target.0), f64::from(expect.target.1))
        );
        assert_eq!(actual.afk, Some((expect.hit.afk_x, expect.hit.afk_z)));
        assert_eq!(actual.huts.as_slice(), &expect.hit.hut_coords());
    }

    let quad_req = ScanRequest {
        mode: JobMode::Quad,
        version: JavaVersion::V1_21_4,
        target_kind: AbiTargetKind::EstimatedSpawn,
        start_seed: 54382,
        count: 1,
        target_x: 0.0,
        target_z: 0.0,
        target_radius: 512.0,
        hut_radius: 256.0,
        target_biome: "forest".into(),
        center_biome: "swamp".into(),
        nearby_biome: "forest".into(),
        nearby_biome_radius: Some(1),
        min_villages: None,
        village_radius: None,
        min_biomes: None,
        biome_diversity_radius: None,
        structure_type: None,
        min_structures: None,
        structure_radius: None,
        cluster_structure: None,
        cluster_count: None,
        cluster_radius: None,
        cluster_search_radius: None,
    };
    let decoded = decode_response(&handle_scan(&encode_request(&quad_req))).unwrap();
    let AbiResponse::Ok { matches, .. } = decoded else {
        panic!("expected Ok");
    };
    let forest = CenterBiome::parse_for_java_version("forest", JavaVersion::V1_21_4).unwrap();
    let (_, expected_quad) = find_confirmed_quad_near_spawn_with_biome(
        54382,
        1,
        EstimatedSpawnRecipe {
            target_radius: 512.0,
            hut_radius: 256.0,
            center_biome: swamp,
            target_biome: Some(forest),
        },
        JavaVersion::V1_21_4,
        NearbyBiomeFilter::new(forest, 1),
        Some(1),
    );
    assert_eq!(matches.len(), 1);
    assert_eq!(matches[0].target, (120.0, 8.0));
    assert_eq!(matches[0].huts.as_slice(), &expected_quad[0].hit.huts);
}

#[test]
fn reports_structured_validation_errors_without_panicking() {
    let assert_err = |wire: &[u8], expected_code: AbiErrorCode| {
        for raw in [handle_validate(wire), handle_scan(wire)] {
            let decoded = decode_response(&raw).expect("error envelope decodes");
            match decoded {
                AbiResponse::Err { code, message } => {
                    assert_eq!(code, expected_code, "message={message}");
                    assert!(!message.is_empty());
                }
                AbiResponse::Ok { .. } => {
                    panic!("expected error {expected_code:?}, got Ok");
                }
            }
        }
    };

    // Truncated request
    assert_err(&[0_u8; 12], AbiErrorCode::MalformedRequest);

    // Unsupported ABI version
    let mut bad_version = encode_request(&base_request(0, 1));
    bad_version[0..4].copy_from_slice(&(ABI_VERSION + 1).to_le_bytes());
    assert_err(&bad_version, AbiErrorCode::UnsupportedAbiVersion);

    // Invalid mode, java version, target kind
    let mut bad_mode = encode_request(&base_request(0, 1));
    bad_mode[4] = 9;
    assert_err(&bad_mode, AbiErrorCode::InvalidMode);

    let mut bad_java = encode_request(&base_request(0, 1));
    bad_java[5] = 9;
    assert_err(&bad_java, AbiErrorCode::InvalidJavaVersion);

    let mut bad_target = encode_request(&base_request(0, 1));
    bad_target[6] = 9;
    assert_err(&bad_target, AbiErrorCode::InvalidTargetKind);

    // Trailing bytes
    let mut trailing = encode_request(&base_request(0, 1));
    trailing.push(0);
    assert_err(&trailing, AbiErrorCode::MalformedRequest);

    // Non-zero custom coordinates on Origin / EstimatedSpawn
    assert_err(
        &encode_request(&ScanRequest {
            target_x: 10.0,
            ..base_request(0, 1)
        }),
        AbiErrorCode::MalformedRequest,
    );
    assert_err(
        &encode_request(&ScanRequest {
            target_kind: AbiTargetKind::EstimatedSpawn,
            target_z: 1.0,
            ..base_request(0, 1)
        }),
        AbiErrorCode::MalformedRequest,
    );

    // Seed interval errors
    assert_err(
        &encode_request(&base_request(0, 0)),
        AbiErrorCode::InvalidSeedInterval,
    );
    assert_err(
        &encode_request(&base_request(0, -1)),
        AbiErrorCode::InvalidSeedInterval,
    );
    assert_err(
        &encode_request(&base_request(i64::MAX, 2)),
        AbiErrorCode::InvalidSeedInterval,
    );

    // Search area errors
    assert_err(
        &encode_request(&ScanRequest {
            target_radius: 0.0,
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidSearchArea,
    );
    assert_err(
        &encode_request(&ScanRequest {
            hut_radius: f64::NAN,
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidSearchArea,
    );
    assert_err(
        &encode_request(&ScanRequest {
            target_kind: AbiTargetKind::CustomNether,
            target_x: 268_435_456.0,
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidSearchArea,
    );
    assert_err(
        &encode_request(&ScanRequest {
            target_kind: AbiTargetKind::EstimatedSpawn,
            target_radius: 2_147_483_000.0,
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidSearchArea,
    );

    // Biome validation errors (including 1.21.1 vs 1.21.4 pale_garden)
    assert_err(
        &encode_request(&ScanRequest {
            version: JavaVersion::V1_21_1,
            target_biome: "pale_garden".into(),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidTargetBiome,
    );
    assert_err(
        &encode_request(&ScanRequest {
            version: JavaVersion::V1_21_1,
            center_biome: "pale_garden".into(),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidCenterBiome,
    );
    assert_err(
        &encode_request(&ScanRequest {
            version: JavaVersion::V1_21_1,
            nearby_biome: "pale_garden".into(),
            nearby_biome_radius: Some(16),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidNearbyBiome,
    );
    assert_err(
        &encode_request(&ScanRequest {
            nearby_biome: "plains".into(),
            nearby_biome_radius: None,
            ..base_request(0, 1)
        }),
        AbiErrorCode::IncompleteNearbyBiome,
    );
    assert_err(
        &encode_request(&ScanRequest {
            nearby_biome: String::new(),
            nearby_biome_radius: Some(16),
            ..base_request(0, 1)
        }),
        AbiErrorCode::IncompleteNearbyBiome,
    );
    assert_err(
        &encode_request(&ScanRequest {
            nearby_biome: "plains".into(),
            nearby_biome_radius: Some(0),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidNearbyBiomeRadius,
    );
    assert_err(
        &encode_request(&ScanRequest {
            nearby_biome: "plains".into(),
            nearby_biome_radius: Some(129),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidNearbyBiomeRadius,
    );
    assert_err(
        &encode_request(&ScanRequest {
            target_kind: AbiTargetKind::CustomOverworld,
            target_x: -2_147_483_640.0,
            target_z: 0.0,
            target_radius: 1.0,
            hut_radius: 1.0,
            nearby_biome: "plains".into(),
            nearby_biome_radius: Some(85),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidNearbyBiomeArea,
    );

    // Village count validation errors
    assert_err(
        &encode_request(&ScanRequest {
            min_villages: Some(1),
            village_radius: None,
            ..base_request(0, 1)
        }),
        AbiErrorCode::IncompleteVillageCount,
    );
    assert_err(
        &encode_request(&ScanRequest {
            min_villages: None,
            village_radius: Some(512),
            ..base_request(0, 1)
        }),
        AbiErrorCode::IncompleteVillageCount,
    );
    assert_err(
        &encode_request(&ScanRequest {
            min_villages: Some(0),
            village_radius: Some(512),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidMinVillages,
    );
    assert_err(
        &encode_request(&ScanRequest {
            min_villages: Some(257),
            village_radius: Some(512),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidMinVillages,
    );
    assert_err(
        &encode_request(&ScanRequest {
            min_villages: Some(1),
            village_radius: Some(0),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidVillageRadius,
    );
    assert_err(
        &encode_request(&ScanRequest {
            min_villages: Some(1),
            village_radius: Some(4097),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidVillageRadius,
    );
    assert_err(
        &encode_request(&ScanRequest {
            target_kind: AbiTargetKind::CustomOverworld,
            target_x: 2_147_483_500.0,
            target_z: 0.0,
            target_radius: 1.0,
            hut_radius: 1.0,
            min_villages: Some(1),
            village_radius: Some(512),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidVillageCountArea,
    );

    // Village count roundtrip boundary on seed 2120 (479 rejected vs 480 matched) and Nether seed 257 (903 vs 904)
    for (radius, expected) in [(479_u32, 0_usize), (480_u32, 1_usize)] {
        let req = ScanRequest {
            target_kind: AbiTargetKind::CustomOverworld,
            target_x: 24.0,
            target_z: -280.0,
            min_villages: Some(1),
            village_radius: Some(radius),
            ..base_request(2120, 1)
        };
        let AbiResponse::Ok { matches, .. } =
            decode_response(&handle_scan(&encode_request(&req))).unwrap()
        else {
            panic!("expected Ok");
        };
        assert_eq!(matches.len(), expected);
    }

    for (radius, expected) in [(903_u32, 0_usize), (904_u32, 1_usize)] {
        let req = ScanRequest {
            target_kind: AbiTargetKind::CustomNether,
            target_x: 500.0,
            target_z: 490.0,
            target_radius: 16.0,
            min_villages: Some(1),
            village_radius: Some(radius),
            ..base_request(257, 1)
        };
        let AbiResponse::Ok { matches, .. } =
            decode_response(&handle_scan(&encode_request(&req))).unwrap()
        else {
            panic!("expected Ok");
        };
        assert_eq!(matches.len(), expected);
    }

    // Biome diversity validation errors
    assert_err(
        &encode_request(&ScanRequest {
            min_biomes: Some(2),
            biome_diversity_radius: None,
            ..base_request(0, 1)
        }),
        AbiErrorCode::IncompleteBiomeDiversity,
    );
    assert_err(
        &encode_request(&ScanRequest {
            min_biomes: None,
            biome_diversity_radius: Some(64),
            ..base_request(0, 1)
        }),
        AbiErrorCode::IncompleteBiomeDiversity,
    );
    assert_err(
        &encode_request(&ScanRequest {
            min_biomes: Some(1),
            biome_diversity_radius: Some(64),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidMinBiomes,
    );
    assert_err(
        &encode_request(&ScanRequest {
            min_biomes: Some(33),
            biome_diversity_radius: Some(64),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidMinBiomes,
    );
    assert_err(
        &encode_request(&ScanRequest {
            min_biomes: Some(2),
            biome_diversity_radius: Some(0),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidBiomeDiversityRadius,
    );
    assert_err(
        &encode_request(&ScanRequest {
            min_biomes: Some(2),
            biome_diversity_radius: Some(129),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidBiomeDiversityRadius,
    );
    assert_err(
        &encode_request(&ScanRequest {
            target_kind: AbiTargetKind::CustomOverworld,
            target_x: -2_147_483_640.0,
            target_z: 0.0,
            target_radius: 1.0,
            hut_radius: 1.0,
            min_biomes: Some(2),
            biome_diversity_radius: Some(85),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidBiomeDiversityArea,
    );

    // Biome diversity roundtrip on seed 257 Nether projection (r=1 fails, r=85 matches)
    for (radius, expected) in [(1_u32, 0_usize), (85_u32, 1_usize)] {
        let req = ScanRequest {
            target_kind: AbiTargetKind::CustomNether,
            target_x: 500.0,
            target_z: 490.0,
            target_radius: 16.0,
            min_biomes: Some(2),
            biome_diversity_radius: Some(radius),
            ..base_request(257, 1)
        };
        let AbiResponse::Ok { matches, .. } =
            decode_response(&handle_scan(&encode_request(&req))).unwrap()
        else {
            panic!("expected Ok");
        };
        assert_eq!(matches.len(), expected);
    }

    // Generalized Overworld structure-count validation errors (ABI v4 codes 22..=26)
    assert_err(
        &encode_request(&ScanRequest {
            structure_type: Some(OverworldStructure::Igloo.abi_code()),
            min_structures: Some(1),
            structure_radius: None,
            ..base_request(0, 1)
        }),
        AbiErrorCode::IncompleteStructureCount,
    );
    assert_err(
        &encode_request(&ScanRequest {
            structure_type: None,
            min_structures: Some(1),
            structure_radius: Some(1914),
            ..base_request(0, 1)
        }),
        AbiErrorCode::IncompleteStructureCount,
    );
    assert_err(
        &encode_request(&ScanRequest {
            structure_type: Some(99),
            min_structures: Some(1),
            structure_radius: Some(1024),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidStructureType,
    );
    assert_err(
        &encode_request(&ScanRequest {
            structure_type: Some(OverworldStructure::Igloo.abi_code()),
            min_structures: Some(0),
            structure_radius: Some(1024),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidMinStructures,
    );
    assert_err(
        &encode_request(&ScanRequest {
            structure_type: Some(OverworldStructure::Igloo.abi_code()),
            min_structures: Some(257),
            structure_radius: Some(1024),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidMinStructures,
    );
    assert_err(
        &encode_request(&ScanRequest {
            structure_type: Some(OverworldStructure::Igloo.abi_code()),
            min_structures: Some(1),
            structure_radius: Some(0),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidStructureRadius,
    );
    assert_err(
        &encode_request(&ScanRequest {
            structure_type: Some(OverworldStructure::Igloo.abi_code()),
            min_structures: Some(1),
            structure_radius: Some(4097),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidStructureRadius,
    );
    assert_err(
        &encode_request(&ScanRequest {
            target_kind: AbiTargetKind::CustomOverworld,
            target_x: 2_147_483_136.0,
            target_z: 0.0,
            target_radius: 1.0,
            hut_radius: 1.0,
            structure_type: Some(OverworldStructure::PillagerOutpost.abi_code()),
            min_structures: Some(1),
            structure_radius: Some(1),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidStructureCountArea,
    );

    // Structure count roundtrip boundaries on seed 2120 (igloo 1913 vs 1914; outpost 1432 vs 1433)
    // and Nether seed 257 (outpost 388 vs 389).
    for (structure, r_miss, r_hit) in [
        (OverworldStructure::Igloo, 1913_u32, 1914_u32),
        (OverworldStructure::PillagerOutpost, 1432_u32, 1433_u32),
    ] {
        for (radius, expected) in [(r_miss, 0_usize), (r_hit, 1_usize)] {
            let req = ScanRequest {
                structure_type: Some(structure.abi_code()),
                min_structures: Some(1),
                structure_radius: Some(radius),
                ..base_request(2120, 1)
            };
            let AbiResponse::Ok { matches, .. } =
                decode_response(&handle_scan(&encode_request(&req))).unwrap()
            else {
                panic!("expected Ok");
            };
            assert_eq!(matches.len(), expected);
        }
    }
    for (radius, expected) in [(388_u32, 0_usize), (389_u32, 1_usize)] {
        let req = ScanRequest {
            target_kind: AbiTargetKind::CustomNether,
            target_x: 500.0,
            target_z: 490.0,
            target_radius: 16.0,
            structure_type: Some(OverworldStructure::PillagerOutpost.abi_code()),
            min_structures: Some(1),
            structure_radius: Some(radius),
            ..base_request(257, 1)
        };
        let AbiResponse::Ok { matches, .. } =
            decode_response(&handle_scan(&encode_request(&req))).unwrap()
        else {
            panic!("expected Ok");
        };
        assert_eq!(matches.len(), expected);
    }

    // Structure cluster validation errors
    assert_err(
        &encode_request(&ScanRequest {
            cluster_structure: Some(OverworldStructure::Village.abi_code()),
            cluster_count: Some(2),
            cluster_radius: Some(273),
            cluster_search_radius: None,
            ..base_request(0, 1)
        }),
        AbiErrorCode::IncompleteStructureCluster,
    );
    assert_err(
        &encode_request(&ScanRequest {
            cluster_structure: Some(99),
            cluster_count: Some(2),
            cluster_radius: Some(273),
            cluster_search_radius: Some(1601),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidClusterStructure,
    );
    assert_err(
        &encode_request(&ScanRequest {
            cluster_structure: Some(OverworldStructure::Village.abi_code()),
            cluster_count: Some(1),
            cluster_radius: Some(273),
            cluster_search_radius: Some(1601),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidClusterCount,
    );
    assert_err(
        &encode_request(&ScanRequest {
            cluster_structure: Some(OverworldStructure::Village.abi_code()),
            cluster_count: Some(33),
            cluster_radius: Some(273),
            cluster_search_radius: Some(1601),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidClusterCount,
    );
    assert_err(
        &encode_request(&ScanRequest {
            cluster_structure: Some(OverworldStructure::Village.abi_code()),
            cluster_count: Some(2),
            cluster_radius: Some(0),
            cluster_search_radius: Some(1601),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidClusterRadius,
    );
    assert_err(
        &encode_request(&ScanRequest {
            cluster_structure: Some(OverworldStructure::Village.abi_code()),
            cluster_count: Some(2),
            cluster_radius: Some(273),
            cluster_search_radius: Some(4097),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidClusterSearchRadius,
    );
    assert_err(
        &encode_request(&ScanRequest {
            target_kind: AbiTargetKind::CustomOverworld,
            target_x: 2_147_483_136.0,
            target_z: 0.0,
            target_radius: 1.0,
            hut_radius: 1.0,
            cluster_structure: Some(OverworldStructure::PillagerOutpost.abi_code()),
            cluster_count: Some(2),
            cluster_radius: Some(256),
            cluster_search_radius: Some(1),
            ..base_request(0, 1)
        }),
        AbiErrorCode::InvalidStructureClusterArea,
    );
    // Non-zero extended flag bit beyond supported cluster flags is rejected as MalformedRequest.
    let mut bad_flags2 = encode_request(&base_request(0, 1));
    bad_flags2[66] = 1 << 4;
    assert_err(&bad_flags2, AbiErrorCode::MalformedRequest);

    // Structure cluster roundtrip boundaries on seed 2120.
    for (structure, count, cluster_r, search_r, expected) in [
        (
            OverworldStructure::Village,
            2_u32,
            272_u32,
            1601_u32,
            0_usize,
        ),
        (
            OverworldStructure::Village,
            2_u32,
            273_u32,
            1600_u32,
            0_usize,
        ),
        (
            OverworldStructure::Village,
            2_u32,
            273_u32,
            1601_u32,
            1_usize,
        ),
        (
            OverworldStructure::PillagerOutpost,
            2_u32,
            329_u32,
            1500_u32,
            0_usize,
        ),
        (
            OverworldStructure::PillagerOutpost,
            2_u32,
            330_u32,
            1500_u32,
            1_usize,
        ),
    ] {
        let req = ScanRequest {
            cluster_structure: Some(structure.abi_code()),
            cluster_count: Some(count),
            cluster_radius: Some(cluster_r),
            cluster_search_radius: Some(search_r),
            ..base_request(2120, 1)
        };
        let AbiResponse::Ok { matches, .. } =
            decode_response(&handle_scan(&encode_request(&req))).unwrap()
        else {
            panic!("expected Ok");
        };
        assert_eq!(matches.len(), expected);
    }

    // Valid request passes handle_validate with 0 scanned and 0 matches
    let valid_wire = encode_request(&ScanRequest {
        version: JavaVersion::V1_21_4,
        target_biome: "pale_garden".into(),
        ..base_request(0, 1)
    });
    let validated = decode_response(&handle_validate(&valid_wire)).unwrap();
    assert_eq!(
        validated,
        AbiResponse::Ok {
            scanned: 0,
            has_explicit_target: false,
            matches: Vec::new(),
        }
    );
}

#[test]
fn biome_grid_abi_matches_oracle_and_validates_inputs() {
    use mc_seed_finder::biome::{BiomeMapRequest, BiomeOracle};

    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let mut oracle = BiomeOracle::for_java_version(version);
        let seed = -9_007_199_254_754_573_i64;
        for (scale, origin_x, origin_z, width, height) in [
            (1, -4320, -11200, 8, 8),
            (4, -60, -110, 32, 24),
            (16, -16, -16, 32, 32),
            (64, -8, -8, 16, 16),
        ] {
            let expected = oracle.sample_biome_grid(
                seed,
                BiomeMapRequest::new(scale, origin_x, origin_z, width, height).unwrap(),
            );
            let req = BiomeGridRequest {
                dimension: Default::default(),
                y: 64,
                version,
                seed,
                scale,
                origin_x,
                origin_z,
                width,
                height,
            };
            let decoded = decode_biome_response(&handle_biomes(&encode_biome_request(&req)))
                .expect("biome response decodes");
            assert_eq!(
                decoded,
                BiomeGridResponse::Ok {
                    width,
                    height,
                    scale,
                    biomes: expected,
                }
            );
        }
    }

    // Version-specific biome distinction (dark_forest in 1.21.1 vs pale_garden in 1.21.4)
    let v1 = decode_biome_response(&handle_biomes(&encode_biome_request(&BiomeGridRequest {
        dimension: Default::default(),
        y: 64,
        version: JavaVersion::V1_21_1,
        seed: 257,
        scale: 1,
        origin_x: -4320,
        origin_z: -11200,
        width: 1,
        height: 1,
    })))
    .unwrap();
    let v4 = decode_biome_response(&handle_biomes(&encode_biome_request(&BiomeGridRequest {
        dimension: Default::default(),
        y: 64,
        version: JavaVersion::V1_21_4,
        seed: 257,
        scale: 1,
        origin_x: -4320,
        origin_z: -11200,
        width: 1,
        height: 1,
    })))
    .unwrap();
    assert_ne!(v1, v4);

    // Validation errors
    let assert_biome_err = |wire: &[u8], expected_code: AbiErrorCode| {
        let decoded = decode_biome_response(&handle_biomes(wire)).expect("error envelope decodes");
        match decoded {
            BiomeGridResponse::Err { code, message } => {
                assert_eq!(code, expected_code, "message={message}");
                assert!(!message.is_empty());
            }
            BiomeGridResponse::Ok { .. } => panic!("expected error {expected_code:?}, got Ok"),
        }
    };

    assert_biome_err(&[0_u8; 8], AbiErrorCode::MalformedRequest);

    let base = BiomeGridRequest {
        dimension: Default::default(),
        y: 64,
        version: JavaVersion::V1_21_4,
        seed: 2120,
        scale: 4,
        origin_x: 0,
        origin_z: 0,
        width: 16,
        height: 16,
    };
    let mut bad_ver = encode_biome_request(&base);
    bad_ver[0..4].copy_from_slice(&(ABI_VERSION + 1).to_le_bytes());
    assert_biome_err(&bad_ver, AbiErrorCode::UnsupportedAbiVersion);

    let mut bad_java = encode_biome_request(&base);
    bad_java[4] = 9;
    assert_biome_err(&bad_java, AbiErrorCode::InvalidJavaVersion);

    let mut bad_reserved = encode_biome_request(&base);
    bad_reserved[5] = 1;
    assert_biome_err(&bad_reserved, AbiErrorCode::MalformedRequest);

    assert_biome_err(
        &encode_biome_request(&BiomeGridRequest { scale: 8, ..base }),
        AbiErrorCode::InvalidBiomeMapRequest,
    );
    assert_biome_err(
        &encode_biome_request(&BiomeGridRequest { width: 0, ..base }),
        AbiErrorCode::InvalidBiomeMapRequest,
    );
    assert_biome_err(
        &encode_biome_request(&BiomeGridRequest {
            height: 257,
            ..base
        }),
        AbiErrorCode::InvalidBiomeMapRequest,
    );
}

#[test]
fn structure_grid_abi_matches_oracle_and_validates_inputs() {
    use mc_seed_finder::biome::{BiomeOracle, StructureMapRequest};

    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        let mut oracle = BiomeOracle::for_java_version(version);
        for (seed, mask, min_x, max_x, min_z, max_z) in [
            (
                2120_i64,
                StructureMapRequest::OVERWORLD_MASK,
                -1500,
                1500,
                -1500,
                1500,
            ),
            (
                -9_007_199_254_754_573_i64,
                StructureMapRequest::mask_for(OverworldStructure::PillagerOutpost),
                800,
                900,
                -900,
                -800,
            ),
            (
                257_i64,
                StructureMapRequest::OVERWORLD_MASK,
                4000,
                4500,
                4000,
                4500,
            ),
        ] {
            let expected = oracle.sample_structures(
                seed,
                StructureMapRequest::new(mask, min_x, max_x, min_z, max_z).unwrap(),
            );
            let req = StructureGridRequest {
                dimension: Default::default(),
                version,
                structure_mask: mask,
                seed,
                min_x,
                max_x,
                min_z,
                max_z,
            };
            let decoded =
                decode_structure_response(&handle_structures(&encode_structure_request(&req)))
                    .expect("structure response decodes");
            assert_eq!(decoded, StructureGridResponse::Ok { pins: expected });
        }
    }

    let assert_struct_err = |wire: &[u8], expected_code: AbiErrorCode| {
        let decoded =
            decode_structure_response(&handle_structures(wire)).expect("error envelope decodes");
        match decoded {
            StructureGridResponse::Err { code, message } => {
                assert_eq!(code, expected_code, "message={message}");
                assert!(!message.is_empty());
            }
            StructureGridResponse::Ok { .. } => {
                panic!("expected error {expected_code:?}, got Ok")
            }
        }
    };

    assert_struct_err(&[0_u8; 8], AbiErrorCode::MalformedRequest);

    let base = StructureGridRequest {
        dimension: Default::default(),
        version: JavaVersion::V1_21_4,
        structure_mask: StructureMapRequest::OVERWORLD_MASK,
        seed: 2120,
        min_x: -512,
        max_x: 512,
        min_z: -512,
        max_z: 512,
    };
    let mut bad_ver = encode_structure_request(&base);
    bad_ver[0..4].copy_from_slice(&(ABI_VERSION + 1).to_le_bytes());
    assert_struct_err(&bad_ver, AbiErrorCode::UnsupportedAbiVersion);

    let mut bad_java = encode_structure_request(&base);
    bad_java[4] = 9;
    assert_struct_err(&bad_java, AbiErrorCode::InvalidJavaVersion);

    let mut bad_reserved = encode_structure_request(&base);
    bad_reserved[6] = 1;
    assert_struct_err(&bad_reserved, AbiErrorCode::MalformedRequest);

    assert_struct_err(
        &encode_structure_request(&StructureGridRequest {
            structure_mask: 0,
            ..base
        }),
        AbiErrorCode::InvalidStructureMapRequest,
    );
    assert_struct_err(
        &encode_structure_request(&StructureGridRequest {
            structure_mask: 1 << 10,
            ..base
        }),
        AbiErrorCode::InvalidStructureMapRequest,
    );
    assert_struct_err(
        &encode_structure_request(&StructureGridRequest {
            min_x: 10,
            max_x: 5,
            ..base
        }),
        AbiErrorCode::InvalidStructureMapRequest,
    );
    assert_struct_err(
        &encode_structure_request(&StructureGridRequest {
            min_x: 0,
            max_x: 16_385,
            ..base
        }),
        AbiErrorCode::InvalidStructureMapRequest,
    );
}

#[test]
fn general_records_omit_hut_geometry_and_require_a_valid_condition() {
    let mut req = ScanRequest {
        mode: JobMode::General,
        target_kind: AbiTargetKind::CustomNether,
        target_x: 500.,
        target_z: 490.,
        target_radius: 0.,
        hut_radius: 0.,
        ..base_request(257, 1)
    };
    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        req.version = version;
        req.target_biome.clear();
        let validate =
            |req: &ScanRequest| decode_response(&handle_validate(&encode_request(req))).unwrap();
        assert!(matches!(validate(&req), AbiResponse::Err { .. }));
        req.target_biome = "swamp".into();
        req.hut_radius = 1.;
        assert!(matches!(validate(&req), AbiResponse::Err { .. }));
        req.hut_radius = 0.;
        let mut raw = handle_scan(&encode_request(&req));
        let AbiResponse::Ok {
            matches,
            has_explicit_target,
            ..
        } = decode_response(&raw).unwrap()
        else {
            panic!("scan failed")
        };
        assert!(has_explicit_target);
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].target, (4000., 3920.));
        assert_eq!(matches[0].seed, 257);
        assert!(matches[0].afk.is_none() && matches[0].huts.is_empty());
        raw.pop();
        assert!(decode_response(&raw).is_err());
    }
}

#[test]
fn abi_v12_area_rows_roundtrip() {
    let mut raw = encode_request(&ScanRequest {
        mode: JobMode::General,
        target_kind: AbiTargetKind::CustomNether,
        target_x: -0.1875,
        target_z: -0.0625,
        target_radius: 0.,
        hut_radius: 0.,
        ..base_request(945, 1)
    });
    let section = [
        2, 0, // row count
        7, 0, 5, 1, 127, 5, 0, 1, 12, // nearby snowy plains
        5, 0, 6, 29, 0, 30, 0, // island
    ];
    raw[112..116].copy_from_slice(&(section.len() as u32).to_le_bytes());
    raw.extend(section);
    assert_eq!(ABI_VERSION, 17);
    let scan = |bytes: &[u8]| decode_response(&handle_scan(bytes)).unwrap();
    let AbiResponse::Ok { matches, .. } = scan(&raw) else {
        panic!("area scan failed")
    };
    assert_eq!(matches.len(), 1);
    assert_eq!(matches[0].seed, 945);
    assert_eq!(matches[0].target, (-1.5, -0.5));
    for (offset, value) in [
        (0, 9),
        (112, 17),
        (118, 6),
        (121, 0),
        (122, 0),
        (125, 2),
        (127, 6),
    ] {
        let mut bad = raw.clone();
        bad[offset] = value;
        for response in [handle_validate(&bad), handle_scan(&bad)] {
            let expected = if offset == 0 {
                AbiErrorCode::UnsupportedAbiVersion
            } else {
                AbiErrorCode::MalformedRequest
            };
            assert!(
                matches!(decode_response(&response).unwrap(), AbiResponse::Err { code, .. } if code == expected),
                "offset {offset}"
            );
        }
    }
    raw[132] = 29;
    assert!(matches!(scan(&raw), AbiResponse::Ok {matches,..} if matches.is_empty()));
}

#[test]
fn terrain_rows_roundtrip_and_reject_nether_tags() {
    let mut raw = encode_request(&ScanRequest {
        mode: JobMode::General,
        target_kind: AbiTargetKind::CustomOverworld,
        target_x: -12800.,
        target_z: -11136.,
        target_radius: 0.,
        hut_radius: 0.,
        ..base_request(0, 1)
    });
    let section = [
        3, 0, 5, 0, 7, 192, 255, 65, 0, // height -64..65
        7, 0, 8, 32, 0, 63, 0, 64, 0, // elevation 63..64
        5, 0, 9, 32, 0, 17, 0, // spread <= 17
    ];
    raw[112..116].copy_from_slice(&(section.len() as u32).to_le_bytes());
    raw.extend(section);
    let scan = |bytes: &[u8]| decode_response(&handle_scan(bytes)).unwrap();
    assert!(matches!(scan(&raw),AbiResponse::Ok{matches,..} if matches.len()==1));
    for tag in [120, 127, 136] {
        let mut bad = raw.clone();
        bad[tag] |= 128;
        assert!(matches!(scan(&bad), AbiResponse::Err { .. }));
    }
}

#[test]
fn abi_v13_slime_cluster_rows_roundtrip_inspect_and_reject_nether() {
    use mc_seed_finder::slime::{inspect_slime_cluster, SlimeClusterFilter};
    use mc_seed_finder::wasm_abi::handle_inspect;

    let seed = 0_i64;
    let probe = SlimeClusterFilter::new(4, 128, 128).unwrap();
    let insp = inspect_slime_cluster(seed, 0.0, 0.0, &probe);
    let measured = insp
        .measured_radius
        .expect("seed 0 has >= 4 slime chunks in r=128");
    assert!(measured > 16.0, "expected measured > 16, got {measured}");
    let pass_r = measured.ceil() as u16;
    let fail_r = pass_r - 1;

    let make_wire = |minimum: u16, radius: u16, cluster_radius: u16, tag: u8| {
        let mut raw = encode_request(&ScanRequest {
            mode: JobMode::General,
            target_kind: AbiTargetKind::Origin,
            target_radius: 0.0,
            hut_radius: 0.0,
            ..base_request(seed, 1)
        });
        let mut section = Vec::new();
        section.extend_from_slice(&1_u16.to_le_bytes()); // row count
        section.extend_from_slice(&7_u16.to_le_bytes()); // row byte length (1 tag + 6 payload)
        section.push(tag);
        section.extend_from_slice(&minimum.to_le_bytes());
        section.extend_from_slice(&radius.to_le_bytes());
        section.extend_from_slice(&cluster_radius.to_le_bytes());
        raw[112..116].copy_from_slice(&(section.len() as u32).to_le_bytes());
        raw.extend(section);
        raw
    };

    // Pass at ceil(measured_radius)
    let pass_wire = make_wire(4, 128, pass_r, 10);
    let AbiResponse::Ok { matches, .. } = decode_response(&handle_scan(&pass_wire)).unwrap() else {
        panic!("expected Ok for passing slime_cluster");
    };
    assert_eq!(matches.len(), 1);
    assert_eq!(matches[0].seed, seed);

    let pass_json = handle_inspect(&pass_wire).expect("inspect JSON for passing slime_cluster");
    assert!(pass_json.contains(r#""kind":"slime_cluster""#));
    assert!(pass_json.contains(r#""passed":true"#));
    assert!(pass_json.contains(r#""dimension":"overworld""#));

    // Reject at 1 block tighter
    let fail_wire = make_wire(4, 128, fail_r, 10);
    let AbiResponse::Ok { matches, .. } = decode_response(&handle_scan(&fail_wire)).unwrap() else {
        panic!("expected Ok for rejecting slime_cluster");
    };
    assert!(matches.is_empty());

    let fail_json = handle_inspect(&fail_wire).expect("inspect JSON for rejecting slime_cluster");
    assert!(fail_json.contains(r#""kind":"slime_cluster""#));
    assert!(fail_json.contains(r#""passed":false"#));
    assert!(!fail_json.contains(r#""measuredRadius":null"#));
    assert!(!fail_json.contains(r#""afk":null"#));

    // Reject Nether tag (10 | 128)
    let nether_wire = make_wire(4, 128, pass_r, 10 | 128);
    assert!(matches!(
        decode_response(&handle_validate(&nether_wire)).unwrap(),
        AbiResponse::Err {
            code: AbiErrorCode::MalformedRequest,
            ..
        }
    ));
    assert!(matches!(
        decode_response(&handle_scan(&nether_wire)).unwrap(),
        AbiResponse::Err {
            code: AbiErrorCode::MalformedRequest,
            ..
        }
    ));

    // Reject out-of-range parameters
    for (min, rad, cr) in [
        (0, 128, 64),
        (65, 128, 64),
        (3, 15, 64),
        (3, 513, 64),
        (3, 128, 15),
        (3, 128, 129),
    ] {
        let bad_wire = make_wire(min, rad, cr, 10);
        assert!(
            matches!(
                decode_response(&handle_validate(&bad_wire)).unwrap(),
                AbiResponse::Err {
                    code: AbiErrorCode::MalformedRequest,
                    ..
                }
            ),
            "expected MalformedRequest for ({min}, {rad}, {cr})"
        );
    }
}

#[test]
fn abi_v14_fortress_surround_roundtrip_inspect_and_validation() {
    use mc_seed_finder::wasm_abi::handle_inspect;

    assert_eq!(ABI_VERSION, 17);

    let make_wire = |seed: i64,
                     version: JavaVersion,
                     tag: u8,
                     structure_id: u8,
                     minimum: u16,
                     radius: u16,
                     center_biomes: &[u8],
                     surround_radius: u16,
                     surround_percent: u8,
                     surround_biomes: &[u8],
                     extra_trailing: &[u8]| {
        let mut raw = encode_request(&ScanRequest {
            mode: JobMode::General,
            version,
            target_kind: AbiTargetKind::Origin,
            target_radius: 0.0,
            hut_radius: 0.0,
            ..base_request(seed, 1)
        });
        let mut payload = Vec::new();
        payload.push(tag);
        payload.push(structure_id);
        payload.extend_from_slice(&minimum.to_le_bytes());
        payload.extend_from_slice(&radius.to_le_bytes());
        payload.push(center_biomes.len() as u8);
        payload.extend_from_slice(center_biomes);
        payload.extend_from_slice(&surround_radius.to_le_bytes());
        payload.push(surround_percent);
        payload.push(surround_biomes.len() as u8);
        payload.extend_from_slice(surround_biomes);
        payload.extend_from_slice(extra_trailing);

        let mut section = Vec::new();
        section.extend_from_slice(&1_u16.to_le_bytes());
        section.extend_from_slice(&(payload.len() as u16).to_le_bytes());
        section.extend_from_slice(&payload);
        raw[112..116].copy_from_slice(&(section.len() as u32).to_le_bytes());
        raw.extend(section);
        raw
    };

    for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
        // 1. Empty center list + surround on seed 200 (77/81 SSV at r=5 -> passes 95, fails 96).
        let pass_empty_center = make_wire(200, version, 11 | 128, 7, 1, 64, &[], 5, 95, &[170], &[]);
        let AbiResponse::Ok { matches, .. } =
            decode_response(&handle_scan(&pass_empty_center)).unwrap()
        else {
            panic!("Java {version} expected Ok for passing surround with empty center list");
        };
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].seed, 200);

        let fail_empty_center = make_wire(200, version, 11 | 128, 7, 1, 64, &[], 5, 96, &[170], &[]);
        let AbiResponse::Ok { matches, .. } =
            decode_response(&handle_scan(&fail_empty_center)).unwrap()
        else {
            panic!("Java {version} expected Ok for failing surround");
        };
        assert!(matches.is_empty());

        let insp = handle_inspect(&fail_empty_center).expect("inspect JSON for failed surround");
        assert!(insp.contains(r#""nearestCoverageMiss""#));
        assert!(insp.contains(r#""hits":77"#));
        assert!(insp.contains(r#""total":81"#));

        // 2. Non-empty center list + surround on seed 11 (min 1 passes, min 2 fails).
        let pass_with_center =
            make_wire(11, version, 11 | 128, 7, 1, 512, &[170], 128, 95, &[170, 172], &[]);
        let AbiResponse::Ok { matches, .. } =
            decode_response(&handle_scan(&pass_with_center)).unwrap()
        else {
            panic!("Java {version} expected Ok for seed 11 with center + surround");
        };
        assert_eq!(matches.len(), 1);
        let pass_insp = handle_inspect(&pass_with_center).expect("inspect JSON");
        assert!(pass_insp.contains(r#""hits":51433"#));
        assert!(!pass_insp.contains(r#""nearestCoverageMiss""#));

        // 3. Stale v13 binary must be rejected with UnsupportedAbiVersion.
        let mut stale_v13 = pass_empty_center.clone();
        stale_v13[0..4].copy_from_slice(&13_u32.to_le_bytes());
        assert!(matches!(
            decode_response(&handle_validate(&stale_v13)).unwrap(),
            AbiResponse::Err {
                code: AbiErrorCode::UnsupportedAbiVersion,
                ..
            }
        ));

        // 4. Budget excess (R=4096, r=128) must be rejected before scanning.
        let over_budget = make_wire(0, version, 11 | 128, 7, 1, 4096, &[], 128, 95, &[170], &[]);
        assert!(matches!(
            decode_response(&handle_validate(&over_budget)).unwrap(),
            AbiResponse::Err {
                code: AbiErrorCode::InvalidSearchArea,
                ..
            }
        ));

        // 5. Malformed payloads: trailing bytes, wrong dimension, wrong structure, invalid IDs, empty surround, truncated.
        for bad in [
            make_wire(0, version, 11 | 128, 7, 1, 512, &[], 128, 95, &[170], &[0]), // trailing byte
            make_wire(0, version, 11, 7, 1, 512, &[], 128, 95, &[170], &[]),        // Overworld tag
            make_wire(0, version, 11 | 128, 8, 1, 512, &[], 128, 95, &[170], &[]),  // Bastion
            make_wire(0, version, 11 | 128, 7, 1, 512, &[1], 128, 95, &[170], &[]), // Overworld center biome
            make_wire(0, version, 11 | 128, 7, 1, 512, &[], 128, 95, &[1], &[]),    // Overworld surround biome
            make_wire(0, version, 11 | 128, 7, 1, 512, &[], 128, 95, &[], &[]),     // Empty surround list
            make_wire(0, version, 11 | 128, 7, 1, 512, &[], 129, 95, &[170], &[]),  // Radius 129
            make_wire(0, version, 11 | 128, 7, 1, 512, &[], 128, 101, &[170], &[]), // Percent 101
        ] {
            assert!(matches!(
                decode_response(&handle_validate(&bad)).unwrap(),
                AbiResponse::Err {
                    code: AbiErrorCode::MalformedRequest,
                    ..
                }
            ));
        }

        // Truncated row (declared center_len = 2, only 1 byte provided)
        let mut truncated = pass_empty_center.clone();
        let last = truncated.len() - 1;
        truncated.pop();
        let new_section_len = (truncated.len() - 116) as u32;
        truncated[112..116].copy_from_slice(&new_section_len.to_le_bytes());
        let old_row_len = u16::from_le_bytes([truncated[118], truncated[119]]);
        truncated[118..120].copy_from_slice(&(old_row_len - 1).to_le_bytes());
        let _ = last;
        assert!(matches!(
            decode_response(&handle_validate(&truncated)).unwrap(),
            AbiResponse::Err {
                code: AbiErrorCode::MalformedRequest,
                ..
            }
        ));
    }
}

#[test]
fn wasm_abi_afk_farm() {
    use mc_seed_finder::wasm_abi::handle_inspect;
    let mut raw = encode_request(&ScanRequest {
        mode: JobMode::General,
        target_kind: AbiTargetKind::Origin,
        target_radius: 0.,
        hut_radius: 0.,
        ..base_request(242, 1)
    });
    let section = [1, 0, 10, 0, 12, 0, 4, 128, 0, 2, 0, 1, 2, 1];
    raw[112..116].copy_from_slice(&(section.len() as u32).to_le_bytes());
    raw.extend(section);
    let AbiResponse::Ok { matches, .. } = decode_response(&handle_scan(&raw)).unwrap() else {
        panic!()
    };
    assert_eq!(matches[0].seed, 242);
    assert!(handle_inspect(&raw).unwrap().contains("watchtower_core"));
    for (i, v) in [
        (0, 14),
        (120, 140),
        (123, 129),
        (125, 1),
        (125, 4),
        (126, 2),
        (128, 3),
        (129, 0),
    ] {
        let mut bad = raw.clone();
        bad[i] = v;
        assert!(handle_inspect(&bad).is_none(), "{i}");
    }
}

#[test]
fn abi_v16_java_1_21_5_scan_biomes_and_structures() {
    use mc_seed_finder::biome::Dimension;
    use mc_seed_finder::structures::OverworldStructure;
    use mc_seed_finder::wasm_abi::{
        decode_biome_response, decode_structure_response, encode_biome_request,
        encode_structure_request, handle_biomes, handle_structures,
    };

    assert_eq!(ABI_VERSION, 17);

    // Seed 1155 at (0, 64, 0): dark_forest (29) in 1.21.4, pale_garden (186) in 1.21.5.
    let b4 = decode_biome_response(&handle_biomes(&encode_biome_request(&BiomeGridRequest {
        version: JavaVersion::V1_21_4,
        dimension: Dimension::Overworld,
        y: 64,
        scale: 1,
        seed: 1155,
        origin_x: 0,
        origin_z: 0,
        width: 1,
        height: 1,
    })))
    .unwrap();
    let b5 = decode_biome_response(&handle_biomes(&encode_biome_request(&BiomeGridRequest {
        version: JavaVersion::V1_21_5,
        dimension: Dimension::Overworld,
        y: 64,
        scale: 1,
        seed: 1155,
        origin_x: 0,
        origin_z: 0,
        width: 1,
        height: 1,
    })))
    .unwrap();
    assert!(matches!(b4, BiomeGridResponse::Ok { ref biomes, .. } if biomes == &[29]));
    assert!(matches!(b5, BiomeGridResponse::Ok { ref biomes, .. } if biomes == &[186]));

    // Seed 34 mansion in pale_garden at (616, 2984): absent in 1.21.4, present in 1.21.5.
    let mansion_mask = 1_u32 << (OverworldStructure::Mansion as u8);
    let s4 = decode_structure_response(&handle_structures(&encode_structure_request(
        &StructureGridRequest {
            version: JavaVersion::V1_21_4,
            dimension: Dimension::Overworld,
            seed: 34,
            min_x: 500,
            max_x: 700,
            min_z: 2900,
            max_z: 3100,
            structure_mask: mansion_mask,
        },
    )))
    .unwrap();
    let s5 = decode_structure_response(&handle_structures(&encode_structure_request(
        &StructureGridRequest {
            version: JavaVersion::V1_21_5,
            dimension: Dimension::Overworld,
            seed: 34,
            min_x: 500,
            max_x: 700,
            min_z: 2900,
            max_z: 3100,
            structure_mask: mansion_mask,
        },
    )))
    .unwrap();
    assert!(matches!(s4, StructureGridResponse::Ok { ref pins, .. } if pins.is_empty()));
    assert!(matches!(
        s5,
        StructureGridResponse::Ok { ref pins, .. }
            if pins.len() == 1 && pins[0].x == 616 && pins[0].z == 2984
    ));

    // Java 26.2 (3), 26.3 (4), and 26.4 (5) biome transitions over WASM ABI v17.
    let b262 = decode_biome_response(&handle_biomes(&encode_biome_request(&BiomeGridRequest {
        version: JavaVersion::V26_2,
        dimension: Dimension::Overworld,
        y: -32,
        scale: 1,
        seed: 129,
        origin_x: 0,
        origin_z: 0,
        width: 1,
        height: 1,
    })))
    .unwrap();
    let b263 = decode_biome_response(&handle_biomes(&encode_biome_request(&BiomeGridRequest {
        version: JavaVersion::V26_3,
        dimension: Dimension::Overworld,
        y: 64,
        scale: 1,
        seed: 316,
        origin_x: 0,
        origin_z: 0,
        width: 1,
        height: 1,
    })))
    .unwrap();
    let b264 = decode_biome_response(&handle_biomes(&encode_biome_request(&BiomeGridRequest {
        version: JavaVersion::V26_4,
        dimension: Dimension::Overworld,
        y: -32,
        scale: 1,
        seed: 168,
        origin_x: 0,
        origin_z: 0,
        width: 1,
        height: 1,
    })))
    .unwrap();
    assert!(matches!(b262, BiomeGridResponse::Ok { ref biomes, .. } if biomes == &[187]));
    assert!(matches!(b263, BiomeGridResponse::Ok { ref biomes, .. } if biomes == &[188]));
    assert!(matches!(b264, BiomeGridResponse::Ok { ref biomes, .. } if biomes == &[189]));

    // Version code 6 must be rejected as InvalidJavaVersion.
    let mut bad = encode_request(&ScanRequest {
        version: JavaVersion::V26_4,
        ..base_request(2120, 1)
    });
    assert_eq!(bad[5], 5);
    bad[5] = 6;
    assert!(matches!(
        decode_response(&handle_validate(&bad)).unwrap(),
        AbiResponse::Err {
            code: AbiErrorCode::InvalidJavaVersion,
            ..
        }
    ));
}
