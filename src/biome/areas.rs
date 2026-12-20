pub(crate) const RADIUS: i32 = 128;
pub(crate) const WIDTH: usize = (2 * RADIUS + 1) as usize;

extern "C" {
    fn isOceanic(id: i32) -> i32;
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Outcome {
    Match,
    Measured { blocks: usize, lower_bound: bool },
    NoMatch,
    Incomplete,
}

#[derive(Default)]
pub(crate) struct Traversal {
    visited: Vec<bool>,
    stack: Vec<usize>,
}

impl Traversal {
    pub(crate) fn patch<const INSPECT: bool>(
        &mut self,
        cells: &[u8],
        selected: impl Iterator<Item = u8>,
        radius: i32,
        minimum: usize,
    ) -> Outcome {
        let mut allowed = [false; 256];
        for id in selected {
            allowed[id as usize] = true;
        }
        self.measure::<INSPECT>(cells, &allowed, radius, minimum, None)
    }

    pub(crate) fn island<const INSPECT: bool>(
        &mut self,
        cells: &[u8],
        minimum: usize,
        maximum: usize,
    ) -> Outcome {
        // SAFETY: Cubiomes' pure predicate accepts any integer biome ID.
        let land = std::array::from_fn(|id| unsafe { isOceanic(id as i32) == 0 });
        self.measure::<INSPECT>(cells, &land, 0, minimum, Some(maximum))
    }

    // Radius zero selects the target. The disk restricts starts, never traversal.
    fn measure<const INSPECT: bool>(
        &mut self,
        cells: &[u8],
        allowed: &[bool; 256],
        radius: i32,
        minimum: usize,
        maximum: Option<usize>,
    ) -> Outcome {
        debug_assert_eq!(cells.len(), WIDTH * WIDTH);
        self.visited.clear();
        self.visited.resize(cells.len(), false);
        self.stack.clear();
        let min_blocks = minimum * 256;
        let max_blocks = maximum.map(|n| n * 256);
        let mut incomplete = false;
        let mut best = None;
        for dz in -radius..=radius {
            for dx in -radius..=radius {
                if dx * dx + dz * dz > radius * radius {
                    continue;
                }
                let start = (dz + RADIUS) as usize * WIDTH + (dx + RADIUS) as usize;
                if self.visited[start] || !allowed[cells[start] as usize] {
                    continue;
                }
                self.stack.push(start);
                self.visited[start] = true;
                let mut blocks = 0;
                let mut edge = false;
                while let Some(i) = self.stack.pop() {
                    blocks += 1;
                    if !INSPECT && max_blocks.is_none() && blocks >= min_blocks {
                        return Outcome::Match;
                    }
                    // Only the target island has an upper bound.
                    if max_blocks.is_some_and(|limit| blocks > limit) {
                        return Outcome::NoMatch;
                    }
                    let x = i % WIDTH;
                    let z = i / WIDTH;
                    let mut visit = |j: usize| {
                        if !self.visited[j] && allowed[cells[j] as usize] {
                            self.visited[j] = true;
                            self.stack.push(j);
                        }
                    };
                    if x == 0 || z == 0 || x == WIDTH - 1 || z == WIDTH - 1 {
                        edge = true;
                    }
                    if x > 0 {
                        visit(i - 1);
                    }
                    if x < WIDTH - 1 {
                        visit(i + 1);
                    }
                    if z > 0 {
                        visit(i - WIDTH);
                    }
                    if z < WIDTH - 1 {
                        visit(i + WIDTH);
                    }
                }
                incomplete |= edge;
                if blocks >= min_blocks && (max_blocks.is_none() || !edge) {
                    if !INSPECT {
                        return Outcome::Match;
                    }
                    // Prefer an enclosed component when observed counts tie.
                    best = best.max(Some((blocks, !edge)));
                }
            }
        }
        match best {
            Some((blocks, enclosed)) => Outcome::Measured {
                blocks,
                lower_bound: !enclosed,
            },
            None if incomplete => Outcome::Incomplete,
            None => Outcome::NoMatch,
        }
    }
}
