//! Parallel loop over candidate seeds. Depends on `conditions`. Generic
//! over the match type so both DoubleHutMatch and QuadHutMatch (or any
//! future condition) reuse the same Pass-1 scan. Callers still own the
//! biome-confirmation step.

#[cfg(all(feature = "native", not(target_arch = "wasm32")))]
use rayon::prelude::*;
use std::time::Duration;
#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;

#[derive(Debug)]
pub struct Pass1Result<M> {
    pub matches: Vec<M>,
    pub seeds_scanned: i64,
    pub elapsed: Duration,
}

impl<M> Pass1Result<M> {
    /// Throughput for this scan, in seeds/sec — what `bench` reports.
    pub fn seeds_per_second(&self) -> f64 {
        self.seeds_scanned as f64 / self.elapsed.as_secs_f64()
    }
}

/// Pass 1: geometry-only scan across `0..count`, fully parallel. `evaluate`
/// is whatever condition's `.evaluate()` method you're scanning with, e.g.
/// `|seed| DOUBLE_HUT_CONDITION.evaluate(seed)`. No biome filtering here —
/// see `biome::BiomeOracle` for that, run by the caller only against the
/// (much smaller) set of matches this returns.
///
/// Deliberately does not report progress mid-scan: a shared counter
/// touched from every parallel iteration would add cross-thread
/// contention across potentially a billion iterations, directly hurting
/// the throughput `bench` exists to measure. Run `bench` on a smaller
/// count first to estimate how long a full run will take instead.
pub fn scan_geometry<M, F>(count: i64, evaluate: F) -> Pass1Result<M>
where
    M: Send,
    F: Fn(i64) -> Option<M> + Sync + Send,
{
    scan_geometry_from(0, count, evaluate)
}

/// Returns the last included seed for a positive, representable interval.
pub fn last_seed(start_seed: i64, count: i64) -> Option<i64> {
    if count <= 0 {
        return None;
    }
    i64::try_from(i128::from(start_seed) + i128::from(count) - 1).ok()
}

/// Pass 1 scans `count` seeds starting at `start_seed`.
pub fn scan_geometry_from<M, F>(start_seed: i64, count: i64, evaluate: F) -> Pass1Result<M>
where
    M: Send,
    F: Fn(i64) -> Option<M> + Sync + Send,
{
    assert!(
        count == 0 || last_seed(start_seed, count).is_some(),
        "invalid seed interval"
    );

    #[cfg(not(target_arch = "wasm32"))]
    let time = Instant::now();
    #[cfg(all(feature = "native", not(target_arch = "wasm32")))]
    let matches: Vec<M> = (0..count)
        .into_par_iter()
        .filter_map(|offset| evaluate(start_seed + offset))
        .collect();
    #[cfg(any(not(feature = "native"), target_arch = "wasm32"))]
    let matches: Vec<M> = (0..count)
        .filter_map(|offset| evaluate(start_seed + offset))
        .collect();
    #[cfg(not(target_arch = "wasm32"))]
    let elapsed = time.elapsed();
    #[cfg(target_arch = "wasm32")]
    let elapsed = Duration::ZERO;
    Pass1Result {
        matches,
        seeds_scanned: count,
        elapsed,
    }
}

/// Run the same scan in a pool dedicated to one API request.
pub fn scan_geometry_from_with_threads<M, F>(
    start_seed: i64,
    count: i64,
    threads: usize,
    evaluate: F,
) -> Pass1Result<M>
where
    M: Send,
    F: Fn(i64) -> Option<M> + Sync + Send,
{
    with_search_threads(Some(threads), || {
        scan_geometry_from(start_seed, count, evaluate)
    })
}

#[cfg(all(feature = "native", not(target_arch = "wasm32")))]
pub(crate) fn with_search_threads<T: Send>(
    threads: Option<usize>,
    search: impl FnOnce() -> T + Send,
) -> T {
    match threads {
        Some(threads) => rayon::ThreadPoolBuilder::new()
            .num_threads(threads.max(1))
            .build()
            .expect("thread count must be valid")
            .install(search),
        None => search(),
    }
}

#[cfg(any(not(feature = "native"), target_arch = "wasm32"))]
pub(crate) fn with_search_threads<T: Send>(
    _threads: Option<usize>,
    search: impl FnOnce() -> T + Send,
) -> T {
    search()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_correctly_and_counts_scanned_seeds() {
        // Simple stand-in condition: match every seed divisible by 7.
        let result = scan_geometry(100, |seed| if seed % 7 == 0 { Some(seed) } else { None });

        assert_eq!(result.seeds_scanned, 100);
        assert_eq!(
            result.matches,
            vec![0, 7, 14, 21, 28, 35, 42, 49, 56, 63, 70, 77, 84, 91, 98]
        );
    }

    #[test]
    fn zero_count_returns_no_matches() {
        let result = scan_geometry(0, |seed| Some(seed));
        assert!(result.matches.is_empty());
        assert_eq!(result.seeds_scanned, 0);
    }

    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn seeds_per_second_is_computed_from_elapsed_time() {
        let result = scan_geometry(1000, |seed| if seed % 2 == 0 { Some(seed) } else { None });
        // Just confirms the math runs and produces a sane positive value —
        // exact timing isn't asserted since that would make this test flaky.
        assert!(result.seeds_per_second() > 0.0);
    }
    #[test]
    fn scans_inclusive_signed_limits() {
        for endpoint in [i64::MIN, i64::MAX] {
            let scan = scan_geometry_from(endpoint, 1, Some);
            assert_eq!(scan.matches, [endpoint]);
            assert_eq!(scan.seeds_scanned, 1);
        }
        let scan = scan_geometry_from(i64::MAX - 2, 3, Some);
        assert_eq!(scan.matches, [i64::MAX - 2, i64::MAX - 1, i64::MAX]);
    }
}
