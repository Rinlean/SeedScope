mod cli;

use clap::Parser;
use cli::{Cli, Command, Mode, SearchRecipe};
use mc_seed_finder::{
    find_confirmed_double_with_conditions, find_confirmed_quad_with_conditions, search,
    spawn::{
        find_confirmed_double_near_spawn_with_conditions,
        find_confirmed_quad_near_spawn_with_conditions,
    },
    DOUBLE_HUT_CONDITION, QUAD_HUT_CONDITION,
};
use std::time::{Duration, Instant};

fn main() {
    let cli = Cli::parse();
    match cli.command {
        Command::Bench {
            count,
            start_seed,
            threads,
            mode,
        } => {
            let last_seed = validate_interval(start_seed, count);
            configure_threads(threads);
            println!("Threads: {} (Rayon)", rayon::current_num_threads());
            println!(
                "Benchmarking Pass-1 (geometry only, no biome filter) over seeds {start_seed}..={last_seed} [{mode:?}]..."
            );
            let elapsed_secs;
            let match_count;
            match mode {
                Mode::General => unreachable!("bench accepts only hut modes"),
                Mode::Double => {
                    let r = search::scan_geometry_from(start_seed, count, |seed| {
                        DOUBLE_HUT_CONDITION.evaluate(seed)
                    });
                    elapsed_secs = r.elapsed.as_secs_f64();
                    match_count = r.matches.len();
                    println!("Done in {:.2?}", r.elapsed);
                }
                Mode::Quad => {
                    let r = search::scan_geometry_from(start_seed, count, |seed| {
                        QUAD_HUT_CONDITION.evaluate(seed)
                    });
                    elapsed_secs = r.elapsed.as_secs_f64();
                    match_count = r.matches.len();
                    println!("Done in {:.2?}", r.elapsed);
                }
            }
            println!(
                "Throughput: {:.2} Million seeds/sec",
                (count as f64 / elapsed_secs) / 1_000_000.0
            );
            println!("Pass-1 geometric matches: {match_count}");
        }
        Command::Search {
            count,
            start_seed,
            threads,
            mode,
            java_version,
            area,
        } => {
            let last_seed = validate_interval(start_seed, count);
            let conditions = area.conditions_v1.clone();
            let (mut recipe, filters) = area.recipe(java_version, mode).unwrap_or_else(|error| {
                eprintln!("error: {error}");
                std::process::exit(2);
            });
            let (target, legacy) = match &mut recipe {
                SearchRecipe::General(r) => (r.target, r.target_biome.take()),
                SearchRecipe::Fixed {
                    recipe,
                    target_biome,
                    ..
                } => (Some(recipe.target), *target_biome),
                SearchRecipe::EstimatedSpawn(r) => (None, r.target_biome.take()),
            };
            let rows = conditions
                .as_deref()
                .map_or_else(
                    || Ok(filters.clone().conditions(legacy)),
                    |json| {
                        if filters != Default::default() || legacy.is_some() {
                            return Err("cannot mix --conditions-v1 and legacy filters".to_string());
                        }
                        mc_seed_finder::parse_conditions_v1(json, java_version)
                    },
                )
                .and_then(|rows| {
                    mc_seed_finder::validate_conditions(
                        &rows,
                        target,
                        mode == Mode::General,
                        java_version,
                    )?;
                    Ok(rows)
                })
                .unwrap_or_else(|error| {
                    eprintln!("error: {error}");
                    std::process::exit(2)
                });
            if let Some(json) = conditions {
                println!("Conditions: {json}");
            }
            if let SearchRecipe::General(recipe) = recipe {
                configure_threads(threads);
                println!("Minecraft Java Edition {java_version} Overworld general search over seeds {start_seed}..={last_seed}");
                if recipe.target.is_none() {
                    println!("Using estimated Overworld spawn. Actual world spawn also depends on terrain.");
                }
                let started = Instant::now();
                let mut matched = 0;
                let mut scanned = 0;
                while scanned < count {
                    let batch = (count - scanned).min(10_000);
                    let hits = mc_seed_finder::find_general_with_conditions(
                        start_seed + scanned,
                        batch,
                        recipe,
                        java_version,
                        &rows,
                        None,
                    );
                    for hit in hits {
                        matched += 1_i64;
                        if matched <= 10 {
                            println!(
                                "Match #{matched}: seed {}  Target: X: {}, Z: {}",
                                hit.seed, hit.target.0, hit.target.1
                            );
                        }
                    }
                    scanned += batch;
                }
                println!(
                    "{matched} of {count} seeds matched in {:.2?}",
                    started.elapsed()
                );
                return;
            }
            let estimated_spawn = matches!(recipe, SearchRecipe::EstimatedSpawn(_));
            let center_biome = match &recipe {
                SearchRecipe::General(_) => unreachable!("handled above"),
                SearchRecipe::Fixed { recipe, .. } => recipe.center_biome,
                SearchRecipe::EstimatedSpawn(recipe) => recipe.center_biome,
            };
            let biome_requirements = match (center_biome.is_some(), legacy.is_some()) {
                (true, true) => " and match the required Overworld target and AFK center biomes",
                (true, false) => " and match the required AFK center biome",
                (false, true) => " and match the required Overworld target biome",
                (false, false) => "",
            };
            let mut extras = Vec::new();
            if filters.nearby_biome.is_some() {
                extras.push("nearby biome");
            }
            if filters.village_count.is_some() {
                extras.push("Overworld village count");
            }
            if filters.structure_count.is_some() {
                extras.push("Overworld structure count");
            }
            if filters.structure_cluster.is_some() {
                extras.push("Overworld structure cluster");
            }
            if filters.biome_diversity.is_some() {
                extras.push("biome diversity");
            }
            let extra_requirements = if extras.is_empty() {
                String::new()
            } else {
                format!(
                    " and meet the {} condition{}",
                    extras.join(" and "),
                    if extras.len() == 1 { "" } else { "s" }
                )
            };
            configure_threads(threads);
            println!("Threads: {} (Rayon)", rayon::current_num_threads());
            println!("Minecraft Java Edition {java_version} Overworld");
            if let SearchRecipe::Fixed {
                recipe,
                nether_target: Some((x, z)),
                ..
            } = &recipe
            {
                let (overworld_x, overworld_z) = recipe.target;
                println!("Nether input: X: {x}, Z: {z}");
                println!("Overworld search target: X: {overworld_x}, Z: {overworld_z}");
                println!("Search radii are measured in Overworld blocks.");
            }
            if estimated_spawn {
                println!("Estimated spawn uses Overworld climate and snaps to chunk centers. Actual world spawn also depends on terrain.");
                println!("Pass 1: scanning seeds {start_seed}..={last_seed} for {mode:?} hut clusters with a widened origin-centered geometry prefilter...");
            } else {
                println!("Pass 1: scanning seeds {start_seed}..={last_seed} for geometry-only {mode:?} hut clusters...");
            }
            let total_start = Instant::now();
            let print_summary = |candidates, matches, scanned, elapsed| {
                print_pass1_summary(candidates, scanned, elapsed);
                let pass2 = if estimated_spawn {
                    "spawn estimation and biome validation"
                } else {
                    "biome validation"
                };
                print_total_summary(total_start.elapsed(), elapsed, count, pass2);
                if estimated_spawn {
                    println!("\n=== CONFIRMED (geometry + real biome check) ===\n{matches} of {candidates} prefiltered seeds qualify around their estimated spawn and have actual swamp at every hut{biome_requirements}{extra_requirements}.");
                } else {
                    println!("\n=== CONFIRMED (geometry + real biome check) ===\n{matches} of {candidates} candidates are actual swamp at every hut{biome_requirements}{extra_requirements}.");
                }
            };
            match (mode, recipe) {
                (Mode::General, _) | (_, SearchRecipe::General(_)) => {
                    unreachable!("validated hut search")
                }
                (Mode::Double, SearchRecipe::Fixed { recipe, .. }) => {
                    let (pass1, confirmed) = find_confirmed_double_with_conditions(
                        start_seed,
                        count,
                        recipe,
                        java_version,
                        &rows,
                        None,
                    );
                    print_summary(
                        pass1.matches.len(),
                        confirmed.len(),
                        pass1.seeds_scanned,
                        pass1.elapsed,
                    );
                    for (i, m) in confirmed.iter().take(10).enumerate() {
                        print_match(i, m.seed, None, (m.afk_x, m.afk_z), &m.hut_coords());
                    }
                }
                (Mode::Quad, SearchRecipe::Fixed { recipe, .. }) => {
                    let (pass1, confirmed) = find_confirmed_quad_with_conditions(
                        start_seed,
                        count,
                        recipe,
                        java_version,
                        &rows,
                        None,
                    );
                    print_summary(
                        pass1.matches.len(),
                        confirmed.len(),
                        pass1.seeds_scanned,
                        pass1.elapsed,
                    );
                    for (i, m) in confirmed.iter().take(10).enumerate() {
                        print_match(i, m.seed, None, (m.afk_x, m.afk_z), &m.huts);
                    }
                }
                (Mode::Double, SearchRecipe::EstimatedSpawn(recipe)) => {
                    let (pass1, confirmed) = find_confirmed_double_near_spawn_with_conditions(
                        start_seed,
                        count,
                        recipe,
                        java_version,
                        &rows,
                        None,
                    );
                    print_summary(
                        pass1.matches.len(),
                        confirmed.len(),
                        pass1.seeds_scanned,
                        pass1.elapsed,
                    );
                    for (i, m) in confirmed.iter().take(10).enumerate() {
                        let hit = &m.hit;
                        print_match(
                            i,
                            hit.seed,
                            Some(m.target),
                            (hit.afk_x, hit.afk_z),
                            &hit.hut_coords(),
                        );
                    }
                }
                (Mode::Quad, SearchRecipe::EstimatedSpawn(recipe)) => {
                    let (pass1, confirmed) = find_confirmed_quad_near_spawn_with_conditions(
                        start_seed,
                        count,
                        recipe,
                        java_version,
                        &rows,
                        None,
                    );
                    print_summary(
                        pass1.matches.len(),
                        confirmed.len(),
                        pass1.seeds_scanned,
                        pass1.elapsed,
                    );
                    for (i, m) in confirmed.iter().take(10).enumerate() {
                        let hit = &m.hit;
                        print_match(
                            i,
                            hit.seed,
                            Some(m.target),
                            (hit.afk_x, hit.afk_z),
                            &hit.huts,
                        );
                    }
                }
            }
        }
        Command::Serve { port, threads } => {
            configure_threads(threads);
            if let Err(error) = mc_seed_finder::server::run(port) {
                eprintln!("error: {error}");
                std::process::exit(1);
            }
        }
    }
}

fn print_match(
    index: usize,
    seed: i64,
    estimated_spawn: Option<(i32, i32)>,
    (afk_x, afk_z): (f64, f64),
    huts: &[(f64, f64)],
) {
    println!("\nMatch #{}: seed {seed}", index + 1);
    if let Some((x, z)) = estimated_spawn {
        println!("  Estimated spawn: X: {x}, Z: {z}");
    }
    println!("  AFK spot : X: {afk_x:.1}, Z: {afk_z:.1}");
    for (i, (x, z)) in huts.iter().enumerate() {
        println!("  Hut {}    : X: {x:.1}, Z: {z:.1}", i + 1);
    }
}

fn print_pass1_summary(match_count: usize, seeds_scanned: i64, elapsed: Duration) {
    println!(
        "Pass 1 done in {:.2?}: {} geometric candidates ({:.0} seeds/sec)",
        elapsed,
        match_count,
        seeds_scanned as f64 / elapsed.as_secs_f64()
    );
}

fn print_total_summary(total: Duration, pass1: Duration, seeds_scanned: i64, pass2_label: &str) {
    let pass2 = total.saturating_sub(pass1);
    println!("Pass 2 {pass2_label}: {:.2?}", pass2);
    println!(
        "Total end-to-end: {:.2?} ({:.0} seeds/sec)",
        total,
        seeds_scanned as f64 / total.as_secs_f64()
    );
}

fn validate_interval(start_seed: i64, count: i64) -> i64 {
    if count <= 0 {
        eprintln!("error: count must be greater than zero");
        std::process::exit(2);
    }

    search::last_seed(start_seed, count).unwrap_or_else(|| {
        eprintln!("error: last seed exceeds the supported i64 range");
        std::process::exit(2);
    })
}

fn configure_threads(threads: usize) {
    rayon::ThreadPoolBuilder::new()
        .num_threads(threads)
        .build_global()
        .unwrap_or_else(|error| {
            eprintln!("error: could not configure Rayon with {threads} threads: {error}");
            std::process::exit(2);
        });
}
