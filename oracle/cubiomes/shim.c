// shim.c
//
// Thin C shim over cubiomes, compiled and linked directly into the Rust
// binary via build.rs (using the `cc` crate). Exposes only what
// biome/mod.rs needs, behind an opaque handle, so the Rust side never has
// to replicate cubiomes' `Generator` struct layout (which contains a
// union and would be fragile to hand-port across platforms/ABIs).
//
#include <stdlib.h>
#include "generator.h"
#include "finders.h"
#include <string.h>
#include "util.h"

void *oracle_new(int mc) {
    Generator *g = (Generator *)malloc(sizeof(Generator));
    if (!g) return NULL;
    setupGenerator(g, mc == 0 ? MC_NEWEST : mc, 0);
    return (void *)g;
}

void oracle_apply_seed(void *handle, long long seed) {
    applySeed((Generator *)handle, DIM_OVERWORLD, (unsigned long long)seed);
}

// Returns 1 if the position is a viable Swamp Hut biome, 0 otherwise.
int oracle_is_swamp_hut_viable(void *handle, int x, int z) {
    return isViableStructurePos(Swamp_Hut, (Generator *)handle, x, z, 0);
}

// Returns 1 if the position is a viable Overworld structure start, 0 otherwise.
// structure_kind: 0 = Village, 1 = Igloo, 2 = Outpost (Pillager Outpost).
// For Outpost, Cubiomes' isViableStructurePos also enforces the 1/5 legacy_type_1
// frequency check, the 10-chunk Village exclusion zone, and the 1.18+ Jigsaw
// rotation sample offset.
int oracle_is_structure_viable(void *handle, int structure_kind, int x, int z) {
    int structure_type;
    switch (structure_kind) {
        case 0: structure_type = Village; break;
        case 1: structure_type = Igloo; break;
        case 2: structure_type = Outpost; break;
        default: return 0;
    }
    return isViableStructurePos(structure_type, (Generator *)handle, x, z, 0);
}

// Returns 1 if the position is a viable Overworld Village biome, 0 otherwise.
int oracle_is_village_viable(void *handle, int x, int z) {
    return oracle_is_structure_viable(handle, 0, x, z);
}

int oracle_biome_at(const void *handle, int x, int y, int z) {
    return getBiomeAt((const Generator *)handle, 1, x, y, z);
}

size_t oracle_biome_square_size(const void *handle, int width) {
    return getMinCacheSize((const Generator *)handle, 1, width, 1, width);
}

int oracle_biome_square(const void *handle, int *cache, int x, int y, int z, int width) {
    Range area = {1, x, z, width, width, y, 1};
    return genBiomes((const Generator *)handle, cache, area);
}

size_t oracle_biome_grid_size(const void *handle, int scale, int width, int height) {
    return getMinCacheSize((const Generator *)handle, scale, width, 1, height);
}

int oracle_biome_grid(
    const void *handle,
    int *cache,
    int scale,
    int x,
    int y,
    int z,
    int width,
    int height
) {
    Range area = {scale, x, z, width, height, y, 1};
    return genBiomes((const Generator *)handle, cache, area);
}

static int java_profile(int patch) {
    switch (patch) {
        case 1: return MC_1_21_1;
        case 4: return MC_1_21_WD;
        default: return 0;
    }
}

void *oracle_new_java(int patch) {
    int mc = java_profile(patch);
    return mc ? oracle_new(mc) : NULL;
}

void oracle_estimate_spawn(const void *handle, int *x, int *z) {
    Pos spawn = estimateSpawn((const Generator *)handle, NULL);
    *x = spawn.x;
    *z = spawn.z;
}

int oracle_valid_biome_id(int id, int patch) {
    int mc = java_profile(patch);
    return mc && id >= ocean && id <= pale_garden &&
        isOverworld(mc, id) && biome2str(mc, id) != NULL;
}

int oracle_java_overworld_biome(const char *name, int patch) {
    int mc = java_profile(patch);
    if (!mc) return none;
    for (int id = ocean; id <= pale_garden; ++id) {
        if (!isOverworld(mc, id)) continue;
        const char *canonical = biome2str(mc, id);
        if (canonical && strcmp(canonical, name) == 0) return id;
    }
    return none;
}

void oracle_free(void *handle) {
    free(handle);
}
