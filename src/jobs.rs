//! Native searches advanced one bounded batch at a time by the caller.

use crate::{
    biome::{CenterBiome, JavaVersion, NearbyBiomeFilter},
    conditions::{DoubleHutMatch, QuadHutMatch},
    find_confirmed_double_with_conditions, find_confirmed_quad_with_conditions,
    find_general_with_conditions,
    search::last_seed,
    spawn::{
        find_confirmed_double_near_spawn_with_conditions,
        find_confirmed_quad_near_spawn_with_conditions, EstimatedSpawnMatch, EstimatedSpawnRecipe,
    },
    GeneralMatch, GeneralRecipe, HutSearchRecipe, SearchFilters,
};
use std::fmt;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum JobMode {
    General,
    Double,
    Quad,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum JobError {
    InvalidRecipe,
    InvalidSeedInterval,
    InvalidBatchSize,
    InvalidEstimatedSpawnArea,
}

impl fmt::Display for JobError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::InvalidRecipe => "invalid filters or recipe for the search mode",
            Self::InvalidSeedInterval => {
                "seed count must be positive and the last seed must fit in i64"
            }
            Self::InvalidBatchSize => "batch size must be positive",
            Self::InvalidEstimatedSpawnArea => "estimated-spawn search area is out of bounds",
        })
    }
}

impl std::error::Error for JobError {}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct JobProgress {
    pub scanned: i64,
    pub total: i64,
    /// The first seed outside the completed batches, or `None` when finished.
    pub next_seed: Option<i64>,
}

impl JobProgress {
    pub fn is_complete(&self) -> bool {
        self.next_seed.is_none()
    }
}

#[derive(Debug)]
pub enum JobMatches {
    General(Vec<GeneralMatch>),
    Double(Vec<DoubleHutMatch>),
    Quad(Vec<QuadHutMatch>),
    SpawnDouble(Vec<EstimatedSpawnMatch<DoubleHutMatch>>),
    SpawnQuad(Vec<EstimatedSpawnMatch<QuadHutMatch>>),
}

#[derive(Clone, Copy, Debug)]
pub enum JobRecipe {
    General(GeneralRecipe),
    Fixed {
        recipe: HutSearchRecipe,
        target_biome: Option<CenterBiome>,
    },
    EstimatedSpawn(EstimatedSpawnRecipe),
}

#[derive(Debug)]
pub struct JobBatch {
    pub start_seed: i64,
    pub count: i64,
    pub matches: JobMatches,
    pub progress: JobProgress,
}

/// Keeps one recipe and seed interval for the whole search. Pause by keeping
/// this object between calls and resume with the next call to `run_next_batch`.
#[derive(Debug)]
pub struct SearchJob {
    recipe: JobRecipe,
    rows: Vec<crate::Condition>,
    version: JavaVersion,
    mode: JobMode,
    batch_size: i64,
    progress: JobProgress,
}

impl SearchJob {
    pub fn new(
        start_seed: i64,
        count: i64,
        batch_size: i64,
        recipe: HutSearchRecipe,
        mode: JobMode,
    ) -> Result<Self, JobError> {
        Self::new_for_java(
            start_seed,
            count,
            batch_size,
            recipe,
            mode,
            JavaVersion::default(),
        )
    }

    /// Keeps an explicit Java profile for every batch. Parse the optional
    /// center biome with `CenterBiome::parse_for_java_version` for this profile.
    pub fn new_for_java(
        start_seed: i64,
        count: i64,
        batch_size: i64,
        recipe: HutSearchRecipe,
        mode: JobMode,
        version: JavaVersion,
    ) -> Result<Self, JobError> {
        Self::new_with_recipe(
            start_seed,
            count,
            batch_size,
            JobRecipe::Fixed {
                recipe,
                target_biome: None,
            },
            None,
            mode,
            version,
        )
    }

    pub fn new_with_recipe(
        start_seed: i64,
        count: i64,
        batch_size: i64,
        recipe: JobRecipe,
        nearby_biome: Option<NearbyBiomeFilter>,
        mode: JobMode,
        version: JavaVersion,
    ) -> Result<Self, JobError> {
        Self::new_with_filters(
            start_seed,
            count,
            batch_size,
            recipe,
            SearchFilters {
                nearby_biome,
                ..SearchFilters::default()
            },
            mode,
            version,
        )
    }

    pub fn new_with_filters(
        start_seed: i64,
        count: i64,
        batch_size: i64,
        recipe: JobRecipe,
        filters: SearchFilters,
        mode: JobMode,
        version: JavaVersion,
    ) -> Result<Self, JobError> {
        let mut recipe = recipe;
        let rows = filters.conditions(recipe.take_target_biome());
        Self::new_with_conditions(start_seed, count, batch_size, recipe, rows, mode, version)
    }

    pub fn new_with_conditions(
        start_seed: i64,
        count: i64,
        batch_size: i64,
        mut recipe: JobRecipe,
        rows: Vec<crate::Condition>,
        mode: JobMode,
        version: JavaVersion,
    ) -> Result<Self, JobError> {
        last_seed(start_seed, count).ok_or(JobError::InvalidSeedInterval)?;
        if batch_size <= 0 {
            return Err(JobError::InvalidBatchSize);
        }
        if recipe.take_target_biome().is_some()
            || crate::validate_conditions(&rows, recipe.target(), mode == JobMode::General, version)
                .is_err()
        {
            return Err(JobError::InvalidRecipe);
        }
        match (mode, recipe) {
            (JobMode::General, JobRecipe::General(_)) => {}
            (JobMode::General, _) | (_, JobRecipe::General(_)) => {
                return Err(JobError::InvalidRecipe)
            }
            (_, JobRecipe::Fixed { recipe, .. })
                if !crate::conditions::fits_geometry(
                    recipe.target,
                    recipe.target_radius,
                    recipe.hut_radius,
                ) =>
            {
                return Err(JobError::InvalidRecipe)
            }
            (_, JobRecipe::EstimatedSpawn(recipe)) if !recipe.is_supported() => {
                return Err(JobError::InvalidEstimatedSpawnArea)
            }
            _ => {}
        }
        Ok(Self {
            recipe,
            rows,
            version,
            mode,
            batch_size,
            progress: JobProgress {
                scanned: 0,
                total: count,
                next_seed: Some(start_seed),
            },
        })
    }

    pub fn progress(&self) -> JobProgress {
        self.progress
    }

    /// Runs one batch and advances after evaluation returns.
    /// `threads` is passed to the recipe scan. A completed job returns `None`.
    pub fn run_next_batch(&mut self, threads: Option<usize>) -> Option<JobBatch> {
        let start_seed = self.progress.next_seed?;
        let count = self
            .batch_size
            .min(self.progress.total - self.progress.scanned);
        let matches = match (self.mode, self.recipe) {
            (JobMode::General, JobRecipe::General(recipe)) => {
                JobMatches::General(find_general_with_conditions(
                    start_seed,
                    count,
                    recipe,
                    self.version,
                    &self.rows,
                    threads,
                ))
            }
            (JobMode::General, _) | (_, JobRecipe::General(_)) => {
                unreachable!("validated search recipe")
            }
            (JobMode::Double, JobRecipe::Fixed { recipe, .. }) => {
                let (_, hits) = find_confirmed_double_with_conditions(
                    start_seed,
                    count,
                    recipe,
                    self.version,
                    &self.rows,
                    threads,
                );
                JobMatches::Double(hits)
            }
            (JobMode::Quad, JobRecipe::Fixed { recipe, .. }) => {
                let (_, hits) = find_confirmed_quad_with_conditions(
                    start_seed,
                    count,
                    recipe,
                    self.version,
                    &self.rows,
                    threads,
                );
                JobMatches::Quad(hits)
            }
            (JobMode::Double, JobRecipe::EstimatedSpawn(recipe)) => {
                let (_, hits) = find_confirmed_double_near_spawn_with_conditions(
                    start_seed,
                    count,
                    recipe,
                    self.version,
                    &self.rows,
                    threads,
                );
                JobMatches::SpawnDouble(hits)
            }
            (JobMode::Quad, JobRecipe::EstimatedSpawn(recipe)) => {
                let (_, hits) = find_confirmed_quad_near_spawn_with_conditions(
                    start_seed,
                    count,
                    recipe,
                    self.version,
                    &self.rows,
                    threads,
                );
                JobMatches::SpawnQuad(hits)
            }
        };

        self.progress.scanned += count;
        // The next seed only exists when it lies inside the validated interval.
        self.progress.next_seed =
            (self.progress.scanned < self.progress.total).then(|| start_seed + count);
        Some(JobBatch {
            start_seed,
            count,
            matches,
            progress: self.progress,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::find_confirmed_double_with_recipe;

    #[test]
    fn resumed_double_batches_match_uninterrupted_search() {
        let recipe = HutSearchRecipe {
            center_biome: Some("forest".parse().unwrap()),
            ..HutSearchRecipe::default()
        };
        let (_, uninterrupted) = find_confirmed_double_with_recipe(24460, 19, recipe, Some(1));
        let mut job = SearchJob::new(24460, 19, 8, recipe, JobMode::Double).unwrap();
        assert_eq!(job.progress().next_seed, Some(24460));
        assert_eq!(job.progress().scanned, 0);
        assert_eq!(job.progress().total, 19);

        let first = job.run_next_batch(Some(2)).unwrap();
        assert_eq!((first.start_seed, first.count), (24460, 8));
        assert_eq!(first.progress.scanned, 8);
        assert_eq!(first.progress.next_seed, Some(24468));
        assert_eq!(job.progress(), first.progress);

        let second = job.run_next_batch(Some(3)).unwrap();
        assert_eq!((second.start_seed, second.count), (24468, 8));
        assert_eq!(second.progress.scanned, 16);
        assert_eq!(second.progress.next_seed, Some(24476));
        let last = job.run_next_batch(Some(1)).unwrap();
        assert_eq!((last.start_seed, last.count), (24476, 3));
        assert_eq!(last.progress.scanned, 19);
        assert!(last.progress.is_complete());
        assert!(job.run_next_batch(None).is_none());
        assert!(job.run_next_batch(None).is_none());
        assert_eq!(job.progress(), last.progress);

        let coordinates = |hit: DoubleHutMatch| (hit.seed, hit.afk_x, hit.afk_z, hit.hut_coords());
        let resumed: Vec<_> = [first, second, last]
            .into_iter()
            .flat_map(|batch| match batch.matches {
                JobMatches::Double(hits) => hits,
                _ => panic!("expected fixed double matches"),
            })
            .map(coordinates)
            .collect();
        let expected: Vec<_> = uninterrupted.into_iter().map(coordinates).collect();
        assert_eq!(resumed, expected);
        assert!(resumed.contains(&(24469, 488.0, 24.0, [(376.0, 8.0), (600.0, 40.0)])));
    }

    #[test]
    fn quad_job_returns_typed_matches_for_the_same_recipe() {
        let recipe = HutSearchRecipe {
            target: (-68.0, 380.0),
            target_radius: 0.0,
            hut_radius: 256.0,
            center_biome: Some("swamp".parse().unwrap()),
        };
        let mut job = SearchJob::new(54382, 1, 10, recipe, JobMode::Quad).unwrap();
        let batch = job.run_next_batch(None).unwrap();
        let JobMatches::Quad(matches) = batch.matches else {
            panic!("expected quad matches");
        };
        assert_eq!((batch.start_seed, batch.count), (54382, 1));
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].seed, 54382);
        assert_eq!(
            matches[0].hut_coords(),
            [
                (-184.0, 168.0),
                (-184.0, 584.0),
                (72.0, 168.0),
                (24.0, 600.0)
            ]
        );
    }

    #[test]
    fn last_signed_seed_is_scanned_exactly_once() {
        let mut job = SearchJob::new(
            i64::MAX - 2,
            3,
            2,
            HutSearchRecipe::default(),
            JobMode::Double,
        )
        .unwrap();
        let penultimate = job.run_next_batch(None).unwrap();
        assert_eq!(
            (penultimate.start_seed, penultimate.count),
            (i64::MAX - 2, 2)
        );
        assert_eq!(penultimate.progress.next_seed, Some(i64::MAX));
        let last = job.run_next_batch(None).unwrap();
        assert_eq!((last.start_seed, last.count), (i64::MAX, 1));
        assert_eq!(last.progress.scanned, 3);
        assert!(last.progress.is_complete());
        assert!(job.run_next_batch(None).is_none());
    }

    #[test]
    fn rejects_invalid_intervals_and_batch_sizes() {
        let new_job = |start, count, batch| {
            SearchJob::new(
                start,
                count,
                batch,
                HutSearchRecipe::default(),
                JobMode::Double,
            )
        };
        assert_eq!(
            new_job(i64::MAX, 2, 1).unwrap_err(),
            JobError::InvalidSeedInterval
        );
        assert_eq!(new_job(0, 0, 1).unwrap_err(), JobError::InvalidSeedInterval);
        assert_eq!(
            new_job(0, -1, 1).unwrap_err(),
            JobError::InvalidSeedInterval
        );
        assert_eq!(new_job(0, 1, 0).unwrap_err(), JobError::InvalidBatchSize);
        assert_eq!(new_job(0, 1, -1).unwrap_err(), JobError::InvalidBatchSize);
    }
}

impl JobRecipe {
    pub(crate) fn take_target_biome(&mut self) -> Option<CenterBiome> {
        match self {
            Self::General(r) => r.target_biome.take(),
            Self::Fixed { target_biome, .. } => target_biome.take(),
            Self::EstimatedSpawn(r) => r.target_biome.take(),
        }
    }
    pub(crate) fn target(self) -> Option<(f64, f64)> {
        match self {
            Self::General(r) => r.target,
            Self::Fixed { recipe, .. } => Some(recipe.target),
            Self::EstimatedSpawn(_) => None,
        }
    }
}
