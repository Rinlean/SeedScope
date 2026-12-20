use super::{circle_square_origin, oracle_biome_at, BiomeOracle, CenterBiome};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shape {
    Circle,
    Square,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Rule {
    Any,
    All,
    Only,
    None,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Selection {
    pub biomes: Vec<CenterBiome>,
    pub rule: Rule,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BiomeGrid {
    pub radius: u16,
    pub y: i32,
    pub step: u16,
    pub shape: Shape,
}

impl BiomeGrid {
    pub fn valid(self) -> bool {
        self.valid_in(super::Dimension::Overworld)
    }
    pub fn valid_in(self, dimension: super::Dimension) -> bool {
        (1..=128).contains(&self.radius)
            && dimension.valid_y(self.y)
            && matches!(self.step, 1 | 4 | 16)
    }

    pub fn supports_target(self, target: (f64, f64)) -> bool {
        circle_square_origin(target, self.radius).is_some()
    }

    pub(super) fn offsets(self) -> impl Iterator<Item = (i32, i32)> {
        let r = i32::from(self.radius);
        let extent = i32::from(self.radius / self.step * self.step);
        let axis = (-extent..=extent).step_by(usize::from(self.step));
        axis.clone().flat_map(move |dz| {
            axis.clone().filter_map(move |dx| {
                (self.shape == Shape::Square || dx * dx + dz * dz <= r * r).then_some((dx, dz))
            })
        })
    }
}

impl BiomeOracle {
    // The caller validates each row before scanning. A target row uses radius zero.
    fn any_sample(
        &mut self,
        target: (f64, f64),
        grid: BiomeGrid,
        mut test: impl FnMut(i32) -> bool,
    ) -> bool {
        let (x, z) = circle_square_origin(target, grid.radius).expect("validated biome area");
        let r = i32::from(grid.radius);
        if grid.step == 1 && r > 0 {
            let width = 2 * r + 1;
            self.generate_biome_square((x, z), width, grid.y);
            grid.offsets()
                .any(|(dx, dz)| test(self.nearby_cache[((dz + r) * width + dx + r) as usize]))
        } else {
            // Cubiomes' coarser map scales are not equivalent to spaced block samples.
            grid.offsets().any(|(dx, dz)| {
                test(unsafe { oracle_biome_at(self.handle, x + r + dx, grid.y, z + r + dz) })
            })
        }
    }

    pub(crate) fn matches_selection(
        &mut self,
        target: (f64, f64),
        grid: BiomeGrid,
        selection: &Selection,
    ) -> bool {
        let selected = |id| selection.biomes.contains(&CenterBiome(id));
        match selection.rule {
            Rule::Any => self.any_sample(target, grid, selected),
            Rule::None => !self.any_sample(target, grid, selected),
            Rule::Only => !self.any_sample(target, grid, |id| !selected(id)),
            Rule::All => {
                // The supported Java profiles use one-byte biome IDs.
                let mut seen = [false; 256];
                self.any_sample(target, grid, |id| {
                    if std::mem::replace(&mut seen[id as usize], true) {
                        return false;
                    }
                    selection.biomes.iter().all(|biome| seen[biome.0 as usize])
                })
            }
        }
    }

    pub(crate) fn matches_diversity(
        &mut self,
        target: (f64, f64),
        grid: BiomeGrid,
        minimum: u16,
    ) -> bool {
        let mut seen = [false; 256];
        let mut count = 0;
        self.any_sample(target, grid, |id| {
            if !std::mem::replace(&mut seen[id as usize], true) {
                count += 1;
            }
            count >= minimum
        })
    }

    pub(crate) fn biome_at_target(&mut self, target: (f64, f64), y: i32) -> u8 {
        let (x, z) = circle_square_origin(target, 0).expect("validated biome target");
        unsafe { oracle_biome_at(self.handle, x, y, z) as u8 }
    }

    pub(crate) fn sample_seen_biomes(
        &mut self,
        target: (f64, f64),
        grid: BiomeGrid,
    ) -> ([bool; 256], usize) {
        let mut seen = [false; 256];
        let mut distinct = 0usize;
        self.any_sample(target, grid, |id| {
            if !std::mem::replace(&mut seen[id as usize], true) {
                distinct += 1;
            }
            false
        });
        (seen, distinct)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::biome::JavaVersion;
    use crate::conditions::CoordinateDimension;
    use std::collections::BTreeSet;

    // Kept out of the production ABI so the probe can bypass the radius cap.
    #[test]
    #[ignore = "offline probe, see spikes/nearby-biome"]
    fn benchmark_full_scan() {
        use std::{env, time::Instant};
        let grid = BiomeGrid {
            radius: env::var("RADIUS").unwrap().parse().unwrap(),
            step: env::var("STEP").unwrap().parse().unwrap(),
            shape: match env::var("SHAPE").unwrap().as_str() {
                "circle" => Shape::Circle,
                "square" => Shape::Square,
                _ => panic!("invalid shape"),
            },
            y: 64,
        };
        assert!(matches!(grid.radius, 128 | 2048));
        assert!(matches!(grid.step, 1 | 4 | 16));
        assert_eq!(grid.valid(), grid.radius == 128);
        let mut oracle = BiomeOracle::for_java_version(JavaVersion::V1_21_4);
        oracle.apply_seed(257);
        let mut checksum = 0_u64;
        let mut samples = 0_u64;
        let start = Instant::now();
        oracle.any_sample((4000., 3920.), grid, |id| {
            checksum += id as u64;
            samples += 1;
            false
        });
        let elapsed_ms = start.elapsed().as_secs_f64() * 1000.;
        // One row is indivisible. Measure deadline overrun at the first stop boundary.
        let stop_ms = (elapsed_ms - 1.).max(0.);
        println!(
            "samples={samples} checksum={checksum} elapsed_ms={elapsed_ms:.3} stop_ms={stop_ms:.3}"
        );
        #[cfg(windows)]
        {
            // PROCESS_MEMORY_COUNTERS has two DWORD fields followed by eight SIZE_T fields.
            #[repr(C)]
            #[derive(Default)]
            struct Counters {
                cb: u32,
                faults: u32,
                peak_working_set: usize,
                remaining: [usize; 7],
            }
            extern "system" {
                fn K32GetProcessMemoryInfo(
                    process: isize,
                    counters: *mut Counters,
                    size: u32,
                ) -> i32;
            }
            let mut counters = Counters::default();
            let size = std::mem::size_of::<Counters>() as u32;
            // -1 is the current process pseudo-handle.
            assert_ne!(
                unsafe { K32GetProcessMemoryInfo(-1, &mut counters, size) },
                0
            );
            println!("peak_bytes={}", counters.peak_working_set);
        }
    }

    #[test]
    fn boundaries_and_off_grid_points() {
        for step in [1, 4, 16] {
            for shape in [Shape::Square, Shape::Circle] {
                let grid = BiomeGrid {
                    shape,
                    radius: 16,
                    step,
                    y: 64,
                };
                let points: BTreeSet<_> = grid.offsets().collect();
                assert!(points.contains(&(0, 0)));
                assert!(points.contains(&(16, 0)));
                assert_eq!(points.contains(&(16, 16)), shape == Shape::Square);
                assert!(!points.contains(&(32, 0)));
                let smaller = BiomeGrid { radius: 5, ..grid };
                assert_eq!(smaller.offsets().any(|point| point == (-1, 0)), step == 1);
            }
        }
    }

    #[test]
    fn profile_specific_ids() {
        let pale: CenterBiome = "pale_garden".parse().unwrap();
        assert_eq!(
            CenterBiome::from_id(pale.id(), JavaVersion::V1_21_4),
            Some(pale)
        );
        assert_eq!(CenterBiome::from_id(pale.id(), JavaVersion::V1_21_1), None);
        assert_eq!(CenterBiome::from_id(255, JavaVersion::V1_21_4), None);
    }

    #[test]
    fn grid_validation() {
        let grid = BiomeGrid {
            radius: 128,
            step: 1,
            shape: Shape::Circle,
            y: 64,
        };
        assert!(grid.valid());
        for radius in [0, 129, 2048] {
            assert!(!BiomeGrid { radius, ..grid }.valid());
        }
        for step in [0, 2, 5, 128] {
            assert!(!BiomeGrid { step, ..grid }.valid());
        }
        for y in [-65, 320] {
            assert!(!BiomeGrid { y, ..grid }.valid());
        }
        for x in [
            f64::NAN,
            f64::INFINITY,
            i32::MAX as f64,
            i32::MIN as f64 + 129.,
        ] {
            assert!(!grid.supports_target((x, 0.)));
        }
    }

    #[test]
    fn against_independent_block_samples() {
        for version in [JavaVersion::V1_21_1, JavaVersion::V1_21_4] {
            let mut oracle = BiomeOracle::for_java_version(version);
            oracle.apply_seed(257);
            let projected = CoordinateDimension::Nether.project_to_overworld((-0.1251, -1.01));
            for (target, x, z, radius, y) in [
                (projected, -2, -9, 17, -64),
                (projected, -2, -9, 17, 319),
                ((4000.1, 3920.9), 4000, 3920, 85, 64),
            ] {
                for shape in [Shape::Circle, Shape::Square] {
                    for step in [1, 4, 16] {
                        let grid = BiomeGrid {
                            shape,
                            step,
                            radius,
                            y,
                        };
                        let mut observed = BTreeSet::new();
                        let r = i32::from(radius);
                        for dx in -r..=r {
                            for dz in -r..=r {
                                if dx % i32::from(step) != 0 || dz % i32::from(step) != 0 {
                                    continue;
                                }
                                if shape == Shape::Circle && dx * dx + dz * dz > r * r {
                                    continue;
                                }
                                observed.insert(unsafe {
                                    oracle_biome_at(oracle.handle, x + dx, y, z + dz)
                                });
                            }
                        }
                        let first = *observed.first().unwrap();
                        for selected in [
                            BTreeSet::from([first]),
                            observed.clone(),
                            BTreeSet::from([first, 1, 2]),
                            BTreeSet::from([1, 2]),
                        ] {
                            for rule in [Rule::Any, Rule::All, Rule::Only, Rule::None] {
                                let selection = Selection {
                                    rule,
                                    biomes: selected.iter().copied().map(CenterBiome).collect(),
                                };
                                let expected = match rule {
                                    Rule::Any => !selected.is_disjoint(&observed),
                                    Rule::None => selected.is_disjoint(&observed),
                                    Rule::Only => observed.is_subset(&selected),
                                    Rule::All => selected.is_subset(&observed),
                                };
                                assert_eq!(
                                    oracle.matches_selection(target, grid, &selection),
                                    expected,
                                    "{version} {grid:?} {selection:?}"
                                );
                            }
                        }
                        for minimum in [2, 3, 4, 32] {
                            assert_eq!(
                                oracle.matches_diversity(target, grid, minimum),
                                observed.len() >= usize::from(minimum)
                            );
                        }
                    }
                }
            }
        }
    }
}
