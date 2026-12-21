//! Static structure-placement data: spacing, separation, and salt per
//! structure type. No dependencies on other modules — this is just data.

#[derive(Clone, Copy, Debug)]
pub struct StructureConfig {
    /// Region size in chunks (structures attempt placement once per region).
    pub spacing: i32,
    /// Max random offset within a region, in chunks (spacing - separation
    /// in vanilla's terms — this crate stores the already-computed range
    /// passed straight to `next_int`).
    pub chunk_range: i32,
    pub salt: i64,
}

/// Swamp Hut (witch hut) structure config for modern (post-1.13) versions.
///
/// NOTE: 14357617 shows up all over older/copy-pasted seed-finding code
/// because pre-1.13, desert pyramids, jungle temples, witch huts and
/// igloos all shared ONE salt. Since 1.13, Mojang split these into
/// per-structure salts and swamp hut's became 14357620. Verified against
/// Cubitect/cubiomes' finders.c (`s_swamp_hut` config), the seed-finding
/// community's reference implementation. Using the pre-1.13 salt on a
/// modern (26.2) world doesn't error — it silently predicts the wrong
/// chunk in every region.
pub const SWAMP_HUT: StructureConfig = StructureConfig {
    spacing: 32,
    chunk_range: 24,
    salt: 14357620,
};

pub const MONUMENT: StructureConfig = StructureConfig {
    spacing: 32,
    chunk_range: 27,
    salt: 10387313,
};

use std::{fmt, str::FromStr};

/// Overworld Village structure config for modern (1.18+) Java versions.
///
/// Verified against vanilla 1.21.1 and 1.21.4 `worldgen/structure_set/villages.json`
/// (`spacing = 34`, `separation = 8`, `salt = 10387312`, linear spread) and vendored
/// Cubiomes `s_village`.
pub const VILLAGE: StructureConfig = StructureConfig {
    spacing: 34,
    chunk_range: 26,
    salt: 10387312,
};

/// Overworld Igloo structure config for modern (1.13+) Java versions.
///
/// Verified against vanilla 1.21.1 and 1.21.4 `worldgen/structure_set/igloos.json`
/// (`spacing = 32`, `separation = 8`, `salt = 14357618`, linear spread) and vendored
/// Cubiomes `s_igloo`.
pub const IGLOO: StructureConfig = StructureConfig {
    spacing: 32,
    chunk_range: 24,
    salt: 14357618,
};

/// Overworld Pillager Outpost structure config for modern (1.14+) Java versions.
///
/// Verified against vanilla 1.21.1 and 1.21.4 `worldgen/structure_set/pillager_outposts.json`
/// (`spacing = 32`, `separation = 8`, `salt = 165745296`, linear spread, `frequency = 0.2`
/// `legacy_type_1`, and 10-chunk `villages` exclusion zone) and vendored Cubiomes `s_outpost`.
pub const PILLAGER_OUTPOST: StructureConfig = StructureConfig {
    spacing: 32,
    chunk_range: 24,
    salt: 165745296,
};

/// Verified structure kinds. The historical type name also covers Nether starts.
///
/// Desert pyramids and jungle temples inherit vanilla's `SinglePieceStructure`
/// sea-level terrain gate (`getLowestY < seaLevel`), which Cubiomes' depth
/// heuristic does not match deterministically, so they are intentionally excluded.
#[repr(u32)]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum OverworldStructure {
    Village = 0,
    Igloo = 1,
    PillagerOutpost = 2,
    Monument = 3,
    Mansion = 4,
    AncientCity = 5,
    TrialChambers = 6,
    Fortress = 7,
    Bastion = 8,
    RuinedPortalN = 9,
}

impl OverworldStructure {
    pub const ALL: [Self; 10] = [
        Self::Village,
        Self::Igloo,
        Self::PillagerOutpost,
        Self::Monument,
        Self::Mansion,
        Self::AncientCity,
        Self::TrialChambers,
        Self::Fortress,
        Self::Bastion,
        Self::RuinedPortalN,
    ];

    pub const fn dimension(self) -> crate::biome::Dimension {
        use crate::biome::Dimension;
        match self {
            Self::Fortress | Self::Bastion | Self::RuinedPortalN => Dimension::Nether,
            _ => Dimension::Overworld,
        }
    }
    pub const fn reference_y(self) -> i32 {
        match self {
            Self::AncientCity => -51,
            Self::TrialChambers => 0,
            _ => 64,
        }
    }

    pub const fn config(self) -> &'static StructureConfig {
        match self {
            Self::Village => &VILLAGE,
            Self::Igloo => &IGLOO,
            Self::Monument => &StructureConfig {
                spacing: 32,
                chunk_range: 27,
                salt: 10387313,
            },
            Self::Mansion => &StructureConfig {
                spacing: 80,
                chunk_range: 60,
                salt: 10387319,
            },
            Self::AncientCity => &StructureConfig {
                spacing: 24,
                chunk_range: 16,
                salt: 20083232,
            },
            Self::TrialChambers => &StructureConfig {
                spacing: 34,
                chunk_range: 22,
                salt: 94251327,
            },
            Self::Fortress => &StructureConfig {
                spacing: 27,
                chunk_range: 23,
                salt: 30084232,
            },
            Self::Bastion => &StructureConfig {
                spacing: 27,
                chunk_range: 23,
                salt: 30084232,
            },
            Self::RuinedPortalN => &StructureConfig {
                spacing: 40,
                chunk_range: 25,
                salt: 34222645,
            },
            Self::PillagerOutpost => &PILLAGER_OUTPOST,
        }
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Village => "village",
            Self::Igloo => "igloo",
            Self::Monument => "monument",
            Self::Mansion => "mansion",
            Self::AncientCity => "ancient_city",
            Self::TrialChambers => "trial_chambers",
            Self::Fortress => "fortress",
            Self::Bastion => "bastion",
            Self::RuinedPortalN => "ruined_portal_n",
            Self::PillagerOutpost => "pillager_outpost",
        }
    }

    pub const fn from_abi_code(code: u32) -> Option<Self> {
        if (code as usize) < Self::ALL.len() {
            Some(Self::ALL[code as usize])
        } else {
            None
        }
    }

    pub const fn abi_code(self) -> u32 {
        self as u32
    }
}

impl fmt::Display for OverworldStructure {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.as_str())
    }
}

impl FromStr for OverworldStructure {
    type Err = &'static str;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        Self::ALL
            .into_iter()
            .find(|k| k.as_str() == value)
            .ok_or("unsupported structure")
    }
}
