#[path = "../../src/biome/mod.rs"]
mod biome;
#[path = "../../src/conditions/mod.rs"]
mod conditions;
#[path = "../../src/placement/mod.rs"]
mod placement;
#[path = "../../src/rng/mod.rs"]
mod rng;
#[path = "../../src/structures/mod.rs"]
mod structures;

type Row = [i64; 7];

fn confirmed_matches(start: i64, count: u32) -> Vec<Row> {
    let condition = conditions::DoubleHutCondition {
        max_spawn_dist: 512.0,
        max_afk_radius: 128.0,
    };
    let mut oracle = biome::BiomeOracle::new();
    let mut confirmed = Vec::new();
    let end = start.checked_add(i64::from(count)).expect("seed range overflow");
    for seed in start..end {
        if let Some(hit) = condition.evaluate(seed) {
            if oracle.check_all_swamp(seed, &hit.hut_coords()) {
                confirmed.push([
                    seed, hit.afk_x as i64, hit.afk_z as i64,
                    hit.hut1.0 as i64, hit.hut1.1 as i64,
                    hit.hut2.0 as i64, hit.hut2.1 as i64,
                ]);
            }
        }
    }
    confirmed
}

#[cfg(target_arch = "wasm32")]
#[no_mangle]
pub extern "C" fn search(start: i64, count: u32) -> *mut Vec<Row> {
    Box::into_raw(Box::new(confirmed_matches(start, count)))
}

#[cfg(target_arch = "wasm32")]
#[no_mangle]
pub unsafe extern "C" fn result_data(result: *const Vec<Row>) -> *const Row {
    unsafe { (*result).as_ptr() }
}

#[cfg(target_arch = "wasm32")]
#[no_mangle]
pub unsafe extern "C" fn result_count(result: *const Vec<Row>) -> usize {
    unsafe { (*result).len() }
}

#[cfg(target_arch = "wasm32")]
#[no_mangle]
pub unsafe extern "C" fn free_result(result: *mut Vec<Row>) {
    drop(unsafe { Box::from_raw(result) });
}

#[cfg(not(target_arch = "wasm32"))]
fn main() {
    let mut args = std::env::args().skip(1);
    let start = args.next().expect("start seed").parse().expect("invalid start seed");
    let count = args.next().expect("seed count").parse().expect("invalid seed count");
    let timer = std::time::Instant::now();
    let matches = confirmed_matches(start, count);
    eprintln!("search_ms={}", timer.elapsed().as_secs_f64() * 1000.0);
    for row in matches {
        println!("{},{},{},{},{},{},{}", row[0], row[1], row[2], row[3], row[4], row[5], row[6]);
    }
}
