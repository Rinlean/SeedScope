//! Verifies output against seeds with known structure locations.
//!
//! Seed 2120 was found and confirmed during development: Pass-1 geometry
//! flags it as a double-hut candidate, AND cubiomes' isViableStructurePos
//! independently confirmed both hut coordinates are swamp — i.e. this one
//! is verified to actually work in-game (modulo the MC-version caveat
//! documented in oracle/biomecheck.c: cubiomes here tops out at 1.21 "WD",
//! predating 26.2). If this test starts failing, the salt/spacing/RNG
//! chain broke — it's not just "a seed stopped matching."

use mc_seed_finder::conditions::DoubleHutCondition;
use mc_seed_finder::DOUBLE_HUT_CONDITION;

#[test]
fn seed_2120_is_a_geometric_double_hut_match() {
    let m = DOUBLE_HUT_CONDITION
        .evaluate(2120)
        .expect("seed 2120 is a known geometric double-hut match — Pass 1 regressed");

    assert_eq!(
        m.hut1,
        (-200.0, -392.0),
        "hut1 position drifted — check the salt/spacing constants"
    );
    assert_eq!(
        m.hut2,
        (8.0, -328.0),
        "hut2 position drifted — check the salt/spacing constants"
    );
    assert_eq!(m.afk_x, -96.0);
    assert_eq!(m.afk_z, -360.0);
}

/// Sanity check that the radius threshold is actually being applied, not
/// just decorative: seed 2120's match has a real spread between its huts
/// and the AFK spot, so a 1-block radius must reject it.
#[test]
fn tighter_radius_rejects_seed_2120() {
    let tight = DoubleHutCondition {
        max_spawn_dist: 512.0,
        max_afk_radius: 1.0,
    };
    assert!(tight.evaluate(2120).is_none());
}
