//! Command-line argument parsing for mc-seed-finder.
//!
//! Usage (from README):
//!   mc-seed-finder bench [count] --mode <double|quad>
//!   mc-seed-finder search [count] --mode <double|quad|general>

use clap::{
    builder::{PossibleValuesParser, TypedValueParser},
    Args, Parser, Subcommand, ValueEnum,
};
use mc_seed_finder::{
    biome::{
        BiomeDiversityFilter, CenterBiome, JavaVersion, NearbyBiomeFilter, StructureClusterFilter,
        StructureCountFilter, VillageCountFilter,
    },
    conditions::{supports_search_area, CoordinateDimension},
    spawn::EstimatedSpawnRecipe,
    structures::OverworldStructure,
    GeneralRecipe, HutSearchRecipe, SearchFilters, DOUBLE_HUT_CONDITION,
};

/// Default number of seeds to scan when `count` is omitted.
const DEFAULT_COUNT: i64 = 10_000_000;

/// Seed search mode.
#[derive(Copy, Clone, Debug, PartialEq, Eq, ValueEnum)]
pub enum Mode {
    /// Apply target conditions without requiring witch huts (search only).
    General,
    /// Adjacent pair of swamp huts.
    Double,
    /// All four corners of a 2x2 block of swamp huts.
    Quad,
}

#[derive(Parser, Debug)]
#[command(
    name = "mc-seed-finder",
    about = "Search Minecraft Java seeds by biome, structures or witch-hut geometry.",
    version
)]
pub struct Cli {
    #[command(subcommand)]
    pub command: Command,
}

#[derive(Subcommand, Debug)]
pub enum Command {
    /// Pass-1 geometry scan only, no biome check. Use this to measure raw
    /// throughput on your hardware before committing to a long `search` run.
    Bench {
        /// Number of seeds to scan, starting from 0. Fits comfortably up to
        /// 1_000_000_000+.
        #[arg(default_value_t = DEFAULT_COUNT)]
        count: i64,

        /// First seed in the scanned interval.
        #[arg(long, default_value_t = 0)]
        start_seed: i64,

        /// Number of Rayon worker threads.
        #[arg(long, default_value_t = default_threads(), value_parser = parse_threads)]
        threads: usize,

        /// Which hut-cluster condition to search for.
        #[arg(long, default_value = "double", value_parser = PossibleValuesParser::new(["double", "quad"])
            .map(|s| if s == "double" { Mode::Double } else { Mode::Quad }))]
        mode: Mode,
    },

    /// Search by witch-hut geometry or use --mode general with target filters.
    Search {
        /// Number of seeds to scan. Defaults to 10,000 for estimated spawn or general mode.
        #[arg(default_value_t = DEFAULT_COUNT, default_value_if("estimated_spawn", "true", "10000"), default_value_if("mode", "general", "10000"))]
        count: i64,

        /// First seed in the scanned interval.
        #[arg(long, default_value_t = 0)]
        start_seed: i64,

        /// Number of Rayon worker threads.
        #[arg(long, default_value_t = default_threads(), value_parser = parse_threads)]
        threads: usize,

        /// Search mode. General requires at least one target condition.
        #[arg(long, value_enum, default_value_t = Mode::Double)]
        mode: Mode,

        /// Java Overworld profile (1.21.1, 1.21.4, 1.21.5 for 1.21.5-26.1.2, 26.2, 26.3, or 26.4 for 26.4-26.4.1).
        #[arg(long, default_value_t = JavaVersion::default())]
        java_version: JavaVersion,

        #[command(flatten)]
        area: SearchAreaArgs,
    },

    /// Start the local web app and HTTP API.
    Serve {
        /// Port for the local API server.
        #[arg(long, default_value_t = 7878)]
        port: u16,
        /// Number of threads in the global Rayon pool.
        #[arg(long, default_value_t = default_threads(), value_parser = parse_threads)]
        threads: usize,
    },
}

#[derive(Args, Debug)]
pub struct SearchAreaArgs {
    /// Ordered JSON condition array (maximum 4096 percent-encoded bytes).
    /// Overworld terrain rows use height or elevation (min_y, max_y) and flatness (max_spread).
    /// Elevation and flatness require a radius of 4-128 blocks.
    /// Patch and island areas use units of 256 blocks at Y=64.
    /// Fixed-footprint farms use "afk_farm" (2-4 starts, radius 16-4096, afk_radius 24-128, Overworld-only).
    /// Slime chunk clusters use kind "slime_cluster" (minimum 1-64, radius 16-512, cluster_radius 16-128, Overworld-only).
    /// Example: [{"kind":"patch","scope":"nearby","radius":64,"biomes":["forest"],"minimum":4},{"kind":"island","minimum":1,"maximum":30}]
    /// For a patch at the target, use scope "target" and omit radius.
    #[arg(long)]
    pub conditions_v1: Option<String>,
    /// Target each seed's estimated Overworld spawn using climate data.
    #[arg(long, conflicts_with_all = ["target_x", "target_z", "target_dimension"])]
    estimated_spawn: bool,

    /// Target X block coordinate. Defaults to 0 with target Z omitted.
    #[arg(long, requires = "target_z", allow_negative_numbers = true)]
    target_x: Option<f64>,

    /// Target Z block coordinate. Defaults to 0 with target X omitted.
    #[arg(long, requires = "target_x", allow_negative_numbers = true)]
    target_z: Option<f64>,

    /// Coordinate dimension for a custom target (overworld or nether).
    /// Nether coordinates are multiplied by 8 for the Overworld search.
    #[arg(long, requires_all = ["target_x", "target_z"])]
    target_dimension: Option<CoordinateDimension>,

    /// Maximum horizontal AFK distance from the target in Overworld blocks (default 512).
    #[arg(long)]
    spawn_radius: Option<f64>,

    /// Maximum AFK distance to each hut in Overworld blocks (default 128).
    #[arg(long)]
    hut_radius: Option<f64>,

    /// Canonical Overworld biome name at the AFK spot, sampled at Y=64.
    #[arg(long)]
    center_biome: Option<String>,

    /// Canonical biome name at the evaluated Overworld target, sampled at Y=64.
    /// Applies independently of --center-biome.
    #[arg(long)]
    target_biome: Option<String>,

    /// Canonical Overworld biome required within the nearby radius at Y=64.
    #[arg(long, requires = "nearby_biome_radius")]
    nearby_biome: Option<String>,

    /// Nearby biome radius in whole Overworld blocks (1–128).
    #[arg(long, requires = "nearby_biome")]
    nearby_biome_radius: Option<u16>,

    /// Minimum number of biome-confirmed Overworld villages within --village-radius (1–256).
    #[arg(long, requires = "village_radius")]
    min_villages: Option<u16>,

    /// Overworld village search radius in whole Overworld blocks (1–4096).
    #[arg(long, requires = "min_villages")]
    village_radius: Option<u16>,

    /// Verified structure type.
    #[arg(long, requires_all = ["min_structures", "structure_radius"])]
    structure: Option<String>,

    /// Minimum number of confirmed starts for --structure within --structure-radius (1–256).
    #[arg(long, requires_all = ["structure", "structure_radius"])]
    min_structures: Option<u16>,

    /// Structure search radius in blocks of its dimension (1–4096).
    #[arg(long, requires_all = ["structure", "min_structures"])]
    structure_radius: Option<u16>,

    /// Verified structure type for a cluster search.
    #[arg(long, requires_all = ["cluster_count", "cluster_radius", "cluster_search_radius"])]
    cluster_structure: Option<String>,

    /// Minimum number of confirmed starts in the structure cluster (2–32).
    #[arg(long, requires_all = ["cluster_structure", "cluster_radius", "cluster_search_radius"])]
    cluster_count: Option<u16>,

    /// Maximum enclosing horizontal radius of the structure cluster in whole blocks of the structure's dimension (1–4096).
    #[arg(long, requires_all = ["cluster_structure", "cluster_count", "cluster_search_radius"])]
    cluster_radius: Option<u16>,

    /// Search radius around the target containing the clustered structures in whole blocks of the structure's dimension (1–4096).
    #[arg(long, requires_all = ["cluster_structure", "cluster_count", "cluster_radius"])]
    cluster_search_radius: Option<u16>,

    /// Minimum number of distinct Overworld biomes within --biome-diversity-radius at Y=64 (2–32).
    #[arg(long, requires = "biome_diversity_radius")]
    min_biomes: Option<u16>,

    /// Biome diversity radius in whole Overworld blocks (1–128).
    #[arg(long, requires = "min_biomes")]
    biome_diversity_radius: Option<u16>,
}

pub enum SearchRecipe {
    General(GeneralRecipe),
    Fixed {
        recipe: HutSearchRecipe,
        nether_target: Option<(f64, f64)>,
        target_biome: Option<CenterBiome>,
    },
    EstimatedSpawn(EstimatedSpawnRecipe),
}

impl SearchAreaArgs {
    pub fn recipe(
        self,
        version: JavaVersion,
        mode: Mode,
    ) -> Result<(SearchRecipe, SearchFilters), &'static str> {
        const INVALID_AREA: &str =
            "search area must fit within signed 32-bit block coordinates and use positive radii";

        let input_target = (self.target_x.unwrap_or(0.0), self.target_z.unwrap_or(0.0));
        let dimension = self
            .target_dimension
            .unwrap_or(CoordinateDimension::Overworld);
        let target = dimension.project_to_overworld(input_target);
        if mode == Mode::General
            && (self.spawn_radius.is_some()
                || self.hut_radius.is_some()
                || self.center_biome.is_some())
        {
            return Err(
                "general searches cannot use --spawn-radius, --hut-radius or --center-biome",
            );
        }
        let spawn_radius = self
            .spawn_radius
            .unwrap_or(DOUBLE_HUT_CONDITION.max_spawn_dist);
        let hut_radius = self
            .hut_radius
            .unwrap_or(DOUBLE_HUT_CONDITION.max_afk_radius);
        let mut spawn_recipe = EstimatedSpawnRecipe {
            target_radius: spawn_radius,
            hut_radius,
            center_biome: None,
            target_biome: None,
        };
        let supported = if self.estimated_spawn {
            spawn_recipe.is_supported()
        } else {
            supports_search_area(target, spawn_radius, hut_radius)
        };
        if mode != Mode::General && !supported {
            return Err(INVALID_AREA);
        }

        let center_biome = self
            .center_biome
            .as_deref()
            .map(|name| CenterBiome::parse_for_java_version(name, version))
            .transpose()
            .map_err(|_| "expected an Overworld biome name for the selected Java version")?;
        let target_biome = self
            .target_biome
            .as_deref()
            .map(|name| CenterBiome::parse_for_java_version(name, version))
            .transpose()
            .map_err(|_| {
                "--target-biome requires an Overworld biome name for the selected Java version"
            })?;
        let nearby_biome = match (self.nearby_biome, self.nearby_biome_radius) {
            (None, None) => None,
            (Some(name), Some(radius)) => {
                let biome = CenterBiome::parse_for_java_version(&name, version).map_err(|_| {
                    "--nearby-biome requires an Overworld biome name for the selected Java version"
                })?;
                let filter = NearbyBiomeFilter::new(biome, radius)
                    .ok_or("--nearby-biome-radius must be a whole number from 1 to 128")?;
                if !self.estimated_spawn && !filter.supports_target(target) {
                    return Err("nearby biome search area is out of bounds");
                }
                Some(filter)
            }
            _ => return Err("--nearby-biome and --nearby-biome-radius must be used together"),
        };
        let village_count = match (self.min_villages, self.village_radius) {
            (None, None) => None,
            (Some(min_count), Some(radius)) => {
                if !(1..=VillageCountFilter::MAX_MIN_COUNT).contains(&min_count) {
                    return Err("--min-villages must be a whole number from 1 to 256");
                }
                let filter = VillageCountFilter::new(min_count, radius)
                    .ok_or("--village-radius must be a whole number from 1 to 4096")?;
                if !self.estimated_spawn && !filter.supports_target(target) {
                    return Err("village search area is out of bounds");
                }
                Some(filter)
            }
            _ => return Err("--min-villages and --village-radius must be used together"),
        };
        let structure_count =
            match (self.structure, self.min_structures, self.structure_radius) {
                (None, None, None) => None,
                (Some(name), Some(min_count), Some(radius)) => {
                    let structure: OverworldStructure = name
                        .parse()
                        .map_err(|_| "--structure must name a verified structure")?;
                    if !(1..=StructureCountFilter::MAX_MIN_COUNT).contains(&min_count) {
                        return Err("--min-structures must be a whole number from 1 to 256");
                    }
                    let filter = StructureCountFilter::new(structure, min_count, radius)
                        .ok_or("--structure-radius must be a whole number from 1 to 4096")?;
                    if !self.estimated_spawn
                        && !filter.supports_target(structure.dimension().target(target))
                    {
                        return Err("structure search area is out of bounds");
                    }
                    Some(filter)
                }
                _ => return Err(
                    "--structure, --min-structures, and --structure-radius must be used together",
                ),
            };
        let structure_cluster = match (
            self.cluster_structure,
            self.cluster_count,
            self.cluster_radius,
            self.cluster_search_radius,
        ) {
            (None, None, None, None) => None,
            (Some(name), Some(min_count), Some(cluster_radius), Some(search_radius)) => {
                let structure: OverworldStructure = name.parse().map_err(|_| {
                    "--cluster-structure must name a verified structure"
                })?;
                if !(StructureClusterFilter::MIN_COUNT..=StructureClusterFilter::MAX_COUNT)
                    .contains(&min_count)
                {
                    return Err("--cluster-count must be a whole number from 2 to 32");
                }
                if !(1..=StructureClusterFilter::MAX_RADIUS).contains(&cluster_radius) {
                    return Err("--cluster-radius must be a whole number from 1 to 4096");
                }
                let filter = StructureClusterFilter::new(
                    structure,
                    min_count,
                    cluster_radius,
                    search_radius,
                )
                .ok_or("--cluster-search-radius must be a whole number from 1 to 4096")?;
                if !self.estimated_spawn && !filter.supports_target(structure.dimension().target(target)) {
                    return Err("structure cluster search area is out of bounds");
                }
                Some(filter)
            }
            _ => {
                return Err(
                    "--cluster-structure, --cluster-count, --cluster-radius, and --cluster-search-radius must be used together",
                )
            }
        };
        let biome_diversity = match (self.min_biomes, self.biome_diversity_radius) {
            (None, None) => None,
            (Some(min_biomes), Some(radius)) => {
                if !(BiomeDiversityFilter::MIN_BIOMES..=BiomeDiversityFilter::MAX_BIOMES)
                    .contains(&min_biomes)
                {
                    return Err("--min-biomes must be a whole number from 2 to 32");
                }
                let filter = BiomeDiversityFilter::new(min_biomes, radius)
                    .ok_or("--biome-diversity-radius must be a whole number from 1 to 128")?;
                if !self.estimated_spawn && !filter.supports_target(target) {
                    return Err("biome diversity search area is out of bounds");
                }
                Some(filter)
            }
            _ => return Err("--min-biomes and --biome-diversity-radius must be used together"),
        };
        let filters = SearchFilters {
            nearby_biome,
            village_count,
            structure_count,
            structure_cluster,
            biome_diversity,
        };
        let recipe = if mode == Mode::General {
            let recipe = GeneralRecipe {
                target: (!self.estimated_spawn).then_some(target),
                target_biome,
            };
            if self.conditions_v1.is_none() && !recipe.is_supported(filters.clone()) {
                return Err("general searches require a valid target and at least one biome or structure condition");
            }
            SearchRecipe::General(recipe)
        } else if self.estimated_spawn {
            spawn_recipe.center_biome = center_biome;
            spawn_recipe.target_biome = target_biome;
            SearchRecipe::EstimatedSpawn(spawn_recipe)
        } else {
            SearchRecipe::Fixed {
                recipe: HutSearchRecipe {
                    target,
                    target_radius: spawn_radius,
                    hut_radius,
                    center_biome,
                },
                nether_target: matches!(dimension, CoordinateDimension::Nether)
                    .then_some(input_target),
                target_biome,
            }
        };
        Ok((recipe, filters))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn general_mode_requires_filters_and_rejects_explicit_hut_defaults() {
        for (extra, valid) in [
            (&[][..], false),
            (&["--target-biome", "swamp"], true),
            (&["--target-biome", "swamp", "--hut-radius", "128"], false),
            (&["--target-biome", "swamp", "--spawn-radius", "512"], false),
            (
                &["--target-biome", "swamp", "--center-biome", "swamp"],
                false,
            ),
            (
                &[
                    "--estimated-spawn",
                    "--min-villages",
                    "1",
                    "--village-radius",
                    "1024",
                ],
                true,
            ),
        ] {
            let cli = Cli::try_parse_from(
                ["mc", "search", "--mode", "general"]
                    .into_iter()
                    .chain(extra.iter().copied()),
            )
            .unwrap();
            let Command::Search {
                area,
                count,
                mode,
                java_version,
                ..
            } = cli.command
            else {
                unreachable!()
            };
            assert_eq!(count, 10_000);
            assert_eq!(
                matches!(
                    area.recipe(java_version, mode),
                    Ok((SearchRecipe::General(_), _))
                ),
                valid,
                "{extra:?}"
            );
        }
    }

    #[test]
    fn nearby_biome_cli_validates_the_pair_profile_and_area() {
        for (args, valid) in [
            (
                &["--nearby-biome", "plains", "--nearby-biome-radius", "85"][..],
                true,
            ),
            (&["--nearby-biome", "plains"][..], false),
            (&["--nearby-biome-radius", "85"][..], false),
            (
                &["--nearby-biome", "", "--nearby-biome-radius", "85"][..],
                false,
            ),
            (
                &["--nearby-biome", "plains", "--nearby-biome-radius", "0"][..],
                false,
            ),
            (
                &["--nearby-biome", "plains", "--nearby-biome-radius", "129"][..],
                false,
            ),
            (
                &["--nearby-biome", "plains", "--nearby-biome-radius", "84.5"][..],
                false,
            ),
            (
                &[
                    "--nearby-biome",
                    "pale_garden",
                    "--nearby-biome-radius",
                    "85",
                    "--java-version",
                    "1.21.1",
                ][..],
                false,
            ),
            (
                &[
                    "--nearby-biome",
                    "plains",
                    "--nearby-biome-radius",
                    "85",
                    "--target-x",
                    "-2147483640",
                    "--target-z",
                    "0",
                    "--spawn-radius",
                    "1",
                    "--hut-radius",
                    "1",
                ][..],
                false,
            ),
        ] {
            let parsed = Cli::try_parse_from(
                ["mc-seed-finder", "search"]
                    .into_iter()
                    .chain(args.iter().copied()),
            );
            let accepted = parsed.ok().is_some_and(|cli| {
                let Command::Search {
                    area, java_version, ..
                } = cli.command
                else {
                    panic!("expected Search")
                };
                area.recipe(java_version, Mode::Double).is_ok()
            });
            assert_eq!(accepted, valid, "{args:?}");
        }
    }

    #[test]
    fn target_biome_is_validated_for_the_selected_java_profile() {
        let args = [
            "mc-seed-finder",
            "search",
            "--estimated-spawn",
            "--center-biome",
            "forest",
            "--target-biome",
            "pale_garden",
            "--java-version",
        ];
        for (version, valid) in [("1.21.1", false), ("1.21.4", true)] {
            let cli = Cli::try_parse_from(args.into_iter().chain([version])).unwrap();
            let Command::Search {
                area, java_version, ..
            } = cli.command
            else {
                panic!("expected Search");
            };
            match (area.recipe(java_version, Mode::Double), valid) {
                (Ok((SearchRecipe::EstimatedSpawn(recipe), filters)), true)
                    if filters == SearchFilters::default() =>
                {
                    assert_eq!(recipe.center_biome, Some("forest".parse().unwrap()));
                    assert_eq!(recipe.target_biome, Some("pale_garden".parse().unwrap()));
                }
                (Err(error), false) => assert!(error.starts_with("--target-biome")),
                _ => panic!("unexpected recipe for Java {version}"),
            }
        }
    }

    #[test]
    fn projects_nether_targets_before_search_validation() {
        for (x, z, expected) in [
            ("500", "490", Some((4000.0, 3920.0))),
            ("-500.125", "0.25", Some((-4001.0, 2.0))),
            ("268435456", "0", None),
            ("NaN", "0", None),
        ] {
            let cli = Cli::try_parse_from([
                "mc-seed-finder",
                "search",
                "--target-dimension",
                "nether",
                "--target-x",
                x,
                "--target-z",
                z,
                "--spawn-radius",
                "16",
            ])
            .unwrap();
            let Command::Search {
                area, java_version, ..
            } = cli.command
            else {
                panic!("expected Search");
            };
            assert_eq!(
                area.recipe(java_version, Mode::Double)
                    .ok()
                    .map(|(recipe, _)| match recipe {
                        SearchRecipe::Fixed {
                            recipe,
                            nether_target,
                            ..
                        } => {
                            assert_eq!(
                                nether_target,
                                Some((x.parse().unwrap(), z.parse().unwrap()))
                            );
                            recipe.target
                        }
                        _ => panic!("expected fixed search target"),
                    }),
                expected
            );
        }
    }

    #[test]
    fn dimension_requires_coordinates_and_conflicts_with_estimated_spawn() {
        let args = ["mc-seed-finder", "search", "--target-dimension", "nether"];
        for coordinate in ["--target-x", "--target-z"] {
            let error = Cli::try_parse_from(args.into_iter().chain([coordinate, "0"])).unwrap_err();
            assert_eq!(
                error.kind(),
                clap::error::ErrorKind::MissingRequiredArgument
            );
        }
        let error = Cli::try_parse_from(args.into_iter().chain(["--estimated-spawn"])).unwrap_err();
        assert_eq!(error.kind(), clap::error::ErrorKind::ArgumentConflict);
    }

    #[test]
    fn estimated_spawn_search_uses_a_smaller_default_count() {
        for (args, expected_count) in [
            (vec!["--estimated-spawn"], 10_000),
            (vec!["--estimated-spawn", "42"], 42),
        ] {
            let cli =
                Cli::try_parse_from(["mc-seed-finder", "search"].into_iter().chain(args)).unwrap();
            let Command::Search {
                count,
                area,
                java_version,
                ..
            } = cli.command
            else {
                panic!("expected Search");
            };
            assert_eq!(count, expected_count);
            let (SearchRecipe::EstimatedSpawn(recipe), filters) =
                area.recipe(java_version, Mode::Double).unwrap()
            else {
                panic!("expected estimated-spawn search target");
            };
            assert_eq!(filters, SearchFilters::default());
            assert_eq!(recipe.target_radius, 512.0);
            assert_eq!(recipe.hut_radius, 128.0);
        }
    }

    #[test]
    fn estimated_spawn_conflicts_with_either_fixed_coordinate() {
        for coordinate in ["--target-x", "--target-z"] {
            let error = Cli::try_parse_from([
                "mc-seed-finder",
                "search",
                "--estimated-spawn",
                coordinate,
                "0",
            ])
            .unwrap_err();
            assert_eq!(error.kind(), clap::error::ErrorKind::ArgumentConflict);
        }
    }

    #[test]
    fn estimated_spawn_validates_the_recipe() {
        for radius in ["0", "NaN", "2147483647"] {
            let cli = Cli::parse_from([
                "mc-seed-finder",
                "search",
                "--estimated-spawn",
                "--spawn-radius",
                radius,
            ]);
            let Command::Search {
                area, java_version, ..
            } = cli.command
            else {
                panic!("expected Search");
            };
            assert!(area.recipe(java_version, Mode::Double).is_err());
        }
    }

    #[test]
    fn parses_custom_search_recipe() {
        let cli = Cli::parse_from([
            "mc-seed-finder",
            "search",
            "1",
            "--start-seed",
            "257",
            "--target-x",
            "-4000",
            "--target-z",
            "3920",
            "--spawn-radius",
            "16",
            "--hut-radius",
            "128",
            "--center-biome",
            "swamp",
        ]);
        let Command::Search {
            area, java_version, ..
        } = cli.command
        else {
            panic!("expected Search");
        };
        let (
            SearchRecipe::Fixed {
                recipe,
                nether_target: None,
                ..
            },
            filters,
        ) = area.recipe(java_version, Mode::Double).unwrap()
        else {
            panic!("expected fixed search target");
        };
        assert_eq!(filters, SearchFilters::default());
        assert_eq!(recipe.target, (-4000.0, 3920.0));
        assert_eq!(recipe.target_radius, 16.0);
        assert_eq!(recipe.hut_radius, 128.0);
        assert_eq!(recipe.center_biome, Some("swamp".parse().unwrap()));
    }

    #[test]
    fn defaults_match_readme() {
        let cli = Cli::parse_from(["mc-seed-finder", "search"]);
        match cli.command {
            Command::Search {
                count,
                start_seed,
                threads,
                mode,
                java_version,
                area,
            } => {
                assert_eq!(count, DEFAULT_COUNT);
                assert_eq!(start_seed, 0);
                assert_eq!(threads, default_threads());
                assert_eq!(mode, Mode::Double);
                assert_eq!(java_version, JavaVersion::V1_21_4);
                let (
                    SearchRecipe::Fixed {
                        recipe,
                        nether_target: None,
                        target_biome: None,
                    },
                    filters,
                ) = area.recipe(java_version, Mode::Double).unwrap()
                else {
                    panic!("expected fixed search target");
                };
                assert_eq!(filters, SearchFilters::default());
                assert_eq!(recipe.target, (0.0, 0.0));
                assert_eq!(recipe.target_radius, 512.0);
                assert_eq!(recipe.hut_radius, 128.0);
                assert_eq!(recipe.center_biome, None);
            }
            _ => panic!("expected Search"),
        }
    }

    #[test]
    fn parses_count_and_mode() {
        let cli = Cli::parse_from(["mc-seed-finder", "search", "300000000", "--mode", "quad"]);
        match cli.command {
            Command::Search {
                count,
                start_seed,
                threads,
                mode,
                ..
            } => {
                assert_eq!(count, 300_000_000);
                assert_eq!(start_seed, 0);
                assert_eq!(threads, default_threads());
                assert_eq!(mode, Mode::Quad);
            }
            _ => panic!("expected Search"),
        }
    }

    #[test]
    fn bench_parses_too() {
        let cli = Cli::parse_from(["mc-seed-finder", "bench", "50000000", "--mode", "double"]);
        match cli.command {
            Command::Bench {
                count,
                start_seed,
                threads,
                mode,
            } => {
                assert_eq!(count, 50_000_000);
                assert_eq!(start_seed, 0);
                assert_eq!(threads, default_threads());
                assert_eq!(mode, Mode::Double);
            }
            _ => panic!("expected Bench"),
        }
    }

    #[test]
    fn parses_start_seed_and_threads() {
        let cli = Cli::parse_from([
            "mc-seed-finder",
            "search",
            "3500000",
            "--start-seed",
            "1000000",
            "--threads",
            "16",
            "--mode",
            "quad",
        ]);
        match cli.command {
            Command::Search {
                count,
                start_seed,
                threads,
                mode,
                ..
            } => {
                assert_eq!(count, 3_500_000);
                assert_eq!(start_seed, 1_000_000);
                assert_eq!(threads, 16);
                assert_eq!(mode, Mode::Quad);
            }
            _ => panic!("expected Search"),
        }
    }
    #[test]
    fn village_count_cli_validates_the_pair_bounds_and_area() {
        for (args, valid) in [
            (
                &["--min-villages", "1", "--village-radius", "480"][..],
                true,
            ),
            (
                &["--min-villages", "256", "--village-radius", "4096"][..],
                true,
            ),
            (&["--min-villages", "1"][..], false),
            (&["--village-radius", "480"][..], false),
            (
                &["--min-villages", "0", "--village-radius", "480"][..],
                false,
            ),
            (
                &["--min-villages", "257", "--village-radius", "480"][..],
                false,
            ),
            (&["--min-villages", "1", "--village-radius", "0"][..], false),
            (
                &["--min-villages", "1", "--village-radius", "4097"][..],
                false,
            ),
            (
                &["--min-villages", "1", "--village-radius", "480.5"][..],
                false,
            ),
            (
                &[
                    "--min-villages",
                    "1",
                    "--village-radius",
                    "512",
                    "--target-x",
                    "2147483500",
                    "--target-z",
                    "0",
                    "--spawn-radius",
                    "1",
                    "--hut-radius",
                    "1",
                ][..],
                false,
            ),
        ] {
            let parsed = Cli::try_parse_from(
                ["mc-seed-finder", "search"]
                    .into_iter()
                    .chain(args.iter().copied()),
            );
            let accepted = parsed.ok().is_some_and(|cli| {
                let Command::Search {
                    area, java_version, ..
                } = cli.command
                else {
                    panic!("expected Search")
                };
                area.recipe(java_version, Mode::Double).is_ok()
            });
            assert_eq!(accepted, valid, "{args:?}");
        }
    }

    #[test]
    fn biome_diversity_cli_validates_the_pair_bounds_and_area() {
        for (args, valid) in [
            (
                &["--min-biomes", "2", "--biome-diversity-radius", "64"][..],
                true,
            ),
            (
                &["--min-biomes", "32", "--biome-diversity-radius", "128"][..],
                true,
            ),
            (&["--min-biomes", "2"][..], false),
            (&["--biome-diversity-radius", "64"][..], false),
            (
                &["--min-biomes", "1", "--biome-diversity-radius", "64"][..],
                false,
            ),
            (
                &["--min-biomes", "33", "--biome-diversity-radius", "64"][..],
                false,
            ),
            (
                &["--min-biomes", "2", "--biome-diversity-radius", "0"][..],
                false,
            ),
            (
                &["--min-biomes", "2", "--biome-diversity-radius", "129"][..],
                false,
            ),
            (
                &["--min-biomes", "2", "--biome-diversity-radius", "64.5"][..],
                false,
            ),
            (
                &[
                    "--min-biomes",
                    "2",
                    "--biome-diversity-radius",
                    "85",
                    "--target-x",
                    "-2147483640",
                    "--target-z",
                    "0",
                    "--spawn-radius",
                    "1",
                    "--hut-radius",
                    "1",
                ][..],
                false,
            ),
        ] {
            let parsed = Cli::try_parse_from(
                ["mc-seed-finder", "search"]
                    .into_iter()
                    .chain(args.iter().copied()),
            );
            let accepted = parsed.ok().is_some_and(|cli| {
                let Command::Search {
                    area, java_version, ..
                } = cli.command
                else {
                    panic!("expected Search")
                };
                area.recipe(java_version, Mode::Double).is_ok()
            });
            assert_eq!(accepted, valid, "{args:?}");
        }
    }

    #[test]
    fn structure_count_cli_validates_triple_types_bounds_and_area() {
        for (args, valid) in [
            (
                &[
                    "--structure",
                    "igloo",
                    "--min-structures",
                    "1",
                    "--structure-radius",
                    "1914",
                ][..],
                true,
            ),
            (
                &[
                    "--structure",
                    "pillager_outpost",
                    "--min-structures",
                    "256",
                    "--structure-radius",
                    "4096",
                ][..],
                true,
            ),
            (
                &[
                    "--structure",
                    "village",
                    "--min-structures",
                    "1",
                    "--structure-radius",
                    "480",
                    "--min-villages",
                    "1",
                    "--village-radius",
                    "480",
                ][..],
                true,
            ),
            (&["--structure", "igloo"][..], false),
            (
                &["--structure", "igloo", "--min-structures", "1"][..],
                false,
            ),
            (
                &[
                    "--structure",
                    "desert_pyramid",
                    "--min-structures",
                    "1",
                    "--structure-radius",
                    "1024",
                ][..],
                false,
            ),
            (
                &[
                    "--structure",
                    "jungle_pyramid",
                    "--min-structures",
                    "1",
                    "--structure-radius",
                    "1024",
                ][..],
                false,
            ),
            (
                &[
                    "--structure",
                    "igloo",
                    "--min-structures",
                    "0",
                    "--structure-radius",
                    "1024",
                ][..],
                false,
            ),
            (
                &[
                    "--structure",
                    "igloo",
                    "--min-structures",
                    "257",
                    "--structure-radius",
                    "1024",
                ][..],
                false,
            ),
            (
                &[
                    "--structure",
                    "igloo",
                    "--min-structures",
                    "1",
                    "--structure-radius",
                    "0",
                ][..],
                false,
            ),
            (
                &[
                    "--structure",
                    "igloo",
                    "--min-structures",
                    "1",
                    "--structure-radius",
                    "4097",
                ][..],
                false,
            ),
            (
                &[
                    "--structure",
                    "pillager_outpost",
                    "--min-structures",
                    "1",
                    "--structure-radius",
                    "1",
                    "--target-x",
                    "2147483136",
                    "--target-z",
                    "0",
                    "--spawn-radius",
                    "1",
                    "--hut-radius",
                    "1",
                ][..],
                false,
            ),
        ] {
            let parsed = Cli::try_parse_from(
                ["mc-seed-finder", "search"]
                    .into_iter()
                    .chain(args.iter().copied()),
            );
            let accepted = parsed.ok().is_some_and(|cli| {
                let Command::Search {
                    area, java_version, ..
                } = cli.command
                else {
                    panic!("expected Search")
                };
                area.recipe(java_version, Mode::Double).is_ok()
            });
            assert_eq!(accepted, valid, "{args:?}");
        }
    }

    #[test]
    fn structure_cluster_cli_validates_quadruple_types_bounds_and_area() {
        for (args, valid) in [
            (
                &[
                    "--cluster-structure",
                    "village",
                    "--cluster-count",
                    "2",
                    "--cluster-radius",
                    "273",
                    "--cluster-search-radius",
                    "1601",
                ][..],
                true,
            ),
            (
                &[
                    "--cluster-structure",
                    "pillager_outpost",
                    "--cluster-count",
                    "32",
                    "--cluster-radius",
                    "4096",
                    "--cluster-search-radius",
                    "4096",
                ][..],
                true,
            ),
            (&["--cluster-structure", "village"][..], false),
            (
                &[
                    "--cluster-structure",
                    "village",
                    "--cluster-count",
                    "2",
                    "--cluster-radius",
                    "273",
                ][..],
                false,
            ),
            (
                &[
                    "--cluster-structure",
                    "desert_pyramid",
                    "--cluster-count",
                    "2",
                    "--cluster-radius",
                    "273",
                    "--cluster-search-radius",
                    "1601",
                ][..],
                false,
            ),
            (
                &[
                    "--cluster-structure",
                    "village",
                    "--cluster-count",
                    "1",
                    "--cluster-radius",
                    "273",
                    "--cluster-search-radius",
                    "1601",
                ][..],
                false,
            ),
            (
                &[
                    "--cluster-structure",
                    "village",
                    "--cluster-count",
                    "33",
                    "--cluster-radius",
                    "273",
                    "--cluster-search-radius",
                    "1601",
                ][..],
                false,
            ),
            (
                &[
                    "--cluster-structure",
                    "village",
                    "--cluster-count",
                    "2",
                    "--cluster-radius",
                    "0",
                    "--cluster-search-radius",
                    "1601",
                ][..],
                false,
            ),
            (
                &[
                    "--cluster-structure",
                    "village",
                    "--cluster-count",
                    "2",
                    "--cluster-radius",
                    "273",
                    "--cluster-search-radius",
                    "4097",
                ][..],
                false,
            ),
            (
                &[
                    "--cluster-structure",
                    "pillager_outpost",
                    "--cluster-count",
                    "2",
                    "--cluster-radius",
                    "256",
                    "--cluster-search-radius",
                    "1",
                    "--target-x",
                    "2147483136",
                    "--target-z",
                    "0",
                    "--spawn-radius",
                    "1",
                    "--hut-radius",
                    "1",
                ][..],
                false,
            ),
        ] {
            let parsed = Cli::try_parse_from(
                ["mc-seed-finder", "search"]
                    .into_iter()
                    .chain(args.iter().copied()),
            );
            let accepted = parsed.ok().is_some_and(|cli| {
                let Command::Search {
                    area, java_version, ..
                } = cli.command
                else {
                    panic!("expected Search")
                };
                area.recipe(java_version, Mode::Double).is_ok()
            });
            assert_eq!(accepted, valid, "{args:?}");
        }
    }
}

fn parse_threads(value: &str) -> Result<usize, String> {
    let threads = value
        .parse::<usize>()
        .map_err(|_| "threads must be a positive integer".to_owned())?;
    if threads == 0 {
        return Err("threads must be greater than zero".to_owned());
    }
    Ok(threads)
}

fn default_threads() -> usize {
    std::thread::available_parallelism()
        .map(|count| count.get())
        .unwrap_or(1)
}
