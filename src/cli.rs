//! Command-line argument parsing for mc-seed-finder.
//!
//! Usage (from README):
//!   mc-seed-finder bench [count] --mode <double|quad>
//!   mc-seed-finder search [count] --mode <double|quad>

use clap::{Args, Parser, Subcommand, ValueEnum};
use mc_seed_finder::{
    biome::CenterBiome, conditions::supports_search_area, HutSearchRecipe, DOUBLE_HUT_CONDITION,
};

/// Default number of seeds to scan when `count` is omitted.
const DEFAULT_COUNT: i64 = 10_000_000;

/// Which hut-cluster condition to search for.
#[derive(Copy, Clone, Debug, PartialEq, Eq, ValueEnum)]
pub enum Mode {
    /// Adjacent pair of swamp huts.
    Double,
    /// All four corners of a 2x2 block of swamp huts.
    Quad,
}

#[derive(Parser, Debug)]
#[command(
    name = "mc-seed-finder",
    about = "Searches Minecraft seeds for swamp-hut AFK farm clusters, \
             verified against real biome data.",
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
        #[arg(long, value_enum, default_value_t = Mode::Double)]
        mode: Mode,
    },

    /// Pass-1 geometry scan, then a real biome check (via cubiomes) on the
    /// survivors. Prints confirmed matches with block coordinates.
    Search {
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
        #[arg(long, value_enum, default_value_t = Mode::Double)]
        mode: Mode,

        #[command(flatten)]
        area: SearchAreaArgs,
    },

    /// Start the local HTTP API used by the web frontend.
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
    /// Target X block coordinate. Defaults to 0 with target Z omitted.
    #[arg(long, requires = "target_z", allow_negative_numbers = true)]
    target_x: Option<f64>,

    /// Target Z block coordinate. Defaults to 0 with target X omitted.
    #[arg(long, requires = "target_x", allow_negative_numbers = true)]
    target_z: Option<f64>,

    /// Maximum horizontal AFK distance from the target.
    #[arg(long, default_value_t = DOUBLE_HUT_CONDITION.max_spawn_dist)]
    spawn_radius: f64,

    /// Maximum horizontal distance from the AFK spot to each hut.
    #[arg(long, default_value_t = DOUBLE_HUT_CONDITION.max_afk_radius)]
    hut_radius: f64,

    /// Canonical Java 1.21.4 Overworld biome name at the AFK spot, sampled at Y=64.
    #[arg(long)]
    center_biome: Option<CenterBiome>,
}

impl SearchAreaArgs {
    pub fn recipe(self) -> Result<HutSearchRecipe, &'static str> {
        let target = (self.target_x.unwrap_or(0.0), self.target_z.unwrap_or(0.0));
        if !supports_search_area(target, self.spawn_radius, self.hut_radius) {
            return Err("search area must fit within signed 32-bit block coordinates and use positive radii");
        }

        Ok(HutSearchRecipe {
            target,
            target_radius: self.spawn_radius,
            hut_radius: self.hut_radius,
            center_biome: self.center_biome,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
        let Command::Search { area, .. } = cli.command else {
            panic!("expected Search");
        };
        let recipe = area.recipe().unwrap();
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
                area,
            } => {
                assert_eq!(count, DEFAULT_COUNT);
                assert_eq!(start_seed, 0);
                assert_eq!(threads, default_threads());
                assert_eq!(mode, Mode::Double);
                let recipe = area.recipe().unwrap();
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
